"use strict";

/**
 * What an alert's email reads about the record (shared/notifications/mail/records.js).
 *
 * Like record-label.js, it is raw SQL on somebody else's transaction, and a typo
 * does not fail loudly: the mail goes out with no facts, which is the very mail
 * the owner sent back (23/12/2026). So every statement is held to the schema the
 * migrations build, and every card is drawn with an empty row in both languages.
 */

const records = require("../../src/shared/notifications/mail/records");
const labels = require("../../src/shared/notifications/record-label");
const { kit } = require("../../src/shared/notifications/mail/format");
const { buildCatalogue, checkSql, checkTables } = require("../../scripts/db/check-query-columns");

const NOW = new Date("2026-12-23T09:00:00Z");
// The company wall's views carry the columns of the table each stands for (16500).
const viewless = (sql) => sql.replace(/\bdossier_visible\b/g, "dossier").replace(/\bperson_seen\b/g, "app_user").replace(/\bstaff_seen\b/g, "employee");
const everyWord = (card) => JSON.stringify(card);

describe("the facts registry matches the schema", () => {
  const cat = buildCatalogue();
  it.each(Object.entries(records.REGISTRY))("%s reads only tables and columns that exist", (type, entry) => {
    const sql = viewless(records.buildSql(entry));
    for (const [, name] of sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)\s/g)) {
      expect([type, name, cat.tables.has(name)]).toEqual([type, name, true]);
      expect([type, name, cat.gone.has(name)]).toEqual([type, name, false]);
    }
    expect(checkSql(sql, cat)).toEqual([]);
    expect(checkTables(sql, cat)).toEqual([]);
  });

  it("never reads the dossier base table, which holds DRAFT files", () => {
    for (const [type, entry] of Object.entries(records.REGISTRY)) {
      expect([type, /\b(FROM|JOIN)\s+dossier\b(?!_)/i.test(records.buildSql(entry))]).toEqual([type, false]);
    }
  });

  it("knows every record a notification can name", () => {
    const known = (type) => Boolean(records.REGISTRY[type] || records.SAME[type]);
    expect(Object.keys(labels.REGISTRY).filter((t) => !known(t))).toEqual([]);
  });
});

describe("the cards", () => {
  const langs = ["en", "fr"];

  // BIL-17. An invoice's emails go to the client and to colleagues too, once it is approved.
  it("an invoice that waits for its approval says why it differs from the quotation, and to nobody after", () => {
    const type = "invoice";
    const why = (lang) => records.card({ type, row: { off_quotation: "Two more days of storage" } }, kit(lang, "Africa/Douala", NOW)).facts.find((f) => f.value === "Two more days of storage");
    expect(why("en").label).toBe("Differs from the quotation because");
    expect(why("fr").label).toBe("Diffère du devis, car");
    expect(records.buildSql(records.REGISTRY.invoice)).toMatch(/CASE WHEN t\.status = 'SUBMITTED_FOR_APPROVAL' THEN NULLIF\(btrim\(t\.pricing_override_reason\), ''\) END/);
  });

  it.each(Object.entries(records.REGISTRY))("%s is drawn from a row that holds nothing, in both languages", (type, entry) => {
    for (const lang of langs) {
      const card = records.card({ type, row: {} }, kit(lang, "Africa/Douala", NOW));
      expect(everyWord(card)).not.toMatch(/undefined|null null|NaN|\[object/);
      expect(card.facts.every((f) => f && f.label && f.value)).toBe(true);
      expect([type, lang, /[\u2013\u2014]|--/.test(everyWord(card))]).toEqual([type, lang, false]);
    }
    const [en, fr, frThe] = entry.a;
    expect([type, /^(a|an) /.test(en), /^(un|une|des) /.test(fr), /^(le |la |l'|les )/.test(frThe)]).toEqual([type, true, true, true]);
    // The gender drives "signé" or "signée": it follows the article.
    expect([type, Boolean(entry.f)]).toEqual([type, /^une /.test(fr)]);
  });

  it("draws a quote request as its route, its goods and who to call", () => {
    const k = kit("en", "Africa/Douala", NOW);
    const card = records.card({
      type: "quote_request",
      row: {
        ref: "AC-SQ-2026-0014", client: "Baobab SARL", person: "Paul Atiock", phone: "+237 677 00 11 22", email: "paul@baobab.test",
        origin: "Shanghai", destination: "Douala", service_en: "Sea import", incoterm: "FOB", goods: "Solar panels", weight: "18400", packages: 42, volume: "61.5",
      },
    }, k);
    expect(card.reference).toBe("AC-SQ-2026-0014");
    expect(card.hero).toMatchObject({ kind: "route", from: { place: "Shanghai" }, to: { place: "Douala" } });
    expect(card.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Goods", value: "Solar panels, 18,400 kg" }),
      expect.objectContaining({ label: "Size", value: "42 packages, 61.5 m³" }),
    ]));
    expect(card.contact).toEqual({ name: "Paul Atiock", phone: "+237 677 00 11 22", email: "paul@baobab.test" });
  });

  it("writes money and days the way each language does", () => {
    const row = { ref: "INV-7", client: "Baobab SARL", total: "1450000", currency: "XAF", due: "2027-01-05" };
    const text = (lang) => everyWord(records.card({ type: "invoice", row }, kit(lang, "Africa/Douala", NOW)));
    expect(text("en")).toContain("1,450,000\u00a0XAF");
    expect(text("fr")).toContain("1\u00a0450\u00a0000\u00a0XAF");
  });
});

describe("reading the record", () => {
  const ID = "91ccc9ef-0000-4000-8000-000000000001";
  it("reads it once, by its key, inside a savepoint of its own", async () => {
    const log = [];
    const client = { query: jest.fn(async (sql, params) => { log.push([sql.trim().split(/\s+/)[0], params]); return { rows: [{ ref: "X-1" }] }; }) };
    const got = await records.read(client, `invoice:${ID}`);
    expect(got).toEqual({ type: "invoice", row: { ref: "X-1" } });
    expect(log.map(([w]) => w)).toEqual(["SAVEPOINT", "SELECT", "RELEASE"]);
    expect(log[1][1]).toEqual([ID]);
  });

  it("answers nothing for a record it does not know, one that is gone, and one it may not read", async () => {
    const none = { query: jest.fn(async () => ({ rows: [] })) };
    expect(await records.read(none, "spaceship:1")).toBeNull();
    expect(await records.read(none, null)).toBeNull();
    expect(await records.read(none, `invoice:${ID}`)).toBeNull();
    const broken = { query: jest.fn(async (sql) => { if (/^SELECT/.test(sql.trim())) throw new Error("no"); return { rows: [] }; }) };
    expect(await records.read(broken, `invoice:${ID}`)).toBeNull();
    expect(broken.query.mock.calls.some(([s]) => /ROLLBACK TO SAVEPOINT/.test(s))).toBe(true);
  });
});
