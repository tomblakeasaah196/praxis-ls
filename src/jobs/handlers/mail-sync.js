/**
 * Worker job: poll a tenant's IMAP mail connections for new inbound. Job data:
 * { tenantMeta, env }. For each CONNECTED imap_smtp connection, fetch since its
 * per-folder cursor, dedup-insert into email_message, emit email.received, advance.
 * A per-connection failure is isolated (recorded on the row) and never aborts the
 * others. See doc/EMAIL_ENGINE_PLAN.md §5 and mail.service.syncConnection.
 */
"use strict";

const registry = require("../../services/tenant/registry.service");
const mail = require("../../modules/mail/mail/mail.service");
const repo = require("../../modules/mail/mail/mail.repo");
const brake = require("../../modules/mail/mail/sync-brake");
const stopping = require("../stopping");

module.exports = async function mailSync(job) {
  const { tenantMeta, env = "live" } = job.data || {};
  if (!tenantMeta) throw new Error("mail-sync job needs tenantMeta");
  return registry.withTenantConnection(tenantMeta, env, async (c) => {
    const conns = await repo.listSyncable(c);
    const results = [];
    for (const conn of conns) {
      // The worker is stopping (a deploy): start no more mailboxes. What was
      // read so far is kept, and the next run, a minute after the new worker
      // is up, starts from it. Fault c8cc52b5: this run used to be killed.
      if (stopping.isStopping()) {
        results.push({ connection: conn.email_connection_id, paused: true });
        continue;
      }
      // A mailbox that keeps failing is not polled every minute: a refused
      // sign-in waits for a person, anything else waits longer each time.
      // This is the SCHEDULE's rule only; Test and Sync Now never come here.
      // See sync-brake.js for the eight days this exists to prevent.
      const due = brake.verdict(conn);
      if (!due.due) {
        results.push({ connection: conn.email_connection_id, held: due.kind, retry_at: due.retryAt });
        continue;
      }

      // `tenantMeta` and `env` ride along so the ingest path can ENQUEUE work
      // rather than only do it inline — attachment extraction (§8.6) is a
      // vendor call per file and must not sit inside the sync loop, where it
      // would make a mailbox appear broken for the length of a first sync.
      results.push(await mail.syncConnection(c, conn.email_connection_id, {
        slug: tenantMeta.slug, tenantMeta, env, stopRequested: stopping.isStopping,
      }));
    }
    // Mail stored before 16420 in the mailboxes this run cannot read (MAI-33 to 35).
    if (!stopping.isStopping()) await mail.putRightUnreached(c);
    return { connections: conns.length, results };
  });
};
