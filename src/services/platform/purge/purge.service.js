/**
 * The purge console's service (PRG-01 to PRG-04).
 *
 * A purge goes through five steps, and each one is enforced here, not in the
 * console:
 *
 *   1. PREVIEW   the impact tree for one record of one tenant's LIVE data,
 *                with a dry run: the whole purge executed and rolled back, so
 *                "this would succeed" is a fact the database stated.
 *   2. ASK       a purge request with a written reason. Its plan is frozen and
 *                hashed, and the tenant's CEO is emailed a branded Approve
 *                link, single use, valid 72 hours (Q24).
 *   3. APPROVE   the CEO approves on the link (their name, IP and the time are
 *                kept), or Praxis attaches the CEO's signed letter when the
 *                link cannot be used. Either is the written yes.
 *   4. CODE      the admin who will run it asks for a 6-digit code, emailed to
 *                their own address, valid 10 minutes, 5 tries.
 *   5. RUN       password + code. The plan is built again inside the purge's
 *                transaction and must hash to what the CEO approved. Then the
 *                rows go, the numbers are freed, the tenant purge_log is
 *                written in the same commit, and afterwards the copy in
 *                platform.purge_log, the files to quarantine (30 days), the
 *                receipt to the CEO and a copy to Root Admins.
 *
 * LIVE only: TEST is wiped whole from the tenant page (Q3).
 *
 * The tenant connection is the tenant SUPERUSER's, because the journal's
 * delete guard opens only for the table owner (migration 15110). The
 * application's own role can never purge, whatever it sets.
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const platformDb = require("../db");
const m = require("../migrator");
const registry = require("../../tenant/registry.service");
const storage = require("../../storage.service");
const planner = require("./plan");
const executor = require("./execute");
const person = require("./person");
const batch = require("./batch");
const mail = require("./purge-mail");
const { TYPES, GROUPS } = require("./types");

const APPROVAL_HOURS = 72;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;
const QUARANTINE_DAYS = 30;

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

/* ── tenants ────────────────────────────────────────────────────────────── */

async function tenantOf(slug) {
  const meta = await registry.resolveBySlug(String(slug || ""));
  if (!meta) throw new AppError("NOT_FOUND", "Organisation not found", 404);
  const { rows } = await platformDb.query(
    "SELECT tenant_id, slug, display_name, legal_name, status FROM platform.tenant WHERE tenant_id = $1",
    [meta.tenant_id],
  );
  return { meta, tenant: rows[0] };
}

/**
 * Run fn(client) inside a transaction on the tenant's LIVE schema, as the
 * tenant superuser. ROLLBACK unless fn asks for a commit by returning
 * { commit: true, value }.
 */
async function withLive(meta, fn) {
  const cli = m.client(meta.db_name || m.tenantDbName(meta.slug), { superuser: true, host: meta.db_host || undefined, port: meta.db_port || undefined });
  await cli.connect();
  require("../../../shared/db/pg-date-types");
  try {
    await cli.query("BEGIN");
    const schema = registry.schemaFor ? registry.schemaFor(meta, "live") : meta.live_schema || "live";
    await cli.query(`SET LOCAL search_path TO "${String(schema).replace(/"/g, "")}", public`);
    const out = await fn(cli);
    if (out && out.commit) {
      await cli.query("COMMIT");
      return out.value;
    }
    await cli.query("ROLLBACK");
    return out;
  } catch (err) {
    await cli.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await cli.end().catch(() => {});
  }
}

/* ── 1. find and preview ─────────────────────────────────────────────────── */

/** The kinds of record the console offers, in its groups. */
function types() {
  return GROUPS.flatMap(([group, groupLabel, keys]) => keys.map((key) => (key === "person"
    ? { key, label: "Person", kind: "person", group, group_label: groupLabel, categories: person.CATEGORIES }
    : { key, label: TYPES[key].label, kind: "record", group, group_label: groupLabel, party: !!TYPES[key].party })));
}

/**
 * The plan for a selection: a record's impact tree, a person's handover
 * (PRG-03), or several clients, suppliers and leads at once (PRG-07).
 */
function planFor(c, sel) {
  if (sel.type === "person") return person.build(c, { id: sel.id, handover: sel.handover || {} });
  if (batch.isBatch(sel)) return batch.build(c, batch.selectionOf(sel));
  return planner.build(c, { type: sel.type, id: sel.id, exclude: sel.exclude || [], include: sel.include || [], mail: sel.mail });
}

function runnerFor(plan) {
  if (plan.kind === "batch") return batch.run;
  return plan.kind === "person" ? person.run : executor.run;
}

async function search(slug, { type, q, from, to }) {
  if (type === "person") {
    const { meta } = await tenantOf(slug);
    return withLive(meta, (c) => person.search(c, { text: q || null }));
  }
  const t = TYPES[type];
  if (!t || t.hidden) throw new AppError("PURGE_BAD_TYPE", `Unknown record type: ${type}`, 422);
  const { meta } = await tenantOf(slug);
  return withLive(meta, (c) => t.find(c, { text: q || null, from: from || null, to: to || null }));
}

/** The plan, with a dry run when nothing blocks it. */
async function preview(slug, selection) {
  const { meta } = await tenantOf(slug);
  return withLive(meta, async (c) => {
    const plan = await planFor(c, selection);
    plan.dry_run = await dryRun(c, plan);
    return plan.kind === "person" ? { ...plan, colleagues: await person.colleagues(c, selection.id) } : plan;
  });
}

async function dryRun(c, plan) {
  if (plan.kind === "batch") return batch.dryRun(c, plan);
  if (plan.blockers.length) return { ok: false, skipped: true };
  await c.query("SAVEPOINT purge_dry_run");
  try {
    const out = await runnerFor(plan)(c, plan, {
      purge_id: crypto.randomUUID(), ref: "DRY-RUN", reason: "dry run",
      actor: { name: "dry run", email: "dry-run@praxisls.invalid" }, approval: {},
    }, { dryRun: true });
    return { ok: true, counts: out.counts, total: out.total };
  } catch (err) {
    return { ok: false, message: err.message };
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT purge_dry_run");
  }
}

/* ── 2. ask ───────────────────────────────────────────────────────────────── */

async function ceoOf(c) {
  const { rows } = await c.query(
    `SELECT u.user_id, u.full_name, u.email
       FROM app_user u
       JOIN user_role ur ON ur.user_id = u.user_id
       JOIN role r ON r.role_id = ur.role_id
      WHERE r.code = 'CEO' AND u.status = 'ACTIVE'
      ORDER BY u.created_at ASC LIMIT 1`,
  );
  return rows[0] || null;
}

function newRef() {
  const d = new Date();
  const day = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const tail = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `PG-${day}-${tail}`;
}

async function platformUser(id) {
  const { rows } = await platformDb.query(
    "SELECT platform_user_id, email, full_name, role, password_hash, is_active FROM platform.platform_user WHERE platform_user_id = $1",
    [id],
  );
  const u = rows[0];
  if (!u || !u.is_active) throw new AppError("FORBIDDEN", "Your account is not active", 403);
  return u;
}

async function audit(actorId, tenantId, action, entityRef, payload, ip) {
  await platformDb.query(
    "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload, ip) VALUES ($1,$2,$3,$4,$5,$6)",
    [actorId, tenantId, action, entityRef, payload || {}, safeInet(ip)],
  );
}

function safeInet(ip) {
  const s = String(ip || "").replace(/^::ffff:/, "");
  return /^[0-9a-fA-F:.]+$/.test(s) && s.length <= 45 ? s : null;
}

function approvalLink(token) {
  const { consoleUrl } = require("../alert-routing.service");
  // The console is a HashRouter app (platform-console/src/main.tsx).
  return `${consoleUrl()}/#/purge/approve/${token}`;
}

async function createRequest(actorId, { slug, type, id, exclude = [], include = [], handover = {}, items, mail: mailChoice, reason }, ip) {
  if (!reason || String(reason).trim().length < 10) {
    throw new AppError("PURGE_REASON_REQUIRED", "Write the reason in a full sentence (at least 10 characters).", 422);
  }
  const actor = await platformUser(actorId);
  const { meta, tenant } = await tenantOf(slug);
  const { plan, ceo } = await withLive(meta, async (c) => {
    const p = await planFor(c, { type, id, exclude, include, handover, items, mail: mailChoice });
    p.dry_run = await dryRun(c, p);
    return { plan: p, ceo: await ceoOf(c) };
  });
  if (plan.blockers.length) {
    throw new AppError("PURGE_BLOCKED", plan.blockers.map((b) => b.message).join(" "), 409, { blockers: plan.blockers });
  }
  if (!plan.dry_run.ok) {
    throw new AppError("PURGE_DRY_RUN_FAILED", plan.dry_run.message || "The dry run failed.", 409);
  }

  const isBatch = plan.kind === "batch";
  const root = isBatch
    ? { type: "batch", id: plan.items[0].id, label: plan.root.what, selection: batch.selectionOf({ type, id, exclude, include, items, mail: mailChoice }) }
    : { type, id, label: executor.rootLabel(plan), selection: { exclude, include, handover: plan.handover || undefined, mail: plan.mail ? plan.mail.choice : undefined } };
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + APPROVAL_HOURS * 3600 * 1000);
  const { rows } = await platformDb.query(
    `INSERT INTO platform.purge_request
       (ref, tenant_id, root_type, root_id, root_label, selection, plan, plan_hash, reason,
        requested_by, requested_by_name, requested_by_email, ceo_user_id, ceo_name, ceo_email,
        approval_token_hash, approval_expires_at, kind)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      newRef(), tenant.tenant_id, root.type, root.id, root.label,
      JSON.stringify(root.selection), JSON.stringify(plan), plan.hash, String(reason).trim(),
      actor.platform_user_id, actor.full_name || actor.email, actor.email,
      ceo ? ceo.user_id : null, ceo ? ceo.full_name : null, ceo ? ceo.email : null,
      ceo && ceo.email ? sha256(token) : null, ceo && ceo.email ? expires.toISOString() : null,
      plan.kind === "person" ? "person" : "record",
    ],
  );
  const request = rows[0];
  await audit(actorId, tenant.tenant_id, "purge.requested", `purge:${request.purge_id}`, { ref: request.ref, root: request.root_label, total: plan.total }, ip);

  let sent = false;
  if (ceo && ceo.email) sent = await sendApproval(request, tenant, plan, token);
  return { ...publicRequest(request), approval_email_sent: sent, ceo_on_file: !!(ceo && ceo.email) };
}

async function sendApproval(request, tenant, plan, token) {
  const { consoleUrl } = require("../alert-routing.service");
  const { html, text } = mail.approvalRequest({ request, tenant, plan, link: approvalLink(token), consoleUrl: consoleUrl() });
  const out = await require("../platform-mail.service").send({
    to: request.ceo_email,
    subject: `Approval needed: ${request.kind === "person" ? "remove" : "delete"} ${request.root_label} (${request.ref})`,
    text, html,
  });
  if (out.ok) {
    await platformDb.query("UPDATE platform.purge_request SET approval_sent_at = now(), updated_at = now() WHERE purge_id = $1", [request.purge_id]);
  } else {
    logger.warn({ ref: request.ref, reason: out.reason }, "[purge] approval email not sent");
  }
  return out.ok;
}

/** A new link (the old one stops working). Only while waiting for the CEO. */
async function resendApproval(actorId, purgeId, ip) {
  const request = await getRequestRow(purgeId);
  await expireIfDue(request);
  if (!["awaiting_ceo", "expired"].includes(request.status)) {
    throw new AppError("PURGE_STATE", `This purge is ${request.status.replace("_", " ")}; there is nothing to send.`, 409);
  }
  if (!request.ceo_email) throw new AppError("PURGE_NO_CEO", "The organisation has no active CEO with an email address. Attach their signed request instead.", 409);
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + APPROVAL_HOURS * 3600 * 1000);
  const { rows } = await platformDb.query(
    `UPDATE platform.purge_request
        SET approval_token_hash = $2, approval_expires_at = $3, status = 'awaiting_ceo', updated_at = now()
      WHERE purge_id = $1 RETURNING *`,
    [purgeId, sha256(token), expires.toISOString()],
  );
  const { tenant } = await tenantById(request.tenant_id);
  const sent = await sendApproval(rows[0], tenant, rows[0].plan, token);
  await audit(actorId, request.tenant_id, "purge.approval_resent", `purge:${purgeId}`, { ref: request.ref }, ip);
  return { ...publicRequest(rows[0]), approval_email_sent: sent };
}

async function tenantById(tenantId) {
  const { rows } = await platformDb.query(
    "SELECT tenant_id, slug, display_name, legal_name FROM platform.tenant WHERE tenant_id = $1",
    [tenantId],
  );
  return { tenant: rows[0] };
}

/* ── 3. approve ───────────────────────────────────────────────────────────── */

async function requestByToken(token) {
  if (!token || String(token).length < 20) throw new AppError("PURGE_LINK_INVALID", "This link is not valid.", 404);
  const { rows } = await platformDb.query("SELECT * FROM platform.purge_request WHERE approval_token_hash = $1", [sha256(token)]);
  if (!rows[0]) throw new AppError("PURGE_LINK_INVALID", "This link is not valid, or a newer one was sent.", 404);
  return expireIfDue(rows[0]);
}

/** What the CEO sees on the approval page: enough to decide, nothing more. */
async function approvalView(token) {
  const r = await requestByToken(token);
  const { tenant } = await tenantById(r.tenant_id);
  const plan = r.plan || {};
  return {
    ref: r.ref,
    status: r.status,
    organisation: tenant ? tenant.display_name : null,
    record: r.root_label,
    reason: r.reason,
    asked_by: r.requested_by_name,
    asked_at: r.created_at,
    ceo_name: r.ceo_name,
    expires_at: r.approval_expires_at,
    counts: plan.counts || {},
    summary: mail.countsText(plan.counts),
    kind: r.kind,
    documents: (plan.kind === "person" ? [] : plan.nodes || []).filter((n) => ["root", "child", "related"].includes(n.via)).map((n) => ({ what: n.what, number: n.number, status: n.status })),
    // Several records (PRG-07): one section each.
    items: plan.kind === "batch" ? mail.batchItems(plan) : undefined,
    // What happens to the emails, for every kind but a person.
    mail: plan.mail ? { ...plan.mail, sentence: mail.mailSentence(plan.mail, plan.kind === "batch") } : undefined,
    categories: plan.employee
      ? [{ label: "Employee Record", count: 1, outcome: plan.employee.sentences.join(" ") }]
      : (plan.categories || []).map((cat) => ({ label: cat.label, count: cat.count, outcome: cat.outcome })),
    journal_entries: (plan.journal || []).length,
    numbers: (plan.numbers || []).map((n) => ({ number: n.number, outcome: n.outcome })),
    warnings: (plan.warnings || []).filter((w) => w.code !== "counted").map((w) => w.message),
    counted: (plan.warnings || []).filter((w) => w.code === "counted").map((w) => w.message),
    notes: (plan.notes || []).map((w) => w.message),
  };
}

async function decide(token, { decision, name, note }, ip) {
  const r = await requestByToken(token);
  if (r.status !== "awaiting_ceo") {
    throw new AppError("PURGE_STATE", r.status === "expired" ? "This link has expired. Ask Praxis LS to send a new one." : "This request was already answered.", 409);
  }
  const signer = String(name || "").trim();
  if (signer.length < 2) throw new AppError("PURGE_NAME_REQUIRED", "Type your full name to sign your answer.", 422);
  if (decision === "approve") {
    const { rows } = await platformDb.query(
      `UPDATE platform.purge_request
          SET status = 'approved', approved_via = 'link', approved_at = now(), approved_ip = $2,
              approved_by_name = $3, approval_token_hash = NULL, updated_at = now()
        WHERE purge_id = $1 AND status = 'awaiting_ceo' RETURNING *`,
      [r.purge_id, safeInet(ip), signer],
    );
    if (!rows[0]) throw new AppError("PURGE_STATE", "This request was already answered.", 409);
    await audit(null, r.tenant_id, "purge.approved", `purge:${r.purge_id}`, { ref: r.ref, via: "link", by: signer }, ip);
    return { status: "approved", ref: r.ref };
  }
  if (decision === "decline") {
    const { rows } = await platformDb.query(
      `UPDATE platform.purge_request
          SET status = 'declined', declined_at = now(), decline_note = $2, approved_by_name = $3,
              approval_token_hash = NULL, updated_at = now()
        WHERE purge_id = $1 AND status = 'awaiting_ceo' RETURNING *`,
      [r.purge_id, note ? String(note).slice(0, 2000) : null, signer],
    );
    if (!rows[0]) throw new AppError("PURGE_STATE", "This request was already answered.", 409);
    await audit(null, r.tenant_id, "purge.declined", `purge:${r.purge_id}`, { ref: r.ref, by: signer }, ip);
    return { status: "declined", ref: r.ref };
  }
  throw new AppError("PURGE_BAD_DECISION", "Answer approve or decline.", 422);
}

/** The fallback: Praxis attaches the CEO's signed letter or exported email. */
async function attachApproval(actorId, purgeId, { file, signedBy }, ip) {
  const r = await expireIfDue(await getRequestRow(purgeId));
  if (!["awaiting_ceo", "expired"].includes(r.status)) {
    throw new AppError("PURGE_STATE", `This purge is ${r.status.replace("_", " ")}.`, 409);
  }
  if (!file || !file.buffer || !file.buffer.length) throw new AppError("PURGE_FILE_REQUIRED", "Attach the CEO's signed request.", 422);
  const signer = String(signedBy || "").trim();
  if (signer.length < 2) throw new AppError("PURGE_NAME_REQUIRED", "Name the person who signed it.", 422);
  const safeName = String(file.originalname || "approval").replace(/[^A-Za-z0-9._ -]/g, "_").slice(-80) || "approval";
  const key = `purge-approvals/${r.purge_id}/${Date.now()}-${safeName.replace(/\s+/g, "_")}`;
  await storage.put(file.buffer, { key, contentType: file.mimetype || "application/octet-stream" });
  const { rows } = await platformDb.query(
    `UPDATE platform.purge_request
        SET status = 'approved', approved_via = 'document', approved_at = now(), approved_by_name = $2,
            approval_doc_key = $3, approval_doc_name = $4, approval_doc_sha256 = $5,
            approval_token_hash = NULL, updated_at = now()
      WHERE purge_id = $1 RETURNING *`,
    [purgeId, signer, key, safeName, crypto.createHash("sha256").update(file.buffer).digest("hex")],
  );
  await audit(actorId, r.tenant_id, "purge.approved", `purge:${purgeId}`, { ref: r.ref, via: "document", by: signer, file: safeName }, ip);
  return publicRequest(rows[0]);
}

async function cancel(actorId, purgeId, ip) {
  const { rows } = await platformDb.query(
    `UPDATE platform.purge_request SET status = 'cancelled', approval_token_hash = NULL, updated_at = now()
      WHERE purge_id = $1 AND status IN ('awaiting_ceo', 'approved', 'expired') RETURNING *`,
    [purgeId],
  );
  if (!rows[0]) throw new AppError("PURGE_STATE", "Only a purge that has not run can be cancelled.", 409);
  await audit(actorId, rows[0].tenant_id, "purge.cancelled", `purge:${purgeId}`, { ref: rows[0].ref }, ip);
  return publicRequest(rows[0]);
}

/* ── 4. code ──────────────────────────────────────────────────────────────── */

async function sendCode(actorId, purgeId, ip) {
  const r = await getRequestRow(purgeId);
  if (r.status !== "approved") throw new AppError("PURGE_STATE", "A code can be sent only once the CEO has approved.", 409);
  const user = await platformUser(actorId);
  const { rows: recent } = await platformDb.query(
    `SELECT count(*)::int AS n FROM platform.purge_code
      WHERE platform_user_id = $1 AND created_at > now() - interval '15 minutes'`,
    [actorId],
  );
  if (recent[0].n >= 5) throw new AppError("PURGE_CODE_LIMIT", "Too many codes asked for. Wait 15 minutes.", 429);
  const digits = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const codeId = crypto.randomUUID();
  await platformDb.query(
    `INSERT INTO platform.purge_code (code_id, purge_id, platform_user_id, code_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval)`,
    [codeId, purgeId, actorId, sha256(`${codeId}:${digits}`), String(CODE_MINUTES)],
  );
  const { tenant } = await tenantById(r.tenant_id);
  const { consoleUrl } = require("../alert-routing.service");
  const { html, text } = mail.code({ request: r, tenant, user, code: digits, minutes: CODE_MINUTES, consoleUrl: consoleUrl() });
  const out = await require("../platform-mail.service").send({ to: user.email, subject: `Purge code for ${r.ref}`, text, html });
  if (!out.ok) throw new AppError("EMAIL_SEND_FAILED", "The code could not be emailed. Check the mail settings and try again.", 502);
  await audit(actorId, r.tenant_id, "purge.code_sent", `purge:${purgeId}`, { ref: r.ref }, ip);
  return { sent_to: maskEmail(user.email), expires_in_minutes: CODE_MINUTES };
}

function maskEmail(email) {
  const [name, domain] = String(email).split("@");
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

async function checkCode(actorId, purgeId, digits) {
  const { rows } = await platformDb.query(
    `SELECT * FROM platform.purge_code
      WHERE purge_id = $1 AND platform_user_id = $2 AND used_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [purgeId, actorId],
  );
  const code = rows[0];
  if (!code) throw new AppError("PURGE_CODE_INVALID", "Ask for a code first.", 403);
  if (new Date(code.expires_at).getTime() < Date.now()) throw new AppError("PURGE_CODE_EXPIRED", "That code has expired. Ask for a new one.", 403);
  if (code.attempts >= CODE_TRIES) throw new AppError("PURGE_CODE_LOCKED", "Too many wrong codes. Ask for a new one.", 403);
  const ok = crypto.timingSafeEqual(Buffer.from(code.code_hash), Buffer.from(sha256(`${code.code_id}:${String(digits || "")}`)));
  if (!ok) {
    await platformDb.query("UPDATE platform.purge_code SET attempts = attempts + 1 WHERE code_id = $1", [code.code_id]);
    throw new AppError("PURGE_CODE_INVALID", "That code is not right.", 403);
  }
  return code;
}

/* ── 5. run ───────────────────────────────────────────────────────────────── */

async function run(actorId, purgeId, { password, code, acknowledge_sent: ackSent }, ip) {
  const r = await getRequestRow(purgeId);
  if (r.status !== "approved") throw new AppError("PURGE_STATE", "This purge is not approved.", 409);
  const user = await platformUser(actorId);
  const passwordOk = await argon2.verify(user.password_hash, String(password || "")).catch(() => false);
  // 403, not 401: the console reads 401 as "signed out" (quick-pin.service).
  if (!passwordOk) throw new AppError("INVALID_CURRENT_PASSWORD", "That's not your current password.", 403);
  const codeRow = await checkCode(actorId, purgeId, code);
  if (r.plan && Array.isArray(r.plan.warnings) && r.plan.warnings.length && ackSent !== true) {
    throw new AppError("PURGE_ACK_REQUIRED", "Somebody outside already has some of these or an approved check already counted them. Confirm you still want them deleted.", 409);
  }
  // The code is spent whatever happens next.
  await platformDb.query("UPDATE platform.purge_code SET used_at = now() WHERE code_id = $1", [codeRow.code_id]);

  const { meta, tenant } = await tenantOf((await tenantById(r.tenant_id)).tenant.slug);
  const approval = {
    via: r.approved_via, by: r.approved_by_name, at: r.approved_at, ip: r.approved_ip,
    ceo_name: r.ceo_name, ceo_email: r.ceo_email,
    document: r.approval_doc_key ? { name: r.approval_doc_name, sha256: r.approval_doc_sha256 } : null,
  };
  const actor = { name: user.full_name || user.email, email: user.email, ip: safeInet(ip) };
  let result;
  try {
    result = await withLive(meta, async (c) => {
      const selection = r.selection || {};
      const plan = r.root_type === "batch"
        ? await batch.build(c, selection)
        : await planFor(c, { type: r.root_type, id: r.root_id, exclude: selection.exclude || [], include: selection.include || [], handover: selection.handover || {}, mail: selection.mail });
      if (plan.hash !== r.plan_hash) {
        throw new AppError("PURGE_PLAN_CHANGED", "The records changed since the CEO approved this purge. Cancel it and ask again, so the CEO approves what would really be deleted.", 409);
      }
      const out = await runnerFor(plan)(c, plan, { purge_id: r.purge_id, ref: r.ref, kind: r.kind, reason: r.reason, actor, approval });
      return { commit: true, value: out };
    });
  } catch (err) {
    if (err.code !== "PURGE_PLAN_CHANGED") {
      await platformDb.query(
        "UPDATE platform.purge_request SET status = 'failed', failure = $2, updated_at = now() WHERE purge_id = $1",
        [purgeId, String(err.message || err).slice(0, 2000)],
      );
    }
    await audit(actorId, r.tenant_id, "purge.failed", `purge:${purgeId}`, { ref: r.ref, error: String(err.message || err).slice(0, 500) }, ip);
    throw err;
  }

  // Committed. Everything below is after the fact and must not undo it.
  if (result.sessions) await forgetPerson(tenant.slug, r.root_id, result.sessions);
  const quarantine = await quarantineFiles(tenant.slug, r.purge_id, result.files);
  const until = quarantine.moved.length ? new Date(Date.now() + QUARANTINE_DAYS * 86400000).toISOString() : null;
  const summary = {
    counts: result.counts, total: result.total, numbers: result.numbers, journal: result.journal,
    unlinked: result.unlinked, files: quarantine.files, snapshot_sha256: result.snapshot_sha256,
    outcome: result.outcome || undefined, account: result.account || undefined,
    actor_name: actor.name, mirrored: false,
  };
  await platformDb.query(
    `UPDATE platform.purge_request
        SET status = 'executed', executed_at = now(), executed_by = $2, result = $3,
            quarantine_prefix = $4, quarantine_until = $5, updated_at = now()
      WHERE purge_id = $1`,
    [purgeId, actorId, JSON.stringify(summary), quarantine.moved.length ? quarantine.prefix : null, until],
  );
  summary.mirrored = await mirror({ ...r, executed_by: actorId }, tenant, actor, approval, result, quarantine.files);
  if (summary.mirrored) {
    await platformDb.query("UPDATE platform.purge_request SET result = $2 WHERE purge_id = $1", [purgeId, JSON.stringify(summary)]);
  }
  await audit(actorId, r.tenant_id, "purge.executed", `purge:${purgeId}`, { ref: r.ref, total: result.total, counts: result.counts }, ip);
  await sendReceipt({ ...r, status: "executed" }, tenant, { ...result, actor_name: actor.name }, until);
  return { ...publicRequest({ ...r, status: "executed", result: summary, quarantine_until: until }), result: summary };
}

/**
 * The platform's own copy of the log, one line per item (a request of several
 * clients, suppliers and leads has several). Insert only; a retry is harmless
 * (UNIQUE purge_id, item).
 */
async function mirror(r, tenant, actor, approval, result, files) {
  const lines = result.lines || [{
    item: 0, root_type: r.root_type, root_id: r.root_id, root_label: r.root_label, counts: result.counts,
    numbers: result.numbers, journal: result.journal, files, unlinked: result.unlinked,
    snapshot: result.snapshot, snapshot_sha256: result.snapshot_sha256,
  }];
  // A line's files, as the quarantine left them.
  const quarantined = new Map((files || []).map((f) => [f.doc_id, f]));
  try {
    for (const l of lines) {
      const lineFiles = result.lines ? (l.files || []).map((f) => quarantined.get(f.doc_id) || f) : l.files;
      await platformDb.query(
        `INSERT INTO platform.purge_log
           (purge_id, ref, tenant_id, tenant_slug, env, kind, root_type, root_id, root_label, reason,
            actor_id, actor_name, actor_email, actor_ip, approval, counts, numbers, journal, files, unlinked,
            snapshot, snapshot_sha256, item)
         VALUES ($1,$2,$3,$4,'live',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
         ON CONFLICT (purge_id, item) DO NOTHING`,
        [
          r.purge_id, r.ref, tenant.tenant_id, tenant.slug, r.kind || "record", l.root_type, l.root_id, l.root_label, r.reason,
          r.executed_by || null, actor.name, actor.email, actor.ip || null, JSON.stringify(approval),
          JSON.stringify(l.counts), JSON.stringify(l.numbers), JSON.stringify(l.journal),
          JSON.stringify(lineFiles || []), JSON.stringify(l.unlinked), JSON.stringify(l.snapshot), l.snapshot_sha256, l.item || 0,
        ],
      );
    }
    return true;
  } catch (err) {
    // The tenant's own purge_log already holds every byte of this; the daily
    // sweep copies it across when the platform database answers again.
    logger.error({ err, ref: r.ref }, "[purge] platform log copy failed; the sweep will retry");
    return false;
  }
}

async function sendReceipt(r, tenant, result, until) {
  const { consoleUrl } = require("../alert-routing.service");
  const { html, text } = mail.receipt({ request: r, tenant, result, quarantineUntil: until, consoleUrl: consoleUrl() });
  const { rows: roots } = await platformDb.query(
    `SELECT email FROM platform.platform_user WHERE role = 'PLATFORM_ROOT_ADMIN' AND is_active`,
  );
  const to = [r.ceo_email, ...roots.map((x) => x.email)].filter(Boolean);
  const out = await require("../platform-mail.service").send({ to: [...new Set(to)], subject: `${r.kind === "person" ? "Removed" : "Deleted"}: ${r.root_label} (${r.ref})`, text, html });
  if (!out.ok) logger.warn({ ref: r.ref, reason: out.reason }, "[purge] receipt not sent");
}

/**
 * A removed person's cached identity and session index live in Redis, keyed by
 * tenant. Dropped after the commit, best effort: the sessions are already dead
 * in the database, so the cache only shortens how long a stale entry lasts.
 */
async function forgetPerson(slug, userId, sessionIds) {
  try {
    const requestContext = require("../../../config/request-context");
    const identityCache = require("../../../shared/cache/identity-cache");
    const sessionStore = require("../../../shared/cache/session-store");
    await requestContext.run({ tenant: slug, viewer: "system" }, async () => {
      await identityCache.invalidateUser(userId);
      await Promise.allSettled(sessionIds.map((sid) => sessionStore.removeSession(sid, userId)));
    });
  } catch (err) {
    logger.warn({ err, userId }, "[purge] cached sign-in of a removed person not cleared; it expires by itself");
  }
}

/* ── files: 30 days in quarantine, then destroyed ──────────────────────────── */

async function quarantineFiles(slug, purgeId, files) {
  const prefix = `purge-quarantine/${slug}/${purgeId}`;
  const moved = [];
  const out = [];
  const { byteKeysFor } = require("../../../modules/vault/document_vault/attachment_outbox.service");
  for (const f of files) {
    if (f.pending || !f.storage_path) {
      out.push({ ...f, quarantine_key: null, outcome: "no bytes" });
      continue;
    }
    const base = String(f.storage_path).split("/").pop().replace(/[^A-Za-z0-9._-]/g, "_");
    const qkey = `${prefix}/${f.doc_id}-${base}`;
    try {
      const bytes = await storage.get(f.storage_path);
      await storage.put(bytes, { key: qkey, contentType: "application/octet-stream" });
      for (const k of byteKeysFor(f.storage_path, [])) {
        await storage.delete(k).catch((err) => {
          if (err && err.code !== "ENOENT") logger.warn({ err, key: k }, "[purge] derivative not deleted");
        });
      }
      moved.push(qkey);
      out.push({ doc_id: f.doc_id, name: f.name, quarantine_key: qkey, outcome: "quarantined" });
    } catch (err) {
      logger.warn({ err, key: f.storage_path }, "[purge] file not moved to quarantine");
      out.push({ doc_id: f.doc_id, name: f.name, quarantine_key: null, outcome: err && err.code === "ENOENT" ? "already gone" : "not moved" });
    }
  }
  return { prefix, moved, files: out };
}

/** Every six hours: destroy quarantined files after 30 days, expire stale links, re-copy logs. */
async function sweep() {
  const result = { destroyed: 0, expired: 0, mirrored: 0 };
  const { rows: due } = await platformDb.query(
    `SELECT purge_id, result FROM platform.purge_request
      WHERE quarantine_until IS NOT NULL AND quarantine_until < now() AND quarantine_cleared_at IS NULL`,
  );
  for (const r of due) {
    for (const f of (r.result && r.result.files) || []) {
      if (!f.quarantine_key) continue;
      await storage.delete(f.quarantine_key).then(() => { result.destroyed += 1; }).catch((err) => {
        if (err && err.code !== "ENOENT") logger.warn({ err, key: f.quarantine_key }, "[purge] quarantined file not destroyed");
      });
    }
    await platformDb.query("UPDATE platform.purge_request SET quarantine_cleared_at = now() WHERE purge_id = $1", [r.purge_id]);
  }
  const ex = await platformDb.query(
    `UPDATE platform.purge_request SET status = 'expired', approval_token_hash = NULL, updated_at = now()
      WHERE status = 'awaiting_ceo' AND approval_expires_at < now()`,
  );
  result.expired = ex.rowCount || 0;
  const { rows: unmirrored } = await platformDb.query(
    `SELECT pr.* FROM platform.purge_request pr
      WHERE pr.status = 'executed' AND NOT EXISTS (SELECT 1 FROM platform.purge_log l WHERE l.purge_id = pr.purge_id)
      LIMIT 20`,
  );
  for (const r of unmirrored) {
    try {
      const { tenant } = await tenantById(r.tenant_id);
      const { meta } = await tenantOf(tenant.slug);
      const rows = await withLive(meta, async (c) => (await c.query("SELECT * FROM purge_log WHERE purge_id = $1 ORDER BY item", [r.purge_id])).rows);
      if (!rows.length) continue;
      const row = rows[0];
      const lines = rows.map((x) => ({
        item: x.item || 0, root_type: x.root_type, root_id: x.root_id, root_label: x.root_label, counts: x.counts,
        numbers: x.numbers, journal: x.journal, files: x.files, unlinked: x.unlinked, snapshot: x.snapshot, snapshot_sha256: x.snapshot_sha256,
      }));
      const ok = await mirror(r, tenant, { name: row.actor_name, email: row.actor_email, ip: row.actor_ip }, row.approval, { lines }, []);
      if (ok) result.mirrored += 1;
    } catch (err) {
      logger.warn({ err, ref: r.ref }, "[purge] log copy retry failed");
    }
  }
  return result;
}

/* ── reading ──────────────────────────────────────────────────────────────── */

async function expireIfDue(r) {
  if (r.status === "awaiting_ceo" && r.approval_expires_at && new Date(r.approval_expires_at).getTime() < Date.now()) {
    const { rows } = await platformDb.query(
      `UPDATE platform.purge_request SET status = 'expired', approval_token_hash = NULL, updated_at = now()
        WHERE purge_id = $1 AND status = 'awaiting_ceo' RETURNING *`,
      [r.purge_id],
    );
    return rows[0] || { ...r, status: "expired" };
  }
  return r;
}

async function getRequestRow(purgeId) {
  const { rows } = await platformDb.query("SELECT * FROM platform.purge_request WHERE purge_id = $1", [purgeId]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "Purge not found", 404);
  return rows[0];
}

/** A request as the console shows it: never the token hash. */
function publicRequest(r) {
  const rest = { ...r };
  delete rest.approval_token_hash;
  return rest;
}

async function listRequests({ slug, status, limit = 50 }) {
  const params = [];
  const where = [];
  if (slug) {
    params.push(slug);
    where.push(`t.slug = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`pr.status = $${params.length}`);
  }
  params.push(Math.min(Number(limit) || 50, 200));
  const { rows } = await platformDb.query(
    `SELECT pr.purge_id, pr.ref, pr.status, pr.kind, pr.root_type, pr.root_label, pr.reason, pr.requested_by_name,
            pr.ceo_name, pr.approved_via, pr.approved_by_name, pr.approved_at, pr.approval_expires_at,
            pr.executed_at, pr.created_at, pr.quarantine_until, t.slug AS tenant_slug, t.display_name AS tenant_name,
            (pr.plan->>'total')::int AS total
       FROM platform.purge_request pr JOIN platform.tenant t ON t.tenant_id = pr.tenant_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY pr.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

async function getRequest(purgeId) {
  const r = await expireIfDue(await getRequestRow(purgeId));
  const { tenant } = await tenantById(r.tenant_id);
  return { ...publicRequest(r), tenant_slug: tenant.slug, tenant_name: tenant.display_name };
}

async function listLog({ slug, limit = 50 }) {
  const params = [];
  let where = "";
  if (slug) {
    params.push(slug);
    where = `WHERE tenant_slug = $1`;
  }
  params.push(Math.min(Number(limit) || 50, 200));
  const { rows } = await platformDb.query(
    `SELECT log_id, purge_id, ref, tenant_slug, kind, root_type, root_label, reason, actor_name, approval,
            counts, snapshot_sha256, created_at
       FROM platform.purge_log ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/** A purge's log: its one line, or for a request of several records, every line under the first. */
async function getLog(purgeId) {
  const { rows } = await platformDb.query("SELECT * FROM platform.purge_log WHERE purge_id = $1 ORDER BY item", [purgeId]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "No log for that purge", 404);
  return rows.length === 1 ? rows[0] : { ...rows[0], lines: rows };
}

/** A quarantined file, while it is still kept. */
async function quarantinedFile(purgeId, docId) {
  const r = await getRequestRow(purgeId);
  if (!r.quarantine_until || r.quarantine_cleared_at) throw new AppError("PURGE_FILES_GONE", "The files of this purge were destroyed after 30 days.", 410);
  const f = ((r.result && r.result.files) || []).find((x) => x.doc_id === docId && x.quarantine_key);
  if (!f) throw new AppError("NOT_FOUND", "File not found", 404);
  return { name: f.name, bytes: await storage.get(f.quarantine_key) };
}

module.exports = {
  types, search, preview, createRequest, resendApproval, approvalView, decide, attachApproval, cancel,
  sendCode, run, sweep, listRequests, getRequest, listLog, getLog, quarantinedFile,
  APPROVAL_HOURS, CODE_MINUTES, CODE_TRIES, QUARANTINE_DAYS,
  _test: { maskEmail, safeInet, newRef, sha256 },
};
