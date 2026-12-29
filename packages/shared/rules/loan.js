"use strict";
/**
 * Loans and bank credits: what each kind is, and its arithmetic (BIL-11).
 *
 * One file for the API and the screen, so the total to repay a person reads
 * before saving is the total the books will hold.
 *
 * ── THE RULES ───────────────────────────────────────────────────────────────
 *
 *   · Interest is worked out month by month from the day the money came in. The
 *     month after 31 January is 28 February.
 *   · Simple: the rate on the principal still owed. Compound: the rate on the
 *     principal and on the interest not paid yet.
 *   · A yearly rate is divided by twelve, as a bank does. On a 360 or 365 day
 *     basis, the days themselves are counted.
 *   · A repayment pays the interest owed first, then the principal.
 *   · Each amount is rounded once, where it is worked out, a half going up
 *     (rules/rounding.js). The last instalment takes what rounding left.
 *
 * Days are written YYYY-MM-DD, and `decimals` is the currency's own.
 */

const { round, units } = require("./rounding");

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** Drops the dust binary leaves on a sum of amounts already rounded. */
const clean = (v) => Math.round(num(v) * 100) / 100;

/* ── The kinds of credit ─────────────────────────────────────────────────── */

/**
 * What each kind of credit is, and how its form starts.
 *
 *   takes    LOAN       money comes in once, and is repaid
 *            LINE       a ceiling to draw on: each drawing is a loan of its own
 *            OVERDRAFT  a bank account allowed to go below zero
 *            LEASE      the lessor hands over a thing, not money
 *            DISCOUNT   a client's bill paid early, its interest kept at once
 *            GUARANTEE  the bank answers for us: no money comes in, a fee is due
 *   role     the heading its lender's account sits under (finance-accounts)
 *   interest the account its interest is charged to (finance-accounts)
 */
const FACILITIES = Object.freeze({
  TERM_LOAN: { en: "Term Loan", fr: "Crédit amortissable", takes: "LOAN", role: "loan", interest: "loan_interest", plan: "EQUAL", bank: true },
  BRIDGE_LOAN: { en: "Bridge Loan", fr: "Crédit relais", takes: "LOAN", role: "loan_short", interest: "loan_interest", plan: "ONE_PAYMENT", bank: true },
  SPOT_LOAN: { en: "Spot Credit", fr: "Crédit spot", takes: "LOAN", role: "loan_short", interest: "loan_interest", plan: "ONE_PAYMENT", bank: true, days: true },
  CUSTOMS_ADVANCE: { en: "Customs Duty Advance", fr: "Avance pour droits de douane", takes: "LOAN", role: "loan_short", interest: "loan_interest", plan: "ONE_PAYMENT", bank: true, days: true },
  INVOICE_ADVANCE: { en: "Invoice Advance", fr: "Avance sur facture", takes: "LOAN", role: "loan_short", interest: "loan_interest", plan: "ONE_PAYMENT", bank: true, days: true },
  CREDIT_LINE: { en: "Credit Line", fr: "Ligne de crédit", takes: "LINE", role: "loan_short", interest: "loan_interest", plan: "ONE_PAYMENT", bank: true, days: true },
  OVERDRAFT: { en: "Overdraft", fr: "Découvert autorisé", takes: "OVERDRAFT", role: null, interest: "loan_interest", plan: "FREE", bank: true, days: true },
  DISCOUNT: { en: "Bill Discounting", fr: "Escompte de traites", takes: "DISCOUNT", role: "loan_discount", interest: "discount_interest", plan: "ONE_PAYMENT", bank: true, days: true },
  LEASE: { en: "Leasing", fr: "Crédit-bail", takes: "LEASE", role: "lease", interest: "lease_interest", plan: "EQUAL", bank: true },
  GUARANTEE: { en: "Bank Guarantee", fr: "Caution bancaire", takes: "GUARANTEE", role: null, interest: null, plan: "FREE", bank: true },
  OTHER_CREDIT: { en: "Other Bank Credit", fr: "Autre crédit bancaire", takes: "LOAN", role: "loan", interest: "loan_interest", plan: "EQUAL", bank: true },
  PRIVATE_LOAN: { en: "Private Loan", fr: "Prêt privé", takes: "LOAN", role: null, interest: "loan_interest", plan: "FREE", bank: false },
});

/** Who lends, or borrows, and the heading their account sits under when it is not the credit's own. */
const PARTY_KINDS = Object.freeze({
  BANK: { en: "Bank or Financial Institution", fr: "Banque ou établissement financier", borrowed: "loan", lent: "loan_given" },
  DIRECTOR: { en: "Director or Shareholder", fr: "Dirigeant ou associé", borrowed: "loan_director", lent: "loan_given" },
  RELATED: { en: "Company of the Group", fr: "Société du groupe", borrowed: "loan_group", lent: "loan_group" },
  TONTINE: { en: "Savings Group", fr: "Tontine ou coopérative", borrowed: "loan_other", lent: "loan_given" },
  OTHER: { en: "Other Lender or Borrower", fr: "Autre prêteur ou emprunteur", borrowed: "loan_other", lent: "loan_given" },
});

/** What a bank guarantee answers for. */
const GUARANTEE_KINDS = Object.freeze({
  CUSTOMS: { en: "Customs Bond", fr: "Caution en douane" },
  CUSTOMS_CREDIT: { en: "Release Before Paying Duties", fr: "Crédit d’enlèvement" },
  TEMPORARY_ADMISSION: { en: "Temporary Admission", fr: "Admission temporaire" },
  TRANSIT: { en: "Transit", fr: "Transit" },
  TENDER: { en: "Bid Bond", fr: "Caution de soumission" },
  ADVANCE: { en: "Advance Payment Guarantee", fr: "Restitution d’avance" },
  PERFORMANCE: { en: "Performance Bond", fr: "Bonne exécution" },
  RETENTION: { en: "Retention Guarantee", fr: "Retenue de garantie" },
  OTHER: { en: "Other Guarantee", fr: "Autre caution" },
});

const DIRECTIONS = Object.freeze(["BORROWED", "LENT"]);
const RATE_PERIODS = Object.freeze(["MONTH", "YEAR"]);
/** UPFRONT is a discounted bill's: the bank keeps the whole interest when it pays. */
const INTEREST_METHODS = Object.freeze(["NONE", "SIMPLE", "COMPOUND", "UPFRONT"]);
const DAY_BASES = Object.freeze(["MONTH", "360", "365"]);
/**
 * EQUAL one amount each time; PRINCIPAL the same principal each time, so less
 * and less; INTEREST_ONLY the interest each time and the principal at the end;
 * ONE_PAYMENT everything at the end; FREE when it suits both sides.
 */
const PLANS = Object.freeze(["EQUAL", "PRINCIPAL", "INTEREST_ONLY", "ONE_PAYMENT", "FREE"]);
/** How often an instalment falls due, in months. */
const EVERY = Object.freeze({ MONTH: 1, QUARTER: 3, HALF_YEAR: 6, YEAR: 12 });
const MAX_INSTALMENTS = 600;

const facility = (key) => FACILITIES[key] || FACILITIES.OTHER_CREDIT;

/** The finance-accounts role the other party's own account sits under. */
function headingRole({ direction = "BORROWED", facility: key, party_kind: kind }) {
  const party = PARTY_KINDS[kind] || PARTY_KINDS.OTHER;
  if (direction === "LENT") return party.lent;
  // A lease and a discounted bill have a heading of their own, whoever grants
  // them. Any other credit sits under its lender's: a bank's by how long it runs.
  const f = facility(key);
  const byCredit = kind === "BANK" || f.takes === "LEASE" || f.takes === "DISCOUNT";
  return (byCredit && f.role) || party.borrowed;
}

/* ── Days ────────────────────────────────────────────────────────────────── */

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** A day as YYYY-MM-DD, or null. A Date is read in local time: node-postgres gives a `date` as local midnight. */
function dayOf(v) {
  if (!v) return null;
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  const s = String(v).slice(0, 10);
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || iso(d) !== s ? null : s;
}

const at = (day) => new Date(`${day}T00:00:00Z`);
const daysBetween = (a, b) => Math.round((at(b) - at(a)) / DAY);
const addDays = (day, n) => iso(new Date(at(day).getTime() + n * DAY));

/** The same day `k` months on, held to the month's last day: 31 January and one month is 28 February. */
function monthAfter(start, k) {
  const d = at(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + k;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last))));
}

/** How many whole months after `anchor` the last month's day falls, on or before `day`. */
function monthsSince(anchor, day) {
  let k = (at(day).getUTCFullYear() - at(anchor).getUTCFullYear()) * 12 + at(day).getUTCMonth() - at(anchor).getUTCMonth();
  while (monthAfter(anchor, k) > day) k -= 1;
  while (monthAfter(anchor, k + 1) <= day) k += 1;
  return k;
}

/** Months between two dates, `anchor` giving the month's day. Part of a month is its days, over thirty. */
function monthsBetween(anchor, from, to) {
  const part = (a, b) => Math.min(1, daysBetween(a, b) / 30);
  let first = monthsSince(anchor, from);
  if (monthAfter(anchor, first) < from) first += 1;
  const last = monthsSince(anchor, to);
  if (first > last) return part(from, to);
  return last - first + part(from, monthAfter(anchor, first)) + part(monthAfter(anchor, last), to);
}

/* ── Interest ────────────────────────────────────────────────────────────── */

/** Percent a month: a yearly rate is divided by twelve. */
const monthlyRate = (rate, period) => (period === "YEAR" ? num(rate) / 12 : num(rate));
/** Percent a year: a monthly rate is multiplied by twelve. */
const yearlyRate = (rate, period) => (period === "YEAR" ? num(rate) : num(rate) * 12);

/**
 * One month's interest, `rate` being percent a month: on the principal still
 * owed, and on the unpaid interest as well when it is compound.
 */
function monthInterest({ method, rate, principal, unpaid = 0, decimals }) {
  if (method === "NONE" || method === "UPFRONT" || !(num(rate) > 0)) return 0;
  const base = Math.max(0, num(principal)) + (method === "COMPOUND" ? Math.max(0, num(unpaid)) : 0);
  return round((base * num(rate)) / 100, decimals);
}

/** A repayment's two parts: the interest owed first, then the principal. */
function splitRepayment(amount, interestOwed) {
  const interest = clean(Math.min(num(amount), Math.max(0, num(interestOwed))));
  return { interest, principal: clean(num(amount) - interest) };
}

/**
 * What the days or the months between two dates cost, not rounded.
 * `anchor` is the day the months are counted from.
 */
function rawInterest(terms, { base, from, to, anchor }) {
  if (!(base > 0) || to <= from) return 0;
  if (terms.day_basis === "360" || terms.day_basis === "365") {
    return (base * yearlyRate(terms.rate, terms.rate_period) * daysBetween(from, to)) / (100 * Number(terms.day_basis));
  }
  return (base * monthlyRate(terms.rate, terms.rate_period) * monthsBetween(anchor, from, to)) / 100;
}

/** The days on which a month's interest falls between two dates: each month's day, and the last date itself. */
function monthDays(anchor, from, to) {
  const out = [];
  let k = monthsSince(anchor, from) + 1;
  for (let day = monthAfter(anchor, k); day < to; k += 1, day = monthAfter(anchor, k)) out.push(day);
  if (to > from) out.push(to);
  return out;
}

/**
 * The interest of one stretch of time, a month at a time: [{ on, amount }].
 *
 * By months, each month is rounded on its own, as it is booked. By days, the
 * running total is rounded instead, so the stretch comes to what the bank asks
 * for all its days at once. Compound adds each month to what the next one bears.
 */
function accrue(terms, { principal, unpaid = 0, from, to, anchor = from, decimals }) {
  if (terms.interest_method === "NONE" || terms.interest_method === "UPFRONT" || !(num(terms.rate) > 0)) return [];
  // A bank rounds what one payment asks, not each month of it: 200,000 for three months, never 200,001.
  const once = terms.round_once || terms.day_basis === "360" || terms.day_basis === "365";
  const compound = terms.interest_method === "COMPOUND";
  let owed = num(unpaid);
  let running = 0;
  let given = 0;
  let since = from;
  return monthDays(anchor, from, to).map((on) => {
    const base = num(principal) + (compound ? owed : 0);
    const raw = rawInterest(terms, { base, from: since, to: on, anchor });
    since = on;
    let amount;
    if (once && !compound) {
      running += raw;
      const upTo = round(running, decimals);
      amount = clean(upTo - given);
      given = upTo;
    } else {
      amount = round(raw, decimals);
    }
    owed = clean(owed + amount);
    return { on, amount };
  });
}

/**
 * The interest a loan has borne month by month, on what was really owed: the
 * loans that follow their balance and not a bank's table.
 *
 * `repayments`: [{ on, principal, interest }], as recorded. A repayment counts
 * from its day: the month that ends that day has been borne in full. `rates`:
 * [{ from_on, rate }], each from its day on. `parts`: [{ on, principal }], the
 * days a loan we grant left in several parts, which `terms.principal` adds up:
 * each bears from its own day, by months its share of the month it left in.
 *
 * Answers one row a month, [{ on, amount }], up to `to`. By days, a last row
 * (`part`) says what the days since the last month's day have cost, for a loan
 * paid back before the month is out. By months, only whole months are charged.
 */
function interestDue(terms, { repayments = [], rates = [], parts = [], to, decimals }) {
  const start = dayOf(terms.start);
  if (!start || terms.interest_method === "NONE" || terms.interest_method === "UPFRONT") return [];
  const paid = repayments.map((r) => ({ on: dayOf(r.on), principal: num(r.principal), interest: num(r.interest) }));
  const changes = rates.map((r) => ({ on: dayOf(r.from_on), rate: num(r.rate) })).sort((a, b) => (a.on < b.on ? -1 : 1));
  const rateOn = (day) => changes.reduce((a, c) => (c.on <= day ? c.rate : a), num(terms.rate));
  const upTo = (key, day, inclusive) => paid.reduce((a, r) => a + (r.on < day || (inclusive && r.on === day) ? r[key] : 0), 0);
  const later = parts.map((p) => ({ on: dayOf(p.on), principal: num(p.principal) })).filter((p) => p.on > start);
  /** What had left by the end of a day. */
  const outOn = (day) => num(terms.principal) - later.reduce((a, p) => a + (p.on > day ? p.principal : 0), 0);
  const byDay = terms.day_basis === "360" || terms.day_basis === "365";
  const compound = terms.interest_method === "COMPOUND";
  const rows = [];
  let charged = 0;
  let running = 0;
  let given = 0;

  /** The principal a month bears on: a part that left inside it counts for the days it was out. */
  const monthBears = (from, on) => {
    let base = outOn(from) - upTo("principal", on, false);
    for (const p of later) {
      if (!(p.on > from && p.on < on)) continue;
      const owed = Math.max(0, p.principal + Math.min(0, base));
      base = Math.max(0, base) + (owed * daysBetween(p.on, on)) / daysBetween(from, on);
    }
    return base;
  };

  const stretch = (from, on) => {
    const unpaid = compound ? Math.max(0, charged - upTo("interest", on, false)) : 0;
    if (!byDay) {
      return monthInterest({
        method: terms.interest_method, rate: monthlyRate(rateOn(from), terms.rate_period), principal: monthBears(from, on), unpaid, decimals,
      });
    }
    const cuts = [from, ...paid.map((r) => r.on), ...changes.map((c) => c.on), ...later.map((p) => p.on)].filter((day) => day >= from && day < on).sort();
    const days = [...new Set(cuts), on];
    let raw = 0;
    for (let k = 0; k < days.length - 1; k += 1) {
      const base = Math.max(0, outOn(days[k]) - upTo("principal", days[k], true)) + unpaid;
      raw += rawInterest({ ...terms, rate: rateOn(days[k]) }, { base, from: days[k], to: days[k + 1], anchor: start });
    }
    if (compound) return round(raw, decimals);
    running += raw;
    const amount = clean(round(running, decimals) - given);
    given = clean(given + amount);
    return amount;
  };

  let from = start;
  for (let k = 1; k <= MAX_INSTALMENTS; k += 1) {
    const on = monthAfter(start, k);
    const owed = outOn(from) - upTo("principal", from, true);
    if (owed <= 0.004 && charged - upTo("interest", from, true) <= 0.004 && !later.some((p) => p.on > from)) break;
    if (on > to) {
      const amount = byDay && to > from ? stretch(from, to) : 0;
      if (amount > 0) rows.push({ on: to, amount, part: true });
      break;
    }
    const amount = stretch(from, on);
    charged = clean(charged + amount);
    if (amount > 0) rows.push({ on, amount });
    from = on;
  }
  return rows;
}

const total = (rows, key) => clean(rows.reduce((a, r) => a + num(r[key]), 0));

/** The interest a bank keeps when it discounts a bill: on its face value, for the days left to run. */
function upfrontInterest(terms, { decimals }) {
  const from = dayOf(terms.start);
  const to = dayOf(terms.end);
  if (terms.interest_method !== "UPFRONT" || !from || !to || to <= from) return 0;
  const basis = terms.day_basis === "365" ? "365" : "360";
  return round(rawInterest({ ...terms, day_basis: basis }, { base: num(terms.principal), from, to, anchor: from }), decimals);
}

/* ── The repayment table ─────────────────────────────────────────────────── */

/** The days its instalments fall due. */
function dueDays({ start, end, first, plan, every }) {
  if (plan === "ONE_PAYMENT") return [end];
  const step = EVERY[every] || 1;
  const out = [];
  for (let k = first ? 0 : 1; out.length < MAX_INSTALMENTS; k += 1) {
    const day = first ? monthAfter(first, k * step) : monthAfter(start, k * step);
    if (day >= end) break;
    if (day > start) out.push(day);
  }
  return [...out, end];
}

/** One equal amount a period, when every period is alike. */
function annuity({ principal, residual, i, n }) {
  if (!(i > 0)) return (principal - residual) / n;
  const v = Math.pow(1 + i, -n);
  return ((principal - residual * v) * i) / (1 - v);
}

/** The equal amount, when periods differ in length: found by halving, to a millionth. */
function solvePayment(owing, principal, residual) {
  let low = 0;
  let high = principal * 2 + 1;
  while (owing(high) > residual && high < principal * 1e6) high *= 2;
  for (let k = 0; k < 80; k += 1) {
    const mid = (low + high) / 2;
    if (owing(mid) > residual) low = mid;
    else high = mid;
  }
  return high;
}

/**
 * The repayment table of a loan, to the last franc:
 * { lines, reason, first_rent, principal, interest, fees, total }.
 *
 * `terms`: principal, rate, rate_period, interest_method, day_basis, plan,
 * every, start, end, first_payment_on, grace_months (interest only at first),
 * residual (what a lease leaves for the end), down_payment (its first rent, on
 * the first day), instalment_fee (an insurance paid with each instalment).
 *
 * `reason` says why there is no table: NO_PRINCIPAL, NO_TERM, or FREE when the
 * loan has no fixed dates.
 */
function schedule(terms, { decimals }) {
  const none = (reason) => ({ lines: [], reason, principal: 0, interest: 0, fees: 0, total: 0 });
  const principal = round(terms.principal, decimals);
  const start = dayOf(terms.start);
  const end = dayOf(terms.end);
  if (!(principal > 0)) return none("NO_PRINCIPAL");
  if ((terms.plan || "EQUAL") === "FREE") return none("FREE");
  if (!start || !end || end <= start) return none("NO_TERM");

  const plan = terms.plan || "EQUAL";
  const first = dayOf(terms.first_payment_on);
  const anchor = first && first > start && first < end && plan !== "ONE_PAYMENT" ? first : null;
  const days = dueDays({ start, end, first: anchor, plan, every: terms.every });
  const down = Math.min(principal, round(terms.down_payment, decimals));
  const residual = Math.min(clean(principal - down), round(terms.residual, decimals));
  const graceEnd = num(terms.grace_months) > 0 ? monthAfter(start, num(terms.grace_months)) : start;
  const isGrace = (day, k) => k < days.length - 1 && day <= graceEnd;
  const paying = days.filter((day, k) => !isGrace(day, k)).length;
  const fee = round(terms.instalment_fee, decimals);
  const months = anchor || start;

  /** The table for one equal amount (or none, for the other plans). */
  const build = (payment, exact) => {
    let owed = clean(principal - down);
    let from = start;
    let left = paying;
    const each = (principal - down - residual) / (paying || 1);
    return days.map((day, k) => {
      const parts = accrue(terms, { principal: owed, from, to: day, anchor: months, decimals: exact ? 6 : decimals });
      const interest = exact ? parts.reduce((a, p) => a + p.amount, 0) : total(parts, "amount");
      from = day;
      const last = k === days.length - 1;
      let part = 0;
      if (last && !exact) part = owed;
      else if (plan === "EQUAL" && !isGrace(day, k)) part = exact ? payment - interest : Math.max(0, Math.min(owed, clean(payment - interest)));
      else if (plan === "PRINCIPAL" && !isGrace(day, k)) part = Math.min(owed, round(each, decimals));
      if (!isGrace(day, k)) left -= 1;
      owed = exact ? owed - part : clean(owed - part);
      return { due_on: day, principal: part, interest, balance_after: owed, left };
    });
  };

  let payment = null;
  if (plan === "EQUAL") {
    const step = EVERY[terms.every] || 1;
    const r = terms.interest_method === "NONE" || terms.interest_method === "UPFRONT" ? 0 : monthlyRate(terms.rate, terms.rate_period) / 100;
    const i = terms.interest_method === "COMPOUND" ? Math.pow(1 + r, step) - 1 : r * step;
    const alike = !["360", "365"].includes(terms.day_basis) && days.every((day, k) => {
      const span = monthsBetween(months, k ? days[k - 1] : start, day);
      return Math.abs(span - step) < 1e-9;
    });
    const borrowed = principal - down;
    payment = round(
      alike || !(r > 0) ? annuity({ principal: borrowed, residual, i, n: paying }) : solvePayment((p) => build(p, true).at(-1).balance_after, borrowed, residual),
      decimals,
    );
  }

  const rows = down > 0 ? [{ due_on: start, principal: down, interest: 0, balance_after: clean(principal - down) }] : [];
  const lines = [...rows, ...build(payment, false)].map((l, k) => ({
    no: k + 1, due_on: l.due_on, principal: l.principal, interest: l.interest, fees: fee,
    payment: clean(l.principal + l.interest + fee), balance_after: l.balance_after,
  }));
  return { lines, reason: null, ...totals(lines) };
}

/** What a table comes to. */
const totals = (lines) => ({
  principal: total(lines, "principal"), interest: total(lines, "interest"), fees: total(lines, "fees"),
  total: clean(total(lines, "principal") + total(lines, "interest") + total(lines, "fees")),
});

/**
 * When each month's interest enters the books, for a loan that follows a table:
 * [{ on, amount, line }]. The months of one instalment add up to the
 * interest that instalment asks for, whoever worked the table out.
 */
function interestCalendar(terms, lines, { decimals }) {
  const start = dayOf(terms.start);
  if (!start || !lines.length) return [];
  const first = dayOf(terms.first_payment_on);
  const anchor = first && first > start ? first : start;
  const out = [];
  let from = start;
  let owed = lines.reduce((a, l) => a + num(l.principal), 0);
  for (const l of lines) {
    const to = dayOf(l.due_on);
    const days = monthDays(anchor, from, to);
    const own = accrue({ ...terms, interest_method: terms.interest_method === "COMPOUND" ? "COMPOUND" : "SIMPLE" }, { principal: owed, from, to, anchor, decimals });
    const weights = own.length && own.some((p) => p.amount > 0) ? own.map((p) => p.amount) : days.map(() => 1);
    if (num(l.interest) > 0) {
      const parts = shareOut(num(l.interest), weights, decimals);
      (days.length ? days : [to]).forEach((on, k) => {
        const amount = days.length ? parts[k] : num(l.interest);
        if (amount > 0) out.push({ on, amount, line: l.no });
      });
    }
    owed = clean(owed - num(l.principal));
    from = to > from ? to : from;
  }
  return out;
}

/** Share an amount in proportion to `weights`, to the last unit of its currency: the parts add up to it. */
function shareOut(amount, weights, decimals) {
  const sum = weights.reduce((a, w) => a + num(w), 0);
  let seen = 0;
  let given = 0;
  return weights.map((w) => {
    seen += num(w);
    const upTo = sum > 0 ? units((num(amount) * seen) / sum, decimals) : 0;
    const part = upTo - given;
    given = upTo;
    return part / 10 ** decimals;
  });
}

/**
 * What each operations file bears of an amount of interest or fees, by how much
 * of the loan it used. What no file used stays with the company:
 * { files: [{ dossier_id, amount }], company }.
 */
function shareByUse(amount, uses, principal, decimals) {
  const used = uses.reduce((a, u) => a + num(u.amount_used), 0);
  const rest = Math.max(0, num(principal) - used);
  const parts = shareOut(amount, [...uses.map((u) => num(u.amount_used)), rest], decimals);
  return { files: uses.map((u, k) => ({ dossier_id: u.dossier_id, amount: parts[k] })), company: parts[parts.length - 1] || 0 };
}

/* ── Fees, and what the credit really costs ──────────────────────────────── */

/** What a fee comes to: the amount typed, or its percentage, never less than its minimum. */
function feeAmount(fee, { principal = 0, limit = principal, unused = 0, days = null, decimals }) {
  if (fee.basis === "AMOUNT" || !(num(fee.percent) > 0)) return round(fee.amount, decimals);
  const base = fee.basis === "UNUSED" ? num(unused) : fee.basis === "LIMIT" ? num(limit) : num(principal);
  // A commission on the unused part is a yearly rate, for the days it covers.
  const part = days === null ? 1 : num(days) / 360;
  return round(Math.max((base * num(fee.percent) * part) / 100, num(fee.minimum)), decimals);
}

/** What reaches the account: the loan less the fees, and the interest, kept back from it. */
const moneyReceived = (principal, keptBack) => clean(num(principal) - keptBack.reduce((a, v) => a + num(v), 0));

/**
 * The true yearly cost of a credit, in percent: the rate at which everything
 * paid is worth what was received, the days counted. Null when nothing says.
 */
function trueYearlyCost(flows) {
  const moves = flows.filter((f) => num(f.amount) !== 0).map((f) => ({ on: dayOf(f.on), amount: num(f.amount) }));
  if (moves.some((m) => !m.on) || !moves.some((m) => m.amount > 0) || !moves.some((m) => m.amount < 0)) return null;
  const first = moves.reduce((a, m) => (m.on < a ? m.on : a), moves[0].on);
  const worth = (x) => moves.reduce((a, m) => a + m.amount / Math.pow(1 + x, daysBetween(first, m.on) / 365), 0);
  let low = -0.99;
  let high = 10;
  if (worth(low) * worth(high) > 0) return null;
  for (let k = 0; k < 200; k += 1) {
    const mid = (low + high) / 2;
    if (worth(low) * worth(mid) <= 0) high = mid;
    else low = mid;
  }
  return Math.round(((low + high) / 2) * 10000) / 100;
}

/** The interest on an overdraft: each stretch below zero, for its days, at its own `rate` when it has one. `stretches`: [{ from, to, balance, rate? }]. */
function overdraftInterest(stretches, { rate, rate_period: period, day_basis: basis = "360", decimals }) {
  const raw = stretches.reduce((a, s) => a + rawInterest(
    { rate: s.rate ?? rate, rate_period: period, day_basis: basis === "365" ? "365" : "360" },
    { base: Math.max(0, -num(s.balance)), from: s.from, to: s.to, anchor: s.from },
  ), 0);
  return round(raw, decimals);
}

/** What paying late costs, `rate` being percent a year on the late amount. An estimate: the bank's own figure is what is booked. */
const latePenalty = ({ amount, rate, days, decimals }) => round((num(amount) * num(rate) * Math.max(0, num(days))) / 36000, decimals);

exports.FACILITIES = FACILITIES;
exports.PARTY_KINDS = PARTY_KINDS;
exports.GUARANTEE_KINDS = GUARANTEE_KINDS;
exports.DIRECTIONS = DIRECTIONS;
exports.RATE_PERIODS = RATE_PERIODS;
exports.INTEREST_METHODS = INTEREST_METHODS;
exports.DAY_BASES = DAY_BASES;
exports.PLANS = PLANS;
exports.EVERY = EVERY;
exports.MAX_INSTALMENTS = MAX_INSTALMENTS;
exports.facility = facility;
exports.headingRole = headingRole;
exports.dayOf = dayOf;
exports.addDays = addDays;
exports.daysBetween = daysBetween;
exports.monthAfter = monthAfter;
exports.monthlyRate = monthlyRate;
exports.yearlyRate = yearlyRate;
exports.monthInterest = monthInterest;
exports.splitRepayment = splitRepayment;
exports.accrue = accrue;
exports.interestDue = interestDue;
exports.upfrontInterest = upfrontInterest;
exports.schedule = schedule;
exports.scheduleTotals = totals;
exports.interestCalendar = interestCalendar;
exports.shareOut = shareOut;
exports.shareByUse = shareByUse;
exports.feeAmount = feeAmount;
exports.moneyReceived = moneyReceived;
exports.trueYearlyCost = trueYearlyCost;
exports.overdraftInterest = overdraftInterest;
exports.latePenalty = latePenalty;
