"use strict";
/**
 * Master Data services audit (15/12/2026), Expense Rates: the one supersede
 * path and what reads it.
 *
 *   ER-01 / D1  a rate saved again on its own start day (today or later)
 *               replaces it, recorded in the audit trail; a rate that has not
 *               started can be withdrawn, re-opening the one it closed; a rate
 *               in force is superseded, never edited.
 *   ER-02       every rate write closes the open rate the day before (also an
 *               ending one that is still open on the day), the grid shows the
 *               NEWEST rate in force, and the AI's update edits the note only.
 *   ER-03 / D7  the import reads label_en / label_fr, accepts Excel date cells
 *               and day-first text, defaults to the base currency, and loads
 *               rows oldest first through the same supersede.
 *   ER-04 / D2  a deactivated carrier's rates price no new costing.
 *   ER-09       the rate history answers Expense Rates (MOD-10) as well as the
 *               dictionary (MOD-05).
 *
 * No database: the repo functions are stubbed with an in-memory series.
 */

jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
}));

const { audit } = require("../../src/shared/events/emit");
const repo = require("../../src/modules/master/expense_rate/expense_rate.repo");
const currencyRepo = require("../../src/modules/master/currency/currency.repo");
const providerRepo = require("../../src/modules/master/rate_provider/rate_provider.repo");
const service = require("../../src/modules/master/expense_rate/expense_rate.service");
const rules = require("../../src/modules/master/expense_rate/expense_rate.rules");
const fdRules = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");

const ITEM = "11111111-1111-4111-8111-111111111111";
const iso = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
const TODAY = iso(0);

/** An in-memory expense_rate table behind the repo functions the service uses. */
function fakeTable(seed = []) {
  const rows = seed.map((r, i) => ({
    expense_rate_id: r.expense_rate_id || `r${i + 1}`,
    dictionary_item_id: ITEM,
    rate_provider_id: null,
    container_type_ref_id: null,
    effective_to: null,
    currency: "XOF",
    note: null,
    ...r,
  }));
  let next = rows.length + 1;
  jest.spyOn(repo, "seriesFrom").mockImplementation(async (_c, itemId, key, from) =>
    rows
      .filter((r) => r.dictionary_item_id === itemId
        && (r.rate_provider_id || null) === (key.rateProviderId || null)
        && (r.container_type_ref_id || null) === (key.containerTypeRefId || null)
        && (!r.effective_to || r.effective_to >= from))
      .sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1))
      .map((r) => ({ ...r })));
  jest.spyOn(repo, "setWindowEnd").mockImplementation(async (_c, id, to) => {
    const r = rows.find((x) => x.expense_rate_id === id);
    r.effective_to = to;
    return { ...r };
  });
  jest.spyOn(repo, "insert").mockImplementation(async (_c, data) => {
    const r = { expense_rate_id: `r${next++}`, ...data };
    rows.push(r);
    return { ...r };
  });
  jest.spyOn(repo, "update").mockImplementation(async (_c, id, fields) => {
    const r = rows.find((x) => x.expense_rate_id === id);
    Object.assign(r, fields);
    return { ...r };
  });
  jest.spyOn(repo, "get").mockImplementation(async (_c, id) => {
    const r = rows.find((x) => x.expense_rate_id === id);
    return r ? { ...r } : null;
  });
  jest.spyOn(repo, "remove").mockImplementation(async (_c, id) => {
    rows.splice(rows.findIndex((x) => x.expense_rate_id === id), 1);
  });
  jest.spyOn(repo, "closedBefore").mockImplementation(async (_c, rate, dayBefore) =>
    rows.find((r) => r.expense_rate_id !== rate.expense_rate_id
      && (r.rate_provider_id || null) === (rate.rate_provider_id || null)
      && (r.container_type_ref_id || null) === (rate.container_type_ref_id || null)
      && r.effective_to === dayBefore) || null);
  return rows;
}

const client = { query: jest.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  jest.restoreAllMocks();
  audit.mockClear();
  client.query.mockClear();
  jest.spyOn(currencyRepo, "getBaseCode").mockResolvedValue("XOF");
  jest.spyOn(providerRepo, "get").mockResolvedValue({ rate_provider_id: "p1", kind: "SHIPPING_LINE" });
});

describe("D1: correcting a rate", () => {
  test("saving again on the start day of today's rate replaces it, in the audit trail", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: TODAY }]);
    const out = await service.openSeries(client, ITEM, { rate: 1200, effective_from: TODAY });
    expect(out.replaced).toBe(true);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].rate)).toBe(1200);
    expect(out.before.rate).toBe(1000);

    await service.create(client, { dictionaryItemId: ITEM, rate: 1300, effectiveFrom: TODAY, actor: { user_id: "u1" } });
    expect(rows).toHaveLength(1);
    expect(audit).toHaveBeenLastCalledWith(client, expect.objectContaining({
      action: "expense_rate.replaced",
      before: expect.objectContaining({ rate: 1200 }),
      after: expect.objectContaining({ rate: 1300 }),
    }));
  });

  test("a rate in force since an earlier day is never replaced", async () => {
    fakeTable([{ rate: 1000, effective_from: "2026-01-01" }]);
    await expect(service.openSeries(client, ITEM, { rate: 1200, effective_from: "2026-01-01" }))
      .rejects.toMatchObject({ code: "RATE_IN_FORCE", status: 422, message: expect.stringContaining("01/01/2026") });
  });

  test("a rate set for later blocks an earlier one, and the refusal names its day and the way out", async () => {
    fakeTable([{ rate: 1000, effective_from: iso(30) }]);
    const day = iso(30).split("-").reverse().join("/");
    await expect(service.openSeries(client, ITEM, { rate: 1200, effective_from: TODAY }))
      .rejects.toMatchObject({ code: "LATER_RATE_SET", message: `A rate from ${day} is already set here. Withdraw it first, or start this rate after that day.` });
  });

  test("withdrawing a rate that has not started deletes it and re-opens the one it closed", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: "2026-01-01" }]);
    await service.openSeries(client, ITEM, { rate: 1500, effective_from: iso(10) });
    expect(rows.find((r) => r.expense_rate_id === "r1").effective_to).toBe(iso(9));
    const scheduled = rows.find((r) => r.expense_rate_id !== "r1");

    const out = await service.remove(client, { id: scheduled.expense_rate_id, actor: { user_id: "u1" } });
    expect(out).toEqual({ deleted: true, reopened: "r1" });
    expect(rows).toHaveLength(1);
    expect(rows[0].effective_to).toBeNull();
    expect(audit).toHaveBeenLastCalledWith(client, expect.objectContaining({ action: "expense_rate.withdrawn" }));
  });

  test("a rate that has started cannot be withdrawn", async () => {
    fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: TODAY }]);
    await expect(service.remove(client, { id: "r1" })).rejects.toMatchObject({ code: "RATE_STARTED", status: 422 });
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

describe("ER-02: one supersede path, no overlaps", () => {
  test("POST /expense-rates closes the open rate the day before, in the base currency", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: "2026-01-01" }]);
    const row = await service.create(client, { dictionaryItemId: ITEM, rate: 1100, effectiveFrom: "2026-06-01", actor: {} });
    expect(rows.find((r) => r.expense_rate_id === "r1").effective_to).toBe("2026-05-31");
    expect(row.currency).toBe("XOF");
    expect(audit).toHaveBeenLastCalledWith(client, expect.objectContaining({ action: "expense_rate.created" }));
  });

  test("a rate that ends after the new day is closed too, not only an open-ended one", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: "2026-01-01", effective_to: "2026-12-31" }]);
    await service.openSeries(client, ITEM, { rate: 1100, effective_from: "2026-06-01" });
    expect(rows.find((r) => r.expense_rate_id === "r1").effective_to).toBe("2026-05-31");
  });

  test("another carrier's series is not touched", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: "2026-01-01", rate_provider_id: "p2" }]);
    await service.openSeries(client, ITEM, { rate: 1100, effective_from: "2026-06-01", rate_provider_id: "p1" });
    expect(rows.find((r) => r.expense_rate_id === "r1").effective_to).toBeNull();
  });

  test("a rate's figure, window or scope is never edited in place; its note is", async () => {
    const rows = fakeTable([{ expense_rate_id: "r1", rate: 1000, effective_from: "2026-01-01" }]);
    await expect(service.update(client, { id: "r1", patch: { rate: 5 } })).rejects.toMatchObject({ code: "RATE_NOT_EDITABLE" });
    await expect(service.update(client, { id: "r1", patch: { effective_to: "2026-02-01" } })).rejects.toMatchObject({ code: "RATE_NOT_EDITABLE" });
    await service.update(client, { id: "r1", patch: { note: "per BL" } });
    expect(rows[0]).toMatchObject({ rate: 1000, note: "per BL" });
  });

  test("the AI's update_expense_rate sends the note and nothing else", async () => {
    const manifest = require("../../src/modules/master/expense_rate/expense_rate.ai");
    const write = manifest.writes.find((w) => w.key === "update_expense_rate");
    expect(write.schema.safeParse({ expense_rate_id: ITEM, note: "x", rate: 9 }).data).toEqual({ expense_rate_id: ITEM, note: "x" });
    const spy = jest.spyOn(service, "update").mockResolvedValue({});
    await write.service(client, { expense_rate_id: ITEM, note: "x" }, { user_id: "u1" });
    expect(spy).toHaveBeenCalledWith(client, { id: ITEM, patch: { note: "x" }, actor: { user_id: "u1" } });
    expect(manifest.writes.map((w) => w.key)).toContain("withdraw_expense_rate");
  });

  test("the grid's figure is the newest rate in force, as costing picks it", () => {
    const points = fdRules.rateTimeline([
      { expense_rate_id: "old", rate: 1000, effective_from: "2026-01-01" },
      { expense_rate_id: "new", rate: 1200, effective_from: "2026-03-01" },
      { expense_rate_id: "later", rate: 1500, effective_from: iso(40) },
    ]);
    expect(fdRules.currentPoint(points).expense_rate_id).toBe("new");
    expect(rules.pickRate(points, { date: TODAY }).expense_rate_id).toBe("new");
    expect(fdRules.upcomingPoint(points).expense_rate_id).toBe("later");
    expect(fdRules.upcomingPoint(points.slice(0, 2))).toBeNull();
  });
});

describe("ER-03 / D7: the import", () => {
  const ctx = {
    dictionaryItems: [{ dictionary_item_id: "d-1", code: "#D001", label_en: "Quay Fees", label_fr: "Frais de Quai" }],
    rateProviders: [],
    containerTypes: [],
    baseCurrency: "XOF",
  };

  test("reads the dictionary's label columns", async () => {
    const q = jest.fn(async () => ({ rows: [] }));
    await repo.listDictionaryItems({ query: q });
    expect(q.mock.calls[0][0]).toMatch(/label_en, label_fr/);
    expect(q.mock.calls[0][0]).not.toMatch(/name_en/);
    const lookups = rules.buildLookups(ctx);
    expect(lookups.dictionaryItems.get("frais de quai").dictionary_item_id).toBe("d-1");
  });

  test.each([
    ["an Excel date cell", new Date("2026-09-01T00:00:00Z")],
    ["the parser's ISO with a time", "2026-09-01T00:00:00.000Z"],
    ["a plain ISO day", "2026-09-01"],
    ["a day-first date", "01/09/2026"],
  ])("accepts %s", (_label, cell) => {
    const out = rules.validateImportRow({ dictionary_item: "Quay Fees", rate: 10, effective_from: cell }, rules.buildLookups(ctx), { baseCurrency: "XOF" });
    expect(out.valid).toBe(true);
    expect(out.data.effective_from).toBe("2026-09-01");
    expect(out.data.currency).toBe("XOF");
  });

  test("refuses a date that does not exist, in a sentence", () => {
    const out = rules.validateImportRow({ dictionary_item: "Quay Fees", rate: 10, effective_from: "31/02/2026" }, rules.buildLookups(ctx), { baseCurrency: "XOF" });
    expect(out.reasons).toEqual(["Effective from is not a date: type it as dd/mm/yyyy."]);
  });

  test("commits oldest first through the supersede, so a series' history loads without overlaps", async () => {
    const rows = fakeTable([]);
    jest.spyOn(repo, "listDictionaryItems").mockResolvedValue(ctx.dictionaryItems);
    jest.spyOn(repo, "listProviders").mockResolvedValue([]);
    jest.spyOn(repo, "listContainerTypes").mockResolvedValue([]);
    const out = await service.importCommit(client, {
      rows: [
        { row: 2, raw: { dictionary_item: "#D001", rate: 1200, effective_from: "01/03/2026" } },
        { row: 3, raw: { dictionary_item: "#D001", rate: 1000, effective_from: "01/01/2026" } },
      ],
      actor: {},
    });
    expect(out.summary).toEqual({ attempted: 2, created: 2, rejected: 0 });
    const byFrom = Object.fromEntries(rows.map((r) => [r.effective_from, r]));
    expect(byFrom["2026-01-01"].effective_to).toBe("2026-02-28");
    expect(byFrom["2026-03-01"].effective_to).toBeNull();
    expect(byFrom["2026-03-01"].currency).toBe("XOF");
  });
});

describe("D2: a deactivated carrier prices no new costing", () => {
  test("pickRate skips its rows and falls through to the carrier-free rate", () => {
    const rows = [
      { expense_rate_id: "carrier", rate_provider_id: "p1", provider_is_active: false, rate: 900, effective_from: "2026-01-01" },
      { expense_rate_id: "default", rate_provider_id: null, rate: 1000, effective_from: "2026-01-01" },
    ];
    expect(rules.pickRate(rows, { date: TODAY, rateProviderId: "p1" }).expense_rate_id).toBe("default");
    rows[0].provider_is_active = true;
    expect(rules.pickRate(rows, { date: TODAY, rateProviderId: "p1" }).expense_rate_id).toBe("carrier");
  });

  test("costing's rate read leaves an inactive carrier's rates out", async () => {
    const costingRepo = require("../../src/modules/costing/costing/costing.repo");
    const q = jest.fn(async () => ({ rows: [] }));
    await costingRepo.ratesForItems({ query: q }, [ITEM]);
    expect(q.mock.calls[0][0]).toMatch(/JOIN rate_provider rp/);
    expect(q.mock.calls[0][0]).toMatch(/er\.rate_provider_id IS NULL OR rp\.is_active IS NOT FALSE/);
  });

  test("the resolver's read carries the provider's state", async () => {
    const q = jest.fn(async () => ({ rows: [] }));
    await repo.forItem({ query: q }, ITEM);
    expect(q.mock.calls[0][0]).toMatch(/rp\.is_active AS provider_is_active/);
  });
});

describe("ER-09 and D1: the rate routes", () => {
  test("either grant reads the rate history; withdrawing is MOD-10 edit", () => {
    jest.isolateModules(() => {
      jest.doMock("../../src/middleware/rbac", () => ({
        requirePermission: (m, a) => Object.assign((_q, _s, n) => n(), { gate: [[m, a]] }),
        requireAnyPermission: (specs) => Object.assign((_q, _s, n) => n(), { gate: specs }),
      }));
      const { router } = require("../../src/modules/master/financial_dictionary/financial_dictionary.routes");
      const gate = (method, path) => {
        const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
        return layer && layer.route.stack.map((s) => s.handle.gate).find(Boolean);
      };
      expect(gate("get", "/:id/rate-history")).toEqual([["MOD-05", "view"], ["MOD-10", "view"]]);
      expect(gate("delete", "/:id/rates/:rateId")).toEqual([["MOD-10", "edit"]]);
      // The line itself, which Expense Rates fetches for a ?focus off the page.
      expect(gate("get", "/:id")).toEqual([["MOD-05", "view"], ["MOD-10", "view"]]);
    });
  });
});
