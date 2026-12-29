"use strict";
/**
 * Platform-side Support & Feedback triage (PRD §11.2). Reads/curates
 * platform.support_ticket across ALL tenants (joined to platform.tenant for
 * human names) and drives the NEW→TRIAGED→IN_PROGRESS→SHIPPED/DECLINED
 * lifecycle. Every status change lands in platform.platform_audit.
 *
 * CONVERSATION (0105). This side answers: a reply thread, internal-only notes,
 * screenshot attachments on the ticket and any reply. A public reply also
 * notifies the tenant who raised it — in-app, email and push, each on the
 * recipient's own preferences — because a reply the tenant never hears about
 * is a status change wearing a kinder face.
 *
 * THE ONE END WITH NO tenant_id IN ITS WHERE CLAUSE. The tenant-side mirror
 * (modules/dashboard/support/support.service.js) scopes every query to its own
 * tenant; this one does not, by design — it is the console. The two files
 * share tables, never code.
 */
const crypto = require("node:crypto");
const path = require("node:path");
const platformDb = require("./db");
const entitlement = require("./entitlement.service");
const storage = require("../storage.service");
const { logger } = require("../../config/logger");
const requestContext = require("../../config/request-context");
const { SYSTEM } = require("../../shared/db/viewer");

const STATUSES = ["NEW", "TRIAGED", "IN_PROGRESS", "SHIPPED", "DECLINED"];
const KINDS = ["SUPPORT", "BUG", "FEATURE", "BILLING", "SECURITY", "DATA", "COMMS", "URGENT", "REQUEST"];

const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function audit(actorId, tenantId, action, entityRef, payload) {
  await platformDb.query(
    "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,$2,$3,$4,$5)",
    [actorId, tenantId, action, entityRef, payload || {}],
  );
}

const SELECT =
  "SELECT st.*, t.slug AS tenant_slug, t.display_name AS tenant_name " +
  "FROM platform.support_ticket st JOIN platform.tenant t ON t.tenant_id = st.tenant_id ";

/**
 * The board and the list read the same rows; the list also shows how the
 * conversation stands (owner, 21/12/2026: "make the list quite rich"): how many
 * public replies and internal notes, when the last public word was said and by
 * which side, and how many screenshots came with it.
 */
const LIST_SELECT =
  "SELECT st.*, t.slug AS tenant_slug, t.display_name AS tenant_name, " +
  "r.reply_count, r.note_count, r.last_reply_at, r.last_reply_side, a.attachment_count " +
  "FROM platform.support_ticket st JOIN platform.tenant t ON t.tenant_id = st.tenant_id " +
  "LEFT JOIN LATERAL (" +
  "  SELECT count(*) FILTER (WHERE NOT is_internal)::int AS reply_count," +
  "         count(*) FILTER (WHERE is_internal)::int AS note_count," +
  "         max(created_at) FILTER (WHERE NOT is_internal) AS last_reply_at," +
  "         (array_agg(author_side ORDER BY created_at DESC) FILTER (WHERE NOT is_internal))[1] AS last_reply_side" +
  "    FROM platform.support_ticket_reply WHERE ticket_id = st.ticket_id" +
  ") r ON true " +
  "LEFT JOIN LATERAL (" +
  "  SELECT count(*)::int AS attachment_count FROM platform.support_attachment WHERE ticket_id = st.ticket_id" +
  ") a ON true ";

async function list({ status, kind, tenant, limit } = {}) {
  const params = [];
  const where = [];
  if (status) { params.push(status); where.push(`st.status = $${params.length}`); }
  if (kind) { params.push(kind); where.push(`st.kind = $${params.length}`); }
  if (tenant) { params.push(tenant); where.push(`t.slug = $${params.length}`); }
  const lim = Math.min(Math.max(parseInt(limit, 10) || 300, 1), 1000);
  const sql = LIST_SELECT + (where.length ? "WHERE " + where.join(" AND ") + " " : "") +
    "ORDER BY st.created_at DESC LIMIT " + lim;
  const { rows } = await platformDb.query(sql, params);
  return rows;
}

async function get(id) {
  const { rows } = await platformDb.query(SELECT + "WHERE st.ticket_id = $1", [id]);
  if (!rows[0]) { const e = new Error("ticket not found"); e.status = 404; throw e; }
  const ticket = rows[0];
  const { rows: replyRows } = await platformDb.query(
    "SELECT reply_id, ticket_id, author_side, author_label, body, is_internal, created_at " +
      "FROM platform.support_ticket_reply WHERE ticket_id=$1 ORDER BY created_at",
    [id],
  );
  const { rows: attachRows } = await platformDb.query(
    "SELECT attachment_id, ticket_id, reply_id, file_name, mime_type, byte_size, created_at " +
      "FROM platform.support_attachment WHERE ticket_id=$1 ORDER BY created_at",
    [id],
  );
  const perReply = new Map();
  for (const a of attachRows) {
    if (!a.reply_id) continue;
    if (!perReply.has(a.reply_id)) perReply.set(a.reply_id, []);
    perReply.get(a.reply_id).push(a);
  }
  return {
    ...ticket,
    attachments: attachRows.filter((a) => !a.reply_id),
    replies: replyRows.map((r) => ({ ...r, attachments: perReply.get(r.reply_id) || [] })),
  };
}

/**
 * The status moves the person who raised the ticket is told about (owner's
 * decision, 09/12/2026): work has started, it is fixed, or it will not be
 * done. Until then only a written reply notified anyone, so a ticket moved to
 * SHIPPED with no reply left its raiser waiting on a problem already fixed.
 * NEW and TRIAGED are Praxis's own sorting and stay quiet. The words are the
 * ones the tenant's screen uses (SHIPPED reads "Resolved" there).
 *
 * `noEmail`: that work has started is told in the app and on the phone only. An
 * email leaves when there is something to open: an answer, a fix, or a refusal
 * (owner, 26/12/2026).
 */
const STATUS_NOTICE = {
  IN_PROGRESS: { title: "Praxis is working on your ticket", body: "We have started on it.", noEmail: true },
  SHIPPED: { title: "Your ticket is resolved", body: "Open it to see the fix, and rate it." },
  DECLINED: { title: "Your ticket was declined", body: "Open it to read why." },
};

/** A ticket's type as its screen names it (support-api.ts, `kindWords`), for the email's facts. */
const KIND_WORDS = {
  SUPPORT: ["Support", "Assistance"], BUG: ["Bug", "Anomalie"], FEATURE: ["Feature", "Amélioration"],
  URGENT: ["Urgent", "Urgent"], BILLING: ["Billing", "Facturation"], SECURITY: ["Security", "Sécurité"],
  DATA: ["Data", "Données"], COMMS: ["Comms", "Communication"], REQUEST: ["Request", "Autre"],
};

async function setStatus(id, status, actorId) {
  if (!STATUSES.includes(status)) { const e = new Error("invalid status"); e.status = 422; throw e; }
  const { rows: before } = await platformDb.query(
    "SELECT status FROM platform.support_ticket WHERE ticket_id = $1",
    [id],
  );
  const { rows } = await platformDb.query(
    "UPDATE platform.support_ticket SET status = $2 WHERE ticket_id = $1 RETURNING *",
    [id, status],
  );
  if (!rows[0]) { const e = new Error("ticket not found"); e.status = 404; throw e; }
  await audit(actorId, rows[0].tenant_id, "support.status_changed", id, { status });
  const notice = STATUS_NOTICE[status];
  if (notice && before[0] && before[0].status !== status) {
    const { told, problem } = await tellCompany(rows[0], `${notice.body} Ticket: ${rows[0].title}`, { title: notice.title, about: { variant: status }, noEmail: notice.noEmail === true });
    return { ...rows[0], told, problem };
  }
  return rows[0];
}

/* ── Conversation (0105) ──────────────────────────────────────────────────── */

/**
 * Praxis answers. `is_internal` is the note the tenant must never see — the
 * tenant-side API strips internal replies at read time, so the write side is
 * where the flag is born. A public reply notifies the raiser; an internal one
 * does not, because the tenant has no in-app row to mark read and an email
 * saying "we are still looking" is the noise the thread already carries.
 */
async function reply(id, { body, isInternal = false, attachmentIds = null, authorLabel = null }, actorId) {
  const ticket = await get(id);
  const { rows } = await platformDb.query(
    "INSERT INTO platform.support_ticket_reply (ticket_id, author_side, author_label, body, is_internal) " +
      "VALUES ($1, 'PRAXIS', $2, $3, $4) RETURNING reply_id, author_side, author_label, body, is_internal, created_at",
    [id, authorLabel || null, body, !!isInternal],
  );
  const row = rows[0];
  if (attachmentIds && attachmentIds.length) {
    const { rows: linked } = await platformDb.query(
      "UPDATE platform.support_attachment SET reply_id=$2 " +
        "WHERE attachment_id = ANY($3::uuid[]) AND ticket_id=$1 AND reply_id IS NULL RETURNING attachment_id",
      [id, row.reply_id, attachmentIds],
    );
    if (linked.length !== attachmentIds.length) {
      const e = new Error("one of those attachments is not available"); e.status = 422; throw e;
    }
  }
  await audit(actorId, ticket.tenant_id, "support.reply", id, { internal: !!isInternal });

  if (isInternal) return row;
  const { told, problem } = await tellCompany(ticket, body, { about: { text: String(body || "").trim().slice(0, 900), textBy: "Praxis" } });
  return { ...row, told, problem };
}

/** The roles that look after a company's account: who hears when nobody on the ticket can. */
const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"];
/** What the company's activity log calls a change made to somebody's account, their address among them. */
const ACCOUNT_CHANGED = require("../../modules/security/app_user/app_user.events").UPDATED;

/** An address nobody has any more, and whose it was: the company's own activity log
 *  kept it when it was changed. One it cannot tell apart, two people having had it, is nobody's. */
async function whoseItWas(client, emails) {
  if (!emails.length) return [];
  const { rows } = await client.query(
    "SELECT u.user_id, u.full_name, u.status FROM (" +
      "  SELECT min(entity_ref) AS ref FROM immutable_ledger " +
      "   WHERE action = $2 AND lower(before_json->>'email') = ANY($1::text[]) " +
      "   GROUP BY lower(before_json->>'email') HAVING count(DISTINCT entity_ref) = 1" +
      ") was JOIN app_user u ON 'app_user:' || u.user_id = was.ref",
    [emails, ACCOUNT_CHANGED],
  );
  return rows;
}

/**
 * The accounts of whoever raised a ticket and whoever of the company wrote on it. By
 * the account itself first (0152): a sign-in address can change while the ticket waits,
 * and the answer then looked for one nobody had (SUP-1). By the address after, for
 * what was written before, today's holder first and then whose it was.
 */
async function writersOf(client, ticket) {
  const { rows: wrote } = await platformDb.query(
    "SELECT DISTINCT author_label, author_user_id FROM platform.support_ticket_reply WHERE ticket_id = $1 AND author_side = 'TENANT'",
    [ticket.ticket_id],
  );
  const writers = [{ id: ticket.raised_by_user_id, email: ticket.raised_by_email }, ...wrote.map((r) => ({ id: r.author_user_id, email: r.author_label }))]
    .map((w) => ({ id: w.id || null, email: w.email ? String(w.email).trim().toLowerCase() : null }))
    .filter((w) => w.id || w.email);
  if (!writers.length) return [];
  const { rows: accounts } = await client.query(
    "SELECT user_id, full_name, status, lower(email::text) AS email FROM app_user WHERE user_id = ANY($1::uuid[]) OR lower(email::text) = ANY($2::text[])",
    [writers.map((w) => w.id).filter(Boolean), writers.map((w) => w.email).filter(Boolean)],
  );
  const found = [];
  const lost = [];
  for (const w of writers) {
    const account = (w.id && accounts.find((a) => a.user_id === w.id)) || (w.email && accounts.find((a) => a.email === w.email));
    if (account) found.push(account);
    else if (w.email) lost.push(w.email);
  }
  found.push(...(await whoseItWas(client, [...new Set(lost)])));
  return [...new Map(found.map((a) => [a.user_id, a])).values()];
}

/**
 * Who hears about a ticket: its writers. When none of them has an account that is
 * open, the people who look after the company's account: an answer must not wait on
 * a ticket nobody opens (meeting of 26/12/2026). `instead` says it came to that.
 */
async function peopleOf(client, ticket) {
  const writers = (await writersOf(client, ticket)).filter((u) => u.status === "ACTIVE")
    .sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || "")));
  if (writers.length) return { people: writers, instead: false };
  const { rows } = await client.query(
    "SELECT DISTINCT u.user_id, u.full_name FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id JOIN role r ON r.role_id = ur.role_id " +
      " WHERE u.status = 'ACTIVE' AND r.code::text = ANY($1::text[]) ORDER BY u.full_name",
    [ADMIN_ROLES],
  );
  return { people: rows, instead: true };
}

/** An answer that reached nobody is a fault somebody must see, not a line in a log. */
function reportNotTold(err, ticket) {
  logger.error({ err, ticket: ticket.ticket_id }, "support answer: not told");
  require("../../shared/observability/error-reporter").report(err, {
    origin: "server", route: "platform/support/tell-company", extra: { kind: "support_answer", ticket_id: ticket.ticket_id },
  });
}

/**
 * Tell the company that Praxis answered.
 *
 * The notification rides the TENANT's own pipeline (modules/notification): the in-app
 * row lands in their bell, email and push each follow that user's answers for Support
 * Tickets (email is on until they turn it off, because they are waiting for this), and
 * the link is derived from the `support_ticket:` entity_ref by the shared entity-route
 * table.
 *
 * NEVER THROWS through to the caller: a reply that fails because the tenant DB is
 * unreachable or the SMTP relay is down would punish the person trying to help. The
 * reply row and the audit are the record.
 *
 * AND NEVER FAILS IN SILENCE. It used to: a failure was one warning in the server's log
 * while the console said "the organisation is being notified", and a company waited for
 * an answer that was on the ticket. It returns who was told and what stopped it, which
 * the console shows, and a failure is an error of the Error Center.
 *
 * It runs AS that company (`requestContext`): the console's own request belongs to none,
 * so an email sent from here had no address to open the ticket at and lost its button,
 * and an open tab was not told until its next check.
 *
 * @returns {Promise<{ told: string[], problem: string|null }>} names, and one sentence for the console
 */
async function tellCompany(ticket, body, { title = "Praxis replied to your ticket", about = {}, noEmail = false } = {}) {
  const told = [];
  const failed = [];
  let instead = false;
  try {
    const { rows } = await platformDb.query(
      "SELECT tenant_id, slug FROM platform.tenant WHERE tenant_id = $1",
      [ticket.tenant_id],
    );
    const tenant = rows[0];
    const registry = require("../tenant/registry.service");
    const meta = tenant && (await registry.resolveBySlug(tenant.slug));
    if (!meta) return { told, problem: "This organisation has no active database, so nobody was told." };

    const notifications = require("../../modules/notification/notification.service");
    const excerpt = String(body || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const facts = [
      [["Type", "Type"], { say: KIND_WORDS[ticket.kind] }],
      [["Sent", "Envoyé le"], { moment: ticket.created_at }],
    ];
    const asCompany = { tenant: tenant.slug, env: "live", requestId: requestContext.getRequestId(), viewer: SYSTEM };
    await requestContext.run(asCompany, () => registry.withTenantConnection(meta, "live", async (client) => {
      const hear = await peopleOf(client, ticket);
      instead = hear.instead;
      for (const user of hear.people) {
        const name = user.full_name || "One person";
        try {
          await notifications.notify(client, {
            userId: user.user_id,
            eventTypeKey: "support.replied",
            title,
            body: excerpt,
            about: { ...about, title: ticket.title, facts },
            entityRef: `support_ticket:${ticket.ticket_id}`,
            category: "support",
            noEmail,
            url: `/support?ticket=${encodeURIComponent(ticket.ticket_id)}`,
            ctx: { tenantMeta: meta, env: "live" },
          });
          told.push(name);
        } catch (err) {
          // One person's failure must not keep the answer from the next.
          failed.push(name);
          reportNotTold(err, ticket);
        }
      }
    }, { viewer: SYSTEM }));
  } catch (err) {
    reportNotTold(err, ticket);
    return { told, problem: "The organisation could not be reached, so nobody was told. The details are in the Error Center." };
  }
  if (failed.length) return { told, problem: `Not told: ${failed.join(", ")}. The details are in the Error Center.` };
  if (!told.length) return { told, problem: "Nobody of this organisation could be found to tell." };
  return { told, problem: instead ? "Whoever wrote this ticket has no open account any more, so the administrators were told instead." : null };
}

/** Store one screenshot against an existing ticket (Praxis side). */
async function uploadAttachment(ticketId, file, authorEmail = null) {
  if (!file || !Buffer.isBuffer(file.buffer)) { const e = new Error("no file in this upload"); e.status = 400; throw e; }
  const ext = IMAGE_TYPES[file.mimetype];
  if (!ext) { const e = new Error("Only image attachments (JPEG, PNG, WebP or GIF)"); e.status = 415; throw e; }
  if (file.buffer.length > MAX_IMAGE_BYTES) { const e = new Error("That image is larger than 10 MB"); e.status = 413; throw e; }

  const ticket = await get(ticketId);
  const key = `support/${ticket.tenant_id}/${crypto.randomUUID()}.${ext}`;
  await storage.put(file.buffer, { key, contentType: file.mimetype });
  const fileName = path.basename(file.originalname || "").slice(0, 200) || `screenshot.${ext}`;
  const { rows } = await platformDb.query(
    "INSERT INTO platform.support_attachment (ticket_id, tenant_id, storage_key, file_name, mime_type, byte_size, created_by_email) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7) " +
      "RETURNING attachment_id, ticket_id, reply_id, file_name, mime_type, byte_size, created_at",
    [ticketId, ticket.tenant_id, key, fileName, file.mimetype, file.buffer.length, authorEmail || null],
  );
  return rows[0];
}

/** One image's bytes, for the console's own viewing. Support.read is the gate. */
async function attachmentBytes(attachmentId) {
  const { rows } = await platformDb.query(
    "SELECT * FROM platform.support_attachment WHERE attachment_id=$1",
    [attachmentId],
  );
  const row = rows[0];
  if (!row) { const e = new Error("attachment not found"); e.status = 404; throw e; }
  const buffer = await storage.get(row.storage_key);
  return { buffer, mime: row.mime_type, name: row.file_name };
}

/* ── WS-M2 — support ↔ telemetry linking ─────────────────────────────────── */

/**
 * Everything already known about the reporting tenant, gathered for one ticket.
 *
 * ── WHY THIS IS A READ AND NOT A FEATURE ───────────────────────────────────
 *
 *   None of this is new data. Health, errors, backup state and usage are all
 *   already collected, all already keyed by `tenant_id`, and `support_ticket`
 *   has carried `tenant_id` since it was created. The only reason triage began
 *   from nothing was that nobody had put them on the same screen. So this is a
 *   join, and it is worth being explicit that the twenty minutes it saves per
 *   ticket were being spent re-deriving facts the platform already knew.
 *
 * ── WHY IT IS CAPTURED AT READ TIME, NOT SNAPSHOTTED ONTO THE TICKET ───────
 *
 *   The tempting alternative is to copy these figures onto the ticket row when
 *   it is filed. That answers "what did it look like when they complained",
 *   which sounds like the more useful question and is not: by the time anyone
 *   opens the ticket, what they need to know is whether it is STILL happening.
 *   The history window below covers the first question well enough, and reading
 *   live means a ticket opened during an incident and re-read after it clears
 *   shows the recovery rather than freezing the panic.
 *
 * ── WHY ONE FAILURE CANNOT LOSE THE OTHERS ─────────────────────────────────
 *
 *   Each block is independently guarded. A tenant with no health samples yet, a
 *   backup registry that has never run, or a plan with no entitlements are all
 *   NORMAL states, not errors — and a triage screen that renders nothing because
 *   one of five panels has no rows is worse than one that renders four.
 */
async function context(ticketId, { historyHours = 48 } = {}) {
  const ticket = await get(ticketId);
  const tenantId = ticket.tenant_id;

  const safe = async (label, fn, fallback = null) => {
    try {
      return await fn();
    } catch (err) {
      // Debug, not warn: "this tenant has no backups yet" is an ordinary answer
      // and logging it at warning level on every ticket open would be noise.
      logger.debug({ err, label, ticketId }, "support context block unavailable");
      return fallback;
    }
  };

  const [snapshot, current, history, backups, drill, usage, maintenance] = await Promise.all([
    // COMPOSED, NOT REIMPLEMENTED.
    //
    // `maintenance.telemetrySnapshot(slug)` already assembles health, backup
    // freshness and 7-day uptime, and it is already exposed at
    // GET /ops/telemetry/:slug — it was simply never called from the ticket
    // screen, which is why triage still started from nothing. Rebuilding those
    // three here would create a second answer to the same question that drifts
    // from the first. This adds what it does not cover and reuses what it does.
    //
    // Required lazily for the reason its own docstring gives: a static import
    // drags the whole ops stack into anything touching support tickets.
    safe("snapshot", () =>
      require("./maintenance.service").telemetrySnapshot(ticket.tenant_slug),
    ),

    // The extra health columns the snapshot does not carry — the ones that say
    // WHY, and (since WS-S1) how close to capacity the tenant is running.
    safe("health_detail", async () => {
      const { rows } = await platformDb.query(
        `SELECT error_count_24h, last_error_at, schema_behind,
                pool_utilisation_pct, pool_max, pool_total
           FROM platform.tenant_health
          WHERE tenant_id = $1
          ORDER BY captured_at DESC
          LIMIT 1`,
        [tenantId],
      );
      return rows[0] || null;
    }),

    // The window that catches an intermittent fault which has since cleared —
    // the single most common way a ticket and a dashboard disagree. Aggregated
    // rather than returned raw: a sweep every few minutes over 48 hours is
    // hundreds of rows, and triage wants "was it ever red", not a time series.
    safe("history", async () => {
      const { rows } = await platformDb.query(
        `SELECT status, count(*)::int AS samples,
                min(captured_at) AS first_seen, max(captured_at) AS last_seen
           FROM platform.tenant_health
          WHERE tenant_id = $1
            AND captured_at > now() - ($2 || ' hours')::interval
          GROUP BY status`,
        [tenantId, String(historyHours)],
      );
      const by = Object.fromEntries(rows.map((r) => [r.status, r]));
      return {
        window_hours: historyHours,
        green: by.GREEN ? by.GREEN.samples : 0,
        amber: by.AMBER ? by.AMBER.samples : 0,
        red: by.RED ? by.RED.samples : 0,
        // The flag that matters most on a triage screen: a tenant that is fine
        // NOW but was not, during the window the ticket describes.
        degraded_in_window: Boolean(by.AMBER || by.RED),
        worst_seen: by.RED ? "RED" : by.AMBER ? "AMBER" : by.GREEN ? "GREEN" : null,
        last_red_at: by.RED ? by.RED.last_seen : null,
      };
    }),

    // Last good backup and whether anything has failed since. Both, because
    // "the last run succeeded" and "nothing has failed" are different claims and
    // a data-loss ticket needs the second one.
    safe("backups", async () => {
      const { rows } = await platformDb.query(
        `SELECT
           max(finished_at) FILTER (WHERE status = 'OK'   AND kind = 'PG_DUMP') AS last_ok_dump,
           max(finished_at) FILTER (WHERE status = 'OK'   AND kind = 'OBJECT_SYNC') AS last_ok_objects,
           count(*)         FILTER (WHERE status = 'FAILED' AND started_at > now() - interval '7 days') AS failures_7d
         FROM platform.backup_run
        WHERE tenant_id = $1`,
        [tenantId],
      );
      const r = rows[0] || {};
      const lastOk = r.last_ok_dump ? new Date(r.last_ok_dump) : null;
      const ageHours = lastOk ? Math.round((Date.now() - lastOk.getTime()) / 36e5) : null;
      return {
        last_ok_dump: r.last_ok_dump || null,
        last_ok_objects: r.last_ok_objects || null,
        failures_7d: Number(r.failures_7d || 0),
        age_hours: ageHours,
        // D4 ratified RPO ≤ 24h from nightly dumps, so staleness is measured
        // against the target that was actually signed off rather than a number
        // invented here.
        stale: ageHours === null || ageHours > 24,
      };
    }),

    // Whether this tenant's backups have ever been PROVEN restorable. On a
    // data-loss ticket this is the first question worth answering and the one
    // least likely to be asked in the moment.
    safe("drill", async () => {
      const { rows } = await platformDb.query(
        `SELECT ok, rto_seconds, ran_at, restored_to
           FROM platform.restore_drill
          WHERE tenant_id = $1
          ORDER BY ran_at DESC
          LIMIT 1`,
        [tenantId],
      );
      return rows[0] || null;
    }),

    // Usage against plan — turns "it stopped letting me add someone" from an
    // investigation into a glance, which since WS-S3 started actually blocking
    // things is a ticket category that now exists.
    safe("usage", () => entitlement.statusFor(tenantId), []),

    // An announced maintenance window overlapping the report explains a whole
    // class of ticket outright.
    safe("maintenance", async () => {
      const { rows } = await platformDb.query(
        `SELECT title, starts_at, ends_at
           FROM platform.maintenance_window
          WHERE (tenant_id = $1 OR tenant_id IS NULL)
            AND ends_at   > $2::timestamptz - interval '2 hours'
            AND starts_at < now() + interval '2 hours'
          ORDER BY starts_at DESC
          LIMIT 5`,
        [tenantId, ticket.created_at],
      );
      return rows;
    }, []),
  ]);

  // The snapshot's health block is the authoritative status/reasons; the extra
  // columns read above are merged onto it rather than shadowing it.
  const health = { ...((snapshot && snapshot.health) || {}), ...(current || {}) };

  return {
    ticket,
    health,
    uptime_7d: (snapshot && snapshot.uptime_7d) || null,
    history,
    // Prefer the richer local read; fall back to the snapshot's simpler one if
    // the backup registry query failed but the snapshot's did not.
    backups: backups || (snapshot && snapshot.backup) || null,
    last_drill: drill,
    usage,
    maintenance,
    // A one-line verdict so the screen leads with an answer rather than six
    // panels the reader has to correlate themselves.
    summary: summarise({ current: health, history, backups, usage, maintenance }),
  };
}

/**
 * The headline.
 *
 * Ordered by what most often explains a ticket, and it returns the FIRST match
 * rather than a list: a triage summary that says four things says nothing. The
 * panels underneath carry the rest.
 */
function summarise({ current, history, backups, usage, maintenance }) {
  if (maintenance && maintenance.length) {
    return `Maintenance window "${maintenance[0].title}" overlaps this report.`;
  }
  if (current && current.status === "RED") {
    return `Tenant is RED now: ${(current.reasons || []).join("; ") || "no reason recorded"}.`;
  }
  const over = (usage || []).filter((u) => u.over);
  if (over.length) {
    return `Over plan limit: ${over.map((u) => `${u.label} (${u.used}/${u.limit})`).join(", ")}.`;
  }
  if (history && history.degraded_in_window && (!current || current.status === "GREEN")) {
    return `Healthy now, but was ${history.worst_seen} in the last ${history.window_hours}h — likely intermittent.`;
  }
  if (current && current.status === "AMBER") {
    return `Tenant is AMBER: ${(current.reasons || []).join("; ") || "no reason recorded"}.`;
  }
  if (backups && backups.stale) {
    return "Tenant health is fine, but its last good backup is stale — check before any data action.";
  }
  if (!current) return "No health samples recorded for this tenant yet.";
  return "Tenant healthy, within plan, backups current — no platform-side explanation.";
}

module.exports = { list, get, setStatus, reply, uploadAttachment, attachmentBytes, context, summarise, STATUSES, KINDS };
