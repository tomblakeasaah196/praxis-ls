/**
 * Payment request (MOD-49, KB §6.8; the table keeps its name, cash_request).
 * Lifecycle: createDraft → submit (capture) → validate → approve (number)/reject
 * → disburse → justify. All SQL is in the repo.
 *
 * THE ONLY EXIT FOR MONEY (15530, BUILD_CONVENTIONS §1.1). Every payment a
 * tenant makes is one of these: typed by a person (MANUAL_OPS, MANUAL_ADMIN),
 * raised by a source's "Request payment" (`requestPayment`), or recorded after
 * the fact from a bank statement line (`recordAfterTheFact`). Disbursing one
 * posts per §2.2: a cash advance is Dr 5811 / Cr the paying account through
 * the régie module, anything else is Dr the account each line settles /
 * Cr the paying account, straight away. The ledger's trg_entry_one_exit
 * refuses a class-5 credit that no approved request authorised.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./cash_request.repo");
const events = require("./cash_request.events");
const {
  assertTransition, sumField, computeTotals, assertMethod, disbursementState,
  budgetBreaches, apportionSettlement, budgetControl,
  // Which act leaves which signature (12773). In the rules because adding a key
  // puts another signature on every voucher — see the note there.
  TRANSITION_SEAL, DISBURSE_SEAL, RECEIPT_SEAL,
} = require("./cash_request.rules");
const regie = require("../regie/regie.service");
// The budget this document draws down (12771). The costing owns that read and
// its arithmetic; asking it is one call and keeps the formula in one place.
// No cycle: costing.service does not know cash requests exist.
const costingService = require("../costing/costing.service");
const currencySvc = require("../../master/currency/currency.service");
const { logger } = require("../../../config/logger");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const proofObligations = require("../../../services/compliance/proof-obligation.service");
// Q17: the catalogue decides whether a line owes a receipt. One reader for that
// question in the whole codebase — the compliance service uses the same one.
const dictionaryRules = require("../../master/financial_dictionary/financial_dictionary.rules");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { makerCheck } = require("../../../services/workflow/maker-checker");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { accountFor, financeAccounts } = require("../../../shared/config/finance-accounts");
const { inputVatAccounts } = require("../../../shared/finance/input-vat");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const fx = require("../../../shared/finance/foreign-currency");
const { overdraftLimit } = require("../../../shared/finance/overdraft-limit");
const { moneyText } = require("../../../shared/text/figures");
const { atomically } = require("../../../shared/db/tx");
const rules = require("./cash_request.rules");
const sources = require("./cash_request.sources");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const costRepo = require("../cost_tracking/cost_tracking.repo");
const { mainEntityId } = require("../../master/corporate_entity/corporate_entity.repo");

const ref = (id) => "cash_request:" + id;
/*
 * The receipt for ONE instalment (12773, owner Q16 C).
 *
 * `document_vault`, `document_signature` and the verification portal are all
 * keyed on one entity_ref per document, and the renderer derives the ref it
 * looks seals up under as `<doc_type lowercased>:<record id>`
 * (template.service.js). So this string is not a convention this file invents —
 * it is the one the renderer will use, spelled here so the two cannot drift.
 */
const receiptRef = (paymentId) => "cash_payment_receipt:" + paymentId;

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * The decimals a request's lines are written with. What a person types has its
 * currency's own: whole francs (E2E-83). What a source asks for keeps the figure
 * the source owes, already rounded there: a bill from before whole francs, or a
 * charge on a bank statement, is paid to the cent it was recorded at.
 */
const lineDecimals = (client, sourceKind, currency) =>
  (rules.MANUAL_KINDS.includes(sourceKind || "MANUAL_OPS") ? decimalsOf(client, currency) : 2);

/**
 * One payload line's columns (12771).
 *
 * `qty` × `unit_cost` is the shape the legacy carried and `costing_line` still
 * does; `budget_amount` is DERIVED from them and kept, so every existing reader
 * — the voucher, `computeTotals`, the AI manifest — stays correct.
 *
 * BACKWARD COMPATIBLE BY CONSTRUCTION. A caller that sends only `budget_amount`
 * (the AI actions and today's create form both do) is read as 1 × that amount,
 * which is exactly what it meant.
 */
function lineFields(l, lineNo, decimals) {
  const shaped = l.qty !== undefined || l.unit_cost !== undefined;
  const qty = shaped ? Number(l.qty ?? 1) : 1;
  const unit = shaped ? Number(l.unit_cost ?? 0) : Number(l.budget_amount || 0);
  const q = Number.isFinite(qty) && qty > 0 ? qty : 1;
  const priced = Number.isFinite(unit) && unit > 0 ? unit : 0;
  // A price for one keeps two decimals in every currency; an amount asked for whole does not.
  const u = shaped ? priced : round(priced, decimals);
  return {
    dictionary_item_id: l.dictionary_item_id || null,
    // The budget line this claim draws down. NULL on an overhead request, which
    // has no operations file and therefore no costing.
    costing_line_id: l.costing_line_id || null,
    label: l.label || "Line",
    line_no: lineNo,
    qty: q,
    unit_cost: round2(u),
    budget_amount: round(q * u, decimals),
    spent_amount: l.spent_amount || 0,
    is_disbursement: l.is_disbursement === true,
    proof_vault_id: l.proof_vault_id || null,
    // §3.5 — legacy per-line VAT % and "Just. Req?" (10746).
    vat_percent: l.vat_percent ?? null,
    justification_required: l.justification_required === true,
    source: l.costing_line_id ? "IMPORTED" : "MANUAL",
    // 15530: the account a direct payment debits for this line (§2.2). Set by
    // the source that raised the request; a manual line falls back to its
    // dictionary item's purchase rule, or 4731 for a débours.
    settle_account: l.settle_account || null,
  };
}

/**
 * Write the request's lines, KEEPING the id of every line that survives (12771).
 *
 * ── WHY THIS IS NO LONGER A DELETE-AND-REINSERT ────────────────────────────
 *
 * It was, so every `cash_request_line_id` changed on every draft save — which
 * is why this function had to clear every proof-obligation flag first and let
 * the re-check raise them again: the flags pointed at ids that were about to
 * stop existing. Matching in place removes the dance entirely, and only the
 * lines actually being REMOVED lose their flag.
 *
 * Identity, in order of confidence:
 *   1. `cash_request_line_id` in the payload — the worksheet round-trips it, so
 *      an edit is unambiguous even when the label and the amount both change;
 *   2. `costing_line_id` — an imported line is the claim against that budget
 *      line, and a request holds at most one per budget line in practice;
 *   3. neither → a new line.
 *
 * A prior line is claimed at most once (the `Set`), so two payload lines
 * pointing at the same budget line produce one edit and one insert rather than
 * two edits of the same row.
 */
/**
 * A line may draw only on its OWN request's costing (15570).
 *
 * `costing_line_id` came straight from the payload, and nothing checked it
 * against the request: a line naming a budget line on another file's costing
 * was stored, and its claim then counted against that file's budget rather
 * than this one's. My Requests (#937) opened the payload to every employee,
 * which turned an unlikely mistake into something anyone could do.
 */
async function assertLinesOnCosting(client, costingId, lines = []) {
  const ids = [...new Set((lines || []).map((l) => l && l.costing_line_id).filter(Boolean))];
  if (!ids.length) return;
  if (!costingId) {
    throw new AppError("LINE_NOT_ON_COSTING", "This request has no costing, so a line cannot draw on a budget line", 422);
  }
  const { rows } = await client.query(
    "SELECT costing_line_id FROM costing_line WHERE costing_id = $1 AND costing_line_id = ANY($2::uuid[])",
    [costingId, ids],
  );
  if (rows.length !== ids.length) {
    throw new AppError("LINE_NOT_ON_COSTING", "A line draws on a budget line that is not on this request's costing", 422);
  }
}

/** Every account these lines name can take an entry, said by line (rules.assertAccountUsable). */
async function assertAccountsUsable(client, lines, { hasFile = false } = {}) {
  const named = (lines || []).map((l, i) => ({ ...l, at: i + 1 })).filter((l) => l.settle_account);
  if (!named.length) return;
  const chart = new Map((await repo.chartAccounts(client, [...new Set(named.map((l) => l.settle_account))])).map((a) => [a.code, a]));
  for (const l of named) {
    rules.assertAccountUsable({
      label: l.label || "Line", account: l.settle_account, found: chart.get(l.settle_account),
      isDisbursement: l.is_disbursement === true, hasFile, lineNo: l.at,
    });
  }
}

/**
 * The accounts a person named on their own request (E2E-120). One a source
 * raised names its account itself, and may hold the general account of a party
 * that has its own since: that one is read again when it is paid (`settles`).
 */
async function assertNamedAccounts(client, { kind, lines, dossierId }) {
  if (!rules.MANUAL_KINDS.includes(kind || "MANUAL_OPS")) return;
  await assertAccountsUsable(client, lines, { hasFile: Boolean(dossierId) });
}

async function replaceLines(client, id, lines, decimals) {
  const prior = await repo.lineIdentities(client, id);
  const byId = new Map(prior.map((p) => [p.cash_request_line_id, p]));
  const byCostingLine = new Map();
  for (const p of prior) {
    if (p.costing_line_id && !byCostingLine.has(p.costing_line_id)) byCostingLine.set(p.costing_line_id, p);
  }

  const kept = new Set();
  const matched = lines.map((l) => {
    let match = l.cash_request_line_id ? byId.get(l.cash_request_line_id) : null;
    if (!match && l.costing_line_id) match = byCostingLine.get(l.costing_line_id);
    if (!match || kept.has(match.cash_request_line_id)) return { line: l, match: null };
    kept.add(match.cash_request_line_id);
    // Imported again, or saved by a caller that says nothing of the receipt:
    // the answer already on the line stands, for as long as it is the same charge.
    const answered = typeof l.justification_required !== "boolean" && match.dictionary_item_id === (l.dictionary_item_id || null);
    return { line: answered ? { ...l, justification_required: match.justification_required } : l, match };
  });
  // The dictionary's answer, HERE because this is the one function every writer
  // of lines goes through (create, edit, import).
  const answeredLines = await applyCatalogueObligations(client, matched.map((m) => m.line));

  const writes = [];
  answeredLines.forEach((l, i) => {
    const fields = lineFields(l, i + 1, decimals);
    const { match } = matched[i];
    if (match) {
      // No screen shows the account, so none sends it back: a payload that says
      // nothing of it does not take it away. Another charge brings its own.
      if (l.settle_account === undefined && match.dictionary_item_id === fields.dictionary_item_id) {
        fields.settle_account = match.settle_account || null;
      }
      writes.push({ id: match.cash_request_line_id, fields });
    } else {
      writes.push({ id: null, fields: { cash_request_id: id, ...fields } });
    }
  });

  // A reminder on a line that is about to stop existing asks for something
  // nobody can ever give.
  for (const p of prior) {
    if (kept.has(p.cash_request_line_id)) continue;
     
    await proofObligations.clearFor(client, proofObligations.RULE_KEYS.cash_request_line, "cash_request_line:" + p.cash_request_line_id);
  }

  await repo.deleteLinesExcept(client, id, [...kept]);
  const written = [];
  for (const w of writes) {
     
    written.push(w.id ? await repo.updateLine(client, w.id, w.fields) : await repo.insertLine(client, w.fields));
  }
  return written;
}

/**
 * Record what was actually SPENT against lines that already exist (12771).
 *
 * ── WHY JUSTIFICATION MUST NOT GO THROUGH `replaceLines` ───────────────────
 *
 * It used to, and once a line carries `costing_line_id` that is destructive: a
 * justify payload built from a screen carries labels and amounts but no ids, so
 * every line would be read as new, the originals deleted, and the budget link
 * silently lost. The ledger would then stop counting a disbursed request as
 * committed — the file would appear to regain headroom it had already spent.
 *
 * It is also the wrong MODEL. By the time a request is justified it has been
 * disbursed: its lines are frozen facts (what was approved and paid), and
 * justification says what each was spent on. Nothing is added and nothing is
 * removed, so this only ever writes `spent_amount` and the supporting document.
 *
 * Matched by id when the caller round-trips one, else by position — the order
 * `listLines` returns is `line_no`, which is the order the screen rendered.
 * A payload longer than the line set is refused rather than truncated: it means
 * the caller is trying to invent a line at justification, and silently dropping
 * it would lose spend somebody recorded.
 */
async function applySpend(client, cr, lines) {
  const existing = await repo.listLines(client, cr.cash_request_id);
  const decimals = await decimalsSettling(client, cr.currency, cr.amount);
  if (lines.length > existing.length) {
    throw new AppError(
      "LINE_COUNT_MISMATCH",
      `This request has ${existing.length} line(s); the justification carries ${lines.length}. Justification records what was spent against the lines that were approved. It cannot add new ones.`,
      422,
    );
  }
  const byId = new Map(existing.map((l) => [l.cash_request_line_id, l]));
  const written = [];
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const target = (l.cash_request_line_id && byId.get(l.cash_request_line_id)) || existing[i];
    if (!target) continue;
    const fields = { spent_amount: round(l.spent_amount, decimals) };
    // Only overwrite the proof when one is offered — a payload that omits it is
    // not a payload that revokes it.
    if (l.proof_vault_id !== undefined) fields.proof_vault_id = l.proof_vault_id || null;
     
    written.push(await repo.updateLine(client, target.cash_request_line_id, fields));
  }
  return written;
}

/* ═══════════════════════ THE SEALS (12773, owner Q12) ═════════════════════
 *
 * ── WHY THE TRANSITION SIGNS, AND NOT A PERSON ─────────────────────────────
 *
 * The same argument the costing settled, and it transfers whole: the button IS
 * the decision. An approver who has just pressed "Approve" has approved, and
 * asking them to then choose a signature card is asking the same question
 * twice — which is how a control becomes a thing people click through. Sealing
 * inside the transition also makes the two inseparable: there is no path that
 * records an approval without a seal, and no seal not backed by a status
 * change.
 *
 * ── THREE SIGNATORIES, AND WHY VALIDATION IS NOT ONE OF THEM ───────────────
 *
 * The owner's rule (Q12, Q20): the requestor, the approving authority and the
 * disbursing authority. *"Validating is just a visa. No official signature."*
 * Finance checks the funds and the budget against the control block; it does
 * not commit the company to anything, and a fourth seal on the page would
 * misdescribe who decided.
 *
 *   SUBMITTED   the requestor  — raising the claim IS the assertion
 *   APPROVED    the approver   — the authority the money moves under
 *   first payment the disburser — on the voucher once, and on every receipt
 *
 * The disbursing seal lands on the VOUCHER only for the first instalment. A
 * request paid in three tranches would otherwise carry three identical seals
 * and a five-box signature strip; each tranche gets its own seal where it
 * belongs, on its own receipt.
 *
 * ── AND WHY A FAILURE HERE DOES NOT UNDO THE DECISION ──────────────────────
 *
 * Best-effort, deliberately — the costing's rule, for the costing's reason.
 * The decision is the business fact; the seal is its evidence. A tenant that
 * has not run 12773, or has emptied its policy, would otherwise find every
 * approval failing with EMPTY_SIGNATURE_MENU on a screen that says nothing
 * about signatures. It is logged at error level: an unsealed approval is a
 * real gap in the evidence chain, just not one worth refusing the money over.
 */
async function seal(client, { entityRef, docType, recordId, signReason, actor = {}, settled = null }) {
  if (!signReason || !actor.user_id) return;
  try {
    // Required lazily: document_signature pulls the template service, which
    // requires this module back for the cash-request projection.
    const signatures = require("../../vault/document_signature/document_signature.service");
    const presets = require("../../../services/signatures/presets");
    const templateSvc = require("../../documents/template/template.service");
    const menu = await presets.resolveMenu(client, { docType });
    /*
     * The document as it stands INSIDE this transaction, passed in rather than
     * left to `signInternal` to load. Its own loader would run after the caller
     * has decided WHEN to build it, and the whole point is that this payload is
     * the post-transition document — a seal built before the update would
     * attest to the status the request was moving OUT of.
     *
     * `loadRecord` is the same projection the page renders from, because
     * canonical.js hashes the shape the registry produces; hashing a second,
     * hand-rolled shape would mean the seal attests to something the reader
     * never sees. It is safe here for one reason: it reads the rows this
     * transaction has already written, on this client.
     */
    const rec = await templateSvc.loadRecord(client, docType, recordId);
    await signatures.signInternal(client, {
      entityRef, docType, presetCode: menu.default, signReason, actor, doc: rec ? rec.data : null,
      // Confirmed by the signer's passkey (or emailed code) where the caller
      // collected one — the approval. Every other seal here is a hand-off or
      // a counter receipt, sealed on the session as before.
      settled,
      silent: !settled,
    });
  } catch (err) {
    logger.error(
      { err, entity_ref: entityRef, doc_type: docType, sign_reason: signReason },
      "cash request step could not be sealed; the decision stands, the evidence does not",
    );
  }
}

/**
 * The justification tick, filled in from the dictionary WHERE NOBODY HAS SAID
 * ANYTHING, and left alone where somebody has (owner, 31/12/2026).
 *
 * `dictionary_item` already declares `receipt_requirement` and
 * `requires_justification` (0630), and `financial_dictionary.rules
 * .proofObligation` is the one place that reads them as an obligation. It was a
 * floor (Q17: the user could only be stricter), so a box a person unticked came
 * back ticked on every save, on a form that showed it as free. Whoever raises
 * the request knows whether this payment will come with a receipt; the
 * dictionary only knows whether it usually does.
 *
 * So a line that says nothing (the import of a budget) takes the dictionary's
 * answer, and one that says yes or no keeps it, all the way to the file's
 * reconciliation.
 *
 * CONDITIONALLY_REQUIRED fills nothing in: "it depends" cannot be decided from
 * the dictionary alone.
 */
async function applyCatalogueObligations(client, lines) {
  const silent = (l) => Boolean(l.dictionary_item_id) && typeof l.justification_required !== "boolean";
  const ids = [...new Set(lines.filter(silent).map((l) => l.dictionary_item_id))];
  if (!ids.length) return lines;
  const { rows } = await client.query(
    "SELECT dictionary_item_id, receipt_requirement, requires_justification "
      + "FROM dictionary_item WHERE dictionary_item_id = ANY($1::uuid[])",
    [ids],
  );
  const obliged = new Set(
    rows.filter((r) => dictionaryRules.proofObligation(r).required).map((r) => r.dictionary_item_id),
  );
  return lines.map((l) => (silent(l) ? { ...l, justification_required: obliged.has(l.dictionary_item_id) } : l));
}

/**
 * The money this request is denominated in, and the rate it converts at (12771).
 *
 * AN OPS REQUEST INHERITS THE COSTING'S CURRENCY AND CANNOT DIFFER FROM IT.
 * Comparing a claim in one currency against a budget in another is not
 * arithmetic, and there is no honest rate to apply — the sheet was approved at
 * its own. To change it, change the costing; that is what "every spend goes
 * through the costing" means for the money unit too.
 *
 * An overhead request has no costing, so it names its own and the rate comes
 * from Currencies & FX (synced daily, manually overridable) rather than from
 * anyone's memory. Falls back to 1 rather than failing: a missing quote must
 * not stop someone raising a request, and the figures stay correct in their own
 * currency. Same rule and the same fallback direction as `costing.resolveRate`.
 */
async function resolveMoney(client, { ledger = null, currency = null, explicitRate = null }) {
  if (ledger) {
    return {
      currency: ledger.currency || "XAF",
      exchange_rate_to_xaf: Number(ledger.exchange_rate_to_xaf) > 0 ? Number(ledger.exchange_rate_to_xaf) : 1,
    };
  }
  const code = String(currency || "XAF").toUpperCase();
  // A fixed parity (EUR → XAF 655.957) is the law, not an input (meeting 6, F1).
  const fixed = currencySvc.parityToXaf(code, explicitRate);
  if (fixed !== null) return { currency: code, exchange_rate_to_xaf: fixed };
  if (explicitRate !== null && explicitRate !== undefined && Number(explicitRate) > 0) {
    return { currency: code, exchange_rate_to_xaf: Number(explicitRate) };
  }
  if (code === "XAF") return { currency: "XAF", exchange_rate_to_xaf: 1 };
  try {
    const hit = await currencySvc.rateFor(client, {
      base: code, quote: "XAF", date: await numbering.companyToday(client),
    });
    const rate = Number(hit && hit.rate);
    if (Number.isFinite(rate) && rate > 0) return { currency: code, exchange_rate_to_xaf: rate };
    throw new Error(`FX lookup for ${code}->XAF returned an unusable rate`);
  } catch (err) {
    // @silent:expected — ONLY "no quote on file for this pair/date" is
    // ordinary (a currency added this morning, a weekend with no sync): the
    // request stays valid in its own currency and the rate can be typed.
    // Anything else (a dropped connection, a bug in the lookup) must not price
    // a USD request at 1 XAF: it propagates, the request is refused with a 500
    // and the fault is recorded (audit 08/12, money).
    if (!err || err.code !== "NO_FX_RATE") throw err;
    logger.info({ err: err.message, currency: code }, "no FX quote for cash request; defaulting rate to 1");
  }
  return { currency: code, exchange_rate_to_xaf: 1 };
}

/**
 * The header money columns for a given line set and rate.
 *
 * The lines are NORMALISED through `lineFields` first, because `computeTotals`
 * reads `budget_amount` and 12771 lets a caller send `qty` × `unit_cost`
 * instead — an un-normalised payload of that shape would total to zero.
 * `lineFields` is idempotent, so a row read back from the database and a raw
 * payload both arrive at the same figure.
 */
async function moneyFields(client, lines, money, decimals) {
  // §3.5 — `amount` is the TOTAL PAYABLE (subtotal + per-line VAT): the cash
  // actually being requested. It was the HT sum, which under-funded every taxed
  // spend.
  const amount = computeTotals(lines.map((l, i) => lineFields(l, i + 1, decimals)), decimals).total_payable;
  return {
    amount,
    currency: money.currency,
    exchange_rate_to_xaf: money.exchange_rate_to_xaf,
    // The only column any cross-request sum may use — costing.total_ttc_xaf's
    // rule, one document down.
    amount_xaf: await inXaf(client, amount, money),
  };
}

/** An amount of a request, in francs. One already in francs is the figure itself. */
async function inXaf(client, amount, { currency, exchange_rate_to_xaf: rate }) {
  return (currency || "XAF") === "XAF" ? amount : round(amount * Number(rate || 1), await decimalsOf(client, "XAF"));
}

/** What the approval limits are compared with: the request in francs. 5,000 euros were weighed as 5,000 francs (E2E-95). */
function approvalAmount(cr) {
  const amount = fx.isBase(cr.currency) ? cr.amount : cr.amount_xaf;
  return amount === null || amount === undefined ? null : Number(amount);
}

/**
 * A draft may wait for its rate; what is sent, approved and paid may not. The
 * rate nobody had when it was drafted, looked up now, or a refusal.
 */
async function rateNow(client, cr) {
  if (!fx.lacksRate(cr.currency, cr.exchange_rate_to_xaf)) return {};
  const rate = await fx.rateToBase(client, cr.currency);
  return { exchange_rate_to_xaf: rate, amount_xaf: await inXaf(client, Number(cr.amount), { currency: cr.currency, exchange_rate_to_xaf: rate }) };
}

/**
 * The receipts these lines still owe, asked for (MOD-05 §Q4).
 *
 * ONLY ONCE MONEY HAS LEFT (owner, 31/12/2026): when it is paid, and when what
 * was spent is recorded. It ran on every save of a draft, and the person was
 * reminded of the receipt of a payment nobody had approved yet.
 *
 * The line's own tick decides, whoever ticked it. A paper already on the file's
 * reconciliation is that line's receipt.
 *
 * ADVISORY, NOT A GATE — see services/compliance/proof-obligation.service: it
 * reminds the requester and never throws, so a payment operations need today is
 * not held up by paperwork that arrives this afternoon.
 */
async function checkProof(client, cr, lines) {
  const onSheet = new Set(await repo.linesWithPaperOnSheet(client, cr.cash_request_id));
  return proofObligations.checkLines(
    client,
    lines.map((l) => ({
      entityRef: "cash_request_line:" + l.cash_request_line_id,
      dictionaryItemId: l.dictionary_item_id,
      label: l.label,
      required: l.justification_required === true && !onSheet.has(l.cash_request_line_id),
      proofVaultId: l.proof_vault_id || null,
      amount: l.budget_amount,
    })),
    { kind: "cash_request_line", requesterUserId: cr.requested_by || null, currency: cr.currency || "XAF" },
  );
}

/**
 * The OPS/OVH context the legacy cash request enforced (analysis doc §6.7):
 * an OPS request must name the dossier the money is spent against; an OVH
 * request must name a cost centre AND justify the overhead. Both come from the
 * legacy screen's validation rules (cash-request.php pr_save).
 */
function assertContext({ category, dossierId, costCenter, overheadJustification }) {
  const cat = (category || "OPS").toUpperCase();
  if (cat === "OPS") {
    if (!dossierId) throw new AppError("OPS_CONTEXT_REQUIRED", "An operations file is required for an OPS payment request", 422);
    return cat;
  }
  if (cat === "OVH") {
    if (!costCenter) throw new AppError("COST_CENTER_REQUIRED", "Cost centre is required for an overhead payment request", 422);
    if (!overheadJustification) throw new AppError("OVERHEAD_JUSTIFICATION_REQUIRED", "Justification is required for an overhead payment request", 422);
    return cat;
  }
  throw new AppError("BAD_CATEGORY", "A payment request is for an operations file or for overhead", 422);
}

async function createDraft(client, { dossierId = null, costingId = null, requestedBy = null, lines = [], beneficiary = null, category = null, costCenter = null, overheadJustification = null, remarks = null, disbursementMethod = null, disbursementDetails = null, currency = null, exchangeRateToXaf = null, isCashAdvance = null, sourceKind = null, sourceId = null, actor = {}, inTransaction = false }) {
  const cat = assertContext({ category, dossierId, costCenter, overheadJustification });
  // TRX-30: what asked. A person typing a request asks as MANUAL_OPS or
  // MANUAL_ADMIN by its category; a source's own kind comes from
  // `requestPayment`, never from a form.
  const kind = sourceKind ? rules.assertSourceKind(sourceKind) : rules.sourceKindForCategory(cat);
  // TRX-31: a manual request is a cash advance unless Finance says otherwise.
  const cashAdvance = typeof isCashAdvance === "boolean" ? isCashAdvance : rules.defaultCashAdvance(kind);
  // §3.5 — the method may be named at draft time (validated per method) or
  // left for later; submission requires it (see transition).
  const method = disbursementMethod ? assertMethod(disbursementMethod, disbursementDetails) : null;
  // 12771 — an OPS request takes the linked costing's money unit; an overhead
  // one names its own. Resolved before BEGIN: both are plain reads.
  const ledger = costingId ? await costingService.budget(client, costingId) : null;
  const money = await resolveMoney(client, { ledger, currency, explicitRate: exchangeRateToXaf });
  const decimals = await lineDecimals(client, kind, money.currency);
  if (!inTransaction) await client.query("BEGIN");
  try {
    const cr = await repo.insertCR(client, {
      source_kind: kind, source_id: sourceId || null, is_cash_advance: cashAdvance,
      dossier_id: cat === "OPS" ? dossierId : null, costing_id: costingId,
      requested_by: requestedBy || actor.user_id || null, status: "DRAFT",
      ...await moneyFields(client, lines, money, decimals),
      beneficiary, category: cat,
      cost_center: cat === "OVH" ? costCenter : null,
      overhead_justification: cat === "OVH" ? overheadJustification : null,
      remarks,
      disbursement_method: method ? method.method : null,
      disbursement_details: JSON.stringify(method ? method.details : {}),
    });
    if (lines.length) {
      await assertLinesOnCosting(client, cr.costing_id, lines);
      await assertNamedAccounts(client, { kind, lines, dossierId: cr.dossier_id });
      await replaceLines(client, cr.cash_request_id, lines, decimals);
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(cr.cash_request_id), after: cr });
    if (inTransaction) return cr;
    await client.query("COMMIT");
    return get(client, cr.cash_request_id);
  } catch (err) { if (!inTransaction) await client.query("ROLLBACK"); throw err; }
}

async function updateDraft(client, { id, lines = null, patch = {}, actor: _actor = {} }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  if (cr.status !== "DRAFT") throw new AppError("LOCKED", "Only a draft payment request can be edited", 422);
  await require("../../vault/document_signature/signed_paper.service").assertEditable(client, "CASH_REQUEST", id);
  await client.query("BEGIN");
  try {
    const fields = {};
    for (const k of ["dossier_id", "costing_id", "beneficiary", "category", "cost_center", "overhead_justification", "remarks"]) {
      if (patch[k] !== undefined) fields[k] = patch[k];
    }
    // §3.5 — changing the method re-validates its conditional fields and
    // stores only that method's own fields.
    if (patch.disbursement_method !== undefined) {
      if (patch.disbursement_method === null) {
        fields.disbursement_method = null;
        fields.disbursement_details = JSON.stringify({});
      } else {
        const m = assertMethod(patch.disbursement_method, patch.disbursement_details ?? cr.disbursement_details);
        fields.disbursement_method = m.method;
        fields.disbursement_details = JSON.stringify(m.details);
      }
    } else if (patch.disbursement_details !== undefined && cr.disbursement_method) {
      const m = assertMethod(cr.disbursement_method, patch.disbursement_details);
      fields.disbursement_details = JSON.stringify(m.details);
    }
    if (fields.category !== undefined || fields.dossier_id !== undefined || fields.cost_center !== undefined || fields.overhead_justification !== undefined) {
      const cat = assertContext({
        category: fields.category !== undefined ? fields.category : cr.category,
        dossierId: fields.dossier_id !== undefined ? fields.dossier_id : cr.dossier_id,
        costCenter: fields.cost_center !== undefined ? fields.cost_center : cr.cost_center,
        overheadJustification: fields.overhead_justification !== undefined ? fields.overhead_justification : cr.overhead_justification,
      });
      fields.category = cat;
      // Context fields are exclusive per category — the legacy cleared the
      // other side's fields when the category flipped (cash-request.php pr_save).
      if (cat === "OPS") { fields.cost_center = null; fields.overhead_justification = null; }
      if (cat === "OVH") { fields.dossier_id = null; }
    }

    /*
     * 12771 — the money, recomputed whenever anything it depends on moves: the
     * lines, the currency, the rate, or the costing the request now draws on.
     *
     * Re-rating on a currency change alone matters as much as on a line change.
     * Leaving `amount_xaf` stale would put a figure in the one column every
     * cross-request sum is required to use that no longer matches the money it
     * describes — and nothing downstream could tell.
     */
    const moneyMoved = Array.isArray(lines)
      || patch.currency !== undefined
      || patch.exchange_rate_to_xaf !== undefined
      || fields.costing_id !== undefined;
    if (moneyMoved) {
      const costingId = fields.costing_id !== undefined ? fields.costing_id : cr.costing_id;
      const ledger = costingId ? await costingService.budget(client, costingId) : null;
      const money = await resolveMoney(client, {
        ledger,
        currency: patch.currency !== undefined ? patch.currency : cr.currency,
        explicitRate: patch.exchange_rate_to_xaf,
      });
      const decimals = await lineDecimals(client, cr.source_kind, money.currency);
      if (Array.isArray(lines)) {
        await assertLinesOnCosting(client, costingId, lines);
        await replaceLines(client, id, lines, decimals);
      } else {
        // The same lines, in what the currency they are now in has.
        await replaceLines(client, id, await repo.listLines(client, id), decimals);
      }
      // From the lines AS WRITTEN — read back rather than trusting the payload,
      // so the stored total and the line set cannot diverge.
      Object.assign(fields, await moneyFields(client, await repo.listLines(client, id), money, decimals));
    }
    // Its lines as they stand now: a request that loses its file can no longer
    // use an account that is followed file by file.
    if (Array.isArray(lines) || fields.dossier_id !== undefined) {
      await assertNamedAccounts(client, {
        kind: cr.source_kind, lines: await repo.listLines(client, id),
        dossierId: fields.dossier_id !== undefined ? fields.dossier_id : cr.dossier_id,
      });
    }
    if (Object.keys(fields).length) await repo.update(client, id, fields);
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * One budget line, turned into the claim a new request should default to (12771).
 *
 * The default is what is LEFT, not what was budgeted. Claim 100 000 of a
 * 150 000 Port Charges line today and the next request opens showing 50 000 —
 * which is the whole point of the ledger and the thing the legacy could not do.
 *
 * FIDELITY WHERE IT IS FREE. When nothing has been claimed yet, the costing's
 * own shape is carried across verbatim — 2 × 99 000 stays two boxes at 99 000,
 * so an approver can see the count change. A partial top-up is not "1.4
 * containers", so it lands as one line at the remaining net.
 *
 * The reconstructed claim is checked against the balance rather than assumed
 * equal to it: the VAT rate is derived by division and rounded, and a rounded
 * rate applied back to a net can land a hair over. Flooring the net in that
 * case means an imported line can never breach the budget it was imported from.
 */
function claimFromBudgetLine(row) {
  const budget = Number(row.budget) || 0;
  const remaining = Number(row.remaining) || 0;
  const qty = Number(row.qty) || 1;
  const base = {
    costing_line_id: row.costing_line_id,
    dictionary_item_id: row.dictionary_item_id || null,
    label: row.label || "Line",
    /*
     * NO VAT RATE ON A CASH REQUEST LINE.
     *
     * It used to reverse-engineer one — `vat / net`, to four places — and then
     * re-apply it to a net to reconstruct the TTC the budget line already knew.
     * A round trip through a derived percentage, and it did three bad things:
     *
     *   · it DRIFTED. `budget` is the costing's own TTC; net × a rounded rate
     *     is not always the same number, and the claim was compared against
     *     `remaining` to the cent.
     *   · it LIED ON SCREEN. The column showed the rate to two places, so a
     *     line carrying 3.30 of VAT on 100,000 displayed "0.00" and then
     *     charged 100,003.30 — the reader could not reconcile what they saw.
     *   · it was EDITABLE. Changing the rate on a cash request changes the tax
     *     on a budget line that was approved with its tax, which is exactly the
     *     drift the ledger exists to prevent.
     *
     * The costing hands over an amount that is already TTC (owner decision Q8),
     * so the claim simply IS that amount. `lineClaim` multiplies by
     * (1 + 0/100) and returns it unchanged; every reader downstream — the
     * ledger's SQL twin, the totals, the voucher — keeps working untouched,
     * because a null rate was always a legal value for them.
     */
    vat_percent: null,
    is_disbursement: row.is_disbursement === true,
  };

  // The whole line is free: keep the costing's own SHAPE, so an approver can
  // still see two containers rather than one lump. The unit is the TTC unit;
  // rounding it to the cent can only ever land at or under `budget`, never over.
  if (remaining >= budget) {
    return { ...base, qty, unit_cost: Math.floor((budget / qty) * 100) / 100 };
  }
  // A partial top-up is not "1.4 containers", so it lands as one line at the
  // balance — which is already TTC and needs no reconstruction.
  return { ...base, qty: 1, unit_cost: remaining > 0 ? remaining : 0 };
}

/**
 * Load this request's lines from the linked APPROVED_LOCKED costing, defaulted
 * to what each budget line has left (12771; legacy `costing_lines_get`).
 *
 * Only an approved costing may feed a cash request — the legacy refused
 * anything else and so do we, with the sheet's reference in the error so the
 * screen can link straight to it.
 *
 * Fully-claimed lines are SKIPPED rather than imported at zero. A line with
 * nothing left is not a claim; importing it would put a row on the sheet whose
 * only possible value is one that breaches.
 *
 * The request stays a DRAFT for the requester to review — untick what this
 * request is not for, edit an amount down — before submitting.
 */
async function importCostingLines(client, { id, actor = {} }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  if (cr.status !== "DRAFT") throw new AppError("LOCKED", "Only a draft payment request can take its lines from the costing", 422);
  await require("../../vault/document_signature/signed_paper.service").assertEditable(client, "CASH_REQUEST", id);
  if (!cr.costing_id) throw new AppError("NO_COSTING", "This payment request has no linked costing", 422);

  const ledger = await costingService.budget(client, cr.costing_id, { excludeCashRequestId: id });
  if (!ledger.can_fund) {
    throw new AppError(
      "COSTING_NOT_APPROVED",
      ledger.doc_number
        ? `Costing ${ledger.doc_number} is not approved. Only an approved costing can fund a payment request. Approve it, or request an unlock to amend it first.`
        : "The costing is not approved. Only an approved costing can fund a payment request.",
      403,
      { costing_id: ledger.costing_id, doc_number: ledger.doc_number, status: ledger.status },
    );
  }

  const claimable = (await lessBilled(client, ledger.lines)).filter((r) => Number(r.remaining) > 0);
  if (!claimable.length) {
    throw new AppError(
      "BUDGET_EXHAUSTED",
      `${ledger.doc_number ? `Every line of costing ${ledger.doc_number}` : "Every line of the costing"} is already asked for, or invoiced in Payables. Request an unlock and amend the budget to raise more cash against this file.`,
      422,
      { costing_id: ledger.costing_id, doc_number: ledger.doc_number, totals: ledger.totals },
    );
  }

  const lines = claimable.map(claimFromBudgetLine);
  const money = await resolveMoney(client, { ledger });
  const decimals = await lineDecimals(client, cr.source_kind, money.currency);
  await client.query("BEGIN");
  try {
    await replaceLines(client, id, lines, decimals);
    await repo.update(client, id, await moneyFields(client, lines, money, decimals));
    await audit(client, { actorUserId: actor.user_id || null, action: "cash_request.lines_imported", moduleKey: events.MODULE, entityRef: ref(id), after: { costing_id: cr.costing_id, line_count: lines.length, skipped_exhausted: ledger.lines.length - claimable.length } });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** The budget lines, each with what its supplier's invoices leave of it. */
async function lessBilled(client, budget) {
  const billed = await repo.billedOn(client, budget.map((l) => l.costing_line_id));
  return budget.map((l) => {
    const b = billed.get(l.costing_line_id);
    return b ? { ...l, remaining: round2(Math.max(0, Number(l.remaining || 0) - b.billed)), bill: b.bill, bill_id: b.bill_id, billed: b.billed } : l;
  });
}

/** Whole sentences, each with its French. */
function billedWords({ label, bill }, left) {
  if (!left) return `"${label}" is already on supplier invoice ${bill} in Payables.`;
  return `"${label}" is already on supplier invoice ${bill} in Payables, and only ${left} of its budget is left to ask for here.`;
}

/**
 * A line its supplier already invoiced is paid from that invoice, never a second
 * time in cash (INV-61). Payables refuses an invoice for a line this screen asks
 * money for (`assertNotCovered`); this is the same rule read from the other side.
 * An invoice still in draft owes nobody anything, and stops nobody.
 */
async function assertNotBilled(client, lines, budget, { currency, decimals }) {
  const billed = (await lessBilled(client, budget)).filter((l) => l.billed > 0);
  if (!billed.length) return;
  const ids = new Set(billed.map((l) => l.costing_line_id));
  const [over] = budgetBreaches(lines.filter((l) => ids.has(l.costing_line_id)), billed, decimals);
  if (!over) return;
  const line = billed.find((l) => l.costing_line_id === over.costing_line_id);
  throw new AppError(
    "LINE_ALREADY_BILLED",
    `${billedWords(line, over.remaining > 0 ? moneyText(over.remaining, currency) : null)} Ask for its payment from the invoice instead, or take the line off this request.`,
    409,
    { costing_line_id: line.costing_line_id, label: line.label, bill: line.bill, supplier_invoice_id: line.bill_id, left: over.remaining },
  );
}

/**
 * THE BUDGET GATES (owner decisions Q3, Q4, Q5) — everything that stands
 * between a request and the money, checked in one place so a route, the AI and
 * an import all hit the same wall.
 *
 *   Q5  An OPS request needs an APPROVED_LOCKED costing to be submitted at all.
 *       Refused at SUBMIT rather than later: the lines COME from the costing,
 *       so a request without one is not a request needing a stricter approver,
 *       it is an empty form — and the requester is the person who can fix it.
 *   Q4  Every OPS line must name a budget line. No money leaves without a
 *       costing; unbudgeted spend means amend the costing, not annotate the
 *       request.
 *   Q3  A line claiming more than its budget has left may be SUBMITTED with a
 *       written reason — the reason tells the approver to go and amend the
 *       sheet — and may not be APPROVED. The refusal carries the costing's id
 *       and reference so the screen can offer the unlock in one click.
 *
 *   INV-61  A line its supplier already invoiced is paid from that invoice:
 *       refused at SUBMIT, whatever reason is given.
 *
 * An overhead request has no costing and none of this applies to it; it is
 * governed by its cost centre and its written justification instead.
 */
async function assertFundable(client, cr, { stage, overBudgetReason = null } = {}) {
  if (String(cr.category || "OPS").toUpperCase() !== "OPS") return null;

  if (!cr.costing_id) {
    throw new AppError(
      "NO_COSTING",
      "This request is against an operations file, so it must draw on that file's approved costing. Link the costing before submitting.",
      422,
      { dossier_id: cr.dossier_id },
    );
  }

  // Excluding THIS request: at APPROVE the request is still VALIDATED and so
  // commits nothing, but a re-check on an already-committing request would
  // otherwise measure its claim against a balance it is itself inside.
  const ledger = await costingService.budget(client, cr.costing_id, { excludeCashRequestId: cr.cash_request_id });
  const where = { costing_id: ledger.costing_id, doc_number: ledger.doc_number, costing_status: ledger.status };
  if (!ledger.can_fund) {
    throw new AppError(
      "COSTING_NOT_APPROVED",
      ledger.doc_number
        ? `Costing ${ledger.doc_number} is not approved. No cash can be raised against this file until its budget is approved.`
        : "The costing is not approved. No cash can be raised against this file until its budget is approved.",
      403, where,
    );
  }

  const lines = await repo.listLines(client, cr.cash_request_id);
  if (!lines.length) {
    throw new AppError("NO_LINES", "A payment request needs at least one line", 422, where);
  }

  const unbudgeted = lines.filter((l) => !l.costing_line_id);
  if (unbudgeted.length) {
    throw new AppError(
      "EVERY_LINE_NEEDS_BUDGET",
      `${unbudgeted.length} line(s) are not drawn from the costing. Every spend on an operations file goes through its budget. Import the line from costing ${ledger.doc_number || ""}, or request an unlock and add it to the sheet first.`.trim(),
      422,
      { ...where, lines: unbudgeted.map((l) => ({ cash_request_line_id: l.cash_request_line_id, label: l.label })) },
    );
  }

  const decimals = await decimalsSettling(client, cr.currency, cr.amount);
  if (stage === "SUBMIT") await assertNotBilled(client, lines, ledger.lines, { currency: cr.currency, decimals });
  const breaches = budgetBreaches(lines, ledger.lines, decimals);
  if (breaches.length) {
    // At approval this is a refusal; at submission a written reason is enough,
    // because the reason is what tells the approver the sheet needs amending.
    if (stage === "APPROVE") {
      throw new AppError(
        "OVER_BUDGET",
        `This request claims more than costing ${ledger.doc_number || ""} has left on ${breaches.length} line(s). Request an unlock, amend the budget, and approve it. Then this can be approved.`.trim(),
        422, { ...where, breaches },
      );
    }
    if (!String(overBudgetReason || "").trim()) {
      throw new AppError(
        "OVER_BUDGET_REASON_REQUIRED",
        `This request claims more than costing ${ledger.doc_number || ""} has left on ${breaches.length} line(s). Say why, and ask for the costing to be unlocked and amended. It cannot be approved until it is.`.trim(),
        422, { ...where, breaches },
      );
    }
  }
  return { ledger, breaches };
}

/** Nobody else asks for this money until the transaction ends (INV-59). A bill and its order are held as one, and so are the returns of one tax and period. */
const holdMoneyOf = async (client, { kind, src, sourceId }) =>
  repo.holdSource(client, (src.sharedWith && (await src.sharedWith(client, sourceId))) || { kind, id: sourceId });

/** The sources a request is raised for as a whole: a bill, a payroll, an order, a tax return. */
const ASKED_AS_A_WHOLE = ["SUPPLIER_INVOICE", "PAYROLL", "PURCHASE_ORDER", "TAX"];

/**
 * A refused request opens again only while its source still owes that money and
 * nobody else asks for it (BIL-09): Request Payment may have raised another one
 * since, or the bill been reversed. Read once nobody else is asking.
 */
async function assertStillOwed(client, cr) {
  if (!cr.source_id || !ASKED_AS_A_WHOLE.includes(cr.source_kind)) return;
  const src = sources.SOURCES[cr.source_kind];
  await holdMoneyOf(client, { kind: cr.source_kind, src, sourceId: cr.source_id });
  if (src.assertPaidOnce) await src.assertPaidOnce(client, cr.source_id);
  const asked = await repo.askedForSource(client, cr.source_kind, cr.source_id);
  let owed = 0;
  let others = asked.asked;
  try {
    // `amount`: a tax with no amount of its own (a patente) owes what was typed.
    const d = await src.describe(client, cr.source_id, { asked, amount: cr.amount });
    owed = round2(Number(d.total) - Number(d.paid_outside || 0));
    others = round2(others + Number(d.asked_elsewhere || 0));
  } catch (err) {
    // Reversed, cancelled: the source itself says it owes nothing.
    if (!(err instanceof AppError) || err.status >= 500) throw err;
  }
  if (Number(cr.amount) <= round2(owed - others) + 0.005) return;
  throw new AppError("NOTHING_LEFT_TO_REQUEST", owed > 0 && others > 0
    ? "Another payment request already asks for this, so this one cannot be opened again"
    : "What this request pays for is no longer owed, so it cannot be opened again", 409);
}

/**
 * The company a request is numbered in. No screen asks for it, and a request
 * used to be approved with no number because of that: the file's, that of what
 * asked for the money, that of the account it left, the one the caller named,
 * the requester's own, then the main one. The requester's comes first of the
 * two: companies may be kept apart, and an office request made in one must not
 * take a number of another.
 */
async function companyOf(client, cr, named = null) {
  const own = await repo.companiesOf(client, cr);
  return own.file || own.source || own.account || named || own.requester || (await mainEntityId(client));
}

/**
 * The request's number, given at its final approval and kept for life (owner,
 * 31/12/2026). One approved before that, without a number, gets it at its next
 * move. The row is held while it is given, so two people cannot give it two.
 */
async function ensureNumber(client, cr, { entityId = null, date = null } = {}) {
  const held = await repo.getCRForUpdate(client, cr.cash_request_id);
  if (held.doc_number) return held.doc_number;
  const company = await companyOf(client, held, entityId);
  if (!company) {
    throw new AppError("COMPANY_REQUIRED", "This request cannot be given its number: nothing says which company it is for. Set the company of the person who asked, on their employee record, then approve it again.", 422);
  }
  return (await numbering.allocate(client, { moduleKey: events.MODULE, entityId: company, date })).number;
}

/** The same for a request whose status another module moves: the settlement of its file. */
async function numberIfMissing(client, id) {
  const cr = await repo.getCR(client, id);
  if (cr && !cr.doc_number) await repo.update(client, id, { doc_number: await ensureNumber(client, cr) });
}

async function transition(client, { id, to, entityId = null, date = null, reason = null, overBudgetReason = null, actor = {}, viaChain = false, proof = null, inTransaction = false }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  assertTransition(cr.status, to);
  // §3.5 — a request Finance cannot pay out is not ready for Finance: the
  // disbursement method (and its conditional fields, validated when set) must
  // be named before submission, exactly as the legacy screen required at save.
  // A request a source raised names its payee and its account itself; how the
  // money is paid is chosen at disbursement, with the paying account (TRX-32).
  if (to === "SUBMITTED" && !cr.disbursement_method && rules.MANUAL_KINDS.includes(cr.source_kind || "MANUAL_OPS")) {
    throw new AppError("METHOD_REQUIRED", "Pick how the money is to be disbursed (cash, bank, cheque or MoMo) before submitting", 422);
  }
  // A draft from before its accounts were checked, or an account closed since.
  if (to === "SUBMITTED") {
    await assertNamedAccounts(client, { kind: cr.source_kind, lines: await repo.listLines(client, id), dossierId: cr.dossier_id });
  }
  // 12771 — a rejection with no reason is a status with no explanation, which
  // is the one thing the requester actually needs. The legacy recorded who and
  // when; recording WHY is what makes the reopen below worth having.
  if (to === "REJECTED" && !String(reason || "").trim()) {
    throw new AppError("REJECTION_REASON_REQUIRED", "Say why this request is being rejected: the requester needs to know what to fix", 422);
  }
  // 12771 — the budget gates. Before BEGIN, so a refusal never opens and rolls
  // back a transaction, and re-checked at APPROVE against the ledger as it
  // stands THEN: the sheet may have been amended, or another request approved,
  // in the hours between submission and the decision.
  const budget = to === "SUBMITTED" || to === "APPROVED"
    ? await assertFundable(client, cr, { stage: to === "APPROVED" ? "APPROVE" : "SUBMIT", overBudgetReason })
    : null;
  // Approving/rejecting directly while a chain is live would skip it (W4).
  // Before BEGIN so the refusal doesn't open and roll back a transaction.
  if (to === "VALIDATED" || to === "APPROVED" || to === "REJECTED") {
    await assertNoPendingChain(client, ref(id), { viaChain, what: "payment request" });
  }
  // Whoever asked for the money is not its last approver (D4); a chain checks
  // that itself. Refused before anything is signed. The CEO may, and that is
  // written down with the approval, below.
  const own = to === "APPROVED" && !viaChain
    ? { actor, makerId: cr.requested_by, entityRef: ref(id), moduleKey: events.MODULE, message: "You asked for this money, so someone else must approve it.", what: "payment request" }
    : null;
  if (own && actor.is_ceo !== true) await makerCheck(client, own);
  // Approving is signing (owner decision, 28 Sep 2026): the approver confirms
  // with a fingerprint or face, checked against the voucher as they saw it.
  let settled = null;
  if (to === "APPROVED" && !viaChain) {
    const signingProof = require("../../vault/document_signature/signing-proof.service");
    settled = await signingProof.settle(client, { actor, docType: "CASH_REQUEST", entityRef: ref(id), proof });
  }
  if (!inTransaction) await client.query("BEGIN");
  try {
    if (own) await makerCheck(client, own);
    const fields = { status: to, ...(["SUBMITTED", "VALIDATED", "APPROVED"].includes(to) ? await rateNow(client, cr) : {}) };
    if (to === "VALIDATED") {
      // DATA 2.4 — FK to app_user lives in LIVE while this row may land in
      // SANDBOX; resolveActorId returns null instead of raising 23503.
      fields.validated_by = await resolveActorId(client, actor.user_id);
      fields.validated_at = new Date().toISOString();
    }
    if (to === "SUBMITTED") {
      // Kept whether or not the request breaches: it is the requester's account
      // of the claim, and on a request that is inside its budget it is simply
      // null. Cleared on a reopen (below), because the next attempt is a new one.
      fields.over_budget_reason = String(overBudgetReason || "").trim() || null;
    }
    if (to === "APPROVED") {
      fields.doc_number = await ensureNumber(client, cr, { entityId, date });
      fields.approver_id = actor.user_id || null;
      // The costing had approved_at since 12766 and this did not, so "when was
      // this approved" was answerable only from the audit ledger.
      fields.approved_at = new Date().toISOString();
      // AUDIT ONLY — which revision of the budget this was approved against.
      // The ledger always reads the CURRENT costing line, because amending the
      // budget is exactly how the remaining balance is meant to move.
      if (budget && budget.ledger) fields.costing_revision = budget.ledger.revision;
    }
    if (to === "REJECTED") {
      // DATA 2.4 — FK to app_user, resolved against the schema being written to.
      fields.rejected_by = await resolveActorId(client, actor.user_id);
      fields.rejected_at = new Date().toISOString();
      fields.rejection_reason = String(reason).trim();
      // The legacy cleared the approval stamp on rejection and it was right to:
      // a rejected request that still names an approver reads as both.
      fields.approver_id = null;
      fields.approved_at = null;
    }
    if (to === "DRAFT") {
      await assertStillOwed(client, cr);
      // Reopening a rejected request (12771). The rejection stamp STAYS — it is
      // why the request is back on the requester's desk — but the over-budget
      // account does not, because the next submission makes its own case.
      fields.over_budget_reason = null;
    }
    const updated = await repo.update(client, id, fields);
    // Open again to be corrected: the signatures it had are the version before's (SIG-01).
    if (to === "REJECTED") await sourceReleased(client, updated, actor);
    if (to === "DRAFT") {
      await require("../../vault/document_signature/signed_paper.service").end(client, {
        entityRef: ref(id), reason: cr.rejection_reason || "Opened again to be corrected.", actor,
      });
    }
    // A leg decided here closes its place on the Approvals list. Validating is
    // a step (the requester hears the outcome); approving or rejecting is the
    // decision, and a chain that decided it has told them already.
    if (to === "VALIDATED" || to === "APPROVED" || to === "REJECTED") {
      await decisions.settle(client, ref(id), {
        approved: to !== "REJECTED", actor, note: to === "REJECTED" ? reason : null,
        notifyRequester: to !== "VALIDATED" && !viaChain,
      });
    }
    if (to === "SUBMITTED") {
      await documents.capture(client, { entityRef: ref(id), docType: "CASH_REQUEST", status: "PENDING" });
      // First approval leg: finance validates. No workflow bound → autoApproved
      // and the manual VALIDATED path stays available (W8 pattern).
      await executor.start(client, {
        eventTypeKey: await chainEvent(client, "disbursal.requested", updated.source_kind), entityRef: ref(id), amountXaf: approvalAmount(updated), actorUserId: actor.user_id || null,
        // No chain: Validate on the request decides it, on the list meanwhile.
        fallback: { moduleKey: events.MODULE, action: "validate", label: "Payment request, step 1: check" },
      });
    }
    if (to === "VALIDATED") {
      // Second approval leg: management approves (10721, seeded default
      // workflow on disbursal.validated). Completion → APPROVED via the
      // onApproved handler below.
      await executor.start(client, {
        nextLeg: true,
        eventTypeKey: await chainEvent(client, "disbursal.validated", updated.source_kind), entityRef: ref(id), amountXaf: approvalAmount(updated), actorUserId: actor.user_id || null,
        fallback: { moduleKey: events.MODULE, label: "Payment request, step 2: approval" },
      });
    }
    if (to === "APPROVED") {
      /*
       * The THIRD leg, and the only optional one (owner Q14). Handing the cash
       * over had no bindable chain — it was a permission and a capability and
       * nothing else — so "over 5 000 000 needs the finance director" could not
       * be expressed as configuration.
       *
       * NOTHING IS BOUND BY DEFAULT (9101 seeds the event, not a workflow), so
       * `start` reports autoApproved and the manual disburse path is unchanged.
       * `onApproved` deliberately does NOT advance on completion: this chain
       * authorises the treasury to act, and the act itself is `disburse`, which
       * moves real money and must stay a deliberate human step.
       */
      await executor.start(client, { nextLeg: true, eventTypeKey: "disbursal.approved", entityRef: ref(id), amountXaf: approvalAmount(updated), actorUserId: actor.user_id || null });
    }
    /*
     * The seal, LAST — after the row is updated and after the chain is opened,
     * so the payload it hashes is the voucher as the decision left it. Sealing
     * before the update would attest to the status the request was moving OUT
     * of, and the verification portal would show a document whose own seal
     * disagrees with it.
     */
    await seal(client, {
      entityRef: ref(id), docType: "CASH_REQUEST", recordId: id,
      signReason: TRANSITION_SEAL[to], actor, settled,
    });
    await emitEvent(client, { eventTypeKey: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), after: updated });
    // TRX-35: a payment recorded after the fact is paid the moment it is
    // approved, on the day the statement says it left, from the account the
    // statement belongs to. Inside this transaction, so an approval that
    // cannot post is no approval.
    if (to === "APPROVED" && updated.paid_after_the_fact && updated.treasury_account_id) {
      await disburseWithin(client, {
        id, entryDate: updated.paid_on ? String(updated.paid_on).slice(0, 10) : null,
        treasuryAccountId: updated.treasury_account_id, actor, afterTheFact: true,
      });
    }
    if (inTransaction) return updated;
    await client.query("COMMIT");
    return updated;
  } catch (err) { if (!inTransaction) await client.query("ROLLBACK"); throw err; }
}

/** What the request held for its source is free again: a deposit it was giving back goes to the file's invoices (INV-29). */
async function sourceReleased(client, cr, actor) {
  const src = cr.source_id ? sources.SOURCES[cr.source_kind] : null;
  if (src && src.onReleased) await src.onReleased(client, { sourceId: cr.source_id, cr, actor });
}

/**
 * An entry was reversed, whichever screen did it: when it paid a request whose
 * source follows it, the money came back. Called by the journal itself, in the
 * same transaction and once the reversal is written (INV-55).
 */
async function entryReversed(client, { entryId, onDate, actor = {}, ip = null }) {
  const payment = await repo.paymentOfEntry(client, entryId);
  const src = payment && payment.source_id ? sources.SOURCES[payment.source_kind] : null;
  if (!src || !src.onReversed) return;
  if (payment.corrects) {
    throw new AppError("PAYMENT_REVERSED", "This reversal took back a payment to a client. When the money does leave, ask for the refund again.", 409);
  }
  await src.onReversed(client, { sourceId: payment.source_id, onDate, actor, ip });
}

/**
 * TRX-36: a tenant may give each kind of request its own approval chain
 * (bind a workflow to `disbursal.requested.supplier_invoice`, say). Where one
 * is bound it applies; otherwise the generic chain, as before. A kind may
 * answer to another's chain (`chainOf`): a deposit given back is a client refund.
 */
async function chainEvent(client, base, sourceKind) {
  if (!sourceKind) return base;
  const specific = base + "." + String(sources.SOURCES[sourceKind]?.chainOf || sourceKind).toLowerCase();
  return (await executor.workflowFor(client, specific)) ? specific : base;
}

/**
 * Disburse an APPROVED request, in full or in instalments (10719).
 *
 * WHAT THIS USED TO DO, AND WHY IT WAS WRONG. It took no amount, issued ONE
 * advance for the whole of `cr.amount`, and set the status straight to
 * DISBURSED. `cash_request_payment` — one-to-many, with a treasury account, a
 * date and an entry_id, hardened by 0498 and CHECKed by 0497 — was never
 * written to by anything. So a request the treasury could only fund in two
 * tranches read as fully disbursed the moment the first franc moved, and the
 * second tranche had nowhere to go.
 *
 * EACH INSTALMENT ISSUES ITS OWN RÉGIE ADVANCE. A régie advance is a quantity
 * of cash in a holder's hands from a date: two payments a fortnight apart are
 * two advances, each with its own issue posting, its own policy window and its
 * own aging clock. Topping up the first would restate an amount its own ledger
 * entry contradicts. The advance is linked from the PAYMENT row
 * (`cash_request_payment.regie_advance_id`, UNIQUE); `cash_request.regie_advance_id`
 * keeps pointing at the first so every pre-10719 reader stays correct.
 *
 * `amount` is optional and defaults to the whole outstanding balance, so the
 * common case — one payment for the full request — is unchanged for callers,
 * and the client need not send an amount it does not have a reason to vary.
 */
async function disburse(client, opts) {
  const peek = await repo.getCR(client, opts.id);
  if (!peek) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  await client.query("BEGIN");
  let result;
  try {
    result = await disburseWithin(client, opts);
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  // Budget Reconciliation (MOD-76, owner decision Q6, guide §4.7). If the
  // dossier's reconciliation was already settled, a new disbursement re-opens
  // it: more cash went out, so the cash-to-account math moved. Best-effort
  // AFTER commit so the disbursement is durable even if the reopen fails;
  // reopen is idempotent, so the next disbursement (or a manual reopen)
  // recovers it. A failure is logged for engineering, not swallowed
  // (doc/ERROR_HANDLING.md class D).
  const cr = result.cash_request;
  if (cr && cr.dossier_id) {
    try {
      const recon = require("../dossier_reconciliation/dossier_reconciliation.service");
      await recon.reopen(client, { dossierId: cr.dossier_id, reason: "More cash was paid out on this file.", actor: opts.actor || {} });
    } catch (err) {
      logger.warn(
        { err: err && err.message, dossier_id: cr.dossier_id, cash_request_id: cr.cash_request_id },
        "[cash_request] reconciliation reopen after disbursement failed (best-effort); the settled sheet may not have re-opened",
      );
    }
  }
  return result;
}

/**
 * The paying account (TRX-32): an active treasury account with a ledger
 * account of its own, and its balance as the ledger has it.
 */
async function payingAccount(client, treasuryAccountId) {
  if (!treasuryAccountId) {
    throw new AppError("PAYING_ACCOUNT_REQUIRED", "Pick the account the money leaves from", 422);
  }
  const { rows: [acct] } = await client.query(
    "SELECT treasury_account_id, label, kind, coa_code, currency, is_active, opening_balance, float_limit, entity_id "
      + "FROM treasury_account WHERE treasury_account_id = $1",
    [treasuryAccountId],
  );
  if (!acct) throw new AppError("NOT_FOUND", "Paying account not found", 404);
  if (acct.is_active === false) throw new AppError("ACCOUNT_INACTIVE", `${acct.label} is closed`, 422);
  if (!acct.coa_code) {
    throw new AppError("NO_LEDGER_ACCOUNT", `${acct.label} has no ledger account. Set one on the account before paying from it.`, 422);
  }
  const { rows: [b] } = await client.query(
    "SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS posted FROM journal_line jl "
      + "JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE jl.account_code = $1 AND je.status = 'validated'",
    [acct.coa_code],
  );
  return { ...acct, balance: round2(Number(acct.opening_balance || 0) + Number((b && b.posted) || 0)) };
}

/**
 * The account a direct payment debits for each line (§2.2): what the source
 * named, else 4731 for a débours, else the item's purchase rule.
 */
async function settleAccounts(client, lines, cr = null) {
  const disb = await accountFor(client, "disbursement");
  // A supplier's bill or a client's refund settles that party's own account,
  // whatever the request was raised with (cash_request.sources `settles`).
  const src = cr && cr.source_id ? sources.SOURCES[cr.source_kind] : null;
  const party = src && src.settles ? await src.settles(client, cr.source_id) : null;
  const out = [];
  for (const l of lines) {
    let acct = party || l.settle_account || null;
    if (!acct && l.is_disbursement) acct = disb;
    if (!acct && l.dictionary_item_id) acct = await costRepo.purchaseRuleAccount(client, l.dictionary_item_id);
    out.push(acct);
  }
  return { accounts: out, disbursementAccount: disb };
}

/**
 * The day the books start, when this payment is dated before it and its source
 * may be recorded without an entry; else null. Posting it in the first open
 * month instead would settle a debt that month never held.
 */
async function beforeBooks(client, { cr, entityId, date }) {
  const src = cr.source_kind && sources.SOURCES[cr.source_kind];
  if (!src || !src.beforeBooks || cr.is_cash_advance || !entityId) return null;
  const start = await journalEntry.booksStart(client, entityId);
  const day = date || (await numbering.companyToday(client, entityId));
  return start && day < start ? { books_start: start } : null;
}

/**
 * Disburse an APPROVED request, in full or in instalments (10719), from the
 * account Finance picks (TRX-01, TRX-32), inside the caller's transaction.
 *
 * WHAT CHANGED (15530).
 *   · The credit is the PAYING ACCOUNT's own ledger account. It used to be
 *     the tenant's default treasury account whatever was picked, so a payment
 *     out of the petty-cash box left the bank in the books (TRX-01).
 *   · The paying account is required, and a payment above its balance is
 *     refused (a recorded-after-the-fact payment excepted: the statement says
 *     the money already left).
 *   · A cash advance (is_cash_advance) still issues a régie advance,
 *     Dr 5811 / Cr the paying account, in THIS transaction: it used to open
 *     its own and commit the request half way through.
 *   · Anything else posts straight to what is being settled (§2.2): Dr each
 *     line's account / Cr the paying account, and tells the source it was
 *     paid. No 581 in between: a supplier paid by transfer was never in
 *     anybody's pocket.
 *
 * Each instalment of a cash advance is its own régie advance, with its own
 * window (10719's rule, unchanged).
 *
 * `amount` is in the request's currency. Paid from an account held in another,
 * what leaves it is worked out at the day's rate, or is `accountAmount` when
 * the bank applied its own (E2E-95).
 */
async function disburseWithin(client, { id, amount = null, accountAmount = null, entityId = null, entryDate = null, treasuryAccountId = null, holderUserId = null, memo = null, actor = {}, ip = null, afterTheFact = false }) {
  // FOR UPDATE: two concurrent instalments would otherwise both read the same
  // total, both derive PARTIALLY_DISBURSED, and leave the cache understating
  // the cash actually issued.
  let cr = await repo.getCRForUpdate(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  const requested = Number(cr.amount || 0);
  if (!(requested > 0)) throw new AppError("BAD_AMOUNT", "A payment request needs an amount before it can be paid", 422);

  const alreadyPaid = await repo.paymentsTotal(client, id);
  const outstanding = round2(requested - alreadyPaid);
  if (!(outstanding > 0)) {
    throw new AppError("FULLY_DISBURSED", "This request has already been disbursed in full", 422);
  }
  const decimals = await decimalsSettling(client, cr.currency, requested);
  const pay = amount === null || amount === undefined ? outstanding : round(amount, decimals);
  if (!(pay > 0)) throw new AppError("BAD_AMOUNT", "disbursement amount must be > 0", 422);

  // Derive the resulting status BEFORE any posting, so an over-payment is
  // refused without having posted anything the caller then has to unwind.
  const nextStatus = disbursementState(requested, alreadyPaid + pay);
  assertTransition(cr.status, nextStatus);

  // Nobody pays what they were the last to approve (D4), the CEO excepted and
  // written down. What the bank already took, nobody here paid.
  if (!afterTheFact) {
    await makerCheck(client, {
      actor, makerId: cr.approver_id, entityRef: ref(id), moduleKey: events.MODULE, code: "SELF_PAYMENT",
      message: "You approved this payment request, so someone else must pay it.", what: "payment of a request",
    });
  }

  const acct = await payingAccount(client, treasuryAccountId || cr.treasury_account_id);
  const date = entryDate || (await numbering.companyToday(client, cr.entity_id || acct.entity_id));
  const money = await fx.exchange(client, { amount: pay, currency: cr.currency, accountCurrency: acct.currency, accountAmount, date });
  // A payroll or an advance paid before the company's books start has no month
  // to be posted in: it is recorded without an entry, like the payroll itself
  // (PAY-08). The account's balance starts with the books, so it is not
  // weighed either.
  const unposted = await beforeBooks(client, { cr, entityId: entityId || acct.entity_id, date: entryDate });
  // An overdraft the bank agreed counts as money it can pay with (BIL-11).
  const enough = (limit) => money.account_amount <= acct.balance + limit + 0.005;
  if (!afterTheFact && !unposted && !enough(0) && !enough(await overdraftLimit(client, acct.treasury_account_id, date))) {
    throw new AppError(
      "INSUFFICIENT_FUNDS",
      `${acct.label} holds ${moneyText(acct.balance, acct.currency)}. It cannot pay ${moneyText(money.account_amount, acct.currency)}. Pick another account, or move money into this one first.`,
      422,
      { treasury_account_id: acct.treasury_account_id, balance: acct.balance, amount: money.account_amount },
    );
  }
  const postingEntity = entityId || acct.entity_id;
  if (!postingEntity) throw new AppError("ENTITY_REQUIRED", "entity_id is required to disburse (journal posting)", 422);
  // Before the entry and the receipt are written: both carry it.
  if (!cr.doc_number) cr = await repo.update(client, id, { doc_number: await ensureNumber(client, cr, { entityId: postingEntity }) });

  let entry = null;
  let regieAdvanceId = null;
  let shares = [];
  let prepared = null;
  const lines = await repo.listLines(client, id);

  if (cr.is_cash_advance) {
    const advance = await regie.issueWithin(client, {
      holderUserId: holderUserId || cr.requested_by, money, entityId: postingEntity, entryDate: date,
      sourceDocRef: ref(id), treasuryCoa: acct.coa_code,
      actor, ip,
    });
    entry = advance.entry;
    regieAdvanceId = advance.advance.regie_advance_id;
  } else {
    if (!lines.length) throw new AppError("NO_LINES", "A payment request needs at least one line", 422);
    const { accounts, disbursementAccount } = await settleAccounts(client, lines, cr);
    const vatAccounts = await inputVatAccounts(client, lines, { onDate: date });
    const src = cr.source_id ? sources.SOURCES[cr.source_kind] : null;
    const { shares: shareOf } = rules.paymentShares(lines, { before: alreadyPaid, pay, decimals });
    shares = lines.map((line, i) => ({ line, amount: round2(shareOf[i] || 0) }));
    // What the source must write first (a loan's interest up to that day).
    if (src && src.beforePaid) prepared = await src.beforePaid(client, { sourceId: cr.source_id, shares, paidOn: date, cr, actor });
    const legs = rules.directPaymentLines({
      lines, accounts, before: alreadyPaid, pay, creditAccount: acct.coa_code, dossierId: cr.dossier_id || null,
      vatAccounts, disbursementAccount, decimals, money,
      booked: !fx.isBase(cr.currency) && src && src.booked ? await src.booked(client, cr.source_id) : null,
      fxAccounts: await financeAccounts(client),
    });
    if (!unposted) ({ entry } = await journalEntry.buildAndInsert(client, {
      // The treasury journal, as the régie issue uses (finance.regie.journals).
      journalCode: (await regie.policy(client)).journals.issue, entityId: postingEntity, entryDate: date,
      description: (cr.beneficiary ? "Paid to " + cr.beneficiary : "Payment") + " (" + (cr.doc_number || "payment request") + ")",
      sourceDocRef: ref(id), source: "SYSTEM_RULE",
      lines: legs, validate: true, actor, ip,
    }));
  }

  // The payment row is the record of THIS movement of money.
  const payment = await repo.insertPayment(client, {
    cash_request_id: id,
    treasury_account_id: acct.treasury_account_id,
    amount: pay,
    // On the account, in its own currency, and what that was worth in francs.
    account_amount: money.account_amount,
    amount_xaf: money.worth,
    paid_on: date,
    entry_id: entry ? entry.entry_id : null,
    regie_advance_id: regieAdvanceId,
    memo,
    // DATA 2.4: identity lives in LIVE while this row may land in SANDBOX;
    // resolveActorId returns null instead of raising 23503.
    created_by: await resolveActorId(client, actor.user_id),
  });

  // Recompute from the children rather than incrementing (10717's rule).
  const paidNow = await repo.paymentsTotal(client, id);
  const fields = { status: nextStatus, disbursed_amount: paidNow, treasury_account_id: acct.treasury_account_id };
  // Keep the legacy single link pointing at the FIRST advance.
  if (regieAdvanceId && !cr.regie_advance_id) fields.regie_advance_id = regieAdvanceId;
  const updated = await repo.update(client, id, fields);
  // The money has left: from here a ticked line owes its receipt.
  await checkProof(client, cr, lines);

  // The source learns it was paid (TRX-33). Never a posting: the entry above
  // is the posting, and the source records the fact.
  if (cr.source_id && sources.SOURCES[cr.source_kind] && sources.SOURCES[cr.source_kind].onPaid) {
    const src = sources.SOURCES[cr.source_kind];
    const paidForSource = await repo.paidForSource(client, cr.source_kind, cr.source_id);
    const { total } = await sourceTotal(client, cr);
    await src.onPaid(client, {
      sourceId: cr.source_id, amount: pay, paidOn: date, entry, treasuryAccountId: acct.treasury_account_id,
      cr: updated, shares, prepared, actor,
      fullyPaid: total === null ? nextStatus === "DISBURSED" : paidForSource + 0.005 >= total,
    });
    await sources.noteOnSource(client, { kind: cr.source_kind, sourceId: cr.source_id, cr: updated, amount: pay, actor });
  }

  /*
   * THE RECEIPT FOR THIS INSTALMENT (12773, owner Q16 C). AFTER the status
   * update: `status` is part of the voucher's canonical payload, so a seal
   * applied while the request still read APPROVED would attest to the state it
   * was moving OUT of.
   */
  await documents.capture(client, {
    entityRef: receiptRef(payment.cash_request_payment_id),
    docType: "CASH_PAYMENT_RECEIPT",
    dossierId: cr.dossier_id || null,
    status: "PENDING",
    actor,
  });
  /*
   * TWO SEALS, IN TWO PLACES: the receipt per instalment, the voucher on the
   * first one only (`alreadyPaid` is the total BEFORE this payment, read under
   * the lock), so a request paid in three does not carry three seals.
   */
  await seal(client, {
    entityRef: receiptRef(payment.cash_request_payment_id),
    docType: "CASH_PAYMENT_RECEIPT",
    recordId: payment.cash_request_payment_id,
    signReason: DISBURSE_SEAL,
    actor,
  });
  if (alreadyPaid <= 0) {
    await seal(client, { entityRef: ref(id), docType: "CASH_REQUEST", recordId: id, signReason: DISBURSE_SEAL, actor });
  }

  const eventKey = nextStatus === "DISBURSED" ? events.DISBURSED : events.PARTIALLY_DISBURSED;
  await emitEvent(client, { eventTypeKey: eventKey, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: eventKey, moduleKey: events.MODULE, entityRef: ref(id),
    after: { amount: pay, disbursed_amount: paidNow, regie_advance_id: regieAdvanceId, treasury_account_id: acct.treasury_account_id, entry_id: entry ? entry.entry_id : null },
  });

  // The float warning (TRX-32): a cash box left above the cash it should
  // hold. Advisory: returned to the screen, never a refusal.
  const after = round2(acct.balance - money.account_amount);
  const warning = acct.float_limit !== null && acct.float_limit !== undefined && after > Number(acct.float_limit)
    ? { code: "ABOVE_FLOAT", balance: after, float_limit: Number(acct.float_limit) }
    : null;
  return {
    cash_request: updated, regie_advance_id: regieAdvanceId, payment, entry_id: entry ? entry.entry_id : null,
    outstanding: round2(requested - paidNow), not_posted: unposted, warning,
    paying_account: { treasury_account_id: acct.treasury_account_id, label: acct.label, currency: money.account_currency, amount: money.account_amount, balance_after: after },
  };
}

/** What a request's source owes in total, for "fully paid" (TRX-33). */
async function sourceTotal(client, cr) {
  const src = sources.SOURCES[cr.source_kind];
  // A loan instalment is its own request, not a share of one debt.
  if (!src || !src.describe || src.perRequest) return { total: null };
  try {
    const d = await src.describe(client, cr.source_id, { amount: cr.amount });
    return { total: round2(Number(d.total) - Number(d.paid_outside || 0)) };
  } catch (err) {
    // @silent:expected — a source that cannot describe itself any more (a loan
    // already closed by this very payment) is judged by this request alone.
    if (err && err.status && err.status < 500) return { total: null };
    throw err;
  }
}

/**
 * The cash handed out for a request: each instalment is an advance of its own,
 * first paid first. `open` is what is not accounted for yet, and `declared`
 * what its holder says of it that Finance has not confirmed.
 */
async function cashHeld(client, cr) {
  const { rows } = await client.query(
    `SELECT regie_advance_id, holder_user_id, amount, justified_amount, returned_amount
       FROM regie_advance
      WHERE regie_advance_id = $1
         OR regie_advance_id IN (SELECT regie_advance_id FROM cash_request_payment WHERE cash_request_id = $2)
      ORDER BY issued_on, created_at, doc_number`,
    [cr.regie_advance_id || null, cr.cash_request_id],
  );
  const advances = rows.map((a) => ({ ...a, open: round2(Number(a.amount) - Number(a.justified_amount) - Number(a.returned_amount)) }));
  return { advances, open: round2(advances.reduce((s, a) => s + a.open, 0)) };
}

/** What the holders have declared on those advances and Finance has not decided yet. */
async function declaredOn(client, { advances }, kind = null) {
  let sum = 0;
  for (const a of advances) sum += await regie.pendingClaimsTotal(client, a.regie_advance_id, kind);
  return round2(sum);
}

/**
 * Justify: record the operational note (spent_amount per line) and flip to
 * JUSTIFIED.
 *
 * ── 13802 (MOD-76 PR 2): the régie legs MOVED ──────────────────────────────
 *
 * Owner decisions Q6, Q7, Q14 confirmed: the proof and the actual amount both
 * live on the reconciliation line now, so `justify` has nothing to retire
 * against — it would post to 4731 from a form the design emptied, against
 * evidence it cannot see. Both régie legs (RECEIPT for the actual spend and
 * CASH_RETURN for the refunded cash) are posted by `dossier_reconciliation.settle`
 * inside its transaction. `regie.retireCore`'s discipline is copied there.
 *
 * This function is now the thin transition: record spent_amount as an
 * operational note, run the advisory proof check (which never blocks), and flip
 * the request to JUSTIFIED. Advances attached to an operations file are retired
 * at settlement; overhead advances (dossier_id NULL) keep their régie legs and
 * are blocked here until the advance clears (KB §6.8 step 4).
 */
async function justify(client, { id, lines = [], entityId = null, entryDate = null, actor = {}, ip = null }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  assertTransition(cr.status, "JUSTIFIED");

  const isOpsAdvance = !!cr.dossier_id;
  const pol = cr.regie_advance_id ? await regie.policy(client) : null;

  await client.query("BEGIN");
  try {
    const number = await ensureNumber(client, cr, { entityId });
    // Advisory only: the proof gate MOVED to reconciliation submit (owner Q7).
    const written = lines.length ? await applySpend(client, cr, lines) : [];
    if (lines.length) await checkProof(client, cr, written);

    /*
     * ── THE PROOF GATE MOVED (13801, owner decision Q7) ────────────────────
     *
     * This used to throw PROOF_REQUIRED while any line carried
     * `justification_required` with no `proof_vault_id`. The intent was right
     * but the gate stood somewhere no receipt could reach it. The owner moved
     * the evidence to the reconciliation: "Cash request just enters the
     * justification mandatory box. That's all. The whole upload happens here
     * in reconciliation."
     */

    const spent = sumField(written, "spent_amount");
    let retired = null;

    // Régie retirement: ONLY for non-ops (overhead) advances. OPS advances are
    // retired at settlement so the actual, the proof and the cash return are
    // all one atomic posting (13802, guide §7.2).
    if (cr.regie_advance_id && !isOpsAdvance) {
      if (spent > 0) {
        const proof = written.find((l) => l.proof_vault_id) || null;
        // §2.2 "advance justified": Dr the account each line settles / Cr 5811.
        // An overhead advance has no file, so it cannot be a 4731 receipt (that
        // account requires one); each line names its own expense instead.
        const { accounts } = await settleAccounts(client, written);
        const debitLines = written
          .map((l, i) => ({ account_code: accounts[i], amount: Number(l.spent_amount || 0), dictionary_item_id: l.dictionary_item_id, label: l.label }))
          .filter((l) => l.amount > 0);
        const missing = debitLines.find((l) => !l.account_code);
        if (missing) {
          throw new AppError("LINE_ACCOUNT_REQUIRED", `Line "${missing.label}" has no account to charge. Pick the item it was spent on, or its account.`, 422);
        }
        // A request paid in two is two advances: the first alone used to be
        // retired, so what the second one paid for could never be justified.
        const held = await cashHeld(client, cr);
        const taken = rules.overAdvances(debitLines, held.advances.map((a) => a.open));
        for (const [i, paidFor] of taken.entries()) {
          if (!paidFor.length) continue;
          retired = await regie.retireCore(client, {
            advanceId: held.advances[i].regie_advance_id,
            kind: "RECEIPT",
            dossierId: null,
            debitLines: paidFor,
            amount: round2(paidFor.reduce((s, l) => s + l.amount, 0)),
            proofVaultId: proof ? proof.proof_vault_id : null,
            memo: "Justified by payment request " + number,
            entityId, entryDate,
            sourceDocRef: ref(id),
            actor, ip,
            policy: pol,
          });
        }

        const open = round2(held.open - spent);
        if (open > 0 && !pol.allowPartialJustification) {
          throw new AppError(
            "ADVANCE_NOT_CLEARED",
            `${moneyText(open, cr.currency)} of this advance is still open. Record the unspent cash returned (or a write-off) before justifying the request`,
            422,
          );
        }
      }
    }

    // For OPS advances the régie legs move to settlement (13802, guide §7.2).
    // `justify` must not flip an OPS request to JUSTIFIED while its advance is
    // still open — that would leave a JUSTIFIED request over an open advance,
    // which is the exact bug this guard was written to prevent. Overhead
    // advances (dossier_id NULL) take the old path below.
    if (isOpsAdvance && cr.regie_advance_id) {
      const { open } = await cashHeld(client, cr);
      if (open > 0.005) {
        throw new AppError(
          "ADVANCE_NOT_CLEARED",
          `This request draws on a régie advance for an operations file; the reconciliation settles it. ${moneyText(open, cr.currency)} is still outstanding. Record it on the file's Budget Reconciliation.`,
          422,
        );
      }
    }

    const updated = await repo.update(client, id, { status: "JUSTIFIED", doc_number: number });
    await audit(client, { actorUserId: actor.user_id || null, action: events.JUSTIFIED, moduleKey: events.MODULE, entityRef: ref(id), after: { spent, regie_advance_id: cr.regie_advance_id || null, retired: !!retired } });
    await client.query("COMMIT");
    return { ...updated, regie_retirement: retired ? retired.retirement : null };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/* ═════════════ The requester declares, Finance confirms (15570) ═══════════
 *
 * `justify` above POSTS: on an overhead cash advance it retires the advance,
 * debiting each line's expense and crediting 5811. My Requests (#937) gave the
 * requester that route for their own request, so the person who spent the
 * money could clear their own advance, with the receipt only advisory (the
 * proof gate moved to the file reconciliation, which an overhead advance never
 * reaches) and the date theirs to pick. An advance becomes spending when
 * receipts justify it (guide §2.2, D6), and that is someone else's call.
 *
 * So from My Requests the requester only SUBMITS: what they spent per line and
 * a receipt for each line with spending. Nothing posts. Finance then CONFIRMS,
 * which is `justify` itself, run on the submitted lines by someone who is
 * neither the requester, nor the submitter, nor the holder of the advance; or
 * SENDS IT BACK with a reason. The request stays DISBURSED (or CLOSED_SHORT)
 * while it waits: the waiting is the `justification_submitted_at` stamp, not a
 * status, because cash_request may only gain plain columns (13791).
 */
const sameUser = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/** The receipts must be ones filed against this request or its advance. */
async function assertProofsBelong(client, cr, held, lines) {
  const ids = [...new Set(lines.map((l) => l.proof_vault_id).filter(Boolean))];
  if (!ids.length) return;
  const { rows } = await client.query(
    "SELECT doc_id, entity_ref FROM document_vault WHERE doc_id = ANY($1::uuid[])",
    [ids],
  );
  const own = new Set([ref(cr.cash_request_id), ...held.advances.map((a) => "regie_advance:" + a.regie_advance_id)]);
  const ok = new Set(rows.filter((r) => own.has(r.entity_ref)).map((r) => String(r.doc_id)));
  if (ids.some((d) => !ok.has(String(d)))) {
    throw new AppError("RECEIPT_NOT_THIS_REQUEST", "A receipt is not one attached to this request. Attach it here, then submit again.", 422);
  }
}

async function submitJustification(client, { id, lines = [], actor = {}, ip = null }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  assertTransition(cr.status, "JUSTIFIED");
  if (cr.justification_submitted_at) {
    throw new AppError("ALREADY_SUBMITTED", "Finance already has this justification. Wait for them to confirm it or send it back.", 409);
  }

  await client.query("BEGIN");
  try {
    if (lines.length) await applySpend(client, cr, lines);
    const all = await repo.listLines(client, id);
    await checkProof(client, cr, all);
    const spent = sumField(all, "spent_amount");

    // An overhead advance is the one this posts against on confirmation, so it
    // is the one held to a receipt per line and to the advance's balance. An
    // operations file's advance is retired on its Budget Reconciliation, which
    // keeps the proof gate (13801).
    if (cr.regie_advance_id && !cr.dossier_id) {
      const missing = all.find((l) => Number(l.spent_amount || 0) > 0 && !l.proof_vault_id);
      if (missing) {
        throw new AppError("RECEIPT_REQUIRED", `Attach the receipt for "${missing.label || "Line"}". Finance checks each amount against its receipt.`, 422);
      }
      const held = await cashHeld(client, cr);
      await assertProofsBelong(client, cr, held, all);
      const open = round2(held.open - (await declaredOn(client, held)));
      if (spent > open + 0.005) {
        throw new AppError("OVER_SPENT", `The lines add up to ${moneyText(spent, cr.currency)}, more than the ${moneyText(open, cr.currency)} left on the advance.`, 422);
      }
      const pol = await regie.policy(client);
      const left = round2(open - spent);
      if (left > 0.005 && !pol.allowPartialJustification) {
        throw new AppError(
          "ADVANCE_NOT_CLEARED",
          `${moneyText(left, cr.currency)} of this advance is not accounted for. Return the unspent cash on the advance first, then submit.`,
          422,
        );
      }
    }

    const updated = await repo.update(client, id, {
      justification_submitted_at: new Date().toISOString(),
      justification_submitted_by: await resolveActorId(client, actor.user_id),
      justification_returned_at: null,
      justification_return_reason: null,
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.JUSTIFICATION_SUBMITTED, moduleKey: events.MODULE, entityRef: ref(id), after: { spent }, ip });
    await client.query("COMMIT");
    return updated;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Nobody confirms money they asked for, spent, or declared. */
async function assertNotTheirOwn(cr, held, actor) {
  const me = actor && actor.user_id;
  if (!me || [cr.requested_by, cr.justification_submitted_by, ...held.advances.map((a) => a.holder_user_id)].some((u) => sameUser(u, me))) {
    throw new AppError("NOT_YOURS_TO_CONFIRM", "Someone other than the person who asked for or spent this money checks its justification.", 403);
  }
}

async function confirmJustification(client, { id, entityId = null, entryDate = null, actor = {}, ip = null }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  if (!cr.justification_submitted_at) {
    throw new AppError("NOTHING_TO_CONFIRM", "No justification is waiting on this request.", 409);
  }
  const held = await cashHeld(client, cr);
  await assertNotTheirOwn(cr, held, actor);
  // Returned cash the holder declared is not on the advance until Finance
  // confirms it, and `justify` refuses an advance that does not net to zero.
  if ((await declaredOn(client, held, "CASH_RETURN")) > 0) {
    throw new AppError("CONFIRM_RETURN_FIRST", "The holder also returned cash on this advance. Confirm it on the advance first.", 422);
  }
  // The submitted lines, as stored: `applySpend` keeps each line's receipt
  // when the payload does not name one, so they carry through to the posting.
  const lines = (await repo.listLines(client, id)).map((l) => ({
    cash_request_line_id: l.cash_request_line_id,
    spent_amount: Number(l.spent_amount || 0),
  }));
  return justify(client, { id, lines, entityId, entryDate, actor, ip });
}

async function returnJustification(client, { id, reason, actor = {}, ip = null }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  if (!cr.justification_submitted_at) {
    throw new AppError("NOTHING_TO_CONFIRM", "No justification is waiting on this request.", 409);
  }
  await assertNotTheirOwn(cr, await cashHeld(client, cr), actor);
  const updated = await repo.update(client, id, {
    justification_submitted_at: null,
    justification_submitted_by: null,
    justification_returned_at: new Date().toISOString(),
    justification_return_reason: reason,
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.JUSTIFICATION_RETURNED, moduleKey: events.MODULE, entityRef: ref(id), after: { reason }, ip });
  return updated;
}

/**
 * A receipt the requester files against their own request, before submitting
 * its justification. The vault's cost proof rules: PDF, image, Word or Excel,
 * 15 MB, contents checked.
 */
async function attachReceipt(client, { id, file, slug, actor = {} }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  if (!file) throw new AppError("BAD_FILE", "Choose the receipt to attach", 400);
  const vault = require("../../vault/document_vault/document_vault.service");
  const { COST_PROOF_TYPES, COST_PROOF_MAX_BYTES } = require("../../vault/document_vault/document_vault.types");
  const doc = await vault.createDocument(client, {
    entityRef: ref(id), docType: "COST_PROOF", file, dossierId: cr.dossier_id || null,
    originalName: file.originalname || null, fileContext: "Payment request receipt",
    maxBytes: COST_PROOF_MAX_BYTES, allowedTypes: COST_PROOF_TYPES, sniff: true,
    slug, actor,
  });
  return { doc_id: doc.doc_id, file_name: doc.file_name || file.originalname || null };
}

/**
 * Settle a partly-funded request at what was actually paid, and give the unpaid
 * commitment back to the budget (12771, owner decision Q15).
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * Under commitment accounting an APPROVED request holds its whole amount
 * against the costing from the moment it is approved. A request approved for
 * 2 650 000, paid 1 000 000, and then quietly abandoned would hold the other
 * 1 650 000 for ever — so the file reads as fully committed against cash that
 * will never move, and the next legitimate request is refused for want of
 * headroom that does not really exist.
 *
 * `settled_amount` per line is what releases it: the ledger reads
 * COALESCE(settled_amount, claim), so a settled request commits only what it
 * spent. The split is pro-rata because instalments are paid against the
 * request, not against its lines, and the last line absorbs the remainder so
 * the parts sum to the cash actually issued, exactly.
 *
 * A DECISION, NOT A TIMER. It carries `approve` and demands a written reason,
 * the same shape as the régie module's write-off — automating "we are not
 * paying the rest" would be a machine deciding about money.
 */
async function closeBalance(client, { id, reason = null, actor = {}, inTransaction = false }) {
  if (!String(reason || "").trim()) {
    throw new AppError("REASON_REQUIRED", "Say why the balance of this request is not being paid: it releases budget back to the file", 422);
  }
  const peek = await repo.getCR(client, id);
  if (!peek) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  assertTransition(peek.status, "CLOSED_SHORT");

  if (!inTransaction) await client.query("BEGIN");
  try {
    // Same lock as `disburse`: an instalment landing between the read and the
    // write would leave `settled_amount` describing a smaller payment than the
    // one actually made.
    const cr = await repo.getCRForUpdate(client, id);
    assertTransition(cr.status, "CLOSED_SHORT");
    const paid = await repo.paymentsTotal(client, id);
    const lines = await repo.listLines(client, id);
    const shares = apportionSettlement(lines, paid, await decimalsSettling(client, cr.currency, cr.amount));

    for (let i = 0; i < lines.length; i += 1) {
       
      await repo.updateLine(client, lines[i].cash_request_line_id, { settled_amount: shares[i] });
    }

    const updated = await repo.update(client, id, {
      status: "CLOSED_SHORT",
      doc_number: await ensureNumber(client, cr),
      // DATA 2.4 — FK to app_user, resolved against the schema being written to.
      settled_by: await resolveActorId(client, actor.user_id),
      settled_at: new Date().toISOString(),
      settlement_reason: String(reason).trim(),
    });
    const released = round2(Number(cr.amount || 0) - paid);
    await sourceReleased(client, updated, actor);
    await emitEvent(client, { eventTypeKey: events.CLOSED_SHORT, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CLOSED_SHORT, moduleKey: events.MODULE, entityRef: ref(id), before: cr, after: { ...updated, paid, released } });
    if (!inTransaction) await client.query("COMMIT");
    return { ...updated, paid, released_to_budget: released };
  } catch (err) { if (!inTransaction) await client.query("ROLLBACK"); throw err; }
}

/**
 * The third signature: the holder acknowledging that they took this tranche
 * (12771, owner decision Q13).
 *
 * ON THE PAYMENT, NOT THE REQUEST, because each tranche is handed over
 * separately — the legacy's single `disbursed_time` on the header is precisely
 * the shape that cannot say who took the second one.
 *
 * The holder, not the beneficiary: `Dr 581 régie (holder) / Cr treasury` puts
 * the money in THEIR hands and `regie.retireCore` reconciles against THEIR
 * receipts, so theirs is the acknowledgement worth recording. Paying an
 * external beneficiary is the SPEND, and it is evidenced at justification.
 *
 * IN THE APP, THEY SAY IT THEMSELVES (1 January 2027). Whoever paid could press
 * the button in their place: the receipt then named the payer as the one who
 * got the cash, and carried the payer's seal twice. Nobody else may now, the CEO
 * included. For somebody who is away there is the signed paper copy (WET_SCAN).
 *
 * Idempotent by refusal rather than by overwrite: re-acknowledging would move
 * the timestamp of a fact that already happened.
 */
async function acknowledgeReceipt(client, { id, paymentId, ackKind = "IN_APP", receivedBy = null, actor = {} }) {
  const payment = await repo.getPayment(client, paymentId);
  if (!payment || payment.cash_request_id !== id) {
    throw new AppError("NOT_FOUND", "Payment not found on this payment request", 404);
  }
  if (payment.received_at) {
    throw new AppError("ALREADY_ACKNOWLEDGED", "This instalment has already been acknowledged", 409, {
      received_at: payment.received_at,
    });
  }
  const onPaper = ackKind === "WET_SCAN";
  if (!onPaper && !sameUser(payment.receiver_user_id, actor.user_id)) {
    throw new AppError(
      "NOT_YOURS_TO_ACKNOWLEDGE",
      payment.receiver_name
        ? `Only the person who got this money can acknowledge it: ${payment.receiver_name}.`
        : "Nothing says who got this money, so nobody can acknowledge it here.",
      403,
    );
  }
  const updated = await repo.updatePayment(client, paymentId, {
    // DATA 2.4 — as everywhere else: an id from LIVE beside SANDBOX data raises
    // 23503, and losing an attribution beats losing the acknowledgement.
    received_by: await resolveActorId(client, (onPaper && receivedBy) || actor.user_id),
    received_at: new Date().toISOString(),
    received_ack_kind: ackKind,
  });
  /*
   * The receipt's SECOND seal — the person who took the cash (12773).
   *
   * Only on the in-app path. `WET_SCAN` means the acknowledgement is ink on
   * paper that has been matched back to this record; sealing it electronically
   * as well would put a digital signature on the page in the name of somebody
   * who signed with a pen, which is a claim about the evidence that is not
   * true. The `allowsWet` ceiling and the PRINT_SIGN card in the tenant menu
   * are how that path is served instead.
   */
  if (!onPaper) {
    await seal(client, {
      entityRef: receiptRef(paymentId), docType: "CASH_PAYMENT_RECEIPT", recordId: paymentId,
      signReason: RECEIPT_SEAL,
      // The seal is the RECEIVER's, so it must be their session that signs it.
      // `signInternal` takes identity from the actor and nothing from a body
      // (its rule 1), which is why nobody else gets this far.
      actor,
    });
  }
  await audit(client, { actorUserId: actor.user_id || null, action: events.RECEIPT_ACKNOWLEDGED, moduleKey: events.MODULE, entityRef: ref(id), after: updated });
  return updated;
}

/**
 * "Request payment" (TRX-33): one click on a source raises a SUBMITTED
 * payment request for what it still owes, and the request is then validated,
 * approved and disbursed like any other.
 *
 * The amount defaults to the balance: what the source owes, less what was
 * paid before requests existed, less what other requests already ask for (on
 * the source, or on the order a bill came on). A
 * DRAFT already raised for the source is reused rather than doubled. Each
 * line carries the account a direct payment settles (§2.2), so the
 * disbursement needs nobody to choose an account but the paying one.
 *
 * Two people asking at the same second (INV-59): the second waits here, then
 * reads what the first has asked for. `inTransaction`: the caller's own decision
 * raises the request, and the two stand or fall together (an approved salary
 * advance, PAY-06).
 *
 * `requestedBy`: whose request it is, when that is not who acts (a bill or a
 * payroll that prepares its own, cash_request.prepare).
 */
async function requestPayment(client, { sourceKind, sourceId, inTransaction = false, ...asked }) {
  const kind = rules.assertSourceKind(sourceKind);
  const src = sources.sourceFor(kind);
  if (!sourceId) throw new AppError("SOURCE_REQUIRED", "Say which record the payment is for", 422);
  const raise = async () => {
    await holdMoneyOf(client, { kind, src, sourceId });
    return raiseRequest(client, { kind, src, sourceId, ...asked });
  };
  return inTransaction ? raise() : atomically(client, raise);
}

/** What `requestPayment` does once nobody else is asking for the same money, inside its transaction. */
async function raiseRequest(client, { kind, src, sourceId, amount = null, principalPart = null, interestPart = null, part = null, requestedBy = null, actor = {} }) {
  if (src.beforeAsked) await atomically(client, () => src.beforeAsked(client, { sourceId, actor }));
  if (src.assertPaidOnce) await src.assertPaidOnce(client, sourceId);
  // The request is theirs: `requestedBy` when it was prepared for them.
  const asker = requestedBy ? { user_id: requestedBy } : actor;
  const asked = await repo.askedForSource(client, kind, sourceId, { lessReversed: !!src.onReversed });
  const d = await src.describe(client, sourceId, { amount, principalPart, interestPart, part, asked });

  let lines;
  let total;
  if (d.per_request) {
    lines = d.lines;
    total = round2(d.total);
  } else {
    // `asked_elsewhere`: an order and its bills never ask for the same money twice (BIL-08).
    const left = round2(Number(d.total) - Number(d.paid_outside || 0) - Number(d.asked_elsewhere || 0) - asked.asked);
    if (!(left > 0)) {
      throw d.nothing_left || new AppError("NOTHING_LEFT_TO_REQUEST", `${d.label} is already paid, or a payment request already asks for all of it`, 409, { asked: asked.asked });
    }
    total = amount === null || amount === undefined ? left : round(amount, await decimalsSettling(client, d.currency, left));
    if (!(total > 0) || total > left + 0.005) {
      throw new AppError("OVER_REQUESTED", `Only ${moneyText(left, d.currency)} of ${d.label} is left to request`, 422, { left });
    }
    lines = sharedOut(d.lines, { already: round2(Number(d.paid_outside || 0) + asked.asked), total });
  }

  if (asked.draft_id && !d.per_request) {
    // A draft already raised for this source and never submitted: submit it
    // rather than raise a second. (Not another instalment's.)
    await transition(client, { id: asked.draft_id, to: "SUBMITTED", actor: asker, inTransaction: true });
    return get(client, asked.draft_id);
  }
  const cr = await createDraft(client, {
    category: "OVH",
    costCenter: src.label,
    overheadJustification: d.label,
    beneficiary: d.beneficiary,
    currency: d.currency,
    dossierId: null,
    lines: lines.map((l) => ({ label: l.label, budget_amount: l.budget_amount, settle_account: l.settle_account })),
    sourceKind: kind, sourceId, isCashAdvance: false,
    requestedBy: asker.user_id || null,
    actor: asker, inTransaction: true,
  });
  await transition(client, { id: cr.cash_request_id, to: "SUBMITTED", actor: asker, inTransaction: true });
  return get(client, cr.cash_request_id);
}

/**
 * The request's lines. A source with one line is asked for as a whole; one that
 * splits what it owes (a payroll: net pay, a court attachment, union dues) gives
 * each part its own line, in order, less what was asked for before.
 */
function sharedOut(parts, { already = 0, total }) {
  if (!parts.some((l) => l.amount !== undefined)) {
    return parts.map((l, i) => ({ ...l, budget_amount: i === 0 ? total : 0 })).filter((l) => l.budget_amount > 0);
  }
  let skip = already;
  let left = total;
  const out = [];
  for (const l of parts) {
    const gone = Math.min(skip, Number(l.amount));
    skip = round2(skip - gone);
    const take = round2(Math.min(left, Number(l.amount) - gone));
    if (!(take > 0)) continue;
    left = round2(left - take);
    out.push({ ...l, budget_amount: take });
  }
  return out;
}

/**
 * Where a source stands with its payment (PAY-09): what it owes, what was asked
 * for, what was paid, and every live request, newest first. The screen that
 * raised the request says so, links it, and stops offering another.
 */
async function stateForSource(client, { sourceKind, sourceId }) {
  const kind = rules.assertSourceKind(sourceKind);
  const src = sources.sourceFor(kind);
  const requests = await repo.requestsForSource(client, kind, sourceId);
  const asked = await repo.askedForSource(client, kind, sourceId, { lessReversed: !!src.onReversed });
  const d = await src.describe(client, sourceId, { asked });
  // A source paid before requests existed calls itself paid in full; one paid
  // by its requests must not count that twice.
  const outside = asked.paid > 0 ? 0 : Number(d.paid_outside || 0);
  return {
    total: round2(d.total),
    asked: round2(asked.asked + outside),
    paid: round2(asked.paid + outside),
    left: Math.max(0, round2(Number(d.total) - asked.asked - outside)),
    requests,
  };
}

/**
 * The source no longer owes this (a payroll cancelled, a deduction recorded by
 * mistake): its requests that paid nothing are rejected with the reason, and
 * their approvals close. Refused as soon as any of it was paid, because the
 * money is gone and the source must say so instead; `closePaid` closes what is
 * left of it, for a source that is taken back all the same (a supplier's bill
 * reversed). Inside the caller's transaction.
 */
async function withdrawForSource(client, { sourceKind, sourceId, reason, closePaid = false, actor = {} }) {
  const kind = rules.assertSourceKind(sourceKind);
  const requests = await repo.requestsForSource(client, kind, sourceId);
  const paid = requests.find((r) => Number(r.disbursed_amount) > 0);
  if (paid && !closePaid) {
    throw new AppError("ALREADY_PAID", `Payment request ${paid.doc_number || ""} has already paid ${Number(paid.disbursed_amount).toLocaleString("fr-FR")}. This can no longer be cancelled.`.replace("  ", " "), 409, { cash_request_id: paid.cash_request_id });
  }
  for (const r of requests) {
    if (Number(r.disbursed_amount) > 0) {
      // Paid in part: what is left of it is no longer owed. Paid in full: there is nothing to withdraw.
      if (r.status === "PARTIALLY_DISBURSED") await closeBalance(client, { id: r.cash_request_id, reason, actor, inTransaction: true });
      continue;
    }
    await decisions.cancel(client, ref(r.cash_request_id), reason);
    // A draft was never sent to anybody; it goes the same way, by the same door.
    if (r.status === "DRAFT") await transition(client, { id: r.cash_request_id, to: "SUBMITTED", actor, inTransaction: true });
    if (r.status === "DRAFT") await decisions.cancel(client, ref(r.cash_request_id), reason);
    await transition(client, { id: r.cash_request_id, to: "REJECTED", reason, actor, viaChain: true, inTransaction: true });
  }
  return requests.length;
}

/**
 * A payment found on the bank statement that nobody requested (TRX-35): a
 * bank charge, interest, a direct debit. It still goes through a request: one
 * raised from the statement line, marked paid after the fact, dated the day
 * the statement says, on the statement's own account. When it is approved it
 * is disbursed in the same transaction (see `transition`), so the ledger gets
 * Dr <settled account, 631 by default> / Cr that account, under the request.
 */
async function recordAfterTheFact(client, { statementLineId, settleAccount = null, label = null, actor = {} }) {
  const { rows: [line] } = await client.query(
    "SELECT l.*, ta.entity_id, ta.label AS account_label, ta.currency AS account_currency "
      + "FROM bank_statement_line l JOIN treasury_account ta ON ta.treasury_account_id = l.treasury_account_id "
      + "WHERE l.statement_line_id = $1",
    [statementLineId],
  );
  if (!line) throw new AppError("NOT_FOUND", "Statement line not found", 404);
  const amount = round2(-Number(line.amount || 0));
  if (!(amount > 0)) throw new AppError("NOT_A_PAYMENT", "Only money that left the account can be recorded as a payment", 422);
  if (line.match_status && !["UNMATCHED", "SUGGESTED"].includes(String(line.match_status).toUpperCase())) {
    throw new AppError("ALREADY_MATCHED", "This statement line is already accounted for", 409);
  }
  const { rows: [already] } = await client.query(
    "SELECT cash_request_id FROM cash_request WHERE statement_line_id = $1 AND status <> 'REJECTED' LIMIT 1",
    [statementLineId],
  );
  if (already) throw new AppError("ALREADY_REQUESTED", "A payment request already records this line", 409, { cash_request_id: already.cash_request_id });

  const wording = label || line.description || "Bank charge";
  if (settleAccount) await assertAccountsUsable(client, [{ label: wording, settle_account: settleAccount }]);
  const account = settleAccount || (await financeAccounts(client)).bank_charges || "631";
  await client.query("BEGIN");
  try {
    const cr = await raiseAfterTheFact(client, {
      sourceKind: "BANK_CHARGE", sourceId: statementLineId, statementLineId,
      treasuryAccountId: line.treasury_account_id,
      amount, paidOn: line.booking_date || line.value_date, settleAccount: account,
      label: wording,
      costCenter: "Bank", justification: "Recorded from the statement of " + line.account_label,
      beneficiary: line.counterparty || line.account_label,
      currency: line.account_currency || line.currency || "XAF", actor,
    });
    await client.query("COMMIT");
    return get(client, cr.cash_request_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Money a treasury finds it has lost, recorded after the fact (15550): the
 * bank's fee on a transfer, a shortfall the custodian counted when a transfer
 * arrived (TREASURY_TRANSFER), a cash box counted short (CASH_COUNT). The same
 * path as a bank charge (TRX-35, D13): a SUBMITTED request marked paid, on the
 * account the money left, dated the day it left. Nothing posts until Finance
 * approves it; then Dr <settleAccount> / Cr that account, under the request,
 * which is the only way the ledger lets money leave class 5.
 *
 * Runs inside the caller's transaction when `inTransaction` is set (the
 * transfer's send and receipt, the count's approval), so the loss is recorded
 * with the act that found it, or not at all.
 */
async function recordLoss(client, {
  sourceKind, sourceId, treasuryAccountId, amount, paidOn = null, settleAccount, label,
  costCenter = "Treasury", justification = null, beneficiary = null, actor = {}, inTransaction = false,
}) {
  const kind = rules.assertSourceKind(sourceKind);
  if (!["TREASURY_TRANSFER", "CASH_COUNT"].includes(kind)) {
    throw new AppError("BAD_SOURCE_KIND", "Only a transfer or a cash count records a loss after the fact", 422);
  }
  const pay = round2(Number(amount || 0));
  if (!(pay > 0)) throw new AppError("BAD_AMOUNT", "A loss to record must be more than zero", 422);
  if (!settleAccount) throw new AppError("ACCOUNT_REQUIRED", "Say which account the loss is charged to", 422);
  const { rows: [acct] } = await client.query(
    "SELECT treasury_account_id, entity_id, label, currency FROM treasury_account WHERE treasury_account_id = $1",
    [treasuryAccountId],
  );
  if (!acct) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  if (!inTransaction) await client.query("BEGIN");
  try {
    const cr = await raiseAfterTheFact(client, {
      sourceKind: kind, sourceId, statementLineId: null,
      treasuryAccountId: acct.treasury_account_id,
      amount: pay, paidOn: paidOn || (await numbering.companyToday(client, acct.entity_id)), settleAccount,
      label, costCenter, justification: justification || label,
      beneficiary: beneficiary || acct.label, currency: acct.currency || "XAF", actor,
    });
    if (inTransaction) return cr;
    await client.query("COMMIT");
    return get(client, cr.cash_request_id);
  } catch (err) { if (!inTransaction) await client.query("ROLLBACK"); throw err; }
}

/** One after-the-fact request, raised and submitted, inside the caller's transaction. */
async function raiseAfterTheFact(client, {
  sourceKind, sourceId, statementLineId, treasuryAccountId, amount, paidOn, settleAccount,
  label, costCenter, justification, beneficiary, currency, actor,
}) {
  const cr = await createDraft(client, {
    category: "OVH", costCenter, overheadJustification: justification,
    beneficiary, currency,
    lines: [{ label, budget_amount: amount, settle_account: settleAccount }],
    sourceKind, sourceId, isCashAdvance: false,
    requestedBy: actor.user_id || null,
    actor, inTransaction: true,
  });
  await repo.update(client, cr.cash_request_id, {
    paid_after_the_fact: true, treasury_account_id: treasuryAccountId,
    paid_on: paidOn, statement_line_id: statementLineId || null,
  });
  await transition(client, { id: cr.cash_request_id, to: "SUBMITTED", actor, inTransaction: true });
  return repo.getCR(client, cr.cash_request_id);
}

/**
 * Finance says whether a request is a cash advance (TRX-31), before approval
 * and never after: the approver agreed to one posting, and changing the flag
 * changes it (581 and receipts, or straight to the account).
 */
async function setCashAdvance(client, { id, isCashAdvance, actor = {} }) {
  const cr = await repo.getCR(client, id);
  if (!cr) throw new AppError("NOT_FOUND", "Payment request not found", 404);
  rules.assertCashAdvanceEditable(cr.status);
  const updated = await repo.update(client, id, { is_cash_advance: isCashAdvance === true });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "cash_request.cash_advance_set", moduleKey: events.MODULE,
    entityRef: ref(id), before: { is_cash_advance: cr.is_cash_advance }, after: { is_cash_advance: updated.is_cash_advance },
  });
  return updated;
}

/**
 * The accounts a request may be paid from, with their balance and float
 * (TRX-32): what the Disburse form offers. The same reading Treasury shows,
 * so the two never disagree about what an account holds.
 */
async function payingAccounts(client) {
  const treasury360 = require("../../master/treasury-360.service");
  // positions() answers the board: { accounts, held_in_advances, in_transit }.
  const { accounts: rows } = await treasury360.positions(client);
  return rows
    .filter((a) => a.coa_code)
    .map((a) => ({
      treasury_account_id: a.treasury_account_id, label: a.label, kind: a.kind, currency: a.currency,
      coa_code: a.coa_code, balance: a.balance, overdraft_limit: a.overdraft_limit, float_limit: a.float_limit, is_primary: a.is_primary,
    }));
}

async function get(client, id) {
  const cr = await repo.getCR(client, id);
  if (!cr) return null;
  cr.dossier_ref = await repo.fileRef(client, cr.dossier_id);
  cr.lines = await repo.listLines(client, id);
  cr.payments = await repo.listPayments(client, id);
  // §3.5 — the voucher footer, derived from the lines on every read.
  cr.totals = computeTotals(cr.lines, await decimalsSettling(client, cr.currency, cr.amount));
  cr.budget_control = await budgetControlFor(client, cr);
  // What asked for this money, in words the screen can link (TRX-30).
  cr.due_on = await repo.dueOf(client, id);
  const src = cr.source_kind && sources.SOURCES[cr.source_kind];
  cr.source = src ? { kind: cr.source_kind, id: cr.source_id || null, label: src.label } : null;
  return cr;
}

/**
 * The budgetary control block a validator and an approver read before they act
 * (12771, owner decision Q20).
 *
 * Finance validates against the budget, so "is this file budgeted for, and is
 * this request inside it?" has to be answerable on the screen the decision is
 * made on — not by opening the costing in another tab and doing arithmetic.
 *
 * Best-effort: a request whose costing has been deleted, or whose ledger read
 * fails, must still OPEN. The block is advisory — every refusal it describes is
 * enforced independently in `assertFundable`, which is what actually stands
 * between the request and the money.
 */
async function budgetControlFor(client, cr) {
  if (String(cr.category || "OPS").toUpperCase() !== "OPS" || !cr.costing_id) return null;
  try {
    const ledger = await costingService.budget(client, cr.costing_id, { excludeCashRequestId: cr.cash_request_id });
    const invoiced = (await lessBilled(client, ledger.lines)).filter((l) => l.billed > 0)
      .map((l) => ({ costing_line_id: l.costing_line_id, label: l.label, bill: l.bill, supplier_invoice_id: l.bill_id, amount: l.billed }));
    return {
      ...budgetControl({ lines: cr.lines, ledger: ledger.lines, invoiced, costing: ledger, decimals: await decimalsSettling(client, cr.currency, cr.amount) }),
      can_fund: ledger.can_fund,
      currency: ledger.currency,
    };
  } catch (err) {
    // @silent:expected — an unreadable budget must not make the request
    // unreadable. The gates re-derive this on every decision.
    logger.warn({ err: err && err.message, cash_request_id: cr.cash_request_id }, "[cash_request] budget control unavailable");
    return null;
  }
}
const list = (client, q) => repo.list(client, q);
/** The KPI strip, over the SAME filter the page used — see repo.kpis. */
const kpis = (client, q) => repo.kpis(client, q);

// A cleared approval chain advances the request SUBMITTED → APPROVED (BUILD_CONVENTIONS §2/§5).
/**
 * A cleared approval chain advances the request ONE step of the two (10721):
 * the disbursal.requested chain (finance, default) completing a SUBMITTED
 * request validates it; the disbursal.validated chain (management, default)
 * completing a VALIDATED request approves it. The target is read from the
 * current status so the same handler serves both legs.
 *
 * `atomic`: an approval the request refuses (it is over its budget now) leaves
 * the step waiting, with the reason on the approver's screen.
 */
onApproved.register("cash_request", async (client, { id, actor }) => {
  const cr = await repo.getCR(client, id);
  if (!cr) return null;
  const move = (to) => transition(client, { id, to, actor: actor || {}, viaChain: true, inTransaction: true });
  if (cr.status === "SUBMITTED") return move("VALIDATED");
  if (cr.status === "VALIDATED") return move("APPROVED");
  /*
   * An APPROVED request whose `disbursal.approved` chain has just cleared
   * (12771). There is nowhere to advance TO: the next act is `disburse`, which
   * moves real money out of the treasury and stays a deliberate human step.
   * The cleared chain is the authorisation, not the payment.
   */
  return cr;
}, { atomic: true });

/**
 * Refused in its chain is refused (INV-42). It used to stay as it was, off
 * everybody's list, and could still be approved on the request itself.
 */
onApproved.registerReject("cash_request", async (client, { id, entityRef, actor }) => {
  const cr = await repo.getCR(client, id);
  if (!cr || !["SUBMITTED", "VALIDATED", "APPROVED"].includes(cr.status)) return cr;
  const reason = (await repo.lastRejectionNote(client, entityRef)) || "Refused in the approval chain";
  return transition(client, { id, to: "REJECTED", reason, actor: actor || {}, viaChain: true, inTransaction: true });
});

module.exports = {
  createDraft, updateDraft, transition, disburse, disburseWithin, justify, importCostingLines,
  submitJustification, confirmJustification, returnJustification, attachReceipt, assertLinesOnCosting,
  closeBalance, acknowledgeReceipt, get, list, kpis, numberIfMissing,
  requestPayment, stateForSource, withdrawForSource, entryReversed, askedBills: repo.askedBills, recordAfterTheFact, recordLoss, setCashAdvance, payingAccounts,
  /*
   * Exported for the unit tests, not for callers — every writer of lines
   * already goes through `replaceLines`, which applies it.
   *
   * It is here because "the dictionary answers only where nobody has" inverts
   * silently: swap the condition and either nothing is filled in any more, or
   * what a person unticked comes back, with no error to notice.
   */
  applyCatalogueObligations,
  sharedOut,
  /* Exported for the unit tests: the rate a request is stamped with. */
  resolveMoney,
};
