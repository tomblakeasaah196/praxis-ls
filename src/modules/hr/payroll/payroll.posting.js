/**
 * The payroll journal entry for a validated run (MOD-17 → MOD-55): pure.
 *
 * ── THE ENTRY ──────────────────────────────────────────────────────────────
 *
 *   Dr 661  Rémunérations directes      the cash gross, less any overpayment
 *                                       recovered (it brings the wage down)
 *   Dr 664  Charges sociales            every employer charge
 *       Cr 4313 CNPS caisse de retraite   pension (both halves) and family
 *       Cr 4312 CNPS accidents du travail work injury
 *       Cr 4471 Impôt sur salaires        IRPP, CAC, CFC (both), FNE, RAV, TDL
 *       Cr 4211 Personnel, avances        advances, acomptes and loans recovered
 *       Cr 758  Produits divers           damage and other recoveries
 *       Cr 422  Rémunérations dues        the rest: net pay, plus what is paid
 *                                         on the employee's behalf (a court
 *                                         attachment, a standing deduction)
 *
 * The accounts are those the seeded tax codes credit (9010, repaired by 90999),
 * so the payroll entry and the tax screen say the same thing.
 *
 * ── WHAT IT FIXES ──────────────────────────────────────────────────────────
 *
 * Before 14790 the entry credited 422 with the net BEFORE recovery, so an
 * advance recovered on the payslip was paid out again in the ledger and 4211
 * never came down. RAV and TDL were withheld on the slip and posted nowhere.
 * Benefits in kind are not in the entry: nothing is paid for them, and their
 * cost is already wherever the house or the car is booked; only the tax they
 * attract moves, and that is in the withholdings above.
 *
 * An overpayment recovered used to CREDIT 661 beside the 661 debit. The ledger
 * refuses an account on both sides of one entry (no compensation, 0464), so
 * one overpayment stopped the whole company's payroll from being validated
 * (PAY-03, 22/12/2026). It comes off the debit now.
 */
"use strict";

const RECOVERY_ACCOUNT = {
  ADVANCE: "4211",
  ACOMPTE: "4211",
  LOAN: "4211",
  DAMAGE: "758",
  OTHER: "758",
};
/** Recovered by bringing the wage down, not by crediting an account. */
const OFF_WAGES = new Set(["OVERPAYMENT"]);

const ACCOUNTS = ["661", "664", "4313", "4312", "4471", "4211", "758", "422"];

const n = (v) => Math.round(Number(v) || 0);

/**
 * The day-book payroll posts to: Paie (owner, 10/12/2026). It was OD
 * (Opérations diverses), which no tenant had either. KB §3 keeps payroll in
 * its own journal, so the accountant reads it on its own.
 */
const JOURNAL = "PAIE";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** "2026-11" as "November 2026" (or "novembre 2026"): a month, so no day to put first. */
function monthLabel(periodCode, lang = "en") {
  const [y, m] = String(periodCode || "").split("-").map(Number);
  const name = (lang === "fr" ? MOIS : MONTHS)[m - 1];
  return name ? `${name} ${y}` : String(periodCode || "");
}

/** ISO "2027-01-01" as "01/01/2027", the way a person reads a date here. */
const dmy = (iso) => {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-");
  return d ? `${d}/${m}/${y}` : String(iso || "");
};

/**
 * Why a payroll could not be posted, in words a payroll officer can act on
 * (PAY-03). The engine's codes are an accountant's ("UNKNOWN_JOURNAL", "No
 * journal for OD") and the screen said nothing at all. Each sentence names
 * what is missing and who can fix it, and the last line is always the same:
 * the run did not move, so nothing has to be undone.
 */
function refusal(code, { month = "this month", booksStart = null, err = null } = {}) {
  const tail = " The run was not validated and nothing was changed.";
  const pg = String((err && err.message) || "");
  const account = /account (\S+) (?:is not postable|requires)|unknown account (\S+)/.exec(pg);
  switch (code) {
    case "NO_BOOKS":
      return "The payroll could not be posted: this company's books are not set up yet (no accounting months). Ask your accountant." + tail;
    case "UNKNOWN_JOURNAL":
      return "The payroll could not be posted: this company has no Payroll journal in its books. Ask your accountant." + tail;
    case "NO_PERIOD":
      return `The payroll could not be posted: the books have no accounting month for ${month}. Ask your accountant to open it.` + tail;
    case "PERIOD_NOT_OPEN":
      return `The payroll could not be posted: ${month} is closed in the books. Ask your accountant to reopen it.` + tail;
    case "BEFORE_BOOKS":
      return `${month} is before this company's books start on ${dmy(booksStart)}, so it is not posted to the ledger. Its amounts belong in the opening balances.`;
    default:
      if (account) {
        return `The payroll could not be posted: account ${account[1] || account[2]} cannot take entries in your chart of accounts. Ask your accountant.` + tail;
      }
      return "The payroll could not be posted to the ledger. Your administrator can see the reason in the error log." + tail;
  }
}

/** Balanced lines for a run's items. Returns [] when there is nothing to post. */
function entryLines(items = []) {
  const t = { gross: 0, employer: 0, cnps: 0, injury: 0, state: 0, net: 0, off_wages: 0, recovered: {} };
  for (const it of items) {
    const b = it.breakdown || {};
    const ee = b.employee || {};
    const er = b.employer || {};
    t.gross += n(it.gross ?? b.gross);
    t.employer += n(b.total_employer_charges);
    t.cnps += n(ee.cnps_pension) + n(er.pension) + n(er.family);
    t.injury += n(er.injury);
    t.state += n(ee.irpp) + n(ee.cac) + n(ee.cfc) + n(ee.rav) + n(ee.tdl) + n(er.cfc) + n(er.fne);
    t.net += n(it.net_pay ?? b.net_pay);
    for (const d of b.post_tax_deductions || []) {
      if (OFF_WAGES.has(d.kind)) { t.off_wages += n(d.amount); continue; }
      const account = RECOVERY_ACCOUNT[d.kind];
      if (account && n(d.amount) > 0) t.recovered[account] = (t.recovered[account] || 0) + n(d.amount);
    }
  }
  if (!t.gross && !t.employer) return [];

  const lines = [
    { account_code: "661", debit: t.gross - t.off_wages, credit: 0 },
    { account_code: "664", debit: t.employer, credit: 0 },
    { account_code: "4313", debit: 0, credit: t.cnps },
    { account_code: "4312", debit: 0, credit: t.injury },
    { account_code: "4471", debit: 0, credit: t.state },
  ];
  let recovered = 0;
  for (const [account, amount] of Object.entries(t.recovered)) {
    lines.push({ account_code: account, debit: 0, credit: amount });
    recovered += amount;
  }
  // Everything still owed on the employees' account. By construction this is
  // net pay plus what was withheld for a third party; computing it as the
  // balancing figure rather than summing `net_pay` keeps the entry balanced to
  // the franc even when a payslip was clamped at zero.
  const debits = t.gross - t.off_wages + t.employer;
  const credits = t.cnps + t.injury + t.state + recovered;
  // Negative only when withholdings on benefits in kind exceeded a month's cash
  // (payroll.rules `withholding_shortfall`): the employee then owes the
  // difference, which is a debit on the same account.
  const balance = debits - credits;
  lines.push(balance >= 0
    ? { account_code: "422", debit: 0, credit: balance }
    : { account_code: "422", debit: -balance, credit: 0 });
  return lines.filter((l) => l.debit > 0 || l.credit > 0);
}

/**
 * Who 422 is owed to (PAY-10): the staff's net pay, and what was withheld for
 * somebody else, a court attachment or union dues. Finance paid one figure
 * labelled "Net pay" that was 20,000 more than the net pay.
 *
 * The lines add up to the 422 credit exactly: net pay is the balance.
 */
function payables(items = []) {
  const credit = entryLines(items).filter((l) => l.account_code === "422").reduce((s, l) => s + l.credit, 0);
  if (!(credit > 0)) return [];
  const others = new Map();
  for (const it of items) {
    for (const d of (it.breakdown && it.breakdown.post_tax_deductions) || []) {
      if (RECOVERY_ACCOUNT[d.kind] || OFF_WAGES.has(d.kind) || !(n(d.amount) > 0)) continue;
      // One line per court order, one per kind of standing deduction.
      const key = d.kind === "GARNISHMENT" ? String(d.ref) : `label:${d.label}`;
      const label = d.kind === "GARNISHMENT" ? `Court attachment, ${it.employee_name || "employee"}` : d.label;
      // `attachment_of`: whose wages the court attached, for a paper in another language.
      const row = others.get(key) || { key, label, amount: 0, ...(d.kind === "GARNISHMENT" ? { attachment_of: it.employee_name || null } : {}) };
      row.amount += n(d.amount);
      others.set(key, row);
    }
  }
  const rest = [...others.values()];
  const net = credit - rest.reduce((s, l) => s + l.amount, 0);
  return [...(net > 0 ? [{ key: "net", label: "Net pay", amount: net }] : []), ...rest];
}

module.exports = { entryLines, payables, refusal, monthLabel, JOURNAL, RECOVERY_ACCOUNT, ACCOUNTS };
