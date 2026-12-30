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
const { DEFAULTS } = require("./payroll.rules");
const { prepare, changedSince, assertCountry, names } = require("./payroll.prepare");
const inputs = require("./payroll.inputs");
const posting = require("./payroll.posting");
const summary = require("./payroll.summary");
const payslipSeal = require("./payslip.seal");
const { logger } = require("../../../config/logger");
const payrollRates = require("../../../services/accounting/payroll-rates");
const journal = require("../../finance/journal_entry/journal_entry.service");
const { prepareRequest } = require("../../costing/cash_request/cash_request.prepare");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { assertNotOwn } = require("../../../shared/rbac/own-record");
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
  await assertCountry(client, data.entity_id);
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

/**
 * Compute a payslip for everybody employed during the month. Re-runnable while
 * OPEN or COMPUTED. What each payslip says is worked out in payroll.prepare;
 * this stores it.
 *
 * One transaction with the run locked (PAY-14): two people pressing Recompute
 * together put everybody on the run twice, and an error part way left a
 * Computed run with people missing.
 */
async function compute(client, { id, config = null, actor = {} }) {
  return atomically(client, async () => {
    const run = await repo.findRunForUpdate(client, id);
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (!["OPEN", "COMPUTED"].includes(run.status)) {
      throw new AppError("RUN_LOCKED", `Cannot recompute a ${run.status} run`, 422);
    }
    const { cfg, cover, lines } = await prepare(client, run, { preview: config });
    await repo.deleteItems(client, id);
    // A recompute starts from clean: instalments this run had merely PROPOSED are
    // dropped, so a second pass cannot stack a second bite onto the same month.
    // APPLIED ones are untouched: that period was validated and is not reopened.
    await advances.clearPending(client, { payrollRunId: id });

    const totals = {
      gross: 0, net: 0, employer_charges: 0, attendance_deduction: 0, unpaid_leave_deduction: 0, late_time_off: 0,
      advance_recovery: 0, cnps_employee: 0, cnps_employer: 0, irpp: 0, cac: 0, cfc_employee: 0,
      cfc_employer: 0, fne: 0, rav: 0, tdl: 0, benefits_in_kind: 0,
    };
    const warnings = [];
    for (const { emp, slip, instalments } of lines) {
      for (const x of instalments) {
        await advances.schedule(client, { advanceId: x.advanceId, periodCode: run.period_code, payrollRunId: id, amount: x.amount });
      }
      for (const w of slip.warnings) warnings.push({ ...w, employee_id: emp.employee_id, employee_name: emp.full_name });
      await repo.insertItem(client, {
        payroll_run_id: id,
        employee_id: emp.employee_id,
        gross: slip.gross,
        net_pay: slip.net_pay,
        attendance_deduction: slip.absence_deduction,
        unpaid_leave_deduction: slip.unpaid_leave_deduction,
        advance_recovery: instalments.reduce((n, x) => n + x.amount, 0),
        breakdown: slip,
      });
      totals.gross += slip.gross;
      totals.net += slip.net_pay;
      totals.employer_charges += slip.total_employer_charges;
      totals.attendance_deduction += slip.absence_deduction;
      totals.unpaid_leave_deduction += slip.unpaid_leave_deduction;
      totals.late_time_off += slip.late_time_off.reduce((n, l) => n + l.amount, 0);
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
    }

    const updated = await repo.updateRun(client, id, { status: "COMPUTED", config_snapshot: cfg });
    await emitEvent(client, { eventTypeKey: events.COMPUTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { employees: lines.length, totalGross: totals.gross, totalNet: totals.net } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.COMPUTED, moduleKey: events.MODULE, entityRef: ref(id), after: updated });
    return {
      run: updated,
      item_count: lines.length,
      // `attendance_reconciled: false` is not a detail. A month attendance has
      // not settled to the end produces fewer deductions, and that is "nobody
      // looked", not "nobody was late": the screen must be able to say which.
      attendance_reconciled: cover.complete,
      attendance_days: { read: cover.read, expected: cover.total },
      totals,
      warnings,
    };
  });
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
  // Figures that changed since the compute are not sent for approval (PAY-13):
  // a waived lateness, a new salary or a paused deduction left the payslips as
  // they were and nobody was told.
  if (status === "SUBMITTED") {
    const changed = await changedSince(client, before, await repo.listItems(client, id));
    if (changed.length) {
      throw new AppError("RUN_OUT_OF_DATE", `Something changed since this payroll was computed: ${names(changed.map((c) => c.employee_name))}. Recompute it, then submit.`, 409, { employees: changed });
    }
  }
  // An approved figure is not changed behind the approver's back, so a
  // deduction paused or cancelled since then stops the validation instead.
  if (status === "VALIDATED") {
    const held = await advances.heldInRun(client, id);
    if (held.length) {
      throw new AppError("DEDUCTION_ON_HOLD", `A deduction in this payroll was paused or cancelled after it was computed: ${names(held)}. Resume the deduction, or reject this payroll and start it again.`, 409, { employees: held });
    }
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
    await earningRepo.markAppliedForRun(client, { runId: id, periodCode: before.period_code });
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
  return sealing ? { ...row, sealing, payment: await askFinance(client, id, actor) } : row;
}

/**
 * A validated payroll asks Finance for its money in the same step (BIL-09),
 * waiting for approval like any request. One that cannot be raised (no numbering
 * for payment requests, say) does not undo the validation: the answer says why,
 * the run reads Not Asked Yet and Request Payment is beside it. Null when there
 * is nothing to ask.
 */
async function askFinance(client, id, actor) {
  try {
    const made = await payslipSeal.isolated(client, () => prepareRequest(client, {
      sourceKind: "PAYROLL", sourceId: id, entityRef: ref(id),
      enteredAs: events.RUN_CREATED, actor, inTransaction: true,
    }));
    return made && { ...made, error: null };
  } catch (err) {
    if (err && err.code === "NOTHING_LEFT_TO_REQUEST") return null;
    logger.error({ err, payroll_run_id: id }, "payroll validated, but its payment request could not be raised");
    return { cash_request_id: null, doc_number: null, status: null, error: err instanceof AppError ? err.message : "The payment request could not be raised." };
  }
}

/**
 * Cancel a validated payroll that nobody has been paid for yet, so it can be
 * corrected and run again (PAY-12; owner, 22/12/2026: "Cancel and redo if
 * unpaid"). Once money has gone out it is corrected on the next payslip instead
 * (`correct`).
 *
 * One transaction: the payment requests are withdrawn, the ledger entry is
 * reversed, what was recovered is owed again, the pay lines wait again, the
 * payslips are no longer valid (their seals verify as withdrawn, with the
 * reason) and the run is Open. The payslips themselves are in the audit line.
 */
async function cancelRun(client, { id, reason, actor = {} }) {
  const why = String(reason || "").trim();
  if (!why) throw new AppError("VALIDATION_ERROR", "Say why the payroll is cancelled", 422, { reason: ["Say why. It stays on the payroll."] });
  return atomically(client, async () => {
    const run = await repo.findRunForUpdate(client, id);
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (run.status === "DISBURSED") {
      throw new AppError("RUN_PAID", "This payroll is already paid. Correct it on the employee's next payslip instead.", 409);
    }
    if (run.status !== "VALIDATED") {
      throw new AppError("INVALID_TRANSITION", "Only a validated payroll is cancelled. Before that, reject it or recompute it.", 422);
    }
    const month = posting.monthLabel(run.period_code);
    const cashRequest = require("../../costing/cash_request/cash_request.service");
    // Refuses, in plain words, when any of it has been paid.
    await cashRequest.withdrawForSource(client, { sourceKind: "PAYROLL", sourceId: id, reason: `The payroll of ${month} was cancelled: ${why}`, actor });
    let reversal = null;
    if (run.entry_id) {
      const out = await journal.reverseWithin(client, {
        entryId: run.entry_id, reason: `Payroll ${month} cancelled: ${why}`, entryDate: await reversalDate(client, run), actor,
      });
      reversal = out && out.entry ? out.entry.entry_id : null;
    }
    const items = await repo.listItems(client, id);
    await advances.unapplyForRun(client, { payrollRunId: id, actor });
    await earningRepo.unapplyForRun(client, id);
    await payslipSeal.withdrawForRun(client, { itemIds: items.map((i) => i.payroll_run_item_id), reason: `The payroll of ${month} was cancelled: ${why}`, actor });
    await repo.deleteItems(client, id);
    const row = await repo.updateRun(client, id, {
      status: "OPEN", entry_id: null, config_snapshot: {},
      cancelled_at: new Date().toISOString(), cancelled_by: await resolveActorId(client, actor.user_id), cancel_reason: why,
    });
    await emitEvent(client, { eventTypeKey: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { reason: why, reversal_entry_id: reversal } });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id),
      before: { ...run, payslips: items.map((i) => ({ payroll_run_item_id: i.payroll_run_item_id, employee_id: i.employee_id, gross: i.gross, net_pay: i.net_pay })) },
      after: { ...row, reversal_entry_id: reversal },
    });
    return row;
  });
}

/** The entry's own date while its month is open, else today: a closed month stays closed. */
async function reversalDate(client, run) {
  const date = periodEnd(run.period_code);
  const period = await journal.getPeriodForDate(client, { entityId: run.entity_id, date });
  return period && period.status === "OPEN" ? date : new Date().toISOString().slice(0, 10);
}

/**
 * Remove a run started by mistake (PAY-16): it had to be computed, submitted
 * and rejected, and the month was then proposed again. Only while Open or
 * Computed, and never one that was validated once: its entry and the reversal
 * name it, so it stays and is computed again.
 */
async function discardRun(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const run = await repo.findRunForUpdate(client, id);
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (!["OPEN", "COMPUTED"].includes(run.status)) {
      throw new AppError("INVALID_TRANSITION", "Only a payroll that has not been submitted can be discarded", 422);
    }
    if (run.cancelled_at) {
      throw new AppError("RUN_ON_RECORD", "This payroll was validated once, so it stays on record. Compute it again.", 409);
    }
    await decisions.cancel(client, ref(id), "Closed because the payroll was discarded.");
    await advances.clearPending(client, { payrollRunId: id });
    await repo.deleteItems(client, id);
    await repo.deleteRun(client, id);
    await emitEvent(client, { eventTypeKey: events.DISCARDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DISCARDED, moduleKey: events.MODULE, entityRef: ref(id), before: run });
    return { payroll_run_id: id, period_code: run.period_code, discarded: true };
  });
}

/**
 * Correct a paid payslip on the next one (owner, 22/12/2026: once paid, "fix it
 * next month"). ARREARS is money owed to the person: a taxed pay line in the
 * next payroll. OVERPAYMENT is money to take back: one deduction, within the
 * legal limit like any other. Both name the month they put right.
 */
async function correct(client, { runItemId, kind, amount, reason, instalments = 1, actor = {} }) {
  const item = await repo.paidItem(client, runItemId);
  if (!item) throw new AppError("NOT_FOUND", "No such payslip", 404);
  if (item.status !== "DISBURSED") {
    throw new AppError("RUN_NOT_PAID", "This payroll is not paid yet. Cancel it and run it again instead.", 422);
  }
  await assertNotOwn(client, {
    actor, employeeId: item.employee_id, moduleKey: events.MODULE, action: "approve",
    message: "You cannot correct your own pay. Ask somebody else who approves payroll.",
  });
  const month = posting.monthLabel(item.period_code);
  // The next payroll that is still open, and never one before the month put right.
  const open = await earningRepo.nextPayMonth(client, item.entity_id);
  const payMonth = open > item.period_code ? open : monthAfter(item.period_code);
  if (kind === "OVERPAYMENT") {
    const plan = await advances.create(client, {
      data: {
        employee_id: item.employee_id, entity_id: item.entity_id, kind: "OVERPAYMENT", amount, instalments,
        first_period_code: payMonth, reason: `${month}: ${reason}`,
      },
      actor,
    });
    return { kind, pay_month: payMonth, salary_advance_id: plan.salary_advance_id };
  }
  const left = await repo.leftBefore(client, item.employee_id, `${payMonth}-01`);
  if (left) throw new AppError("NO_PAYROLL_LEFT", `${item.employee_name} left before ${posting.monthLabel(payMonth)}, so no payroll will pay this. Pay it with a payment request.`, 422);
  return atomically(client, async () => {
    const row = await earningRepo.upsertFromSource(client, {
      employee_id: item.employee_id, entity_id: item.entity_id, period_code: payMonth, kind: "OTHER",
      label: `Arrears, ${month}`, amount, source_ref: `payslip_arrears:${runItemId}`, created_by: await resolveActorId(client, actor.user_id),
    });
    if (!row) throw new AppError("ALREADY_PAID", `Arrears for ${month} were already paid to ${item.employee_name}.`, 409);
    await audit(client, { actorUserId: actor.user_id || null, action: events.ARREARS, moduleKey: events.MODULE, entityRef: ref(item.payroll_run_id), after: { ...row, reason } });
    return { kind, pay_month: payMonth, employee_earning_id: row.employee_earning_id };
  });
}

/** "2026-12" → "2027-01". */
function monthAfter(periodCode) {
  const [y, m] = periodCode.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Take back arrears nobody has been paid yet. */
async function withdrawArrears(client, { runItemId, actor = {} }) {
  const row = await earningRepo.withdrawPending(client, `payslip_arrears:${runItemId}`);
  if (!row) throw new AppError("NOT_FOUND", "There are no arrears waiting for this payslip", 404);
  const { payroll_run_id: runId } = (await repo.paidItem(client, runItemId)) || {};
  await audit(client, { actorUserId: actor.user_id || null, action: events.ARREARS_WITHDRAWN, moduleKey: events.MODULE, entityRef: `payslip:${runItemId}`, partOf: runId && ref(runId), before: row });
  return row;
}

/**
 * The figures above the Deductions table. What the next payroll takes is asked
 * of the payroll itself (PAY-27): the plain sum of instalments counted plans
 * that start later, advances nobody has paid out, and more than the legal limit
 * lets through. `monthly_error` says why when it cannot be worked out.
 */
async function deductionsSummary(client) {
  const base = await advances.summary(client);
  let monthly = 0;
  let next = null;
  const blocked = [];
  for (const entityId of await repo.entitiesWithDeductions(client)) {
    const period = await earningRepo.nextPayMonth(client, entityId);
    if (!next || period < next) next = period;
    try {
      const { lines } = await prepare(client, { entity_id: entityId, period_code: period });
      monthly += lines.reduce((n, l) => n + l.instalments.reduce((t, x) => t + x.amount, 0), 0);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      blocked.push(said(err));
    }
  }
  return { ...base, monthly, next_period: next, monthly_error: blocked[0] || null };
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
      description: `Payroll ${month}`,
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
  return {
    ...run, items, left_off, summary: summary.summarize(items, previous), last_rejection, pending_approval, books_start,
    ...(await outOfDate(client, run, items)),
    payment: await paymentOf(client, run),
    corrections: run.status === "DISBURSED" ? await repo.correctionsFor(client, id) : [],
    cancelled_by_name: run.cancelled_by ? await repo.userName(client, run.cancelled_by) : null,
  };
}

/**
 * What the page says above a computed run before anybody submits it: who would
 * be paid something else now (`changed`), or why it cannot be computed again
 * (`blocked`: a salary in euros, a company outside Cameroon). The code and the
 * people come with the sentence, so a French reader is told in French.
 */
async function outOfDate(client, run, items) {
  if (run.status !== "COMPUTED") return { changed: [], blocked: null };
  try {
    return { changed: await changedSince(client, run, items), blocked: null };
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { changed: [], blocked: said(err) };
  }
}

/** A refusal as the screens read it: the same three fields an API error has. */
const said = (err) => ({ code: err.code, message: err.message, fields: err.details || null });

/** The run's payment request, once there is something to pay (PAY-09). */
async function paymentOf(client, run) {
  if (!["VALIDATED", "DISBURSED"].includes(run.status)) return null;
  const cashRequest = require("../../costing/cash_request/cash_request.service");
  return cashRequest.stateForSource(client, { sourceKind: "PAYROLL", sourceId: run.payroll_run_id });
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

module.exports = { createRun, compute, cancelRun, discardRun, correct, withdrawArrears, deductionsSummary, recomputeForRateChange, rates, setStatus, markPaid, postMissed, get, list, listPage, myPayslips, myPayslipsPage, employeePayslips, ownPayslipPdf, saveConfig, listConfig, effectiveRates };
