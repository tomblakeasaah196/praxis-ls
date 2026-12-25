/**
 * Client and supplier bulk import: the three steps the screen walks through.
 *
 *   template  the .xlsx a company fills, with its own corporate entities,
 *             categories, countries and document types in the pick lists
 *   preview   read a filled file, decide every row, write NOTHING
 *   commit    the same file again, plus the reviewer's choices, and write
 *
 * ── WHY COMMIT TAKES THE FILE AGAIN ────────────────────────────────────────
 *
 * As in the employees' import: the preview's rows went to a browser and back,
 * and trusting them would let an edited request write fields the preview never
 * showed onto a record it never matched. The commit re-plans from the file, so
 * it can only ever do what `buildPlan` decides. The reviewer contributes
 * choices (which record, "new" or "skip"), never values.
 *
 * ── THE SAME SERVICES AS THE FORM ──────────────────────────────────────────
 *
 * A new record goes through `client_master.service.create` /
 * `supplier_master.service.create` with the payload the New Client form posts:
 * so it starts as a Draft, its registrations, primary contact and primary
 * address are written in the same transaction, NIU and RCCM are mirrored and
 * checked against the country's format, "No NIU" is honoured and the tenant's
 * required fields apply. A filled field goes through the same `update`, so in
 * LIVE a legal name or a credit limit opens a change request. A document, a
 * bank account, a contact, an address or a registration added to a record on
 * file goes through the 360's own collection services (`partyResource`), so a
 * bank account or a registration waits for approval in LIVE exactly as one
 * typed on the 360 does.
 *
 * ── ONE ROW AT A TIME ──────────────────────────────────────────────────────
 *
 * The master services own their transactions, so rows cannot share one. A row
 * that fails is reported and the rest still land, which is safe to retry: a
 * second upload matches every record the first one created, finds nothing
 * empty to fill and does nothing to them. A document or bank account that
 * failed after its record was created is added by that second upload.
 */
"use strict";

const { partyCommon, countries: world, shippedNames } = require("@praxis/shared");
const { buildTemplate, parseUploaded } = require("./party.import");
const { buildPlan, rowWrites, createPayload } = require("./party.import.rules");
const { KIND, MAX_ROWS } = require("./party.import.columns");
const { partyResource } = require("./nested");
const masterConfigRepo = require("../master_config/master_config.repo");
const { resolveContext } = require("../../../services/spreadsheet");
const { AppError } = require("../../../utils/errors");

/** The register's own service, required lazily so neither module loads the other at boot. */
function masterService(kind) {
  return kind === "client"
    ? require("../client_master/client_master.service")
    : require("../supplier_master/supplier_master.service");
}

/* ── Reading what is on file ───────────────────────────────────────────── */

async function loadLookups(client, kind) {
  const k = KIND[kind];
  const [entities, categories, countries, docTypes, config] = await Promise.all([
    client.query("SELECT entity_id, code, legal_name, country_code FROM corporate_entity WHERE is_active ORDER BY legal_name"),
    client.query(`SELECT ${k.typePk}, code, name FROM ${k.typeTable}${kind === "supplier" ? " WHERE is_active" : ""} ORDER BY name`),
    client.query("SELECT code, name FROM country_profile ORDER BY sort_order, name"),
    client.query(
      `SELECT document_type_id, code, name, requires_expiry FROM party_document_type
        WHERE is_active AND applies_to IN ($1, 'BOTH') ORDER BY name`,
      [k.appliesTo],
    ),
    masterConfigRepo.loadConfig(client, k.appliesTo),
  ]);
  // The French beside each name Praxis ships: the French template lists it, and
  // a sheet that says « Chargeur » or « Cameroun » finds its record by it.
  const shipped = kind === "client" ? shippedNames.CLIENT_CATEGORIES : shippedNames.SUPPLIER_CATEGORIES;
  const inFrench = (list) => (t) => ({ ...t, name_fr: shippedNames.sayName(list, t.name, "fr") });
  return {
    entities: entities.rows,
    categories: categories.rows.map(inFrench(shipped)),
    countries: countries.rows.map((x) => ({ ...x, name_fr: world.nameIn(x.code, "fr") })),
    docTypes: docTypes.rows.map(inFrench(shippedNames.DOCUMENT_TYPES)),
    config,
  };
}

/**
 * Every live record of the register, in the shape `buildPlan` compares: the
 * master row, its registrations, whether it has a contact, an address and a
 * bank account, the document types it holds, and what is waiting for approval.
 * Six queries for the whole register, not six per row. Deactivated records are
 * left out, as the forms' duplicate check leaves them out.
 */
async function loadExisting(client, kind) {
  const k = KIND[kind];
  const { rows: parties } = await client.query(
    `SELECT m.*, m.${k.pk} AS id FROM ${k.table} m WHERE m.is_active IS NOT false ORDER BY m.created_at`,
  );
  if (!parties.length) return [];
  const ids = parties.map((p) => p.id);
  const q = (sql) => client.query(sql, [ids]).then((r) => r.rows);
  const [regs, contacts, addresses, docs, banks, pending] = await Promise.all([
    q(`SELECT ${k.pk} AS id, kind, number FROM party_registration WHERE ${k.pk} = ANY($1)`),
    q(`SELECT DISTINCT ${k.pk} AS id FROM ${kind}_contact WHERE ${k.pk} = ANY($1)`),
    q(`SELECT DISTINCT ${k.pk} AS id FROM ${kind}_address WHERE ${k.pk} = ANY($1)`),
    q(`SELECT DISTINCT ${k.pk} AS id, document_type_id FROM ${kind}_document WHERE ${k.pk} = ANY($1) AND document_type_id IS NOT NULL`),
    q(`SELECT DISTINCT ${k.pk} AS id FROM ${kind}_bank_account WHERE ${k.pk} = ANY($1)`),
    client.query(
      `SELECT party_id AS id, change_type, payload FROM party_change_request
        WHERE party_kind = $1 AND status = 'PENDING' AND party_id = ANY($2)`,
      [kind, ids],
    ).then((r) => r.rows),
  ]);
  const group = (list) => {
    const m = new Map();
    for (const x of list) {
      const key = String(x.id);
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(x);
    }
    return m;
  };
  const regsBy = group(regs);
  const docsBy = group(docs);
  const pendingBy = group(pending);
  const setOf = (list) => new Set(list.map((x) => String(x.id)));
  const hasContact = setOf(contacts);
  const hasAddress = setOf(addresses);
  const hasBank = setOf(banks);
  return parties.map((p) => {
    const id = String(p.id);
    const waiting = [];
    for (const cr of pendingBy.get(id) || []) {
      const payload = cr.payload || {};
      if (cr.change_type === "TAX_REGISTRATION") waiting.push(`TAX_REGISTRATION:${String(payload.kind || "").toUpperCase()}`);
      else if (cr.change_type === "LEGAL_NAME" || cr.change_type === "CREDIT_LIMIT") {
        if (payload.legal_name !== undefined) waiting.push("LEGAL_NAME");
        if (payload.credit_limit !== undefined) waiting.push("CREDIT_LIMIT");
      } else waiting.push(cr.change_type);
    }
    return {
      ...p,
      registrations: (regsBy.get(id) || []).map((r) => ({ kind: r.kind, number: r.number })),
      has_contact: hasContact.has(id),
      has_address: hasAddress.has(id),
      has_bank: hasBank.has(id),
      doc_type_ids: (docsBy.get(id) || []).map((d) => String(d.document_type_id)),
      pending: waiting,
    };
  });
}

/* ── Template ──────────────────────────────────────────────────────────── */

async function template(client, kind, { lang = "en" } = {}) {
  const context = await resolveContext(client);
  const { entities, categories, countries, docTypes } = await loadLookups(client, kind);
  return buildTemplate(kind, { context, entities, categories, countries, docTypes, lang });
}

/* ── Preview ───────────────────────────────────────────────────────────── */

async function plan(client, kind, { buffer, decisions = {} }) {
  const k = KIND[kind];
  if (!k) throw new AppError("BAD_PARTY_KIND", `unknown party kind "${kind}"`, 422);
  const { rows, unknownHeaders } = await parseUploaded(kind, buffer);
  if (!rows.length) {
    throw new AppError("IMPORT_EMPTY", `No ${k.plural} found. Fill the ${k.sheet} sheet from row 2 and upload it again`, 422);
  }
  if (rows.length > MAX_ROWS) {
    throw new AppError("IMPORT_TOO_LARGE", `This file has ${rows.length} rows. Split it into files of ${MAX_ROWS} or fewer`, 422);
  }
  const [existing, lookups] = await Promise.all([loadExisting(client, kind), loadLookups(client, kind)]);
  const out = buildPlan({ kind, rows, existing, lookups, decisions });
  return { ...out, unknownHeaders, lookups };
}

/** What the browser gets: no internal fields, no copy of the register. */
function publicRow(r) {
  return {
    row: r.row,
    action: r.action,
    party_id: r.party_id,
    name: r.name,
    ref: r.ref,
    changes: r.changes,
    kept: r.kept,
    errors: r.errors,
    warnings: r.warnings,
    candidates: r.candidates,
  };
}

async function preview(client, kind, { buffer }) {
  const p = await plan(client, kind, { buffer });
  return { summary: p.summary, rows: p.rows.map(publicRow), unknown_headers: p.unknownHeaders };
}

/* ── Commit ────────────────────────────────────────────────────────────── */

/** Parse with the collection's own schema, so a bad value fails here with its name. */
function shaped(schema, data, label) {
  const res = schema.safeParse(data);
  if (res.success) return res.data;
  const i = res.error.issues[0];
  throw new AppError("IMPORT_ROW_INVALID", `${label}: ${i.message}`, 422);
}

/** A collection write that may come back as a change request (LIVE). */
const isPending = (out) => Boolean(out && (out.pending === true || (out.change_request_id && !out.document_id && !out.bank_account_id && !out.registration_id)));

/**
 * Documents and the bank account of one row, onto a record that exists. Each
 * is its own write, so one that fails leaves the rest and is named in `notes`.
 */
async function addChildren(client, kind, partyId, { documents = [], bank = null, contact = null, address = null, registrations = [] }, { actor, env }) {
  const notes = [];
  let pending = 0;
  const regsWritten = [];
  const attempt = async (label, fn) => {
    try {
      const out = await fn();
      if (isPending(out)) pending += 1;
      return out;
    } catch (err) {
      notes.push(`${label} could not be added: ${err.message || "error"}`);
      return null;
    }
  };
  for (const reg of registrations) {
    const out = await attempt(reg.kind, () => partyResource(kind, "registrations").create(client, {
      parentId: partyId, data: shaped(partyCommon.registrationCreate, reg, reg.kind), actor, env,
    }));
    if (out && !isPending(out)) regsWritten.push(reg);
  }
  // @french:keep each is said whole, with its fault: "The contact could not be added: …"
  if (contact) {
    await attempt("The contact", () => partyResource(kind, "contacts").create(client, {
      parentId: partyId, data: shaped(partyCommon.contactCreate, { ...contact, is_primary: true }, "Contact"), actor, env,
    }));
  }
  // @french:keep the same
  if (address) {
    await attempt("The address", () => partyResource(kind, "addresses").create(client, {
      parentId: partyId, data: shaped(partyCommon.addressCreate, { ...address, is_primary: true }, "Address"), actor, env,
    }));
  }
  for (const { slot, ...doc } of documents) {
    const label = slot === "doc1" ? "Document 1" : "Document 2";
    await attempt(label, () => partyResource(kind, "documents").create(client, {
      parentId: partyId, data: shaped(partyCommon.documentCreate, doc, label), actor, env,
    }));
  }
  // @french:keep the same
  if (bank) {
    await attempt("The bank account", () => partyResource(kind, "banks").create(client, {
      parentId: partyId, data: shaped(partyCommon.bankCreate, bank, "Bank account"), actor, env,
    }));
  }
  return { notes, pending, regsWritten };
}

/**
 * Load the file. Re-plans with the reviewer's `decisions`, then writes every
 * `create` and `fill` row. One result per row, so the screen shows exactly
 * what landed, what waits for approval and what did not.
 */
async function commit(client, kind, { buffer, decisions = {}, actor = {}, env }) {
  const service = masterService(kind);
  const k = KIND[kind];
  const p = await plan(client, kind, { buffer, decisions });
  const results = [];

  for (const r of p.rows) {
    if (r.action !== "create" && r.action !== "fill") {
      results.push({
        row: r.row,
        status: r.action === "blocked" || r.action === "review" ? "not_loaded" : r.action,
        party_id: r.party_id,
        name: r.name,
        message: r.errors[0] || r.warnings[0] || null,
      });
      continue;
    }
    try {
      if (r.action === "create") {
        const w = rowWrites(kind, r, r.refs.country);
        const saved = await service.create(client, { data: createPayload(kind, w), actor });
        const id = saved[k.pk];
        const extra = await addChildren(client, kind, id, { documents: w.documents, bank: w.bank }, { actor, env });
        results.push({
          row: r.row, status: "created", party_id: id, name: saved.name, ref: saved.ref || null,
          pending: extra.pending, message: extra.notes.join(". ") || null,
        });
      } else {
        const f = r.fill;
        // Registrations first: in TEST the row lands and is then mirrored onto
        // the NIU / RCCM column by the same `update` that fills the rest; in
        // LIVE it opens a change request and the column waits for its approval.
        const extra = await addChildren(client, kind, r.party_id, f, { actor, env });
        const patch = { ...f.master, ...f.masterAddress };
        if (extra.regsWritten.length) patch.registrations = extra.regsWritten;
        let pending = extra.pending;
        if (Object.keys(patch).length) {
          const out = await service.update(client, { id: r.party_id, patch, actor, env });
          if (out && out.pending_change) pending += 1;
        }
        results.push({
          row: r.row, status: "filled", party_id: r.party_id, name: r.name, ref: r.ref,
          fields: r.changes.length, pending, message: extra.notes.join(". ") || null,
        });
      }
    } catch (err) {
      results.push({ row: r.row, status: "failed", party_id: r.party_id, name: r.name, message: err.message || "Could not be saved" });
    }
  }

  const summary = { created: 0, filled: 0, unchanged: 0, skipped: 0, not_loaded: 0, failed: 0, pending: 0 };
  for (const x of results) {
    if (x.status === "created") summary.created += 1;
    else if (x.status === "filled") summary.filled += 1;
    else if (x.status === "unchanged") summary.unchanged += 1;
    else if (x.status === "skip") summary.skipped += 1;
    else if (x.status === "failed") summary.failed += 1;
    else summary.not_loaded += 1;
    summary.pending += x.pending || 0;
  }
  return { summary, results };
}

module.exports = { template, preview, commit, loadExisting, loadLookups };
