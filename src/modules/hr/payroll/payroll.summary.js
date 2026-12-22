/**
 * What a payroll run page reads above the employee table (14790): the totals,
 * who the money goes to, how the month moved against the last one, and what
 * should be looked at before anybody submits.
 *
 * Pure. It folds the run's items, each carrying the slip `payroll.rules`
 * computed (`breakdown`), so the page and the payslip can never disagree: both
 * read the same stored figures and nothing here recomputes a tax.
 *
 * ── WHO THE MONEY GOES TO ───────────────────────────────────────────────────
 *
 *   CNPS          the employee's 4.2% pension, and the employer's pension,
 *                 family allowance and work-injury contributions
 *   tax office    IRPP and CAC, both halves of the CFC, the FNE, the RAV and
 *                 the TDL. The CFC, FNE, RAV and TDL are collected on behalf of
 *                 the Crédit Foncier, the FNE, CRTV and the commune, but they are
 *                 declared and paid with the withholding, so they are one bill
 *   employees     the net pay
 *   employer      what other deductions recovered (an advance coming back, a
 *                 damage recovery). It stays in the business, so it is shown
 *                 apart from the cash that leaves
 *
 * The four add back to the employer's cost to the franc, and `balances` says so
 * on the page: a summary that did not would be the first thing an auditor
 * pointed at.
 */
"use strict";

const n = (v) => Math.round(Number(v || 0));
const sum = (xs, f) => xs.reduce((t, x) => t + f(x), 0);

/** The warnings that mean "a person should look", grouped for the pre-flight list. */
const CHECKS = [
  { key: "base_salary", codes: ["NO_BASE_SALARY"] },
  { key: "cnps_number", codes: ["NO_CNPS_NUMBER"] },
  { key: "legal_instrument", codes: ["NO_INSTRUMENT", "COURT_ORDER_MISSING"] },
  { key: "deductions_taken", codes: ["CAPPED_BY_LAW", "CAPPED_BY_NET"] },
  { key: "withholding", codes: ["WITHHOLDING_SHORTFALL"] },
  { key: "one_off_dated", codes: ["ONE_OFF_UNDATED"] },
  // An advance nobody has handed over yet is not taken back (PAY-06).
  { key: "advance_paid", codes: ["ADVANCE_NOT_PAID"] },
];

function slipOf(item) {
  const b = item && item.breakdown;
  if (!b || typeof b !== "object") return {};
  return b;
}

/** The figures of one run, from its items. */
function totals(items) {
  const slips = items.map(slipOf);
  const ee = (k) => sum(slips, (s) => n(s.employee && s.employee[k]));
  const er = (k) => sum(slips, (s) => n(s.employer && s.employer[k]));
  const base = {
    headcount: items.length,
    gross: sum(items, (i) => n(i.gross)),
    taxable_gross: sum(slips, (s) => n(s.taxable_gross)),
    benefits_in_kind: sum(slips, (s) => sum(s.benefits_in_kind || [], (l) => n(l.amount))),
    absence: sum(slips, (s) => n(s.absence_deduction)),
    unpaid_leave: sum(slips, (s) => n(s.unpaid_leave_deduction)),
    // A month already paid, put right on this one: taken, or given back when negative.
    late_time_off: sum(slips, (s) => sum(s.late_time_off || [], (l) => n(l.amount))),
    cnps_employee: ee("cnps_pension"),
    irpp: ee("irpp"),
    cac: ee("cac"),
    cfc_employee: ee("cfc"),
    rav: ee("rav"),
    tdl: ee("tdl"),
    cnps_employer_pension: er("pension"),
    cnps_family: er("family"),
    cnps_injury: er("injury"),
    cfc_employer: er("cfc"),
    fne: er("fne"),
    other_deductions: sum(slips, (s) => n(s.total_post_tax_deductions)),
    net: sum(items, (i) => n(i.net_pay)),
  };
  const employerCharges = base.cnps_employer_pension + base.cnps_family + base.cnps_injury + base.cfc_employer + base.fne;
  return {
    ...base,
    employee_statutory: base.cnps_employee + base.irpp + base.cac + base.cfc_employee + base.rav + base.tdl,
    employer_charges: employerCharges,
    employer_cost: base.gross + employerCharges,
  };
}

/** Who each franc of the employer's cost is paid to. */
function remittance(t) {
  const cnps = [
    { key: "pension", employee: t.cnps_employee, employer: t.cnps_employer_pension },
    { key: "family", employee: 0, employer: t.cnps_family },
    { key: "injury", employee: 0, employer: t.cnps_injury },
  ].map((l) => ({ ...l, total: l.employee + l.employer }));
  const tax = [
    { key: "irpp", employee: t.irpp, employer: 0 },
    { key: "cac", employee: t.cac, employer: 0 },
    { key: "cfc", employee: t.cfc_employee, employer: t.cfc_employer },
    { key: "fne", employee: 0, employer: t.fne },
    { key: "rav", employee: t.rav, employer: 0 },
    { key: "tdl", employee: t.tdl, employer: 0 },
  ].map((l) => ({ ...l, total: l.employee + l.employer }));
  const cnpsTotal = sum(cnps, (l) => l.total);
  const taxTotal = sum(tax, (l) => l.total);
  return {
    cnps: { lines: cnps, total: cnpsTotal },
    tax: { lines: tax, total: taxTotal },
    net_pay: t.net,
    retained: t.other_deductions,
    // Cash that leaves the business this month.
    cash_out: t.net + cnpsTotal + taxTotal,
    balances: t.net + cnpsTotal + taxTotal + t.other_deductions === t.employer_cost,
  };
}

const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

/**
 * Why each of repo.leftOff's people has no payslip this month: the reason, and
 * the date that goes with it. The page says it in words (PAY-02).
 */
function leftOff(rows, { entityId, to, previous = {} }) {
  return (rows || []).map((e) => {
    const base = { employee_id: e.employee_id, employee_name: e.full_name, staff_no: e.staff_no || null, paid_before: !!previous[e.employee_id] };
    if (!e.entity_id && e.status === "ACTIVE") return { ...base, reason: "NO_COMPANY", on: null };
    if (e.entity_id !== entityId) return { ...base, reason: "OTHER_COMPANY", on: null };
    if (e.status === "TERMINATED") return { ...base, reason: "LEFT", on: day(e.terminated_on) };
    if (e.status === "SUSPENDED") return { ...base, reason: "SUSPENDED", on: day(e.suspended_on) };
    if (!day(e.hired_on)) return { ...base, reason: "NO_START_DATE", on: null };
    if (day(e.hired_on) > to) return { ...base, reason: "STARTS_LATER", on: day(e.hired_on) };
    return { ...base, reason: "PENDING", on: day(e.hired_on) };
  });
}

/**
 * This month against the last run of the same entity.
 * `previous` is repo.previousItems: { [employee_id]: { gross, net_pay, period_code } }.
 */
function change(items, previous = {}) {
  const prev = Object.values(previous || {});
  if (!prev.length) return null;
  const now = new Set(items.map((i) => i.employee_id));
  const before = new Set(prev.map((p) => p.employee_id));
  const joiners = items.filter((i) => !before.has(i.employee_id)).map((i) => i.employee_id);
  const leavers = prev.filter((p) => !now.has(p.employee_id)).map((p) => p.employee_id);
  const moved = items.filter((i) => {
    const p = previous[i.employee_id];
    return p && n(p.net_pay) !== n(i.net_pay);
  }).length;
  const gross = sum(items, (i) => n(i.gross));
  const net = sum(items, (i) => n(i.net_pay));
  const prevGross = sum(prev, (p) => n(p.gross));
  const prevNet = sum(prev, (p) => n(p.net_pay));
  return {
    period_code: prev[0].period_code || null,
    headcount: { now: items.length, before: prev.length },
    gross: { now: gross, before: prevGross, delta: gross - prevGross },
    net: { now: net, before: prevNet, delta: net - prevNet },
    joiners,
    leavers,
    // Named: they have no line on this run for the page to read a name from.
    leaver_names: leavers.map((id) => previous[id] && previous[id].employee_name).filter(Boolean),
    moved,
  };
}

/** The pre-flight list: one row per check, with how many employees it touches. */
function checks(items) {
  const byCode = {};
  for (const item of items) {
    for (const w of slipOf(item).warnings || []) {
      (byCode[w.code] ||= new Set()).add(item.employee_id);
    }
  }
  // The same on every payslip of a run: how much of the month attendance has
  // settled (PAY-05). A run computed before the days were counted has only the flag.
  const read = items.map((i) => slipOf(i).attendance).filter(Boolean);
  const unread = read.find((a) => a.reconciled === false);
  const missing = unread ? Math.max(1, n(unread.days_expected) - n(unread.days_read)) : 0;
  const rows = [
    { key: "computed", ok: items.length > 0, count: items.length ? 0 : 1 },
    {
      key: "attendance", ok: !unread, count: missing,
      ...(read[0] && read[0].days_expected ? { days: { read: n(read[0].days_read), expected: n(read[0].days_expected) } } : {}),
    },
  ];
  for (const c of CHECKS) {
    const who = new Set();
    for (const code of c.codes) for (const id of byCode[code] || []) who.add(id);
    rows.push({ key: c.key, ok: who.size === 0, count: who.size });
  }
  return rows;
}

/** Every warning on the run, flat, each naming its employee so the page can link to the line. */
function warnings(items) {
  const out = [];
  for (const item of items) {
    for (const w of slipOf(item).warnings || []) {
      out.push({ ...w, employee_id: item.employee_id, employee_name: item.employee_name || null, item_id: item.payroll_run_item_id });
    }
  }
  return out;
}

function summarize(items = [], previous = {}) {
  const t = totals(items);
  return {
    totals: t,
    remittance: remittance(t),
    change: change(items, previous),
    checks: checks(items),
    warnings: warnings(items),
  };
}

module.exports = { summarize, totals, remittance, change, checks, warnings, leftOff, CHECKS };
