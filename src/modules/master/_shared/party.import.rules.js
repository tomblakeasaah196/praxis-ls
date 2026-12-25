/**
 * Client and supplier bulk import: the judgement. PURE, no database, no
 * spreadsheet. The commit (party.import.service.js) applies a plan; it decides
 * nothing this file has not already shown in the preview.
 *
 *   normaliseRow   raw cells → typed values, one error per bad cell
 *   buildPlan      rows + the records on file → one decision per row:
 *                  create, fill (the exact empty fields it fills), unchanged,
 *                  review (a likeness a person must settle), skip, or blocked
 *
 * ── WHO IS WHO ─────────────────────────────────────────────────────────────
 *
 * The duplicate check is the forms' own: `dedup.service` scores the row
 * against every record on file with the same points and the same 55 threshold
 * the New Client form's "Possible duplicates" uses. What this file adds is the
 * owner's rule for an import (14/12/2026): a STRONG reason (the same tax or
 * legal ID, or an identical name) matches by itself; anything weaker (a
 * similar name, the same email or phone) is held for a person to pick, and two
 * strong candidates are never guessed between. An identical name carrying a
 * DIFFERENT NIU is not the same company on a name alone, so it is held too.
 *
 * ── WHAT A MATCH TOUCHES ───────────────────────────────────────────────────
 *
 * Only what the record leaves empty ("only if empty"). A recorded value is
 * never overwritten, whatever the file says; the difference is reported as
 * `kept` so the reviewer can correct the record by hand if the file is right.
 * A contact, an address, a bank account or a document of a type is added only
 * when the record has none. That rule is also what makes a second upload of
 * the same file a no-op.
 */
"use strict";

const { clientMaster, supplierMaster, partyConfig } = require("@praxis/shared");
const { expectedRegistrations } = require("@praxis/shared/data/registrations");
const { fold, parseDateCell, parseNumberCell, findByCodeOrName } = require("../employees/employees.import.rules");
const dedup = require("./dedup.service");
const partyWrite = require("./party-write.service");
const { KIND, SYNONYMS, MAX_ROWS, columnsFor } = require("./party.import.columns");

const SCHEMA = { client: clientMaster, supplier: supplierMaster };
const STRONG = new Set(["Same tax / legal ID", "Identical name"]);
/** The New Client form's "Possible duplicates" threshold (dedup.service). */
const WEAK_MIN = 55;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHILD_TARGETS = new Set(["contact", "address", "doc1", "doc2", "bank"]);

/** A reason in the middle of a sentence: "same tax / legal ID", and never "id". */
const inside = (reason) => reason.charAt(0).toLowerCase() + reason.slice(1);
const stripTick = (s) => String(s).replace(/^'/, "");
const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

const columnMaps = new Map();
function columnMap(kind) {
  if (!columnMaps.has(kind)) columnMaps.set(kind, new Map(columnsFor(kind).map((c) => [c.key, c])));
  return columnMaps.get(kind);
}

/* ── Cells ─────────────────────────────────────────────────────────────── */

function pickList(col, text) {
  const f = fold(text);
  const direct = col.list.find((v) => fold(v) === f || fold(v.replace(/_/g, " ")) === f);
  return direct || (SYNONYMS[col.synonyms || col.key] || {})[f] || null;
}

/** One cell → { value } | { error }. `value` is the shape the record stores. */
function normaliseCell(col, raw) {
  if (raw === null || raw === undefined) return { value: undefined };
  const text = typeof raw === "string" ? stripTick(raw).replace(/\s+/g, " ").trim() : raw;
  if (text === "") return { value: undefined };
  if (typeof text === "string" && text.toUpperCase() === "#CLEAR") {
    return { error: `${col.header}: this import never erases a value. Clear it on the record instead` };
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
    case "bool": {
      const v = typeof text === "boolean" ? (text ? "YES" : "NO") : pickList(col, String(text));
      if (!v) return { error: `${col.header} "${text}" is not YES or NO` };
      return { value: v === "YES" };
    }
    case "enum": {
      const v = pickList(col, String(text));
      return v ? { value: v } : { error: `${col.header} "${text}" is not one of ${col.list.join(", ")}` };
    }
    case "methods": {
      const parts = String(text).split(/[,;/]+/).map((s) => s.trim()).filter(Boolean);
      const out = [];
      for (const p of parts) {
        const v = pickList(col, p);
        if (!v) return { error: `${col.header} "${p}" is not one of ${col.list.join(", ")}` };
        if (!out.includes(v)) out.push(v);
      }
      return out.length ? { value: out } : { value: undefined };
    }
    case "email": {
      const s = String(text).toLowerCase();
      return EMAIL.test(s) ? { value: s } : { error: `${col.header} "${text}" is not an email address` };
    }
    case "upper": {
      const s = String(text).toUpperCase();
      if (col.length && s.length !== col.length) return { error: `${col.header} must be ${col.length} letters` };
      return tooLong(s) || { value: s };
    }
    case "text":
    case "ref":
    default: {
      const s = String(text);
      return tooLong(s) || { value: s };
    }
  }
}

function normaliseRow(kind, raw = {}) {
  const values = {};
  const errors = [];
  for (const col of columnsFor(kind)) {
    if (!Object.prototype.hasOwnProperty.call(raw, col.key)) continue;
    const out = normaliseCell(col, raw[col.key]);
    if (out.error) errors.push(out.error);
    else if (out.value !== undefined) values[col.key] = out.value;
  }
  return { values, errors };
}

/* ── Display ──────────────────────────────────────────────────────────── */

function display(col, v) {
  if (v === null || v === undefined || v === "") return null;
  if (col && col.type === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v instanceof Date ? v.toISOString() : String(v));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.join(", ");
  return typeof v === "number" ? v : String(v);
}

/** A recorded value and a file value, compared as a person would. */
function sameValue(col, recorded, value) {
  if (col.type === "date") return display(col, recorded) === display(col, value);
  if (["int", "number", "money"].includes(col.type)) return Number(recorded) === Number(value);
  if (typeof value === "boolean") return Boolean(recorded) === value;
  if (Array.isArray(value)) return Array.isArray(recorded) && recorded.join(",") === value.join(",");
  return fold(recorded) === fold(value);
}

/* ── References ───────────────────────────────────────────────────────── */

/** What a sheet may call a country, a category or a document type: its name as recorded, or its French. */
const NAMES = ["name", "name_fr"];

function resolveCountry(countries, text) {
  const t = String(text).trim();
  if (!countries.length) return /^[A-Za-z]{2}$/.test(t) ? t.toUpperCase() : null;
  const byCode = countries.find((c) => String(c.code).toUpperCase() === t.toUpperCase());
  if (byCode) return byCode.code;
  const byName = countries.filter((c) => NAMES.some((n) => c[n] && fold(c[n]) === fold(t)));
  return byName.length === 1 ? byName[0].code : null;
}

/** Text in the sheet → ids on the record. Errors name the column. */
function resolveRefs(kind, r, L) {
  const v = r.values;
  const k = KIND[kind];
  if (v.entity !== undefined) {
    const e = findByCodeOrName(L.entities, v.entity, { names: ["legal_name", "name"] });
    if (e === "ambiguous") r.errors.push(`Corporate entity "${v.entity}" fits more than one company. Use its code`);
    else if (!e) r.errors.push(`Corporate entity "${v.entity}" is not one of your companies`);
    else r.refs.entity = e;
  }
  if (v.category !== undefined) {
    const t = findByCodeOrName(L.categories, v.category, { names: NAMES });
    if (t === "ambiguous") r.errors.push(`Category "${v.category}" fits more than one category. Use its code`);
    else if (!t) r.errors.push(`Category "${v.category}" is not a ${k.label} category. Add it in Master Data Settings first`);
    else r.refs.category = t;
  }
  if (v.country !== undefined) {
    const code = resolveCountry(L.countries, v.country);
    if (!code) r.errors.push(`Country "${v.country}" is not a country Praxis knows. Use its two-letter code`);
    else r.refs.country = code;
  }
  for (const n of [1, 2]) {
    const t = v[`doc${n}_type`];
    if (t === undefined) continue;
    const d = findByCodeOrName(L.docTypes, t, { names: NAMES });
    if (d === "ambiguous") r.errors.push(`Document ${n} type "${t}" fits more than one type. Use its code`);
    else if (!d) r.errors.push(`Document ${n} type "${t}" is not a ${k.label} document type`);
    else r.refs[`doc${n}`] = d;
  }
}

/* ── Matching ─────────────────────────────────────────────────────────── */

/** The row as the duplicate check reads a form. */
function dedupInput(v) {
  return {
    name: v.trading_name,
    legal_name: v.legal_name,
    email: v.email,
    phone: v.phone,
    registrations: [v.niu, v.rccm].filter(Boolean).map((number) => ({ number })),
  };
}

/** A record on file, in the shape `dedup.scoreCandidate` compares. */
function dedupCandidate(p) {
  const regs = [...(p.registrations || []).map((x) => x.number), p.niu, p.rccm].filter(Boolean).map(dedup.normReg);
  return {
    id: p.id,
    name: p.name,
    ref: p.ref || null,
    status: p.registration_status || null,
    name_norm: p.name_norm || partyWrite.normalizeName(p),
    email_norm: p.email ? String(p.email).trim().toLowerCase() : null,
    phone_digits: dedup.digitsOnly(p.phone) || null,
    regNumbers: [...new Set(regs)],
  };
}

/** The NIU a record holds, from its registrations or its mirrored column. */
function recordedReg(p, regKind) {
  const reg = (p.registrations || []).find((x) => String(x.kind || "").toUpperCase() === regKind && x.number);
  return reg ? reg.number : p[regKind.toLowerCase()] || null;
}

/* ── The plan ─────────────────────────────────────────────────────────── */

function isTemplateExample(kind, v) {
  const C = columnMap(kind);
  return fold(v.legal_name) === fold(C.get("legal_name").example) && String(v.niu || "") === C.get("niu").example;
}

/**
 * Build the preview.
 *
 * @param {string}   kind      "client" | "supplier"
 * @param {object[]} rows      parsed rows ({ __row, ...cells })
 * @param {object[]} existing  records on file: the master row plus `id`,
 *                             `registrations` [{kind, number}], `has_contact`,
 *                             `has_address`, `has_bank`, `doc_type_ids` [],
 *                             `pending` [change types awaiting approval]
 * @param {object}   lookups   { entities, categories, countries, docTypes, config }
 * @param {object}   decisions sheet row → a record id, "new" or "skip"
 */
function buildPlan({ kind, rows = [], existing = [], lookups = {}, decisions = {} } = {}) {
  const k = KIND[kind];
  if (!k) throw new Error(`unknown party kind "${kind}"`);
  const L = {
    entities: lookups.entities || [],
    categories: lookups.categories || [],
    countries: lookups.countries || [],
    docTypes: lookups.docTypes || [],
    config: lookups.config || null,
  };
  const byId = new Map(existing.map((p) => [String(p.id), p]));
  const candidates = existing.map(dedupCandidate);

  const plan = rows.slice(0, MAX_ROWS).map((raw) => {
    const { values, errors } = normaliseRow(kind, raw);
    const r = {
      row: raw.__row,
      action: null,
      party_id: null,
      name: values.legal_name || values.trading_name || null,
      ref: null,
      changes: [],
      kept: [],
      errors: [...errors],
      warnings: [],
      candidates: [],
      values,
      refs: {},
    };
    if (values.legal_name && isTemplateExample(kind, values)) {
      r.action = "skip";
      r.warnings.push("This is the template's example row, so it is not loaded");
      return r;
    }
    if (!values.legal_name && !values.trading_name && !values.niu && !values.rccm) {
      r.action = "blocked";
      r.errors.unshift(`Needs a Legal name, a Trading name or a tax number to know which ${k.label} this is`);
      return r;
    }
    resolveRefs(kind, r, L);

    // ── Who is it ────────────────────────────────────────────────────────
    const decision = decisions[raw.__row];
    if (decision === "skip") { r.action = "skip"; return r; }
    let match = null;
    if (decision && decision !== "new") {
      match = byId.get(String(decision)) || null;
      if (!match) r.errors.push(`The ${k.label} picked for this row no longer exists`);
    } else if (decision !== "new") {
      // Ranked at any score, then judged: a STRONG reason stands on its own
      // (an identical name scores 40, under the form's 55, and the owner's
      // rule still calls it the same company), a weaker one only past the
      // form's own threshold, so what the preview holds back is what the
      // New Client form would have flagged as a possible duplicate.
      const all = dedup.rankCandidates(dedup.normalizeInput(dedupInput(values)), candidates, { min: 1, cap: 50 });
      const isStrong = (c) => c.reasons.some((x) => STRONG.has(x));
      const strong = all.filter(isStrong);
      const ranked = all.filter((c) => isStrong(c) || c.score >= WEAK_MIN).slice(0, 5);
      if (strong.length === 1) {
        const p = byId.get(String(strong[0].id));
        const onlyName = !strong[0].reasons.includes("Same tax / legal ID");
        const theirs = recordedReg(p, "NIU");
        if (onlyName && values.niu && theirs && dedup.normReg(theirs) !== dedup.normReg(values.niu)) {
          r.action = "review";
          r.candidates = ranked;
          r.warnings.push(`${p.name} has the same name but a different NIU. Pick it, or create a new ${k.label}`);
        } else {
          match = p;
        }
      } else if (ranked.length) {
        r.action = "review";
        r.candidates = ranked;
        r.warnings.push(strong.length > 1
          ? `${strong.length} ${k.plural} on file could be this one. Pick one, or create a new ${k.label}`
          : `This looks like ${ranked.length === 1 ? ranked[0].name : ranked.length + " " + k.plural + " on file"} (${ranked[0].reasons.map(inside).join(", ")}). Pick one, or create a new ${k.label}`);
      }
    }
    if (match) {
      r.party_id = String(match.id);
      r.ref = match.ref || null;
      r.name = r.name || match.name;
    }
    r._match = match;
    return r;
  });

  // ── The same company twice in one file ───────────────────────────────────
  const groups = new Map();
  const live = plan.filter((r) => r.action !== "skip" && r.action !== "blocked");
  for (const r of live) {
    const keys = new Set();
    if (r.party_id) keys.add(`id:${r.party_id}`);
    const nn = partyWrite.normalizeName({ legal_name: r.values.legal_name, name: r.values.trading_name });
    if (nn) keys.add(`name:${nn}`);
    for (const n of [r.values.niu, r.values.rccm]) if (n) keys.add(`reg:${dedup.normReg(n)}`);
    for (const key of keys) {
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key).add(r);
    }
  }
  const flagged = new Set();
  for (const set of groups.values()) {
    if (set.size < 2) continue;
    const list = [...set].map((g) => g.row).sort((a, b) => a - b).join(", ");
    for (const g of set) {
      if (flagged.has(g)) continue;
      flagged.add(g);
      g.errors.push(`The same ${k.label} appears more than once in this file (rows ${list}). Keep one row`);
    }
  }

  for (const r of live) {
    if (r.action === "review") { previewValues(kind, r); continue; }
    groupChecks(kind, r, L);
    if (r._match) planFill(kind, r, r._match, L);
    else planCreate(kind, r, L);
    if (r.errors.length) r.action = "blocked";
  }
  for (const r of plan) {
    if (r.errors.length && r.action !== "skip") r.action = "blocked";
    delete r._match;
  }
  return { rows: plan, summary: summarise(plan) };
}

/** A held row: show what it carries, so whoever picks can compare. */
function previewValues(kind, r) {
  const C = columnMap(kind);
  for (const [key, value] of Object.entries(r.values)) {
    const col = C.get(key);
    r.changes.push({ key, column: col.header, before: null, after: display(col, value) });
  }
}

/** Rules that span several cells of one group. */
function groupChecks(kind, r, L) {
  const v = r.values;
  const has = (target) => columnsFor(kind).some((c) => c.target === target && v[c.key] !== undefined);
  if (has("contact") && !v.contact_name) r.errors.push("Contact name is needed for the other contact cells");
  for (const n of [1, 2]) {
    if (has(`doc${n}`) && !v[`doc${n}_type`]) r.errors.push(`Document ${n} needs a type`);
    const d = r.refs[`doc${n}`];
    if (d && d.requires_expiry && !v[`doc${n}_expires_on`]) r.warnings.push(`${d.name} usually has an expiry date, and Document ${n} expires on is empty`);
    const iss = v[`doc${n}_issued_on`];
    const exp = v[`doc${n}_expires_on`];
    if (iss && exp && exp < iss) r.errors.push(`Document ${n} expires before it was issued`);
  }
  if (r.refs.doc1 && r.refs.doc2 && r.refs.doc1.document_type_id === r.refs.doc2.document_type_id) {
    r.errors.push("Document 1 and Document 2 are the same type. Keep one");
  }
  if (kind === "supplier") {
    if (has("bank") && !v.bank_account && !v.bank_iban) r.errors.push("The bank account needs an Account number (RIB) or an IBAN");
    if ((v.payment_methods || []).includes("MOBILE_MONEY") && !v.momo_number) r.warnings.push("Paid by mobile money, but no Mobile money number");
  }
  if (kind === "client" && v.no_niu === true && v.niu) r.errors.push("No NIU is YES, but an NIU is filled. Keep one");
  void L;
}

/** The country a row's registrations are judged against. */
function rowCountry(r, L, match) {
  if (r.refs.country) return r.refs.country;
  if (match && match.country_code) return match.country_code;
  const ent = r.refs.entity || (L.entities.length === 1 ? L.entities[0] : null);
  return ent && ent.country_code ? ent.country_code : null;
}

/** Format of an NIU or RCCM, by the same rule the services apply. */
function checkRegistrations(kind, r, country, regs) {
  try {
    partyWrite.validateRegistrations({ registrations: regs, country, kind, category: null });
  } catch (e) {
    for (const key of Object.keys(e.details || {})) {
      const regKind = key.replace("registrations.", "");
      r.errors.push(`${regKind} "${(regs.find((x) => x.kind === regKind) || {}).number}" is not in the format ${country} uses`);
    }
    if (!e.details) r.errors.push(e.message);
  }
}

/** The master fields, registrations and child rows a row writes. Pure. */
function rowWrites(kind, r, country) {
  const k = KIND[kind];
  const v = r.values;
  const master = {};
  const contact = {};
  const address = {};
  const docs = { doc1: {}, doc2: {} };
  const bank = {};
  const registrations = [];
  for (const col of columnsFor(kind)) {
    if (v[col.key] === undefined) continue;
    const value = v[col.key];
    switch (col.target) {
      case "master":
        if (col.key === "entity") { if (r.refs.entity) master.entity_id = r.refs.entity.entity_id; }
        else if (col.key === "category") { if (r.refs.category) master[k.typePk] = r.refs.category[k.typePk]; }
        else if (col.key === "country") { if (r.refs.country) master.country_code = r.refs.country; }
        else master[col.field] = value;
        break;
      case "registration": registrations.push({ country_code: country || undefined, kind: col.field, number: value }); break;
      case "contact": contact[col.field] = value; break;
      case "address": address[col.field] = value; break;
      case "bank": bank[col.field] = value; break;
      case "doc1": case "doc2":
        if (col.ref === "doctype") { if (r.refs[col.target]) docs[col.target].document_type_id = r.refs[col.target].document_type_id; }
        else docs[col.target][col.field] = value;
        break;
      default: break;
    }
  }
  // What the plan settled on the row's behalf: the only corporate entity, and
  // the country taken from it. Without these a defaulted row would be created
  // with neither, and so with no reference number.
  if (r.refs.entity && !master.entity_id) master.entity_id = r.refs.entity.entity_id;
  if (country && !master.country_code) master.country_code = country;
  const documents = ["doc1", "doc2"].filter((d) => docs[d].document_type_id).map((d) => ({ slot: d, ...docs[d] }));
  return {
    master,
    registrations,
    contact: contact.name ? contact : null,
    address: Object.keys(address).length ? { ...address, country_code: country || undefined } : null,
    documents,
    bank: bank.account_number || bank.iban ? { ...bank, is_primary: true } : null,
  };
}

const FIELD_LABELS = {
  name: "a name", legal_name: "Legal name", trading_name: "Trading name", client_type_id: "Category", supplier_type_id: "Category",
  industry: "Industry", website: "Website", niu: "NIU", rccm: "RCCM", phone: "Phone", email: "Email",
  tax_residency_country: "Tax residency", risk_tier: "Risk tier", registrations: "Tax registrations",
  beneficial_owners: "Beneficial owners", documents: "Documents", "contacts.billing": "a billing contact",
  "contacts.operations": "an operations contact", "addresses.registered": "a registered address", bank_accounts: "a bank account",
  credit_limit: "Credit limit", payment_terms_days: "Payment terms", is_withholding_agent: "Withholding agent",
  default_currency: "Currency", relationship_manager_user_id: "an account manager", payment_method: "Payment methods",
  withholding_rate: "Withholding rate", is_non_resident: "Non-resident", avl_status: "AVL status",
};

/**
 * The create payload, in the shape POST /clients or /suppliers takes from the
 * form: the flat master fields, `name` derived from the legal or trading name
 * exactly as the form derives it, and the country-first blocks the service
 * writes as their own rows in the same transaction.
 */
function createPayload(kind, w) {
  const name = (w.master.legal_name || "").trim() || (w.master.trading_name || "").trim();
  const masterAddress = w.address ? { address: w.address.line1, city: w.address.city } : {};
  return {
    ...w.master,
    ...Object.fromEntries(Object.entries(masterAddress).filter(([, x]) => x !== undefined)),
    name,
    ...(w.registrations.length ? { registrations: w.registrations } : {}),
    ...(w.contact ? { primary_contact: { ...w.contact, role_tags: [kind === "client" ? "BILLING" : "OPERATIONS"] } } : {}),
    ...(w.address ? { primary_address: { ...w.address, type: "REGISTERED" } } : {}),
  };
}

/**
 * Which of the tenant's "required to create" fields this payload leaves
 * empty, read EXACTLY as the service will read it (registrations, contact and
 * address taken out first, NIU and RCCM mirrored back). The preview must not
 * promise a row the commit then refuses; when the service changes how it
 * reads the payload (audit F-05), this changes with it.
 */
function missingRequired(kind, payload, config) {
  const prepared = kind === "client" ? partyWrite.applyNoNiu(payload) : { ...payload };
  const { registrations, primary_contact, primary_address, ...masterData } = prepared;
  void primary_contact; void primary_address;
  Object.assign(masterData, partyWrite.niuRccmMirror(registrations), { name_norm: partyWrite.normalizeName(masterData) });
  const rows = partyConfig.effectiveConfig(KIND[kind].appliesTo, config || []);
  return partyConfig.checkRequired(masterData, rows).missing;
}

/** Where the schema keeps what the file writes beside the record: `primary_contact.email` is its "Contact email" column. */
const NESTED = { primary_contact: "contact", primary_address: "address" };

function zodErrors(kind, schema, payload) {
  const res = schema.safeParse(payload);
  if (res.success) return [];
  const C = columnsFor(kind);
  return res.error.issues.map((i) => {
    const beside = NESTED[i.path[0]];
    const field = String((beside ? i.path[1] : i.path[0]) || "");
    const col = C.find((c) => c.field === field && (beside ? c.target === beside : c.target === "master" || field === "name"));
    return `${col ? col.header : FIELD_LABELS[field] || field}: ${i.message}`;
  });
}

function planCreate(kind, r, L) {
  const k = KIND[kind];
  r.action = "create";
  const v = r.values;
  if (!v.legal_name && !v.trading_name) {
    r.errors.push(`No ${k.label} on file matches this row. To create one, it needs a Legal name or a Trading name`);
    return;
  }
  if (!r.refs.entity && v.entity === undefined && L.entities.length === 1) r.refs.entity = L.entities[0];
  const country = rowCountry(r, L, null);
  if (!country) r.errors.push("Country is needed: fill it, or the Corporate entity whose country it is");
  else if (!r.refs.country) r.refs.country = country;
  if (country) {
    const w0 = rowWrites(kind, r, country);
    checkRegistrations(kind, r, country, w0.registrations);
    const expected = expectedRegistrations({ country, kind, category: r.refs.category ? r.refs.category.code : null });
    const lacking = expected.filter((e) => e.required && !w0.registrations.some((x) => x.kind === e.kind))
      .filter((e) => !(e.kind === "NIU" && v.no_niu === true));
    if (lacking.length) r.warnings.push(`No ${lacking.map((e) => e.kind).join(" or ")}: the record will list ${lacking.length === 1 ? "it" : "them"} as missing`);
  }
  if (!r.refs.entity && L.entities.length > 1) r.warnings.push("No Corporate entity, so the record gets no reference number until one is set");

  const w = rowWrites(kind, r, country);
  const payload = createPayload(kind, w);
  r.errors.push(...zodErrors(kind, SCHEMA[kind].create, payload));
  const missing = missingRequired(kind, payload, L.config);
  if (missing.length) {
    r.errors.push(`Your Master Data settings require ${missing.map((m) => FIELD_LABELS[m] || m).join(", ")} to create a ${k.label}`);
  }
  const C = columnMap(kind);
  for (const [key, value] of Object.entries(v)) {
    const col = C.get(key);
    let after = value;
    if (col.type === "ref" && col.ref === "country") after = r.refs.country || value;
    r.changes.push({ key, column: col.header, before: null, after: display(col, after) });
  }
  if (v.country === undefined && r.refs.country) {
    r.changes.push({ key: "country", column: C.get("country").header, before: null, after: r.refs.country });
  }
  if (v.entity === undefined && r.refs.entity) {
    r.changes.push({ key: "entity", column: C.get("entity").header, before: null, after: r.refs.entity.code || r.refs.entity.legal_name });
  }
}

/** The recorded value behind a column, read from wherever the column lives. */
function recordedValue(kind, col, p) {
  const k = KIND[kind];
  if (col.target === "registration") return recordedReg(p, col.field);
  if (col.key === "entity") return p.entity_id || null;
  if (col.key === "category") return p[k.typePk] || null;
  if (col.key === "country") return p.country_code || null;
  return p[col.field] ?? null;
}

/** What a recorded reference reads as in the preview. */
function recordedLabel(kind, col, p, L) {
  const v = recordedValue(kind, col, p);
  if (v === null) return null;
  if (col.key === "entity") { const e = L.entities.find((x) => x.entity_id === v); return e ? e.code || e.legal_name : v; }
  if (col.key === "category") { const t = L.categories.find((x) => x[KIND[kind].typePk] === v); return t ? t.name : v; }
  return display(col, v);
}

/** Has this record a change of that type waiting for approval? */
const pendingOf = (p, type) => (p.pending || []).includes(type);

function planFill(kind, r, p, L) {
  const k = KIND[kind];
  r.action = "fill";
  const v = r.values;
  const country = rowCountry(r, L, p);
  const fill = { master: {}, registrations: [], contact: null, address: null, documents: [], bank: null, masterAddress: {} };
  const w = rowWrites(kind, r, country);

  for (const col of columnsFor(kind)) {
    if (v[col.key] === undefined || CHILD_TARGETS.has(col.target)) continue;
    if (col.key === "no_niu" && recordedReg(p, "NIU")) {
      if (v.no_niu === true) r.kept.push({ key: col.key, column: col.header, recorded: `NIU ${recordedReg(p, "NIU")}`, file: "Yes" });
      continue;
    }
    const recorded = recordedValue(kind, col, p);
    // A boolean flag that defaults to false is still a recorded answer: only
    // a NULL is "empty". A false the file turns to YES is reported, not written.
    if (!blank(recorded)) {
      const file = col.type === "ref" ? v[col.key] : v[col.key];
      const comparable = col.key === "entity" ? (r.refs.entity && r.refs.entity.entity_id)
        : col.key === "category" ? (r.refs.category && r.refs.category[k.typePk])
          : col.key === "country" ? r.refs.country : file;
      if (comparable === undefined || comparable === null || !sameValue(col, recorded, comparable)) {
        r.kept.push({ key: col.key, column: col.header, recorded: recordedLabel(kind, col, p, L), file: display(col, file) });
      }
      continue;
    }
    if (col.type === "ref" && !r.refs[col.key]) continue;
    if (col.field === "legal_name" && pendingOf(p, "LEGAL_NAME")) { r.warnings.push("A legal name change is already waiting for approval, so Legal name is left to it"); continue; }
    if (col.field === "credit_limit" && pendingOf(p, "CREDIT_LIMIT")) { r.warnings.push("A credit limit change is already waiting for approval, so Credit limit is left to it"); continue; }
    if (col.target === "registration") {
      if (pendingOf(p, `TAX_REGISTRATION:${col.field}`)) { r.warnings.push(`An ${col.field} is already waiting for approval`); continue; }
      fill.registrations.push(w.registrations.find((x) => x.kind === col.field));
    } else {
      const key = col.key === "entity" ? "entity_id" : col.key === "category" ? k.typePk : col.field;
      fill.master[key] = w.master[key];
    }
    r.changes.push({ key: col.key, column: col.header, before: null, after: display(col, col.key === "country" ? r.refs.country : v[col.key]) });
  }
  if (fill.registrations.length) checkRegistrations(kind, r, country, fill.registrations);

  const childChange = (target) => {
    for (const col of columnsFor(kind)) {
      if (col.target !== target || v[col.key] === undefined) continue;
      r.changes.push({ key: col.key, column: col.header, before: null, after: display(col, col.ref === "doctype" ? (r.refs[target] || {}).name : v[col.key]) });
    }
  };
  if (w.contact) {
    if (!p.has_contact) { fill.contact = { ...w.contact, role_tags: [kind === "client" ? "BILLING" : "OPERATIONS"] }; childChange("contact"); }
  }
  if (w.address) {
    if (!p.has_address) {
      fill.address = { ...w.address, type: "REGISTERED" };
      if (blank(p.address) && w.address.line1) fill.masterAddress.address = w.address.line1;
      if (blank(p.city) && w.address.city) fill.masterAddress.city = w.address.city;
      childChange("address");
    }
  }
  for (const d of w.documents) {
    if (!(p.doc_type_ids || []).map(String).includes(String(d.document_type_id))) {
      const { slot, ...doc } = d;
      fill.documents.push({ slot, ...doc });
      childChange(slot);
    }
  }
  if (w.bank) {
    if (!p.has_bank && pendingOf(p, "BANK_CREATE")) r.warnings.push("A bank account is already waiting for approval, so the bank cells are left to it");
    else if (!p.has_bank) { fill.bank = w.bank; childChange("bank"); }
  }

  const patch = { ...fill.master, ...fill.masterAddress };
  if (Object.keys(patch).length) r.errors.push(...zodErrors(kind, SCHEMA[kind].update, patch));
  r.fill = fill;
  if (!r.changes.length) r.action = "unchanged";
}

function summarise(plan) {
  const s = { total: plan.length, create: 0, fill: 0, unchanged: 0, review: 0, skip: 0, blocked: 0, fields_filled: 0 };
  for (const r of plan) {
    s[r.action] = (s[r.action] || 0) + 1;
    if (r.action === "fill") s.fields_filled += r.changes.length;
  }
  return s;
}

module.exports = {
  normaliseCell, normaliseRow, buildPlan, rowWrites, createPayload, missingRequired,
  display, dedupCandidate, dedupInput, columnMap, STRONG,
};
