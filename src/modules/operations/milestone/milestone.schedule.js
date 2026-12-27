/**
 * The re-baselining scheduler (MOD-31). PURE — no db, no ambient clock.
 *
 * Given a chain, what has actually happened to it, and a target date, this
 * decides every remaining date. It is the whole engine; everything else in the
 * module is plumbing around it. It is pure precisely because this is the part
 * that has to be provable — the tests can drive a vessel four days late through
 * it and assert what the client is told.
 *
 * ── THE THREE DATES ─────────────────────────────────────────────────────────
 *
 *   baseline_due  set once, at instantiation, and never touched again. The
 *                 yardstick. Variance means nothing measured against a number
 *                 that moves with the excuses.
 *   planned_due   the day the stage is due. Moves when work runs LATE. Does NOT
 *                 move when work runs early.
 *   forecast_due  what we actually believe. Moves both ways, freely.
 *
 * The asymmetry is the business rule ("delays push out; early finishes do not
 * pull the promise forward"), and it is unimplementable with one date: an early
 * finish would either have to lie or break the rule. Splitting the commitment
 * from the prediction lets both be honest at once. The `earlyCompletion` policy
 * relaxes it for a company that wants its dates to follow early work: PULL_ALWAYS.
 *
 * ── THE FIVE RULES ──────────────────────────────────────────────────────────
 *
 *  1. FROZEN DONE. A completed stage's dates are never recomputed, and its
 *     actual completion becomes the anchor everything after it is measured
 *     from. Recalculation reads only PENDING / IN_PROGRESS work.
 *
 *  2. A STAGE HAS A SHARE, AND NOTHING ELSE (owner, 25/12/2026: "we just give
 *     weight to a stage and that weight is used"). The time that is left before
 *     the delivery is shared among the stages that are left, by weight. There is
 *     no shortest time of a stage: it made a delivery promised in 48 hours late
 *     the minute its file was opened, because the shortest times of a sea import
 *     add up to nine working days. A short promise is a short plan.
 *
 *  3. THE DELIVERY DATE HOLDS. A stage flagged `isTargetLock` keeps its date when
 *     the work before it slips: what is left shares the time that is left. The
 *     date moves when a person moves it (`replan`), and then every open stage
 *     follows, the ones after the delivery too, earlier as well as later.
 *
 *  4. ONLY WHAT HOLDS THE FILE UP IS LATE. That is the first open stage, once its
 *     own day has passed, and the delivery, once its own has. What waits behind
 *     them is planned again from today, not marked: it has done nothing wrong.
 *
 *  5. ATTRIBUTION. Variance is charged to the owner tier of the stage that
 *     SLIPPED, never the stage that revealed it. Get this backwards and every
 *     carrier delay lands on internal ops, because ops owns the delivery stage
 *     that got pushed.
 *
 * ── SEGMENTS ────────────────────────────────────────────────────────────────
 *
 * Warehousing and business representation are not a race to a date. Their
 * chains carry segments: bounded ones (INBOUND / OUTBOUND / MANDATE / RENEWAL)
 * schedule normally with their own anchor and horizon; STEADY stages run on a
 * cadence, carry no weight, take no dates and never read as overdue. Weights
 * sum to 100 WITHIN a segment, which is why every calculation here is
 * per-segment rather than per-chain.
 *
 * A later segment with an anchor of its own BEGINS with that anchor: goods leave
 * the warehouse on a release order, weeks after they came in. Until it arrives
 * its stages have no dates, because nobody can know them, and once it does they
 * count from it. One without an anchor, the renewal of a mandate, is dated from
 * the opening, and its dates stand until it begins.
 */
"use strict";

const cal = require("./milestone.calendar");
const returns = require("./milestone.returns");

const HEALTH = {
  OK: "OK",
  DUE: "DUE",
  AT_RISK: "AT_RISK",
  DELAYED: "DELAYED",
  BREACH: "BREACH_FORECAST",
  DONE: "DONE",
  BLOCKED: "BLOCKED",
};

const OUTCOME = {
  NO_CHANGE: "NO_CHANGE",
  SHIFTED: "SHIFTED",
  BREACH: "BREACH_FORECAST",
  LOCK_RELEASED: "LOCK_RELEASED",
};

/**
 * Tenant-tunable policy; these defaults are the ones documented in the plan.
 *
 * `dueHours` is two working days. At forty-eight it was five, and a road file was
 * due soon from end to end the minute it was opened.
 */
const DEFAULT_POLICY = {
  earlyCompletion: "HOLD",          // PULL_ALWAYS: a stage's date follows work that runs early
  onFloorReached: "HOLD_AND_ALERT", // AUTO_RELEASE: a promised date that has passed moves with the work
  dueHours: 19,                   // inside this much working time → DUE
  emptyReturnDays: 1,             // an empty container nobody typed days for, after a delivery in the country
  emptyReminders: [2, 1, 0],      // days before the last free day on which somebody is told
};

const isDone = (s) => s.status === "DONE";
const isBlocked = (s) => s.status === "BLOCKED";
const isSteady = (s) => (s.segment || "MAIN") === "STEADY" || !!s.cadence;
const segmentOf = (s) => s.segment || "MAIN";
const asDate = (v) => (v instanceof Date ? v : v ? new Date(v) : null);
const weightOf = (s) => Math.max(0, s.weight || 0);
const total = (stages, of) => stages.reduce((sum, s) => sum + of(s), 0);
/** A commitment is a DAY, so it is kept until that day is over. */
const endOfDay = (spec, instant) => cal.dueBy(spec, cal.localDate(spec, instant));

/** Shares `hours` among stages by their weight, or alike when none has one. */
function distribute(stages, hours) {
  const weight = total(stages, weightOf);
  return new Map(stages.map((s) => [s.key, hours * (weight > 0 ? weightOf(s) / weight : 1 / stages.length)]));
}

/**
 * When a finished stage lets the next one start.
 *
 * Done on the day it was due is done on time, at any hour of it, so what follows
 * counts from that morning. Counted from the minute somebody pressed Complete, a
 * stage ticked at four in the afternoon pushed every date behind it, and a file
 * kept to the day from end to end was said to be missing its delivery.
 */
function freeFrom(spec, s) {
  const at = asDate(s.completedAt);
  const due = asDate(s.plannedDue);
  if (!at || !due || cal.localDate(spec, at) !== cal.localDate(spec, due)) return at;
  return cal.fromLocal(spec, { ...cal.toLocal(spec, at), min: 0 });
}

/**
 * When a part begins, and when it is usually over, on a file nobody gave a date.
 *
 * This is the app's own estimate, not a promise a person made.
 *
 * AN AGREEMENT is a service counted in months whose chain has several parts: a
 * mandate of a year. Its months are how long it RUNS. Setting it up takes the
 * days its template gives that part, and its renewal is decided the day it runs
 * out. Planned like a shipment, "mandate signed" was due two months in, and the
 * representation went live the day it ended.
 */
function usualPlan(spec, usual, { begun, opened, days, agreement, endsWithIt }) {
  if (agreement && endsWithIt) {
    const target = endOfDay(spec, cal.addDuration(spec, opened, usual));
    return { begun: cal.addWorkingDays(spec, target, -days), target };
  }
  const over = agreement ? cal.addWorkingDays(spec, begun, days) : cal.addDuration(spec, begun, usual);
  return { begun, target: endOfDay(spec, over) };
}

/** A stage nobody can date. A finished one keeps the dates it was finished with. */
const undated = (s, segment) => ({
  key: s.key, code: s.code, segment,
  baselineDue: s.baselineDue || null,
  plannedDue: isDone(s) ? s.plannedDue || null : null,
  forecastDue: isDone(s) ? s.forecastDue || null : null,
  health: isDone(s) ? HEALTH.DONE : isBlocked(s) ? HEALTH.BLOCKED : HEALTH.OK,
  outcome: OUTCOME.NO_CHANGE,
});

/**
 * Says how each open stage of one part stands against its day, asked in the order
 * they are worked through.
 *
 * LATE is the stage that holds the others up, and the delivery once its day has
 * passed (rule 4). AT RISK IS ABOUT THE WORK BEFORE IT (owner, 23/12/2026): a
 * stage it waits for has missed its day. Counted in hours before the date, as it
 * was, a file opened a minute ago had six stages of fourteen at risk with nothing
 * late, so nobody could tell which orange one to act on.
 *
 * `missed` is a promise a person made to the client, and its day has passed.
 */
function healthReader(now, policy) {
  const spec = policy.calendar;
  let behind = false;
  return (stage, day, missed = false) => {
    const due = day ? endOfDay(spec, day) : null;
    const over = !!due && now > due;
    const waits = behind;
    behind = behind || over;
    if (isBlocked(stage)) return HEALTH.BLOCKED;
    if (missed) return HEALTH.BREACH;
    if (!due) return HEALTH.OK;
    // The shipping line charges from that day on, whatever else is late.
    if (over && (!waits || stage.isTargetLock || stage.wayBack)) return HEALTH.DELAYED;
    if (waits) return HEALTH.AT_RISK;
    return cal.workingHoursBetween(spec, now, due) <= policy.dueHours ? HEALTH.DUE : HEALTH.OK;
  };
}

/** The stage with the day its container is due back as its own, or null when it has none.
 *  A day the app works out is never before the work listed ahead of it (`after`); the
 *  shipping line's is what it is. */
function onItsDay(spec, s, { after = null, ...known }) {
  const due = returns.dueBack(spec, s.wayBack, known);
  const day = due && after && after > due && !returns.lastFreeDay(s.wayBack) ? endOfDay(spec, after) : due;
  return day && { ...s, plannedDue: day, manualDueOverride: day };
}

/** Open stages whose dates stand as they are: nothing says how to move them. */
function standing(stages, segment, now, policy) {
  const healthOf = healthReader(now, policy);
  return stages.map((s) => (s.wayBack && s.wayBack.days !== null && onItsDay(policy.calendar, s, { now })) || s).map((s) => ({
    key: s.key, code: s.code, segment,
    baselineDue: s.baselineDue || null,
    plannedDue: s.plannedDue || null,
    forecastDue: s.manualDueOverride || s.forecastDue || s.plannedDue || null,
    health: healthOf(s, asDate(s.plannedDue) || asDate(s.baselineDue)),
    outcome: OUTCOME.NO_CHANGE,
  }));
}

/**
 * Recompute a chain.
 *
 * @param {Object}   input
 * @param {Array}    input.stages    ordered; each { key, seq, code, weight,
 *   offsetDays, ownerTier, isAnchor, isTargetLock, segment, cadence, status,
 *   completedAt, baselineDue, plannedDue, forecastDue, manualDueOverride, wayBack }.
 *   `wayBack` is an empty container coming back (milestone.returns): it takes no share
 *   of the time, it is due on the day the shipping line gives
 * @param {Date}     input.now
 * @param {Date}     input.openedAt  fallback anchor (the moment the file opened)
 * @param {Date}     [input.targetDate]  promised → eta, resolved by the caller.
 * @param {Object}   [input.usual]  { count, basis }: how long the service usually
 *   takes, for a file that was given no date. Neither of the two means "no
 *   horizon" and the chain keeps its offset dates.
 * @param {boolean}  [input.promised]  a person gave the client `targetDate`. Without
 *   it the delivery date is the app's estimate: it can be late, never a broken promise.
 * @param {string}   [input.replan]  a person changed the plan, so every open stage takes
 *   its new day, earlier or later. "DATE": the delivery moved, and the file starts a
 *   new plan. "SHARES": its stages did, and one that was late stays late.
 * @param {Object}   [input.calendar] CalendarSpec
 * @param {Object}   [input.policy]
 * @returns {{ stages: Array, meta: Object }}
 */
function computeSchedule({ stages = [], now, openedAt, targetDate = null, usual = null, promised = false, replan = null, calendar, policy = {} } = {}) {
  const spec = calendar || cal.DEFAULT_CALENDAR;
  const pol = { ...DEFAULT_POLICY, ...policy, calendar: spec };
  const nowAt = asDate(now) || new Date();
  const opened = asDate(openedAt) || nowAt;

  const ordered = stages.slice().sort((a, b) => Number(a.seq) - Number(b.seq));
  const bySegment = new Map();
  for (const s of ordered) {
    const seg = segmentOf(s);
    if (!bySegment.has(seg)) bySegment.set(seg, []);
    bySegment.get(seg).push(s);
  }

  const results = [];
  const meta = {
    provisional: false,
    breached: false,
    lockReleased: false,
    horizonHours: null,
    segments: {},
  };

  const agreement = !!usual && usual.basis === "MONTHS" && bySegment.size > 1;
  let first = null;

  for (const [segment, segStages] of bySegment) {
    // STEADY work runs on a cadence: no horizon, no dates, never overdue.
    if (segment === "STEADY" || segStages.every(isSteady)) {
      for (const s of segStages) results.push({ ...undated(s, segment), cadence: s.cadence || null, steady: true });
      continue;
    }
    first = first || segment;
    const later = segment !== first;

    // RULE 1: completed work is frozen and becomes the anchor.
    const done = segStages.filter(isDone);
    const open = segStages.filter((s) => !isDone(s));
    const finished = done.map((s) => freeFrom(spec, s)).filter(Boolean).sort((a, b) => a - b);

    // The schedule stays provisional until the segment's anchor stage lands —
    // a vessel berths when it berths, and pretending otherwise is what produced
    // the old engine's confidently wrong dates.
    const anchorStage = segStages.find((s) => s.isAnchor);
    const anchorMet = !anchorStage || isDone(anchorStage);
    if (!anchorMet) meta.provisional = true;

    for (const s of done) {
      results.push({
        key: s.key, code: s.code, segment,
        baselineDue: s.baselineDue || null,
        plannedDue: s.plannedDue || null,
        forecastDue: s.forecastDue || null,
        health: HEALTH.DONE,
        outcome: OUTCOME.NO_CHANGE,
        frozen: true,
      });
    }
    if (!open.length) continue;

    // Not begun: the release order that starts this work has not come, or the
    // renewal is a year away and the dates it was given stand.
    const beginsItself = later && !!anchorStage;
    if (later && !done.length && (beginsItself || open.some((s) => s.plannedDue))) {
      results.push(...(beginsItself ? open.map((s) => undated(s, segment)) : standing(open, segment, nowAt, pol)));
      continue;
    }
    let begun = (later && finished[0]) || opened;

    // RULE 3: the plan ends at the delivery, not at the end of the chain.
    //
    // "Delivery by 13 March" is a promise about DELIVERY. Spreading the time
    // across every remaining stage puts delivery days EARLY and pushes the
    // administrative tail (empty return, final invoice) past the date the client
    // was given, which reads as a breach of a promise nobody made about those
    // stages. So it is shared among the stages up to and including the delivery,
    // and it is over once that one is done.
    const lock = open.find((s) => s.isTargetLock) || segStages.find((s) => s.isTargetLock);
    const upTo = lock ? segStages.slice(0, segStages.indexOf(lock) + 1) : segStages;
    const ahead = lock && isDone(lock) ? [] : upTo.filter((s) => !isDone(s));
    // The date a file is given is about its first part: goods stored since then
    // leave on a day of their own. With neither a delivery stage nor a date it
    // keeps the end it was first planned with, so a service's usual duration can
    // be changed without moving the files already open.
    const firstEnd = upTo.findLast((s) => s.baselineDue);
    let target = asDate(lock && lock.plannedDue)
      || (later ? null : asDate(targetDate))
      || (lock ? null : asDate(firstEnd && firstEnd.baselineDue));
    if (!target && usual) {
      ({ begun, target } = usualPlan(spec, usual, {
        begun, opened, agreement,
        endsWithIt: later && !beginsItself,
        // The days its template gives this part; one for each stage when it gives none.
        days: Math.max(0, ...upTo.map((s) => s.offsetDays || 0)) || upTo.length,
      }));
    }

    // No date of any kind: keep whatever the offsets produced. The engine does not
    // invent an end it was not given.
    if (!target) {
      results.push(...standing(open, segment, nowAt, pol).map((r) => ({ ...r, noHorizon: true })));
      continue;
    }

    const isOver = (day) => !!day && nowAt > endOfDay(spec, day);
    // What is left still fits before the delivery until the day itself has passed.
    const over = ahead.length > 0 && isOver(target);
    const missed = over && promised && !later && !!lock;
    const released = missed && pol.onFloorReached === "AUTO_RELEASE";
    if (missed) meta.breached = true;
    if (released) meta.lockReleased = true;

    // The pace of the whole plan, per point of weight. It dates the stages after
    // the delivery, which are real work but no part of the promise, and what is
    // left once the delivery's day has passed. Measured on what is left of the
    // plan instead, every stage finished early slowed the ones after the delivery
    // down, and "file closed" drifted away by weeks.
    const weight = total(upTo, weightOf);
    const pace = weight > 0 ? cal.workingHoursBetween(spec, begun, target) / weight : 0;
    const hoursFrom = (start) => {
      const shares = over ? new Map() : distribute(ahead, cal.workingHoursBetween(spec, start, target));
      for (const s of open) if (!shares.has(s.key)) shares.set(s.key, weightOf(s) * pace);
      return shares;
    };

    // RULE 4: work is planned from the last stage finished, until the next one
    // misses its day. From then on it is planned from now: dating what follows
    // from a day already gone marked stage after stage late behind the one that was.
    const [next] = open;
    let start = finished[finished.length - 1] || begun;
    let hours = hoursFrom(start);
    const nextDay = replan === "DATE" ? cal.addWorkingHours(spec, start, hours.get(next.key)) : asDate(next.plannedDue);
    if (nowAt > start && (over || isOver(nextDay))) {
      start = nowAt;
      hours = hoursFrom(start);
    }
    if (ahead.length) {
      const left = over ? 0 : cal.workingHoursBetween(spec, start, target);
      meta.horizonHours = meta.horizonHours === null ? left : Math.min(meta.horizonHours, left);
      meta.segments[segment] = { horizonHours: left, anchorMet };
    }

    // Stages are placed by the RUNNING total, rounded once. Rounded one by one
    // they gained a few minutes over a chain, and a delivery due at closing time
    // was forecast for the next morning.
    const healthOf = healthReader(nowAt, pol);
    let cursor = cal.nextOpen(spec, start);
    let hoursSoFar = 0;
    let minutesPlaced = 0;
    let leaves = null;
    let arrives = lock && isDone(lock) ? asDate(lock.completedAt) : null;
    let waiting = false;
    for (const stage of open) {
      let s = stage;
      if (s.wayBack) {
        s = onItsDay(spec, s, { leaves, arrives: arrives || (lock ? null : cursor), after: cursor, now: nowAt });
        if (s && s.plannedDue > cursor) cursor = s.plannedDue;
      } else {
        hoursSoFar += hours.get(s.key);
        const minutes = Math.round(hoursSoFar * 60);
        if (minutes > minutesPlaced) cursor = cal.addWorkingHours(spec, cursor, (minutes - minutesPlaced) / 60);
        minutesPlaced = minutes;
      }
      // Nobody can say when the container is back, so nothing that waits for it has a day either.
      waiting = waiting || !s;
      if (waiting) {
        results.push(undated(stage, segment));
        continue;
      }
      // The plan ends on the delivery's own day, even one nobody works, and what
      // comes before it is never after it.
      const fits = ahead.includes(s) && !over && (s === lock || cursor > target) ? target : cursor;
      const forecast = asDate(s.manualDueOverride) || fits;
      if (returns.isExit(s)) leaves = forecast;
      if (s === lock) arrives = forecast;

      const own = asDate(s.plannedDue);
      let planned = own;
      if (s === lock) planned = released && forecast > target ? forecast : target;
      else if (!own || replan === "DATE") planned = forecast;
      // Late, and still open. Its day does NOT move: sliding it forward every time
      // the scanner runs is how a chain is permanently "on time" for a date it
      // keeps rewriting.
      else if (s === next && isOver(own)) planned = own;
      // Behind a late one, or put elsewhere by a person: it follows.
      else if (forecast > own || isOver(own) || replan) planned = forecast;
      // Early. The forecast improves; the day it is due does not, unless the
      // company chose otherwise.
      else if (pol.earlyCompletion === "PULL_ALWAYS") planned = forecast;
      if (ahead.includes(s) && !over && planned > target) planned = target;

      const same = own && planned.getTime() === own.getTime();
      const outcome = s === lock && released ? OUTCOME.LOCK_RELEASED
        : s === lock && missed ? OUTCOME.BREACH
          : same ? OUTCOME.NO_CHANGE : OUTCOME.SHIFTED;

      results.push({
        key: s.key, code: s.code, segment,
        // The baseline is written once and never again.
        baselineDue: s.baselineDue || forecast,
        plannedDue: planned,
        forecastDue: forecast,
        allocatedHours: hours.get(s.key),
        health: healthOf(s, planned, missed && s === lock),
        outcome,
      });
    }
  }

  const bySeq = new Map(ordered.map((s, i) => [s.key, i]));
  results.sort((a, b) => (bySeq.get(a.key) ?? 0) - (bySeq.get(b.key) ?? 0));
  return { stages: results, meta };
}

/**
 * RULE 5: attribute a completed stage's slip.
 *
 * Charged to the owner tier of THIS stage, because this is the stage that ran
 * long. The tiers whose forecasts move as a consequence are not at fault, and
 * an engine that cannot tell the difference produces a scorecard where internal
 * ops owns every carrier delay.
 *
 * `cause_reason_code` (force majeure — port strike, customs outage) is an
 * override the caller supplies; it is recorded ALONGSIDE the measured variance
 * rather than instead of it, so the excusal is auditable and the raw number
 * survives.
 */
function attributeVariance({ stage, completedAt, calendar, causeReasonCode = null }) {
  const spec = calendar || cal.DEFAULT_CALENDAR;
  const actual = asDate(completedAt) || new Date();
  const against = asDate(stage.plannedDue) || asDate(stage.baselineDue);
  if (!against) return { varianceHours: null, attributedTo: null, causeReasonCode, late: false };

  const late = actual > against;
  const hours = late
    ? cal.workingHoursBetween(spec, against, actual)
    : -cal.workingHoursBetween(spec, actual, against);

  return {
    varianceHours: Math.round(hours),
    // Only a slip is attributed. Charging a tier for finishing early would make
    // the scorecard unreadable — "who is costing us time" is the question.
    attributedTo: late ? (stage.ownerTier || "INTERNAL") : null,
    causeReasonCode: late ? causeReasonCode : null,
    late,
  };
}

module.exports = {
  computeSchedule,
  attributeVariance,
  distribute,
  HEALTH,
  OUTCOME,
  DEFAULT_POLICY,
};
