"use strict";
/**
 * A figure of the books says whose books it is of, and for which days
 * (services/ai/figures-cover.js). Asked for one company's December, the
 * assistant gave every company's, all years together, and nothing in the answer
 * told the two apart (31/12/2026).
 */
jest.mock("../../src/modules/vault/report/report.service", () => ({
  ...jest.requireActual("../../src/modules/vault/report/report.service"),
  run: jest.fn(async (_c, { reportKey, params }) => ({ report_key: reportKey, params, data: { result: 7 } })),
}));

const report = require("../../src/modules/vault/report/report.service");
const { coverOf, withCover } = require("../../src/services/ai/figures-cover");
const { buildExecutorMap } = require("../../src/services/ai/action-registrar");

const ONE = "11111111-1111-4111-8111-111111111111";
const TWO = "22222222-2222-4222-8222-222222222222";
const NOBODY = "99999999-9999-4999-8999-999999999999";
const withCompanies = (...names) => ({ query: jest.fn(async () => ({ rows: names.map((legal_name, i) => ({ entity_id: [ONE, TWO][i] || `x-${i}`, legal_name })) })) });
const two = withCompanies("Alpha SARL", "Beta SA");

describe("what a figure covers", () => {
  it("one company, by name, and the days asked for", async () => {
    expect(await coverOf(two, { entity_id: TWO, from: "2026-12-01", to: "2026-12-31" })).toBe("Beta SA, from 2026-12-01 to 2026-12-31");
    expect(await coverOf(two, { entity_id: ONE.toUpperCase(), as_of: "2026-12-31" })).toBe("Alpha SARL, as of 2026-12-31");
    expect(await coverOf(two, { entity_id: ONE, from: "2026-12-05", to: "2026-12-05" })).toBe("Alpha SARL, on 2026-12-05");
  });

  it("with none named, all of them together, and every date", async () => {
    expect(await coverOf(two, {})).toBe("all 2 companies together (Alpha SARL, Beta SA), every date in the books");
    expect(await coverOf(two, { from: "2026-01-01" })).toMatch(/, from 2026-01-01 on$/);
    expect(await coverOf(two, { to: "2026-01-31" })).toMatch(/, up to 2026-01-31$/);
    expect(await coverOf(withCompanies(...Array.from({ length: 11 }, (_, i) => `C${i + 1}`)), {})).toMatch(/^all 11 companies together \(C1, .*C8, and more\)/);
  });

  it("the only company there is, by its name", async () => {
    expect(await coverOf(withCompanies("Alpha SARL"), {})).toBe("Alpha SARL, every date in the books");
  });

  it("a company nobody has is refused, not answered with zeros", async () => {
    const read = jest.fn();
    await expect(withCover(read)(two, { entity_id: NOBODY })).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(read).not.toHaveBeenCalled();
  });

  it("is said beside the figure, which is asked for as its page asks", async () => {
    const read = jest.fn(async () => ({ result: 700 }));
    expect(await withCover(read)(two, { entity_id: ONE, from: "2026-12-01" })).toEqual({ covers: "Alpha SARL, from 2026-12-01 on", result: 700 });
    expect(read).toHaveBeenCalledWith(two, { entityId: ONE, from: "2026-12-01", to: undefined });
  });
});

describe("the assistant's reports", () => {
  const run = (payload) => buildExecutorMap().run_report({ client: two, user: { user_id: "me" }, payload });
  beforeEach(() => report.run.mockClear());

  it("are run with the names they read, and say whose figures they hold", async () => {
    const { data } = await run({ report_key: "income_statement", entity_id: ONE, from: "2026-12-01", to: "2026-12-31" });
    expect(report.run).toHaveBeenCalledWith(two, { reportKey: "income_statement", params: { entityId: ONE, from: "2026-12-01", to: "2026-12-31" } });
    expect(data.covers).toBe("Alpha SARL, from 2026-12-01 to 2026-12-31");
    expect((await run({ report_key: "consolidated_balance_sheet", entity_id: ONE })).data.covers).toBe("Alpha SARL, every date in the books (with the companies it consolidates)");
    expect((await run({ report_key: "cash_position" })).data.covers).toBe("all 2 companies together (Alpha SARL, Beta SA), as of today");
    await run({ report_key: "receivables_ageing", client_id: TWO, as_of: "2026-12-31" });
    expect(report.run).toHaveBeenLastCalledWith(two, { reportKey: "receivables_ageing", params: { clientId: TWO, asOf: "2026-12-31" } });
  });

  it("refuse what they have no use for, rather than answer for everybody", async () => {
    await expect(run({ report_key: "receivables_ageing", entity_id: ONE })).rejects.toMatchObject({ code: "NOT_TAKEN" });
    await expect(run({ report_key: "dossier_margin_portfolio", client_id: TWO })).rejects.toMatchObject({ code: "NOT_TAKEN" });
    await expect(run({ report_key: "cash_position", from: "2026-12-01" })).rejects.toMatchObject({ code: "NOT_TAKEN" });
    await expect(run({ report_key: "dossier_360" })).rejects.toMatchObject({ code: "WHICH_ONE" });
    expect(report.run).not.toHaveBeenCalled();
  });

  it("each says what it takes, by a name run_report is asked with, so a new one cannot be asked in silence", () => {
    const { schema } = require("../../src/modules/vault/report/report.ai").reads.find((r) => r.key === "run_report");
    expect(report.catalogue().length).toBeGreaterThan(10);
    for (const { report_key: key, takes } of report.catalogue()) {
      expect([key, Array.isArray(takes)]).toEqual([key, true]);
      expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining(takes));
    }
  });
});
