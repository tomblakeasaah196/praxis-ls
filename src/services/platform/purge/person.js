/**
 * Removing a person (PRG-03, Q22; answered 10/12/2026).
 *
 * A person is never deleted: their name stays in every record they touched
 * (Q13). What goes is their hold on live work. For each category the admin
 * either names a colleague, who takes it over, or leaves it unticked, and then
 * the default below applies:
 *
 *   files      open operation files they own          -> owner cleared
 *   tasks      their open tasks                        -> deleted
 *              onboarding items given to them          -> unassigned
 *   clients    clients, suppliers, leads, quote
 *              requests they manage                    -> owner cleared
 *   approvals  approvals waiting on them               -> unassigned (the
 *                                                         chain's role decides)
 *   mailbox    their personal mailboxes                -> archived
 *              conversations assigned to them          -> unassigned
 *   documents  their uploads filed against nothing     -> deleted, file kept
 *                                                         30 days in quarantine
 *
 * Whatever is chosen, their access to every mailbox is revoked, the login is
 * closed (SUSPENDED, every session killed, reset links and the quick PIN
 * voided, push devices removed) and their employee record is marked
 * TERMINATED with today's date when it is not already.
 *
 * Closed files, done tasks and decided approvals keep the person's name: that
 * is history, not work.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");

// content_hash is a file's fingerprint, not a secret, and is kept.
const SECRET = /password|secret|token|totp|recovery|(?<!content)_hash$/i;

/** A row as the snapshot keeps it: never a credential. */
function scrub(row) {
  const out = {};
  for (const [k, v] of Object.entries(row || {})) if (!SECRET.test(k)) out[k] = v;
  return out;
}

/**
 * Each source: what rows it holds for the person, and what happens to each.
 * `keep` is the action when handed over, `drop` when not. Both are
 * { set: value } on `column`, or "delete"/"soft_delete"/"archive".
 */
const SOURCES = [
  {
    category: "files", table: "dossier", pk: "dossier_id", column: "owner_ops_id", what: "Operation File (operations owner)",
    where: "owner_ops_id = $1 AND status IN ('DRAFT', 'OPEN', 'IN_PROGRESS')", label: "ref", drop: "clear",
  },
  {
    category: "files", table: "dossier", pk: "dossier_id", column: "owner_sales_id", what: "Operation File (sales owner)",
    where: "owner_sales_id = $1 AND status IN ('DRAFT', 'OPEN', 'IN_PROGRESS')", label: "ref", drop: "clear",
  },
  {
    category: "tasks", table: "task", pk: "task_id", column: "assigned_to", what: "Task",
    where: "assigned_to = $1 AND NOT is_deleted AND status IN ('TO_DO', 'IN_PROGRESS', 'IN_REVIEW')", label: "title", drop: "soft_delete",
  },
  {
    category: "tasks", table: "onboarding_item", pk: "onboarding_item_id", column: "assigned_to", what: "Onboarding Item",
    where: "assigned_to = $1 AND NOT is_done", label: "label", drop: "clear",
  },
  {
    category: "clients", table: "client_master", pk: "client_id", column: "relationship_manager_user_id", what: "Client",
    where: "relationship_manager_user_id = $1", label: "COALESCE(trading_name, name, legal_name)", drop: "clear",
  },
  {
    category: "clients", table: "supplier_master", pk: "supplier_id", column: "relationship_manager_user_id", what: "Supplier",
    where: "relationship_manager_user_id = $1", label: "COALESCE(trading_name, name, legal_name)", drop: "clear",
  },
  {
    category: "clients", table: "lead", pk: "lead_id", column: "owner_user_id", what: "Lead",
    where: "owner_user_id = $1", label: "COALESCE(company_name, contact_name, public_ref)", drop: "clear",
  },
  {
    category: "clients", table: "quote_request", pk: "quote_request_id", column: "owner_user_id", what: "Quote Request",
    where: "owner_user_id = $1", label: "COALESCE(title, public_ref, requester_name)", drop: "clear",
  },
  {
    category: "approvals", table: "approval_task", pk: "approval_task_id", column: "assigned_user_id", what: "Approval",
    where: "assigned_user_id = $1 AND status = 'PENDING'", label: "entity_ref", drop: "clear",
  },
  {
    category: "mailbox", table: "email_connection", pk: "email_connection_id", column: "owner_user_id", what: "Personal Mailbox",
    where: "owner_user_id = $1 AND kind = 'PERSONAL' AND archived_at IS NULL", label: "email_address", drop: "archive", keep: "share",
  },
  {
    category: "mailbox", table: "email_thread", pk: "email_thread_id", column: "assigned_user_id", what: "Assigned Conversation",
    where: "assigned_user_id = $1", label: "COALESCE(subject, email_thread_id::text)", drop: "clear",
  },
  {
    category: "documents", table: "document_vault", pk: "doc_id", column: "uploaded_by", what: "Document",
    where: "uploaded_by = $1 AND entity_ref IS NULL AND dossier_id IS NULL AND client_id IS NULL AND status <> 'ARCHIVED'",
    label: "COALESCE(title, original_name, doc_type)", drop: "delete",
  },
];

const CATEGORIES = [
  { key: "files", label: "Open Operation Files", unticked: "The files stay, with no owner." },
  { key: "tasks", label: "Open Tasks", unticked: "Their open tasks are deleted; onboarding items are unassigned." },
  { key: "clients", label: "Clients, Suppliers and Leads", unticked: "They stay, with no account manager." },
  { key: "approvals", label: "Pending Approvals", unticked: "They are unassigned; the approval chain's role decides." },
  { key: "mailbox", label: "Mailbox Access", unticked: "Their personal mailboxes are archived; nobody else gets access." },
  { key: "documents", label: "Their Own Documents", unticked: "Documents they uploaded and filed against nothing are deleted." },
];
const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

/** Some tables are optional in older schemas; a missing one holds nothing. */
async function tableExists(c, table) {
  const { rows } = await c.query("SELECT to_regclass($1) IS NOT NULL AS ok", [table]);
  return rows[0].ok;
}

async function personOf(c, userId) {
  const { rows } = await c.query(
    `SELECT u.user_id, u.full_name, u.email, u.status, u.employee_id,
            e.status AS employee_status, e.terminated_on,
            COALESCE((SELECT array_agg(r.code::text ORDER BY r.code::text) FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = u.user_id), '{}'::text[]) AS roles
       FROM app_user u LEFT JOIN employee e ON e.employee_id = u.employee_id
      WHERE u.user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

/** People who can take work over: active, not the person leaving. */
async function colleagues(c, exceptId) {
  const { rows } = await c.query(
    `SELECT user_id, full_name, email FROM app_user
      WHERE status = 'ACTIVE' AND user_id <> $1 ORDER BY full_name LIMIT 500`,
    [exceptId],
  );
  return rows;
}

async function search(c, { text }) {
  const params = [];
  let where = "";
  if (text) {
    params.push(`%${String(text).trim()}%`);
    where = "WHERE u.full_name ILIKE $1 OR u.email::text ILIKE $1";
  }
  const { rows } = await c.query(
    `SELECT u.user_id AS id, u.full_name AS label, u.email::text AS number, u.status, u.created_at AS date
       FROM app_user u ${where} ORDER BY u.full_name LIMIT 25`,
    params,
  );
  return rows.map((r) => ({ ...r, what: "Person" }));
}

/**
 * The person's plan: every row each category holds, and what will happen to
 * it given the handover. `handover` is { files: userId|null, ... }.
 */
async function build(c, { id, handover = {} }) {
  const person = await personOf(c, id);
  if (!person) throw new AppError("NOT_FOUND", "Person not found", 404);
  const blockers = [];
  if (person.roles.includes("CEO") && person.status === "ACTIVE") {
    const { rows } = await c.query(
      `SELECT count(DISTINCT u.user_id)::int AS n FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id
         JOIN role r ON r.role_id = ur.role_id WHERE r.code = 'CEO' AND u.status = 'ACTIVE'`,
    );
    if (rows[0].n <= 1) blockers.push({ code: "last_ceo", message: "This is the only active CEO. Give another person the CEO role first." });
  }

  const people = await colleagues(c, id);
  const byId = new Map(people.map((p) => [p.user_id, p]));
  const chosen = {};
  for (const key of CATEGORY_KEYS) {
    const to = handover[key] || null;
    if (to && !byId.has(to)) {
      blockers.push({ code: "bad_colleague", message: `The colleague chosen for ${key} is not an active user.` });
      chosen[key] = null;
    } else chosen[key] = to;
  }

  const items = [];
  for (const s of SOURCES) {
    if (!(await tableExists(c, s.table))) continue;
    const { rows } = await c.query(
      `SELECT ${s.pk}::text AS id, ${s.label} AS label FROM ${s.table} WHERE ${s.where} ORDER BY 2 NULLS LAST LIMIT 5000`,
      [id],
    );
    for (const r of rows) {
      items.push({ key: `${s.table}:${r.id}:${s.column}`, category: s.category, table: s.table, pk: s.pk, column: s.column, id: r.id, what: s.what, label: r.label || null });
    }
  }
  const { rows: memberships } = await c.query(
    `SELECT m.email_connection_member_id::text AS id, ec.email_address::text AS label
       FROM email_connection_member m JOIN email_connection ec ON ec.email_connection_id = m.email_connection_id
      WHERE m.user_id = $1 AND m.revoked_at IS NULL`,
    [id],
  );

  const categories = CATEGORIES.map((cat) => {
    const mine = items.filter((i) => i.category === cat.key);
    const to = chosen[cat.key];
    return {
      key: cat.key,
      label: cat.label,
      count: mine.length,
      items: mine.slice(0, 50).map((i) => ({ what: i.what, label: i.label })),
      handover_to: to,
      handover_name: to ? byId.get(to).full_name : null,
      outcome: to ? `Handed over to ${byId.get(to).full_name}.` : cat.unticked,
    };
  });

  const counts = {};
  for (const cat of categories) if (cat.count) counts[cat.key] = cat.count;
  const body = { id, items: items.map((i) => i.key).sort(), handover: CATEGORY_KEYS.map((k) => `${k}=${chosen[k] || ""}`) };
  const plan = {
    kind: "person",
    root: { type: "person", id, what: "Person", number: person.full_name, email: person.email },
    person: { user_id: person.user_id, full_name: person.full_name, email: person.email, status: person.status, roles: person.roles, employee_id: person.employee_id, employee_status: person.employee_status },
    categories,
    handover: chosen,
    mailbox_access: memberships.map((m) => m.label),
    blockers,
    warnings: [],
    nodes: [],
    journal: [],
    numbers: [],
    unlink: [],
    counts,
    total: items.length,
    hash: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex"),
  };
  Object.defineProperty(plan, "items", { value: items, enumerable: false });
  Object.defineProperty(plan, "colleagues", { value: people, enumerable: false });
  return plan;
}

const actionFor = (item, to) => {
  const s = SOURCES.find((x) => x.table === item.table && x.column === item.column);
  if (to) return s.keep || "assign";
  return s.drop;
};

/**
 * Apply the plan inside the caller's transaction. Returns what the log keeps.
 * `meta` is { purge_id, ref, reason, actor, approval }; dryRun skips the log.
 */
async function run(c, plan, meta, { dryRun = false } = {}) {
  if (plan.blockers.length) {
    throw new AppError("PURGE_BLOCKED", plan.blockers.map((b) => b.message).join(" "), 409, { blockers: plan.blockers });
  }
  const id = plan.root.id;
  const snapshot = { rows: [], account: null };
  const outcome = {};
  const files = [];
  const bump = (cat, what) => {
    outcome[cat] = outcome[cat] || {};
    outcome[cat][what] = (outcome[cat][what] || 0) + 1;
  };

  for (const item of plan.items) {
    const to = plan.handover[item.category] || null;
    const action = actionFor(item, to);
    const { rows: [before] } = await c.query(`SELECT * FROM ${item.table} WHERE ${item.pk} = $1`, [item.id]);
    if (!before) continue;
    snapshot.rows.push({ key: item.key, table: item.table, action, to, row: scrub(before) });
    if (action === "assign") {
      await c.query(`UPDATE ${item.table} SET ${item.column} = $2 WHERE ${item.pk} = $1`, [item.id, to]);
      bump(item.category, "handed_over");
    } else if (action === "clear") {
      await c.query(`UPDATE ${item.table} SET ${item.column} = NULL WHERE ${item.pk} = $1`, [item.id]);
      bump(item.category, "unassigned");
    } else if (action === "soft_delete") {
      await c.query(`UPDATE ${item.table} SET is_deleted = true, updated_at = now() WHERE ${item.pk} = $1`, [item.id]);
      bump(item.category, "deleted");
    } else if (action === "share") {
      await c.query(
        `INSERT INTO email_connection_member (email_connection_id, user_id, member_role, granted_at)
         SELECT $1, $2, 'MANAGER', now()
          WHERE NOT EXISTS (SELECT 1 FROM email_connection_member WHERE email_connection_id = $1 AND user_id = $2 AND revoked_at IS NULL)`,
        [item.id, to],
      );
      bump(item.category, "handed_over");
    } else if (action === "archive") {
      await c.query(
        "UPDATE email_connection SET archived_at = now(), status = 'ARCHIVED', updated_at = now() WHERE email_connection_id = $1",
        [item.id],
      );
      bump(item.category, "archived");
    } else if (action === "delete") {
      // A document something else points at is kept, unowned, rather than
      // breaking that record.
      await c.query("SAVEPOINT purge_person_doc");
      try {
        await c.query(`DELETE FROM ${item.table} WHERE ${item.pk} = $1`, [item.id]);
        await c.query("RELEASE SAVEPOINT purge_person_doc");
        files.push({ doc_id: before.doc_id, name: before.original_name || before.title || null, storage_path: before.storage_path || null, pending: !before.storage_path });
        bump(item.category, "deleted");
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT purge_person_doc");
        if (err.code !== "23503") throw err;
        await c.query(`UPDATE ${item.table} SET ${item.column} = NULL WHERE ${item.pk} = $1`, [item.id]);
        bump(item.category, "kept_in_use");
      }
    }
  }

  // Access to every mailbox ends, whatever was handed over.
  const { rows: revoked } = await c.query(
    "UPDATE email_connection_member SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING email_connection_member_id",
    [id],
  );
  if (revoked.length) outcome.mailbox = { ...(outcome.mailbox || {}), access_revoked: revoked.length };

  // The login closes and the employee leaves.
  const { rows: [userBefore] } = await c.query("SELECT * FROM app_user WHERE user_id = $1", [id]);
  snapshot.account = scrub(userBefore);
  await c.query("UPDATE app_user SET status = 'SUSPENDED', updated_at = now() WHERE user_id = $1", [id]);
  const { rows: killed } = await c.query(
    "UPDATE user_session SET killed_at = now() WHERE user_id = $1 AND killed_at IS NULL RETURNING session_id",
    [id],
  );
  await c.query("UPDATE password_reset SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [id]);
  await c.query("DELETE FROM user_quick_pin WHERE user_id = $1", [id]);
  await c.query("DELETE FROM push_subscription WHERE user_id = $1", [id]);
  let employee = null;
  if (userBefore.employee_id) {
    const { rows: [e] } = await c.query("SELECT * FROM employee WHERE employee_id = $1", [userBefore.employee_id]);
    if (e) {
      snapshot.employee = scrub(e);
      await c.query(
        `UPDATE employee SET status = 'TERMINATED', terminated_on = COALESCE(terminated_on, CURRENT_DATE),
                termination_reason = COALESCE(termination_reason, $2), updated_at = now()
          WHERE employee_id = $1`,
        [e.employee_id, `Removed by Praxis LS on the CEO's approval (${meta.ref}).`],
      );
      employee = { employee_id: e.employee_id, was: e.status };
    }
  }
  // TEST reads the same login.
  // In a savepoint: a failed copy must not abort the purge's transaction.
  const { mirrorUsersIntoSandbox } = require("../../../shared/db/sandbox-user-mirror");
  await c.query("SAVEPOINT purge_person_mirror");
  try {
    await mirrorUsersIntoSandbox(c, { userId: id });
    await c.query("RELEASE SAVEPOINT purge_person_mirror");
  } catch (err) {
    // fallback: TEST keeps the old status until the next mirror pass; LIVE is what counts.
    await c.query("ROLLBACK TO SAVEPOINT purge_person_mirror");
    require("../../../config/logger").logger.warn({ err, userId: id }, "[purge] TEST copy of the login not closed");
  }

  const account = { login: "closed", sessions_killed: killed.length, employee: employee ? "terminated" : "no employee record" };
  const { canonical } = require("./execute");
  const stored = { ...snapshot, outcome, account, handover: plan.handover };
  const sha = crypto.createHash("sha256").update(canonical(stored)).digest("hex");
  const counts = { ...plan.counts };
  const unlinked = [];

  if (!dryRun) {
    await c.query(
      `INSERT INTO purge_log
         (purge_id, ref, kind, root_type, root_id, root_label, reason, actor_name, actor_email, actor_ip,
          approval, counts, numbers, journal, files, unlinked, snapshot, snapshot_sha256)
       VALUES ($1,$2,'person','person',$3,$4,$5,$6,$7,$8,$9,$10,'[]','[]',$11,$12,$13,$14)`,
      [
        meta.purge_id, meta.ref, id, `Person ${plan.person.full_name}`, meta.reason,
        meta.actor.name, meta.actor.email, meta.actor.ip || null, JSON.stringify(meta.approval || {}),
        JSON.stringify(counts), JSON.stringify(files), JSON.stringify(unlinked),
        JSON.stringify(stored), sha,
      ],
    );
  }
  return {
    counts, total: plan.total, numbers: [], journal: [], files, unlinked, outcome, account,
    sessions: killed.map((r) => r.session_id),
    snapshot: stored, snapshot_sha256: sha,
  };
}

module.exports = { build, run, search, colleagues, CATEGORIES, CATEGORY_KEYS, SOURCES, scrub };
