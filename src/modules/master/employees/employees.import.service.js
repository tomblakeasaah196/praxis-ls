/**
 * Employee bulk import: the three steps the screen walks through.
 *
 *   template  the .xlsx HR fills, with this tenant's companies and departments
 *   preview   read a filled file, decide every row, write NOTHING
 *   commit    the same file again, plus the reviewer's choices, and write
 *
 * ── WHY COMMIT TAKES THE FILE AGAIN, NOT THE PREVIEW ───────────────────────
 *
 * The preview's rows went to a browser and back. Trusting them would let a
 * edited request write fields the preview never showed, onto a person it never
 * matched. Re-planning from the file on the server means the commit can only
 * ever do what `buildPlan` decides, and `buildPlan` is the function the tests
 * pin. The reviewer contributes choices (which person, or "new", or "skip"),
 * never values.
 *
 * ── ONE ROW, ONE TRANSACTION ───────────────────────────────────────────────
 *
 * `employees.service.create` owns its own transaction (it allocates the
 * matricule inside it), so rows cannot share one. A row that fails is reported
 * and the rest still land. That is safe to retry because the import is
 * idempotent: uploading the same file again matches everyone already loaded,
 * finds nothing different and does nothing to them.
 */
"use strict";

const service = require("./employees.service");
const { schemas } = require("./employees.validator");
const { buildTemplate, parseUploaded } = require("./employees.import");
const { applyDecisions, COLUMN } = require("./employees.import.rules");
const { IMPORT_COLUMNS, MAX_ROWS } = require("./employees.import.columns");
const { resolveContext } = require("../../../services/spreadsheet");
const leaveRepo = require("../../hr/leave_allowance/leave_allowance.repo");
const { accrueEmployee } = require("../../hr/leave_allowance/leave.accrual");
const { OPENING_BALANCE_NOTE } = require("../../hr/leave_allowance/leave.rules");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { resolveActorId } = require("../../../shared/events/emit");
const { companyToday } = require("../../../services/documents/numbering.service");

const LICENCE_CODE = "EMP_DRIVING_LICENCE";
const ANNUAL = "ANNUAL";

/** "Driving licence category B, C" ↔ "B, C". The licence row has no category column. */
const licenceTitle = (cat) => (cat ? `Driving licence category ${cat}` : "Driving licence");
const categoryFromTitle = (t) => {
  const m = /category\s+(.+)$/i.exec(String(t || ""));
  return m ? m[1].trim() : null;
};

/* ── Reading what is on file ───────────────────────────────────────────── */

async function loadEntities(client) {
  const { rows } = await client.query(
    "SELECT entity_id, code, legal_name FROM corporate_entity WHERE is_active ORDER BY legal_name",
  );
  return rows;
}

/**
 * Every employee, in the shape `buildPlan` compares against: the row, the
 * manager's name, the driving-licence document and this year's annual-leave
 * balance. Four queries for the whole roster, not four per person.
 */
async function loadExisting(client, { year }) {
  const { rows: employees } = await client.query(
    `SELECT e.*, m.full_name AS manager_label
       FROM employee e
       LEFT JOIN employee m ON m.employee_id = e.reports_to
      ORDER BY e.created_at`,
  );
  const { rows: licences } = await client.query(
    `SELECT DISTINCT ON (d.employee_id)
            d.employee_id, d.document_id, d.document_number, d.title, d.issued_on, d.expires_on
       FROM employee_document d
       JOIN party_document_type t ON t.document_type_id = d.document_type_id
      WHERE t.code = $1 AND d.is_active
      ORDER BY d.employee_id, d.created_at DESC`,
    [LICENCE_CODE],
  );
  const annual = await leaveRepo.findTypeByCode(client, ANNUAL);
  const balances = new Map();
  if (annual) {
    const { rows } = await client.query(
      `SELECT employee_id, sum(days)::float AS balance
         FROM leave_ledger
        WHERE leave_type_id = $1 AND period_year = $2
        GROUP BY employee_id`,
      [annual.leave_type_id, year],
    );
    for (const r of rows) balances.set(r.employee_id, Math.round(Number(r.balance) * 100) / 100);
  }
  const licenceBy = new Map(licences.map((l) => [l.employee_id, { ...l, category: categoryFromTitle(l.title) }]));
  return {
    annual,
    existing: employees.map((e) => ({
      ...e,
      licence: licenceBy.get(e.employee_id) || null,
      annual_leave_balance: balances.get(e.employee_id) ?? 0,
    })),
  };
}

/* ── Template ──────────────────────────────────────────────────────────── */

async function template(client, { departments = [] } = {}) {
  const context = await resolveContext(client, { title: "Employee import template" });
  const entities = await loadEntities(client);
  return buildTemplate({ context, entities, departments });
}

/* ── Preview ───────────────────────────────────────────────────────────── */

async function plan(client, { buffer, departments = [], decisions = {} }) {
  const { rows, unknownHeaders } = await parseUploaded(buffer);
  if (!rows.length) {
    throw new AppError("IMPORT_EMPTY", "No employees found. Fill the Employees sheet from row 2 and upload it again", 422);
  }
  if (rows.length > MAX_ROWS) {
    throw new AppError("IMPORT_TOO_LARGE", `This file has ${rows.length} rows. Split it into files of ${MAX_ROWS} or fewer`, 422);
  }
  const today = await companyToday(client);
  const year = Number(today.slice(0, 4));
  const { existing, annual } = await loadExisting(client, { year });
  const entities = await loadEntities(client);
  const lookups = { entities, departments, today };
  const out = applyDecisions({ rows, existing, lookups }, decisions);
  return { ...out, unknownHeaders, existing, annual, year };
}

/** What the browser gets: no internal fields, no copy of the roster. */
function publicRow(r) {
  return {
    row: r.row,
    action: r.action,
    employee_id: r.employee_id,
    staff_no: r.staff_no,
    full_name: r.full_name,
    changes: r.changes,
    errors: r.errors,
    warnings: r.warnings,
    candidates: r.candidates,
  };
}

async function preview(client, { buffer, departments = [] }) {
  const p = await plan(client, { buffer, departments });
  return {
    summary: p.summary,
    rows: p.rows.map(publicRow),
    unknown_headers: p.unknownHeaders,
  };
}

/* ── Commit ────────────────────────────────────────────────────────────── */

/** Employee-row fields from a planned row: values, clears and resolved refs. */
function employeeFields(r, { forCreate }) {
  const out = {};
  for (const col of IMPORT_COLUMNS) {
    if (col.target !== "employee" || col.type === "ref") continue;
    if (col.key === "staff_no") continue;
    if (r.clears.includes(col.key)) { out[col.key] = null; continue; }
    if (r.values[col.key] !== undefined) out[col.key] = r.values[col.key];
  }
  if (r.refs.entity_id) out.entity_id = r.refs.entity_id;
  if (r.refs.department) Object.assign(out, r.refs.department);
  if (r.clears.includes("scope_id")) Object.assign(out, { scope_id: null, department: null });
  if (r.refs.reports_to && r.refs.reports_to.employee_id) out.reports_to = r.refs.reports_to.employee_id;
  if (r.clears.includes("reports_to")) out.reports_to = null;
  if (forCreate && r.values.staff_no) out.staff_no = r.values.staff_no;
  if (forCreate && !out.salary_currency && out.base_salary !== undefined) out.salary_currency = "XAF";
  return out;
}

/** Only the fields an update actually changes (the preview's `changes`). */
function changedOnly(fields, r) {
  const keys = new Set(r.changes.map((c) => c.key));
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    const col = k === "department" ? "scope_id" : k;
    if (keys.has(col)) out[k] = v;
  }
  return out;
}

/** The bank block as it will be: what is recorded, with this row's cells over it. */
function bankBlock(r, current = {}) {
  const block = { ...(current || {}) };
  let touched = false;
  for (const col of IMPORT_COLUMNS.filter((c) => c.target === "bank")) {
    if (r.clears.includes(col.key)) { delete block[col.key]; touched = true; }
    else if (r.values[col.key] !== undefined) { block[col.key] = String(r.values[col.key]); touched = true; }
  }
  return touched ? block : null;
}

/** Licence fields this row sets, in employee_document's shape, or null. */
function licenceBody(r) {
  const v = r.values;
  const any = ["licence_number", "licence_category", "licence_issued_on", "licence_expires_on"]
    .some((k) => v[k] !== undefined || r.clears.includes(k));
  if (!any) return null;
  const body = {};
  const set = (key, field) => {
    if (r.clears.includes(key)) body[field] = null;
    else if (v[key] !== undefined) body[field] = v[key];
  };
  set("licence_number", "document_number");
  set("licence_issued_on", "issued_on");
  set("licence_expires_on", "expires_on");
  return body;
}

/** Throw the validator's message, not a stack, when a field fails the schema. */
function check(schema, data) {
  const res = schema.safeParse(data);
  if (res.success) return res.data;
  const first = res.error.issues[0];
  const col = COLUMN.get(String(first.path[0] || ""));
  throw new AppError("IMPORT_ROW_INVALID", `${col ? col.header : first.path.join(".")}: ${first.message}`, 422);
}

/** Bring the year's accruals up to date, then post the difference to the target balance. */
async function setLeaveBalance(client, { employee, annual, year, target, actor }) {
  if (!annual || target === undefined || target === null) return;
  const upto = await companyToday(client);
  await accrueEmployee(client, { emp: employee, type: annual, upto, year });
  const { rows } = await client.query(
    `SELECT coalesce(sum(days), 0)::float AS balance FROM leave_ledger
      WHERE employee_id = $1 AND leave_type_id = $2 AND period_year = $3`,
    [employee.employee_id, annual.leave_type_id, year],
  );
  const delta = Math.round((target - Number(rows[0].balance)) * 100) / 100;
  if (delta === 0) return;
  await leaveRepo.insertLedger(client, {
    employee_id: employee.employee_id,
    leave_type_id: annual.leave_type_id,
    period_year: year,
    kind: "ADJUSTMENT",
    days: delta,
    // The prefix is how accrual knows this line speaks for every month up to
    // today, so a hire date moved earlier later cannot credit them again (LEA-03).
    note: `${OPENING_BALANCE_NOTE} to ${target} days`,
    // Through resolveActorId (DATA 2.4): a sandbox load has no app_user row.
    created_by: await resolveActorId(client, actor.user_id),
  });
}

/**
 * The balance on its own: the person is saved by the time it is posted, so a
 * balance that fails must not read as a person who failed (PEO-21). Returns
 * what to tell the reader, or null.
 */
async function leaveBalanceNote(client, args) {
  try {
    await setLeaveBalance(client, args);
    return null;
  } catch (err) {
    logger.warn({ err, employee_id: args.employee.employee_id }, "[employees] import: leave balance not loaded");
    return `Saved, but the leave balance was not loaded: ${err.message}`;
  }
}

/** Why a row the plan held back was not loaded, for the result to say by name. */
function notLoadedReason(r) {
  if (r.action === "review") return ["Nobody was picked for this row", r.warnings[0]].filter(Boolean).join(". ");
  if (r.action === "skip") return r.warnings[0] || "Left out during the review";
  return r.errors[0] || r.warnings[0] || null;
}

/**
 * Load the file. Runs the plan again with the reviewer's `decisions`, then
 * writes every `create` and `update` row. Returns one result per row so the
 * screen can show exactly what landed.
 */
async function commit(client, { buffer, departments = [], decisions = {}, slug = null, actor = {} }) {
  const p = await plan(client, { buffer, departments, decisions });
  const byId = new Map(p.existing.map((e) => [e.employee_id, e]));
  const createdByRow = new Map();
  const results = [];
  const pendingManagers = [];


  for (const r of p.rows) {
    if (r.action !== "create" && r.action !== "update") {
      results.push({ row: r.row, status: r.action === "blocked" || r.action === "review" ? "not_loaded" : r.action, full_name: r.full_name, staff_no: r.staff_no, message: r.action === "unchanged" ? null : notLoadedReason(r) });
      continue;
    }
    try {
      if (r.action === "create") {
        const fields = employeeFields(r, { forCreate: true });
        const bank = bankBlock(r, {});
        const lic = licenceBody(r);
        const data = check(schemas.create, {
          ...fields,
          ...(bank ? { bank_block: bank } : {}),
          documents: lic ? [{ ...lic, document_type_code: LICENCE_CODE, title: licenceTitle(r.values.licence_category) }] : undefined,
        });
        // staff_no is not in the HTTP create schema (it is allocated, never
        // typed). An import may carry the number an employee already has from
        // the previous system, which is the service's documented exception.
        if (fields.staff_no) data.staff_no = fields.staff_no;
        const row = await service.create(client, { data, slug, actor });
        createdByRow.set(r.row, row);
        const note = r.values.annual_leave_balance === undefined ? null
          : await leaveBalanceNote(client, { employee: row, annual: p.annual, year: p.year, target: r.values.annual_leave_balance, actor });
        if (r.refs.reports_to && r.refs.reports_to.row) pendingManagers.push({ r, employeeId: row.employee_id });
        results.push({ row: r.row, status: "created", employee_id: row.employee_id, staff_no: row.staff_no, full_name: row.full_name, ...(note ? { message: note } : {}) });
      } else {
        const emp = byId.get(r.employee_id);
        const fields = changedOnly(employeeFields(r, { forCreate: false }), r);
        const changed = new Set(r.changes.map((c) => c.key));
        const bank = [...changed].some((k) => COLUMN.get(k).target === "bank") ? bankBlock(r, emp.bank_block) : null;
        if (bank) fields.bank_block = bank;
        // The licence is written BEFORE the employee row: `update` refuses
        // is_driver=true without a licence on file, so the paper has to be
        // there first (the same order the 360's edit form uses).
        const lic = [...changed].some((k) => COLUMN.get(k).target === "licence") ? licenceBody(r) : null;
        if (lic) {
          const title = r.values.licence_category !== undefined || r.clears.includes("licence_category")
            ? { title: licenceTitle(r.clears.includes("licence_category") ? null : r.values.licence_category) } : {};
          if (emp.licence) {
            await service.updateDocument(client, { id: emp.employee_id, documentId: emp.licence.document_id, patch: check(schemas.document, { ...lic, ...title }), actor });
          } else {
            await service.addDocument(client, { id: emp.employee_id, body: check(schemas.document, { ...lic, ...title, document_type_code: LICENCE_CODE }), slug, actor });
          }
        }
        if (Object.keys(fields).length) await service.update(client, { id: emp.employee_id, patch: check(schemas.update, fields), actor });
        const target = r.clears.includes("annual_leave_balance") ? 0 : r.values.annual_leave_balance;
        const note = !changed.has("annual_leave_balance") ? null
          : await leaveBalanceNote(client, { employee: emp, annual: p.annual, year: p.year, target, actor });
        if (r.refs.reports_to && r.refs.reports_to.row) pendingManagers.push({ r, employeeId: emp.employee_id });
        results.push({ row: r.row, status: "updated", employee_id: emp.employee_id, staff_no: emp.staff_no, full_name: emp.full_name, fields: r.changes.length, ...(note ? { message: note } : {}) });
      }
    } catch (err) {
      results.push({ row: r.row, status: "failed", full_name: r.full_name, staff_no: r.staff_no, message: err.message || "Could not be saved" });
    }
  }

  // Second pass: a line manager who was a NEW row of this same file only has
  // an id now. Linked after everyone is in, so row order in the sheet does
  // not matter.
  for (const { r, employeeId } of pendingManagers) {
    const mgr = createdByRow.get(r.refs.reports_to.row);
    const res = results.find((x) => x.row === r.row);
    if (!mgr) {
      if (res) res.message = `Saved, but line manager ${r.refs.reports_to.label} was not loaded, so the line is not set`;
      continue;
    }
    try {
      await service.update(client, { id: employeeId, patch: { reports_to: mgr.employee_id }, actor });
    } catch (err) {
      if (res) res.message = `Saved, but the line manager could not be set: ${err.message}`;
    }
  }

  const summary = { created: 0, updated: 0, unchanged: 0, skipped: 0, not_loaded: 0, failed: 0 };
  for (const x of results) {
    if (x.status === "created") summary.created += 1;
    else if (x.status === "updated") summary.updated += 1;
    else if (x.status === "unchanged") summary.unchanged += 1;
    else if (x.status === "skip") summary.skipped += 1;
    else if (x.status === "failed") summary.failed += 1;
    else summary.not_loaded += 1;
  }
  return { summary, results };
}

module.exports = { template, preview, commit, loadExisting, categoryFromTitle, licenceTitle };
