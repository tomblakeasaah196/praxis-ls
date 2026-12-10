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
 *
 * A PERSON WHO NEVER SIGNED IN (PRG-06, answered 10/12/2026). An employee HR
 * recorded and who never got a login has no app_user row, so the search above
 * could not find them and the removal had nothing to start from. They are found
 * by their employee record and removed one of two ways, and the preview says
 * which and why:
 *
 *   no history   no payroll line, advance, punch, leave request, signed paper,
 *                posted accounting, dispatch or discipline: the record is
 *                deleted outright with the rows that belong to it. Rows the
 *                SYSTEM made (the nightly reconciler's bare absences, leave
 *                accruals, import opening balances) are not history and go
 *                with it. A link from a
 *                record that stays (someone's reports_to, the head of a unit) is
 *                cleared and recorded.
 *   history      the record is set Terminated and keeps its name, as for a
 *                person with a login. Deleting it would orphan or erase work.
 *
 * Which one is decided from the database at the moment of the preview AND again
 * when the purge runs, and the plan's hash covers it, so a payslip created after
 * the CEO said yes turns a deletion into a termination only by being refused.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const catalogue = require("./catalogue");
const planner = require("./plan");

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
    // A shared mailbox they can open. Their own personal mailbox's membership
    // row is the Personal Mailbox item above, not counted twice.
    category: "mailbox", table: "email_connection_member", pk: "email_connection_member_id", column: "user_id", what: "Shared Mailbox Access",
    where: `user_id = $1 AND revoked_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM email_connection own
               WHERE own.email_connection_id = email_connection_member.email_connection_id
                 AND own.owner_user_id = $1 AND own.kind = 'PERSONAL')`,
    label: "(SELECT ec.email_address::text FROM email_connection ec WHERE ec.email_connection_id = email_connection_member.email_connection_id)",
    drop: "revoke", keep: "grant",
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
  { key: "mailbox", label: "Mailbox Access", unticked: "Their personal mailboxes are archived and their access to shared mailboxes ends; nobody else gets it." },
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

/**
 * Everyone the organisation holds: each sign-in account, and each employee who
 * has none. A login and the employee linked to it are ONE person, found by
 * either's name, email or staff number, and answered with the login's id (that
 * is what a removal starts from). An employee with no login is answered with
 * the employee's id and `has_login: false`; person.build tells the two apart.
 */
async function search(c, { text }) {
  const params = [];
  let where = "";
  if (text) {
    params.push(`%${String(text).trim().replace(/\s+/g, " ")}%`);
    where = `WHERE p.label ILIKE $1 OR p.other_name ILIKE $1 OR p.number ILIKE $1 OR p.staff_no ILIKE $1`;
  }
  const { rows } = await c.query(
    `WITH p AS (
       SELECT u.user_id AS id, u.full_name AS label, e.full_name AS other_name, u.email::text AS number,
              e.staff_no, u.status::text AS status, u.created_at AS date, true AS has_login, e.status AS employee_status
         FROM app_user u LEFT JOIN employee e ON e.employee_id = u.employee_id
       UNION ALL
       SELECT e.employee_id, e.full_name, NULL, COALESCE(e.email::text, e.personal_email::text),
              e.staff_no, e.status::text, e.created_at, false, e.status
         FROM employee e
        WHERE NOT EXISTS (SELECT 1 FROM app_user u WHERE u.employee_id = e.employee_id)
     )
     SELECT p.id, p.label, p.number, p.staff_no, p.status, p.date, p.has_login, p.employee_status
       FROM p ${where} ORDER BY p.label LIMIT 25`,
    params,
  );
  return rows.map((r) => ({ ...r, what: "Person" }));
}

/** An employee nobody can sign in as: no app_user row points at them. */
async function employeeOnlyOf(c, id) {
  const { rows } = await c.query(
    `SELECT e.employee_id, e.full_name, COALESCE(e.email::text, e.personal_email::text) AS email,
            e.staff_no, e.status, e.terminated_on, e.job_title, e.department
       FROM employee e
      WHERE e.employee_id = $1 AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.employee_id = e.employee_id)`,
    [id],
  );
  return rows[0] || null;
}

/**
 * What an employee has behind them that deleting the record would erase or
 * orphan. Each entry: which tables hold it and a count over them. A table an
 * older schema lacks holds nothing.
 */
const HISTORY = [
  { key: "payroll", label: "Payroll lines", tables: ["payroll_run_item"], sql: "SELECT count(*)::int AS n FROM payroll_run_item WHERE employee_id = $1" },
  {
    // A punch is something the person did. A reconciled day is the nightly job's
    // row and is history only once something real hangs on it: a punch, leave, a
    // query, a waiver, a correction, or a deduction. A bare ABSENT with none of
    // those is system-made and goes with the employee.
    key: "attendance", label: "Attendance records", tables: ["attendance_log", "attendance_day"],
    sql: `SELECT (SELECT count(*) FROM attendance_log WHERE employee_id = $1)
              + (SELECT count(*) FROM attendance_day
                  WHERE employee_id = $1
                    AND (attendance_id IS NOT NULL OR first_clock_in_at IS NOT NULL OR leave_request_id IS NOT NULL
                         OR hr_query_id IS NOT NULL OR justified OR justified_by IS NOT NULL
                         OR corrected_at IS NOT NULL OR corrected_status IS NOT NULL
                         OR deduction_amount > 0 OR deduction_pct > 0)) AS n`,
  },
  {
    // A request is history. A ledger line is history only when it belongs to a
    // request (taken, returned). Accruals and opening balances are system-made.
    key: "leave", label: "Leave records", tables: ["leave_request", "leave_ledger"],
    sql: "SELECT (SELECT count(*) FROM leave_request WHERE employee_id = $1) + (SELECT count(*) FROM leave_ledger WHERE employee_id = $1 AND leave_request_id IS NOT NULL) AS n",
  },
  {
    key: "advances", label: "Salary advances", tables: ["salary_advance", "salary_advance_request"],
    sql: "SELECT (SELECT count(*) FROM salary_advance WHERE employee_id = $1) + (SELECT count(*) FROM salary_advance_request WHERE employee_id = $1) AS n",
  },
  {
    key: "contracts", label: "Signed contracts", tables: ["hr_contract"],
    sql: `SELECT count(*) AS n FROM hr_contract
           WHERE employee_id = $1 AND (signed_on IS NOT NULL OR signed_by_name IS NOT NULL OR countersigned_by_name IS NOT NULL)`,
  },
  {
    key: "signatures", label: "Signed documents", tables: ["document_signature", "employee_document", "hr_contract"],
    sql: `SELECT count(*) AS n FROM document_signature ds
           WHERE ds.entity_ref LIKE '%:' || $1::uuid::text
              OR ds.document_vault_id IN (SELECT vault_id FROM employee_document WHERE employee_id = $1::uuid AND vault_id IS NOT NULL
                                          UNION SELECT pdf_vault_id FROM hr_contract WHERE employee_id = $1::uuid AND pdf_vault_id IS NOT NULL)`,
  },
  { key: "accounting", label: "Posted accounting", tables: ["journal_entry"], sql: "SELECT count(*) AS n FROM journal_entry WHERE source_doc_ref LIKE '%:' || $1::uuid::text" },
  {
    key: "fleet", label: "Fleet dispatches and incidents", tables: ["fleet_dispatch", "fleet_incident"],
    sql: "SELECT (SELECT count(*) FROM fleet_dispatch WHERE driver_employee_id = $1) + (SELECT count(*) FROM fleet_incident WHERE driver_employee_id = $1) AS n",
  },
  {
    key: "discipline", label: "Queries, sanctions and appraisals", tables: ["hr_query", "hr_sanction", "appraisal_review"],
    sql: "SELECT (SELECT count(*) FROM hr_query WHERE employee_id = $1) + (SELECT count(*) FROM hr_sanction WHERE employee_id = $1) + (SELECT count(*) FROM appraisal_review WHERE employee_id = $1) AS n",
  },
];

async function historyOf(c, employeeId) {
  const out = [];
  for (const h of HISTORY) {
    let present = true;
    for (const t of h.tables) if (!(await tableExists(c, t))) present = false;
    if (!present) continue;
    const { rows } = await c.query(h.sql, [employeeId]);
    const n = Number(rows[0].n);
    if (n) out.push({ key: h.key, label: h.label, count: n });
  }
  return out;
}

/**
 * What becomes of the matricule when the record is deleted. Numbers come from
 * employee_number_sequence (employees.repo.allocateStaffNo), where next_no is
 * the next FREE number. The last one issued can go back to the pool, the same
 * way an invoice number is freed only when it is the last of its series; any
 * other is a gap: free in the unique index, never handed out by the sequence,
 * and usable by hand (an import carries a matricule).
 * Returns { number, kind: "none" | "last" | "gap", key, n }.
 */
async function staffNoFate(c, employeeId) {
  const { rows: [e] } = await c.query("SELECT staff_no, entity_id FROM employee WHERE employee_id = $1", [employeeId]);
  if (!e || !e.staff_no) return { number: null, kind: "none" };
  const m = /^(.*)-([0-9]+)$/.exec(String(e.staff_no));
  if (!m || !(await tableExists(c, "employee_number_sequence"))) return { number: e.staff_no, kind: "gap" };
  const n = Number(m[2]);
  const { rows } = await c.query(
    "SELECT sequence_key, prefix, next_no FROM employee_number_sequence WHERE sequence_key = ANY($1::text[])",
    [[e.entity_id ? String(e.entity_id) : "*", "*"]],
  );
  const seq = rows.find((r) => r.prefix === m[1] && r.next_no - 1 === n);
  return seq ? { number: e.staff_no, kind: "last", key: seq.sequence_key, n } : { number: e.staff_no, kind: "gap" };
}

/** Links to the employee the schema's foreign keys do not declare. */
async function looseLinks(c, employeeId) {
  const out = [];
  if (await tableExists(c, "scope")) {
    const { rows } = await c.query("SELECT scope_id, name FROM scope WHERE head_employee_id = $1", [employeeId]);
    for (const r of rows) {
      out.push({ key: `scope:${r.scope_id}`, table: "scope", pk: "scope_id", id: r.scope_id, column: "head_employee_id", value: employeeId, refers_to: `employee:${employeeId}`, by: "purge", label: r.name });
    }
  }
  return out;
}

const TABLE_WORDS = {
  employee_document: "personal papers", hr_contract: "contracts", onboarding_checklist: "onboarding checklists",
  employee_allowance: "allowances", employee_earning: "earnings", hr_device: "registered devices", attendance_reminder: "clock reminders",
  appraisal: "appraisals", appraisal_review: "appraisal reviews", driver_license: "driving licences", kpi_target: "targets",
  training_attendance: "training attendances", entity_person: "organisation chart positions", scope: "units they head",
  employee: "people who report to them", entity_establishment: "establishments they manage", succession_plan: "succession plans",
  training: "trainings they run", salary_advance_request: "advance requests", document_vault: "files",
  payroll_run_item: "payroll lines", attendance_log: "attendance records", attendance_day: "attendance days",
  leave_request: "leave requests", leave_ledger: "leave entries", salary_advance: "salary advances",
  hr_query: "queries", hr_sanction: "sanctions", fleet_dispatch: "dispatches", fleet_incident: "incidents",
};
const wordsFor = (table) => TABLE_WORDS[table] || table.replace(/_/g, " ");

/**
 * The plan for a person with no sign-in: what is attached to the employee
 * record, and whether it goes (no history) or is set Terminated (history).
 */
async function buildEmployeeOnly(c, employee, opts = {}) {
  const id = employee.employee_id;
  const cat = opts.cat || (await catalogue.load(c));
  const history = await historyOf(c, id);
  const mode = history.length ? "terminate" : "delete";
  const engine = await planner.build(c, { type: "employee", id }, { cat });
  const loose = await looseLinks(c, id);

  // Each attached row, by table and what becomes of it.
  const attached = new Map();
  const note = (table, outcome) => {
    const k = `${table}|${outcome}`;
    attached.set(k, { table, what: wordsFor(table), outcome, count: (attached.get(k)?.count || 0) + 1 });
  };
  if (mode === "delete") {
    for (const n of engine.nodes) if (n.via !== "root") note(n.table, "goes");
    for (const u of [...engine.unlink, ...loose]) note(u.table, "link cleared");
  } else {
    // Each kind of thing once: the walk's rows by table. WHY it is kept is the
    // sentence below, which counts only what the person did.
    for (const u of [...engine.unlink, ...loose]) note(u.table, "kept");
    for (const n of engine.nodes) if (n.via !== "root") note(n.table, "kept");
  }
  const rows = [...attached.values()].sort((a, b) => a.outcome.localeCompare(b.outcome) || a.what.localeCompare(b.what));

  const name = employee.full_name;
  const fate = mode === "delete" ? await staffNoFate(c, id) : { kind: "none" };
  const sentences = mode === "delete"
    ? [
      `${name} never signed in and has no payroll, punches, leave requests, signed paper or posted accounting, so the employee record is deleted completely. The absences and leave balances the system made for them go with it.`,
      "A link to them from a record that stays (such as who reports to them) is cleared and recorded.",
      ...(fate.kind === "last" ? [`Their staff number ${fate.number} goes back to the pool, so the next employee gets it.`] : []),
      ...(fate.kind === "gap" ? [`Their staff number ${fate.number} becomes free, but later numbers are already in use, so it is not handed out by itself. Set it by hand on a new employee or an import.`] : []),
    ]
    : [
      `${name} never signed in, but the record has history (${history.map((h) => `${h.count} ${h.label.toLowerCase()}`).join(", ")}). Deleting it would erase or orphan that, so the employee record is marked Terminated and keeps its name.`,
    ];

  const blockers = mode === "delete" ? [...engine.blockers] : [];
  const body = { id, mode, nodes: engine.nodes.map((n) => n.key).sort(), unlink: [...engine.unlink, ...loose].map((u) => `${u.key}|${u.column}`).sort() };
  const counts = mode === "delete" ? { ...engine.counts } : { employee: 1 };
  const plan = {
    kind: "person",
    root: { type: "person", id, what: "Person", number: name, email: employee.email },
    person: {
      user_id: null, employee_id: id, full_name: name, email: employee.email, staff_no: employee.staff_no, status: null,
      has_login: false, roles: [], employee_status: employee.status,
    },
    employee: { mode, history, attached: rows, sentences },
    categories: [],
    handover: {},
    mailbox_access: [],
    blockers,
    warnings: [],
    nodes: mode === "delete" ? engine.nodes : [],
    journal: [],
    numbers: [],
    unlink: mode === "delete" ? [...engine.unlink, ...loose] : [],
    files: mode === "delete" ? engine.files : [],
    counts,
    total: mode === "delete" ? engine.total : 1,
    hash: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex"),
  };
  Object.defineProperty(plan, "rows", { value: engine.rows, enumerable: false });
  Object.defineProperty(plan, "items", { value: [], enumerable: false });
  Object.defineProperty(plan, "colleagues", { value: [], enumerable: false });
  return plan;
}

/**
 * The person's plan: every row each category holds, and what will happen to
 * it given the handover. `handover` is { files: userId|null, ... }.
 */
async function build(c, { id, handover = {} }, opts = {}) {
  const person = await personOf(c, id);
  if (!person) {
    // Not a sign-in account: an employee nobody can sign in as (PRG-06).
    const employee = await employeeOnlyOf(c, id);
    if (employee) return buildEmployeeOnly(c, employee, opts);
    throw new AppError("NOT_FOUND", "Person not found", 404);
  }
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
    person: { user_id: person.user_id, has_login: true, full_name: person.full_name, email: person.email, status: person.status, roles: person.roles, employee_id: person.employee_id, employee_status: person.employee_status },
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
  if (plan.person.has_login === false) return runEmployeeOnly(c, plan, meta, { dryRun });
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
    } else if (action === "grant") {
      // The same way into the same shared mailbox, for the colleague.
      await c.query(
        `INSERT INTO email_connection_member (email_connection_id, user_id, member_role, granted_at)
         SELECT $1, $2, $3, now()
          WHERE NOT EXISTS (SELECT 1 FROM email_connection_member WHERE email_connection_id = $1 AND user_id = $2 AND revoked_at IS NULL)`,
        [before.email_connection_id, to, before.member_role],
      );
      bump(item.category, "handed_over");
    } else if (action === "revoke") {
      await c.query("UPDATE email_connection_member SET revoked_at = now() WHERE email_connection_member_id = $1", [item.id]);
      bump(item.category, "access_ended");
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

  if (!dryRun) await insertLog(c, plan, meta, { counts, files, unlinked, stored, sha });
  return {
    counts, total: plan.total, numbers: [], journal: [], files, unlinked, outcome, account,
    sessions: killed.map((r) => r.session_id),
    snapshot: stored, snapshot_sha256: sha,
  };
}

/** The tenant's own copy of the log, written in the purge's transaction. */
async function insertLog(c, plan, meta, { counts, files, unlinked, stored, sha }) {
  await c.query(
    `INSERT INTO purge_log
       (purge_id, ref, kind, root_type, root_id, root_label, reason, actor_name, actor_email, actor_ip,
        approval, counts, numbers, journal, files, unlinked, snapshot, snapshot_sha256)
     VALUES ($1,$2,'person','person',$3,$4,$5,$6,$7,$8,$9,$10,'[]','[]',$11,$12,$13,$14)`,
    [
      meta.purge_id, meta.ref, plan.root.id, `Person ${plan.person.full_name}`, meta.reason,
      meta.actor.name, meta.actor.email, meta.actor.ip || null, JSON.stringify(meta.approval || {}),
      JSON.stringify(counts), JSON.stringify(files), JSON.stringify(unlinked),
      JSON.stringify(stored), sha,
    ],
  );
}

/**
 * Remove a person who never had a sign-in (PRG-06). No history: the employee
 * record goes with the rows that belong to it, through the same engine and
 * the same log as any record. History: set Terminated, name kept.
 */
async function runEmployeeOnly(c, plan, meta, { dryRun }) {
  const id = plan.root.id;
  const executor = require("./execute");
  const { canonical } = executor;
  const mode = plan.employee.mode;

  if (mode === "delete") {
    const fate = await staffNoFate(c, id);
    const out = await executor.run(c, plan, { ...meta, kind: "person" }, { dryRun });
    // The last matricule issued goes back to the pool; any other is a recorded gap.
    if (fate.kind === "last") {
      await c.query("UPDATE employee_number_sequence SET next_no = $2, updated_at = now() WHERE sequence_key = $1 AND next_no = $2 + 1", [fate.key, fate.n]);
    }
    // TEST holds a one-way copy of every live employee (14250); it must not
    // keep a person LIVE no longer has. Best effort, in a savepoint: LIVE counts.
    await c.query("SAVEPOINT purge_person_sandbox");
    try {
      await c.query("DELETE FROM sandbox.employee WHERE employee_id = $1", [id]);
      await c.query("RELEASE SAVEPOINT purge_person_sandbox");
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT purge_person_sandbox");
      require("../../../config/logger").logger.warn({ err, employeeId: id }, "[purge] TEST copy of the employee not removed");
    }
    const outcome = { employee: { deleted: out.counts.employee || 1 } };
    for (const [table, n] of Object.entries(out.counts)) if (table !== "employee") outcome.employee[`${table}_deleted`] = n;
    if (out.unlinked.length) outcome.employee.links_cleared = out.unlinked.length;
    if (fate.kind !== "none") outcome.employee.staff_no = `${fate.number} ${fate.kind === "last" ? "returned to the pool" : "free, a gap in the series"}`;
    return { ...out, outcome, account: { login: "none", sessions_killed: 0, employee: "deleted" } };
  }

  const { rows: [before] } = await c.query("SELECT * FROM employee WHERE employee_id = $1", [id]);
  if (!before) throw new AppError("NOT_FOUND", "Person not found", 404);
  await c.query(
    `UPDATE employee SET status = 'TERMINATED', terminated_on = COALESCE(terminated_on, CURRENT_DATE),
            termination_reason = COALESCE(termination_reason, $2), updated_at = now()
      WHERE employee_id = $1`,
    [id, `Removed by Praxis LS on the CEO's approval (${meta.ref}).`],
  );
  const account = { login: "none", sessions_killed: 0, employee: "terminated" };
  const outcome = { employee: { terminated: 1 } };
  const stored = {
    rows: [{ key: `employee:${id}`, table: "employee", action: "terminate", row: scrub(before) }],
    account, outcome, employee: scrub(before), history: plan.employee.history,
  };
  const sha = crypto.createHash("sha256").update(canonical(stored)).digest("hex");
  const counts = { employee: 1 };
  if (!dryRun) await insertLog(c, plan, meta, { counts, files: [], unlinked: [], stored, sha });
  return { counts, total: 1, numbers: [], journal: [], files: [], unlinked: [], outcome, account, snapshot: stored, snapshot_sha256: sha };
}

module.exports = { build, run, search, colleagues, CATEGORIES, CATEGORY_KEYS, SOURCES, scrub };
