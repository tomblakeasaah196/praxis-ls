/**
 * What a signature covers is what the page prints (SIG-02).
 *
 * A transit order signed by both sides was changed five minutes later and its
 * check page still said it was the exact document: the payload carried the
 * number, the date, the file, the client, the route and the lines' names, and
 * nothing of the marks, the value or the instructions printed beside them.
 */
"use strict";

const registry = require("../../src/services/documents/templates/registry");
const canonical = require("../../src/services/signatures/canonical");
const { PRINTED } = require("../../src/services/signatures/printed-fields");

const TYPES = [...PRINTED.keys()];
const CFG = { language: "en", currency: {} };
const ENTITY = { legal_name: "Test Company", address_lines: [], identifiers: [], letterhead_lines: [], letterhead_sources: { addresses: [], treasuryAccounts: [], establishments: [] } };

const leaves = (v, path = []) => (v && typeof v === "object" && !(v instanceof Date)
  ? Object.entries(v).flatMap(([k, x]) => leaves(x, [...path, k])) : [[path, v]]);
const withValue = (doc, path, value) => {
  const copy = JSON.parse(JSON.stringify(doc));
  path.slice(0, -1).reduce((o, k) => o[k], copy)[path.at(-1)] = value;
  return copy;
};
/** Another value of the same kind. */
const another = (v) => {
  if (typeof v === "number") return v + 7;
  if (typeof v === "boolean") return !v;
  if (v === null || v === undefined) return "Another";
  return /^\d{4}-\d\d-\d\d/.test(String(v)) ? "2031-07-19" : `${v} another`;
};
const nameOf = (path) => path.filter((k) => !/^\d+$/.test(k)).join(".");
const sampleOf = (type) => {
  const t = registry.get(type);
  return typeof t.sampleData === "function" ? t.sampleData() : t.sampleData;
};
const pageOf = (type, data) => {
  try { return registry.get(type).build(data, CFG, ENTITY, null); } catch { return "could not be drawn"; }
};
/** Is this name in one of the lists, itself or by the group it stands in? */
const listed = (list, name) => list.some((e) => (typeof e === "string"
  ? name === e || name.startsWith(`${e}.`)
  : Object.entries(e).some(([group, names]) => names.some((n) => name === `${group}.${n}` || name.startsWith(`${group}.${n}.`)))));

describe.each(TYPES)("%s", (type) => {
  const doc = { ...sampleOf(type), party_ref: "card-1" };
  const version = canonical.build(type, doc).version;
  const signed = canonical.canonical(type, doc, version);
  const { own, around, covered } = PRINTED.get(type);

  test("everything it prints is covered, or named with the field that proves it", () => {
    const page = pageOf(type, doc);
    expect(page).toContain("Test Company");
    expect(page.length).toBeGreaterThan(2000);
    const before = canonical.hash(type, doc, version);
    const silent = new Set();
    for (const [path, value] of leaves(doc)) {
      const name = nameOf(path);
      const changed = withValue(doc, path, another(value));
      if (pageOf(type, changed) === page) continue;
      if (canonical.hash(type, changed, version) !== before) continue;
      if (covered[name]) continue;
      silent.add(name);
    }
    expect([...silent]).toEqual([]);
  });

  test("a change to the paper itself is a change; a change around it is not", () => {
    const now = canonical.hash(type, doc, version);
    const wrong = [];
    for (const [path, value] of leaves(doc)) {
      const name = nameOf(path);
      const moved = canonical.hash(type, withValue(doc, path, another(value)), version, signed) !== now;
      if (listed(own, name) && !moved && !Object.is(another(value), value)) wrong.push(`${name}: changed, and said the same`);
      // A name in both lists, or in the first payload too, is the paper's own.
      const first = canonical.hash(type, withValue(doc, path, another(value)), version - 1) !== canonical.hash(type, doc, version - 1);
      if (listed(around, name) && !listed(own, name) && !first && moved) wrong.push(`${name}: not the paper, and called a change`);
    }
    expect(wrong).toEqual([]);
  });

  test("an older signature is still read by the version it was made with", () => {
    const older = canonical.canonical(type, doc, version - 1);
    expect(older.v).toBe(version - 1);
    expect(older).not.toHaveProperty("printed");
    expect(older).not.toHaveProperty("party_ref");
  });

  test("the payload says that something is printed, never what", () => {
    for (const digest of [...Object.values(signed.printed.own), signed.printed.around]) expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the client's card", () => {
  const invoice = () => ({ ...sampleOf("FINAL_INVOICE"), party_ref: "client-1" });
  const { payload, hash, version } = canonical.build("FINAL_INVOICE", invoice());
  // As the database gives it back: jsonb keeps the values, not the order.
  const stored = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(payload).reverse())));

  test("a client that changes its name or its address has not altered its invoice", () => {
    const moved = { ...invoice(), party: { name: "Renamed Company", lines: ["NIU M000000000000X"] }, party_address: { address: "Elsewhere" } };
    expect(canonical.hash("FINAL_INVOICE", moved, version, stored)).toBe(hash);
    expect(canonical.diff(stored, canonical.canonical("FINAL_INVOICE", moved, version, stored))).toEqual([]);
  });

  test("another client is another invoice, and the panel names it once, without saying who", () => {
    const other = { ...invoice(), party_ref: "client-2", party: { name: "Somebody Else", lines: [] } };
    expect(canonical.hash("FINAL_INVOICE", other, version, stored)).not.toBe(hash);
    expect(canonical.diff(stored, canonical.canonical("FINAL_INVOICE", other, version, stored)).map((c) => c.field)).toEqual(["party"]);
    const twin = { ...invoice(), party_ref: "client-2" };
    expect(canonical.diff(stored, canonical.canonical("FINAL_INVOICE", twin, version, stored))).toEqual([{ field: "party", before: null, after: null }]);
  });
});

test("a transit order's marks, value and instructions are part of what was signed", () => {
  const doc = { ...sampleOf("TRANSIT_ORDER"), party_ref: "client-1" };
  const { hash, version, payload } = canonical.build("TRANSIT_ORDER", doc);
  const now = (over) => canonical.hash("TRANSIT_ORDER", { ...doc, ...over }, version, payload);
  expect(now({ instructions: "Deliver somewhere else" })).not.toBe(hash);
  expect(now({ declared_value: 1 })).not.toBe(hash);
  expect(now({ lines: doc.lines.map((l) => ({ ...l, marks: "OTHER" })) })).not.toBe(hash);
  // Lodging it with customs, after both have signed, is the order going on.
  expect(now({ status_words: { en: "Lodged", fr: "Déposé" }, declaration_ref: "D 123", lodged_date: "2026-12-28" })).toBe(hash);
});

/** Printed only since a company counts VAT on its deposits (BIL-03) and an invoice lists them (BIL-02): a paper signed before says nothing of it. */
describe.each([
  ["PROFORMA_ADVANCE", { covers: { disbursement: 400000, service_ht: 83857, vat: 16143, beyond: 0 } }, { covers: { disbursement: 300000, service_ht: 167715, vat: 32285, beyond: 0 } }],
  ["FINAL_INVOICE", { advance_vat: 16143 }, { advance_vat: 32285 }],
  // The deposits it takes off, listed since 15977 (BIL-02).
  ["FINAL_INVOICE", { deposits: [{ number: "PRO-1", received_on: "2026-07-01", amount: 500000, vat: 0 }] }, { deposits: [{ number: "PRO-2", received_on: "2026-07-01", amount: 500000, vat: 0 }] }],
])("what is said of a deposit, on a %s", (type, given, moved) => {
  const doc = { ...sampleOf(type), party_ref: "client-1" };
  for (const name of Object.keys(given)) delete doc[name];

  test("a signature on a paper without it is the one it always was", () => {
    const { payload } = canonical.build(type, doc);
    for (const name of Object.keys(given)) expect(payload.printed.own).not.toHaveProperty(name);
  });

  test("on a paper with it, the figures are part of what was signed", () => {
    const { hash, version, payload } = canonical.build(type, { ...doc, ...given });
    expect(pageOf(type, { ...doc, ...given })).not.toBe(pageOf(type, doc));
    expect(canonical.hash(type, { ...doc, ...given }, version, payload)).toBe(hash);
    expect(canonical.hash(type, { ...doc, ...moved }, version, payload)).not.toBe(hash);
    expect(canonical.hash(type, doc, version, payload)).not.toBe(hash);
  });
});
