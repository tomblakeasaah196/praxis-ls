"use strict";
/**
 * RAV and TDL are rates a Finance Law can change from the Tax screen (PAY-06).
 *
 * Until 10/12/2026 their amounts lived only in `payroll.rules.DEFAULTS`, so a
 * new law meant a developer. Seed 909994 makes them dated tax codes, the payroll
 * engine reads them like the others, and a change to any payroll code
 * recomputes the COMPUTED runs it reaches (owner: "Recompute automatically").
 *
 * Pinned here:
 *   1. the seeded tables are the SAME figures as DEFAULTS (nothing moves today);
 *   2. a superseded table is what the payslip charges, in the unit it was
 *      entered in;
 *   3. a table the engine could not read is refused on save, in words, rather
 *      than saved and silently ignored;
 *   4. a payroll code change recomputes the runs it reaches, and a run that
 *      cannot be recomputed is named with its reason and rolled back alone.
 */
const fs = require("fs");
const path = require("path");

const rates = require("../../src/services/accounting/payroll-rates");
const { DEFAULTS, ravFor, tdlFor } = require("../../src/modules/hr/payroll/payroll.rules");
const { assertAmountBands } = require("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.rules");

const SEED = fs.readFileSync(path.join(__dirname, "../../migrations/seeds/909994_seed_payroll_rav_tdl.sql"), "utf8");

/** The brackets JSON the seed stores for a code. */
function seeded(code) {
  const m = SEED.match(new RegExp(`\\('${code}', '[a-z_]+',\\s*'([^']+)'`));
  if (!m) throw new Error(`no ${code} row in the seed`);
  return JSON.parse(m[1]);
}

/** DEFAULTS bands with JSON's view of Infinity, for comparison. */
const finite = (bands) => bands.map((b) => ({ ...b, upTo: Number.isFinite(b.upTo) ? b.upTo : Infinity }));

describe("the seeded RAV and TDL codes are today's figures", () => {
  test("RAV: the same monthly amounts by band of gross", () => {
    const patch = rates.mergeRates([{ code: "RAV", rate_percent: null, brackets: seeded("RAV") }]);
    expect(patch.rav_bands).toEqual(finite(DEFAULTS.rav_bands));
  });

  test("TDL: the same annual amounts by band of base salary, and the same floor", () => {
    const patch = rates.mergeRates([{ code: "TDL", rate_percent: null, brackets: seeded("TDL") }]);
    expect(patch.tdl_bands).toEqual(finite(DEFAULTS.tdl_bands));
    expect(patch.tdl_floor).toBe(DEFAULTS.tdl_floor);
  });

  test("so a payslip computed with them charges what it charged before", () => {
    const cfg = { ...DEFAULTS, ...rates.mergeRates([
      { code: "RAV", brackets: seeded("RAV") },
      { code: "TDL", brackets: seeded("TDL") },
    ]) };
    for (const pay of [40000, 62000, 150000, 480000, 1200000]) {
      expect(ravFor(pay, cfg)).toBe(ravFor(pay, DEFAULTS));
      expect(tdlFor(pay, cfg)).toBe(tdlFor(pay, DEFAULTS));
    }
  });

  test("the seed posts both sides, Dr 422 Cr 4471, where payroll.posting puts them", () => {
    expect(SEED).toMatch(/'422', '4471'/);
    expect(SEED).toMatch(/DATE '2026-01-01'/);
  });
});

describe("a superseded table is what the payslip charges", () => {
  // An invented law, for the arithmetic only: no 2027 figures are entered.
  const newRav = {
    amount_bands: [{ upto: 100000, amount: 1000 }, { above: 100000, amount: 2000 }],
    amount_period: "month",
  };

  test("RAV from the tax code wins over DEFAULTS", () => {
    const cfg = { ...DEFAULTS, ...rates.mergeRates([{ code: "RAV", brackets: newRav }]) };
    expect(ravFor(90000, cfg)).toBe(1000);
    expect(ravFor(250000, cfg)).toBe(2000);
  });

  test("TDL entered per month is turned into the annual amount the engine divides", () => {
    const patch = rates.mergeRates([{
      code: "TDL",
      brackets: { amount_bands: [{ upto: 100000, amount: 250 }, { above: 100000, amount: 500 }], amount_period: "month", floor: 50000 },
    }]);
    expect(patch.tdl_bands).toEqual([{ upTo: 100000, annual: 3000 }, { upTo: Infinity, annual: 6000 }]);
    expect(patch.tdl_floor).toBe(50000);
    const cfg = { ...DEFAULTS, ...patch };
    expect(tdlFor(80000, cfg)).toBe(250);
    expect(tdlFor(40000, cfg)).toBe(0);
  });

  test("a table it cannot read is left out, so DEFAULTS stand rather than a wrong amount", () => {
    expect(rates.mergeRates([{ code: "RAV", brackets: { amount_bands: [{ upto: 1000, amount: 5 }] } }])).toEqual({});
    expect(rates.mergeRates([{ code: "RAV", brackets: { amount_bands: [{ upto: 1000, amount: null }, { above: 1000, amount: 5 }] } }])).toEqual({});
    expect(rates.mergeRates([{ code: "RAV", brackets: null }])).toEqual({});
  });

  test("an override that contradicts a band table is reported, as for the IRPP scale", () => {
    const tax = rates.mergeRates([{ code: "RAV", brackets: newRav }]);
    const out = rates.disagreements(tax, { rav_bands: DEFAULTS.rav_bands });
    expect(out.map((d) => d.key)).toEqual(["rav_bands"]);
  });
});

describe("a band table the engine would ignore is refused on save", () => {
  const refused = (brackets) => {
    try {
      assertAmountBands(brackets);
    } catch (e) {
      return e;
    }
    return null;
  };

  test("the seeded tables pass, and a code with no table is not checked", () => {
    expect(assertAmountBands(seeded("RAV"))).toBe(true);
    expect(assertAmountBands(seeded("TDL"))).toBe(true);
    expect(assertAmountBands(null)).toBe(true);
    expect(assertAmountBands({ cap_xaf: 750000 })).toBe(true);
  });

  test.each([
    [{ amount_bands: [] }, "The table of amounts by band is empty."],
    [{ amount_bands: [{ upto: 1000, amount: 5 }] }, "The table needs one top band, for everything above the last limit."],
    [{ amount_bands: [{ upto: 1000, amount: 5 }, { upto: 900, amount: 6 }, { above: 1000, amount: 7 }] }, "Each band's upper limit must be higher than the one before it."],
    [{ amount_bands: [{ upto: 1000 }, { above: 1000, amount: 7 }] }, "Every band needs an amount of 0 or more."],
    [{ amount_bands: [{ upto: 1000, amount: 1 }, { above: 1000, amount: 7 }], amount_period: "week" }, "The amounts are either per month or per year."],
  ])("%j", (brackets, words) => {
    const e = refused(brackets);
    expect(e).not.toBeNull();
    expect(e.code).toBe("BAD_BANDS");
    expect(e.message).toBe(words);
    expect(e.message).not.toMatch(/[—–]|--/);
  });
});

describe("a payroll code change recomputes the runs it reaches", () => {
  beforeEach(() => jest.resetModules());

  /** A connection that records statements; `failOn` makes one throw. */
  function fakeClient({ inTx = true } = {}) {
    const sql = [];
    return {
      sql,
      query: jest.fn(async (text) => {
        sql.push(String(text).trim().split(/\s+/).slice(0, 3).join(" "));
        if (/^SAVEPOINT/.test(text) && !inTx) {
          const e = new Error("SAVEPOINT can only be used in transaction blocks");
          e.code = "25P01";
          throw e;
        }
        return { rows: [] };
      }),
    };
  }

  test("each COMPUTED run is recomputed; one that fails is named and rolled back alone", async () => {
    jest.doMock("../../src/modules/hr/payroll/payroll.repo", () => ({
      computedRunsFrom: jest.fn(async () => [
        { payroll_run_id: "r-jan", period_code: "2027-01" },
        { payroll_run_id: "r-feb", period_code: "2027-02" },
      ]),
      // January is computable as far as this test cares; February is not there.
      findRunForUpdate: jest.fn(async (_c, id) => (id === "r-jan" ? { payroll_run_id: id, status: "SUBMITTED" } : null)),
    }));
    const payroll = require("../../src/modules/hr/payroll/payroll.service");
    const client = fakeClient();
    const out = await payroll.recomputeForRateChange(client, { from: "2027-01-01", actor: { user_id: "u1" } });
    expect(out.recomputed).toEqual([]);
    expect(out.failed).toEqual([
      { payroll_run_id: "r-jan", period_code: "2027-01", reason: "Cannot recompute a SUBMITTED run" },
      { payroll_run_id: "r-feb", period_code: "2027-02", reason: "Payroll run not found" },
    ]);
    // Each failure rolled back to its own savepoint, not the caller's transaction.
    expect(client.sql.filter((s) => s.startsWith("ROLLBACK TO SAVEPOINT"))).toHaveLength(2);
    expect(client.sql).not.toContain("ROLLBACK");
  });

  test("a supersede of a PAYROLL code reports the recompute with the new row", async () => {
    const recompute = jest.fn(async () => ({ recomputed: [{ payroll_run_id: "r-jan", period_code: "2027-01" }], failed: [] }));
    jest.doMock("../../src/modules/hr/payroll/payroll.service", () => ({ recomputeForRateChange: recompute }));
    jest.doMock("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.repo", () => ({
      getJur: jest.fn(async () => ({ jurisdiction_id: "j1" })),
      codesByKey: jest.fn(async () => [{ tax_code_id: "old", effective_to: null }]),
      updateCode: jest.fn(async () => ({})),
      postableAccountCodes: jest.fn(async () => new Set(["422", "4471"])),
      insertCode: jest.fn(async (_c, row) => ({ tax_code_id: "new", ...row })),
    }));
    jest.doMock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));
    const svc = require("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.service");
    const row = await svc.supersedeCode(fakeClient({ inTx: false }), {
      jurisdictionId: "j1", code: "RAV", effectiveFrom: "2027-01-01",
      newRow: { kind: "PAYROLL", brackets: seeded("RAV"), postsDebitAccount: "422", postsCreditAccount: "4471" },
      actor: { user_id: "u1" },
    });
    expect(recompute).toHaveBeenCalledWith(expect.anything(), { from: "2027-01-01", actor: { user_id: "u1" } });
    expect(row.payroll_recompute.recomputed).toHaveLength(1);
  });

  test("a VAT code change recomputes nothing", async () => {
    const recompute = jest.fn();
    jest.doMock("../../src/modules/hr/payroll/payroll.service", () => ({ recomputeForRateChange: recompute }));
    jest.doMock("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.repo", () => ({
      getJur: jest.fn(async () => ({ jurisdiction_id: "j1" })),
      postableAccountCodes: jest.fn(async () => new Set(["4111", "4432"])),
      insertCode: jest.fn(async (_c, row) => ({ tax_code_id: "new", ...row })),
    }));
    jest.doMock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn() }));
    const svc = require("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.service");
    const row = await svc.addCode(fakeClient({ inTx: false }), {
      jurisdictionId: "j1", code: "TVA_X", kind: "VAT", ratePercent: 19.25,
      postsDebitAccount: "4111", postsCreditAccount: "4432", effectiveFrom: "2027-01-01",
    });
    expect(recompute).not.toHaveBeenCalled();
    expect(row.payroll_recompute).toBeUndefined();
  });

  test("the bad table is refused before anything is written", async () => {
    const insertCode = jest.fn();
    jest.doMock("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.repo", () => ({
      getJur: jest.fn(async () => ({ jurisdiction_id: "j1" })),
      codesByKey: jest.fn(async () => []),
      postableAccountCodes: jest.fn(async () => new Set(["422", "4471"])),
      insertCode,
    }));
    const svc = require("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.service");
    await expect(svc.supersedeCode(fakeClient({ inTx: false }), {
      jurisdictionId: "j1", code: "TDL", effectiveFrom: "2027-01-01",
      newRow: { kind: "PAYROLL", brackets: { amount_bands: [{ upto: 1000, amount: 5 }] }, postsDebitAccount: "422", postsCreditAccount: "4471" },
    })).rejects.toMatchObject({ code: "BAD_BANDS" });
    expect(insertCode).not.toHaveBeenCalled();
  });
});
