"use strict";

/**
 * Notifications name the record, not its id (owner, 5 Dec 2026).
 *
 * The bell read "An employee answered a query: Hr query 91ccc9ef." HR cannot act
 * on `91ccc9ef`. These tests pin four things:
 *
 *   1. Every table and column the label registry reads EXISTS. The registry is
 *      raw SQL on someone else's transaction, and a typo in it does not fail
 *      loudly: it falls back to the old short id, which is the bug this fixes.
 *      The migrations are replayed with the repo's own column checker.
 *   2. A lookup can never poison the caller's transaction (SAVEPOINT).
 *   3. The words: the name and the subject, no dash, no doubled full stop.
 *   4. The whole path, from an `hr_query.responded` event to the notification row.
 */

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/modules/notification/notification.service");

const repo = require("../../src/modules/notification/notification.repo");
const service = require("../../src/modules/notification/notification.service");
const ne = require("../../src/shared/notifications/notify-events");
const rl = require("../../src/shared/notifications/record-label");
const { buildCatalogue, checkSql, checkTables } = require("../../scripts/db/check-query-columns");

const ID = "91ccc9ef-0000-4000-8000-000000000001";
const DASH = /—|–/;

/** A connection that answers each statement from `answer`, recording all of them. */
function fakeClient({ inTransaction = true, answer = () => [], failOn = null } = {}) {
  const log = [];
  return {
    log,
    async query(text, params) {
      log.push(text.replace(/\s+/g, " ").trim());
      if (/SAVEPOINT praxis_record_label/.test(text) && /^SAVEPOINT/.test(text.trim()) && !inTransaction) {
        throw new Error("SAVEPOINT can only be used in transaction blocks");
      }
      if (/SAVEPOINT/.test(text)) return { rows: [] };
      if (failOn && failOn.test(text)) throw new Error('column "nope" does not exist');
      return { rows: answer(text, params) };
    },
  };
}

describe("the registry matches the schema", () => {
  const cat = buildCatalogue();
  const tablesIn = (from) => [...from.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)|^([a-z_][a-z0-9_]*)\s/g)].map((m) => m[1] || m[2]);
  // `dossier_visible` is `SELECT * FROM dossier WHERE status <> 'DRAFT'` (migration
  // 0671): the catalogue knows tables, not views, so it is checked as its base.
  // dossier-draft-isolation.test.js pins that the view is exactly that.
  // So are the company wall's views (16500), which carry their table's columns.
  const BASE = { dossier_visible: "dossier", person_seen: "app_user", staff_seen: "employee" };
  const asTable = (name) => BASE[name] || name;
  const viewless = (sql) => sql.replace(/\b(dossier_visible|person_seen|staff_seen)\b/g, (name) => BASE[name]);

  it.each(Object.entries(rl.REGISTRY))("%s reads only tables and columns that exist", (type, entry) => {
    // The checker skips a table it does not know, so existence is asserted first.
    for (const name of tablesIn(entry.from)) {
      const table = asTable(name);
      expect([type, table, cat.tables.has(table)]).toEqual([type, table, true]);
      expect(cat.opaque.has(table)).toBe(false);
      expect(cat.gone.has(table)).toBe(false);
    }
    const sql = viewless(rl.buildSql(entry));
    expect(checkSql(sql, cat)).toEqual([]);
    expect(checkTables(sql, cat)).toEqual([]);
  });

  it("gives every type a noun and a label, and keeps the key out of the label", () => {
    for (const [type, entry] of Object.entries(rl.REGISTRY)) {
      expect([type, typeof entry.noun]).toEqual([type, "string"]);
      expect([type, typeof entry.label]).toEqual([type, "string"]);
      expect(entry.label).not.toBe(entry.pk);
    }
  });

  it("never reads the dossier base table, which holds DRAFT files", () => {
    for (const [type, entry] of Object.entries(rl.REGISTRY)) {
      expect([type, /\b(FROM|JOIN)\s+dossier\b(?!_)/i.test(entry.from)]).toEqual([type, false]);
    }
  });

  it("covers every record an allowlisted event points at", () => {
    // The entity_ref prefix each allowlisted event emits, verified against the
    // module that writes it. `invoice` carries credit notes too.
    const emitted = [
      "invoice", "journal_entry", "period", "dossier", "delivery_note", "transit_order",
      "lead", "contact_enquiry", "quotation", "client_request", "payment_proof", "costing",
      "cash_request", "dossier_reconciliation", "goods_received_note", "supplier_invoice",
      "payroll_run", "leave_allowance", "hr_contract", "hr_query", "incident", "asset",
      // A client, supplier or own-company change on its chain (Control audit A-06).
      "party_change",
    ];
    expect(emitted.filter((t) => !rl.REGISTRY[t])).toEqual([]);
  });
});

/**
 * An approver is asked about a record before it has its number. "Quotation
 * 15a1cf6b is awaiting your approval" told them nothing (25 Dec 2026). The rows
 * themselves are read in tests/integration/record-label.test.js.
 */
describe("a record that has no number yet", () => {
  it.each(["invoice", "quotation", "costing", "transit_order", "delivery_note", "supplier_invoice"])("%s is called by who it is for", (type) => {
    const entry = rl.REGISTRY[type];
    expect(entry.draft).toMatch(/^'(for|from) ' \|\| /);
    // The number alone, as soon as there is one.
    expect(rl.buildSql(entry)).toContain(`COALESCE((${entry.label})::text, ${entry.draft})::text AS label`);
  });

  it.each(["quotation", "costing"])("%s for a prospect is named by the company that asked, then by the lead", (type) => {
    const order = [...rl.REGISTRY[type].draft.matchAll(/NULLIF\((\w+\.\w+), ''\)/g)].map((m) => m[1]);
    expect(order.slice(order.indexOf("c.name")).slice(0, 4)).toEqual(["c.name", "q.requester_company", "l.company_name", "l.contact_name"]);
  });
});

describe("parsing a reference", () => {
  it("splits a type and an id", () => {
    expect(rl.parseRef(`hr_query:${ID}`)).toEqual({ type: "hr_query", id: ID });
  });

  it("reads through a nested reference to the row it names", () => {
    expect(rl.parseRef(`dossier_reconciliation:dossier:${ID}`)).toEqual({ type: "dossier", id: ID });
  });

  it("answers nothing for a reference with no id or no type", () => {
    for (const bad of [null, "", "compliance:", ":abc", "plain"]) expect(rl.parseRef(bad)).toBeNull();
  });
});

describe("resolve", () => {
  it("reads one record and tidies the words", async () => {
    const c = fakeClient({ answer: () => [{ label: "  Late   arrival,\n12 Oct ", party: null, who: "Aicha Ngono" }] });
    await expect(rl.resolve(c, `hr_query:${ID}`)).resolves.toEqual({
      noun: "Query",
      label: "Late arrival, 12 Oct",
      party: null,
      who: "Aicha Ngono",
    });
    expect(c.log.filter((s) => /^SELECT/.test(s))).toHaveLength(1);
  });

  it("sends the id as a parameter and never as text in the statement", async () => {
    let seen;
    const c = fakeClient({ answer: (text, params) => ((seen = { text, params }), []) });
    await rl.resolve(c, `invoice:${ID}`);
    expect(seen.params).toEqual([ID]);
    expect(seen.text).not.toContain(ID);
  });

  it("asks nothing for an unlisted type, a non-UUID id or a missing connection", async () => {
    const c = fakeClient();
    expect(await rl.resolve(c, `mystery:${ID}`)).toBeNull();
    expect(await rl.resolve(c, "invoice:9f8c1234deadbeef")).toBeNull();
    expect(await rl.resolve({}, `invoice:${ID}`)).toBeNull();
    expect(await rl.resolve(null, `invoice:${ID}`)).toBeNull();
    expect(c.log).toEqual([]);
  });

  it("answers null for a deleted row and for a draft with no number yet", async () => {
    expect(await rl.resolve(fakeClient({ answer: () => [] }), `invoice:${ID}`)).toBeNull();
    expect(await rl.resolve(fakeClient({ answer: () => [{ label: null, party: "Acme", who: null }] }), `invoice:${ID}`)).toBeNull();
  });

  describe("inside the caller's transaction", () => {
    it("fences the lookup in a savepoint and releases it", async () => {
      const c = fakeClient({ answer: () => [{ label: "FA-1", party: null, who: null }] });
      await rl.resolve(c, `invoice:${ID}`);
      expect(c.log[0]).toBe("SAVEPOINT praxis_record_label");
      expect(c.log[c.log.length - 1]).toBe("RELEASE SAVEPOINT praxis_record_label");
    });

    it("rolls back to the savepoint when the lookup fails, so the caller's transaction survives", async () => {
      const c = fakeClient({ failOn: /FROM invoice/ });
      await expect(rl.resolve(c, `invoice:${ID}`)).resolves.toBeNull();
      expect(c.log).toContain("ROLLBACK TO SAVEPOINT praxis_record_label");
      expect(c.log).not.toContain("RELEASE SAVEPOINT praxis_record_label");
    });
  });

  describe("outside a transaction", () => {
    it("needs no savepoint, and a failed lookup is just null", async () => {
      const c = fakeClient({ inTransaction: false, failOn: /FROM invoice/ });
      await expect(rl.resolve(c, `invoice:${ID}`)).resolves.toBeNull();
      expect(c.log.some((s) => /^(RELEASE|ROLLBACK)/.test(s))).toBe(false);
    });

    it("still reads the record", async () => {
      const c = fakeClient({ inTransaction: false, answer: () => [{ label: "FA-1", party: "Acme", who: null }] });
      await expect(rl.resolve(c, `invoice:${ID}`)).resolves.toMatchObject({ label: "FA-1", party: "Acme" });
    });
  });
});

describe("the words", () => {
  it("names the record and its other party, no noun, because the title already says it", () => {
    expect(ne.composeBody({ resolved: { noun: "Invoice", label: "FA-2026-0012", party: "Acme Logistics" } }))
      .toBe("FA-2026-0012, Acme Logistics.");
  });

  it("says what it is while it has no number, for \"for Acme\" alone is no sentence", () => {
    expect(ne.composeBody({ payload: { amount_xaf: 5000 }, resolved: { noun: "Draft costing", label: "for Acme", party: "SQ-1", draft: true } }))
      .toBe("Draft costing for Acme, SQ-1 (5,000\u00a0XAF).");
  });

  it("keeps the amount and the sender after the record", () => {
    expect(
      ne.composeBody({
        payload: { amount_xaf: 1250000, by: { name: "Paul Atiock", email: "paul@goum.cm" } },
        resolved: { noun: "Quotation", label: "QT-2026-0042", party: null },
      }),
      // The space before the currency never breaks onto the next line.
    ).toBe("QT-2026-0042 (1,250,000\u00a0XAF). From Paul Atiock (paul@goum.cm).");
  });

  it("writes an amount in the record's own currency, and in francs when the event knows them", () => {
    const said = (payload) => ne.composeBody({ payload, resolved: { noun: "Quotation", label: "QT-1", party: null } });
    expect(said({ total_ttc: 2157.97, currency: "EUR" })).toBe("QT-1 (2,157.97\u00a0EUR).");
    expect(said({ total_ttc: 1415536, currency: "XAF" })).toBe("QT-1 (1,415,536\u00a0XAF).");
    expect(said({ amount_xaf: 1415536, amount: 2157.97, currency: "EUR" })).toBe("QT-1 (1,415,536\u00a0XAF).");
    expect(said({ total_ttc: 0, currency: "EUR" })).toBe("QT-1.");
  });

  it("does not double a full stop a subject already ends on", () => {
    expect(ne.composeBody({ resolved: { noun: "Query", label: "Why were you late?", party: null } })).toBe("Why were you late?");
  });

  it("says what kind of record it is when nothing was resolved, and never the start of its id", () => {
    const ref = (type) => rl.fallbackRef(`${type}:87817c1a-0000-4000-8000-000000000000`);
    expect(["cash_request", "treasury_transfer", "compliance_received", "some_new_thing"].map(ref))
      .toEqual(["Payment request", "Treasury transfer", "Compliance document", "Some new thing"]);
    // A number somebody would say aloud stays, a code does not.
    expect([rl.fallbackRef("purchase_request:PR-1042"), rl.fallbackRef("mail_send_point:auth.invitation")]).toEqual(["Purchase request PR-1042", "Sending address"]);
  });

  it("carries no dash in any title or body, whatever the record says", () => {
    const resolved = { noun: "Thing", label: "REF-1", party: "Somebody", who: "Some Body" };
    for (const [key, cfg] of Object.entries(ne.NOTIFIABLE)) {
      const { title, body } = ne.describeEvent(cfg, { entityRef: `x:${ID}`, payload: { amount_xaf: 5 }, resolved });
      expect([key, title, body].join(" ")).not.toMatch(DASH);
    }
  });
});

describe("an employee answers a query", () => {
  const client = {};

  beforeEach(() => {
    repo.recipientsWithPermission.mockReset().mockResolvedValue(["hr1", "hr2"]);
    service.notifyMany.mockReset().mockImplementation(async (c, ids) => (ids || []).length);
  });

  it("names the employee in the title and the query's subject in the body", () => {
    const out = ne.describeEvent(ne.NOTIFIABLE["hr_query.responded"], {
      entityRef: `hr_query:${ID}`,
      payload: {},
      resolved: { noun: "Query", label: "Late arrival, 12 Oct", party: null, who: "Aicha Ngono" },
    });
    expect(out).toEqual({ title: "Aicha Ngono answered a query", body: "Late arrival, 12 Oct" });
  });

  it("keeps the generic line when the query cannot be read", () => {
    const out = ne.describeEvent(ne.NOTIFIABLE["hr_query.responded"], { entityRef: `hr_query:${ID}`, payload: {}, resolved: null });
    expect(out.title).toBe("An employee answered a query");
    expect(out.body).toBeNull();
  });

  it("keeps the generic line when the employee has no name on record", () => {
    const out = ne.describeEvent(ne.NOTIFIABLE["hr_query.responded"], {
      entityRef: `hr_query:${ID}`,
      payload: {},
      resolved: { noun: "Query", label: "Late arrival", party: null, who: null },
    });
    expect(out.title).toBe("An employee answered a query");
    expect(out.body).toBe("Late arrival.");
  });

  it("falls back to the standard line when an entry's own wording throws", () => {
    const cfg = { title: "Thing happened", compose: () => { throw new Error("boom"); } };
    expect(ne.describeEvent(cfg, { entityRef: null, payload: {}, resolved: null })).toEqual({ title: "Thing happened", body: null });
  });

  it("tells the people who hold the module, with the name and the subject, end to end", async () => {
    const c = fakeClient({ answer: () => [{ label: "Late arrival, 12 Oct", party: null, who: "Aicha Ngono" }] });
    const sent = await ne.onEvent(c, {
      eventTypeKey: "hr_query.responded",
      moduleKey: "MOD-71",
      entityRef: `hr_query:${ID}`,
      actorUserId: null,
    });
    expect(sent).toBe(2);
    expect(repo.recipientsWithPermission).toHaveBeenCalledWith(c, "MOD-71", "view");
    expect(service.notifyMany.mock.calls[0][2]).toMatchObject({
      eventTypeKey: "hr_query.responded",
      title: "Aicha Ngono answered a query",
      body: "Late arrival, 12 Oct",
      entityRef: `hr_query:${ID}`,
    });
  });

  it("still sends the generic alert when the lookup fails", async () => {
    const c = fakeClient({ failOn: /FROM hr_query/ });
    await ne.onEvent(c, { eventTypeKey: "hr_query.responded", moduleKey: "MOD-71", entityRef: `hr_query:${ID}` });
    expect(service.notifyMany.mock.calls[0][2]).toMatchObject({
      title: "An employee answered a query",
      body: null,
    });
  });

  it("works with a connection that cannot query at all", async () => {
    await ne.onEvent(client, { eventTypeKey: "invoice.posted", moduleKey: "MOD-51", entityRef: `invoice:${ID}` });
    expect(service.notifyMany.mock.calls[0][2]).toMatchObject({ title: "Invoice posted", body: null });
  });
});
