/**
 * Loans and bank credits (MOD-53, BIL-11): recorded, approved, received.
 *
 *   PENDING → APPROVED → ACTIVE → SETTLED
 *   REJECTED goes back to PENDING once corrected; CANCELLED before any money moved.
 *
 * ── WHO DECIDES ─────────────────────────────────────────────────────────────
 *
 * Recording a loan sends it for approval at once, on the chain bound to
 * `debt.engaged` (the CEO by default), or on the Approvals list for whoever may
 * approve Financing. Nothing enters the books before that.
 *
 * ── WHEN THE MONEY MOVES ────────────────────────────────────────────────────
 *
 *   a loan we take     approved, then a person says the day the money came in,
 *                      and what the bank kept back
 *   a loan we grant    approval raises the payment request; the loan runs from
 *                      the day that request is paid (the one exit, §1.1)
 *   a lease            approved, then the day the thing was handed over
 *   from before        approval books what is still owed, and it runs
 *   a credit line, an overdraft, a guarantee
 *                      run from their approval: no money comes in
 *
 * ── HOW IT IS REPAID ────────────────────────────────────────────────────────
 *
 *   a loan we take     by payment requests (debt.request), raised by themselves
 *                      two days before each payment
 *   a loan we grant    the borrower's money, recorded by one person and approved
 *                      by another (debt.receipt)
 *
 * What a loan owes is worked out, never stored (debt.repo OWED).
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const accounts = require("./debt.accounts");
const entries = require("./debt.entries");
const tables = require("./debt.table");
const monthly = require("./debt.interest");
const costs = require("./debt.costs");
const reminders = require("./debt.reminders");
const requests = require("./debt.request");
const receipts = require("./debt.receipt");
const { cover } = require("./debt.cover");
const agenda = require("./debt.agenda");
const overdraft = require("./debt.overdraft");
const headings = require("./debt.headings");
const fx = require("../../../shared/finance/foreign-currency");
const journalEntry = require("../journal_entry/journal_entry.service");
const numbering = require("../../../services/documents/numbering.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { decimalsOf, decimalsTable } = require("../../../shared/finance/currency-decimals");
const { moneyText } = require("../../../shared/text/figures");
const { AppError } = require("../../../utils/errors");

const { ref } = entries;
const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const takes = (l) => rules.facility(l.facility).takes;
/** A credit whose principal is money, or a thing, that we hold: it is owed until repaid. */
const { isMoney } = financing;

/** A refusal that says which field it is about, for a form to show beside it. */
const no = (field, message, code = "VALIDATION_ERROR") => new AppError(code, message, 422, { [field]: [message] });

function assertMove(loan, to) {
  if (financing.canMove(loan.status, to)) return;
  const said = {
    PENDING: "This loan is waiting for approval.", APPROVED: "This loan is already approved.", ACTIVE: "This loan is already running.",
    SETTLED: "This loan is closed.", REJECTED: "This loan was not approved. Correct it and send it again.", CANCELLED: "This loan was cancelled.",
  };
  throw new AppError("BAD_STATE", said[loan.status] || "This loan cannot change that way.", 409, { status: loan.status });
}

async function held(client, id) {
  const loan = await repo.getForUpdate(client, id);
  if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
  return loan;
}

/* ── Checking what was sent ──────────────────────────────────────────────── */

/** The lender or borrower: someone on the list, or a new one, whose name is only kept once. */
async function partyFor(client, data, actor) {
  if (data.party_id) {
    const p = await repo.getParty(client, data.party_id);
    if (!p || p.is_active === false) throw no("party_id", "This lender or borrower no longer exists. Choose another.");
    return p;
  }
  return (await repo.partyNamed(client, data.party))
    || repo.insertParty(client, { ...data.party, created_by: await resolveActorId(client, actor.user_id) });
}

function assertPartyGrants(party, data) {
  const f = rules.facility(data.facility);
  if (data.direction === "LENT") return;
  if (f.bank && f.takes !== "LEASE" && party.kind !== "BANK") throw no("facility", "Only a bank or a financial institution grants this kind of credit.");
  if (!f.bank && party.kind === "BANK") throw no("facility", "Choose which kind of bank credit it is.");
}

/** What is left to draw on a credit line, the line held so two drawings never share it. */
async function roomOn(client, lineId, exceptId = null) {
  const line = await repo.getForUpdate(client, lineId);
  if (!line || takes(line) !== "LINE" || line.status !== "ACTIVE") throw no("line_id", "Choose a credit line that is running.");
  return { line, room: clean(Number(line.principal) - await repo.drawnOn(client, lineId, exceptId)) };
}

async function assertDraws(client, data, exceptId = null) {
  if (!data.line_id) return;
  const { line, room } = await roomOn(client, data.line_id, exceptId);
  if (line.entity_id !== data.entity_id || line.currency !== data.currency) throw no("line_id", "The drawing is for the same company and in the same currency as its credit line.");
  if (line.party_id !== data.party_id) throw no("party_id", "A drawing is lent by the bank of its credit line.");
  if (Number(data.principal) > room + 0.004) {
    throw new AppError("OVER_THE_LINE", `Only ${moneyText(room, line.currency)} is left to draw on this credit line.`, 422, { left: room });
  }
}

async function assertCounterpart(client, data) {
  if (!data.counterpart_account) return;
  await accounts.usable(client, data.counterpart_account);
  const lease = takes(data) === "LEASE";
  if (lease && !data.counterpart_account.startsWith("2")) throw no("counterpart_account", "Choose the fixed asset account of what is leased.");
  if (!lease && data.counterpart_account.startsWith("5")) throw no("counterpart_account", "Money that comes in is recorded when it is received. Choose the account the balance sits on today.");
}

async function assertPeople(client, ids) {
  const there = await repo.activePeople(client, ids);
  if (ids.some((id) => !there.has(id))) throw no("remind", "One of the people to remind can no longer sign in. Choose someone else.");
}

/** Everything the form sent, checked against the database: the loan's own columns and its parts. */
async function shape(client, data, { actor, id = null }) {
  const party = await partyFor(client, data, actor);
  assertPartyGrants(party, data);
  const decimals = await decimalsOf(client, data.currency);
  const f = rules.facility(data.facility);
  const money = (v) => round(v || 0, decimals);
  const principal = money(data.principal);
  if (!(principal > 0)) throw no("principal", "Enter the amount.");
  if (data.treasury_account_id) await accounts.ourAccount(client, { id: data.treasury_account_id, entityId: data.entity_id });
  await assertDraws(client, { ...data, principal, party_id: party.debt_party_id }, id);
  await assertCounterpart(client, data);
  await assertPeople(client, data.remind.user_ids);
  if (data.files.length && (await repo.filesNamed(client, data.files.map((x) => x.dossier_id))).length !== data.files.length) {
    throw no("files", "One of the files no longer exists.");
  }
  const none = data.interest_method === "NONE";
  const fields = {
    entity_id: data.entity_id, direction: data.direction, facility: data.facility, origin: data.origin,
    party_id: party.debt_party_id, lender_kind: party.kind, lender_name: party.name,
    line_id: data.line_id, treasury_account_id: data.treasury_account_id, counterpart_account: data.counterpart_account,
    principal, currency: data.currency,
    interest_method: data.interest_method, interest_rate: none ? null : data.interest_rate, rate_period: data.rate_period,
    day_basis: data.day_basis, interest_on: financing.interestOn(data, party.kind),
    penalty_rate: data.penalty_rate, early_fee_percent: data.early_fee_percent,
    started_on: data.started_on, due_on: data.due_on, plan: isMoney(data) ? data.plan : "FREE", payment_every: data.payment_every,
    first_payment_on: data.first_payment_on, grace_months: data.grace_months,
    down_payment: money(data.down_payment), residual_amount: money(data.residual_amount), instalment_fee: money(data.instalment_fee),
    schedule_source: data.lines.length ? "BANK" : "OURS", bank_debits: data.bank_debits,
    purpose: data.purpose, bank_reference: data.bank_reference, invoice_id: data.invoice_id,
    guarantee_kind: f.takes === "GUARANTEE" ? data.guarantee_kind : null, beneficiary: data.beneficiary,
    securities: data.securities, notes: data.notes,
  };
  return {
    fields,
    lines: isMoney(data) ? tables.rowsFor(fields, data.lines, decimals) : [],
    fees: data.fees.map((x) => ({ ...x, minimum: money(x.minimum), amount: money(x.amount) })),
    files: data.files.map((x) => ({ dossier_id: x.dossier_id, amount_used: money(x.amount_used) })),
    remind: data.remind,
  };
}

async function writeParts(client, id, s, actor) {
  const by = await resolveActorId(client, actor.user_id);
  await repo.setLines(client, id, s.lines);
  await repo.setFees(client, id, s.fees);
  await repo.setFiles(client, id, s.files.map((x) => ({ ...x, created_by: by })));
  await repo.setPeople(client, id, s.remind.user_ids);
  await repo.setReminders(client, id, s.remind.reminders.map((r) => ({ ...r, created_by: by })));
}

/* ── Recording, and sending for approval ─────────────────────────────────── */

async function sendForApproval(client, loan, actor) {
  await executor.start(client, {
    eventTypeKey: events.ENGAGED, entityRef: ref(loan.debt_engagement_id),
    amountXaf: await fx.francsOrNull(client, loan.principal, loan.currency),
    actorUserId: actor.user_id || null,
    fallback: { moduleKey: events.MODULE, action: "approve", label: "Loan" },
  });
  await emitEvent(client, { eventTypeKey: events.ENGAGED, moduleKey: events.MODULE, entityRef: ref(loan.debt_engagement_id), actorUserId: actor.user_id || null });
}

const log = (client, action, id, { before = null, after = null, actor = {} }) =>
  audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: ref(id), before, after });

async function create(client, { data, actor = {} }) {
  return atomically(client, async () => {
    const s = await shape(client, data, { actor });
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: data.entity_id, date: await numbering.companyToday(client, data.entity_id) });
    const row = await repo.insert(client, {
      ...s.fields, status: "PENDING", doc_number: number,
      created_by: await resolveActorId(client, actor.user_id), submitted_at: new Date().toISOString(),
    });
    await writeParts(client, row.debt_engagement_id, s, actor);
    await log(client, events.CREATED, row.debt_engagement_id, { after: row, actor });
    await sendForApproval(client, row, actor);
    return get(client, row.debt_engagement_id);
  });
}

/** Correct a loan nobody approved yet, or one that was refused, and send it again. */
async function revise(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!["PENDING", "REJECTED"].includes(loan.status)) assertMove({ status: loan.status }, "PENDING");
    if (loan.entity_id !== data.entity_id) throw no("entity_id", "A loan stays with the company it was recorded for.");
    const s = await shape(client, data, { actor, id });
    if (loan.status === "PENDING") await decisions.cancel(client, ref(id), "Closed because the loan was changed. It is sent again.");
    const row = await repo.update(client, id, { ...s.fields, status: "PENDING", submitted_at: new Date().toISOString(), decided_by: null, decided_at: null, decision_note: null });
    await writeParts(client, id, s, actor);
    await log(client, events.UPDATED, id, { before: loan, after: row, actor });
    await sendForApproval(client, row, actor);
    return get(client, id);
  });
}

/** What can still change on a loan that runs: nothing the books rest on. */
async function updateDetails(client, { id, patch, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (loan.status === "CANCELLED") assertMove(loan, "CANCELLED");
    const row = Object.keys(patch).length ? await repo.update(client, id, patch) : loan;
    await log(client, events.UPDATED, id, { before: loan, after: row, actor });
    return get(client, id);
  });
}

/* ── The decision ────────────────────────────────────────────────────────── */

/** Whoever recorded it never approves it: the chain says so too. */
function assertChecker(loan, actor) {
  if (loan.created_by && actor.user_id && String(loan.created_by) === String(actor.user_id)) {
    throw new AppError("SELF_APPROVAL", "You recorded this loan, so someone else must approve it.", 403);
  }
}

/** The account of its lender or borrower, on the loan from now on. */
async function withAccount(client, loan) {
  const coa = await accounts.partyAccount(client, { partyId: loan.party_id, direction: loan.direction, facility: loan.facility });
  return loan.coa_code === coa ? loan : repo.update(client, loan.debt_engagement_id, { coa_code: coa });
}

/** Approved: what each kind of credit does then. Inside the caller's transaction. */
async function approveWithin(client, loan, actor) {
  assertMove(loan, "APPROVED");
  const id = loan.debt_engagement_id;
  const answer = { decided_by: await resolveActorId(client, actor.user_id), decided_at: new Date().toISOString(), decision_note: null };
  await assertDraws(client, loan, id);
  if (!isMoney(loan)) return repo.update(client, id, { ...answer, status: "ACTIVE", received_on: rules.dayOf(loan.started_on) });

  const row = await withAccount(client, await repo.update(client, id, { ...answer, status: "APPROVED" }));
  if (loan.origin === "OPENING") {
    const from = rules.dayOf(loan.started_on);
    const on = await entries.bookingDay(client, { entityId: loan.entity_id, on: from });
    await journalEntry.openPeriodFor(client, { entityId: loan.entity_id, entryDate: on || from });
    const entry = await entries.opening(client, { loan: row, partyAccount: row.coa_code, on, actor });
    return started(client, await repo.update(client, id, { status: "ACTIVE", received_on: from, drawdown_entry_id: entry.entry_id }), actor);
  }
  if (loan.direction === "LENT") await askToPayOut(client, row, actor);
  return row;
}

/** A loan starts to run: the months already over bear their interest now, and its files carry what it cost so far. */
async function started(client, loan, actor) {
  if (!(await monthly.bringUpTo(client, loan, { to: await numbering.companyToday(client, loan.entity_id), actor })).length) await costs.share(client, loan, { actor });
  return repo.getForUpdate(client, loan.debt_engagement_id);
}

/** The money we lend leaves by a payment request, approved like any other. */
const askToPayOut = (client, loan, actor) => require("../../costing/cash_request/cash_request.service").requestPayment(client, {
  sourceKind: "LOAN_ADVANCE", sourceId: loan.debt_engagement_id, actor: { user_id: loan.created_by || actor.user_id }, inTransaction: true,
});

async function decided(client, loan, { approved, note = null, actor, viaChain }) {
  const id = loan.debt_engagement_id;
  let row;
  if (approved) row = await approveWithin(client, loan, actor);
  else {
    assertMove(loan, "REJECTED");
    row = await repo.update(client, id, {
      status: "REJECTED", decided_by: await resolveActorId(client, actor.user_id), decided_at: new Date().toISOString(), decision_note: String(note).trim(),
    });
  }
  if (!viaChain) await decisions.settle(client, ref(id), { approved, actor, note });
  const key = approved ? events.APPROVED : events.REJECTED;
  await emitEvent(client, { eventTypeKey: key, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await log(client, key, id, { before: loan, after: row, actor });
  return row;
}

async function approve(client, { id, actor = {}, viaChain = false }) {
  await assertNoPendingChain(client, ref(id), { viaChain, what: "loan" });
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!viaChain) assertChecker(loan, actor);
    await decided(client, loan, { approved: true, actor, viaChain });
    return get(client, id);
  });
}

async function reject(client, { id, note, actor = {}, viaChain = false }) {
  if (String(note || "").trim().length < 3) throw no("note", "Say why, so it can be corrected.");
  await assertNoPendingChain(client, ref(id), { viaChain, what: "loan" });
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!viaChain) assertChecker(loan, actor);
    await decided(client, loan, { approved: false, note, actor, viaChain });
    return get(client, id);
  });
}

/** Given up before any money moved. */
async function cancel(client, { id, note, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    assertMove(loan, "CANCELLED");
    if (loan.status === "PENDING") await decisions.cancel(client, ref(id), "Closed because the loan was cancelled.");
    if (loan.status === "APPROVED" && loan.direction === "LENT") {
      await require("../../costing/cash_request/cash_request.service").withdrawForSource(client, { sourceKind: "LOAN_ADVANCE", sourceId: id, reason: String(note).trim(), actor });
    }
    const row = await repo.update(client, id, { status: "CANCELLED", closed_on: await numbering.companyToday(client, loan.entity_id), decision_note: String(note).trim() });
    await log(client, events.CANCELLED, id, { before: loan, after: row, actor });
    return get(client, id);
  });
}

/* ── The money comes in ──────────────────────────────────────────────────── */

/** What the bank keeps back, each fee at its own figure when the bank kept another. */
function keptFees(fees, given, loan, decimals) {
  const typed = new Map((given || []).map((g) => [g.debt_fee_id, Number(g.amount)]));
  return fees.filter((f) => f.taken === "WITHHELD").map((f) => ({
    debt_fee_id: f.debt_fee_id,
    amount: typed.has(f.debt_fee_id) ? round(typed.get(f.debt_fee_id), decimals) : rules.feeAmount(f, { principal: Number(loan.principal), limit: Number(loan.line_limit || loan.principal), decimals }),
  })).filter((f) => f.amount > 0);
}

/**
 * The money reached our account, or the leased thing was handed over: the loan
 * runs from that day. When it is not the day the terms said, our table is
 * worked out again from it; the bank's own is left as entered.
 */
async function receive(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (loan.direction === "LENT") throw new AppError("BAD_STATE", "The money of a loan we grant leaves by its payment request.", 409);
    if (loan.status !== "APPROVED") assertMove({ status: loan.status === "REJECTED" ? "REJECTED" : loan.status }, "NEVER");
    const on = data.received_on;
    if (on > await numbering.companyToday(client, loan.entity_id)) throw no("received_on", "Choose today or an earlier day.");
    if (loan.due_on && rules.dayOf(loan.due_on) <= on) throw no("received_on", "The money cannot come in after the last payment's date.");
    const decimals = await decimalsOf(client, loan.currency);
    const row = await withAccount(client, loan);
    const running = { ...row, received_on: on };

    let entry;
    let kept = [];
    let upfront = 0;
    let account = null;
    if (takes(loan) === "LEASE") {
      entry = await entries.handedOver(client, { loan: row, partyAccount: row.coa_code, on, actor });
    } else {
      account = await accounts.ourAccount(client, { id: data.treasury_account_id || loan.treasury_account_id, entityId: loan.entity_id });
      kept = keptFees(await repo.fees(client, id), data.fees, row, decimals);
      upfront = data.interest_kept === null || data.interest_kept === undefined
        ? rules.upfrontInterest(financing.termsOf(running), { decimals })
        : takes(loan) === "DISCOUNT" ? round(data.interest_kept, decimals) : 0;
      entry = await entries.received(client, {
        loan: row, partyAccount: row.coa_code, treasury: account, on, actor,
        fees: clean(kept.reduce((a, f) => a + f.amount, 0)), interest: upfront, accountAmount: data.account_amount,
      });
    }
    const by = await resolveActorId(client, actor.user_id);
    const charge = (c) => repo.insertCharge(client, { debt_engagement_id: id, charged_on: on, owed: false, entry_id: entry.entry_id, booked_on: on, created_by: by, ...c });
    for (const f of kept) await charge({ kind: "FEE", amount: f.amount, debt_fee_id: f.debt_fee_id });
    if (upfront > 0) await charge({ kind: "INTEREST", amount: upfront });

    const active = await repo.update(client, id, {
      status: "ACTIVE", received_on: on, drawdown_entry_id: entry.entry_id, treasury_account_id: account ? account.treasury_account_id : loan.treasury_account_id,
    });
    if (rules.dayOf(loan.started_on) !== on) await tables.rework(client, active, decimals);
    await started(client, active, actor);
    await emitEvent(client, { eventTypeKey: events.DRAWDOWN, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await log(client, events.DRAWDOWN, id, { before: loan, after: active, actor });
    return get(client, id);
  });
}

/** Recorded by mistake: the entry is reversed, with the interest it bore by itself, and the loan waits for its money again. */
async function undoReceive(client, { id, note, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (loan.status !== "ACTIVE" || loan.direction === "LENT" || !loan.drawdown_entry_id) throw new AppError("BAD_STATE", "There is no money received to take back on this loan.", 409);
    if (await repo.hasMoved(client, id)) throw new AppError("HAS_ACTIVITY", "A repayment or a fee is already recorded on this loan, so its first entry stays.", 409);
    const day = await numbering.companyToday(client, loan.entity_id);
    const backOn = async (date) => (await entries.bookingDay(client, { entityId: loan.entity_id, on: rules.dayOf(date) })) || day;
    const reason = String(note).trim();
    await costs.share(client, loan, { uses: [], actor });
    await monthly.takeBack(client, loan, { on: (c) => backOn(c.booked_on), reason, actor });
    await journalEntry.reverseWithin(client, { entryId: loan.drawdown_entry_id, reason, entryDate: await backOn(loan.received_on), actor });
    await repo.dropCharges(client, loan.drawdown_entry_id);
    // One brought in from before goes back to be corrected: it never waits for money.
    const status = loan.origin === "OPENING" ? "REJECTED" : "APPROVED";
    const row = await repo.update(client, id, { status, received_on: null, drawdown_entry_id: null, ...(status === "REJECTED" ? { decision_note: reason } : {}) });
    await tables.rework(client, row, await decimalsOf(client, loan.currency));
    await log(client, events.UNDONE, id, { before: loan, after: row, actor });
    return get(client, id);
  });
}

/** The payment request of a loan we grant was paid: the loan runs. Inside the request's transaction. */
async function paidOut(client, { id, paidOn, entry, fullyPaid, treasuryAccountId, actor = {} }) {
  if (!fullyPaid) return null;
  const loan = await held(client, id);
  if (loan.status !== "APPROVED") return loan;
  const decimals = await decimalsOf(client, loan.currency);
  const kept = keptFees(await repo.fees(client, id), null, loan, decimals);
  const amount = clean(kept.reduce((a, f) => a + f.amount, 0));
  if (amount > 0) {
    const own = await entries.feeKept(client, { loan, partyAccount: loan.coa_code, on: paidOn, amount, actor });
    const by = await resolveActorId(client, actor.user_id);
    for (const f of kept) await repo.insertCharge(client, { debt_engagement_id: id, kind: "FEE", charged_on: paidOn, booked_on: paidOn, amount: f.amount, owed: false, debt_fee_id: f.debt_fee_id, entry_id: own.entry_id, created_by: by });
  }
  const row = await repo.update(client, id, { status: "ACTIVE", received_on: paidOn, drawdown_entry_id: entry ? entry.entry_id : null, treasury_account_id: treasuryAccountId || loan.treasury_account_id });
  if (rules.dayOf(loan.started_on) !== paidOn) await tables.rework(client, row, decimals);
  await started(client, row, actor);
  await emitEvent(client, { eventTypeKey: events.DRAWDOWN, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await log(client, events.DRAWDOWN, id, { before: loan, after: row, actor });
  return row;
}

/** What a loan we grant pays out: the loan, less the fee we keep back. */
async function toPayOut(client, loan) {
  const decimals = await decimalsOf(client, loan.currency);
  const kept = keptFees(await repo.fees(client, loan.debt_engagement_id), null, loan, decimals);
  return rules.moneyReceived(loan.principal, kept.map((f) => f.amount));
}

/** A credit line given back, a guarantee released, an overdraft withdrawn. */
async function close(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (isMoney(loan) || loan.status !== "ACTIVE") throw new AppError("BAD_STATE", "A loan closes by itself once everything is repaid.", 409);
    if (takes(loan) === "LINE") {
      const drawn = await repo.drawnOn(client, id);
      if (drawn > 0.004) throw new AppError("STILL_DRAWN", `${moneyText(drawn, loan.currency)} is still drawn on this credit line. Repay it first.`, 409, { drawn });
    }
    const row = await repo.update(client, id, { status: "SETTLED", closed_on: data.closed_on, decision_note: data.note });
    await emitEvent(client, { eventTypeKey: events.SETTLED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await log(client, events.SETTLED, id, { before: loan, after: row, actor });
    return get(client, id);
  });
}

/* ── The table, the files, the reminders ─────────────────────────────────── */

async function followBankTable(client, { id, lines, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!isMoney(loan) || !["PENDING", "APPROVED", "ACTIVE"].includes(loan.status)) throw new AppError("BAD_STATE", "This loan has no repayment table to change.", 409);
    const row = await tables.follow(client, { loan, lines, decimals: await decimalsOf(client, loan.currency) });
    const now = row.interest_on === "TABLE" ? row : await repo.update(client, id, { interest_on: "TABLE" });
    await caughtUp(client, now, actor);
    await log(client, events.TABLE, id, { before: { schedule_source: loan.schedule_source }, after: { schedule_source: "BANK", lines }, actor });
    return get(client, id);
  });
}

/** What the loan bears was changed for a day already past: the difference is recorded now. */
const caughtUp = async (client, loan, actor) => (loan.status === "ACTIVE"
  ? monthly.bringUpTo(client, loan, { to: await numbering.companyToday(client, loan.entity_id), actor }) : []);

/** Record now the interest that could not be, once its reason was put right. */
async function recordInterest(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!monthly.runs(loan)) throw new AppError("BAD_STATE", "Only a loan that is running bears interest.", 409);
    await caughtUp(client, loan, actor);
    return get(client, id);
  });
}

/**
 * The rate changes from a day on. A loan that follows a repayment table takes
 * the lender's new table instead: its amounts are the bank's, not our rate's.
 */
async function changeRate(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (!monthly.runs(loan)) throw new AppError("BAD_STATE", "Only the rate of a loan that is running can change.", 409);
    if (loan.interest_on === "TABLE") throw new AppError("FOLLOWS_A_TABLE", "This loan follows a repayment table. Ask for the new one and enter it under Repayment Table.", 409);
    if (["NONE", "UPFRONT"].includes(loan.interest_method)) throw no("rate", "This loan bears no interest month by month.");
    if (data.from_on < rules.dayOf(loan.received_on)) throw no("from_on", "Choose a day after the loan started.");
    await repo.setRate(client, id, { ...data, created_by: await resolveActorId(client, actor.user_id) });
    await log(client, events.RATE, id, { after: data, actor });
    await caughtUp(client, loan, actor);
    return get(client, id);
  });
}

async function setFiles(client, { id, files, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    if (["CANCELLED", "SETTLED"].includes(loan.status)) assertMove(loan, "NEVER");
    const problem = financing.filesProblem(files, loan.principal);
    if (problem) throw no("files", problem);
    if (files.length && (await repo.filesNamed(client, files.map((x) => x.dossier_id))).length !== files.length) throw no("files", "One of the files no longer exists.");
    const by = await resolveActorId(client, actor.user_id);
    const before = await repo.files(client, id);
    await repo.setFiles(client, id, files.map((x) => ({ ...x, created_by: by })));
    if (loan.status === "ACTIVE") await costs.share(client, loan, { actor });
    await log(client, events.FILES, id, { before, after: files, actor });
    return get(client, id);
  });
}

async function setReminders(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    await assertPeople(client, data.user_ids);
    const by = await resolveActorId(client, actor.user_id);
    await repo.setPeople(client, id, data.user_ids);
    await repo.setReminders(client, id, data.reminders.map((r) => ({ ...r, created_by: by })));
    await log(client, events.REMINDERS, id, { after: data, actor });
    return get(client, loan.debt_engagement_id);
  });
}

/* ── Reading ─────────────────────────────────────────────────────────────── */

/** What is still owed on a loan, principal and interest: nothing before its money moved. */
function owedOn(loan) {
  if (!isMoney(loan) || !["ACTIVE", "SETTLED"].includes(loan.status)) return { principal: 0, interest: 0, total: 0 };
  const principal = Math.max(0, clean(Number(loan.principal) - Number(loan.principal_paid)));
  const interest = Math.max(0, clean(Number(loan.interest_charged) - Number(loan.interest_paid)));
  return { principal, interest, total: clean(principal + interest) };
}

async function get(client, id) {
  const loan = await repo.get(client, id);
  if (!loan) return null;
  const decimals = await decimalsOf(client, loan.currency);
  const today = await numbering.companyToday(client, loan.entity_id);
  const lines = tables.standing(await repo.lines(client, id), { loan, today });
  const fees = await repo.fees(client, id);
  const isLine = takes(loan) === "LINE";
  const drawn = isLine ? await repo.drawnOn(client, id) : null;
  const due = loan.status === "ACTIVE" ? tables.nextOf(lines) : null;
  const next = due && nextPayment(due);
  const cost = await repo.fileCosts(client, id);
  const rates = await repo.rateChanges(client, id);
  const rateNow = rates.filter((r) => r.from_on <= today).reduce((_, r) => Number(r.rate), loan.interest_rate === null ? null : Number(loan.interest_rate));
  return {
    ...loan,
    owed: owedOn(loan), decimals,
    fees, schedule: lines, next, ...(await standsAt(client, loan, { next, today, decimals })),
    rates, rate_now: rateNow,
    figures: financing.figures({ ...loan, interest_rate: lines.length ? loan.interest_rate : rateNow }, { fees, lines, limit: loan.line_limit, decimals }),
    files: (await repo.files(client, id)).map((f) => ({ ...f, cost: cost.get(f.dossier_id) || 0 })),
    people: await repo.people(client, id), reminders: await repo.reminders(client, id),
    charges: await repo.charges(client, id), repayments: await repo.repayments(client, id),
    requests: await repo.requests(client, id), fees_due: await requests.feesDue(client, loan, { today, decimals }),
    penalty: latePenalty(loan, lines, { today, decimals }),
    ...(takes(loan) === "OVERDRAFT" && ["ACTIVE", "SETTLED"].includes(loan.status) ? { overdraft: await overdraft.standing(client, loan, { rates, today, decimals }) } : {}),
    ...(isLine ? { drawn, available: clean(Number(loan.principal) - drawn), drawings: (await repo.drawings(client, id)).map((d) => ({ ...d, owed: owedOn(d) })) } : {}),
  };
}

/** What the lender may ask for paying late, by the rate agreed: a figure to start from, his own is the one recorded. */
function latePenalty(loan, lines, { today, decimals }) {
  const late = loan.status === "ACTIVE" && Number(loan.penalty_rate) > 0 ? lines.filter((l) => l.left > 0 && l.due_on < today) : [];
  if (!late.length) return null;
  const amount = clean(late.reduce((a, l) => a + rules.latePenalty({ amount: l.left, rate: loan.penalty_rate, days: rules.daysBetween(l.due_on, today), decimals }), 0));
  return { amount, days: rules.daysBetween(late[0].due_on, today), lines: late.length };
}

/** How far ahead the account that pays is watched on a loan's page. */
const WATCHED_DAYS = 30;

/** What a running loan's page warns about: months of interest not recorded, an account that is short; and when it reminds next. */
async function standsAt(client, loan, { next, today, decimals }) {
  const mine = await repo.reminders(client, loan.debt_engagement_id);
  const said = {
    reminders_sent: await repo.remindersSent(client, loan.debt_engagement_id),
    next_reminder: reminders.nextReminder({ targets: await reminders.targetsOf(client, loan, { today }), reminders: mine, today }),
  };
  if (loan.status !== "ACTIVE") return { ...said, interest_missing: null, cover: null };
  const { months, correction } = await monthly.missing(client, loan, { to: today, decimals });
  const amount = clean(months.reduce((a, m) => a + m.amount, 0) + correction);
  return {
    ...said,
    interest_missing: months.length || Math.abs(correction) > 0.004 ? { months: months.length, amount, since: months.length ? months[0].on : today } : null,
    cover: next && next.due_on <= rules.addDays(today, WATCHED_DAYS) ? await cover(client, loan, { by: next.due_on < today ? today : next.due_on, today }) : null,
  };
}

/** What is said of the payment that comes next: what is still to pay on it. */
const nextPayment = (l) => ({ no: l.no, due_on: l.due_on, payment: l.to_pay, status: l.status, late: l.late });

/** The next payment of each running loan, for a list. */
async function withNext(client, rows) {
  const out = [];
  for (const loan of rows) {
    let next = null;
    if (loan.status === "ACTIVE" && isMoney(loan)) {
      next = tables.nextOf(tables.standing(await repo.lines(client, loan.debt_engagement_id), { loan, today: await numbering.companyToday(client, loan.entity_id) }));
    }
    out.push({ ...loan, owed: owedOn(loan), next: next && nextPayment(next) });
  }
  return out;
}

async function list(client, q = {}) {
  const statuses = q.status ? [q.status] : financing.VIEWS[q.view || "all"];
  const { rows, total } = await repo.list(client, {
    statuses, direction: q.direction || null, facility: q.facility || null, dossierId: q.dossier_id || null, partyId: q.party_id || null,
    q: q.q || null, limit: q.limit || 50, offset: q.offset || 0,
  });
  return { rows: await withNext(client, rows), total };
}

/**
 * Financing's figures, in francs: what we owe, what is owed to us, what waits
 * for a yes, and the next payment across every loan we took. A loan in a
 * currency with no rate today is left out and its currency named.
 */
async function summary(client) {
  const rows = await repo.inStatus(client, ["PENDING", "ACTIVE"]);
  const decimals = await decimalsTable(client);
  const unconverted = new Set();
  const sum = { we_owe: 0, owed_to_us: 0, waiting: 0, guaranteed: 0 };
  const count = { borrowed: 0, lent: 0, waiting: 0 };
  let next = null;
  const lent = { value: null };
  const add = async (key, amount, currency) => {
    if (!(amount > 0)) return;
    const rate = await fx.rateOrNull(client, currency);
    if (rate === null) unconverted.add(String(currency).toUpperCase());
    else sum[key] += amount * rate;
  };
  for (const l of await withNext(client, rows)) {
    if (l.status === "PENDING") { count.waiting += 1; await add("waiting", Number(l.principal), l.currency); continue; }
    if (takes(l) === "GUARANTEE") { await add("guaranteed", Number(l.principal), l.currency); continue; }
    if (!isMoney(l)) continue;
    const ours = l.direction !== "LENT";
    count[ours ? "borrowed" : "lent"] += 1;
    await add(ours ? "we_owe" : "owed_to_us", l.owed.total, l.currency);
    if (!l.next) continue;
    const due = { debt_engagement_id: l.debt_engagement_id, doc_number: l.doc_number, party_name: l.party_name, due_on: l.next.due_on, payment: l.next.payment, currency: l.currency, late: l.next.late };
    if (ours && (!next || due.due_on < next.due_on)) next = due;
    if (!ours && (!lent.value || due.due_on < lent.value.due_on)) lent.value = due;
  }
  const asked = await repo.requestsAwaitingApproval(client);
  const whole = (v) => round(v, decimals(fx.BASE));
  return {
    we_owe: whole(sum.we_owe), owed_to_us: whole(sum.owed_to_us), guaranteed: whole(sum.guaranteed),
    awaiting_approval: { count: count.waiting + asked.count, amount: whole(sum.waiting + asked.amount) },
    next_payment: next, next_receipt: lent.value,
    active_count: count.borrowed, lent_count: count.lent, unconverted: [...unconverted],
  };
}

/* Asked for in debt.request, recorded in debt.receipt: each answers with the loan as it stands after. */
const answering = (act) => async (client, o) => {
  await act(client, o);
  return get(client, o.id);
};
const ask = answering(requests.ask);
const askFee = answering(requests.askFee);
/** The loan after it, and the payment, whose receipt the caller has drawn. */
async function bankTook(client, o) {
  const { payment } = await requests.bankTook(client, o);
  return { loan: await get(client, o.id), payment };
}
const recordRepaid = answering(receipts.record);
const approveRepaid = answering(receipts.approve);
const rejectRepaid = answering(receipts.reject);
const withdrawRepaid = answering(receipts.withdraw);
const addPenalty = answering(receipts.penalty);
const { proposal } = requests;

const parties = (client) => repo.listParties(client);
const history = (client, id) => repo.history(client, id);

/** What the form offers: our accounts, the credit lines that run, who lends or borrows, whom to remind. */
async function choices(client) {
  const lines = [];
  for (const l of await repo.inStatus(client, ["ACTIVE"])) {
    if (takes(l) !== "LINE") continue;
    lines.push({
      debt_engagement_id: l.debt_engagement_id, doc_number: l.doc_number, entity_id: l.entity_id, party_id: l.party_id, party_name: l.party_name,
      currency: l.currency, limit: Number(l.principal), available: clean(Number(l.principal) - await repo.drawnOn(client, l.debt_engagement_id)),
    });
  }
  return {
    accounts: await repo.treasuryAccounts(client), lines, parties: await repo.listParties(client),
    people: await repo.peopleToRemind(client), reminders: financing.DEFAULT_REMINDERS,
  };
}

async function updateParty(client, { id, patch, actor = {} }) {
  return atomically(client, async () => {
    const before = await repo.getParty(client, id);
    if (!before) throw new AppError("NOT_FOUND", "This lender or borrower no longer exists.", 404);
    const row = Object.keys(patch).length ? await repo.updateParty(client, id, patch) : before;
    await audit(client, { actorUserId: actor.user_id || null, action: events.PARTY_UPDATED, moduleKey: events.MODULE, entityRef: "debt_party:" + id, before, after: row });
    return row;
  });
}

/* A cleared chain approves, inside its own transaction; one that refuses sends the loan back with its note. */
onApproved.register("debt_engagement", async (client, { id, actor }) => {
  const loan = await repo.getForUpdate(client, id);
  if (!loan || loan.status !== "PENDING") return loan;
  return decided(client, loan, { approved: true, actor: actor || {}, viaChain: true });
}, { atomic: true });
onApproved.registerReject("debt_engagement", async (client, { id, entityRef, actor }) => {
  const loan = await repo.get(client, id);
  if (!loan || loan.status !== "PENDING") return loan;
  return reject(client, { id, note: (await repo.lastRejectionNote(client, entityRef)) || "Refused in the approval chain", actor: actor || {}, viaChain: true });
});

module.exports = {
  create, revise, updateDetails, approve, reject, cancel, receive, undoReceive, paidOut, toPayOut, close,
  followBankTable, setFiles, setReminders, recordInterest, changeRate, get, history, list, summary, choices, parties, updateParty, owedOn, isMoney,
  proposal, ask, askFee, bankTook, recordRepaid, approveRepaid, rejectRepaid, withdrawRepaid, addPenalty,
  agenda: agenda.within, accountsUsed: headings.list, chooseAccounts: headings.choose,
};
