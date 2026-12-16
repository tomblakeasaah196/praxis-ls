#!/usr/bin/env node
/**
 * What the one-time re-sort of stored mail WILL do, without doing it (MBX-03).
 *
 * The re-sort itself runs inside the mail sync, once per mailbox, the first
 * time a mailbox syncs after 15410 (mail.service.js `resortConversations`;
 * owner's yes, 16 Dec 2026). This script reads the same rows, runs the same
 * plan (threading.js `planResort`) and prints its counts, inside a READ ONLY
 * transaction: nothing is written. Use it to see the counts before a deploy,
 * or to explain one conversation.
 *
 * Only mailboxes without server-side conversations are re-sorted (IMAP);
 * Microsoft and Google mailboxes are listed as skipped.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/mail-resort-plan.js --slug=<tenant> [--env=live|test]
 *   node scripts/ops/mail-resort-plan.js --slug=<tenant> --thread=<id prefix>
 *       also prints where each message of that conversation would go
 */

"use strict";

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const threading = require("../../src/modules/mail/mail/threading");
const threadRepo = require("../../src/modules/mail/mail/thread.repo");

const arg = (name, fallback = null) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const out = (line) => process.stdout.write(`${line}\n`);

/** The plan for one mailbox, as counts; with `threadPrefix`, that conversation's messages too. */
async function planMailbox(client, conn, threadPrefix = null) {
  const before = await threadRepo.countConversations(client, conn.email_connection_id);
  const snapshot = await threadRepo.resortSnapshot(client, conn.email_connection_id);
  const plan = threading.planResort(snapshot.messages, snapshot.threads);
  const touched = new Set(plan.moves.flatMap((m) => [m.from, m.to]));
  const result = {
    before, conversations_after: plan.groups, moved: plan.moves.length, started: plan.created.length,
    removed: plan.emptied.length, kept: plan.kept, conversations_changed: touched.size,
  };
  if (threadPrefix) {
    const to = new Map(plan.moves.map((m) => [m.message, m.to]));
    result.detail = snapshot.messages
      .filter((m) => String(m.email_thread_id).startsWith(threadPrefix))
      .map((m) => ({
        at: new Date(m.received_at).toISOString().slice(0, 16).replace("T", " "),
        subject: threading.baseSubject(m.subject),
        goes_to: to.get(m.email_message_id) || "stays",
      }));
  }
  return result;
}

async function main() {
  const slug = arg("slug");
  const env = arg("env", "live");
  const threadPrefix = arg("thread");
  if (!slug) {
    console.error("usage: mail-resort-plan.js --slug=<tenant> [--env=live|test] [--thread=<id prefix>]");
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) {
    console.error(`mail-resort-plan: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(`READ ONLY: ${slug} (${env}). Nothing is written.`);
  await registry.withTenantConnection(meta, env, async (client) => {
    await client.query("BEGIN READ ONLY").catch(() => { /* @silent:expected already inside a pinned transaction */ });
    try {
      const { rows } = await client.query(
        `SELECT email_connection_id, provider, status, rethread_pass FROM email_connection
          WHERE status <> 'ARCHIVED' ORDER BY created_at`,
      );
      for (const conn of rows) {
        const id = String(conn.email_connection_id).slice(0, 8);
        if (conn.provider !== "imap_smtp") { out(`${id}  ${conn.provider}: skipped, the provider keeps its own conversations`); continue; }
        if (conn.rethread_pass && conn.rethread_pass.done) {
          out(`${id}  already re-sorted ${conn.rethread_pass.at}: ${JSON.stringify(conn.rethread_pass)}`);
          continue;
        }
        const r = await planMailbox(client, conn, threadPrefix);
        out(`${id}  ${r.before.messages} messages; ${r.before.threads} conversations now, ${r.conversations_after} after; `
          + `${r.moved} messages move, ${r.started} conversations start, ${r.removed} go, ${r.kept} kept where they are; `
          + `${r.conversations_changed} conversations touched`);
        for (const d of r.detail || []) out(`    ${d.at}  ${d.goes_to.padEnd(36)}  ${d.subject}`);
      }
    } finally {
      await client.query("ROLLBACK").catch(() => { /* @silent:expected the pinned wrapper ends its own transaction */ });
    }
  });
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`mail-resort-plan: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { planMailbox };
