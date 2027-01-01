/**
 * Tenant-native document numbering (doc/BUILD_CONVENTIONS.md §3/§6).
 *
 * Allocates the next human-readable number for a document type from the tenant's
 * `doc_sequence` counter, formatted by the tenant's own numbering scheme (stored
 * in `setting` section='numbering', key=<module_key>) — tenants CRUD the scheme
 * from Settings; there is no hard-coded format. Sequences are physically per
 * schema (live vs sandbox) so a sandbox run never burns a live number.
 *
 * MUST run inside the caller's transaction so the number and the row commit
 * together (the UPSERT ... RETURNING locks the sequence row, serialising
 * concurrent allocations — gap-free per module/year/entity, KB §23.9 spirit).
 *
 * Replaces the storefront `services/numbering.service.js`, which read
 * `shared.document_numbering` / `shared.business_config` (Pixie Girl), not the
 * tenant `doc_sequence`.
 *
 * ── ONE EXCEPTION, AND ONLY ONE ─────────────────────────────────────────────
 *
 * The OPERATION FILE does not number this way any more. Its reference is the
 * one a client holds, so a sequential number hands them the tenant's file
 * volume, its chronology and its neighbours' positions — and invites them to
 * try the number either side. That allocator lives in `operation-reference.js`
 * and is re-exported below so callers still have one numbering entry point.
 *
 * `allocate()` itself is UNCHANGED and stays the only path for every financial
 * and statutory document — invoices, proformas, receipts, journal entries,
 * purchase orders, supplier invoices, tax filings. Those must stay gap-free per
 * entity and per year; randomising them would break reconciliation to fix a
 * problem they do not have (nobody outside the tenant sees them in sequence).
 *
 * ── WHAT A NUMBER IS MADE OF (audit D4, 15/12/2026) ──────────────────────────
 *
 * The company's Document Prefix (corporate_entity.doc_prefix) always leads:
 * SLAS-INV-2026-0042. The tenant scheme sets Code, Padding, Reset, Separator
 * and how the year prints (NUM-01: SLAS-CL26-001), never the prefix. A stored scheme used to carry a `prefix` that
 * replaced every company's own, so two companies issued INV-2026-0001 each
 * (DN-03) and a padding-only save printed INV-INV-2026-00044 (DN-01). The
 * company's prefix now stands where that stored prefix stood, so the stored
 * one is read only where it was the series' code (`foldStored`, E2E-24).
 *
 * The year is the COMPANY's year, in its time zone (the entity's, else the
 * tenant's hr.timezone, else Africa/Douala), not UTC's (DN-06).
 */
"use strict";

const { AppError } = require("../../utils/errors");
const operationReference = require("./operation-reference");
const shared = require("@praxis/shared").numbering;
const { timezoneOf, isValidTimeZone } = require("../../modules/dashboard/workspace/workspace.time");

const DEFAULTS = shared.DEFAULTS;
const formatNumber = shared.formatNumber;

/** What a scheme is made of. The prefix is not one: it is the company's. */
const SCHEME_KEYS = Object.freeze(["code", "padding", "reset", "separator", "year_digits", "year_joined"]);

/**
 * Readable per-module tokens, e.g. SLAS-**OPS**-2026-0001.
 *
 * The token is NOT decoration — `doc_sequence` is keyed (module, year, entity),
 * so the sequence restarts per module. Without a distinguishing token a dossier
 * and an invoice would both read `SLAS-2026-0001`. Before this map the token was
 * the raw module number (`DOC-29-2026-0001`), which is unique but meaningless to
 * anyone reading a document.
 *
 * Shapes match the reference material (`SLAS-OPS-2026-0142`, `SLAS-INV-2026-0311`).
 * Anything unmapped falls back to the numeric code, so a new module keeps working
 * and merely looks unfriendly until it's added here. A tenant can override the
 * token per module via `setting` section='numbering' (see schemeFor).
 *
 * Every token is distinct (tests/unit/numbering.test.js): with the company's
 * prefix leading, the token is the only thing between two series. The three
 * paper families all read "DOC" until 15/12/2026, so a client's and a
 * supplier's paper could carry the same number from two counters.
 */
const MODULE_TOKENS = {
  "MOD-29": "OPS", // operations file
  "MOD-30": "TRO", // transit order
  "MOD-32": "DN", //  delivery note
  "MOD-27": "QTE", // quotation
  "MOD-50": "PRO", // the receipt of a deposit (once "proforma / advance")
  "MOD-50-DI": "DI", // deposit invoice (its own series, MOD-50's grants)
  "MOD-51": "INV", // final invoice
  "MOD-51-CN": "CN", // credit note (its own series, MOD-51's grants)
  "MOD-52": "REC", // receipt
  "MOD-53": "LOAN", // loans and bank credits
  "MOD-55": "JE", //  journal entry
  "MOD-09": "BR", //  bank reconciliation and cash count sheet
  "MOD-82": "TRF", // treasury transfer (15550)
  "MOD-46": "CST", // costing
  "MOD-47": "CT", //  cost tracking
  "MOD-49": "CSH", // cash request / régie
  "MOD-62": "PR", //  purchase request
  "MOD-60": "PO", //  purchase order
  "MOD-61": "SIN", // supplier invoice
  "MOD-33": "GRN", // goods received (procurement GRN allocates under MOD-33 so
  //                it never shares the SIN sequence with supplier invoices)
  "MOD-09-AUT": "AUT", // letter to a bank: who may sign on an account (SIG-08)
  "MOD-52-REL": "REL", // payment reminder (SIG-08)
  "MOD-33-WH": "WRN", // the warehouse's own receipt of the same goods (SIG-08)
  "MOD-16": "SOP", // procedure, every version of one under the same number
  "MOD-36": "OUT", // outbound
  "MOD-38": "CC", //  cycle count
  "MOD-41": "WO", //  work order
  "MOD-42": "DSP", // dispatch
  "MOD-12": "CTR", // HR contract
  // An employee's salary advance agreement (14810). Its own counter, not
  // payroll's: a run is numbered by its period and never allocates here.
  "MOD-17-ADV": "AVS",
  "MOD-01-DOC": "EDOC", // corporate entity administrative document
  "MOD-03": "CL", //  client
  "MOD-20-INTAKE": "SQ", // quote-request intake register (F6). NOT "MOD-20":
  //                     the lead register and the intake register are two
  //                     document families and must not share one counter.
  "MOD-04": "SUP", // supplier
  "MOD-03-DOC": "CDOC", // client KYC document
  "MOD-04-DOC": "SDOC", // supplier KYC document
  // Financial statements (MOD-59) were previously token "PR" — a collision
  // with purchase requests, which are MOD-62 and had no token of their own, so
  // every purchase request numbered as "DOC-62-..." while statements read
  // "PR-...". Statements do not allocate through doc_sequence today, but the
  // token should say what it is either way.
  "MOD-59": "FS", // financial statements (trial balance / CR / bilan / TAFIRE)
};

/**
 * The series a tenant may configure. The operation file is not one: its
 * reference is random (operation-reference.js), so a scheme for it would
 * change nothing (DN-10).
 */
const NOT_CONFIGURABLE = new Set(["MOD-29"]);

// KYC documents can belong to a party that has not yet been linked to one of
// the tenant's corporate entities. With no company there is no Document
// Prefix, so these lead instead of the generic "DOC". A deposit invoice starts
// at three digits, SLAS-DI-2026-001, as the owner wrote it (28/12/2026).
const MODULE_DEFAULT_SCHEMES = {
  "MOD-50-DI": { padding: 3 },
  "MOD-01-DOC": { prefix: "ENT" },
  "MOD-03-DOC": { prefix: "CLI" },
  "MOD-04-DOC": { prefix: "SUP" },
};

const keyOf = (moduleKey) => String(moduleKey || "").trim().toUpperCase();

/** The default code for a series: its token, else its bare module number. */
function tokenFor(moduleKey) {
  const k = keyOf(moduleKey);
  return MODULE_TOKENS[k] || k.replace(/^MOD-/, "");
}

const isConfigurable = (moduleKey) => {
  const k = keyOf(moduleKey);
  return Object.prototype.hasOwnProperty.call(MODULE_TOKENS, k) && !NOT_CONFIGURABLE.has(k);
};

/**
 * A stored tenant scheme, read the D4 way: the SCHEME_KEYS it carries.
 *
 * Schemes saved before D4 carry a `prefix`. Before D4 it stood where the
 * company's prefix stands now, in FRONT of the code. Folding it into the code
 * kept that shape but printed two prefixes: LIVE costing came out
 * SLAS-COS-CST-0001 (end-to-end test of 17/12/2026, E2E-24; owner: every
 * number is the Document Numbering format, and a prefix is the company's).
 * So the stored prefix is now read only where it WAS the series' code, the
 * 9050 seed's { prefix: "INV", code: "" }; anywhere else the company's
 * prefix replaces it, as it replaced the generic DOC (DN-02):
 *   { prefix: "INV", code: "" }      (the 9050 seed)        -> code "INV"
 *   { prefix: "INV" }                (DN-01, code dropped)  -> code "INV" (the token)
 *   { prefix: "COS" }                (E2E-24)               -> code "CST" (the token)
 *   { prefix: "CLI", code: "DOC" }                          -> code "DOC"
 *   { prefix: "DOC", code: "INV" }   (DN-02, the generic
 *                                     fallback saved back)  -> code "INV"
 * Settings > Document Numbering shows the same reading (numbering_setting),
 * so the screen and the next number always agree. Numbers already issued
 * keep the text they were issued with; the counter carries on.
 */
function foldStored(moduleKey, stored) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const out = {};
  for (const k of SCHEME_KEYS) {
    if (stored[k] !== undefined && stored[k] !== null) out[k] = stored[k];
  }
  if (typeof out.code === "string") out.code = out.code.trim();
  const p = typeof stored.prefix === "string" ? stored.prefix.trim() : "";
  // The one shape where the stored prefix was the code: an empty code beside
  // it. With no code at all the series' own token is written out, so a save
  // from Settings keeps it.
  if (p && out.code === "" && p.toUpperCase() !== DEFAULTS.prefix) out.code = p;
  else if (p && out.code === undefined) out.code = tokenFor(moduleKey);
  // monthly was never honoured (DN-07): the counter restarted yearly.
  if (out.reset !== undefined && !shared.RESETS.includes(out.reset)) out.reset = "yearly";
  return out;
}

/** The tenant's effective scheme for a series, without the prefix. */
function tenantScheme(moduleKey, stored) {
  return {
    code: tokenFor(moduleKey),
    padding: MODULE_DEFAULT_SCHEMES[keyOf(moduleKey)]?.padding || DEFAULTS.padding,
    reset: DEFAULTS.reset,
    separator: DEFAULTS.separator,
    year_digits: DEFAULTS.year_digits,
    year_joined: DEFAULTS.year_joined,
    ...foldStored(moduleKey, stored),
  };
}

/** What leads a number when there is no company (or it has no prefix). */
function fallbackPrefix(moduleKey) {
  const d = MODULE_DEFAULT_SCHEMES[keyOf(moduleKey)];
  return (d && d.prefix) || DEFAULTS.prefix;
}

/** The company's prefix and time zone. Never fails allocation over a lookup. */
async function entityInfo(client, entityId) {
  if (!entityId) return { doc_prefix: null, timezone: null };
  try {
    const { rows } = await client.query(
      "SELECT doc_prefix, timezone FROM corporate_entity WHERE entity_id = $1",
      [entityId],
    );
    const r = rows[0] || {};
    return {
      doc_prefix: r.doc_prefix ? String(r.doc_prefix).trim() || null : null,
      timezone: typeof r.timezone === "string" && isValidTimeZone(r.timezone) ? r.timezone.trim() : null,
    };
  } catch {
    // Cosmetic lookups must not fail the transaction the number belongs to.
    return { doc_prefix: null, timezone: null };
  }
}

async function tenantZone(client) {
  try {
    return await timezoneOf(client);
  } catch {
    return "Africa/Douala";
  }
}

/** YYYY-MM-DD of an instant in a time zone. */
function dayIn(timeZone, at = new Date()) {
  // @date-format:parts builds the ISO day the API stores; renders nothing.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t) => (parts.find((x) => x.type === t) || {}).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Today in the company's time zone, as YYYY-MM-DD. Between 00:00 and 00:59 in
 * Douala on 1 January, UTC is still in the old year (DN-06). A query asks
 * company_today() (migration 16745), never CURRENT_DATE (APP-21).
 */
async function companyToday(client, entityId = null, info = null) {
  const e = info || (await entityInfo(client, entityId));
  return dayIn(e.timezone || (await tenantZone(client)));
}

/** The year a document dated `date` belongs to (company today when absent). */
async function yearFor(client, date, entityId, info) {
  if (date instanceof Date && !Number.isNaN(date.getTime())) {
    const e = info || (await entityInfo(client, entityId));
    return Number(dayIn(e.timezone || (await tenantZone(client)), date).slice(0, 4));
  }
  const iso = date ? String(date).slice(0, 10) : await companyToday(client, entityId, info);
  const y = Number(iso.slice(0, 4));
  if (!Number.isInteger(y) || y < 1000) throw new AppError("BAD_DATE", "The document date is not a date", 422);
  return y;
}

/**
 * The numbering scheme for a series, as a number is printed with it:
 * the prefix and the SCHEME_KEYS. The prefix is the company's
 * Document Prefix; without a company, the family default or "DOC". The
 * tenant setting decides everything else and can no longer replace the
 * prefix (D4).
 */
async function schemeFor(client, moduleKey, entityId = null, info = null) {
  const e = info || (await entityInfo(client, entityId));
  const { rows } = await client.query(
    "SELECT value FROM setting WHERE section = 'numbering' AND key = $1",
    [moduleKey],
  );
  const stored = rows[0] ? rows[0].value : null;
  return { prefix: e.doc_prefix || fallbackPrefix(moduleKey), ...tenantScheme(moduleKey, stored) };
}

/**
 * Allocate the next number for { moduleKey, entityId, date }. Atomic upsert on
 * doc_sequence. Returns { number, seq, year }.
 */
async function allocate(client, { moduleKey, entityId, date }) {
  if (!moduleKey) throw new AppError("NO_MODULE", "moduleKey is required", 422);
  if (!entityId) throw new AppError("NO_ENTITY", "entityId is required for numbering", 422);
  const info = await entityInfo(client, entityId);
  const cfg = await schemeFor(client, moduleKey, entityId, info);
  const y = await yearFor(client, date, entityId, info);
  const year = cfg.reset === "never" ? 0 : y;

  const { rows } = await client.query(
    "INSERT INTO doc_sequence (module_key, year, entity_id, seq) VALUES ($1, $2, $3, 1) " +
      "ON CONFLICT (module_key, year, entity_id) DO UPDATE SET seq = doc_sequence.seq + 1 RETURNING seq",
    [moduleKey, year, entityId],
  );
  const seq = rows[0].seq;
  return { number: formatNumber(cfg, { year, seq }), seq, year };
}

/**
 * Allocate a party-document number when the client/supplier has no
 * `corporate_entity` link yet. Party KYC records are allowed before that link
 * exists, so they cannot use `doc_sequence.entity_id` (which is intentionally
 * scoped to a real corporate entity). This separate tenant-local counter keeps
 * the same configurable formatting while preserving that valid onboarding
 * flow. The caller must already be inside its transaction.
 */
async function allocatePartyDocument(client, { moduleKey, partyKind, date }) {
  if (!moduleKey) throw new AppError("NO_MODULE", "moduleKey is required", 422);
  if (!["client", "supplier"].includes(String(partyKind).toLowerCase())) {
    throw new AppError("BAD_PARTY_KIND", "partyKind must be client or supplier", 422);
  }
  const info = { doc_prefix: null, timezone: null };
  const cfg = await schemeFor(client, moduleKey, null, info);
  const y = await yearFor(client, date, null, info);
  const year = cfg.reset === "never" ? 0 : y;
  const kind = String(partyKind).toLowerCase();
  const { rows } = await client.query(
    "INSERT INTO party_document_sequence (party_kind, year, seq) VALUES ($1, $2, 1) " +
      "ON CONFLICT (party_kind, year) DO UPDATE SET seq = party_document_sequence.seq + 1 RETURNING seq",
    [kind, year],
  );
  const seq = rows[0].seq;
  return { number: formatNumber(cfg, { year, seq }), seq, year };
}

module.exports = {
  formatNumber,
  schemeFor,
  allocate,
  allocatePartyDocument,
  companyToday,
  dayIn,
  entityInfo,
  tenantZone,
  yearFor,
  SCHEME_KEYS,
  foldStored,
  tenantScheme,
  tokenFor,
  isConfigurable,
  fallbackPrefix,
  DEFAULTS,
  MODULE_TOKENS,
  /**
   * The operation file's own allocator — a cryptographically random,
   * non-enumerable reference (`SL7Z3K9QW2M4XBSM`), NOT a `doc_sequence` number.
   * Re-exported here so a caller reaching for "how do I number this" finds both
   * and the difference between them in one place. See operation-reference.js.
   */
  allocateOperationReference: operationReference.allocateOperationReference,
  operationReference,
};
