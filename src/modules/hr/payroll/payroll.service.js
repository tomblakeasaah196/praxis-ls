/**
 * Payroll (MOD-17). Orchestrates a monthly run: create → compute (over the active
 * employee roster) → SoD lifecycle → post to the ledger. The arithmetic lives in
 * payroll.rules (verified against KB §9); this service handles state, snapshots
 * the rates in force, and posts a balanced payroll journal on validation.
 *
 * Run lifecycle (schema): OPEN → COMPUTED → SUBMITTED → APPROVED → VALIDATED →
 * DISBURSED, or REJECTED. Segregation of duties: whoever computes shouldn't be
 * the sole approver — enforced via RBAC on the transition routes.
 *
 * GL posting is part of validation (PAY-03, 10/12/2026): the balanced entry
 * (661/664 debit; 431/447/422 credit) is written in the same transaction as the
 * move to VALIDATED, into the Payroll journal (PAIE). If it cannot be posted the
 * run stays APPROVED, nothing it touched moves, and the person is told why in
 * plain words. Until then a failed posting was logged and the run carried on to
 * DISBURSED with no entry and nothing on screen.
 *
 * The one month that validates without an entry is a month BEFORE THE BOOKS
 * START (owner, 10/12/2026: the books start on 01/01/2027): it is paid, and the
 * run page says it was not posted and why. Its amounts are opening balances.
 */
"use strict";
const repo = require("./payroll.repo");
const earningRepo = require("./earning.repo");
const advances = require("./salary_advance.service");
const events = require("./payroll.events");
const { computePayslip, DEFAULTS } = require("./payroll.rules");
const inputs = require("./payroll.inputs");
const posting = require("./payroll.posting");
const summary = require("./payroll.summary");
const payslipSeal = require("./payslip.seal");
const { logger } = require("../../../config/logger");
const payrollRates = require("../../../services/accounting/payroll-rates");
const journal = require("../../finance/journal_entry/journal_entry.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "payroll_run:" + id;

const TRANSITIONS = {
  OPEN: ["COMPUTED", "REJECTED"],
  COMPUTED: ["SUBMITTED", "OPEN", "REJECTED"],
  // COMPUTED: the approval chain sent the run back with a reason (APR-02,
  // owner 10/12/2026). Only the chain does that; see setStatus.
  SUBMITTED: ["APPROVED", "REJECTED", "COMPUTED"],
  APPROVED: ["VALIDATED", "REJECTED"],
  VALIDATED: ["DISBURSED"],
  DISBURSED: [],
  REJECTED: [],
};

async function createRun(client, { data, actor = {} }) {
  const existing = await repo.runByPeriod(client, data.entity_id, data.period_code);
  /* A REJECTED month is started again, not refused (14790). One run per entity
   * and period is a unique key, and REJECTED is terminal, so before this a
   * month that was turned down at approval could never be paid at all: "Start
   * December run" answered "already exists" for ever. Nothing reached the
   * ledger (posting happens at VALIDATED, which a rejected run never reached)
   * and nothing was recovered (instalments stay PENDING until then), so
   * clearing the computed lines and reopening the same row is safe, and it
   * keeps the rejection in the audit trail under the same reference. */
  if (existing && existing.status === "REJECTED") {
    await repo.deleteItems(client, existing.payroll_run_id);
    await advances.clearPending(client, { payrollRunId: existing.payroll_run_id });
    const row = await repo.updateRun(client, existing.payroll_run_id, { status: "OPEN", config_snapshot: {} });
    await audit(client, { actorUserId: actor.user_id || null, action: events.RUN_REOPENED, moduleKey: events.MODULE, entityRef: ref(row.payroll_run_id), before: existing, after: row });
    return row;
  }
  if (existing) throw new AppError("RUN_EXISTS", `A payroll run for ${data.period_code} already exists`, 409);
  const row = await repo.createRun(client, { entity_id: data.entity_id, period_code: data.period_code, status: "OPEN" });
  await emitEvent(client, { eventTypeKey: events.RUN_CREATED, moduleKey: events.MODULE, entityRef: ref(row.payroll_run_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.RUN_CREATED, moduleKey: events.MODULE, entityRef: ref(row.payroll_run_id), after: row });
  return row;
}

/** Compute a payslip for everybody employed during the month. Re-runnable while OPEN/COMPUTED. */
async function compute(client, { id, config = null, actor = {} }) {
  const run = await repo.findRun(client, id);
  if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
  if (!["OPEN", "COMPUTED"].includes(run.status)) {
    throw new AppError("RUN_LOCKED", `Cannot recompute a ${run.status} run`, 422);
  }
  /* ── Where a rate comes from, in three layers ─────────────────────────────
   *
   * G18 — the rates come from configuration, not from the request body.
   * Meeting 7 (1 Oct 2026), 01:20:56 added the middle layer: the effective-dated
   * `tax_code` rows the accountant maintains on Master data › Tax, which this
   * engine previously did not read at all. Amending CNPS there changed no
   * payslip, against what the tenant was told on that screen.
   *
   *   DEFAULTS          the floor, so a tenant with no PAYROLL codes still computes
   *   tax_code          the law, versioned, resolved AT THE RUN'S PERIOD END so a
   *                     January run uses the January rate however late it is run
   *   payroll_config    the per-entity override, which still wins (G18) — a
   *                     negotiated injury class is a deliberate decision and
   *                     overruling it silently would be the worse bug
   *
   * Only when NO stored config exists does a caller-supplied preview config fall
   * back in (fresh-tenant path), so two people can never compute the same run
   * differently once a config exists.
   */
  const asOf = periodEnd(run.period_code);
  const fromTax = await payrollRates.fromTaxCodes(client, asOf);
  const stored = await repo.configForPeriod(client, run.entity_id, asOf);
  const override = stored ? stored.config : config || {};
  const cfg = { ...DEFAULTS, ...fromTax, ...override };
  const bounds = inputs.periodBounds(run.period_code);
  // Employed for at least one day of the month: a leaver's last days are owed
  // and a hire for next month is not (repo.payrollRoster).
  const roster = await repo.payrollRoster(client, { entityId: run.entity_id, from: bounds.from, to: bounds.to });
  await repo.deleteItems(client, id);
  // A recompute starts from clean: instalments this run had merely PROPOSED are
  // dropped, so a second pass cannot stack a second bite onto the same month.
  // APPLIED ones are untouched — that period was validated and is not reopened.
  await advances.clearPending(client, { payrollRunId: id });

  const ids = roster.map((e) => e.employee_id);
  // Variable pay (appraisal rewards etc.): taxed and contributory like salary.
  // Read-only here; the run marks them APPLIED on validate.
  const earnings = await earningRepo.pendingByEntityPeriod(client, run.entity_id, run.period_code);
  const earningsByEmployee = {};
  for (const e of earnings) earningsByEmployee[e.employee_id] = e.lines || [];
  // Standing pay lines (12765): transport, housing, responsibility. Until
  // 14790 nothing read them, so a contract's allowances were printed on the
  // contract and never paid.
  const allowances = await repo.allowancesForPeriod(client, { employeeIds: ids, from: bounds.from, to: bounds.to });

  /* ── What the month actually did (0697/0698) ────────────────────────────
   *
   * TIME NOT WORKED comes off GROSS (the employee did not earn it, so CNPS and
   * IRPP are computed on the smaller figure), while a DEDUCTION comes off NET
   * (they earned the full salary and were taxed on it). Getting it backwards
   * overtaxes or undertaxes every affected employee.
   */
  const attendance = await repo.attendanceInputs(client, run.period_code);
  const reconciled = await repo.periodReconciled(client, run.period_code);
  // EVERY plan due, in the order the cap is spent in. Keyed by employee as a
  // list: the map it replaced kept one plan per person, so somebody repaying an
  // advance and a loan had one of them silently skipped every month.
  const dueList = await advances.dueForPeriod(client, { periodCode: run.period_code, entityId: run.entity_id });
  const plansByEmployee = {};
  for (const a of dueList) (plansByEmployee[a.employee_id] ||= []).push(a);
  const ytdBefore = await repo.yearToDate(client, { employeeIds: ids, entityId: run.entity_id, periodCode: run.period_code });

  const totals = {
    gross: 0, net: 0, employer_charges: 0, attendance_deduction: 0, unpaid_leave_deduction: 0,
    advance_recovery: 0, cnps_employee: 0, cnps_employer: 0, irpp: 0, cac: 0, cfc_employee: 0,
    cfc_employer: 0, fne: 0, rav: 0, tdl: 0, benefits_in_kind: 0,
  };
  const warnings = [];
  let count = 0;
  for (const emp of roster) {
    const built = inputs.buildInputs({
      emp,
      periodCode: run.period_code,
      allowances: allowances[emp.employee_id] || [],
      earnings: earningsByEmployee[emp.employee_id] || [],
      attendance: attendance[emp.employee_id] || {},
      plans: plansByEmployee[emp.employee_id] || [],
    });
    if (built.employed.days <= 0) continue;
    const slip = computePayslip(emp, { ...built.opts, config: cfg });
    const att = attendance[emp.employee_id] || {};
    slip.employment = built.employed;
    // The counts behind the figures, so a payslip explains itself without a
    // second query, and "why is this less than last month?" is answerable on
    // the slip rather than by opening attendance.
    slip.attendance = {
      reconciled,
      late_days: Number(att.late_days || 0),
      absent_days: Number(att.absent_days || 0),
      unpaid_leave_days: Number(att.unpaid_leave_days || 0),
      waived_days: Number(att.waived_days || 0),
    };
    const ytd = ytdBefore[emp.employee_id] || {};
    // Year to date INCLUDING this month, which is what a payslip prints.
    slip.ytd = {
      gross: Math.round(Number(ytd.gross || 0)) + slip.gross,
      taxable: Math.round(Number(ytd.taxable || 0)) + slip.taxable_gross,
      cnps: Math.round(Number(ytd.cnps || 0)) + slip.employee.cnps_pension,
      irpp: Math.round(Number(ytd.irpp || 0)) + slip.employee.irpp + slip.employee.cac,
      net: Math.round(Number(ytd.net || 0)) + slip.net_pay,
    };

    // What the run intends to take from each plan. PENDING until validated.
    let recovered = 0;
    for (const d of slip.post_tax_deductions) {
      const planId = d.ref && d.ref.startsWith("salary_advance:") ? d.ref.slice("salary_advance:".length) : null;
      if (!planId) continue;
      if (d.amount > 0) {
        await advances.schedule(client, { advanceId: planId, periodCode: run.period_code, payrollRunId: id, amount: d.amount });
        recovered += d.amount;
      }
      const plan = (plansByEmployee[emp.employee_id] || []).find((x) => x.salary_advance_id === planId);
      // What the plan still holds once this month is taken: the payslip prints
      // it beside the line, and the employee reads it as "still owed".
      if (plan) Object.assign(d, { outstanding_after: Math.max(0, Math.round(Number(plan.outstanding) - d.amount)) });
    }

    // What the run page lists before anybody submits: each one names the
    // employee, so the screen can link straight to the line.
    const mine = [...built.warnings];
    for (const d of slip.post_tax_deductions) {
      if (d.legal_warning) mine.push({ code: d.legal_warning, label: d.label, ref: d.ref });
      if (d.limited_by && d.amount < d.requested) mine.push({ code: d.limited_by === "LEGAL_CAP" ? "CAPPED_BY_LAW" : "CAPPED_BY_NET", label: d.label, ref: d.ref, requested: d.requested, amount: d.amount });
    }
    if (slip.withholding_shortfall > 0) mine.push({ code: "WITHHOLDING_SHORTFALL", amount: slip.withholding_shortfall });
    slip.warnings = mine;
    for (const w of mine) warnings.push({ ...w, employee_id: emp.employee_id, employee_name: emp.full_name });

    await repo.insertItem(client, {
      payroll_run_id: id,
      employee_id: emp.employee_id,
      gross: slip.gross,
      net_pay: slip.net_pay,
      attendance_deduction: slip.absence_deduction,
      unpaid_leave_deduction: slip.unpaid_leave_deduction,
      advance_recovery: recovered,
      breakdown: slip,
    });
    totals.gross += slip.gross;
    totals.net += slip.net_pay;
    totals.employer_charges += slip.total_employer_charges;
    totals.attendance_deduction += slip.absence_deduction;
    totals.unpaid_leave_deduction += slip.unpaid_leave_deduction;
    totals.advance_recovery += slip.total_post_tax_deductions;
    totals.cnps_employee += slip.employee.cnps_pension;
    totals.cnps_employer += slip.employer.pension + slip.employer.family + slip.employer.injury;
    totals.irpp += slip.employee.irpp;
    totals.cac += slip.employee.cac;
    totals.cfc_employee += slip.employee.cfc;
    totals.cfc_employer += slip.employer.cfc;
    totals.fne += slip.employer.fne;
    totals.rav += slip.employee.rav;
    totals.tdl += slip.employee.tdl;
    totals.benefits_in_kind += slip.benefits_in_kind.reduce((n, l) => n + l.amount, 0);
    count += 1;
  }

  const updated = await repo.updateRun(client, id, { status: "COMPUTED", config_snapshot: cfg });
  await emitEvent(client, { eventTypeKey: events.COMPUTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { employees: count, totalGross: totals.gross, totalNet: totals.net } });
  await audit(client, { actorUserId: actor.user_id || null, action: events.COMPUTED, moduleKey: events.MODULE, entityRef: ref(id), after: updated });
  return {
    run: updated,
    item_count: count,
    // `attendance_reconciled: false` is not a detail. A month with no
    // reconciled days produces zero deductions, and that is "nobody looked",
    // not "nobody was late" — the screen must be able to say which.
    attendance_reconciled: reconciled,
    totals,
    warnings,
  };
}

/**
 * Move a run along its lifecycle.
 *
 * At VALIDATED every payslip is sealed in the validator's name (14820,
 * payslip.seal): `marks` is their own My Signature, loaded by the controller
 * on the identity connection, and `proof` the one confirmation that stands for
 * the whole run. The seals are best-effort and never undo the validation; the
 * returned run carries `sealing: { sealed, failed, reason }` so the page can
 * say what happened. The emails at DISBURSED are the caller's to queue, after
 * the transaction has committed (payslip.mail).
 */
async function setStatus(client, opts) {
  // Validation posts the ledger entry, so it is ONE transaction: a refused
  // posting leaves the run, its instalments, its earnings and its seals exactly
  // as they were (PAY-03). The other moves keep the shape they had.
  if (opts.status === "VALIDATED") return atomically(client, () => moveStatus(client, opts));
  return moveStatus(client, opts);
}

async function moveStatus(client, { id, status, actor = {}, viaChain = false, marks = null, proof = null, paidByRequest = false }) {
  // Paid means the money left, and money leaves through a payment request
  // (15530, BUILD_CONVENTIONS §1.1). Marking a run paid by hand used to flip
  // the status with no entry and no request behind it: the request's
  // disbursement marks it now (`markPaid`).
  if (status === "DISBURSED" && !paidByRequest) {
    throw new AppError("PAY_THROUGH_REQUEST", "A payroll is paid by its payment request. Use Request Payment on the run, then disburse the request.", 422);
  }
  // Validating locks the run, so two people pressing Validate at once cannot
  // post it twice: the second waits, then finds it VALIDATED and is refused.
  const before = status === "VALIDATED" ? await repo.findRunForUpdate(client, id) : await repo.findRun(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
  const allowed = TRANSITIONS[before.status] || [];
  if (!allowed.includes(status)) throw new AppError("INVALID_TRANSITION", `Cannot move payroll ${before.status} → ${status}`, 422);
  // Back to Computed from Submitted is the chain's rejection, never a button.
  if (before.status === "SUBMITTED" && status === "COMPUTED" && !viaChain) {
    throw new AppError("INVALID_TRANSITION", "A submitted run goes back to Computed only when its approver sends it back", 422);
  }
  // The validator's confirmation is settled before anything moves: a wrong
  // password refuses the validation, it does not leave it half-sealed.
  const settled = status === "VALIDATED" ? await payslipSeal.settleForRun(client, { runId: id, actor, proof }) : null;
  // Approving/rejecting directly while a chain is live would skip it (W4).
  if (status === "APPROVED" || status === "REJECTED") {
    await assertNoPendingChain(client, ref(id), { viaChain, what: "payroll run" });
  }

  let entry_id = before.entry_id;
  if (status === "VALIDATED" && !entry_id) {
    // Throws, in plain words, when the entry cannot be written; null only for
    // a month before the books start, or a run with nothing to post.
    entry_id = (await postRun(client, before, actor)).entry_id;
    if (entry_id) {
      await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    }
  }
  const patch = { status };
  if (entry_id) patch.entry_id = entry_id;
  const row = await repo.updateRun(client, id, patch);
  // Consume the variable-pay earnings this run paid, so they're paid once.
  if (status === "VALIDATED") {
    await earningRepo.markAppliedForRun(client, { runId: id, entityId: before.entity_id, periodCode: before.period_code });
    // The same rule for advances: PENDING instalments become APPLIED only when
    // the money is real, and any plan they finish settles in the same pass — so
    // a fully-recovered advance stops being taken from the next payslip without
    // anybody having to notice.
    await advances.applyForRun(client, { payrollRunId: id, actor });
  }
  const sealing = status === "VALIDATED"
    ? await payslipSeal.sealRun(client, { runId: id, actor, marks, settled })
    : null;
  // On submit-for-approval, open the tenant's payroll approval chain (APR-02).
  // It binds to payroll.submitted, which fires once per submission: the old
  // binding, payroll.status_changed, fires on every move, so an active chain on
  // it opened a second approval the moment the first was approved. No chain
  // active → autoApproved, and the manual APPROVED path is unchanged.
  if (status === "SUBMITTED") {
    // The chain's amount thresholds read the month's net payroll. It is a sum
    // of the items: `payroll_run` has no total column, and reading one that
    // does not exist sent every run up the chain as "no amount".
    const totals = await repo.runWithTotals(client, id);
    await executor.start(client, {
      eventTypeKey: events.SUBMITTED,
      entityRef: ref(id),
      amountXaf: totals ? Number(totals.net_total) : null,
      actorUserId: actor.user_id || null,
      // No chain: Approve on the run decides it, on the list meanwhile.
      fallback: { moduleKey: events.MODULE, label: "Payroll approval" },
    });
  }
  // The Approvals list follows the run. Approving or rejecting closes its
  // approval (the requester told, unless a chain did that already); an
  // approved run then waits on its validation, which is a decision too, and
  // closes when the run is validated or rejected.
  if (status === "APPROVED" || status === "REJECTED" || status === "VALIDATED" || status === "COMPUTED") {
    await decisions.settle(client, ref(id), {
      approved: status === "APPROVED" || status === "VALIDATED",
      actor,
      notifyRequester: !viaChain && status !== "VALIDATED",
    });
  }
  if (status === "APPROVED") {
    const totals = await repo.runWithTotals(client, id);
    await decisions.open(client, {
      entityRef: ref(id), moduleKey: events.MODULE, label: "Payroll validation",
      amountXaf: totals ? Number(totals.net_total) : null,
    });
  }
  await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { from: before.status, to: status } });
  await audit(client, { actorUserId: actor.user_id || null, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return sealing ? { ...row, sealing } : row;
}

/**
 * The run's payment request was disbursed in full (TRX-33): the run is paid.
 * Called by cash_request inside its transaction, never by a route; the 422
 * liability was cleared by the request's own posting (Dr 422 / Cr the paying
 * account), so this moves the status and nothing else.
 */
async function markPaid(client, { id, actor = {} }) {
  const run = await repo.findRun(client, id);
  if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
  if (run.status === "DISBURSED") return run;
  return moveStatus(client, { id, status: "DISBURSED", actor, paidByRequest: true });
}

/**
 * Post the run's balanced entry (payroll.posting) into the Payroll journal,
 * inside the caller's transaction. Returns `{ entry_id }`:
 *
 *   - the new entry's id;
 *   - `entry_id: null, before_books` for a month that ends before the
 *     company's books start, which is paid without an entry by decision;
 *   - `entry_id: null` for a run with nothing to post (no pay at all).
 *
 * Anything else THROWS `PAYROLL_NOT_POSTED` with a sentence a payroll officer
 * can act on. Never a silent null: twice before this a posting died on a
 * defect and nobody knew payroll had not reached the ledger, and on 10/12/2026
 * it was dying on every run (PAY-01).
 */
async function postRun(client, run, actor) {
  const items = await repo.listItems(client, run.payroll_run_id);
  const lines = posting.entryLines(items);
  if (!lines.length) return { entry_id: null };
  const entryDate = periodEnd(run.period_code);
  const month = posting.monthLabel(run.period_code);
  const booksStart = await journal.booksStart(client, run.entity_id);
  if (!booksStart) {
    throw new AppError("PAYROLL_NOT_POSTED", posting.refusal("NO_BOOKS", { month }), 422);
  }
  if (entryDate < booksStart) return { entry_id: null, before_books: booksStart };
  try {
    const out = await journal.postWithin(client, {
      entityId: run.entity_id,
      entryDate,
      journalCode: posting.JOURNAL,
      description: `Payroll ${run.period_code}`,
      sourceDocRef: ref(run.payroll_run_id),
      source: "SYSTEM_AUTO",
      lines,
      actor,
    });
    return { entry_id: out && out.entry ? out.entry.entry_id : null };
  } catch (err) {
    // The engine's own words stay in the log for whoever fixes it; the person
    // gets what happened and what to do about it.
    logger.error({ err, run: run.payroll_run_id, period: run.period_code }, "[payroll] ledger posting refused; the run is not validated");
    throw new AppError("PAYROLL_NOT_POSTED", posting.refusal(err && err.code, { month, err }), 422);
  }
}

/**
 * Post the entry of a run that was validated without one (PAY-01): the
 * November 2026 TEST run, and any run that went through while the books did
 * not exist. Once only: the run is locked, a run that has its entry is refused,
 * and an entry already written for it but never linked is linked rather than
 * posted again. A month before the books start is refused with the reason.
 */
async function postMissed(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const run = await repo.findRunForUpdate(client, id);
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (!["VALIDATED", "DISBURSED"].includes(run.status)) {
      throw new AppError("RUN_NOT_VALIDATED", "Only a validated or paid run can be posted from here. Validating a run posts it.", 422);
    }
    if (run.entry_id) throw new AppError("ALREADY_POSTED", "This run is already posted to the ledger.", 409);
    const linked = await repo.entryForRun(client, ref(id));
    let entryId = linked;
    if (!entryId) {
      const out = await postRun(client, run, actor);
      if (out.before_books) {
        throw new AppError("BEFORE_BOOKS", posting.refusal("BEFORE_BOOKS", { month: posting.monthLabel(run.period_code), booksStart: out.before_books }), 422);
      }
      if (!out.entry_id) throw new AppError("NOTHING_TO_POST", "This run has no pay to post.", 422);
      entryId = out.entry_id;
    }
    const row = await repo.updateRun(client, id, { entry_id: entryId });
    await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(id), before: run, after: row });
    return row;
  });
}

/**
 * One run, as its page reads it (14790): the run with its entity and totals,
 * every employee line with what the same person was paid the run before, and
 * the summary (payroll.summary) the page draws above the table.
 */
async function get(client, id) {
  const run = await repo.runWithTotals(client, id);
  if (!run) return null;
  const { last_rejection, pending_approval } = await approvalState(client, id, run.status);
  const rows = await repo.listItems(client, id);
  const previous = await repo.previousItems(client, { entityId: run.entity_id, periodCode: run.period_code });
  const items = rows.map((i) => {
    const p = previous[i.employee_id];
    return { ...i, previous_gross: p ? Number(p.gross) : null, previous_net: p ? Number(p.net_pay) : null };
  });
  // The run page says why a validated run has no entry: a month before the
  // books start is paid without one by decision; any other is offered Post to
  // the Ledger (PAY-01).
  const books_start = await journal.booksStart(client, run.entity_id);
  // Named while the run can still be changed: a paid run's list would be read
  // from what people are today, not from what they were.
  const { from, to } = inputs.periodBounds(run.period_code);
  const left_off = ["OPEN", "COMPUTED"].includes(run.status)
    ? summary.leftOff(await repo.leftOff(client, { entityId: run.entity_id, from, to, paidBefore: Object.keys(previous) }), { entityId: run.entity_id, to, previous })
    : [];
  return { ...run, items, left_off, summary: summary.summarize(items, previous), last_rejection, pending_approval, books_start };
}

/**
 * Where the run stands with its approval chain, for the run page:
 *  - `last_rejection`: why it was last sent back, who said so and when, while it
 *    waits to be submitted again (null once resubmitted, or if it never was);
 *  - `pending_approval`: who it waits on now, while it is submitted.
 * Users are read from LIVE, where identity lives, whichever schema this is.
 */
async function approvalState(client, id, status) {
  const none = { last_rejection: null, pending_approval: null };
  if (status !== "COMPUTED" && status !== "SUBMITTED") return none;
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const idp = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT at.status, at.note, at.acted_at, ws.step_seq,
            u.full_name AS acted_by_name, r.name AS role_name, au.full_name AS assigned_name
       FROM approval_task at
       LEFT JOIN workflow_step ws  ON ws.workflow_step_id = at.workflow_step_id
       LEFT JOIN ${idp}app_user u  ON u.user_id = at.acted_by
       LEFT JOIN ${idp}app_user au ON au.user_id = at.assigned_user_id
       LEFT JOIN ${idp}role r      ON r.role_id = at.assigned_role_id
      WHERE at.entity_ref = $1
      ORDER BY at.created_at DESC LIMIT 1`,
    [ref(id)],
  );
  const t = rows && rows[0];
  if (!t) return none;
  if (status === "COMPUTED" && t.status === "REJECTED") {
    return { ...none, last_rejection: { note: t.note || null, at: t.acted_at, by: t.acted_by_name || null } };
  }
  if (status === "SUBMITTED" && t.status === "PENDING") {
    return { ...none, pending_approval: { step: t.step_seq, waits_on: t.assigned_name || t.role_name || null } };
  }
  return none;
}
const list = (client, q) => repo.listRuns(client, q);
const listPage = (client, q) => repo.listRunsPage(client, q);
const myPayslips = (client, employeeId) => (employeeId ? repo.payslipsForEmployee(client, employeeId) : Promise.resolve([]));
/** One page of the caller's own payslips, with the total (My HR, Pay). */
const myPayslipsPage = (client, employeeId, q = {}) =>
  employeeId ? repo.payslipsPage(client, employeeId, q) : Promise.resolve({ rows: [], total: 0 });
/** The manager's view (profile 360): every stage of the run, because the
 *  question a manager asks is "has this month's payslip been computed for
 *  this person", not only "what have they been paid". */
const employeePayslips = (client, employeeId) =>
  employeeId ? repo.payslipsForEmployee(client, employeeId, { includeAll: true }) : Promise.resolve([]);

/**
 * Generate + download the caller's own payslip (self-service). The run item
 * must belong to the caller's employee record — nobody else's payslip is
 * reachable, whatever id is passed. Renders through the shared document
 * template (PAYSLIP) so the PDF is the same one payroll issues, then streams
 * the vaulted bytes.
 */
async function ownPayslipPdf(client, { runItemId, actor }) {
  const employeeId = actor.employee_id;
  if (!employeeId) throw new AppError("NO_EMPLOYEE", "No employee record on this account", 422);
  const owns = await repo.itemBelongsToEmployee(client, runItemId, employeeId);
  if (!owns) throw new AppError("NOT_FOUND", "No such payslip for you", 404);
  const { generate } = require("../../documents/template/template.service");
  const vault = require("../../vault/document_vault/document_vault.service");
  const out = await generate(client, { docType: "PAYSLIP", recordId: runItemId, actor });
  const { buffer } = await vault.fetchBytes(client, out.doc_id);
  return { buffer, doc: owns, verify: out.verify };
}

function periodEnd(periodCode) {
  const [y, m] = String(periodCode).split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // last day of month
}

// A cleared approval chain advances the run SUBMITTED → APPROVED (BUILD_CONVENTIONS §2/§5).
// Atomic (A-02): setStatus joins the approval's transaction through `atomically`.
onApproved.register(
  "payroll_run",
  (client, { id, actor }) => setStatus(client, { id, status: "APPROVED", actor: actor || {}, viaChain: true }),
  { atomic: true },
);
// A rejection sends it back to Computed, so HR corrects it and submits again
// (APR-02, owner 10/12/2026). The reason stays on the approval task and the
// run page shows it (`last_rejection` in get()).
onApproved.registerReject("payroll_run", (client, { id, actor }) => setStatus(client, { id, status: "COMPUTED", actor: actor || {}, viaChain: true }));

// ── PAY-06: a payroll rate changed on the Tax screen ────────────────────────

/**
 * Recompute every COMPUTED run a payroll rate change reaches (owner, 10/12/2026:
 * "Recompute automatically").
 *
 * A run is reached when its month ENDS on or after the new rate's date, because
 * `compute` reads the rates in force at the period end. Only COMPUTED runs: an
 * OPEN run has no payslips yet and will read the new rate when it is computed,
 * and from SUBMITTED on, the figures are in someone's hands for approval and
 * change only when they send the run back.
 *
 * Each run is recomputed on its own savepoint (or its own transaction when the
 * caller has none), so one that fails is rolled back alone, is NAMED in the
 * result with its reason, and does not undo the rate change or the other runs.
 * Never silent: the caller shows `failed` to the person who changed the rate.
 */
async function recomputeForRateChange(client, { from, actor = {} }) {
  const runs = await repo.computedRunsFrom(client, from);
  const out = { recomputed: [], failed: [] };
  for (const run of runs) {
    try {
      await isolated(client, () => compute(client, { id: run.payroll_run_id, actor }));
      out.recomputed.push({ payroll_run_id: run.payroll_run_id, period_code: run.period_code });
    } catch (err) {
      logger.error({ err, runId: run.payroll_run_id }, "payroll: recompute after a rate change failed");
      out.failed.push({ payroll_run_id: run.payroll_run_id, period_code: run.period_code, reason: err.message || String(err.code || err) });
    }
  }
  return out;
}

/** `fn` on a savepoint inside the caller's transaction, else in its own. */
async function isolated(client, fn) {
  let inTx = true;
  try {
    await client.query("SAVEPOINT payroll_recompute");
  } catch {
    inTx = false; // 25P01: not in a transaction block
  }
  if (!inTx) return atomically(client, fn);
  try {
    const result = await fn();
    await client.query("RELEASE SAVEPOINT payroll_recompute");
    return result;
  } catch (err) {
    await client.query("ROLLBACK TO SAVEPOINT payroll_recompute");
    await client.query("RELEASE SAVEPOINT payroll_recompute");
    throw err;
  }
}

/**
 * The PAYROLL tax codes, every version, for the Payroll page's Rates window.
 * Read from MOD-17 so a payroll officer sees the rates in use; changing one is
 * still the Tax screen's grant (MOD-07 edit), checked by its own route.
 */
async function rates(client) {
  const jurisdiction = await repo.payrollJurisdiction(client);
  if (!jurisdiction) return { jurisdiction: null, codes: [], own_injury_rates: [] };
  return {
    jurisdiction,
    codes: await repo.payrollCodes(client, jurisdiction.jurisdiction_id),
    own_injury_rates: await repo.ownInjuryRates(client),
  };
}

// ── G18: effective-dated rate configuration ─────────────────────────────────

/** Top-level keys a tenant may override. Anything else is a typo, not a rate. */
const CONFIG_KEYS = new Set(Object.keys(DEFAULTS));

const listConfig = (client, { entityId }) => repo.listConfig(client, entityId);

/**
 * Save a rate config effective on a date (the legacy's one-afternoon admin
 * task). Unknown keys are refused (a typo must not silently ride along), the
 * row is upserted per (entity, date), and every OPEN run of the entity whose
 * period ends on/after the effective date gets its preview snapshot refreshed
 * so the next compute and the on-screen numbers agree. VALIDATED/APPROVED
 * runs are untouched — past periods stay honest, which is the entire point.
 */
async function saveConfig(client, { entityId, effectiveDate, config = {}, actor = {} }) {
  if (!entityId) throw new AppError("VALIDATION_ERROR", "entity_id is required", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(effectiveDate || ""))) {
    throw new AppError("VALIDATION_ERROR", "effective_date must be YYYY-MM-DD", 422);
  }
  const clean = {};
  for (const [k, v] of Object.entries(config || {})) {
    if (!CONFIG_KEYS.has(k)) {
      throw new AppError("UNKNOWN_RATE", `"${k}" is not a payroll rate key`, 422, { config: [`unknown key "${k}"`] });
    }
    clean[k] = v;
  }
  const row = await repo.upsertConfig(client, { entityId, effectiveDate, config: clean, actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "payroll.config_saved", moduleKey: events.MODULE,
    entityRef: "payroll_config:" + row.payroll_config_id, after: { entity_id: entityId, effective_date: effectiveDate },
  });
  // Propagate the preview to OPEN runs of this entity whose period starts at
  // or after the effective date. Past (validated) runs are deliberately
  // untouched. The SAME three layers `compute` uses — a preview that skipped the
  // tax codes would show a rate the next compute does not use, which is the
  // class of bug this whole change is about.
  const fromTax = await payrollRates.fromTaxCodes(client, effectiveDate);
  await client.query(
    `UPDATE payroll_run SET config_snapshot = $1
      WHERE entity_id = $2 AND status IN ('OPEN','COMPUTED')
        AND period_code >= to_char(($3::date), 'YYYY-MM')`,
    [JSON.stringify({ ...DEFAULTS, ...fromTax, ...clean }), entityId, effectiveDate],
  );
  return row;
}

/**
 * The rates that WILL be used, and where each one came from.
 *
 * The visible half of the meeting-7 fix: the accountant amends a rate on Master
 * data › Tax and needs to see it land. Per key: the value in force, which layer
 * supplied it (`default` / `tax_code` / `override`), and — where a `payroll_config`
 * override contradicts a tax code — both numbers, so a stale override is
 * something a person can see rather than something they discover in a payslip.
 */
async function effectiveRates(client, { entityId, asOf = null }) {
  const date = asOf || new Date().toISOString().slice(0, 10);
  const fromTax = await payrollRates.fromTaxCodes(client, date);
  const stored = await repo.configForPeriod(client, entityId, date);
  const override = (stored && stored.config) || {};
  const resolved = { ...DEFAULTS, ...fromTax, ...override };
  const sourceOf = (k) => {
    if (Object.prototype.hasOwnProperty.call(override, k)) return "override";
    if (Object.prototype.hasOwnProperty.call(fromTax, k)) return "tax_code";
    return "default";
  };
  return {
    as_of: date,
    entity_id: entityId,
    rates: Object.keys(DEFAULTS).map((key) => ({ key, value: resolved[key], source: sourceOf(key) })),
    // A rate the tax codes supply and an override contradicts. Not an error —
    // an override is legitimate (G18) — but never silent again.
    conflicts: payrollRates.disagreements(fromTax, override),
    override_effective_date: (stored && stored.effective_date) || null,
  };
}

module.exports = { createRun, compute, recomputeForRateChange, rates, setStatus, markPaid, postMissed, get, list, listPage, myPayslips, myPayslipsPage, employeePayslips, ownPayslipPdf, saveConfig, listConfig, effectiveRates };
