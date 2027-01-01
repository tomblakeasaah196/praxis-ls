/**
 * Employee master repository (MOD-02). All employee SQL lives here.
 * Backs the `employee` table (0300_masterdata.sql) and exposes the read shapes
 * the rest of Phase 3 consumes: the active roster (payroll), the driver pool
 * (fleet dispatch/incidents), and a cross-module reference count (delete guard).
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { asSystem } = require("../../../shared/db/viewer");
const { shownAvatar } = require("../../../shared/people/shown-avatar");
const { NEW_WORK_EMAIL } = require("../../security/app_user/app_user.repo");
const { sortable } = require("../../../shared/records/changed-at");

const insert = (client, data) => insertOne(client, "employee", data);

/**
 * Single employee, joined to its corporate entity and to the login that belongs
 * to it.
 *
 * The account join is what makes the record answer "does this person have a way
 * in?" — the question the Provision-account affordance is built on. Before it,
 * the link existed only in the OTHER direction (a picker on the user form), so
 * an employee record could not say whether anyone had ever provisioned it and
 * HR had to go look on a different screen to find out.
 *
 * LEFT JOIN, and to at most one row: `app_user.employee_id` is not unique, and
 * a tenant that has linked two logins to one person must not make this read
 * return that person twice. The lateral takes the oldest, which is the one that
 * has been in use.
 */
async function get(client, id) {
  const { rows } = await client.query(
    `SELECT e.*, ce.legal_name AS entity_name, ce.code AS entity_code,
            m.full_name AS manager_name, m.job_title AS manager_job_title,
            u.user_id AS account_user_id, u.email AS account_email,
            u.username AS account_username, u.status AS account_status,
            u.last_login_at AS account_last_login_at,
            -- avatar_ref stays the HR photo; this is the one people see.
            ${shownAvatar("u", "e")} AS shown_avatar_ref
       FROM employee e
       LEFT JOIN corporate_entity ce ON ce.entity_id = e.entity_id
       LEFT JOIN employee m ON m.employee_id = e.reports_to
       LEFT JOIN LATERAL (
         SELECT au.user_id, au.email, au.username, au.status, au.last_login_at, au.avatar_ref
           FROM app_user au
          WHERE au.employee_id = e.employee_id
          ORDER BY au.created_at ASC
          LIMIT 1
       ) u ON true
      WHERE e.employee_id = $1`,
    [id],
  );
  return rows[0] || null;
}

const getBare = (client, id) => getById(client, "employee", "employee_id", id);

async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return getBare(client, id);
  return updateOne(client, "employee", "employee_id", id, fields, "*", null, { touch: "updated_at" });
}

const ORDER = sortable("employee", "e", { name: "e.full_name" });

/**
 * Filtered, paginated list.
 *
 * Filters: entity_id, scope_id/department, employment_type, is_driver, active,
 * status, papers, has_account, q.
 *
 * `has_account` is the provisioning queue: "who has been hired and still has no
 * way to sign in". That list is the whole reason the account join is here —
 * legacy answered it with a bespoke `pending_users.php` endpoint, and the cost
 * of a bespoke endpoint is that the filter it implements is available nowhere
 * else. As a filter on the roster, the same question is one query parameter and
 * composes with every other one (this entity, this department, drivers only).
 */
async function listPage(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("e.entity_id = $" + params.length); }
  // Prefer the scope reference (0490). `department` matching stays for callers
  // that only have the text — but case- and whitespace-insensitively now, since
  // exact equality made "Operations", "operations" and " Operations" three
  // different departments and quietly returned an empty list for two of them.
  if (q.scope_id) { params.push(q.scope_id); wh.push("e.scope_id = $" + params.length); }
  else if (q.department) {
    params.push(q.department);
    wh.push(`lower(btrim(e.department)) = lower(btrim($${params.length}))`);
  }
  if (q.employment_type) { params.push(q.employment_type); wh.push("e.employment_type = $" + params.length); }
  if (q.is_driver !== undefined) { params.push(q.is_driver === "true" || q.is_driver === true); wh.push("e.is_driver = $" + params.length); }
  if (q.active !== undefined) { params.push(q.active === "true" || q.active === true); wh.push("e.is_active = $" + params.length); }
  // Lifecycle (12763). Accepts a comma-separated set so the UI can ask for
  // "PENDING or ACTIVE" — the roster people actually work with — in one call.
  if (q.status) {
    const wanted = String(q.status).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (wanted.length) { params.push(wanted); wh.push("e.status = ANY($" + params.length + ")"); }
  }
  // Papers status (15280), comma-separated like `status`: "MISSING,TO_CHECK"
  // is the list of people HR has something to do about.
  if (q.papers) {
    const wanted = String(q.papers).split(",").map((s) => s.trim().toUpperCase())
      .filter((s) => ["COMPLETE", "MISSING", "TO_CHECK", "EXPIRING"].includes(s));
    if (wanted.length) { params.push(wanted); wh.push("e.papers_state = ANY($" + params.length + ")"); }
  }
  // The matricule is what HR quotes on the phone, so it searches alongside the
  // name — a roster you can only search by spelling is a roster you scroll.
  if (q.q) {
    params.push("%" + q.q + "%");
    const i = params.length;
    wh.push(`(e.full_name ILIKE $${i} OR e.job_title ILIKE $${i} OR e.cnps_number ILIKE $${i} OR e.staff_no ILIKE $${i} OR e.email ILIKE $${i})`);
  }
  // Applied AFTER the lateral, so it reads as a plain predicate on the joined
  // account rather than a correlated EXISTS repeated in two branches.
  const having = q.has_account === undefined
    ? ""
    : (q.has_account === "true" || q.has_account === true)
      ? "u.user_id IS NOT NULL"
      : "u.user_id IS NULL";
  if (having) wh.push(having);
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT e.*, ce.legal_name AS entity_name, ce.code AS entity_code,
            u.user_id AS account_user_id, u.email AS account_email,
            u.status AS account_status, ${shownAvatar("u", "e")} AS shown_avatar_ref, ${ORDER.changed}, ${TOTAL_COL}
       FROM employee e
       LEFT JOIN corporate_entity ce ON ce.entity_id = e.entity_id
       LEFT JOIN LATERAL (
         SELECT au.user_id, au.email, au.status, au.avatar_ref
           FROM app_user au
          WHERE au.employee_id = e.employee_id
          ORDER BY au.created_at ASC
          LIMIT 1
       ) u ON true
       ${where}
      ORDER BY ${ORDER.by(q, "e.is_active DESC, e.full_name ASC")}, e.employee_id ASC
      LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/**
 * The departments people belong to, with how many ACTIVE people each has.
 *
 * A filter's choices come from here and not from the first page of the roster:
 * built from `list()` they stopped at the departments of the first fifty names.
 */
async function departments(client) {
  const { rows } = await client.query(
    `SELECT e.department::text AS department, count(*)::int AS people
       FROM employee e
      WHERE e.is_active AND e.department IS NOT NULL AND btrim(e.department::text) <> ''
      GROUP BY e.department::text
      ORDER BY e.department::text`,
  );
  return rows;
}

/** The list as it always was: rows only, for pickers and reports that read it whole. */
async function list(client, q = {}) {
  return (await listPage(client, q)).rows;
}

/** Active-employee roster for payroll — minimal computed-payroll inputs. */
async function roster(client, { entity_id } = {}) {
  const params = [];
  let where = "WHERE e.is_active = true";
  if (entity_id) { params.push(entity_id); where += " AND e.entity_id = $" + params.length; }
  const { rows } = await client.query(
    `SELECT e.employee_id, e.entity_id, e.full_name, e.department, e.job_title,
            e.employment_type, e.cnps_number, e.base_salary, e.risk_class_rate,
            e.bank_block, e.is_driver
       FROM employee e ${where}
      ORDER BY e.full_name ASC`,
    params,
  );
  return rows;
}

/** Active drivers — consumed by fleet dispatch / incident assignment. */
async function drivers(client, { entity_id } = {}) {
  const params = [];
  let where = "WHERE e.is_active = true AND e.is_driver = true";
  if (entity_id) { params.push(entity_id); where += " AND e.entity_id = $" + params.length; }
  const { rows } = await client.query(
    `SELECT e.employee_id, e.entity_id, e.full_name, e.department, e.job_title
       FROM employee e ${where}
      ORDER BY e.full_name ASC`,
    params,
  );
  return rows;
}

/**
 * Count references to an employee across the modules that FK to it. Drives the
 * delete guard (never orphan payroll/contract/attendance history). Each entry is
 * best-effort: a table that doesn't exist yet is skipped, not fatal.
 */
const REFERENCING = [
  ["app_user", "employee_id", "user account"],
  ["hr_contract", "employee_id", "contracts"],
  ["payroll_run_item", "employee_id", "payroll lines"],
  ["leave_request", "employee_id", "leave requests"],
  ["attendance_log", "employee_id", "attendance logs"],
  ["appraisal", "employee_id", "appraisals"],
  ["kpi_target", "employee_id", "KPI targets"],
  ["onboarding_checklist", "employee_id", "onboarding checklists"],
  ["training_attendance", "employee_id", "training records"],
  ["succession_plan", "incumbent_id", "succession (incumbent)"],
  ["succession_plan", "successor_id", "succession (successor)"],
  ["driver_license", "employee_id", "driver licences"],
  ["fleet_dispatch", "driver_employee_id", "dispatch assignments"],
  ["fleet_incident", "driver_employee_id", "incidents"],
];

async function countReferences(client, id) {
  const breakdown = {};
  let total = 0;
  // Somebody the reader may not see answers as somebody who does not exist.
  const { rows: known } = await client.query("SELECT 1 FROM employee WHERE employee_id = $1", [id]);
  if (!known.length) return { total, breakdown };
  for (const [table, col, label] of REFERENCING) {
    try {
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`,
        [id],
      );
      const n = rows[0] ? rows[0].n : 0;
      if (n > 0) { breakdown[label] = (breakdown[label] || 0) + n; total += n; }
    } catch (err) {
      if (err && err.code === "42P01") continue; // undefined_table — module not migrated yet
      throw err;
    }
  }
  return { total, breakdown };
}

/**
 * Direct reports — one level down the reporting line (0493).
 */
async function directReports(client, managerId) {
  const { rows } = await client.query(
    `SELECT employee_id, full_name, job_title, department, scope_id, is_active
       FROM employee
      WHERE reports_to = $1
      ORDER BY full_name ASC`,
    [managerId],
  );
  return rows;
}

/**
 * The whole team beneath a manager — direct reports and theirs, recursively.
 *
 * This is what `role.is_line_manager` ("approves for own team",
 * 9020_seed_rbac_events.sql:10) has always needed and never had. Depth-capped
 * and `UNION` (not UNION ALL) so a malformed tree can't spin a request: the
 * service prevents cycles on write, but data predating that guard may exist.
 *
 * Excludes the manager themselves — "my team" is the people under me.
 */
async function teamOf(client, managerId, { includeInactive = false } = {}) {
  const { rows } = await client.query(
    `WITH RECURSIVE team AS (
       SELECT employee_id, full_name, job_title, department, scope_id, is_active, reports_to, 1 AS depth
         FROM employee WHERE reports_to = $1
       UNION
       SELECT e.employee_id, e.full_name, e.job_title, e.department, e.scope_id, e.is_active, e.reports_to, team.depth + 1
         FROM employee e JOIN team ON e.reports_to = team.employee_id
        WHERE team.depth < 32
     )
     SELECT * FROM team ${includeInactive ? "" : "WHERE is_active = true"}
      ORDER BY depth ASC, full_name ASC`,
    [managerId],
  );
  return rows;
}

/**
 * Walk UP from `employeeId` — the chain of managers above them.
 *
 * The escalation path (audit W13): "this approval has gone stale, send it to
 * their manager" reads the first entry. Ordered nearest-first.
 */
async function managerChain(client, employeeId) {
  const { rows } = await client.query(
    `WITH RECURSIVE up AS (
       SELECT e.employee_id, e.full_name, e.job_title, e.reports_to, 1 AS depth
         FROM employee e
        WHERE e.employee_id = (SELECT reports_to FROM employee WHERE employee_id = $1)
       UNION
       SELECT m.employee_id, m.full_name, m.job_title, m.reports_to, up.depth + 1
         FROM employee m JOIN up ON m.employee_id = up.reports_to
        WHERE up.depth < 32
     )
     SELECT employee_id, full_name, job_title, depth FROM up ORDER BY depth ASC`,
    [employeeId],
  );
  return rows;
}

/** Would setting `employeeId`'s manager to `managerId` close a loop? */
async function wouldCycle(client, employeeId, managerId) {
  if (!managerId || !employeeId) return false;
  if (managerId === employeeId) return true;
  const { rows } = await client.query(
    `WITH RECURSIVE up AS (
       SELECT employee_id, reports_to, 0 AS depth FROM employee WHERE employee_id = $1
       UNION
       SELECT e.employee_id, e.reports_to, up.depth + 1
         FROM employee e JOIN up ON e.employee_id = up.reports_to
        WHERE up.depth < 32
     )
     SELECT 1 FROM up WHERE employee_id = $2 LIMIT 1`,
    [managerId, employeeId],
  );
  return rows.length > 0;
}

/* ── The matricule (12763) ───────────────────────────────────────────────────
 * The contract assigns one — "Le matricule SLAS-137 lui est attribué" — so it
 * has to exist before the contract can be written, and it has to be stable
 * afterwards. It is allocated here, never typed: a number a human chooses is a
 * number two humans eventually choose.
 */

/** The prefix a corporate entity's staff numbers carry. `code` is already the
 *  entity's short form ('SLAS'), which is exactly what the matricule uses. */
async function staffNoPrefix(client, entityId) {
  if (!entityId) return "EMP";
  const { rows } = await client.query("SELECT code FROM corporate_entity WHERE entity_id = $1", [entityId]);
  const code = rows[0] && rows[0].code ? String(rows[0].code).trim().toUpperCase() : "";
  return code || "EMP";
}

/** Marks a matricule allocated in TEST. Also what 14250 appends when a TEST
 *  person has to give up a number a real person holds. */
const TEST_STAFF_NO_SUFFIX = "-T";

/** Is this connection working in the sandbox schema? Asked of the connection
 *  rather than the request, because the connection is what the INSERT will use. */
async function inSandbox(client) {
  const { rows } = await client.query("SELECT current_schema() AS schema");
  return Boolean(rows[0] && rows[0].schema === "sandbox");
}

/**
 * Allocate the next matricule for an entity.
 *
 * ONE statement. `INSERT … ON CONFLICT DO UPDATE … RETURNING` takes the row
 * lock and increments in the same round trip, so two clerks hiring at the same
 * moment get different numbers without either of them waiting on a table-wide
 * lock — which is what the legacy `SELECT MAX(employee_id) … FOR UPDATE` did,
 * for the length of a whole save including its file uploads.
 *
 * The stored `next_no` is the next FREE number, so the one just allocated is
 * `next_no - 1`. A fresh sequence therefore inserts 2 and hands out 1.
 *
 * The loop exists for the imported record: a tenant that has typed SLAS-003 by
 * hand before this ran would collide once, and the answer is to take the next
 * number rather than to fail the hire. Bounded, because an unbounded retry on a
 * unique violation is an outage waiting for a bad day.
 *
 * In TEST the number ends in "-T" (SLAS-001-T). Live people are copied into the
 * sandbox with their real matricules (migration 14250), and the sandbox keeps
 * its own counter, so without the suffix a TEST hire and the next real hire
 * would both be SLAS-012 — and a real person's copy would be refused by the
 * unique index. The suffix keeps the two series apart for good, and says on
 * every screen and payslip that the person is not real.
 */
async function allocateStaffNo(client, { entity_id = null } = {}) {
  const key = entity_id ? String(entity_id) : "*";
  const prefix = await staffNoPrefix(client, entity_id);
  const suffix = (await inSandbox(client)) ? TEST_STAFF_NO_SUFFIX : "";
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const { rows } = await client.query(
      `INSERT INTO employee_number_sequence (sequence_key, prefix, next_no)
            VALUES ($1, $2, 2)
       ON CONFLICT (sequence_key) DO UPDATE
          SET next_no = employee_number_sequence.next_no + 1,
              prefix = EXCLUDED.prefix,
              updated_at = now()
       RETURNING prefix, next_no`,
      [key, prefix],
    );
    const n = rows[0].next_no - 1;
    const candidate = `${rows[0].prefix}-${String(n).padStart(3, "0")}${suffix}`;
    // Taken by anybody, seen by the reader or not: only the number is skipped.
    const { rows: clash } = await asSystem(client, () => client.query(
      "SELECT 1 FROM employee WHERE staff_no = $1 LIMIT 1",
      [candidate],
    ));
    if (!clash.length) return candidate;
  }
  // 25 consecutive numbers already taken by hand is not a race, it is a data
  // problem, and silently inventing a number outside the series would hide it.
  return null;
}

/* ── Staff file (12764) ─────────────────────────────────────────────────────*/

/** The EMPLOYEE document registry — what the wizard offers and the checklist reads. */
async function documentTypes(client) {
  const { rows } = await client.query(
    `SELECT document_type_id, code, name, requires_expiry, requires_issuing_authority, default_severity
       FROM party_document_type
      WHERE applies_to = 'EMPLOYEE' AND is_active = true
      ORDER BY name ASC`,
  );
  return rows;
}

const documentTypeByCode = async (client, code) => {
  const { rows } = await client.query(
    "SELECT document_type_id FROM party_document_type WHERE code = $1 LIMIT 1",
    [code],
  );
  return rows[0] ? rows[0].document_type_id : null;
};

async function listDocuments(client, employeeId) {
  const { rows } = await client.query(
    `SELECT d.*, t.code AS document_type_code, t.name AS document_type_name,
            t.requires_expiry,
            v.storage_path IS NOT NULL AS has_file, v.original_name,
            -- This scan is the HR photo: Use as Avatar names the scan in the
            -- photo's storage key (employees.avatar.js avatarKey).
            (d.vault_id IS NOT NULL AND e.avatar_ref IS NOT NULL
              AND strpos(e.avatar_ref, '/emp_' || e.employee_id::text || '_' || d.vault_id::text || '_') > 0) AS is_avatar
       FROM employee_document d
       JOIN employee e ON e.employee_id = d.employee_id
       LEFT JOIN party_document_type t ON t.document_type_id = d.document_type_id
       LEFT JOIN document_vault v ON v.doc_id = d.vault_id
      WHERE d.employee_id = $1 AND d.is_active = true
      ORDER BY t.name NULLS LAST, d.created_at DESC`,
    [employeeId],
  );
  return rows;
}

const insertDocument = (client, data) => insertOne(client, "employee_document", data);
const getDocument = (client, id) => getById(client, "employee_document", "document_id", id);

/** One staff document with its type's code (Use as Avatar checks it is a Passport photograph). */
async function getDocumentWithType(client, id) {
  const { rows } = await client.query(
    `SELECT d.*, t.code AS document_type_code
       FROM employee_document d
       LEFT JOIN party_document_type t ON t.document_type_id = d.document_type_id
      WHERE d.document_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** The logins that belong to a person, with each one's own picture. */
async function loginsOf(client, employeeId) {
  const { rows } = await client.query(
    "SELECT user_id, avatar_ref FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE' ORDER BY created_at ASC",
    [employeeId],
  );
  return rows;
}
const updateDocument = (client, id, fields) =>
  updateOne(client, "employee_document", "document_id", id, fields, "*", null, { touch: "updated_at" });

/** Soft-delete. A staff file is evidence: the row stops showing, it does not vanish. */
const archiveDocument = (client, id) =>
  updateOne(client, "employee_document", "document_id", id, { is_active: false }, "*", null, { touch: "updated_at" });

/* ── Standing pay lines (12765) ─────────────────────────────────────────────*/

/** Is this company's payroll of a month validated, so nothing more goes on it? */
async function payrollDone(client, entityId, month) {
  if (!entityId) return false;
  const { rows } = await client.query(
    "SELECT 1 FROM payroll_run WHERE entity_id = $1 AND period_code = $2 AND status IN ('VALIDATED','DISBURSED') LIMIT 1",
    [entityId, month],
  );
  return !!rows[0];
}

/**
 * Live allowances. `on` defaults to today, so the ordinary read is "what is this
 * person entitled to now" — the figure a contract prints and payroll adds. Pass
 * a date to ask the same question about a month that has already been paid.
 *
 * An allowance for one month is listed from the day it is added until the month
 * after its own: one for next month has to be seen, and taken off if it is a
 * mistake, before the payroll that pays it.
 */
async function listAllowances(client, employeeId, { on = null } = {}) {
  const { rows } = await client.query(
    `SELECT * FROM employee_allowance
      WHERE employee_id = $1
        AND CASE WHEN periodicity = 'ONE_OFF'
                 THEN effective_on IS NULL OR effective_on >= date_trunc('month', COALESCE($2::date, (SELECT company_today()))) - interval '1 month'
                 ELSE (effective_on IS NULL OR effective_on <= COALESCE($2::date, (SELECT company_today())))
                  AND (ends_on      IS NULL OR ends_on      >= COALESCE($2::date, (SELECT company_today()))) END
      ORDER BY kind ASC, label ASC`,
    [employeeId, on],
  );
  return rows;
}

/** Every line ever recorded, live or lapsed — the audit view on the pay history. */
async function listAllAllowances(client, employeeId) {
  const { rows } = await client.query(
    "SELECT * FROM employee_allowance WHERE employee_id = $1 ORDER BY effective_on DESC NULLS LAST, label ASC",
    [employeeId],
  );
  return rows;
}

const insertAllowance = (client, data) => insertOne(client, "employee_allowance", data);
const getAllowance = (client, id) => getById(client, "employee_allowance", "employee_allowance_id", id);
const updateAllowance = (client, id, fields) =>
  updateOne(client, "employee_allowance", "employee_allowance_id", id, fields, "*", null, { touch: "updated_at" });
const deleteAllowance = async (client, id) => {
  await client.query("DELETE FROM employee_allowance WHERE employee_allowance_id = $1", [id]);
};

/* ── The login (0100 app_user) ──────────────────────────────────────────────*/

/**
 * The account(s) linked to this employee. Plural because `app_user.employee_id`
 * carries no unique constraint — reporting one and hiding a second would make
 * the screen lie about who can sign in as this person.
 */
async function accountsFor(client, employeeId) {
  const { rows } = await client.query(
    `SELECT user_id, email, username, full_name, status, last_login_at, created_at,
            ${NEW_WORK_EMAIL} AS new_work_email
       FROM app_user
      WHERE employee_id = $1
      ORDER BY created_at ASC`,
    [employeeId],
  );
  return rows;
}

/**
 * People on file carrying this ID card or CNPS number, spaces, dashes and case
 * ignored: the same card typed twice is still the same card.
 */
async function samePerson(client, { idNumber = "", cnpsNumber = "", except = null }) {
  const { rows } = await client.query(
    `SELECT * FROM (
       SELECT employee_id, full_name, staff_no, job_title, status,
              ($1 <> '' AND regexp_replace(upper(COALESCE(id_document_number, '')), '[^A-Z0-9]', '', 'g') = $1) AS same_id,
              ($2 <> '' AND regexp_replace(upper(COALESCE(cnps_number, '')), '[^A-Z0-9]', '', 'g') = $2) AS same_cnps
         FROM employee
        WHERE $3::uuid IS NULL OR employee_id <> $3::uuid) e
      WHERE same_id OR same_cnps
      ORDER BY full_name LIMIT 5`,
    [idNumber, cnpsNumber, except],
  );
  return rows;
}

/* ── The first day, the last one and the suspended days (15640) ─────────────*/

/** Suspended from this day. A second Suspend while one runs changes nothing. */
async function openSuspension(client, { employeeId, startsOn }) {
  const { rows } = await client.query(
    `INSERT INTO employee_suspension (employee_id, starts_on) VALUES ($1, $2::date)
     ON CONFLICT (employee_id) WHERE ends_on IS NULL DO NOTHING RETURNING *`,
    [employeeId, startsOn],
  );
  return rows[0] || null;
}

/** The last day off. A suspension that ends before it began covered no day, so it goes. */
async function closeSuspension(client, { employeeId, endsOn }) {
  await client.query(
    "DELETE FROM employee_suspension WHERE employee_id = $1 AND ends_on IS NULL AND starts_on > $2::date",
    [employeeId, endsOn],
  );
  const { rows } = await client.query(
    "UPDATE employee_suspension SET ends_on = $2::date WHERE employee_id = $1 AND ends_on IS NULL RETURNING *",
    [employeeId, endsOn],
  );
  return rows[0] || null;
}

/**
 * Contracts a departure ends: given to the person, and not over. Letters are
 * not engagements: a termination letter or a certificate stays as it is.
 */
async function openContracts(client, employeeId) {
  const { rows } = await client.query(
    `SELECT hr_contract_id, doc_number, kind, status, end_on
       FROM hr_contract
      WHERE employee_id = $1 AND status IN ('ISSUED', 'SIGNED')
        AND COALESCE(kind, '') NOT IN ('OFFER_LETTER', 'CONFIRMATION', 'TERMINATION')
      ORDER BY effective_on DESC NULLS LAST, created_at DESC`,
    [employeeId],
  );
  return rows;
}

/** The departments this person heads on the chart (scope.head_employee_id, 14940). */
async function departmentsHeaded(client, employeeId) {
  const { rows } = await client.query("SELECT scope_id, name FROM scope WHERE head_employee_id = $1 ORDER BY name", [employeeId]);
  return rows;
}

/** Departures HR recorded whose last working day is behind us. */
async function departuresDue(client, today) {
  const { rows } = await client.query(
    `SELECT * FROM employee
      WHERE status <> 'TERMINATED' AND leaving_recorded_at IS NOT NULL AND terminated_on < $1::date
      ORDER BY terminated_on, employee_id`,
    [today],
  );
  return rows;
}

/** People recorded before their start date, which has now come. */
async function startsDue(client, today) {
  const { rows } = await client.query(
    "SELECT employee_id FROM employee WHERE status = 'PENDING' AND hired_on <= $1::date ORDER BY hired_on, employee_id",
    [today],
  );
  return rows;
}

module.exports = {
  samePerson, openSuspension, closeSuspension, openContracts, departmentsHeaded, departuresDue, startsDue, inSandbox,
  insert, get, getBare, update, list, listPage, departments, roster, drivers, countReferences,
  directReports, teamOf, managerChain, wouldCycle,
  allocateStaffNo, staffNoPrefix,
  documentTypes, documentTypeByCode, listDocuments, insertDocument, getDocument, getDocumentWithType, loginsOf,
  updateDocument, archiveDocument,
  payrollDone, listAllowances, listAllAllowances, insertAllowance, getAllowance, updateAllowance, deleteAllowance,
  accountsFor,
};
