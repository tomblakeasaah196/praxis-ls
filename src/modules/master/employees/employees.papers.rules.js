/**
 * Employee papers: which staff documents a person must hold, and where each
 * one stands. PURE, no database (15280, owner decisions of 15/12/2026).
 *
 * ── THE LIST ────────────────────────────────────────────────────────────────
 *
 * One company list, kept on the staff-document registry: an EMPLOYEE
 * `party_document_type` with `is_required` is a must-have, and its
 * `employee_scope` says of whom: everyone, drivers only, or foreign staff only.
 * A driving licence asked of the accountant would be a permanent red mark on a
 * complete file, which is how a status stops being read.
 *
 * FOREIGN is decided like the client engine's jurisdiction exemption
 * (compliance.rules.exemptOutsideCountry): a person is foreign only when BOTH
 * their nationality and the employer's country are known and differ. Unknown
 * never counts, in either direction, because a guess here either asks a
 * Cameroonian for a work permit or stops asking a foreigner for one.
 *
 * ── ONE PAPER'S STATUS ──────────────────────────────────────────────────────
 *
 *   OK         on file, checked (or filed by HR, who checked it by filing it)
 *   EXPIRING   on file, lapses within EXPIRING_DAYS
 *   TO_CHECK   the employee sent it; HR has not accepted it yet
 *   EXPIRED    the newest one on file has passed its date
 *   REQUESTED  not on file, asked for, not sent yet
 *   REJECTED   HR turned the last one down and asked again
 *   MISSING    not on file and nobody has asked
 *
 * ── THE PERSON'S STATE ──────────────────────────────────────────────────────
 *
 * The worst wins, in the order a person in HR has to act on it: something
 * missing (MISSING, REQUESTED, REJECTED, EXPIRED all mean "not validly on
 * file"), then something to check, then something expiring, then COMPLETE. A
 * paper the employee sent that HR has not checked yet counts as on file for
 * MISSING, because the gap now is HR's to close, not the employee's.
 *
 * Nothing here blocks anything (decision 4). It is a status and a list.
 */
"use strict";

/** How far ahead a must-have paper counts as expiring. */
const EXPIRING_DAYS = 30;

const SCOPES = ["ALL", "DRIVERS", "FOREIGN"];
const MISSING_LIKE = new Set(["MISSING", "REQUESTED", "REJECTED", "EXPIRED"]);
/** A request that is still waiting on somebody. */
const OPEN_REQUEST = new Set(["OPEN", "SUBMITTED", "REJECTED"]);

const upper = (v) => String(v || "").trim().toUpperCase();

function dayIso(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

/** Whole days from `today` (YYYY-MM-DD) to `date`; negative once past. */
function daysUntil(date, today) {
  const d = dayIso(date);
  if (!d) return null;
  const a = Date.parse(`${d}T00:00:00Z`);
  const b = Date.parse(`${dayIso(today)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86_400_000);
}

/** Foreign only when both countries are known and differ. */
function isForeign(employee = {}) {
  const nat = upper(employee.nationality);
  const home = upper(employee.employer_country);
  return Boolean(nat && home && nat !== home);
}

/** Does this must-have apply to this person? */
function scopeApplies(type, employee = {}) {
  const scope = upper(type.employee_scope) || "ALL";
  if (scope === "DRIVERS") return Boolean(employee.is_driver);
  if (scope === "FOREIGN") return isForeign(employee);
  return true;
}

/** The must-have papers for this person: required, active, and in scope. */
function requiredFor(types = [], employee = {}) {
  return (types || []).filter((t) => t && t.is_active !== false && t.is_required === true && scopeApplies(t, employee));
}

/** Rows that count as on file: active, and not turned down. */
const heldDocs = (documents = []) =>
  (documents || []).filter((d) => d && d.is_active !== false && upper(d.verification_status) !== "REJECTED");

/** A document the employee sent that HR has not ruled on. */
const awaitingCheck = (d) => upper(d.source) === "EMPLOYEE" && upper(d.verification_status) === "PENDING";

/** A timestamp as milliseconds, whether pg handed back a Date or a string. */
function ms(v) {
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(String(v || ""));
  return Number.isNaN(t) ? 0 : t;
}

/** The most recently filed row: the renewal is the one that counts. */
function newest(rows) {
  return [...rows].sort((a, b) => ms(b.created_at) - ms(a.created_at))[0] || null;
}

/** The latest still-open request per type id. */
function openRequestsByType(requests = []) {
  const out = new Map();
  for (const r of requests || []) {
    if (!r || !OPEN_REQUEST.has(upper(r.status))) continue;
    const prev = out.get(r.document_type_id);
    if (!prev || ms(r.created_at) > ms(prev.created_at)) out.set(r.document_type_id, r);
  }
  return out;
}

/** One paper's status, given the newest row on file and the open request. */
function paperStatus({ doc, request, today }) {
  if (doc) {
    const left = daysUntil(doc.expires_on, today);
    if (left !== null && left < 0) return request && upper(request.status) === "OPEN" ? "REQUESTED" : "EXPIRED";
    if (awaitingCheck(doc)) return "TO_CHECK";
    if (left !== null && left <= EXPIRING_DAYS) return "EXPIRING";
    return "OK";
  }
  if (request && upper(request.status) === "REJECTED") return "REJECTED";
  if (request && OPEN_REQUEST.has(upper(request.status))) return "REQUESTED";
  return "MISSING";
}

/** The person's state from their papers' statuses, worst first. */
function rollUp(statuses = []) {
  if (statuses.some((s) => MISSING_LIKE.has(s))) return "MISSING";
  if (statuses.some((s) => s === "TO_CHECK")) return "TO_CHECK";
  if (statuses.some((s) => s === "EXPIRING")) return "EXPIRING";
  return "COMPLETE";
}

/**
 * Evaluate one person.
 *
 * @param {object} p
 * @param {object} p.employee   is_driver, nationality, employer_country, status
 * @param {object[]} p.types    EMPLOYEE document types (is_required, employee_scope, ...)
 * @param {object[]} p.documents the person's employee_document rows
 * @param {object[]} p.requests the person's employee_document_request rows
 * @param {string} [p.today]    YYYY-MM-DD, for tests
 * @returns {{ state: string|null, items: object[], to_check: object[], counts: object }}
 */
function evaluate({ employee = {}, types = [], documents = [], requests = [], today } = {}) {
  const day = dayIso(today) || new Date().toISOString().slice(0, 10);
  // A person who has left is not chased for papers.
  if (upper(employee.status) === "TERMINATED") return { state: null, items: [], to_check: [], counts: {} };

  const held = heldDocs(documents);
  const open = openRequestsByType(requests);
  const items = requiredFor(types, employee).map((t) => {
    const doc = newest(held.filter((d) => d.document_type_id === t.document_type_id));
    const request = open.get(t.document_type_id) || null;
    return {
      document_type_id: t.document_type_id,
      code: t.code,
      name: t.name,
      scope: upper(t.employee_scope) || "ALL",
      requires_expiry: t.requires_expiry === true,
      status: paperStatus({ doc, request, today: day }),
      document_id: doc ? doc.document_id : null,
      expires_on: doc ? dayIso(doc.expires_on) : null,
      request_id: request ? request.request_id : null,
      request_status: request ? upper(request.status) : null,
      review_note: request && upper(request.status) === "REJECTED" ? request.review_note || null : null,
    };
  });

  // Anything the employee sent and HR has not checked, must-have or not: a
  // paper HR asked for outside the list still needs somebody to look at it.
  const typeName = new Map((types || []).map((t) => [t.document_type_id, t.name]));
  const toCheck = held.filter(awaitingCheck).map((d) => ({
    document_id: d.document_id,
    document_type_id: d.document_type_id,
    name: typeName.get(d.document_type_id) || d.title || "Document",
  }));

  const statuses = items.map((i) => i.status);
  if (toCheck.length && !statuses.includes("TO_CHECK")) statuses.push("TO_CHECK");
  const counts = {};
  for (const s of items.map((i) => i.status)) counts[s] = (counts[s] || 0) + 1;
  return { state: rollUp(statuses), items, to_check: toCheck, counts };
}

/**
 * Check a settings save before it is written. Returns the rows to apply, or
 * throws the problem as a plain message for the caller to raise.
 */
function normaliseSettings(items = [], knownIds = new Set()) {
  const out = [];
  for (const it of items || []) {
    if (!it || !knownIds.has(it.document_type_id)) {
      return { error: "Choose staff document types from the list" };
    }
    const scope = upper(it.employee_scope) || "ALL";
    if (!SCOPES.includes(scope)) return { error: "Choose who the document is for" };
    out.push({ document_type_id: it.document_type_id, is_required: it.is_required === true, employee_scope: scope });
  }
  return { rows: out };
}

module.exports = {
  EXPIRING_DAYS, SCOPES, OPEN_REQUEST,
  daysUntil, isForeign, scopeApplies, requiredFor, heldDocs, awaitingCheck,
  openRequestsByType, paperStatus, rollUp, evaluate, normaliseSettings,
};
