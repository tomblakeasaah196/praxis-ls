/**
 * Régie d'avance (MOD-49, KB §6.8).
 *
 * Issue posts Dr 5811 / Cr <the paying account>, and only a payment request
 * issues (15530, BUILD_CONVENTIONS §1.1): there is no route, no AI action and
 * no caller here that hands money to a holder on its own. Retirement — the part that did not exist
 * before 10717 — posts Dr 4731 (per dossier) / Cr 581 for a receipt, Dr 571 /
 * Cr 581 for returned cash, Dr 658 / Cr 581 for a write-off, and is what makes
 * 581 net to zero. Aging past the policy window reclassifies the OPEN balance
 * Dr 4211 / Cr 581 (a receivable from the holder) — never auto-allocated to
 * 4731 — and is reversible via `unage` when the holder finally produces
 * receipts.
 *
 * TWO RULES THIS FILE ENFORCES THAT ARE EASY TO GET WRONG
 *
 * 1. The advance's `justified_amount` / `returned_amount` are a CACHE. They are
 *    recomputed from `regie_retirement` on every change, never incremented. An
 *    increment drifts the moment a retirement is corrected, and those two
 *    columns are what `openBalance` — and therefore aging — depends on.
 *
 * 2. Every account and journal code comes from tenant settings
 *    (`finance.regie`, seed 9094). The JS fallbacks below are last-resort only.
 *    NOTE the treasury fallback is '5211', not '521': 521 is a non-postable
 *    grouping (9000:77) and the ledger trigger `assert_line_valid` (0640:150)
 *    rejects it outright.
 *
 * AN ADVANCE IN ANOTHER CURRENCY (E2E-95) is booked at what was really paid for
 * it, and leaves the books at those same francs, receipt by receipt, so 581
 * nets to zero whatever the rate did since. Only cash handed back meets the
 * day's rate again, because it comes into a till: `inTheBooks`.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./regie.repo");
const events = require("./regie.events");
const rules = require("./regie.rules");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
// Reused rather than re-implemented: a failed statement inside a transaction
// poisons it, so the best-effort compliance flag in ageOne needs a savepoint.
const { withSavepoint } = require("../../../services/documents/operation-reference");
const { AppError } = require("../../../utils/errors");
const { getRule } = require("../../../shared/config/settings");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const { heldIn } = require("../../../shared/finance/treasury-account");
const fx = require("../../../shared/finance/foreign-currency");
const { moneyText } = require("../../../shared/text/figures");
const { sameList } = require("../../../shared/db/query-helpers");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const executor = require("../../../services/workflow/executor");
const { companyToday } = require("../../../services/documents/numbering.service");

const ref = (id) => "regie_advance:" + id;

/*
 * The source a retirement may post under (15530). The one-exit trigger reads
 * `source_doc_ref` to decide whether a credit on class 5 is allowed, so a
 * caller-supplied free string must not reach the ledger: an advance's own
 * retirement posts as the advance, and only the two documents that retire on
 * its behalf (the payment request that issued it, the file's reconciliation)
 * may post under their own name.
 */
const RETIRE_ON_BEHALF = ["cash_request:", "dossier_reconciliation:"];
const retireRef = (advanceId, asked) =>
  (asked && RETIRE_ON_BEHALF.some((p) => String(asked).startsWith(p)) ? asked : ref(advanceId));

/**
 * Last-resort account map. Every one of these is overridden by the
 * `finance.regie` setting that 9094 seeds; they exist only so an un-seeded
 * tenant still posts to something valid rather than crashing.
 */
const FALLBACK_ACCOUNTS = {
  // 581 is a grouping on a fresh chart (13960); 5811 is its postable leaf
  // (15530), and `finance.regie.accounts.regie` names it on every tenant.
  regie: "5811",
  treasury: "5211", // the POSTABLE leaf under 521 — see the file header
  cash: "571",
  holder_receivable: "4211",
  dossier_mandant: "4731",
  write_off: "658",
};
const FALLBACK_JOURNALS = { issue: "BQ", retire: "OD", age: "OD" };

/** Resolve the tenant's régie policy once per operation. */
async function policy(client) {
  const [accounts, journals, requireProof, allowPartial, warnDays] = await Promise.all([
    getRule(client, "finance", "regie", "accounts", null),
    getRule(client, "finance", "regie", "journals", null),
    getRule(client, "finance", "regie", "require_proof_for_receipt", true),
    getRule(client, "finance", "regie", "allow_partial_justification", false),
    getRule(client, "finance", "regie", "warn_before_window_days", 2),
  ]);
  return {
    accounts: { ...FALLBACK_ACCOUNTS, ...(accounts || {}) },
    journals: { ...FALLBACK_JOURNALS, ...(journals || {}) },
    // Both default to the STRICTER option: the KB states proof as a rule, and a
    // "justified" request over an open advance is the defect Landing A exists to
    // remove. A tenant may relax either; the default must not.
    requireProofForReceipt: requireProof !== false,
    allowPartialJustification: allowPartial === true,
    warnBeforeWindowDays: Number(warnDays) || 0,
  };
}

/**
 * An amount of the advance (all of it, unless said) in francs, for
 * approval-threshold routing. `workflow_step.min_amount_xaf` / `max_amount_xaf`
 * compare against this, so an EUR advance must be converted or every threshold
 * would misfire.
 */
const amountXaf = async (client, advance, amount = advance.amount) =>
  round(Number(amount || 0) * Number(advance.exchange_rate_to_xaf || 1), await decimalsOf(client, "XAF"));

/**
 * The entry of a retirement or of an ageing, as the books hold it. The advance
 * leaves them at the francs it was booked at; cash handed back enters the till
 * in the till's own currency at the day's rate, or as `accountAmount` says it
 * was counted, and the difference is an exchange gain or loss.
 *
 * `lines` are in the advance's currency, its own credit last.
 */
async function inTheBooks(client, { advance, amount, lines, date, till = null, accountAmount = null }) {
  if (fx.isBase(advance.currency) && fx.isBase(till)) return lines;
  const credit = lines[lines.length - 1];
  const decimals = await decimalsOf(client, "XAF");
  let francs = Number(amount);
  if (!fx.isBase(advance.currency)) {
    const booked = (await fx.bookedOn(client, { entryId: advance.issue_entry_id, accountCode: credit.account_code }))
      || { own: Number(advance.amount), base: await amountXaf(client, advance) };
    francs = fx.closing(booked, { before: Number(advance.justified_amount) + Number(advance.returned_amount), now: Number(amount), decimals });
  }
  if (!till) {
    return [
      ...fx.worthOf(lines.slice(0, -1), { currency: advance.currency, total: francs, decimals }),
      fx.worth(credit, { currency: advance.currency, base: francs }),
    ];
  }
  return fx.movement({
    lines: [credit], francs: [francs], into: true, accountCode: lines[0].account_code,
    money: await fx.exchange(client, { amount, currency: advance.currency, accountCurrency: till, accountAmount, date }),
    accounts: await financeAccounts(client),
  });
}

// ── Issue ───────────────────────────────────────────────────────────────────

/**
 * Hand money to a holder: Dr 5811 / Cr the paying account (§2.2, "advance paid
 * to staff"). Not an outflow: the cash is still the company's, in a member of
 * staff's pocket, until receipts justify it.
 *
 * INSIDE THE CALLER'S TRANSACTION, AND ONLY FOR A PAYMENT REQUEST (15530).
 * This used to open its own BEGIN, which committed the cash request's
 * disbursement half way through (Postgres has no nested transactions), and it
 * had its own route and AI action, so money could leave with no request at
 * all. Now `cash_request.disburse` is its only caller, and the source it posts
 * under must be that request: the one-exit trigger checks the request was
 * approved before it lets the class-5 credit through.
 *
 * `money` is the movement (`fx.exchange`): the advance in the request's
 * currency, what left the account in the account's own, and the francs.
 */
async function issueWithin(client, opts) {
  const {
    holderUserId = null, money, entityId, entryDate, sourceDocRef,
    treasuryCoa, regieCoa = null, policyWindowDays = null,
    actor = {}, ip = null,
  } = opts;
  const { amount, currency } = money;
  if (!(Number(amount) > 0)) throw new AppError("BAD_AMOUNT", "amount must be > 0", 422);
  if (!String(sourceDocRef || "").startsWith("cash_request:")) {
    throw new AppError("PAYMENT_REQUEST_REQUIRED", "A cash advance is paid through an approved payment request", 422);
  }
  if (!treasuryCoa) throw new AppError("NO_PAYING_ACCOUNT", "Pick the account the cash leaves from", 422);

  const pol = await policy(client);
  const regieAccount = regieCoa || pol.accounts.regie;
  // Business rule read from tenant settings (finance.regie.policy_window_days),
  // fallback 7. Frozen onto the row so a later change to the tenant default
  // cannot retroactively age advances already in flight.
  const windowDays = typeof policyWindowDays === "number"
    ? policyWindowDays
    : await getRule(client, "finance", "regie", "policy_window_days", 7);

  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: pol.journals.issue, entityId, entryDate,
    description: "Cash advance paid", sourceDocRef, source: "SYSTEM_RULE",
    lines: fx.movement({
      lines: [{ account_code: regieAccount, debit: amount, credit: 0 }], francs: [money.worth],
      money, accountCode: treasuryCoa, accounts: await financeAccounts(client),
    }),
    validate: true, actor, ip,
  });
  // Allocate the number BEFORE insert so it persists on the row (doc_number),
  // rather than being computed and thrown away.
  const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId, date: entryDate });
  const advance = await repo.insertAdvance(client, {
    holder_user_id: holderUserId, amount, issued_on: entryDate,
    // The rate it is in the books at, which is what it is weighed and closed by.
    currency, exchange_rate_to_xaf: fx.rateGiving(amount, money.worth, money.rate),
    policy_window_days: windowDays, issue_entry_id: entry.entry_id, state: "ISSUED",
    entity_id: entityId, doc_number: number,
  });
  await documents.capture(client, { entityRef: ref(advance.regie_advance_id), docType: "REGIE_ADVANCE", status: "VERIFIED" });

  // Open the tenant's approval chain if one is bound to regie.issued (seeded
  // as approvable by 9094). No workflow bound → { autoApproved: true }, which
  // is the default shipped state: the money has already left the bank, so the
  // advance is recorded either way.
  const chain = await executor.start(client, {
    eventTypeKey: events.ISSUED,
    entityRef: ref(advance.regie_advance_id),
    amountXaf: await amountXaf(client, advance),
    actorUserId: actor.user_id || null,
  });

  await emitEvent(client, { eventTypeKey: events.ISSUED, moduleKey: events.MODULE, entityRef: ref(advance.regie_advance_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ISSUED, moduleKey: events.MODULE, entityRef: ref(advance.regie_advance_id), after: advance, ip });
  return { entry, advance, approval: chain };
}

// ── Retirement — KB §6.8 steps 2, 3 and 5 ───────────────────────────────────

/**
 * Record one retirement and re-derive the advance from ALL of its children.
 *
 * The recompute (rather than an increment) is the whole point of the child
 * table; see rule 1 in the file header. `getForUpdate` serialises concurrent
 * retirements — without the row lock two simultaneous receipts would both read
 * the same pre-insert totals and the second would clobber the first.
 */
/**
 * The retirement itself, WITHOUT transaction management.
 *
 * Split from `retire` for the same reason `journalEntry.buildAndInsert` is split
 * from `journalEntry.post`: a caller that is already inside a transaction —
 * `cash_request.justify` closing a request and its advance together — must be
 * able to compose this without nesting a second BEGIN. Postgres has no nested
 * transactions, so an inner COMMIT would commit the OUTER caller's work early
 * and leave the rest unprotected.
 */
const RETIRE_WORDS = {
  RECEIPT: "Cash advance justified",
  CASH_RETURN: "Unspent cash returned",
  WRITE_OFF: "Cash advance written off",
};

async function retireCore(client, opts) {
  const {
    advanceId, kind, dossierId = null, proofVaultId = null, memo = null,
    entityId = null, entryDate = null, sourceDocRef = null, actor = {}, ip = null,
    // 15530: a receipt split per line account, and the cash box returned cash
    // lands in (its own ledger account, never the 571 grouping), with what was
    // counted into it when the box is held in another currency.
    debitLines = null, debitAccount = null, treasuryAccountId = null, accountAmount = null,
    policy: pol,
  } = opts;

  const advance = await repo.getForUpdate(client, advanceId);
  if (!advance) throw new AppError("NOT_FOUND", "Régie advance not found", 404);
  const amount = round(opts.amount, await decimalsSettling(client, advance.currency, advance.amount));

  rules.assertRetirable(
    advance,
    // A split receipt carries its file per line; the single-dossier check
    // stands for the unsplit one only.
    { kind, amount, dossierId: dossierId || (Array.isArray(debitLines) && debitLines.length ? "split" : null), proofVaultId },
    { requireProofForReceipt: pol.requireProofForReceipt },
  );

  const postingEntity = entityId || advance.entity_id;
  if (!postingEntity) {
    throw new AppError("ENTITY_REQUIRED", "entityId is required (this advance predates 10717 and has none stored)", 422);
  }
  const date = entryDate || (await companyToday(client, postingEntity));
  const lines = rules.retirementLines({ kind, amount, dossierId, debitLines, debitAccount }, pol.accounts);
  const till = kind === "CASH_RETURN" ? await heldIn(client, { id: treasuryAccountId, code: lines[0].account_code }) : null;

  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: pol.journals.retire, entityId: postingEntity, entryDate: date,
    description: RETIRE_WORDS[kind] || "Cash advance retired",
    sourceDocRef: retireRef(advanceId, sourceDocRef), source: "SYSTEM_RULE",
    lines: await inTheBooks(client, { advance, amount, lines, date, till, accountAmount }),
    validate: true, actor, ip,
  });

  const retirement = await repo.insertRetirement(client, {
    regie_advance_id: advanceId, kind, dossier_id: dossierId,
    amount, proof_vault_id: proofVaultId, entry_id: entry.entry_id,
    memo, retired_on: date, treasury_account_id: treasuryAccountId,
    // DATA 2.4 — see the note in cash_request.service.disburse. The journal
    // entry above is already written at this point, so a 23503 here would roll
    // back a retirement that had otherwise fully succeeded.
    created_by: await resolveActorId(client, actor.user_id),
  });

  // Re-derive from every child, including the one just inserted.
  const totals = rules.totalsFrom(await repo.listRetirements(client, advanceId));
  const nextState = rules.recomputeState(advance, totals);
  rules.assertTransition(advance.state, nextState);

  const patch = { ...totals, state: nextState };
  if (nextState === "JUSTIFIED") patch.closed_on = date;
  const updated = await repo.setState(client, advanceId, patch);

  await emitEvent(client, { eventTypeKey: events.RETIRED, moduleKey: events.MODULE, entityRef: ref(advanceId), actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.RETIRED, moduleKey: events.MODULE,
    entityRef: ref(advanceId), before: advance, after: updated, ip,
  });
  return { advance: updated, retirement, entry };
}

/**
 * Record one retirement and re-derive the advance from ALL of its children.
 *
 * The recompute (rather than an increment) is the whole point of the child
 * table; see rule 1 in the file header. `getForUpdate` serialises concurrent
 * retirements — without the row lock two simultaneous receipts would both read
 * the same pre-insert totals and the second would clobber the first.
 */
async function retire(client, opts) {
  const pol = opts.policy || (await policy(client));
  await client.query("BEGIN");
  try {
    const result = await retireCore(client, { ...opts, policy: pol });
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * Return unspent cash (TRX-42, §2.2 "unspent cash returned": Dr 57x / Cr 581).
 *
 * The holder brings back what they did not spend and Finance picks the cash
 * box it goes into. The debit is THAT box's own ledger account, read from the
 * treasury account, so the box's balance and the ledger agree; the 571
 * grouping a setting used to name is not postable on a fresh chart (13960).
 */
/** The box returned cash goes into: open, and with its own ledger account. */
async function cashBox(client, treasuryAccountId) {
  if (!treasuryAccountId) throw new AppError("CASH_BOX_REQUIRED", "Pick the cash box the money goes back into", 422);
  const { rows: [box] } = await client.query(
    "SELECT treasury_account_id, coa_code, is_active, entity_id, label, kind FROM treasury_account WHERE treasury_account_id = $1",
    [treasuryAccountId],
  );
  if (!box) throw new AppError("NOT_FOUND", "Cash box not found", 404);
  if (box.is_active === false) throw new AppError("ACCOUNT_INACTIVE", `${box.label} is closed`, 422);
  if (!box.coa_code) throw new AppError("NO_LEDGER_ACCOUNT", `${box.label} has no ledger account. Set one on the account first.`, 422);
  return box;
}

async function returnCash(client, { advanceId, amount, accountAmount = null, treasuryAccountId, entryDate = null, memo = null, actor = {}, ip = null }) {
  const box = await cashBox(client, treasuryAccountId);
  return retire(client, {
    advanceId, kind: "CASH_RETURN", amount, accountAmount, entryDate, memo,
    debitAccount: box.coa_code, treasuryAccountId: box.treasury_account_id,
    entityId: box.entity_id || null, actor, ip,
  });
}

/**
 * Hold an advance as a query (KB §6.8 step 5). No posting — the money has not
 * moved; this records that its justification is disputed. Reachable from any
 * open state, which is why it is the pressure valve that keeps
 * `require_proof_for_receipt` strict: a holder with no receipt is queried, not
 * waved through with an undocumented 4731 line.
 */
async function query(client, { advanceId, reason = null, actor = {}, ip = null }) {
  await client.query("BEGIN");
  try {
    const advance = await repo.getForUpdate(client, advanceId);
    if (!advance) throw new AppError("NOT_FOUND", "Régie advance not found", 404);
    rules.assertTransition(advance.state, "QUERIED");

    const updated = await repo.setState(client, advanceId, { state: "QUERIED" });
    await emitEvent(client, { eventTypeKey: events.QUERIED, moduleKey: events.MODULE, entityRef: ref(advanceId), actorUserId: actor.user_id || null });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.QUERIED, moduleKey: events.MODULE,
      entityRef: ref(advanceId), before: advance, after: { ...updated, reason }, ip,
    });
    await client.query("COMMIT");
    return updated;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * Write the open balance off to sundry charges (KB §6.8 step 5).
 *
 * Only from QUERIED — `assertRetirable` enforces it — because a write-off is
 * the end of a dispute, not a shortcut around one. Routed through the approval
 * chain when the tenant has bound one to `regie.write_off`: this is the
 * highest-stakes act in the module and the one most worth an amount threshold.
 */
async function writeOff(client, opts) {
  const { advanceId, amount = null, actor = {} } = opts;
  const advance = await repo.get(client, advanceId);
  if (!advance) throw new AppError("NOT_FOUND", "Régie advance not found", 404);

  const chain = await executor.start(client, {
    eventTypeKey: events.WRITE_OFF,
    entityRef: ref(advanceId),
    amountXaf: await amountXaf(client, advance, amount ?? rules.openBalance(advance)),
    actorUserId: actor.user_id || null,
  });
  // A chain was opened: the write-off is pending a decision, so nothing posts
  // yet. The Approvals surface completes it via the on-approved hook.
  if (chain && chain.autoApproved === false) return { advance, approval: chain, posted: false };

  const result = await retire(client, {
    ...opts,
    kind: "WRITE_OFF",
    amount: amount ?? rules.openBalance(advance),
  });
  return { ...result, approval: chain, posted: true };
}

/**
 * Reverse an aging reclassification (Dr 581 / Cr 4211) so a late-justifying
 * holder can retire normally.
 *
 * Without this, aging is a one-way door: the balance sits in 4211 and a receipt
 * cannot post against 581 because 581 is already flat. `journalEntry.reverse`
 * writes the linked contra entry and enforces one-reversal-per-entry via
 * `ux_one_reversal_per_entry` (0464:59), so this cannot double-unage.
 *
 * NOTE `reverse` manages its own BEGIN/COMMIT, so this function deliberately
 * does NOT wrap it in an outer transaction — nesting would commit the reversal
 * early and leave the state update unprotected. The state write follows it and
 * is a single statement.
 */
async function unage(client, { advanceId, entryDate = null, reason = null, actor = {}, ip = null }) {
  const advance = await repo.get(client, advanceId);
  if (!advance) throw new AppError("NOT_FOUND", "Régie advance not found", 404);
  if (advance.state !== "AGED_UNJUSTIFIED") {
    throw new AppError("NOT_AGED", "Only an aged advance can be un-aged", 422);
  }
  if (!advance.aged_entry_id) {
    // Advances aged before 10717 have no stored entry reference, so the
    // reclassification cannot be reversed automatically. Say so plainly rather
    // than posting a second, unlinked entry that would break the
    // one-reversal-per-entry invariant's intent.
    throw new AppError(
      "NO_AGING_ENTRY",
      "This advance was aged before its reclassification entry was recorded; reverse it manually from the ledger",
      422,
    );
  }

  await journalEntry.reverse(client, {
    entryId: advance.aged_entry_id,
    reason: reason || "Régie advance justified after aging",
    entryDate, actor, ip,
  });

  // Back to whatever the retirements say it is — ISSUED if untouched, or
  // PARTIALLY_JUSTIFIED if some receipts had already been filed.
  const totals = rules.totalsFrom(await repo.listRetirements(client, advanceId));
  const consumed = Number(totals.justified_amount) + Number(totals.returned_amount);
  const restored = consumed > 0 ? "PARTIALLY_JUSTIFIED" : "ISSUED";
  rules.assertTransition(advance.state, restored);

  const updated = await repo.setState(client, advanceId, {
    ...totals, state: restored, aged_entry_id: null,
  });
  await emitEvent(client, { eventTypeKey: events.UNAGED, moduleKey: events.MODULE, entityRef: ref(advanceId), actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.UNAGED, moduleKey: events.MODULE,
    entityRef: ref(advanceId), before: advance, after: updated, ip,
  });
  return updated;
}

// ── Aging ───────────────────────────────────────────────────────────────────

/** Reclassify one advance's open balance 581 -> 4211. Idempotent per advance. */
async function ageOne(client, advance, opts) {
  const { entityId, entryDate, holderReceivableCoa = null, regieCoa = null, actor = {}, ip = null } = opts;
  // Always the advance itself (15530): the reclassification moves the advance,
  // and a job's free string would not tell the one-exit trigger what it is.
  const sourceDocRef = ref(advance.regie_advance_id);
  const open = rules.openBalance(advance);
  if (open <= 0) return null;

  const pol = opts.policy || (await policy(client));
  const receivable = holderReceivableCoa || pol.accounts.holder_receivable;
  const regieAccount = regieCoa || pol.accounts.regie;
  const postingEntity = entityId || advance.entity_id;
  if (!postingEntity) throw new AppError("ENTITY_REQUIRED", "entityId is required", 422);

  await client.query("BEGIN");
  try {
    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: pol.journals.age, entityId: postingEntity, entryDate,
      description: "Cash advance overdue, reclassified to the holder", sourceDocRef, source: "SYSTEM_RULE",
      lines: await inTheBooks(client, {
        advance, amount: open, date: entryDate,
        lines: [
          { account_code: receivable, debit: open, credit: 0 },
          { account_code: regieAccount, debit: 0, credit: open },
        ],
      }),
      validate: true, actor, ip,
    });
    // Store the entry so the reclassification can be reversed. Before 10717 this
    // was posted and forgotten, which made aging irreversible.
    const updated = await repo.setState(client, advance.regie_advance_id, {
      state: "AGED_UNJUSTIFIED", aged_entry_id: entry.entry_id,
    });

    // MOD-65 half of KB §6.8's closing sentence: "MOD-49 owns issuance and
    // retirement; MOD-65 raises the aging flag." The event was emitted but the
    // flag never was, and `compliance_flag`'s own DDL comment (0340:29) names
    // 'advance.aged_unjustified' as an intended rule_key.
    //
    // THE SAVEPOINT IS LOAD-BEARING, and this catch was a real bug before it.
    // The intent is best-effort — a failure to raise the flag must not roll
    // back a correct reclassification — but a bare try/catch does NOT buy that
    // inside a transaction. We are between BEGIN and COMMIT, and Postgres
    // aborts the whole transaction on any statement error: after a failed
    // INSERT every later statement answers 25P02 "current transaction is
    // aborted", so the emitEvent, the audit and the COMMIT below would all
    // fail and the reclassification would be lost — the exact outcome the
    // comment promised to prevent. withSavepoint scopes the failure so only
    // the flag is rolled back.
    try {
      await withSavepoint(client, "regie_aging_flag", () =>
        client.query(
          "INSERT INTO compliance_flag (rule_key, entity_ref, severity, message) VALUES ($1,$2,$3,$4)",
          [
            events.AGED,
            ref(advance.regie_advance_id),
            "WARN",
            `Advance ${advance.doc_number || advance.regie_advance_id} unjustified ${rules.daysBetween(advance.issued_on, entryDate)} days after issue; ${moneyText(open, advance.currency)} reclassified to holder receivable`,
          ],
        ),
      );
    } catch (flagErr) {
      /* @silent:storage — the advisory flag is a secondary record; the
         savepoint above already undid it, and the reclassification it
         annotates is the operation that must survive. */
      logger.warn({ err: flagErr, advance: advance.regie_advance_id }, "regie aging flag not raised");
    }

    await emitEvent(client, { eventTypeKey: events.AGED, moduleKey: events.MODULE, entityRef: ref(advance.regie_advance_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.AGED, moduleKey: events.MODULE, entityRef: ref(advance.regie_advance_id), after: updated, ip });
    await client.query("COMMIT");
    return updated;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/** Age every advance past its window. `today` defaults to now (YYYY-MM-DD). */
async function ageDue(client, opts) {
  const today = opts.today || (await companyToday(client));
  const pol = await policy(client);
  const candidates = await repo.listAgeable(client);
  const aged = [];
  for (const adv of candidates) {
    if (!rules.isAged(adv, today)) continue;
    /// eslint-disable-next-line no-await-in-loop
    const res = await ageOne(client, adv, { ...opts, policy: pol, entryDate: opts.entryDate || today });
    if (res) aged.push(adv.regie_advance_id);
  }
  return { aged, count: aged.length };
}

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * One advance, with everything the detail view needs: its retirement ledger,
 * the derived balance, and the transitions the SERVER says are available.
 *
 * `next` ships from here so the client renders the actions the state machine
 * allows rather than keeping a second copy of `NEXT` in TSX — two copies drift.
 */
async function get(client, id) {
  const advance = await repo.get(client, id);
  if (!advance) return null;
  const today = await companyToday(client, advance.entity_id);
  const pol = await policy(client);
  advance.retirements = await repo.listRetirements(client, id);
  advance.claims = await repo.listClaims(client, id);
  advance.open_balance = rules.openBalance(advance);
  advance.amount_xaf = await amountXaf(client, advance);
  advance.days_to_window = rules.daysToWindow(advance, today);
  advance.is_aged = rules.isAged(advance, today);
  advance.is_due_soon = rules.isDueSoon(advance, today, pol.warnBeforeWindowDays);
  advance.next = rules.NEXT[advance.state] || [];
  return Object.assign(advance, await repo.about(client, id));
}

/** A page of the register, each advance with what is still open on it and the days it has left. */
async function list(client, q = {}) {
  const today = q.today || (await companyToday(client));
  const rows = await repo.list(client, q);
  return sameList(rows, rows.map((r) => ({
    ...r, open_balance: rules.openBalance(r), days_to_window: rules.daysToWindow(r, today), is_aged: rules.isAged(r, today),
  })));
}

/**
 * "My advances" — what THIS holder still owes justification for.
 *
 * Every other surface in this module is finance-facing, but the person who owes
 * the receipts is the holder, and nothing told them so. An advance nobody is
 * asked about ages by default, which turns the 4211 reclassification into
 * routine bookkeeping instead of the exception it is meant to be.
 *
 * Self-scoped: the caller's own user id is passed by the controller from
 * req.user, never from the query string, so this cannot be pointed at someone
 * else's float. That is why the route carries no MOD-49 grant — the same
 * pattern as hr_query's /mine.
 */
async function mine(client, holderUserId, q = {}) {
  if (!holderUserId) return [];
  const today = q.today || (await companyToday(client));
  const pol = await policy(client);
  const rows = await repo.list(client, {
    holder_user_id: holderUserId,
    open: "true",
    limit: q.limit,
    offset: q.offset,
  });
  return rows
    .map((r) => ({
      ...r,
      open_balance: rules.openBalance(r),
      days_to_window: rules.daysToWindow(r, today),
      is_aged: rules.isAged(r, today),
      is_due_soon: rules.isDueSoon(r, today, pol.warnBeforeWindowDays),
    }))
    .sort((a, b) => a.days_to_window - b.days_to_window);
}

/** The aging watchlist: open advances at or past their own window. */
async function watchlist(client, q = {}) {
  const today = q.today || (await companyToday(client));
  const pol = await policy(client);
  const rows = await repo.listAgeable(client);
  return rows
    .filter((r) => rules.isAged(r, today) || rules.isDueSoon(r, today, pol.warnBeforeWindowDays))
    .map((r) => ({
      ...r,
      open_balance: rules.openBalance(r),
      days_to_window: rules.daysToWindow(r, today),
      is_aged: rules.isAged(r, today),
    }))
    .sort((a, b) => a.days_to_window - b.days_to_window);
}

/** The Cash Advances KPI strip (TRX-43): held, overdue, due this week. */
async function kpis(client, q = {}) {
  const today = q.today || (await companyToday(client));
  const { rows } = await client.query(
    "SELECT amount, justified_amount, returned_amount, exchange_rate_to_xaf, issued_on, policy_window_days, state "
      + "FROM regie_advance WHERE state <> 'JUSTIFIED'",
  );
  // Declarations, and the advances they are on: a total is the number of rows it opens.
  const { rows: [c] } = await client.query(
    `SELECT COUNT(*)::int AS n, COUNT(DISTINCT regie_advance_id)::int AS advances,
            (SELECT COUNT(*)::int FROM regie_advance) AS total
       FROM regie_claim WHERE status = 'PENDING'`,
  );
  return {
    ...rules.advanceKpis(rows, today),
    total: Number((c && c.total) || 0), to_check_count: Number((c && c.advances) || 0), claims_to_check: Number((c && c.n) || 0),
  };
}

/* ── The holder's own advance (My Requests, TRX-73) ─────────────────────────
 *
 * The person holding an advance accounts for it from My Workspace, with no
 * MOD-49 grant, and every function below is behind one rule: the advance must
 * be the caller's. Anything else answers 404, so an id that is not yours
 * cannot be told apart from one that does not exist.
 *
 * ── THE HOLDER DECLARES, FINANCE CONFIRMS (15570) ──────────────────────────
 *
 * #937 let the holder RETIRE their own advance from here: a receipt posted the
 * expense and cleared the advance, returned cash raised a cash box's balance,
 * each on the holder's word, with the receipt optional and the date theirs.
 * So a receipt or returned cash is now a CLAIM (regie_claim, PENDING) that
 * posts nothing. Finance confirms it, which runs the same `retireCore` Finance
 * would have run, under Finance's name; or sends it back with a reason. The
 * person confirming can be neither the holder nor whoever declared it.
 */
const notYours = () => new AppError("NOT_FOUND", "Cash advance not found", 404);
const sameUser = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

async function assertHolder(client, holderUserId, advanceId) {
  if (!holderUserId) throw notYours();
  const advance = await repo.get(client, advanceId);
  if (!advance || !sameUser(advance.holder_user_id, holderUserId)) throw notYours();
  return advance;
}

async function mineGet(client, holderUserId, advanceId) {
  await assertHolder(client, holderUserId, advanceId);
  return get(client, advanceId);
}

/** What the holder has declared on an advance and Finance has not yet decided. */
async function pendingClaimsTotal(client, advanceId, kind = null) {
  const { rows: [r] } = await client.query(
    "SELECT COALESCE(SUM(amount), 0) AS t FROM regie_claim WHERE regie_advance_id = $1 AND status = 'PENDING'"
      + (kind ? " AND kind = $2" : ""),
    kind ? [advanceId, kind] : [advanceId],
  );
  return round2(r && r.t);
}

/**
 * A receipt or returned cash, declared by the holder against their own
 * advance. Posts nothing: Finance confirms it.
 */
async function mineClaim(client, holderUserId, { advanceId, kind, amount, dossierId = null, proofVaultId = null, treasuryAccountId = null, memo = null, actor = {}, ip = null }) {
  const advance = await assertHolder(client, holderUserId, advanceId);
  if (kind !== "RECEIPT" && kind !== "CASH_RETURN") {
    throw new AppError("NOT_YOURS_TO_DECIDE", "Only Finance can write off an advance. Declare a receipt, or the cash you returned.", 403);
  }
  // As `retireCore` will post it, once Finance confirms.
  const amt = round(amount, await decimalsSettling(client, advance.currency, advance.amount));
  const left = round2(rules.openBalance(advance) - (await pendingClaimsTotal(client, advanceId)));
  if (!(amt > 0)) throw new AppError("BAD_AMOUNT", "The amount must be more than zero", 422);
  if (amt > left + 0.005) {
    throw new AppError("OVER_CLAIMED", `Only ${moneyText(left, advance.currency)} of this advance is left to account for, once what you already declared is counted.`, 422);
  }

  if (kind === "RECEIPT") {
    if (!dossierId) throw new AppError("OPS_CONTEXT_REQUIRED", "Choose the operations file the receipt belongs to", 422);
    if (!proofVaultId) throw new AppError("RECEIPT_REQUIRED", "Attach the receipt. Finance checks the amount against it.", 422);
    const myFiles = require("../my_payment_request/my_payment_request.repo");
    if (!(await myFiles.worksOn(client, holderUserId, dossierId))) {
      throw new AppError("NOT_YOUR_FILE", "Choose a file you work on. Ask Finance to record a receipt for any other file.", 403);
    }
    const { rows: [doc] } = await client.query(
      "SELECT entity_ref FROM document_vault WHERE doc_id = $1",
      [proofVaultId],
    );
    if (!doc || doc.entity_ref !== ref(advanceId)) {
      throw new AppError("RECEIPT_NOT_THIS_ADVANCE", "Attach the receipt to this advance, then declare it.", 422);
    }
  } else {
    const box = await cashBox(client, treasuryAccountId);
    if (box.kind !== "CASH") throw new AppError("NOT_A_CASH_BOX", `${box.label} is not a cash box`, 422);
  }

  const claim = await repo.insertClaim(client, {
    regie_advance_id: advanceId, kind, amount: amt,
    dossier_id: kind === "RECEIPT" ? dossierId : null,
    proof_vault_id: kind === "RECEIPT" ? proofVaultId : null,
    treasury_account_id: kind === "CASH_RETURN" ? treasuryAccountId : null,
    memo, submitted_by: holderUserId,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "regie.claim_submitted", moduleKey: events.MODULE,
    entityRef: ref(advanceId), after: claim, ip,
  });
  return get(client, advanceId);
}

async function claimForDecision(client, claimId, actor) {
  const claim = await repo.getClaimForUpdate(client, claimId);
  if (!claim) throw new AppError("NOT_FOUND", "Declaration not found", 404);
  if (claim.status !== "PENDING") throw new AppError("CLAIM_DECIDED", "This declaration has already been decided", 409);
  const advance = await repo.get(client, claim.regie_advance_id);
  const me = actor && actor.user_id;
  if (!me || sameUser(me, claim.submitted_by) || sameUser(me, advance && advance.holder_user_id)) {
    throw new AppError("NOT_YOURS_TO_CONFIRM", "Someone other than the holder checks what they declared.", 403);
  }
  return claim;
}

/** Finance confirms a declaration: the retirement it describes posts now. */
async function confirmClaim(client, { claimId, entryDate = null, accountAmount = null, actor = {}, ip = null }) {
  const pol = await policy(client);
  await client.query("BEGIN");
  try {
    const claim = await claimForDecision(client, claimId, actor);
    const common = {
      advanceId: claim.regie_advance_id, amount: Number(claim.amount), memo: claim.memo,
      entryDate, actor, ip, policy: pol,
    };
    let result;
    if (claim.kind === "RECEIPT") {
      result = await retireCore(client, {
        ...common, kind: "RECEIPT", dossierId: claim.dossier_id, proofVaultId: claim.proof_vault_id,
      });
    } else {
      const box = await cashBox(client, claim.treasury_account_id);
      result = await retireCore(client, {
        ...common, kind: "CASH_RETURN", accountAmount,
        debitAccount: box.coa_code, treasuryAccountId: box.treasury_account_id, entityId: box.entity_id || null,
      });
    }
    await repo.decideClaim(client, claimId, {
      status: "CONFIRMED", decided_by: await resolveActorId(client, actor.user_id),
      regie_retirement_id: result.retirement.regie_retirement_id,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "regie.claim_confirmed", moduleKey: events.MODULE,
      entityRef: ref(claim.regie_advance_id), after: { regie_claim_id: claimId, kind: claim.kind, amount: claim.amount }, ip,
    });
    await client.query("COMMIT");
    return get(client, claim.regie_advance_id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/** Finance sends a declaration back to the holder, with the reason. */
async function returnClaim(client, { claimId, reason, actor = {}, ip = null }) {
  await client.query("BEGIN");
  try {
    const claim = await claimForDecision(client, claimId, actor);
    await repo.decideClaim(client, claimId, {
      status: "RETURNED", decided_by: await resolveActorId(client, actor.user_id), decision_reason: reason,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "regie.claim_returned", moduleKey: events.MODULE,
      entityRef: ref(claim.regie_advance_id), after: { regie_claim_id: claimId, reason }, ip,
    });
    await client.query("COMMIT");
    return get(client, claim.regie_advance_id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * The cash boxes a holder may bring money back to: every open cash box with a
 * ledger account. Names only, never a balance: what a box holds is Treasury's.
 */
async function cashBoxes(client) {
  const { rows } = await client.query(
    `SELECT treasury_account_id, label, currency
       FROM treasury_account
      WHERE kind = 'CASH' AND is_active IS NOT FALSE AND coa_code IS NOT NULL
      ORDER BY label`,
  );
  return rows;
}

/**
 * The receipt for my own advance, filed in the vault before the retirement
 * names it (the same two steps as Finance's screen). Held to the cost proof
 * rules of the vault's own upload: PDF, image, Word or Excel, 15 MB, contents
 * checked.
 */
async function mineProof(client, holderUserId, { advanceId, dossierId = null, file, slug, actor = {} }) {
  await assertHolder(client, holderUserId, advanceId);
  if (!file) throw new AppError("BAD_FILE", "Choose the receipt to attach", 400);
  const vault = require("../../vault/document_vault/document_vault.service");
  const { COST_PROOF_TYPES, COST_PROOF_MAX_BYTES } = require("../../vault/document_vault/document_vault.types");
  const doc = await vault.createDocument(client, {
    entityRef: ref(advanceId), docType: "COST_PROOF", file, dossierId,
    originalName: file.originalname || null, fileContext: "Cash advance receipt",
    maxBytes: COST_PROOF_MAX_BYTES, allowedTypes: COST_PROOF_TYPES, sniff: true,
    slug, actor,
  });
  return { doc_id: doc.doc_id, file_name: doc.file_name || file.originalname || null };
}

module.exports = {
  issueWithin, retire, retireCore, returnCash, query, writeOff, unage, ageOne, ageDue,
  get, list, watchlist, mine, policy, kpis,
  assertHolder, mineGet, mineClaim, confirmClaim, returnClaim, pendingClaimsTotal, cashBoxes, mineProof,
};
