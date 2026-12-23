/**
 * Leave arithmetic (MOD-15) — pure, deterministic, no I/O (KB §9).
 *
 * Two questions live here, and both were previously unanswerable:
 *
 *   HOW LONG IS THIS REQUEST?  Counting days between two dates sounds trivial
 *   and is not: weekends are excluded for annual leave but not for maternity,
 *   public holidays fall inside a span and must not be charged to the employee,
 *   half days at either end are the commonest real request, and a recurring
 *   holiday (1 January) has to match on month-and-day while a moveable one
 *   (Eid) matches an exact date.
 *
 *   WHAT IS THIS EMPLOYEE'S BALANCE?  The sum of signed ledger movements, split
 *   out by kind so the screen can show WHERE the number came from rather than
 *   only the number — which is the entire reason the ledger exists.
 *
 * ── DATES ARE HANDLED AS Y/M/D, NEVER AS INSTANTS ──────────────────────────
 *
 * `new Date("2026-08-16")` is midnight UTC, and asking it for `getDay()` from a
 * negative offset returns the PREVIOUS day — which turns a Monday into a
 * Sunday and silently drops it from the count. Leave is a calendar fact, not a
 * moment in time, so everything below works on integer year/month/day parsed
 * out of the ISO string and uses UTC accessors exclusively.
 */
"use strict";

/** Saturday and Sunday, as JS day numbers. A tenant working a six-day week
 *  overrides this via the `hr.weekend_days` setting. */
const DEFAULT_WEEKEND = [0, 6];

/** "2026-08-16" or a Date → { y, m, d }. Anything unparseable → null. */
function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { y: value.getUTCFullYear(), m: value.getUTCMonth() + 1, d: value.getUTCDate() };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // Round-tripped through UTC so 2026-02-30 is rejected rather than rolling
  // forward into March and quietly lengthening the request.
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCMonth() + 1 !== mo || probe.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

/**
 * A date as a person reads it in a message: "21/12/2026". The corridor reads
 * dates day-first, and a sentence the server writes ("Overlaps leave already
 * requested from …") is shown as it is, so the ISO wire format must not leak
 * into it. Anything unparseable is returned as given rather than dropped.
 */
function dayFirst(value) {
  const p = parseDate(value);
  if (!p) return String(value ?? "");
  const two = (n) => String(n).padStart(2, "0");
  return `${two(p.d)}/${two(p.m)}/${p.y}`;
}

/** "1 day", "0.5 days", "27.5 days": a count of leave days in words. */
function dayCount(n) {
  const value = Number(n);
  return `${n} ${value === 1 ? "day" : "days"}`;
}

const toUtc = ({ y, m, d }) => new Date(Date.UTC(y, m - 1, d));
const iso = (date) => date.toISOString().slice(0, 10);

/**
 * Is this date a non-working day?
 *
 * `holidays` is the calendar as stored: `{ holiday_on, is_recurring }`. A
 * recurring row carries an arbitrary year (see migration 0696) and matches on
 * month and day alone; a non-recurring one matches the exact date.
 */
function isNonWorkingDay(date, { weekendDays = DEFAULT_WEEKEND, holidays = [] } = {}) {
  if (weekendDays.includes(date.getUTCDay())) return true;
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const y = date.getUTCFullYear();
  return holidays.some((h) => {
    const p = parseDate(h.holiday_on);
    if (!p) return false;
    if (h.is_recurring) return p.m === m && p.d === d;
    return p.y === y && p.m === m && p.d === d;
  });
}

/**
 * Every day a request consumes, and how much of it: `[{ date, days }]`, where
 * `days` is 1, or 0.5 for a half day at either end.
 *
 * @param starts_on / ends_on  inclusive ISO dates
 * @param counts_working_days  false = calendar days run straight through
 *                             (maternity is counted in weeks and does not
 *                             pause for a Sunday)
 * @param isWorking            `(iso) => boolean`, the person's own calendar
 *                             (leave.calendar). It decides alone when given:
 *                             Attendance asks the same question of the same
 *                             calendar, so the two cannot disagree about a
 *                             Saturday or a holiday (TIM-08).
 * @param half_day_start / half_day_end  deduct half a day at that end, but only
 *                             if that end is itself a counted day: taking the
 *                             "afternoon" of a Sunday you were never working
 *                             must not credit you half a day back
 * @returns null if the dates are missing, unparseable or reversed: the caller
 *          refuses the request rather than storing a guess.
 */
function dayPortions({
  starts_on,
  ends_on,
  counts_working_days = true,
  half_day_start = false,
  half_day_end = false,
  weekendDays = DEFAULT_WEEKEND,
  holidays = [],
  isWorking = null,
} = {}) {
  const from = parseDate(starts_on);
  const to = parseDate(ends_on);
  if (!from || !to) return null;
  const start = toUtc(from);
  const end = toUtc(to);
  if (end < start) return null;

  const out = [];
  for (let cur = start; cur <= end; cur = new Date(cur.getTime() + 86400000)) {
    const date = iso(cur);
    if (counts_working_days) {
      const worked = isWorking ? isWorking(date) : !isNonWorkingDay(cur, { weekendDays, holidays });
      if (!worked) continue;
    }
    out.push({ date, days: 1 });
  }
  if (!out.length) return out;
  // Only when the day being halved is actually in the count, and only once when
  // the request is a single day, or "half day start + half day end" on one
  // afternoon would subtract a whole day and cost the employee nothing.
  if (half_day_start && out[0].date === iso(start)) out[0].days = 0.5;
  if (half_day_end && out[out.length - 1].date === iso(end) && iso(end) !== iso(start)) out[out.length - 1].days = 0.5;
  return out;
}

/** The sum of `dayPortions`: 0 when nothing in the span is a counted day. */
const sumDays = (portions) => Math.round(portions.reduce((t, p) => t + p.days, 0) * 100) / 100;

/** How many days a request consumes, or null for dates that make no span. */
function countDays(request) {
  const portions = dayPortions(request);
  return portions === null ? null : sumDays(portions);
}

/** The ISO date `by` days after (or before) another. */
function shiftIso(value, by) {
  const p = parseDate(value);
  if (!p) return null;
  return iso(new Date(toUtc(p).getTime() + by * 86400000));
}

/** A `date` column, a Date or an ISO string as YYYY-MM-DD, or null. */
function isoOf(value) {
  const p = parseDate(value);
  return p ? iso(toUtc(p)) : null;
}

/**
 * Do two date ranges overlap? Inclusive at both ends — leave ending on the 5th
 * and leave starting on the 5th are the same day booked twice.
 */
function overlaps(a, b) {
  const aStart = parseDate(a.starts_on);
  const aEnd = parseDate(a.ends_on);
  const bStart = parseDate(b.starts_on);
  const bEnd = parseDate(b.ends_on);
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return toUtc(aStart) <= toUtc(bEnd) && toUtc(bStart) <= toUtc(aEnd);
}

/**
 * Fold ledger rows into a balance.
 *
 * Broken out by kind rather than reduced to one figure: "you have 4 days left"
 * invites the reply "out of what?", and the answer — 18 accrued, 2 carried, 16
 * taken — is what settles it without anyone opening the database.
 *
 * `days` is signed in the table, so `taken` and `forfeited` are reported as
 * POSITIVE magnitudes here (a screen showing "Taken −16" reads as a correction)
 * while `balance` is the honest signed sum.
 */
function balanceFrom(entries = []) {
  const out = { accrued: 0, carried: 0, taken: 0, returned: 0, adjustments: 0, opening: 0, forfeited: 0, balance: 0 };
  for (const e of entries) {
    const days = Number(e.days) || 0;
    out.balance += days;
    switch (e.kind) {
      case "ACCRUAL": out.accrued += days; break;
      case "CARRYOVER": out.carried += days; break;
      case "TAKEN": out.taken += -days; break;
      case "RETURNED": out.returned += days; break;
      // An ADJUSTMENT that names a month is a personal-allowance or
      // changed-default top-up the accrual job posted (15450): it is earned
      // entitlement, so it counts as accrued, toward the cap and on screen.
      // A hand adjustment never names a month.
      case "ADJUSTMENT":
        if (e.period_month !== null && e.period_month !== undefined) out.accrued += days;
        // The import's stated balance is named on its own (TIM-42): "18 earned,
        // 0 taken" beside a balance of 10 reads as a sum that does not add up.
        else if (isOpeningBalance(e)) out.opening += days;
        else out.adjustments += days;
        break;
      case "FORFEIT": out.forfeited += -days; break;
      default: break;
    }
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 100) / 100;
  return out;
}

/**
 * Months of service accrued within one calendar year, for the accrual job.
 *
 * A hire on the 20th does not earn that month: the statutory rate is "per month
 * of service", and crediting a full month for eleven days of it is a gift the
 * employer did not make. A month is earned once the employee has been there for
 * the whole of it, so joining on the 1st counts and joining on the 2nd does not.
 *
 * @returns the list of { year, month } to post, oldest first.
 */
function accrualMonths({ hired_on, upto, year } = {}) {
  const hired = parseDate(hired_on);
  const end = parseDate(upto);
  if (!end) return [];
  const y = year || end.y;
  const months = [];
  for (let m = 1; m <= 12; m += 1) {
    // The month must be over (or be the current one, fully served) …
    if (y > end.y || (y === end.y && m > end.m)) break;
    // … and the employee must have been employed from its first day.
    if (hired) {
      if (y < hired.y) continue;
      if (y === hired.y && (m < hired.m || (m === hired.m && hired.d > 1))) continue;
    }
    months.push({ year: y, month: m });
  }
  return months;
}

/**
 * The first anniversary of service, as an ISO date, or null without a hire
 * date. Annual leave can be taken from this day (Labour Code art. 92; owner,
 * 16 Dec 2026): days accrue from the start, but taking them waits a year. A
 * 29 February start rolls to 1 March, which is what Date.UTC does.
 */
function firstAnniversary(hired_on) {
  const p = parseDate(hired_on);
  if (!p) return null;
  return iso(new Date(Date.UTC(p.y + 1, p.m - 1, p.d)));
}

/**
 * Is this leave type one this person can take at all? Maternity leave and its
 * extension are a mother's; paternity leave is a father's. Unknown or
 * unspecified gender gets both rather than neither: a missing field on the
 * employee file must not take entitlement away.
 */
const MOTHERS = new Set(["MATERNITY", "MATERNITY_EXTENSION"]);
const FATHERS = new Set(["PATERNITY"]);
function appliesTo(type, gender) {
  const code = String((type && type.code) || "").toUpperCase();
  const g = String(gender || "").toUpperCase();
  if (MOTHERS.has(code)) return g !== "MALE";
  if (FATHERS.has(code)) return g !== "FEMALE";
  return true;
}

/**
 * How a leave type grants its days:
 *   "monthly": earned per month of service (annual leave, 1.5 a month);
 *   "yearly":  the whole allowance on 1 January, or on the hire date in the
 *              first year (sick, maternity, compassionate: owner, 16 Dec 2026);
 *   "none":    no allowance at all (unpaid leave): never balance-checked.
 */
function grantKind(type) {
  if (Number(type && type.accrual_days_per_month) > 0) return "monthly";
  if (type && type.max_days_per_year !== null && type.max_days_per_year !== undefined) return "yearly";
  return "none";
}

/**
 * Does a personal allowance cover this month? A monthly type's month counts at
 * the personal rate when it STARTS on or after the allowance's date; a yearly
 * type's allowance covers every year that has not ended by that date.
 */
function overrideCovers(override, { kind, year, month }) {
  if (!override) return false;
  const from = parseDate(override.effective_from);
  if (!from) return false;
  const fromIso = iso(toUtc(from));
  if (kind === "yearly") return fromIso <= `${year}-12-31`;
  return fromIso <= `${year}-${String(month).padStart(2, "0")}-01`;
}

/**
 * What a month SHOULD hold, against what the ledger holds for it, for the
 * accrual job's top-up. `base` is the month's ACCRUAL line (0 when none),
 * `topped` the top-ups already posted for it.
 *
 *   - covered by a personal allowance: the personal figure;
 *   - a yearly type otherwise: the company's current allowance, so raising
 *     sick leave from 30 to 40 days in June reaches this year's balances;
 *   - a monthly type otherwise: the month as it was posted. A month earned at
 *     1.5 is never re-priced because the company default changed later.
 *
 * Returns the signed difference to post (0 = nothing to do).
 */
function topUpFor({ kind, override, defaultDays, base, topped, year, month }) {
  let target;
  if (overrideCovers(override, { kind, year, month })) target = Number(override.days);
  else if (kind === "yearly") target = Number(defaultDays) || 0;
  else target = base;
  const diff = Math.round((target - base - topped) * 100) / 100;
  return Math.abs(diff) < 0.01 ? 0 : diff;
}

/**
 * ── OPENING BALANCES AND MOVED HIRE DATES (LEA-03, owner, 17 Dec 2026) ─────
 *
 * The employee import states a balance: "on this day, this person has 12.5
 * days". It posts the difference as one ADJUSTMENT with no month, so every
 * month up to the day of the import is inside that figure, credited or not.
 * When HR later moves the hire date earlier, the months that open up were
 * already counted by whoever wrote 12.5, and crediting them again is a double
 * count. So:
 *
 *   - a month up to an opening balance's own month is never credited again;
 *   - any other month the person served and nobody credited is credited
 *     (owner: they worked it);
 *   - a month credited before the hire date, once the hire date moves later,
 *     is taken back (owner), unless an opening balance covers it, because
 *     the stated balance already counted it.
 *
 * The note is how the import's line is known: it is written by
 * `employees.import.service.js` with this prefix, and only there.
 */
const OPENING_BALANCE_NOTE = "Opening balance set by employee import";

function isOpeningBalance(entry) {
  return !!entry && entry.kind === "ADJUSTMENT"
    && (entry.period_month === null || entry.period_month === undefined)
    && String(entry.note || "").startsWith(OPENING_BALANCE_NOTE);
}

/**
 * The last month of `year` an opening balance speaks for: the month it was
 * posted in (12 when posted in a later year), the latest one when there are
 * several, 0 when there is none.
 */
function openingBalanceThrough(entries = [], year) {
  let through = 0;
  for (const e of entries) {
    if (!isOpeningBalance(e) || Number(e.period_year) !== Number(year)) continue;
    const at = parseDate(e.created_at);
    // No date on the line: it speaks for the whole year rather than none of it,
    // since a double count is the harm this exists to stop.
    const month = !at || at.y > year ? 12 : at.y < year ? 0 : at.m;
    if (month > through) through = month;
  }
  return through;
}

/**
 * What a person will hold in a year that has not begun, on the day the leave
 * starts (TIM-17). January's leave is asked for in December, when next year's
 * ledger is still empty: it is measured against what will have been earned by
 * then, rather than against nothing.
 *
 *   monthly type  each month of service up to and including the leave's own
 *                 month (the job credits a month on its first day), at the
 *                 personal rate where one covers it, up to the yearly cap;
 *   yearly type   the whole allowance, which arrives on 1 January;
 *   carried over  what this year will leave, up to the type's limit, and only
 *                 into the very next year.
 *
 * Days already booked in that year are in `entries` and count against it.
 * Returns the same shape as `balanceFrom`.
 */
function projectBalance({ type, override = null, hired_on, entries = [], year, by, thisYear = null } = {}) {
  const out = balanceFrom(entries);
  const kind = grantKind(type);
  if (kind === "none") return out;
  const cap = type.max_days_per_year === null || type.max_days_per_year === undefined ? null : Number(type.max_days_per_year);
  let earned = 0;
  if (kind === "monthly") {
    const rate = Number(type.accrual_days_per_month);
    for (const m of accrualMonths({ hired_on, upto: by, year })) {
      earned += overrideCovers(override, { kind, year: m.year, month: m.month }) ? Number(override.days) : rate;
    }
    if (cap !== null) earned = Math.min(earned, cap);
  } else {
    const hired = isoOf(hired_on);
    if (!hired || hired <= isoOf(by)) earned = overrideCovers(override, { kind, year }) ? Number(override.days) : cap || 0;
  }
  const missing = Math.max(0, earned - out.accrued);
  let carry = 0;
  if (kind === "monthly" && thisYear && thisYear.year === year - 1) {
    const limit = Number(type.max_carryover_days) || 0;
    carry = Math.max(0, Math.min(limit, thisYear.balance) - out.carried);
  }
  const round = (n) => Math.round(n * 100) / 100;
  out.accrued = round(out.accrued + missing);
  out.carried = round(out.carried + carry);
  out.balance = round(out.balance + missing + carry);
  return out;
}

/** What one month holds: its ACCRUAL line plus the top-ups that name it. */
function monthHolds(entries = [], month) {
  let accrual = 0;
  let total = 0;
  let hasAccrual = false;
  for (const e of entries) {
    if (Number(e.period_month) !== month) continue;
    if (e.kind === "ACCRUAL") { hasAccrual = true; accrual += Number(e.days) || 0; }
    if (e.kind === "ACCRUAL" || e.kind === "ADJUSTMENT") total += Number(e.days) || 0;
  }
  return { hasAccrual, accrual: Math.round(accrual * 100) / 100, total: Math.round(total * 100) / 100 };
}

/**
 * The months a monthly type should visit this run, and the ones to take back.
 *
 *   credit: months served (`accrualMonths`) that are not already inside an
 *           opening balance or held by an earlier line. A month that has its
 *           ACCRUAL line stays in, so personal allowances still top it up.
 *   takeBack: months that hold days but were not served under the hire date
 *           as it now stands, outside any opening balance, each with the
 *           days to remove.
 */
function monthPlan({ entries = [], hired_on, upto, year } = {}) {
  const served = accrualMonths({ hired_on, upto, year });
  const servedSet = new Set(served.map((m) => m.month));
  const through = openingBalanceThrough(entries, year);
  const credit = served.filter((m) => {
    const held = monthHolds(entries, m.month);
    if (held.hasAccrual) return true;
    if (m.month <= through) return false;
    return !(held.total > 0);
  });
  const takeBack = [];
  for (let month = 1; month <= 12; month += 1) {
    if (servedSet.has(month) || month <= through) continue;
    const held = monthHolds(entries, month);
    if (held.total >= 0.01) takeBack.push({ year, month, days: held.total });
  }
  return { credit, takeBack, through };
}

module.exports = {
  DEFAULT_WEEKEND,
  OPENING_BALANCE_NOTE,
  isOpeningBalance,
  openingBalanceThrough,
  monthHolds,
  monthPlan,
  firstAnniversary,
  appliesTo,
  grantKind,
  overrideCovers,
  topUpFor,
  parseDate,
  dayFirst,
  dayCount,
  isNonWorkingDay,
  dayPortions,
  sumDays,
  countDays,
  shiftIso,
  isoOf,
  projectBalance,
  overlaps,
  balanceFrom,
  accrualMonths,
};
