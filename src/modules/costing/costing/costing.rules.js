/**
 * Costing math (MOD-46, KB §6.7), pure. "What will this file cost us?", and
 * nothing else.
 *
 * NO VAT OF OURS (owner, 31/12/2026). The VAT we charge our client is no cost of
 * ours: the quotation adds it, from the charge's own sale rule. The only VAT a
 * costing knows is a SUPPLIER's (`lineAmounts`).
 *
 * NO MARGIN EITHER (§2.2). Margin is a pricing question, owned by the quotation.
 * `costing.margin_percent` is deprecated: kept nullable, never written.
 */
"use strict";
const { rounding: { round, sumOf } } = require("@praxis/shared");
const { UNLOCK_DECISION } = require("./costing.events");

const round2 = (n) => Math.round(n * 100) / 100;
const num = (v) => Number(v || 0);

/**
 * One line's amounts, whole in the sheet's currency (`decimals`). Everything
 * else on the sheet adds these up, so the lines and the total agree on the page
 * (E2E-83).
 *
 *   net          quantity x unit cost
 *   vat          the VAT its supplier charges us
 *   cost         what the line costs us. A charge paid for the client counts with
 *                its supplier's VAT, which nobody gives back to us. A service of
 *                ours counts before VAT, unless the company recovers none
 *                (`vat_not_recovered`, 16642).
 *   recoverable  the supplier's VAT on a service of ours: we pay it, and we get
 *                it back (445x). No cost, no margin.
 *   cash         what it takes to pay the supplier in full: the net and the VAT.
 *
 * The SQL twin is `COSTING_LINE` (shared/finance/line-money.sql.js); the two must
 * not drift.
 */
const vatIsCost = (l) => Boolean(l.is_disbursement || l.vat_not_recovered);

function lineAmounts(l = {}, decimals) {
  const net = round(num(l.qty) * num(l.unit_cost), decimals);
  const vat = round(num(l.upstream_vat_amount), decimals);
  const recoverable = vatIsCost(l) ? 0 : vat;
  const cash = sumOf([net, vat], decimals);
  return { net, vat, cost: vatIsCost(l) ? cash : net, recoverable, cash };
}

/**
 * A sheet's totals. `total_ttc` is the PLANNED COST, the one figure lists,
 * approval limits, key figures and the printed sheet call the total: the services
 * before VAT, the charges paid for the client with their supplier's VAT.
 */
function computeCosting(lines, decimals) {
  const priced = lines.map((l) => ({ ...lineAmounts(l, decimals), passedOn: Boolean(l.is_disbursement), vatIsCost: vatIsCost(l) }));
  const sum = (key, keep = () => true) => sumOf(priced.filter(keep).map((l) => l[key]), decimals);
  const passedOn = (l) => l.passedOn;
  return {
    service_cost: sum("net", (l) => !l.passedOn),
    disbursement_total: sum("net", passedOn),
    total_ht: sum("net"),
    // The VAT that is part of the cost: the suppliers', on what we pay for the
    // client, and on everything when the company recovers none.
    vat_total: sum("vat", (l) => l.vatIsCost),
    total_ttc: sum("cost"),
    // Kept for readers that summed the old shape; same value as total_ht.
    total_cost: sum("net"),
    // The same figure as vat_total since our own VAT left the costing. Its name
    // is in the seal of every costing signed before (canonical.js).
    upstream_vat_total: sum("vat", (l) => l.vatIsCost),
    recoverable_vat: sum("recoverable"),
    cash_budget: sum("cash"),
  };
}

/**
 * THE CASH BUDGET of a costing, or of some of its lines: what may be asked for to
 * pay its suppliers in full.
 *
 *     cash_budget = cost + recoverable_vat
 *
 * For whoever sets money against a costing (payment requests, their
 * reconciliation). `costing.service.budget` gives the same, line by line, with
 * what has been asked for and paid already.
 */
function cashBudget(lines, decimals) {
  const { total_ttc: cost, recoverable_vat, cash_budget } = computeCosting(lines, decimals);
  return { cost, recoverable_vat, cash_budget };
}

/** One line's cash budget (12771): what a payment request may draw against it. */
const lineTtc = (l, decimals) => lineAmounts(l, decimals).cash;

/**
 * The planned cost (`total_ttc`) in XAF at THIS sheet's own rate, as the franc is written
 * (`decimals`).
 *
 * The only figure any cross-costing sum may use. Summing `total_ttc` across
 * sheets adds a USD number to an XAF one, which is what the 360 did before
 * 12766 while the service-type rollup grouped by currency and got a different
 * answer for the same money.
 */
function toXaf(totalTtc, exchangeRateToXaf, decimals) {
  const rate = Number(exchangeRateToXaf);
  return round(num(totalTtc) * (Number.isFinite(rate) && rate > 0 ? rate : 1), decimals);
}

/**
 * Budget (costing) vs actual (cost_entry sum) for a file. The variance is the
 * budget less what was spent, as on Budget Reconciliation: above zero is money
 * left, below zero is over the budget.
 */
function reconcile(budgetTotalCost, actualTotal) {
  const b = num(budgetTotalCost);
  const a = num(actualTotal);
  const variance = round2(b - a);
  return { budget: round2(b), actual: round2(a), variance, variance_percent: b ? round2((variance / b) * 100) : null, over_budget: a > b };
}

/**
 * The frozen shape stored in `costing_approval_snapshot.lines`.
 *
 * Deliberately NOT the whole row. A snapshot is read for exactly one purpose —
 * telling a re-approver what moved — so it carries what a person compares
 * (what the charge is, which box it was for, how many, at what price, and
 * whether it was pass-through) and nothing else. Storing the full row would
 * mean every future column silently joins the frozen document and invites
 * someone to read history for a purpose it was never frozen for.
 *
 * Keyed on `dictionary_item_id` + `container_type_ref_id`, because that pair
 * is what makes a line the SAME line across an edit: `costing_line_id` does
 * not survive `replaceLines` (delete + re-insert), so diffing on it would
 * report every line as removed-and-added on every save.
 */
function snapshotLines(lines = [], decimals) {
  return lines.map((l) => ({
    key: lineKey(l),
    dictionary_item_id: l.dictionary_item_id || null,
    container_type_ref_id: l.container_type_ref_id || null,
    label: l.label || "",
    qty: num(l.qty),
    unit_cost: num(l.unit_cost),
    is_disbursement: l.is_disbursement === true,
    amount: lineAmounts(l, decimals).net,
    // Only on a sheet still being worked on: an approved one has every price.
    ...(l.price_missing ? { price_missing: true } : {}),
  }));
}

/**
 * The identity of a line across an edit.
 *
 * A charge priced per container type is several lines that share a dictionary
 * item and differ only by box, so both halves are needed: demurrage on a 45'HC
 * and demurrage on a 40'HC are different lines, and neither is "the demurrage
 * line". A free-typed line with no dictionary item falls back to its label,
 * which is the only thing it has — renaming such a line reads as a removal plus
 * an addition, which is honest rather than clever.
 */
function lineKey(l = {}) {
  return [
    l.dictionary_item_id || `label:${String(l.label || "").trim().toLowerCase()}`,
    l.container_type_ref_id || "-",
  ].join("|");
}

/**
 * What changed between the approved snapshot and the sheet as it now stands.
 *
 * The answer to "why is this approved costing open again", rendered for the
 * person being asked to approve it a second time. A demurrage that grew because
 * the box sat three extra days is one changed line among fourteen, and an
 * approver re-reading all fourteen to find it will not find it.
 *
 * Unchanged lines are COUNTED, not listed — the point of the block is that it
 * is short.
 *
 * @param {Array} before snapshot lines (from `snapshotLines`)
 * @param {Array} after  the sheet's current lines
 * @param {number} decimals the sheet's currency's own
 * @returns {{added, changed, removed, unchanged_count, delta_ht, before_ht, after_ht, has_changes}}
 */
/**
 * Which prior line each payload line IS — the plan an in-place save follows
 * (12771).
 *
 * ── WHY LINE IDENTITY SUDDENLY MATTERS ─────────────────────────────────────
 *
 * `replaceLines` used to delete every line and re-insert, so every
 * `costing_line_id` changed on every DRAFT save. A cash request claims a budget
 * line BY ID, so that link would break at exactly the moment it matters — the
 * amendment. Matching on the logical key `diffLines` already uses means the
 * amendment diff and the budget link agree on what "the same line" is.
 *
 * A QUEUE PER KEY, not a lookup. Two lines can legitimately share one — the
 * same charge priced for a 20' and a 40' box is one item and two container
 * types, but a hand-typed sheet can repeat a label outright — so matches pop in
 * order and a repeat keeps its position instead of being paired arbitrarily.
 *
 * Pure, and it returns a PLAN rather than performing it: the caller decides
 * what columns to write, and the refusal to delete a claimed budget line
 * happens before anything is written.
 *
 * @returns {{writes: Array<{index:number,id:string|null}>, keptIds: string[], dropped: object[]}}
 */
function planLineWrites(prior = [], lines = []) {
  const pool = new Map();
  for (const p of prior) {
    const k = lineKey(p);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(p);
  }
  const writes = [];
  const keptIds = [];
  lines.forEach((l, index) => {
    const queue = pool.get(lineKey(l));
    const match = queue && queue.length ? queue.shift() : null;
    if (match) keptIds.push(match.costing_line_id);
    writes.push({ index, id: match ? match.costing_line_id : null });
  });
  // Whatever the pool still holds is what this save removes.
  return { writes, keptIds, dropped: [...pool.values()].flat() };
}

/** The figures of a line that a comparison weighs. */
const figuresOf = (l, decimals) => {
  const { net, vat } = lineAmounts(l, decimals);
  return { qty: num(l.qty), unit_cost: num(l.unit_cost), amount: net, supplier_vat: vat, is_disbursement: l.is_disbursement === true };
};

/**
 * The lines of a version, each beside the approved line it replaces (CST-18).
 *
 * Paired as the approval will write them (`planLineWrites`), so what the
 * approver reads is what happens. Every figure on the line counts: the same
 * money in another quantity, or a supplier's VAT alone, is not the line that was
 * approved.
 *
 * @returns {{lines: object[], dropped: object[]}} each line with `change`: null,
 *   `{kind: "ADDED"}` or `{kind: "CHANGED", was}`; and the approved lines that go
 */
function markLines(now = [], next = [], decimals, read = figuresOf) {
  const { writes, dropped } = planLineWrites(now, next);
  const byId = new Map(now.map((l) => [l.costing_line_id, l]));
  const lines = next.map((l, i) => {
    if (!writes[i].id) return { ...l, change: { kind: "ADDED" } };
    const was = read(byId.get(writes[i].id), decimals);
    const is = read(l, decimals);
    return { ...l, change: Object.keys(was).some((k) => was[k] !== is[k]) ? { kind: "CHANGED", was } : null };
  });
  return { lines, dropped };
}

/**
 * What `markLines` found, as the short lists a reader is shown: the lines that did
 * not move are counted. A changed line says in `was` and `is` every figure it had
 * and has (`read`), so one whose amount stands still says what moved.
 */
function listChanges({ lines, dropped }, decimals, read = figuresOf) {
  const kind = (k) => lines.filter((l) => l.change && l.change.kind === k);
  const brief = (l) => snapshotLines([l], decimals)[0];
  return {
    added: kind("ADDED").map((l) => ({ ...brief(l), delta: brief(l).amount })),
    changed: kind("CHANGED").map((l) => ({
      ...brief(l), was_qty: l.change.was.qty, was_unit_cost: l.change.was.unit_cost, was_amount: l.change.was.amount,
      delta: round(brief(l).amount - l.change.was.amount, decimals), was: l.change.was, is: read(l, decimals),
    })),
    removed: dropped.map((l) => ({ ...brief(l), delta: -brief(l).amount })),
    unchanged_count: lines.filter((l) => !l.change).length,
  };
}

/**
 * What the author corrected in a costing since its approver refused it (CST-39).
 * The approver is told "nothing" only when it is so: a line's name and family
 * count beside its figures, and so do the currency, the rate and the remarks.
 *
 * `before` is the sheet as it was refused and `now` as it stands, each
 * `{lines, currency, exchange_rate_to_xaf, remarks, total_ttc}`. The totals are
 * the planned cost, the one the approver reads. Two currencies are not subtracted
 * from each other: the lines are then not compared. Pure.
 *
 * @returns {{total, currency, was_currency, rate, remarks, added, changed, removed, unchanged_count, has_changes}}
 *   `was_currency` is null when it is still the same, and `rate` is `{from, to}`
 *   only when it moved
 */
function sinceRefused(before, now, decimals) {
  const words = (v) => String(v || "").trim();
  const read = (l, d) => ({ ...figuresOf(l, d), label: words(l.label), family: words(l.client_heading) || null });
  const wasCurrency = before.currency === now.currency ? null : before.currency;
  const rate = { from: num(before.exchange_rate_to_xaf), to: num(now.exchange_rate_to_xaf) };
  // The refused lines are kept without the id they had: their place says which is which.
  const kept = (before.lines || []).map((l, i) => ({ ...l, costing_line_id: `refused-${i}` }));
  const marked = wasCurrency ? { lines: [], dropped: [] } : markLines(kept, now.lines || [], decimals, read);
  const facts = {
    total: { from: num(before.total_ttc), to: num(now.total_ttc) },
    currency: now.currency,
    was_currency: wasCurrency,
    rate: wasCurrency || rate.from === rate.to ? null : rate,
    remarks: words(before.remarks) !== words(now.remarks),
    ...listChanges(marked, decimals, read),
  };
  return {
    ...facts,
    has_changes: Boolean(wasCurrency || facts.rate || facts.remarks || facts.total.from !== facts.total.to
      || facts.added.length || facts.changed.length || facts.removed.length),
  };
}

function diffLines(before = [], after = [], decimals) {
  const prior = new Map((before || []).map((l) => [l.key || lineKey(l), l]));
  const now = snapshotLines(after || [], decimals);

  const added = [];
  const changed = [];
  let unchangedCount = 0;

  for (const line of now) {
    const was = prior.get(line.key);
    if (!was) {
      added.push({ ...line, delta: line.amount });
      continue;
    }
    prior.delete(line.key);
    const wasAmount = round(was.amount, decimals);
    // Quantity and unit cost are compared through the amount they produce: a
    // line re-keyed from 1 × 800,000 to 2 × 400,000 costs the same and is not
    // the change an approver is looking for.
    if (wasAmount !== line.amount || line.price_missing) {
      changed.push({
        ...line,
        was_qty: num(was.qty),
        was_unit_cost: num(was.unit_cost),
        was_amount: wasAmount,
        delta: round2(line.amount - wasAmount),
      });
    } else {
      unchangedCount += 1;
    }
  }

  // Whatever the snapshot still holds was on the approved sheet and is not on
  // this one.
  const removed = [...prior.values()].map((l) => ({
    ...l,
    delta: round(-num(l.amount), decimals),
  }));

  const beforeHt = sumOf((before || []).map((l) => l.amount), decimals);
  const afterHt = sumOf(now.map((l) => l.amount), decimals);

  return {
    added,
    changed,
    removed,
    unchanged_count: unchangedCount,
    before_ht: beforeHt,
    after_ht: afterHt,
    delta_ht: round2(afterHt - beforeHt),
    delta_percent: beforeHt ? round2(((afterHt - beforeHt) / beforeHt) * 100) : null,
    has_changes: added.length > 0 || changed.length > 0 || removed.length > 0,
  };
}

/** The planned cost a costing was last approved with, and the one it has now: one total everywhere (CST-18). */
const totalSince = (snapshot, costing) => ({ from: num(snapshot.total_ttc), to: num(costing.total_ttc) });

/**
 * The lifecycle, in words a person reads.
 *
 * A PAIR, never a pre-joined bilingual string — the transit order's lesson
 * (transit_order.rules.js): a projection that joins the two halves leaves
 * `cfg.language` nothing to decide, so a document configured `fr` prints the
 * English half too. Every label that reaches a template leaves here as
 * {fr, en} and the template picks a side.
 *
 * It lives with the rules rather than with the document because the worksheet
 * and the printed sheet must call the same state the same thing — the legacy
 * costing printed `SUBMITTED_FOR_VALIDATION` on an A4 page.
 */
const STATUS_WORDS = {
  DRAFT: { fr: "Brouillon", en: "Draft" },
  SUBMITTED_FOR_VALIDATION: { fr: "À valider", en: "To validate" },
  SUBMITTED_FOR_APPROVAL: { fr: "À approuver", en: "To approve" },
  APPROVED_LOCKED: { fr: "Approuvé", en: "Approved" },
  UNLOCK_REQUESTED: { fr: "Réouverture demandée", en: "Unlock requested" },
  REJECTED: { fr: "Rejeté", en: "Rejected" },
};
const statusWords = (status) => STATUS_WORDS[String(status || "").toUpperCase()]
  || { fr: String(status || ""), en: String(status || "") };

/**
 * Which pending states can be chased, and what the reminder is asking for
 * (12774). A sheet that is DRAFT, APPROVED_LOCKED or REJECTED has nobody
 * waiting on it, so there is nothing to send and the service refuses.
 */
const NUDGE_STAGE = {
  SUBMITTED_FOR_VALIDATION: "VALIDATION",
  SUBMITTED_FOR_APPROVAL: "APPROVAL",
};

/**
 * How many reminders one costing may send in a day. The owner's instruction,
 * verbatim: *"we can notify just thrice a day. No more! To avoid mounting
 * pressure on CEO."*
 *
 * Here rather than in a setting because it is a restraint the product places on
 * its users, not a preference they tune — a configurable ceiling on nagging is
 * a ceiling that gets raised. Per COSTING per day, not per recipient: a
 * director with ten sheets waiting has ten real decisions and should hear about
 * each; what must not happen is one sheet arriving eleven times.
 */
const NUDGE_DAILY_LIMIT = 3;

/**
 * The budget ledger, derived from the raw rows `costing.repo.budgetForCosting`
 * returns (12771). A line's `budget` is the cash it may draw (`cashBudget`):
 * what it costs us, and the VAT we recover from its supplier.
 *
 * The SQL does the aggregation — one query rather than fetching every cash
 * request to add them up — and this does the arithmetic a person reads:
 * Remaining, whether a line is over-consumed, and the same four totals for the
 * sheet. Pure, so the identical numbers can be rendered on the worksheet,
 * printed on the voucher and asserted in a test.
 *
 * REMAINING MAY BE NEGATIVE, and that is the point (owner decision Q6). An
 * approved costing line amended DOWN below what has already been committed is
 * legal: the ledger shows the line over-consumed, the reason names the
 * amendment, and the balance is settled in reconciliation. Clamping it at zero
 * would hide exactly the case somebody has to act on.
 */
function summariseBudget(rows = []) {
  const lines = rows.map((r) => {
    const budget = round2(num(r.budget));
    const committed = round2(num(r.committed));
    const remaining = round2(budget - committed);
    return {
      ...r,
      qty: num(r.qty),
      unit_cost: num(r.unit_cost),
      net: round2(num(r.net)),
      vat: round2(num(r.vat)),
      cost: round2(num(r.cost)),
      recoverable_vat: round2(num(r.recoverable_vat)),
      budget,
      committed,
      // Awaiting a decision, so it consumes nothing — it is here so a validator
      // can see that headroom is already spoken for before adding to the queue.
      pending: round2(num(r.pending)),
      // Apportioned: instalments are paid against the request, not its lines.
      disbursed: round2(num(r.disbursed)),
      remaining,
      over_committed: remaining < 0,
    };
  });
  const sum = (k) => round2(lines.reduce((s, l) => s + l[k], 0));
  return {
    lines,
    totals: {
      cost: sum("cost"),
      recoverable_vat: sum("recoverable_vat"),
      budget: sum("budget"),
      committed: sum("committed"),
      pending: sum("pending"),
      disbursed: sum("disbursed"),
      remaining: sum("remaining"),
      over_committed_lines: lines.filter((l) => l.over_committed).length,
    },
  };
}

/* ── The boxes at the foot of the printed costing (CST-08) ────────────────── */

/** The statuses in which a costing stands approved: a reopening that was only
 *  asked for changes nothing until it is granted. */
const APPROVED_STATUSES = new Set(["APPROVED_LOCKED", "UNLOCK_REQUESTED"]);
const DECIDED = new Set(["APPROVED", "VALIDATED"]);

/**
 * The approval tasks of the run a costing is in, or was approved by.
 *
 * A costing can go round more than once: unlocked and submitted again, or its
 * chain closed and reopened. Only the last round speaks for the sheet, so a
 * round ends at the unlock, and at a task that was cancelled or refused before
 * another was opened. A decision taken on the costing itself (no chain) carries
 * no `workflow_id` and is not a step: an unlock request is one of those.
 */
function lastRun(tasks = [], unlockedAt = null) {
  const since = unlockedAt ? new Date(unlockedAt).getTime() : null;
  const run = [];
  for (const t of tasks) {
    if (!t.workflow_id) continue;
    if (since !== null && new Date(t.created_at).getTime() < since) continue;
    const last = run[run.length - 1];
    if (last && last.status === "REJECTED") run.length = 0;
    if (t.status === "CANCELLED") run.length = 0;
    else run.push(t);
  }
  return run;
}

/**
 * One box per approver (CST-08, review of 22/12/2026: "one approver means one
 * box"), in the order they decide:
 *
 *   approved   the steps that approved THIS sheet, as they were taken. A chain
 *              edited afterwards does not redraw a paper already approved;
 *   waiting    the steps taken, the one it waits on, then the rest of the chain;
 *   draft      the chain as it is set today, for this amount, unsigned.
 *
 * A step nobody decided (a line manager step with no manager) is no approver
 * and has no box. A costing with no chain is approved by one person, on its own
 * screen, so it has one box.
 *
 * Pure. `tasks` oldest first (repo.approvalTrail); `steps` the chain's live
 * steps that apply to the amount, in order. Each box:
 * `{ kind, by_line_manager, role, name, title, at }`, with `name`, `title` and
 * `at` null until it is decided.
 */
function approvalBoxes({ status, unlocked_at: unlockedAt = null, tasks = [], steps = [], approver = null } = {}) {
  const box = (s, t = null) => ({
    kind: s.step_kind === "VALIDATE" ? "VALIDATE" : "APPROVE",
    by_line_manager: s.approver_kind === "LINE_MANAGER",
    role: s.role_name || null,
    name: t ? t.acted_by_name || null : null,
    title: t ? t.acted_by_title || null : null,
    at: t ? t.acted_at || null : null,
  });
  const open = steps.map((s) => box(s));
  const one = (who) => [{ kind: "APPROVE", by_line_manager: false, role: null, name: null, title: null, at: null, ...who }];

  if (APPROVED_STATUSES.has(status)) {
    const taken = lastRun(tasks, unlockedAt).filter((t) => DECIDED.has(t.status)).map((t) => box(t, t));
    return taken.length ? taken : one(approver);
  }
  if (status === "SUBMITTED_FOR_APPROVAL" || status === "REJECTED") {
    const run = lastRun(tasks, unlockedAt).filter((t) => t.status !== "SKIPPED");
    if (run.length) {
      const reached = Number(run[run.length - 1].step_seq);
      return [
        ...run.map((t) => box(t, DECIDED.has(t.status) ? t : null)),
        ...steps.filter((s) => Number(s.step_seq) > reached).map((s) => box(s)),
      ];
    }
  }
  return open.length ? open : one(null);
}

/* ── Sent back by an approver ─────────────────────────────────────────────── */

const RETURNABLE = new Set(["DRAFT", "REJECTED"]);
const actedAt = (t) => new Date(t.acted_at || t.created_at || 0).getTime();
const asReturn = (t) => ({ at: t.acted_at || t.created_at || null, by_name: t.acted_by_name || null, reason: t.note || null });
const byDay = (a, b) => actedAt(a) - actedAt(b);
/** What was decided on the costing itself, oldest first. Refusing to reopen an
 *  approved costing, or its next version (15872), is not a decision on it: it
 *  stays approved. */
const decisionsOn = (tasks) => tasks
  .filter((t) => (DECIDED.has(t.status) || t.status === "REJECTED") && t.decision_label !== UNLOCK_DECISION && !t.of_rejected_version)
  .sort(byDay);

/**
 * Every time an approver sent this costing back, oldest first: when, who, and
 * the reason they gave. The Trail still says it once the costing is corrected
 * and approved. `tasks` is repo.approvalTrail. Pure.
 */
const returnsOf = (tasks = []) => decisionsOn(tasks).filter((t) => t.status === "REJECTED").map(asReturn);

/** Every next version an approver refused, for the Trail: the approved sheet went on as it was. Pure. */
const versionsRejected = (tasks = []) => tasks.filter((t) => t.of_rejected_version && t.status === "REJECTED").sort(byDay).map(asReturn);

/**
 * The return its author has still to answer, or null: the costing is back in
 * their hands and the last decision on it was a rejection. A costing refused
 * before a rejection returned it to Draft keeps the status REJECTED, and may
 * hold no decision to read. Pure.
 */
function sentBack({ status, updated_at: updatedAt = null } = {}, tasks = []) {
  if (!RETURNABLE.has(status)) return null;
  const last = decisionsOn(tasks).pop();
  if (last && last.status === "REJECTED") return asReturn(last);
  return status === "REJECTED" ? { at: updatedAt, by_name: null, reason: null } : null;
}

/** Who gave the last approval, for the Trail. Pure. */
function approvedBy(tasks = []) {
  const last = decisionsOn(tasks).filter((t) => t.status === "APPROVED").pop();
  return (last && last.acted_by_name) || null;
}

module.exports = {
  approvalBoxes, lastRun, returnsOf, versionsRejected, sentBack, approvedBy,
  computeCosting, cashBudget, lineAmounts, lineTtc, summariseBudget, reconcile, toXaf,
  snapshotLines, diffLines, totalSince, markLines, listChanges, sinceRefused, lineKey, planLineWrites, statusWords,
  NUDGE_STAGE, NUDGE_DAILY_LIMIT,
};
