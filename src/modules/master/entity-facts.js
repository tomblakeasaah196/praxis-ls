/**
 * A company's numbers and registered office, from their one home (EMP-08).
 *
 * Owner decision, 16/12/2026: company facts live in Corporate Entities,
 * Registrations and Addresses. The three columns that predate those tabs
 * (`corporate_entity.rccm`, `.niu`, `.address`) are retired by migration
 * 15440, so every document, export, certificate and signature reads here.
 *
 * `withFacts` returns the entity row with `niu`, `rccm` and `address` FILLED
 * from the registrations and the registered address, so the readers that
 * print `entity.niu` keep printing it, now from the right place. It also adds:
 *
 *   registrations     the rows with a number, primary and newest first
 *   identifiers       [{ kind, number }] for a printed trade-register line
 *   cnps              the employer's social-security number (kind CNPS, EMP-03)
 *   registered_city   the registered office's town: a contract's place of
 *                     signature (EMP-03)
 *
 * One query per table for any number of entities: an export of two hundred
 * invoices asks twice, not four hundred times.
 */
"use strict";

const letterhead = require("./entity-letterhead.service");

/** "N° CNPS", "cnps" and "CNPS" are the same kind of number. */
const kindKey = (k) => String(k || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^N(?=CNPS$)/, "");

/** Registration rows with a number, for these entities, primary and newest first. */
async function registrationsFor(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    `SELECT registration_id, entity_id, country_code, kind, number, issuing_authority,
            issued_on, expires_on, is_primary, updated_at, created_at
       FROM entity_registration
      WHERE entity_id = ANY($1::uuid[]) AND number IS NOT NULL AND btrim(number) <> ''
      ORDER BY is_primary DESC, updated_at DESC NULLS LAST, created_at DESC`,
    [ids],
  );
  return rows;
}

/** Address rows for these entities. The picker skips inactive ones. */
async function addressesFor(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    "SELECT * FROM entity_address WHERE entity_id = ANY($1::uuid[])",
    [ids],
  );
  return rows;
}

/** Primary first, then the newest: the row a person last meant. */
const ts = (r) => {
  const t = Date.parse((r && (r.updated_at || r.created_at)) || "");
  return Number.isFinite(t) ? t : 0;
};
const byPrimaryNewest = (a, b) => (Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary))) || (ts(b) - ts(a));

/** The facts, from rows already loaded, in any order. Pure. */
function factsOf(rows = [], addresses = []) {
  const registrations = (rows || [])
    .filter((r) => r && r.number !== null && r.number !== undefined && String(r.number).trim())
    .sort(byPrimaryNewest);
  const first = (key) => {
    const r = registrations.find((x) => kindKey(x.kind) === key);
    return r ? String(r.number).trim() : null;
  };
  const office = letterhead.registeredAddressRow(addresses);
  return {
    registrations,
    identifiers: letterhead.identifiers({}, registrations),
    niu: first("NIU"),
    rccm: first("RCCM"),
    cnps: first("CNPS"),
    address: letterhead.addressLine(office),
    registered_city: office && office.city ? String(office.city).trim() : null,
  };
}

/** Many entity rows, filled. A row without an entity_id comes back as it was. */
async function withFactsMany(client, entities = []) {
  const list = entities || [];
  const ids = [...new Set(list.filter(Boolean).map((e) => e.entity_id).filter(Boolean).map(String))];
  if (!ids.length) return list;
  // Sequential: one client runs one query at a time, inside the caller's transaction.
  const regs = await registrationsFor(client, ids);
  const addrs = await addressesFor(client, ids);
  return list.map((e) => {
    if (!e || !e.entity_id) return e;
    const id = String(e.entity_id);
    return {
      ...e,
      ...factsOf(
        regs.filter((r) => String(r.entity_id) === id),
        addrs.filter((a) => String(a.entity_id) === id),
      ),
    };
  });
}

/** One entity row, filled. null in, null out. */
async function withFacts(client, entity) {
  if (!entity) return entity;
  const [out] = await withFactsMany(client, [entity]);
  return out;
}

/**
 * The printed facts only, for a loader that already holds the rows and builds
 * the rest of the entity itself (the document renderer).
 */
function printedFacts(registrations = [], addresses = []) {
  const f = factsOf(registrations, addresses);
  return { niu: f.niu, rccm: f.rccm, cnps: f.cnps, address: f.address, registered_city: f.registered_city };
}

module.exports = { printedFacts, withFacts, withFactsMany, factsOf, kindKey, registrationsFor, addressesFor };
