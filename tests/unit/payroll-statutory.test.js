"use strict";
/**
 * The payroll engine against the law and against the tax office's own figures.
 *
 * ── WHY THIS FILE EXISTS ───────────────────────────────────────────────────
 *
 * A payslip that is a franc wrong is wrong on every employee, every month, and
 * the tenant pays it back with penalties. "It looks right" is not a standard.
 * So the engine is checked against two things it did not write:
 *
 *   1. The DGI's « barème indicatif » of 6 Feb 2025 (impots.cm), every row up to
 *      the 750,000 CNPS ceiling: IRPP, CAC and RAV for 2,710 monthly gross
 *      salaries, and TDL at every band edge. tests/fixtures/dgi-bareme-2025.json
 *      is that table, transcribed and not edited.
 *
 *   2. Worked examples by hand from the articles themselves (CGI art. 29, 34, 69,
 *      71, 81, C 86 to C 88; Loi 77/10 art. 6; décret 94/197 art. 2), for what
 *      the table does not show: the CNPS ceiling, benefits in kind, allowances
 *      the law leaves out of a base, and what may be withheld for a debt.
 *
 * ── WHERE THE TABLE AND THE ENGINE DIFFER, AND WHY THAT IS ALLOWED ──────────
 *
 *   SIX ROWS BY ONE FRANC. The engine reproduces the DGI's algorithm exactly
 *   (41,667 monthly abatement, unrounded pension, annual tax rounded to the
 *   franc then divided by twelve, CAC a tenth of that twelfth). Six rows of the
 *   table are a franc higher than that algorithm gives, and no rounding rule
 *   that also fits the other 2,704 rows produces them; they are pinned below by
 *   salary, so a change that moves any OTHER row fails, and a change that
 *   happens to fix these fails too and asks for the list to be updated.
 *
 *   CFC. The table prints 1% of the gross to the franc. Loi 77/10 art. 6(3)
 *   says « la base de prélèvement est arrondie au millier de F CFA inférieur »,
 *   and the engine follows the statute (owner decision: the law wins).
 *
 *   ABOVE 750,000. The table deducts an UNCAPPED pension contribution in the
 *   IRPP base. Art. 34 deducts the contributions « versées », and nothing above
 *   the ceiling is versée. The engine follows the article (owner decision), so
 *   the rows above the ceiling are not in the fixture.
 */
const path = require("path");
const fs = require("fs");
const {
  computePayslip,
  ravFor,
  tdlFor,
  seizableCap,
  DEFAULTS,
} = require("../../src/modules/hr/payroll/payroll.rules");

const DGI = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "fixtures", "dgi-bareme-2025.json"), "utf8"),
);

/** The rows where the published table is one franc above its own algorithm. */
const IRPP_ONE_FRANC_HIGH = [703000, 713000, 723000, 733000, 743000];
const CAC_ONE_FRANC_HIGH = [728000];

const slip = (gross, opts = {}) => computePayslip({ base_salary: gross }, opts);

describe("the DGI table, row by row", () => {
  it("has the rows it claims to have", () => {
    // A transcription that silently lost half the table would pass everything below.
    expect(DGI.irpp.length).toBe(2710);
    expect(DGI.irpp[0][0]).toBe(62500);
    expect(DGI.irpp[DGI.irpp.length - 1][0]).toBe(750000);
  });

  it("matches IRPP on every row up to the CNPS ceiling", () => {
    const off = [];
    for (const [gross, irpp] of DGI.irpp) {
      const got = slip(gross).employee.irpp;
      if (got !== irpp) off.push([gross, irpp, got]);
    }
    // Exactly the named rows, each exactly one franc under the table.
    expect(off.map((r) => r[0]).sort((a, b) => a - b)).toEqual(IRPP_ONE_FRANC_HIGH);
    for (const [, want, got] of off) expect(want - got).toBe(1);
  });

  it("matches CAC on every row up to the CNPS ceiling", () => {
    const off = [];
    for (const [gross, , cac] of DGI.irpp) {
      const got = slip(gross).employee.cac;
      if (got !== cac) off.push([gross, cac, got]);
    }
    expect(off.map((r) => r[0])).toEqual(CAC_ONE_FRANC_HIGH);
    for (const [, want, got] of off) expect(want - got).toBe(1);
  });

  it("matches RAV on every row", () => {
    const off = DGI.irpp.filter(([gross, , , rav]) => slip(gross).employee.rav !== rav);
    expect(off).toEqual([]);
  });

  it("matches TDL at every band edge", () => {
    const off = DGI.tdl.filter(([base, tdl]) => tdlFor(base) !== tdl);
    expect(off).toEqual([]);
  });

  it("floors the CFC base to the thousand where the table does not (Loi 77/10 art. 6(3))", () => {
    // 86,750: the table prints 868 (1% of the gross); the statute's base is 86,000.
    const row = DGI.irpp.find(([g]) => g === 86750);
    expect(row[4]).toBe(868);
    expect(slip(86750).employee.cfc).toBe(860);
    // On a round thousand the two readings agree.
    expect(slip(500000).employee.cfc).toBe(5000);
  });
});

describe("a worked month: 500,000 base, nothing else", () => {
  const s = slip(500000);

  it("withholds what the articles say", () => {
    // CNPS: 4.2% of 500,000.
    expect(s.employee.cnps_pension).toBe(21000);
    // IRPP base: 500,000 - 30% (150,000) - 21,000 - 41,667 = 287,333 a month,
    // 3,447,996 a year. Scale: 200,000 + 150,000 + 25% of 447,996 = 461,999.
    // A twelfth is 38,499.92.
    expect(s.irpp_base).toBe(287333);
    expect(s.employee.irpp).toBe(38500);
    expect(s.employee.cac).toBe(3850);
    expect(s.employee.cfc).toBe(5000);
    // RAV: the 400,001 to 500,000 band. TDL: 27,000 a year for 300,001 to 500,000.
    expect(s.employee.rav).toBe(5850);
    expect(s.employee.tdl).toBe(2250);
    expect(s.total_employee_deductions).toBe(76450);
    expect(s.net_pay).toBe(423550);
  });

  it("charges the employer what the articles say", () => {
    expect(s.employer).toEqual({
      pension: 21000, // 4.2%
      family: 35000, // 7%
      injury: 8750, // 1.75%, the default risk group
      cfc: 7500, // 1.5%
      fne: 5000, // 1%
    });
    expect(s.employer_cost).toBe(500000 + 77250);
  });
});

describe("the CNPS ceiling (750,000)", () => {
  const s = slip(1000000);

  it("caps pension and family contributions, but not work injury", () => {
    expect(s.cnps_base).toBe(1000000);
    expect(s.cnps_base_capped).toBe(750000);
    expect(s.employee.cnps_pension).toBe(31500);
    expect(s.employer.pension).toBe(31500);
    expect(s.employer.family).toBe(52500);
    expect(s.employer.injury).toBe(17500); // 1.75% of the whole 1,000,000
  });

  it("deducts only the pension actually withheld from the IRPP base (art. 34)", () => {
    // 1,000,000 - 300,000 - 31,500 - 41,667 = 626,833 a month; 7,521,996 a year.
    // 850,000 + 35% of 2,521,996 = 1,732,698.6, rounded 1,732,699, a twelfth
    // 144,391.58.
    expect(s.irpp_base).toBe(626833);
    expect(s.employee.irpp).toBe(144392);
    expect(s.employee.cac).toBe(14439);
  });

  it("takes RAV and TDL from their top bands", () => {
    expect(s.employee.rav).toBe(12350); // 900,001 to 1,000,000
    expect(slip(1000001).employee.rav).toBe(13000);
    expect(s.employee.tdl).toBe(2500); // 30,000 a year
  });
});

describe("the thresholds", () => {
  it("withholds no IRPP below 62,000 gross (art. 81)", () => {
    const s = slip(61999);
    expect(s.employee.irpp).toBe(0);
    expect(s.employee.cac).toBe(0);
    expect(s.irpp_floor_applied).toBe(true);
    // CNPS is not an IRPP rule and still applies.
    expect(s.employee.cnps_pension).toBe(2604);
  });

  it("charges TDL from 62,000 inclusive, on the base salary (art. C 87)", () => {
    expect(tdlFor(61999)).toBe(0);
    expect(tdlFor(62000)).toBe(250);
    expect(tdlFor(75000)).toBe(250);
    expect(tdlFor(75001)).toBe(500);
    expect(tdlFor(500000)).toBe(2250);
    expect(tdlFor(500001)).toBe(2500);
  });

  it("reads TDL from the base salary, not the gross", () => {
    // A 60,000 base with a 40,000 bonus: 100,000 gross, but no TDL.
    const s = computePayslip({ base_salary: 60000 }, { earnings: [{ label: "Bonus", amount: 40000 }] });
    expect(s.gross).toBe(100000);
    expect(s.employee.tdl).toBe(0);
    expect(s.employee.rav).toBe(750); // RAV IS on the gross
  });

  it("puts RAV band edges where Ordonnance 89/004 puts them", () => {
    expect(ravFor(50000)).toBe(0);
    expect(ravFor(50001)).toBe(750);
    expect(ravFor(100000)).toBe(750);
    expect(ravFor(100001)).toBe(1950);
    expect(ravFor(0)).toBe(0);
  });
});

describe("the professional expenses cap (art. 34 al. 2)", () => {
  it("is off by default, as the Minister's letter of 12 Jan 2024 asks", () => {
    expect(DEFAULTS.apply_frais_pro_cap).toBe(false);
    expect(slip(2000000).frais_pro).toBe(600000);
  });

  it("caps the 30% at 400,000 a month when switched on", () => {
    const off = slip(2000000);
    const on = slip(2000000, { config: { apply_frais_pro_cap: true } });
    expect(on.frais_pro).toBe(400000);
    // 200,000 more in the base at 35%: 70,000 more tax.
    expect(on.employee.irpp - off.employee.irpp).toBe(70000);
    // Below the cap it changes nothing.
    expect(slip(500000, { config: { apply_frais_pro_cap: true } }).employee.irpp).toBe(38500);
  });
});

describe("what each base contains", () => {
  it("taxes a benefit in kind but does not pay it", () => {
    const s = computePayslip({ base_salary: 400000 }, {
      earnings: [{ label: "Housing", amount: 60000, kind: "BENEFIT_IN_KIND", cash: false }],
    });
    expect(s.gross).toBe(400000);
    expect(s.taxable_gross).toBe(460000);
    expect(s.cnps_base).toBe(460000);
    expect(s.benefits_in_kind).toHaveLength(1);
    // The employer CFC and FNE base is all pay including benefits in kind.
    expect(s.employer_base).toBe(460000);
    // And the net is computed on the cash: the house is not handed over in francs.
    expect(s.net_pay).toBe(400000 - s.total_employee_deductions);
  });

  it("pays a transport allowance flagged out of tax and CNPS without taxing it", () => {
    const plain = slip(300000);
    const s = computePayslip({ base_salary: 300000 }, {
      earnings: [{ label: "Transport", amount: 25000, taxable: false, cnps: false }],
    });
    expect(s.gross).toBe(325000);
    expect(s.taxable_gross).toBe(300000);
    expect(s.cnps_base).toBe(300000);
    expect(s.employee).toEqual(plain.employee);
    expect(s.net_pay).toBe(plain.net_pay + 25000);
  });

  it("takes time not worked off every base", () => {
    const s = slip(300000, { absence_deduction: 30000 });
    expect(s.gross).toBe(270000);
    expect(s.taxable_gross).toBe(270000);
    expect(s.cnps_base).toBe(270000);
    expect(s.employee.cnps_pension).toBe(11340);
  });

  it("never pays less than nothing when a month is mostly in kind", () => {
    const s = computePayslip({ base_salary: 0 }, {
      base: 20000,
      earnings: [{ label: "Vehicle", amount: 400000, cash: false }],
    });
    expect(s.net_pay).toBe(0);
    expect(s.withholding_shortfall).toBeGreaterThan(0);
  });
});

describe("what may be withheld for a debt (décret 94/197 art. 2)", () => {
  it("applies the six brackets to each slice of the monthly pay", () => {
    expect(seizableCap(18750)).toBe(1875); // 1/10
    expect(seizableCap(37500)).toBe(1875 + 3750); // 1/5
    expect(seizableCap(75000)).toBe(5625 + 9375); // 1/4
    expect(seizableCap(112500)).toBe(15000 + 12500); // 1/3
    expect(seizableCap(142500)).toBe(27500 + 15000); // 1/2
    // At and above 142,500 the cap is the pay less the first 100,000.
    expect(seizableCap(142500)).toBe(142500 - 100000);
    expect(seizableCap(423550)).toBe(323550);
    expect(seizableCap(0)).toBe(0);
  });

  it("caps an advance at the legal share and says why", () => {
    const s = slip(500000, { post_tax_deductions: [{ label: "Advance", amount: 400000, kind: "ADVANCE" }] });
    expect(s.seizable_cap).toBe(323550);
    expect(s.post_tax_deductions[0]).toMatchObject({ amount: 323550, requested: 400000, limited_by: "LEGAL_CAP" });
    expect(s.net_pay).toBe(100000);
  });

  it("shares the cap across every capped deduction in the order given", () => {
    const s = slip(500000, {
      post_tax_deductions: [
        { label: "Garnishment", amount: 300000, kind: "GARNISHMENT" },
        { label: "Damage", amount: 50000, kind: "DAMAGE" },
      ],
    });
    expect(s.post_tax_deductions.map((d) => d.amount)).toEqual([300000, 23550]);
    expect(s.post_tax_deductions[1].limited_by).toBe("LEGAL_CAP");
  });

  it("settles an acompte on pay already earned in full, outside the cap (art. 75)", () => {
    const s = slip(500000, {
      post_tax_deductions: [
        { label: "Acompte", amount: 200000, kind: "ACOMPTE", capped: false },
        { label: "Advance", amount: 400000, kind: "ADVANCE" },
      ],
    });
    expect(s.post_tax_deductions[0]).toMatchObject({ amount: 200000, limited_by: null });
    // The advance gets what the net has left: the cap is 323,550, the net 223,550.
    expect(s.post_tax_deductions[1]).toMatchObject({ amount: 223550, limited_by: "NET" });
    expect(s.net_pay).toBe(0);
  });

  it("leaves expense allowances out of the seizable pay", () => {
    const s = computePayslip({ base_salary: 500000 }, {
      earnings: [{ label: "Transport", amount: 30000, taxable: false, cnps: false }],
    });
    expect(s.seizable_base).toBe(s.net_before_recovery - 30000);
  });
});

describe("rounding", () => {
  it("rounds half up after clearing binary noise", () => {
    // 4.2% of 327,750 is 13,765.5 and must print as 13,766.
    expect(slip(327750).employee.cnps_pension).toBe(13766);
  });

  it("makes every printed total the sum of its printed lines", () => {
    for (const g of [83417, 250001, 749999, 1234567]) {
      const s = slip(g);
      const e = s.employee;
      expect(s.total_employee_deductions).toBe(e.cnps_pension + e.irpp + e.cac + e.cfc + e.rav + e.tdl);
      expect(s.net_pay).toBe(s.gross - s.total_employee_deductions);
      for (const v of Object.values(e)) expect(Number.isInteger(v)).toBe(true);
    }
  });
});
