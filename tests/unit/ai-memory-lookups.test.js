"use strict";
/**
 * The lookups behind Praxis AI's company memory (services/ai/knowledge/entity-cards.js).
 *
 * ── WHY THIS FILE EXISTS ────────────────────────────────────────────────────
 *
 * On 23/12/2026 the 36 lookups this file used to carry were run against a
 * freshly provisioned company. 10 worked, 6 named a table that does not exist,
 * 20 read a column that does not exist, and the first failure stopped the run,
 * so no company had a single card. Nothing had said so: the static gate had
 * grandfathered the bad references into its baseline, and the suite beside
 * this one tested each card function against a hand-made row and never the
 * statement that fetches the row.
 *
 * Three things are pinned here, without a database:
 *
 *   1. every lookup's tables and columns exist in the migrations (the same
 *      replay `scripts/db/check-query-columns.js` does), and the baseline that
 *      once excused them holds nothing of this file's;
 *   2. one failing lookup never stops the others, and is reported by name;
 *   3. a name card holds a name, a reference and a place: no tax number, no
 *      money, no status, whatever the row carries.
 *
 * tests/integration/ai-memory-lookups.test.js asks the same of a real database.
 */

const mockCapture = jest.fn();
jest.mock("../../src/shared/observability/capture", () => ({ captureIfOurs: (...a) => mockCapture(...a) }));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require("fs");
const path = require("path");
const { buildCatalogue, checkSql, checkTables } = require("../../scripts/db/check-query-columns");
const entityCards = require("../../src/services/ai/knowledge/entity-cards");
const { logger } = require("../../src/config/logger");

const { BUILDERS, KINDS, RETIRED_KINDS, buildEntityCards } = entityCards;
const ROOT = path.join(__dirname, "..", "..");

/* ── 1. Against the migrations ───────────────────────────────────────────── */

describe("every lookup reads tables and columns the migrations create", () => {
  let cat;
  beforeAll(() => {
    cat = buildCatalogue();
  });

  /**
   * The gate does not compute a view's columns, so it would say nothing at all
   * about the operations-file lookup. `dossier_visible` is `SELECT * FROM
   * dossier` with drafts left out (asserted below), so the lookup is checked
   * against the table it selects from.
   */
  const VIEWS = { dossier_visible: "dossier" };
  const checkable = (sql) => Object.entries(VIEWS).reduce((s, [view, table]) => s.replace(new RegExp(`\\b${view}\\b`, "g"), table), sql);

  it("dossier_visible is still every column of dossier", () => {
    const sql = fs.readFileSync(path.join(ROOT, "migrations", "tenant", "0671_dossier_draft.sql"), "utf8");
    expect(sql).toMatch(/CREATE OR REPLACE VIEW dossier_visible AS\s+SELECT \* FROM dossier WHERE status <> 'DRAFT';/);
  });

  it.each(BUILDERS.map((b) => [b.key, b]))("%s", (_key, b) => {
    const sql = checkable(b.sql);
    expect(checkSql(sql, cat).map((f) => `${f.ref} (no such column on ${f.table})`)).toEqual([]);
    expect(checkTables(sql, cat).map((f) => f.ref)).toEqual([]);
    // The table (or view) the lookup is keyed on, and every table it names, exist.
    expect(cat.tables.has(b.key)).toBe(true);
    for (const m of sql.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)\s+([a-z]+)\b/g)) expect(cat.tables.has(m[1])).toBe(true);
  });

  it.each(BUILDERS.map((b) => [b.key, b]))("%s is really judged: a made-up column on it is caught", (_key, b) => {
    // A statement the gate cannot read would pass the test above by saying
    // nothing. So the same statement, with one column that is not there.
    const sql = checkable(b.sql);
    const alias = /\bFROM\s+[a-z_]+\s+([a-z]+)\b/.exec(sql)[1];
    const broken = sql.replace(/^\s*SELECT\s+/, `SELECT ${alias}.zz_not_a_column, `);
    expect(checkSql(broken, cat).map((f) => f.ref)).toEqual([`${alias}.zz_not_a_column`]);
  });

  it("every column is written alias.column, which is what lets the gate judge it", () => {
    for (const b of BUILDERS) {
      const select = /SELECT([\s\S]*?)\bFROM\b/.exec(b.sql)[1];
      for (const item of select.split(",").map((s) => s.trim()).filter(Boolean)) expect(item).toMatch(/^[a-z]+\.[a-z_]+(\s+AS\s+[a-z_]+)?$/);
    }
  });

  it("the gate's baseline excuses nothing in this file any more", () => {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "db", "query-columns.baseline.json"), "utf8"));
    expect(baseline.grandfathered.filter((e) => /entity-cards/.test(e.file))).toEqual([]);
  });
});

/* ── 2. What is carded ───────────────────────────────────────────────────── */

describe("what is kept in the memory", () => {
  it("is eight kinds: four of names, four of reference data", () => {
    expect(BUILDERS.map((b) => [b.key, b.kind])).toEqual([
      ["dossier_visible", "dossier"],
      ["client_master", "client"],
      ["supplier_master", "supplier"],
      ["lead", "lead"],
      ["dictionary_item", "dict"],
      ["chart_of_accounts", "account"],
      ["corporate_entity", "entity"],
      ["entity_registration", "entity-registration"],
    ]);
    expect(KINDS).toEqual(BUILDERS.map((b) => b.kind));
  });

  it("every kind is the prefix of the refs it writes, and no two lookups share one", () => {
    for (const b of BUILDERS) expect(b.card({}).ref.split(":")[0]).toBe(b.kind);
    expect(new Set(KINDS).size).toBe(KINDS.length);
  });

  it("the sensitive records are not carded, and what an earlier release wrote of them is retired", () => {
    for (const kind of ["payroll", "contract", "treasury", "journal_entry", "employee", "costing", "invoice", "delivery_note"]) {
      expect(KINDS).not.toContain(kind);
      expect(RETIRED_KINDS).toContain(kind);
    }
    // A kind cannot be both written and removed.
    expect(RETIRED_KINDS.filter((k) => KINDS.includes(k))).toEqual([]);
    // A mail thread shares these tables and is nobody's to remove from here.
    expect([...KINDS, ...RETIRED_KINDS]).not.toContain("email_thread");
  });

  it("every card is tagged normal: what a card may hold is decided by what is put in it", () => {
    for (const b of BUILDERS) expect(b.card({}).confidentiality).toBe("normal");
  });

  /**
   * Each kind asks for the view right its own tools ask for: the card reaches
   * a person exactly when `list_…` and `get_…` would answer them.
   */
  it.each([
    ["dossier_visible", "src/modules/operations/operations_file/operations_file.ai.js"],
    ["client_master", "src/modules/master/client_master/client_master.ai.js"],
    ["supplier_master", "src/modules/master/supplier_master/supplier_master.ai.js"],
    ["lead", "src/modules/sales/lead/lead.ai.js"],
    ["dictionary_item", "src/modules/master/financial_dictionary/financial_dictionary.ai.js"],
    ["chart_of_accounts", "src/modules/master/chart_of_accounts/chart_of_accounts.ai.js"],
    ["corporate_entity", "src/modules/master/corporate_entity/corporate_entity.ai.js"],
    ["entity_registration", "src/modules/master/corporate_entity/corporate_entity.ai.js"],
  ])("%s asks for the view right of its module's tools", (key, manifestFile) => {
    // Read as text: requiring a manifest loads its whole module.
    const manifest = fs.readFileSync(path.join(ROOT, manifestFile), "utf8");
    const moduleKey = /module_key:\s*"(MOD-\d+)"/.exec(manifest)[1];
    const b = BUILDERS.find((x) => x.key === key);
    expect(b.permission).toBe(`${moduleKey}:view`);
    expect(manifest).toContain(`permission: { module: "${moduleKey}", action: "view" }`);
  });
});

/* ── 3. What a name card says ────────────────────────────────────────────── */

describe("a name card holds a name, a reference and a place, and nothing else", () => {
  // A row carrying everything the table has that must NOT be recalled.
  const SECRET = {
    niu: "M990000000001Z", rccm: "RC/DLA/2026/B/0001", tax_id: "TAXID-778899", vat_number: "VAT-445566",
    credit_limit: 75000000, outstanding: 1234567, total: 9876543, amount: 4567890, payment_terms: "NET_30",
    status: "BLOCKED", kyc_status: "REJECTED", stage: "NEGOTIATION", phone: "+237 600 000 001",
    notes: "private remark", estimated_value: 55000000,
  };
  const card = (key, row) => BUILDERS.find((b) => b.key === key).card({ ...SECRET, ...row });
  const leaksNothing = (c) => {
    for (const v of Object.values(SECRET)) expect(`${c.ref} ${c.title} ${c.text}`).not.toContain(String(v));
  };

  it("an operations file: its reference, title, client and route", () => {
    const c = card("dossier_visible", { ref: "ACF-OPS-2026-0042", title: "Cocoa to Antwerp", pol: "Douala", pod: "Antwerp", client: "Kribi Cocoa Exports" });
    expect(c.ref).toBe("dossier:ACF-OPS-2026-0042");
    expect(c.text).toBe('Operations file ACF-OPS-2026-0042, "Cocoa to Antwerp", for client Kribi Cocoa Exports, route Douala to Antwerp.');
    leaksNothing(c);
  });

  it("a client: its name, trading name, reference and city", () => {
    const c = card("client_master", { client_id: "c-1", ref: "CL-0001", name: "Kribi Cocoa Exports", trading_name: "KCE", city: "Kribi", country_code: "CM" });
    expect(c.ref).toBe("client:CL-0001");
    expect(c.text).toBe("Client Kribi Cocoa Exports, trading as KCE (reference CL-0001), Kribi, CM.");
    leaksNothing(c);
  });

  it("a client with no reference still gets a ref of its own", () => {
    expect(card("client_master", { client_id: "c-9", ref: null, name: "No Ref Ltd" }).ref).toBe("client:c-9");
    expect(card("supplier_master", { supplier_id: "s-9", ref: null, name: "No Ref Ltd" }).ref).toBe("supplier:s-9");
    expect(card("lead", { lead_id: "l-9", public_ref: null, company_name: "No Ref Ltd" }).ref).toBe("lead:l-9");
  });

  it("a trading name that only repeats the name is not said twice", () => {
    expect(card("client_master", { ref: "CL-2", name: "Acme", trading_name: "ACME " }).text).toBe("Client Acme (reference CL-2).");
  });

  it("a supplier: its name, reference and city", () => {
    const c = card("supplier_master", { supplier_id: "s-1", ref: "SUP-0007", name: "Wouri Haulage", trading_name: null, city: "Douala", country_code: "CM" });
    expect(c.text).toBe("Supplier Wouri Haulage (reference SUP-0007), Douala, CM.");
    leaksNothing(c);
  });

  it("a lead: the company, its reference and country, and not the person behind it", () => {
    const c = card("lead", { lead_id: "l-1", public_ref: "LD-0003", company_name: "Sanaga Timber", contact_name: "A. Person", country: "CM" });
    expect(c.text).toBe("Lead Sanaga Timber (reference LD-0003), CM.");
    expect(c.text).not.toContain("A. Person");
    leaksNothing(c);
  });

  it("a lead with no company is named by its contact, who is then the lead", () => {
    expect(card("lead", { lead_id: "l-2", public_ref: null, company_name: null, contact_name: "A. Person", country: null }).text).toBe("Lead A. Person.");
  });

  it("a billing item and an account are carded in both languages", () => {
    const item = card("dictionary_item", { code: "PORT-HDL", label_en: "Port handling", label_fr: "Manutention portuaire", category: "SERVICE", subcategory: "PORT", is_disbursement: false });
    expect(item.text).toBe("Billing item PORT-HDL: Port handling (in French: Manutention portuaire). Category SERVICE, PORT.");
    const account = card("chart_of_accounts", { code: "411", label_en: "Customers", label_fr: "Clients", class: 4, is_postable: false });
    expect(account.text).toBe("OHADA account 411: Customers (in French: Clients). Class 4, a heading that takes no postings.");
  });

  it("a registration card never reads the number, so it cannot print it", () => {
    const reg = BUILDERS.find((b) => b.key === "entity_registration");
    expect(/SELECT([\s\S]*?)\bFROM\b/.exec(reg.sql)[1]).not.toMatch(/\bnumber\b/);
    const c = reg.card({ kind: "NIU", number: "P0123456789A", country_code: "CM", entity_code: "ACF", legal_name: "Acme Freight", is_primary: true });
    expect(c.ref).toBe("entity-registration:ACF-NIU-CM");
    expect(`${c.title} ${c.text}`).not.toContain("P0123456789A");
  });
});

/* ── 4. One failing lookup ───────────────────────────────────────────────── */

describe("buildEntityCards: one failing lookup never stops the others", () => {
  const TABLES = "information_schema.tables";

  /** A connection that answers each lookup from `rowsBy` and throws for `failing`. */
  function fakeClient({ rowsBy = {}, missing = [], failing = {}, inTransaction = false } = {}) {
    const calls = [];
    return {
      calls,
      getTransactionStatus: () => (inTransaction ? "T" : "I"),
      query: jest.fn(async (sql, params) => {
        calls.push(sql);
        if (/SAVEPOINT/.test(sql)) return { rows: [] };
        if (sql.includes(TABLES)) return { rows: missing.includes(params[0]) ? [] : [{ "?column?": 1 }] };
        const b = BUILDERS.find((x) => x.sql === sql);
        if (b && failing[b.key]) throw failing[b.key];
        return { rows: (b && rowsBy[b.key]) || [] };
      }),
    };
  }

  beforeEach(() => {
    mockCapture.mockClear();
    logger.error.mockClear();
  });

  it("cards every kind that works when one in the middle fails, and names the one that did not", async () => {
    const boom = Object.assign(new Error('column s.nope does not exist'), { code: "42703" });
    const client = fakeClient({
      rowsBy: {
        dossier_visible: [{ ref: "F-1" }],
        client_master: [{ client_id: "c1", ref: "CL-1", name: "A" }],
        lead: [{ lead_id: "l1", company_name: "L" }],
        entity_registration: [{ kind: "NIU", entity_code: "ACF", country_code: "CM" }],
      },
      failing: { supplier_master: boom },
    });

    const { cards, lookups } = await buildEntityCards(client);

    expect(cards.map((c) => c.ref)).toEqual(["dossier:F-1", "client:CL-1", "lead:l1", "entity-registration:ACF-NIU-CM"]);
    expect(lookups.map((l) => [l.key, l.status])).toEqual([
      ["dossier_visible", "ok"], ["client_master", "ok"], ["supplier_master", "failed"], ["lead", "ok"],
      ["dictionary_item", "ok"], ["chart_of_accounts", "ok"], ["corporate_entity", "ok"], ["entity_registration", "ok"],
    ]);
    const failed = lookups.find((l) => l.key === "supplier_master");
    expect(failed).toMatchObject({ kind: "supplier", cards: 0, error: "column s.nope does not exist" });
  });

  it("reports the failure: an error line with the lookup's name, and a fault", async () => {
    const boom = new Error("relation gone");
    await buildEntityCards(fakeClient({ failing: { lead: boom } }));
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatchObject({ err: boom, lookup: "lead", kind: "lead" });
    expect(mockCapture).toHaveBeenCalledWith(boom, { origin: "worker", route: "ai-memory/lookup/lead" });
  });

  it("every lookup failing is eight reports and no throw", async () => {
    const failing = Object.fromEntries(BUILDERS.map((b) => [b.key, new Error(`no ${b.key}`)]));
    const { cards, lookups } = await buildEntityCards(fakeClient({ failing }));
    expect(cards).toEqual([]);
    expect(lookups.every((l) => l.status === "failed")).toBe(true);
    expect(logger.error).toHaveBeenCalledTimes(BUILDERS.length);
  });

  it("a table that is not there is skipped and said so, not failed and not silent", async () => {
    const { lookups } = await buildEntityCards(fakeClient({ missing: ["lead"] }));
    expect(lookups.find((l) => l.key === "lead")).toMatchObject({ status: "skipped", cards: 0, error: null });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("inside a transaction each lookup has its own savepoint, so a failure does not poison the next", async () => {
    const client = fakeClient({ failing: { client_master: new Error("bad column") }, inTransaction: true });
    const { lookups } = await buildEntityCards(client);
    expect(lookups.filter((l) => l.status === "ok")).toHaveLength(BUILDERS.length - 1);
    const sp = client.calls.filter((s) => /SAVEPOINT/.test(s));
    expect(sp.filter((s) => /^SAVEPOINT/.test(s))).toHaveLength(BUILDERS.length);
    expect(sp.filter((s) => /^ROLLBACK TO SAVEPOINT/.test(s))).toHaveLength(1);
    expect(sp.filter((s) => /^RELEASE SAVEPOINT/.test(s))).toHaveLength(BUILDERS.length - 1);
  });

  it("outside a transaction it opens no savepoint (there is nothing to protect)", async () => {
    const client = fakeClient({});
    await buildEntityCards(client);
    expect(client.calls.some((s) => /SAVEPOINT/.test(s))).toBe(false);
  });

  it("two records that would write one ref: the first (newest) keeps it, the other is counted", async () => {
    const client = fakeClient({ rowsBy: { client_master: [{ ref: "CL-1", name: "New" }, { ref: "CL-1", name: "Old" }] } });
    const { cards, lookups } = await buildEntityCards(client);
    expect(cards.filter((c) => c.ref === "client:CL-1").map((c) => c.title)).toEqual(["Client New"]);
    expect(lookups.find((l) => l.key === "client_master")).toMatchObject({ cards: 1, duplicates: 1 });
  });

  it("says when a lookup reached its limit, so 'the newest only' is never a secret", async () => {
    const client = fakeClient({ rowsBy: { lead: [{ lead_id: "1", company_name: "A" }, { lead_id: "2", company_name: "B" }] } });
    const { lookups } = await buildEntityCards(client, { limitPerEntity: 2 });
    expect(lookups.find((l) => l.key === "lead").capped).toBe(true);
    expect(lookups.find((l) => l.key === "client_master").capped).toBe(false);
  });
});
