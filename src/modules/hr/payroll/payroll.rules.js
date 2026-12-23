/**
 * Payroll computation engine (MOD-17): pure, deterministic, no I/O.
 *
 * Cameroon payroll turns one month of pay into employee withholdings and
 * employer charges. Every rate below is a DEFAULT: the effective-dated tax codes
 * (Master data › Tax) and the entity's own `payroll_config` layer over it
 * (payroll.service.compute). Payslips stay labelled as computed figures until an
 * expert-comptable has validated the tenant's set-up (KB §9).
 *
 * ── THE SOURCES, AND WHERE THEY WERE READ ──────────────────────────────────
 *
 * Read in the DGI's own editions of the Code Général des Impôts (impots.cm,
 * CGI 2024 and CGI 2026 FR), the DGI "barème indicatif" tables of 6 Feb 2025
 * (IRPP and TDL), and the CNPS rates of décret 2016/072 (secondary sources: the
 * CNPS site was unreachable when this was written). Each block below names its
 * article. The figures were checked against the DGI table row by row in
 * tests/unit/payroll-statutory.test.js; change a rate here and that file fails.
 *
 * ── WHOLE FRANCS ───────────────────────────────────────────────────────────
 *
 * XAF has no minor unit in use (ISO 4217 exponent 0) and the DGI tables, the
 * CNPS declaration and every printed payslip are in whole francs. Each line is
 * rounded to the franc once, where it is computed, and totals are sums of the
 * rounded lines, so the payslip always adds up to the figure it prints.
 *
 * ── GROSS VERSUS NET, AND WHY IT IS NOT A PRESENTATION CHOICE (0698) ───────
 *
 *   OFF GROSS: absence, unjustified lateness, unpaid leave. The employee did not
 *   work that time and did not earn it, so CNPS and IRPP are computed on the
 *   smaller figure.
 *
 *   OFF NET: recovering an advance, a loan, a court garnishment, a deduction the
 *   employee assigned. They earned the full salary and were taxed on it; taking
 *   it off gross would hand them a tax rebate for owing money.
 */
"use strict";

const DEFAULTS = {
  /* ── CNPS (décret 2016/072, secondary sources) ───────────────────────────
   * Pension, invalidity and death: 4.2% employee + 4.2% employer. Family
   * allowances: 7% employer (5.65% agriculture, 3.7% private education: an
   * entity override). Both on the contributory pay up to 750,000 a month.
   * Work injury: employer only, 1.75% / 2.5% / 5% by risk group, on the whole
   * contributory pay with no ceiling. */
  cnps_pension_rate: 0.042,
  cnps_ceiling: 750000,
  cnps_family_rate: 0.07,
  cnps_injury_rate_default: 0.0175,

  /* ── CFC, Crédit Foncier du Cameroun (Loi 77/10 as amended by Loi 90/050) ─
   * Art. 6: 1% employee, 1.5% employer. Art. 4: the employee base is the
   * taxable gross; the employer base is all pay including benefits in kind at
   * their real amount. Art. 6(3): « La base de prélèvement est arrondie au
   * millier de F CFA inférieur ». */
  cfc_employee_rate: 0.01,
  cfc_employer_rate: 0.015,
  cfc_base_rounding: 1000,

  /* ── FNE (Loi 90/050 art. 3 and 6) ─────────────────────────────────────────
   * Employer only, 1%. Art. 16 applies the CFC rules mutatis mutandis, so the
   * base and its rounding are the CFC employer's. There is no employee FNE,
   * whatever the column headings of the DGI's indicative table say. */
  fne_rate: 0.01,

  /* ── IRPP on salaries (CGI art. 29, 34, 69, 71, 81) ────────────────────────
   * Art. 34: « en déduisant du montant brut ... les frais professionnels
   * calculés forfaitairement au taux de 30 %, ainsi que les cotisations versées
   * ... (CNPS) au titre de la retraite obligatoire ». The 30% is taken on the
   * GROSS and the pension contribution actually withheld (so on the ceiling) is
   * then deducted in full. Art. 29: a 500,000 annual abatement. Art. 69: the
   * annual scale. Art. 71: CAC, 10% of the tax.
   *
   * Art. 34 al. 2 (LF 2024) caps the 30% at 4,800,000 a year. The Minister of
   * Finance asked employers on 12 Jan 2024 to defer it « en attendant les
   * précisions ultérieures » and the DGI's Feb 2025 table does not apply it, so
   * it is OFF by default and one switch turns it on. */
  frais_pro_rate: 0.30,
  frais_pro_annual_cap: 4800000,
  apply_frais_pro_cap: false,
  // Art. 29: 500,000 a year. The DGI's note applies it as « 41 667 » a month,
  // and its Feb 2025 table is computed on exactly that figure: on the exact
  // twelfth (41,666.67) 222 of its rows come out a franc off.
  monthly_abatement: 41667,
  cac_rate: 0.10,
  // Art. 81 al. 2: « les employeurs sont dispensés de l'exécution des retenues
  // sur les salaires de leurs employés percevant moins de 62 000 F CFA brut ».
  irpp_withholding_floor: 62000,
  irpp_brackets: [
    { upTo: 2000000, rate: 0.10 },
    { upTo: 3000000, rate: 0.15 },
    { upTo: 5000000, rate: 0.25 },
    { upTo: Infinity, rate: 0.35 },
  ],

  /* ── RAV, redevance audiovisuelle (Ordonnance 89/004 art. 3, CGI annex) ────
   * « La base de calcul ... est constituée par le montant brut des salaires
   * perçus. » Fixed monthly amounts by band of monthly gross. */
  rav_bands: [
    { upTo: 50000, amount: 0 },
    { upTo: 100000, amount: 750 },
    { upTo: 200000, amount: 1950 },
    { upTo: 300000, amount: 3250 },
    { upTo: 400000, amount: 4550 },
    { upTo: 500000, amount: 5850 },
    { upTo: 600000, amount: 7150 },
    { upTo: 700000, amount: 8450 },
    { upTo: 800000, amount: 9750 },
    { upTo: 900000, amount: 11050 },
    { upTo: 1000000, amount: 12350 },
    { upTo: Infinity, amount: 13000 },
  ],

  /* ── TDL, taxe de développement local (CGI art. C 86 to C 88, 2026) ────────
   * On the MONTHLY BASE SALARY, not the gross. The bands are monthly salary,
   * the amounts annual, withheld as 1/12 with the IRPP. Nothing below 62,000;
   * 62,000 itself is in the first band (« compris entre 62 000 et 75 000 »). */
  tdl_floor: 62000,
  tdl_bands: [
    { upTo: 75000, annual: 3000 },
    { upTo: 100000, annual: 6000 },
    { upTo: 125000, annual: 9000 },
    { upTo: 150000, annual: 12000 },
    { upTo: 200000, annual: 15000 },
    { upTo: 250000, annual: 18000 },
    { upTo: 300000, annual: 24000 },
    { upTo: 500000, annual: 27000 },
    { upTo: Infinity, annual: 30000 },
  ],

  /* ── What may be withheld for debts (Code du travail art. 75 and 76, décret
   * 94/197/PM art. 2) ───────────────────────────────────────────────────────
   * Advances, loans, assigned deductions and court garnishments together may
   * not exceed this share of each monthly slice of the seizable pay. At and
   * above 142,500 the cap is the pay less 100,000: the first 100,000 is always
   * the employee's. Mandatory levies are not in it; `acomptes` on pay already
   * earned are not advances (art. 75(2)) and are settled in full. */
  seizable_bands: [
    { upTo: 18750, share: 0.1 },
    { upTo: 37500, share: 0.2 },
    { upTo: 75000, share: 0.25 },
    { upTo: 112500, share: 1 / 3 },
    { upTo: 142500, share: 0.5 },
    { upTo: Infinity, share: 1 },
  ],
};

/**
 * To the franc, half up. Binary noise is cleared first: 0.1 and 0.35 are not
 * exact in floating point, so a true x.5 can arrive as x.4999999 and a bare
 * Math.round would give back a franc the DGI table takes.
 */
const round = (n) => {
  const x = Number(n) || 0;
  return Math.abs(x) < 1e9 ? Math.round(Math.round(x * 1e6) / 1e6) : Math.round(x);
};
const num = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);

/**
 * A band ceiling that survived a JSON round-trip. `Infinity` serialises to
 * `null` in `config_snapshot`; read naively, `null` is 0 and the top band
 * vanishes. Missing, null or non-finite all mean "unbounded".
 */
const ceilingOf = (b) =>
  b.upTo === null || b.upTo === undefined || !Number.isFinite(Number(b.upTo)) ? Infinity : Number(b.upTo);

/** Progressive tax over ordered brackets [{upTo, rate}] (cumulative ceilings). */
function progressive(base, brackets) {
  let tax = 0;
  let lower = 0;
  for (const b of brackets) {
    if (base <= lower) break;
    const ceiling = ceilingOf(b);
    const slice = Math.min(base, ceiling) - lower;
    if (slice > 0) tax += slice * b.rate;
    lower = ceiling;
  }
  return tax;
}

/** The fixed amount of the first band whose ceiling the value does not exceed. */
function band(value, bands, key) {
  for (const b of bands) if (value <= ceilingOf(b)) return num(b[key]);
  return 0;
}

/** RAV for a monthly gross. */
const ravFor = (gross, c = DEFAULTS) => (gross > 0 ? round(band(gross, c.rav_bands || DEFAULTS.rav_bands, "amount")) : 0);

/** Monthly TDL for a monthly BASE salary: the annual amount over twelve. */
function tdlFor(baseSalary, c = DEFAULTS) {
  const floor = c.tdl_floor ?? DEFAULTS.tdl_floor;
  if (!(baseSalary >= floor)) return 0;
  return round(band(baseSalary, c.tdl_bands || DEFAULTS.tdl_bands, "annual") / 12);
}

/** The most that may be withheld for debts this month (décret 94/197 art. 2). */
function seizableCap(pay, c = DEFAULTS) {
  return round(progressive(Math.max(0, pay), (c.seizable_bands || DEFAULTS.seizable_bands).map((b) => ({ upTo: b.upTo, rate: b.share }))));
}

/** A base rounded down to the configured step (CFC art. 6(3)). */
const floorTo = (value, step) => (step > 1 ? Math.floor(value / step) * step : value);

/**
 * Compute one monthly payslip.
 *
 * @param employee { base_salary, risk_class_rate }
 * @param opts {
 *   config?            overrides DEFAULTS
 *   base?              the base salary EARNED this month (prorated for a joiner
 *                      or a leaver). Defaults to `gross`, then base_salary.
 *   gross?             legacy: a single all-cash, all-taxable figure
 *   base_salary?       the CONTRACTUAL monthly base, which places TDL in its band
 *   earnings?          [{ label, amount, kind?, code?, taxable=true, cnps=true,
 *                        cash=true, ref? }]. `cash: false` is a benefit in kind:
 *                        taxed per its flags, never paid.
 *   absence_deduction?, unpaid_leave_deduction?   off gross
 *   late_time_off?     [{ period, kind, days, amount }] a paid month's late
 *                      changes: off gross when positive, back when negative
 *   post_tax_deductions? [{ label, amount, kind?, capped=true, ref? }] in the
 *                        order they should be taken; `capped: false` for an
 *                        acompte on pay already earned
 * }
 */
function computePayslip(employee = {}, opts = {}) {
  const c = { ...DEFAULTS, ...(opts.config || {}) };
  const base = round(opts.base ?? opts.gross ?? (employee.base_salary || 0));
  const baseSalary = round(opts.base_salary ?? employee.base_salary ?? base);

  const lines = (opts.earnings || [])
    .map((l) => ({
      label: l.label,
      kind: l.kind || "ALLOWANCE",
      code: l.code || null,
      ref: l.ref || null,
      amount: round(Math.max(0, num(l.amount))),
      taxable: l.taxable !== false,
      cnps: l.cnps !== false,
      cash: l.cash !== false,
      prorated_days: l.prorated_days ?? null,
    }))
    .filter((l) => l.amount > 0);
  const cashLines = lines.filter((l) => l.cash);
  const kindLines = lines.filter((l) => !l.cash);
  const sum = (arr) => arr.reduce((s, l) => s + l.amount, 0);

  const absence = round(Math.max(0, num(opts.absence_deduction)));
  const unpaidLeave = round(Math.max(0, num(opts.unpaid_leave_deduction)));
  // A paid month's late changes (payroll.timeoff), on their own lines. What is
  // given back comes first, and what is taken never passes the pay there is:
  // the line carries what was really taken, so the rest is found again next month.
  const late = (opts.late_time_off || []).map((l) => ({ ...l, amount: round(l.amount) })).filter((l) => l.amount);
  let room = Math.max(0, base + sum(cashLines) - absence - unpaidLeave
    - late.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0));
  const late_time_off = [];
  for (const l of late) {
    const amount = l.amount < 0 ? l.amount : Math.min(l.amount, room);
    if (!amount) continue;
    if (amount > 0) room -= amount;
    late_time_off.push(amount === l.amount ? l : { ...l, days: Math.round(((l.days * amount) / l.amount) * 100) / 100, amount });
  }
  const timeOff = absence + unpaidLeave + late_time_off.reduce((s, l) => s + l.amount, 0);

  // ── The three bases ─────────────────────────────────────────────────────
  // Cash gross: what is actually paid before withholdings. Time not worked
  // comes off it, never below zero.
  const gross = Math.max(0, base + sum(cashLines) - timeOff);
  // Taxable gross (art. 33/34: « montant brut des sommes payées et des
  // avantages en nature »): cash and in kind, less what the employee flagged
  // as not taxable (an expense allowance, art. 31).
  const taxableGross = Math.max(0, base + sum(lines.filter((l) => l.taxable)) - timeOff);
  // CNPS contributory pay: everything « en contrepartie ou à l'occasion du
  // travail » including benefits in kind, less what the line says is out
  // (transport, panier and tool allowances under the 1974 joint order).
  const cnpsBase = Math.max(0, base + sum(lines.filter((l) => l.cnps)) - timeOff);
  const cnpsCapped = Math.min(cnpsBase, c.cnps_ceiling);
  const benefitsInKind = sum(kindLines);

  // ── Employee withholdings ───────────────────────────────────────────────
  const cnps_pension = round(cnpsCapped * c.cnps_pension_rate);

  // Monthly, then annualised for the scale, as the DGI algorithm does.
  let fraisPro = taxableGross * c.frais_pro_rate;
  if (c.apply_frais_pro_cap && Number.isFinite(Number(c.frais_pro_annual_cap))) {
    fraisPro = Math.min(fraisPro, Number(c.frais_pro_annual_cap) / 12);
  }
  // ── How the DGI rounds, reproduced rather than approximated ──────────────
  // Its table deducts the pension contribution UNROUNDED (4.2% of 327,750 is
  // 13,765.5), applies the annual scale to twelve months of the net taxable,
  // rounds that ANNUAL tax to the franc, and divides by twelve; CAC is a tenth
  // of that twelfth before it is rounded. Every simpler reading moves between
  // 36 and 222 of its 2,754 rows by a franc. This one matches all but six,
  // which tests/unit/payroll-statutory.test.js names.
  const pensionExact = cnpsCapped * c.cnps_pension_rate;
  const monthlyNetTaxable = Math.max(0, taxableGross - fraisPro - pensionExact - num(c.monthly_abatement));
  const annualNetTaxable = monthlyNetTaxable * 12;
  const belowFloor = taxableGross < num(c.irpp_withholding_floor);
  const irppMonthly = belowFloor ? 0 : round(progressive(annualNetTaxable, c.irpp_brackets)) / 12;
  const irpp = round(irppMonthly);
  const cac = round(irppMonthly * c.cac_rate);

  const cfcEmployeeBase = floorTo(taxableGross, num(c.cfc_base_rounding));
  const cfc_ee = round(cfcEmployeeBase * c.cfc_employee_rate);
  const rav = ravFor(taxableGross, c);
  // Nothing earned, nothing to tax: a month taken wholly as unpaid leave was
  // still charged the full TDL and ended on a shortfall (PAY-29).
  const tdl = taxableGross > 0 ? tdlFor(baseSalary, c) : 0;

  const total_employee_deductions = cnps_pension + irpp + cac + cfc_ee + rav + tdl;
  // A month of mostly benefits in kind can owe more withholding than it pays
  // in cash. The payslip never goes negative; the shortfall is reported so the
  // run page can say so rather than the figure quietly not adding up.
  const net_before_recovery = Math.max(0, gross - total_employee_deductions);
  const withholding_shortfall = Math.max(0, total_employee_deductions - gross);

  // ── Debts, off net, within the legal cap ────────────────────────────────
  // The seizable pay is the pay less the mandatory levies and less the
  // allowances that only reimburse costs (AUPSRVE art. 177; Code art. 76).
  const expenseAllowances = sum(cashLines.filter((l) => !l.taxable));
  const seizable_base = Math.max(0, net_before_recovery - expenseAllowances);
  const seizable_cap = seizableCap(seizable_base, c);
  let capRoom = seizable_cap;
  let netRoom = net_before_recovery;
  const post_tax_deductions = [];
  for (const d of opts.post_tax_deductions || []) {
    const requested = round(Math.max(0, num(d.amount)));
    if (requested <= 0) continue;
    const capped = d.capped !== false;
    const roomLeft = capped ? Math.min(capRoom, netRoom) : netRoom;
    const amount = Math.min(requested, roomLeft);
    const limited_by = amount < requested ? (capped && capRoom <= netRoom ? "LEGAL_CAP" : "NET") : null;
    if (amount > 0) {
      post_tax_deductions.push({ label: d.label, kind: d.kind || null, ref: d.ref || null, reason: d.reason || null, amount, requested, limited_by, capped, legal_warning: d.legal_warning || null });
      netRoom -= amount;
      if (capped) capRoom -= amount;
    } else {
      // Nothing fitted this month. Kept on the slip at zero so the screen can
      // say why an instalment that was due was not taken.
      post_tax_deductions.push({ label: d.label, kind: d.kind || null, ref: d.ref || null, reason: d.reason || null, amount: 0, requested, limited_by: capped && capRoom <= 0 ? "LEGAL_CAP" : "NET", capped, legal_warning: d.legal_warning || null });
    }
  }
  const total_post_tax_deductions = post_tax_deductions.reduce((s, d) => s + d.amount, 0);
  const net_pay = net_before_recovery - total_post_tax_deductions;

  // ── Employer charges ────────────────────────────────────────────────────
  const injuryRate = Number(employee.risk_class_rate) > 0 ? Number(employee.risk_class_rate) : c.cnps_injury_rate_default;
  const employerBase = gross + benefitsInKind; // CFC art. 4, all pay incl. in kind
  const employerLevyBase = floorTo(employerBase, num(c.cfc_base_rounding));
  const emp_pension = round(cnpsCapped * c.cnps_pension_rate);
  const emp_family = round(cnpsCapped * c.cnps_family_rate);
  const emp_injury = round(cnpsBase * injuryRate);
  const emp_cfc = round(employerLevyBase * c.cfc_employer_rate);
  const emp_fne = round(employerLevyBase * c.fne_rate);
  const total_employer_charges = emp_pension + emp_family + emp_injury + emp_cfc + emp_fne;

  return {
    gross,
    base,
    base_salary: baseSalary,
    cash_lines: cashLines,
    benefits_in_kind: kindLines,
    absence_deduction: absence,
    unpaid_leave_deduction: unpaidLeave,
    late_time_off,
    taxable_gross: taxableGross,
    cnps_base: cnpsBase,
    cnps_base_capped: cnpsCapped,
    irpp_base: round(monthlyNetTaxable),
    frais_pro: round(fraisPro),
    cfc_base: cfcEmployeeBase,
    employer_base: employerLevyBase,
    employee: { cnps_pension, irpp, cac, cfc: cfc_ee, rav, tdl },
    employer: { pension: emp_pension, family: emp_family, injury: emp_injury, cfc: emp_cfc, fne: emp_fne },
    rates: {
      cnps_pension: c.cnps_pension_rate,
      cnps_family: c.cnps_family_rate,
      cnps_injury: injuryRate,
      cfc_employee: c.cfc_employee_rate,
      cfc_employer: c.cfc_employer_rate,
      fne: c.fne_rate,
      cac: c.cac_rate,
    },
    irpp_floor_applied: belowFloor,
    total_employee_deductions,
    total_employer_charges,
    net_before_recovery,
    withholding_shortfall,
    seizable_base,
    seizable_cap,
    post_tax_deductions,
    total_post_tax_deductions,
    net_pay,
    employer_cost: gross + total_employer_charges,
    estimate: true, // KB §9: a computed figure until professionally validated
  };
}

module.exports = { DEFAULTS, progressive, computePayslip, ravFor, tdlFor, seizableCap, round };
