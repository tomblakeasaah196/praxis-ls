/**
 * Employee bulk import: the judgement. PURE, no database, no spreadsheet.
 *
 * Three steps, each a function the tests call directly:
 *
 *   normaliseRow   raw cells → typed values, one error per bad cell
 *   buildPlan      rows + the employees already on file → one decision per row:
 *                  create, update (with the exact fields that change), unchanged,
 *                  review (an ambiguous name), skip, or blocked
 *   the commit     (employees.import.service.js) applies a plan; it decides
 *                  nothing this file has not already shown in the preview
 *
 * ── WHO IS WHO ─────────────────────────────────────────────────────────────
 *
 * Matricule first, then name. A Matricule is a fact; a name is a string people
 * type four ways ("TCHEUGOUE NANA Luc Marcel", "Luc Marcel Tcheugoue Nana"), so
 * names are compared FOLDED: no accents, no case, words sorted. A folded name
 * that fits two people is never guessed at: the row goes to review and a
 * person picks. A wrong merge writes one person's CNPS number onto another's
 * record, and nothing downstream would ever notice.
 *
 * ── WHAT AN UPDATE TOUCHES ─────────────────────────────────────────────────
 *
 * Only a cell that is filled AND differs from what is recorded. A blank cell is
 * "no change", never "erase": HR fills the column they have and leaves the rest,
 * and a file that erased everything it did not mention would wipe a record the
 * first time somebody sent a partial sheet. `#CLEAR` is the one way to erase.
 */
"use strict";

const {
  IMPORT_COLUMNS, SYNONYMS, CLEAR_MARKER, MAX_ROWS,
} = require("./employees.import.columns");
const { foldIdNumber } = require("./employees.rules");

const COLUMN = new Map(IMPORT_COLUMNS.map((c) => [c.key, c]));
const KEYS_NEVER_CLEARED = new Set(["full_name", "staff_no"]);

/* ── Folding ───────────────────────────────────────────────────────────── */

/** Lowercase, accents off, punctuation to spaces, single spaces. */
function fold(s) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A name with its words sorted, so word order cannot split one person into two. */
function foldName(s) {
  return fold(s).split(" ").filter(Boolean).sort().join(" ");
}

/** Matricules compare case- and space-insensitively: "slas-004 " is SLAS-004. */
const foldStaffNo = (s) => String(s ?? "").replace(/\s+/g, "").toUpperCase();

/* ── Cells ─────────────────────────────────────────────────────────────── */

/** Excel's text-cell guard: a leading apostrophe is formatting, not content. */
const stripTick = (s) => String(s).replace(/^'/, "");

/** A real calendar date? (rejects 31/02) */
function realDate(y, m, d) {
  if (y < 1900 || y > 2200) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * Read a date the three ways a sheet delivers one: an Excel date (the parser
 * hands it over as an ISO instant), ISO text, or text typed DAY FIRST. A two
 * digit year is refused rather than guessed: "01/02/03" has six readings.
 */
function parseDateCell(v) {
  if (typeof v === "number" && Number.isFinite(v)) {
    // An Excel serial that reached us as a bare number (a CSV, a formula).
    const ms = Math.round((v - 25569) * 86400000);
    const dt = new Date(ms);
    if (Number.isNaN(dt.getTime())) return null;
    return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = stripTick(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return realDate(y, mo, d) ? iso(y, mo, d) : null;
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return realDate(y, mo, d) ? iso(y, mo, d) : null;
  }
  return null;
}

/** "250 000", "250,000", "250000 FCFA" → 250000. Decimal comma accepted ("12,5"). */
function parseNumberCell(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = stripTick(v).replace(/[\s\u00a0\u202f]/g, "").replace(/(xaf|fcfa|cfa|days?|jours?)$/i, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One cell → { value } | { clear: true } | { error }. `value` is already the
 * shape the employee row stores (ISO date, number, uppercase code, boolean).
 */
function normaliseCell(col, raw) {
  if (raw === null || raw === undefined) return { value: undefined };
  const text = typeof raw === "string" ? stripTick(raw).replace(/\s+/g, " ").trim() : raw;
  if (text === "") return { value: undefined };
  if (typeof text === "string" && text.toUpperCase() === CLEAR_MARKER) {
    if (KEYS_NEVER_CLEARED.has(col.key)) return { error: `${col.header} can't be cleared` };
    return { clear: true };
  }
  const tooLong = (s) => (col.max && s.length > col.max ? { error: `${col.header} is longer than ${col.max} characters` } : null);

  switch (col.type) {
    case "date": {
      const d = parseDateCell(text);
      return d ? { value: d } : { error: `${col.header} "${text}" is not a date. Use dd/mm/yyyy` };
    }
    case "int":
    case "number":
    case "money": {
      const n = parseNumberCell(text);
      if (n === null) return { error: `${col.header} "${text}" is not a number` };
      if (col.type === "int" && !Number.isInteger(n)) return { error: `${col.header} must be a whole number` };
      if (col.type === "money" && n < 0) return { error: `${col.header} can't be negative` };
      if (col.min !== undefined && n < col.min) return { error: `${col.header} can't be below ${col.min}` };
      if (col.max !== undefined && n > col.max) return { error: `${col.header} can't be above ${col.max}` };
      return { value: n };
    }
    case "enum": {
      const f = fold(text);
      const direct = col.list.find((v) => fold(v) === f || fold(v.replace(/_/g, " ")) === f);
      const syn = (SYNONYMS[col.synonyms || col.key] || {})[f];
      const v = direct || syn;
      if (!v) return { error: `${col.header} "${text}" is not one of ${col.list.join(", ")}` };
      return { value: col.key === "is_driver" ? v === "YES" : v };
    }
    case "email": {
      const s = String(text).toLowerCase();
      return EMAIL.test(s) ? { value: s } : { error: `${col.header} "${text}" is not an email address` };
    }
    case "upper": {
      const s = String(text).toUpperCase();
      if (col.length && s.length !== col.length) return { error: `${col.header} must be ${col.length} letters, like ${col.example || "CM"}` };
      return tooLong(s) || { value: s };
    }
    case "phone":
    case "text":
    case "ref":
    default: {
      const s = String(text);
      return tooLong(s) || { value: s };
    }
  }
}

/**
 * One row of raw cells → { values, clears, errors }. `values` holds only the
 * cells that were filled; `clears` the keys marked #CLEAR.
 */
function normaliseRow(raw = {}) {
  const values = {};
  const clears = new Set();
  const errors = [];
  for (const col of IMPORT_COLUMNS) {
    if (!Object.prototype.hasOwnProperty.call(raw, col.key)) continue;
    const out = normaliseCell(col, raw[col.key]);
    if (out.error) errors.push({ column: col.header, message: out.error });
    else if (out.clear) clears.add(col.key);
    else if (out.value !== undefined) values[col.key] = out.value;
  }
  return { values, clears, errors };
}

/* ── Reference resolution ─────────────────────────────────────────────── */

/** Find one record whose code or name folds to `text`. → record | null | "ambiguous" */
function findByCodeOrName(list, text, { code = "code", names = ["name"] } = {}) {
  const f = fold(text);
  const byCode = list.filter((r) => r[code] && fold(r[code]) === f);
  if (byCode.length === 1) return byCode[0];
  const byName = list.filter((r) => names.some((n) => r[n] && fold(r[n]) === f));
  if (byName.length === 1) return byName[0];
  if (byCode.length + byName.length > 1) return "ambiguous";
  return null;
}

/* ── Comparing a recorded value with a sheet value ─────────────────────── */

/** A recorded value in the same shape normaliseCell produces, so equal means equal. */
function recordedShape(col, v) {
  if (v === null || v === undefined || v === "") return null;
  if (col.type === "date") {
    if (v instanceof Date) return iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
    return String(v).slice(0, 10);
  }
  if (["int", "number", "money"].includes(col.type)) return Number(v);
  if (typeof v === "boolean") return v;
  return String(v).replace(/\s+/g, " ").trim();
}

const same = (a, b) => (a === null && b === null) || (a !== null && b !== null && String(a) === String(b));

/** What the person reading the preview sees for a value. Dates day-first. */
function display(col, v) {
  if (v === null || v === undefined) return null;
  if (col && col.type === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return v;
}

/* ── The plan ─────────────────────────────────────────────────────────── */

/**
 * The template's own worked example, left in by mistake. Recognised by its
 * name AND its ID number, so a real employee who happens to share the name is
 * never skipped.
 */
function isTemplateExample(values) {
  const nameEx = COLUMN.get("full_name").example;
  const idEx = COLUMN.get("id_document_number").example;
  return foldName(values.full_name) === foldName(nameEx) && String(values.id_document_number || "") === idEx;
}

/** The numbers one person has and nobody shares. */
const IDENTITY_NUMBERS = [
  { key: "id_document_number", label: "ID card number" },
  { key: "cnps_number", label: "CNPS number" },
];
const LICENCE_KEYS = ["licence_number", "licence_category", "licence_issued_on", "licence_expires_on"];
const BANK_KEYS = IMPORT_COLUMNS.filter((c) => c.target === "bank").map((c) => c.key);

/**
 * The value an existing employee currently holds for a column, read from
 * wherever that column lives (the row, the bank block, the licence document,
 * the leave ledger).
 */
function currentValue(emp, col, lookups) {
  switch (col.target) {
    case "bank": return (emp.bank_block || {})[col.key] ?? null;
    case "licence": {
      const l = emp.licence || {};
      return { licence_number: l.document_number, licence_category: l.category, licence_issued_on: l.issued_on, licence_expires_on: l.expires_on }[col.key] ?? null;
    }
    case "leave": return emp.annual_leave_balance ?? 0;
    default:
      if (col.key === "entity_id") {
        const e = lookups.entities.find((x) => x.entity_id === emp.entity_id);
        return e ? (e.code || e.legal_name) : null;
      }
      if (col.key === "scope_id") return emp.department ?? null;
      if (col.key === "reports_to") return emp.manager_label ?? null;
      return emp[col.key] ?? null;
  }
}

/**
 * Build the preview.
 *
 * @param {object[]} rows      parsed rows ({ __row, ...cells })
 * @param {object[]} existing  employees on file, each with bank_block, licence
 *                             ({document_id, document_number, category,
 *                             issued_on, expires_on} | null),
 *                             annual_leave_balance and manager_label
 * @param {object}   lookups   { entities: [{entity_id, code, legal_name}],
 *                               departments: [{scope_id, code, name}] }
 * @returns {{ rows: PlanRow[], summary: object }}
 */
function buildPlan({ rows = [], existing = [], lookups = {}, decisions = {} } = {}) {
  const L = { entities: lookups.entities || [], departments: lookups.departments || [] };
  const byStaffNo = new Map();
  const byName = new Map();
  // One person's numbers, for a row whose name matches nobody (PEO-17).
  const byNumber = { id_document_number: new Map(), cnps_number: new Map() };
  for (const e of existing) {
    if (e.staff_no) byStaffNo.set(foldStaffNo(e.staff_no), e);
    for (const key of Object.keys(byNumber)) {
      const no = foldIdNumber(e[key]);
      if (no) byNumber[key].set(no, [...(byNumber[key].get(no) || []), e]);
    }
    const k = foldName(e.full_name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(e);
  }

  const plan = rows.slice(0, MAX_ROWS).map((raw) => {
    const { values, clears, errors } = normaliseRow(raw);
    const r = {
      row: raw.__row,
      action: null,
      employee_id: null,
      staff_no: values.staff_no || null,
      full_name: values.full_name || null,
      changes: [],
      errors: errors.map((e) => `${e.message}`),
      warnings: [],
      candidates: [],
      values,
      clears: [...clears],
      refs: {},
    };

    if (values.full_name && isTemplateExample(values)) {
      r.action = "skip";
      r.warnings.push("This is the template's example row, so it is not loaded");
      return r;
    }
    if (!values.staff_no && !values.full_name) {
      r.action = "blocked";
      r.errors.unshift("Needs a Matricule or a Full name to know who this is");
      return r;
    }

    // ── Who is it ────────────────────────────────────────────────────────
    // A reviewer's pick (an employee id, or "new") settles a row that a name
    // alone could not. It is applied HERE, inside the one plan, so the rest
    // of the file (a manager named on another row, a duplicate) is judged
    // exactly as it was in the preview.
    const decision = decisions[raw.__row];
    let emp = null;
    if (decision && decision !== "new" && decision !== "skip") {
      emp = existing.find((e) => e.employee_id === decision) || null;
      if (!emp) r.errors.push("The employee picked for this row no longer exists");
    } else if (decision === "new") {
      emp = values.staff_no ? byStaffNo.get(foldStaffNo(values.staff_no)) || null : null;
    } else if (values.staff_no) {
      emp = byStaffNo.get(foldStaffNo(values.staff_no)) || null;
      if (!emp && values.full_name) {
        const named = byName.get(foldName(values.full_name)) || [];
        if (named.length) {
          // A Matricule nobody holds, on a name somebody does: most likely a
          // typo in the Matricule. Creating a second record would be the
          // worse mistake, so a person decides.
          r.action = "review";
          r.candidates = named.map(candidate);
          r.warnings.push(`No employee has Matricule ${values.staff_no}, but ${named.length === 1 ? "someone" : named.length + " people"} on file share this name`);
        }
      }
    } else {
      const named = byName.get(foldName(values.full_name)) || [];
      if (named.length === 1) emp = named[0];
      else if (named.length > 1) {
        r.action = "review";
        r.candidates = named.map(candidate);
        r.warnings.push(`${named.length} employees on file are called ${values.full_name}. Add the Matricule, or pick one`);
      }
    }
    // Nobody of that name or Matricule, but somebody with that ID card or CNPS
    // number: most likely them, under a name typed another way. Creating a
    // second record pays them twice, so a person decides.
    if (!emp && !decision && !r.action) {
      const matches = IDENTITY_NUMBERS.flatMap(({ key, label }) =>
        (byNumber[key].get(foldIdNumber(values[key])) || []).map((e) => ({ e, label })));
      if (matches.length) {
        r.action = "review";
        r.candidates = [...new Map(matches.map(({ e }) => [e.employee_id, e])).values()].map(candidate);
        const labels = [...new Set(matches.map((m) => m.label))].join(" and ");
        r.warnings.push(`Same ${labels} as ${r.candidates.map((c) => c.full_name).join(", ")}, already on file`);
      }
    }
    if (emp && emp.status === "TERMINATED") {
      const on = display({ type: "date" }, recordedShape({ type: "date" }, emp.terminated_on));
      r.warnings.push(`${emp.full_name} left${on ? ` on ${on}` : ""}. Loading this row changes their record and does not bring them back`);
    }
    if (emp) {
      r.employee_id = emp.employee_id;
      r.staff_no = emp.staff_no || r.staff_no;
      r.full_name = r.full_name || emp.full_name;
    }
    r._emp = emp;
    return r;
  });

  // ── The same person twice in one file ────────────────────────────────────
  const seen = new Map();
  for (const r of plan) {
    if (r.action === "skip" || r.action === "blocked") continue;
    const key = r.employee_id ? `id:${r.employee_id}`
      : r.values.staff_no ? `no:${foldStaffNo(r.values.staff_no)}`
        : `name:${foldName(r.values.full_name)}`;
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(r);
  }
  // Two new people under one name, one row with a Matricule and one without:
  // the two keys differ and the person does not (PEO-20).
  for (const [key, group] of seen) {
    if (!key.startsWith("name:")) continue;
    const name = key.slice("name:".length);
    for (const [other, rowsOf] of seen) {
      if (other.startsWith("no:") && rowsOf.some((g) => foldName(g.values.full_name) === name)) {
        for (const g of rowsOf) if (!group.includes(g)) group.push(g);
      }
    }
    group.sort((a, b) => a.row - b.row);
  }
  for (const group of seen.values()) {
    if (group.length < 2) continue;
    const rowsList = group.map((g) => g.row).join(", ");
    for (const g of group) g.errors.push(`The same person appears more than once in this file (rows ${rowsList}). Keep one row`);
  }

  // The same card on two rows under two names. A warning: a clerk who copied
  // the number down one line is likelier than the same person twice.
  for (const { key, label } of IDENTITY_NUMBERS) {
    const rowsWith = new Map();
    for (const r of plan) {
      const no = r.action === "skip" || r.action === "blocked" ? "" : foldIdNumber(r.values[key]);
      if (no) rowsWith.set(no, [...(rowsWith.get(no) || []), r]);
    }
    for (const group of rowsWith.values()) {
      if (group.length < 2 || group.some((g) => g.errors.length)) continue;
      const rowsList = group.map((g) => g.row).join(", ");
      for (const g of group) g.warnings.push(`Rows ${rowsList} carry the same ${label}. Check they are different people`);
    }
  }

  // ── Managers named in the file (new hires can manage new hires) ─────────
  const fileByStaffNo = new Map();
  const fileByName = new Map();
  for (const r of plan) {
    if (r.action === "skip" || r.action === "blocked") continue;
    if (r.values.staff_no) fileByStaffNo.set(foldStaffNo(r.values.staff_no), r);
    const k = foldName(r.values.full_name || r.full_name);
    if (k) fileByName.set(k, fileByName.has(k) ? "ambiguous" : r);
  }

  for (const r of plan) {
    if (r.action === "skip" || r.action === "blocked") continue;
    resolveRefs(r, { L, byStaffNo, byName, fileByStaffNo, fileByName });
    if (r.action === "review") { finishReview(r); continue; }
    if (r._emp) diffUpdate(r, r._emp, L);
    else checkCreate(r, L);
    crossChecks(r, r._emp, lookups.today);
    if (r.errors.length) r.action = "blocked";
  }

  for (const r of plan) delete r._emp;
  return { rows: plan, summary: summarise(plan) };
}

const candidate = (e) => ({
  employee_id: e.employee_id,
  staff_no: e.staff_no || null,
  full_name: e.full_name,
  job_title: e.job_title || null,
  date_of_birth: display({ type: "date" }, recordedShape({ type: "date" }, e.date_of_birth)),
});

/** Entity, department and line manager: text in the sheet, ids on the record. */
function resolveRefs(r, { L, byStaffNo, byName, fileByStaffNo, fileByName }) {
  const v = r.values;
  if (v.entity_id !== undefined) {
    const e = findByCodeOrName(L.entities, v.entity_id, { names: ["legal_name", "name"] });
    if (e === "ambiguous") r.errors.push(`Employer entity "${v.entity_id}" fits more than one company. Use its code`);
    else if (!e) r.errors.push(`Employer entity "${v.entity_id}" is not a company in Praxis`);
    else r.refs.entity_id = e.entity_id;
  }
  if (v.scope_id !== undefined) {
    const d = findByCodeOrName(L.departments, v.scope_id);
    if (d && d !== "ambiguous") r.refs.department = { scope_id: d.scope_id, department: d.name };
    else {
      // Departments are not required to exist yet (0490: imports must not be
      // blocked by an organigramme nobody has built). Kept as text.
      r.refs.department = { scope_id: null, department: v.scope_id };
      r.warnings.push(`Department "${v.scope_id}" is not set up in Praxis yet. It is recorded as text`);
    }
  }
  if (v.reports_to !== undefined) {
    const t = v.reports_to;
    const own = r.employee_id || null;
    let mgr = byStaffNo.get(foldStaffNo(t)) || null;
    let fileRow = mgr ? null : fileByStaffNo.get(foldStaffNo(t)) || null;
    if (!mgr && !fileRow) {
      const named = byName.get(foldName(t)) || [];
      if (named.length === 1) mgr = named[0];
      else if (named.length > 1) { r.errors.push(`Line manager "${t}" fits ${named.length} people. Use their Matricule`); return; }
      else {
        const f = fileByName.get(foldName(t));
        if (f === "ambiguous") { r.errors.push(`Line manager "${t}" fits more than one row of this file. Use their Matricule`); return; }
        fileRow = f || null;
      }
    }
    if (fileRow && fileRow.employee_id) { mgr = { employee_id: fileRow.employee_id, full_name: fileRow.full_name }; fileRow = null; }
    if (mgr) {
      if (own && mgr.employee_id === own) r.errors.push("Somebody can't be their own line manager");
      else r.refs.reports_to = { employee_id: mgr.employee_id, label: mgr.full_name };
    } else if (fileRow) {
      if (fileRow === r) r.errors.push("Somebody can't be their own line manager");
      else r.refs.reports_to = { row: fileRow.row, label: fileRow.values.full_name || t };
    } else {
      r.errors.push(`Line manager "${t}" is not an employee, here or in this file`);
    }
  }
}

/** An ambiguous row: show the fields it would set, so whoever picks can compare. */
function finishReview(r) {
  for (const [key, value] of Object.entries(r.values)) {
    const col = COLUMN.get(key);
    r.changes.push({ key, column: col.header, before: null, after: display(col, value) });
  }
}

/** Fields that differ from the record. Blank → untouched; #CLEAR → emptied. */
function diffUpdate(r, emp, L) {
  r.action = "update";
  for (const col of IMPORT_COLUMNS) {
    if (col.key === "staff_no") continue;
    const cleared = r.clears.includes(col.key);
    const has = Object.prototype.hasOwnProperty.call(r.values, col.key);
    if (!has && !cleared) continue;
    const before = recordedShape(col, currentValue(emp, col, L));
    let after;
    if (cleared) after = col.target === "leave" ? 0 : null;
    else if (col.key === "entity_id") {
      if (!r.refs.entity_id) continue;
      if (r.refs.entity_id === emp.entity_id) continue;
      after = r.values.entity_id;
    } else if (col.key === "scope_id") {
      const d = r.refs.department;
      if (!d) continue;
      if ((d.scope_id && d.scope_id === emp.scope_id) || (!d.scope_id && fold(d.department) === fold(emp.department))) continue;
      after = d.department;
    } else if (col.key === "reports_to") {
      const m = r.refs.reports_to;
      if (!m || (m.employee_id && m.employee_id === emp.reports_to)) continue;
      after = m.label;
    } else after = recordedShape(col, r.values[col.key]);
    if (same(before, after)) continue;
    r.changes.push({ key: col.key, column: col.header, before: display(col, before), after: display(col, after) });
  }
  if (!r.changes.length) r.action = "unchanged";
}

/** A new hire: full name is the floor; the contract facts are reported, not enforced. */
function checkCreate(r, L) {
  r.action = "create";
  if (!r.values.full_name) {
    r.errors.push(`No employee has Matricule ${r.values.staff_no}. To create one, the row needs a Full name`);
    return;
  }
  if (r.values.entity_id === undefined) {
    if (L.entities.length === 1) r.refs.entity_id = L.entities[0].entity_id;
    else if (L.entities.length > 1) r.errors.push("Employer entity is needed: there is more than one company");
  }
  const missing = IMPORT_COLUMNS
    .filter((c) => c.required && c.key !== "full_name" && c.key !== "entity_id")
    .filter((c) => r.values[c.key] === undefined)
    .map((c) => c.header);
  if (missing.length) r.warnings.push(`Loaded as not contract-ready. Missing: ${missing.join(", ")}`);
  for (const [key, value] of Object.entries(r.values)) {
    const col = COLUMN.get(key);
    let after = value;
    if (key === "scope_id") after = r.refs.department ? r.refs.department.department : value;
    if (key === "reports_to") after = r.refs.reports_to ? r.refs.reports_to.label : value;
    r.changes.push({ key, column: col.header, before: null, after: display(col, after) });
  }
}

/** Rules that span columns, checked against the record as it WILL be. */
function crossChecks(r, emp, today) {
  const final = (key) => {
    if (r.clears.includes(key)) return null;
    if (r.values[key] !== undefined) return r.values[key];
    return emp ? recordedShape(COLUMN.get(key), currentValue(emp, COLUMN.get(key), { entities: [] })) : null;
  };
  if (final("is_driver") === true) {
    const gaps = ["licence_number", "licence_issued_on", "licence_expires_on"].filter((k) => final(k) === null || final(k) === undefined);
    if (gaps.length) r.errors.push(`A driver needs ${gaps.map((k) => COLUMN.get(k).header).join(", ")}`);
    if (!final("licence_category")) r.warnings.push("Licence category is empty");
  }
  const issued = final("licence_issued_on");
  const expires = final("licence_expires_on");
  if (issued && expires && expires < issued) r.errors.push("Licence expires on is before Licence issued on");
  const pm = final("payment_method");
  if (pm === "BANK_TRANSFER" && !final("account_number")) r.warnings.push("Paid by bank transfer, but no Account number (RIB)");
  if (pm === "MOBILE_MONEY" && !final("mobile_money_number")) r.warnings.push("Paid by mobile money, but no Mobile money number");
  const dob = final("date_of_birth");
  const hired = final("hired_on");
  if (dob && hired && hired < dob) r.errors.push("Start date is before Date of birth");
  // The status follows the start date (employees.lifecycle), so say what the
  // date in this row, or the lack of one, will make of the person.
  if (r.values.hired_on && r.values.hired_on > (today || new Date().toISOString().slice(0, 10))) {
    r.warnings.push(`Pending until the start date, ${display({ type: "date" }, r.values.hired_on)}, then Active by itself`);
  } else if (!emp && !hired) {
    r.warnings.push("Pending, with no pay, leave or attendance, until a Start date is filled in");
  }
}

function summarise(plan) {
  const s = { total: plan.length, create: 0, update: 0, unchanged: 0, review: 0, skip: 0, blocked: 0, fields_changed: 0 };
  for (const r of plan) {
    s[r.action] = (s[r.action] || 0) + 1;
    if (r.action === "update") s.fields_changed += r.changes.length;
  }
  return s;
}

/**
 * The plan the commit runs: the preview's plan with the reviewer's choices
 * applied. `decisions` maps a sheet row number to an employee id (update that
 * person), "new" (create, whatever the name matches) or "skip".
 */
function applyDecisions({ rows, existing, lookups }, decisions = {}) {
  const plan = buildPlan({ rows, existing, lookups, decisions });
  for (const r of plan.rows) if (decisions[r.row] === "skip") r.action = "skip";
  plan.summary = summarise(plan.rows);
  return plan;
}

module.exports = {
  fold, foldName, foldStaffNo, parseDateCell, parseNumberCell, normaliseCell, normaliseRow,
  buildPlan, applyDecisions, recordedShape, display, findByCodeOrName,
  LICENCE_KEYS, BANK_KEYS, COLUMN,
};
