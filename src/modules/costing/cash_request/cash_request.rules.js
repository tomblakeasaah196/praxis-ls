/** Cash request / disbursal document (MOD-49) — pure lifecycle.
 *  DRAFT→SUBMITTED→APPROVED→DISBURSED→JUSTIFIED (REJECTED from SUBMITTED/APPROVED). */
"use strict";
const { rounding: { round, percentOf } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const fx = require("../../../shared/finance/foreign-currency");

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;

const NEXT = {
  DRAFT: ["SUBMITTED"],
  // The two-step restored (10721, legacy parity): finance validates
  // (SUBMITTED → VALIDATED), management approves (VALIDATED → APPROVED).
  SUBMITTED: ["VALIDATED", "REJECTED"],
  VALIDATED: ["APPROVED", "REJECTED"],
  // A first instalment lands in PARTIALLY_DISBURSED; a single full payment goes
  // straight to DISBURSED. Both are reachable from APPROVED because which one
  // happens depends on the amount paid, not on a separate decision.
  APPROVED: ["PARTIALLY_DISBURSED", "DISBURSED", "REJECTED"],
  // Further instalments keep it here until the total closes the request — or
  // CLOSE_BALANCE settles it short (12771). Without that last exit a part-paid
  // request holds committed budget for ever against cash that will never move,
  // which is a slow leak under commitment accounting.
  PARTIALLY_DISBURSED: ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT"],
  DISBURSED: ["JUSTIFIED"],
  // Money left the treasury, so it still has to be accounted for: a settled
  // request is justified exactly like a fully disbursed one.
  CLOSED_SHORT: ["JUSTIFIED"],
  JUSTIFIED: [],
  // 12771: REJECTED is no longer terminal. The legacy let a rejected request be
  // edited and re-submitted (pr_save accepts DRAFT and REJECTED; pr_transition
  // SUBMIT accepts from ∈ {DRAFT, REJECTED}), and ours did not — so a mistyped
  // MoMo number cost a whole document and its reference. Reopening keeps both,
  // and the rejection stamp stays on the row as the reason it came back.
  REJECTED: ["DRAFT"],
};

/**
 * The status a request is in once `paid` of `requested` has been disbursed.
 *
 * DERIVED, never set by hand — this is the function that makes
 * PARTIALLY_DISBURSED a state something can actually write. `disburse` calls it
 * with the recomputed Σ of the payment rows, so the status and the payments can
 * never disagree.
 *
 * Over-payment is refused rather than clamped: paying out more than was
 * approved is a real error (a duplicated instalment, a typo'd amount), and the
 * money has already left the treasury by the time this runs. Mirrors
 * `regie.rules.recomputeState`, which refuses OVER_RETIRED for the same reason.
 */
function disbursementState(requested, paid) {
  const req = round2(Number(requested || 0));
  const out = round2(Number(paid || 0));
  if (out > req) {
    throw new AppError(
      "OVER_DISBURSED",
      `Payments total ${out} against a request of ${req}: ${round2(out - req)} more than was approved`,
      422,
    );
  }
  if (out <= 0) return "APPROVED";
  return out === req ? "DISBURSED" : "PARTIALLY_DISBURSED";
}

function assertTransition(from, to) {
  if (!NEXT[from] || !NEXT[from].includes(to)) throw new AppError("BAD_STATE", "This payment request cannot take that step from where it stands now. Open it again to see its status.", 422, { from, to });
  return true;
}

/** Sum of a numeric field across lines. */
function sumField(lines, field) {
  return round2((lines || []).reduce((s, l) => s + Number(l[field] || 0), 0));
}

/**
 * §3.5 — the voucher footer: Subtotal / VAT / TOTAL PAYABLE. Each line may
 * carry its own VAT %% (legacy per-line "VAT %"); the request's `amount` is
 * the TOTAL PAYABLE, because that is the cash being asked for — a request
 * whose header ignored line VAT under-funded every taxed spend.
 *
 * Each line's VAT is rounded on its own (`lineVat`), so the total is what the
 * lines claim, added up.
 */
function computeTotals(lines, decimals) {
  let subtotal = 0;
  let vat = 0;
  for (const l of lines || []) {
    subtotal += Number(l.budget_amount || 0);
    vat += lineVat(l, decimals);
  }
  return {
    subtotal: round2(subtotal),
    vat_total: round2(vat),
    total_payable: round2(subtotal + vat),
  };
}

/**
 * §3.5 — the disbursement method and its conditional fields, exactly the
 * legacy's validation (cash-request.php :499, :505-514): BANK needs the bank
 * name + account number + account name, MOMO needs the number + network
 * (MTN/ORANGE), CHEQUE needs the cheque number, CASH needs nothing. Enforced
 * as a rule so every caller — route, AI, import — hits the same wall.
 */
const FIELD_NAME = {
  bank_name: "Bank Name",
  account_number: "Account Number",
  account_name: "Account Name",
  cheque_number: "Cheque Number",
  momo_number: "MoMo Number",
  network: "Network",
};
const METHOD_FIELDS = {
  CASH: [],
  BANK: ["bank_name", "account_number", "account_name"],
  CHEQUE: ["cheque_number"],
  MOMO: ["momo_number", "network"],
};

function assertMethod(method, details = {}) {
  const m = String(method || "").toUpperCase();
  const wanted = METHOD_FIELDS[m];
  if (!wanted) throw new AppError("BAD_METHOD", "disbursement_method must be CASH, BANK, CHEQUE or MOMO", 422);
  const d = details || {};
  const missing = wanted.filter((k) => !String(d[k] || "").trim());
  if (missing.length) {
    const list = missing.map((k) => FIELD_NAME[k] || k).join(", ");
    throw new AppError("METHOD_FIELDS_REQUIRED", `Fill in what this disbursement method needs: ${list}.`, 422, { method: m, missing });
  }
  if (m === "MOMO") {
    const net = String(d.network || "").toUpperCase();
    if (!["MTN", "ORANGE"].includes(net)) throw new AppError("BAD_NETWORK", "MoMo network must be MTN or ORANGE", 422);
  }
  // Only the method's own fields are stored — a method flip never leaves a
  // stale cheque number under a bank transfer.
  const clean = {};
  for (const k of wanted) clean[k] = String(d[k]).trim();
  if (m === "MOMO") clean.network = String(d.network).toUpperCase();
  return { method: m, details: clean };
}

/**
 * What ONE line claims against its budget line — TTC (12771).
 *
 * TTC because the budget is TTC: `costing.rules.lineTtc` counts the supplier's
 * VAT on a débours as budgeted cash, so a claim that ignored its own VAT would
 * draw down a smaller number than the money it actually takes out of the
 * treasury.
 *
 * ROUNDED PER LINE, to what the currency has, and `computeTotals` adds the same
 * lines: what the voucher prints at its foot is what the budget is charged. The
 * SQL twin of this expression lives in `costing.repo.budgetForCosting`; the two
 * must not drift.
 */
const lineVat = (l, decimals) => percentOf(l.budget_amount, l.vat_percent, decimals);
const lineClaim = (l, decimals) => round2(Number(l.budget_amount || 0) + lineVat(l, decimals));

/**
 * Which budget lines this request would overdraw, and by how much (12771).
 *
 * `ledger` is `costing.repo.budgetForCosting` for the linked costing, whose
 * `remaining` already excludes this request: a DRAFT, SUBMITTED or VALIDATED
 * request commits nothing (only APPROVED and beyond do), so the balance it
 * reports is exactly what is left for this request to claim.
 *
 * Claims are TOTALLED PER BUDGET LINE FIRST. One request can legitimately carry
 * two lines against the same budget line — a partial claim plus a top-up typed
 * later — and checking them one at a time would pass each while the pair
 * overdraws.
 *
 * Pure: the caller decides what a breach means. At submission it demands a
 * written reason; at approval it is a refusal (owner decision Q3).
 */
function budgetBreaches(lines, ledger, decimals) {
  const byLine = new Map(ledger.map((r) => [r.costing_line_id, r]));
  const claimed = new Map();
  for (const l of lines) {
    if (!l.costing_line_id) continue;
    claimed.set(l.costing_line_id, round2((claimed.get(l.costing_line_id) || 0) + lineClaim(l, decimals)));
  }
  const breaches = [];
  for (const [costingLineId, claim] of claimed) {
    const row = byLine.get(costingLineId);
    // A claim against a budget line that is no longer on the sheet is the
    // hardest breach there is: nothing is left, because there is nothing.
    const remaining = row ? round2(Number(row.remaining || 0)) : 0;
    if (claim > remaining) {
      breaches.push({
        costing_line_id: costingLineId,
        label: row ? row.label : null,
        claim,
        remaining,
        excess: round2(claim - remaining),
      });
    }
  }
  return breaches;
}

/**
 * Split what was ACTUALLY paid across the lines of a request being settled
 * short (12771) — CLOSE_BALANCE's arithmetic.
 *
 * Instalments are paid against the request, not against its lines (owner
 * decision Q15), so there is no recorded per-line truth to use; pro-rata by
 * claim is the only honest derivation, and `settled_amount` records it so the
 * budget ledger stops counting money that will never move.
 *
 * THE LAST LINE ABSORBS THE REMAINDER, so the parts sum to the whole exactly.
 * Distributing rounding evenly would leave the ledger a sub-unit away from the
 * cash actually issued, and a budget that disagrees with the treasury by any
 * amount is a budget people stop trusting.
 *
 * `decimals` is the request currency's (`decimalsSettling` for one from before
 * whole francs): a share, like any amount, has only what its currency has.
 */
function apportionSettlement(lines, paidTotal, decimals) {
  const claims = lines.map((l) => lineClaim(l, decimals));
  const total = round2(claims.reduce((a, b) => a + b, 0));
  const paid = round2(Number(paidTotal || 0));
  if (!(total > 0)) return lines.map(() => 0);
  if (paid >= total) return claims;

  return squareUp(claims.map((c) => round((c * paid) / total, decimals)), paid);
}

/**
 * Bring rounded shares to exactly `total`. The last line that has something
 * takes the difference, so it never lands on a line that claimed nothing; what
 * would push that line below zero goes on to the one before it.
 */
function squareUp(shares, total) {
  const out = shares.map((s) => Math.max(0, s));
  let drift = round2(total - out.reduce((a, b) => a + b, 0));
  for (let i = out.length - 1; i >= 0 && drift !== 0; i -= 1) {
    if (!(out[i] > 0)) continue;
    const next = Math.max(0, round2(out[i] + drift));
    drift = round2(drift - (next - out[i]));
    out[i] = next;
  }
  return out;
}

/**
 * What ONE payment gives each line: its share of all that is now paid, less its
 * share of what was paid before (`was`). Shared by itself, each payment rounds
 * every line again, and a loan repaid in parts ends a franc away from its
 * principal and is never settled.
 */
function paymentShares(lines, { before = 0, pay, decimals }) {
  const paidBefore = Number(before || 0);
  const was = apportionSettlement(lines, paidBefore, decimals);
  const now = apportionSettlement(lines, round2(paidBefore + Number(pay)), decimals);
  return { was, shares: squareUp(now.map((n, i) => round2(n - was[i])), round2(pay)) };
}

/**
 * The ledger as a request-shaped summary — what a validator and an approver
 * need to see before they act (owner decision Q20).
 *
 * Finance validates against the budget, so the question "is this file budgeted
 * for, and is this request inside it?" has to be answerable without leaving the
 * screen. Pure, so the same numbers can be rendered on the worksheet, printed
 * on the voucher and asserted in a test.
 *
 * `invoiced`: what suppliers already invoiced in Payables on these lines. It is
 * not left to ask for here (INV-61), and no amendment of the costing frees it:
 * it lowers what is available, and is no breach.
 */
function budgetControl({ lines = [], ledger = [], invoiced = [], costing = null, decimals }) {
  const breaches = budgetBreaches(lines, ledger, decimals);
  const claimed = round2(lines.reduce((s, l) => s + lineClaim(l, decimals), 0));
  const budgetTotal = round2(ledger.reduce((s, r) => s + Number(r.budget || 0), 0));
  const committed = round2(ledger.reduce((s, r) => s + Number(r.committed || 0), 0));
  const remaining = round2(budgetTotal - committed - invoiced.reduce((s, l) => s + l.amount, 0));
  return {
    costing_id: costing ? costing.costing_id : null,
    costing_doc_number: costing ? costing.doc_number || null : null,
    costing_status: costing ? costing.status : null,
    budget_total: budgetTotal,
    committed_elsewhere: committed,
    invoiced,
    remaining_before: remaining,
    claimed_here: claimed,
    remaining_after: round2(remaining - claimed),
    // The two refusals a request can carry, named so a screen can render them
    // without re-deriving the rules.
    unbudgeted_line_count: lines.filter((l) => !l.costing_line_id).length,
    breaches,
    is_over_budget: breaches.length > 0,
  };
}

/**
 * Which transitions leave a SIGNATURE on the voucher, and what it says (12773,
 * owner decisions Q12 and Q20).
 *
 * Three signatories: the requestor, the approving authority and the disbursing
 * authority. The disbursing seal is applied by `disburse`, not by a status
 * change, so it is not in this map — a request can move to DISBURSED only by
 * money actually leaving, and the seal belongs to that act.
 *
 * VALIDATED IS ABSENT ON PURPOSE. The owner's rule: *"validating is just a
 * visa. No official signature."* Finance checks the funds and the budget
 * against the control block; it does not commit the company to anything, and a
 * fourth seal would misdescribe who decided.
 *
 * It lives with the lifecycle rather than in the service because adding a key
 * here is a one-line change that puts another signature on every voucher this
 * tenant ever prints, and that deserves to sit next to the states it names —
 * and to be pinned by a test that does not need a database.
 *
 * The values are `signature_reason` codes (10772, 12773), so a tenant renames
 * the wording on its Signatures settings screen without touching this file.
 */
const TRANSITION_SEAL = {
  SUBMITTED: "REQUESTED",
  APPROVED: "APPROVED_PAYMENT",
};

/** The reason the disbursing authority's seal carries, on the voucher's first
 *  instalment and on every receipt. */
const DISBURSE_SEAL = "DISBURSED";
/** The reason the person taking the cash signs their receipt under (Q13). */
const RECEIPT_SEAL = "CASH_RECEIVED";

/**
 * The lifecycle, in words a person reads (12773).
 *
 * A PAIR, never a pre-joined bilingual string — the transit order's lesson,
 * which the costing sheet already follows: a projection that joins the two
 * halves leaves `cfg.language` nothing to decide, so a document configured
 * `fr` prints the English half too.
 *
 * It lives with the RULES rather than with the document because the voucher and
 * the screen must call the same state the same thing. The English half is
 * word-for-word `client/src/features/costing/cash-request-model.ts`'s
 * STATUS_LABEL, deliberately: a request the register calls "Part paid" must not
 * print "Partially disbursed" on the paper the same person signs.
 */
const STATUS_WORDS = {
  DRAFT: { fr: "Brouillon", en: "Draft" },
  SUBMITTED: { fr: "À valider", en: "To validate" },
  VALIDATED: { fr: "À approuver", en: "To approve" },
  APPROVED: { fr: "À décaisser", en: "To disburse" },
  PARTIALLY_DISBURSED: { fr: "Partiellement payée", en: "Part paid" },
  DISBURSED: { fr: "Décaissée", en: "Disbursed" },
  CLOSED_SHORT: { fr: "Soldée à moindre montant", en: "Settled short" },
  JUSTIFIED: { fr: "Justifiée", en: "Justified" },
  REJECTED: { fr: "Rejetée", en: "Rejected" },
};
const statusWords = (status) => STATUS_WORDS[String(status || "").toUpperCase()]
  || { fr: String(status || ""), en: String(status || "") };

/* ═════════════════ THE ONE EXIT FOR MONEY (15530, TRX-30 to TRX-37) ═════════
 *
 * A payment request is the only way money leaves a tenant
 * (BUILD_CONVENTIONS §1.1). Everything that used to pay on its own (a supplier
 * invoice, a payroll run, a loan instalment, a tax return...) now ASKS, with a
 * request whose `source_kind` names what asked and whose `source_id` points
 * back at it.
 */

/** What can ask for money (TRX-30). Held here, not in a CHECK (13791). */
const SOURCE_KINDS = [
  "MANUAL_OPS", "MANUAL_ADMIN", "SUPPLIER_INVOICE", "PURCHASE_ORDER", "PAYROLL", "SALARY_ADVANCE",
  "LOAN_REPAYMENT", "LOAN_ADVANCE", "LOAN_FEE", "TAX", "CLIENT_REFUND", "DEPOSIT_REFUND", "ASSET_PURCHASE", "BANK_CHARGE",
  // What a treasury finds it has lost (15550): the bank's fee on a transfer or
  // a shortfall counted when it arrives (TREASURY_TRANSFER), and a cash box
  // counted short (CASH_COUNT). Both recorded after the fact, as BANK_CHARGE is.
  "TREASURY_TRANSFER", "CASH_COUNT",
];
/** The two a person types by hand; every other kind is raised by its source. */
const MANUAL_KINDS = ["MANUAL_OPS", "MANUAL_ADMIN"];

function assertSourceKind(kind) {
  const k = String(kind || "").toUpperCase();
  if (!SOURCE_KINDS.includes(k)) {
    throw new AppError("BAD_SOURCE_KIND", `A payment request's source must be one of ${SOURCE_KINDS.join(", ")}`, 422);
  }
  return k;
}

/** A manual request follows its category: OPS needs a file, OVH is administrative. */
const sourceKindForCategory = (category) => (String(category || "OPS").toUpperCase() === "OVH" ? "MANUAL_ADMIN" : "MANUAL_OPS");

/**
 * TRX-31's default for the cash-advance flag.
 *
 * Set for a manual request: money handed to a member of staff who comes back
 * with receipts. Clear for every request raised by a source, which already
 * knows what is being paid (a supplier's invoice, a payroll, a loan), so the
 * money is spent the day it leaves.
 */
const defaultCashAdvance = (sourceKind) => MANUAL_KINDS.includes(String(sourceKind || "").toUpperCase());

/**
 * Finance may change the flag "before approval, never after" (TRX-31): once
 * approved, the approver has agreed to a specific posting.
 */
const CASH_ADVANCE_EDITABLE = ["DRAFT", "SUBMITTED", "VALIDATED"];
function assertCashAdvanceEditable(status) {
  if (!CASH_ADVANCE_EDITABLE.includes(status)) {
    throw new AppError("CASH_ADVANCE_LOCKED", "Whether this is a cash advance is fixed once the request is approved", 422);
  }
}

/** Money has left on the request, in part or in full: from here a receipt is owed. */
const PAID_STATUSES = ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED"];

/**
 * The Finance queue's stage tabs (TRX-37). `advances` is the money that left
 * as a cash advance and still waits on receipts.
 */
const STAGES = {
  "to-validate": { statuses: ["SUBMITTED"] },
  "to-approve": { statuses: ["VALIDATED"] },
  "to-disburse": { statuses: ["APPROVED", "PARTIALLY_DISBURSED"] },
  advances: { statuses: ["PARTIALLY_DISBURSED", "DISBURSED", "CLOSED_SHORT"], cashAdvance: true },
  // 15570: a justification the requester submitted, waiting for Finance.
  "to-check": { statuses: ["DISBURSED", "CLOSED_SHORT"], submitted: true },
};

/**
 * The journal lines of a DIRECT payment (is_cash_advance clear): each request
 * line's share of this instalment debits that line's settled account, and the
 * paying account is credited with the whole (§2.2).
 *
 * `accounts[i]` is the settled account of `lines[i]` (resolved by the service,
 * which knows the dictionary and the settings). A line carrying VAT puts it on
 * `vatAccounts[i]`, the account its charge names (shared/finance/input-vat), so
 * a supplier paid against a taxed invoice recovers it. A débours line (4731)
 * carries the file and never VAT (KB §23.4, §23.5).
 *
 * `before` is what earlier instalments paid: line by line and VAT included, the
 * instalments of a request add up to it.
 *
 * `money` is the movement when a currency other than the franc is in it
 * (`fx.exchange`), and `booked` what the books already hold of the debt it
 * settles (`legFrancs`).
 *
 * Pure, so a test can pin every row of §2.2 without a database.
 */
function directPaymentLines({
  lines = [], accounts = [], before = 0, pay, creditAccount, dossierId = null, vatAccounts = [], disbursementAccount = null, decimals,
  money = null, booked = null, fxAccounts = null,
}) {
  if (!creditAccount) throw new AppError("NO_PAYING_ACCOUNT", "The paying account has no ledger account", 422);
  const { was, shares } = paymentShares(lines, { before, pay, decimals });
  const out = [];
  lines.forEach((l, i) => {
    const share = round2(shares[i] || 0);
    if (!(share > 0)) return;
    const account = accounts[i];
    if (!account) {
      throw new AppError("LINE_ACCOUNT_REQUIRED", `Line "${l.label || i + 1}" has no account to settle. Pick one on the line before disbursing.`, 422, { line_no: i + 1 });
    }
    const debours = l.is_disbursement === true || (disbursementAccount && account === disbursementAccount);
    const base = {
      account_code: account, credit: 0,
      // The file is the analytical tag on every line of an operations payment,
      // and 4731 refuses a line without one (requires_analytic, KB §23.10).
      dossier_id: l.dossier_id || dossierId || null,
      dictionary_item_id: l.dictionary_item_id || null,
      is_disbursement: debours,
    };
    const vat = Number(l.vat_percent || 0);
    if (!debours && vat > 0 && vatAccounts[i]) {
      const netOf = (gross) => round(gross / (1 + vat / 100), decimals);
      const net = round2(netOf(round2(was[i] + share)) - netOf(was[i]));
      if (net > 0) out.push({ ...base, debit: net });
      if (round2(share - net) > 0) out.push({ account_code: vatAccounts[i], debit: round2(share - net), credit: 0 });
    } else {
      out.push({ ...base, debit: share });
    }
  });
  const moved = money || { currency: fx.BASE, account_currency: fx.BASE, account_amount: round2(pay) };
  const francs = fx.isBase(moved.currency) ? null : legFrancs(out, { worth: moved.worth, booked, decimals: moved.base_decimals });
  return fx.movement({ lines: out, francs, money: moved, accountCode: creditAccount, accounts: fxAccounts });
}

/**
 * The account a person names on a line can take the entry its payment writes
 * (E2E-120). `found` is that account in the chart, if it is there.
 *
 * The ledger refuses the same things (assert_line_valid, KB §23.3 to §23.10),
 * but on the day the money moves, on a request nobody can change any more.
 */
function assertAccountUsable({ label, account, found = null, isDisbursement = false, hasFile = false, lineNo = null }) {
  const at = lineNo ? { line_no: lineNo } : null;
  if (!found) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Line "${label}": account ${account} is not in your chart of accounts. Choose another account.`, 422, at);
  }
  if (!found.is_postable) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Line "${label}": account ${account} is a heading, so nothing can be recorded on it. Choose an account under it.`, 422, at);
  }
  if (found.is_active === false) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Line "${label}": account ${account} is no longer in use. Choose another account.`, 422, at);
  }
  if (isDisbursement && [6, 7].includes(Number(found.class))) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Line "${label}" is a disbursement. It cannot be recorded on account ${account}, which holds our own costs and income.`, 422, at);
  }
  if (found.requires_analytic && !hasFile) {
    throw new AppError("ACCOUNT_NOT_POSTABLE", `Line "${label}": account ${account} is followed file by file, and this request names no operations file. Choose another account, or the file.`, 422, at);
  }
}

/**
 * What each leg of a payment in another currency is worth in francs (E2E-95).
 * New spending takes its share of what was really paid for it. A debt the books
 * already hold leaves them at the francs it was booked at, whatever the day's
 * rate, so the supplier's or the lender's account closes at zero.
 */
function legFrancs(legs, { worth, booked, decimals }) {
  const parts = fx.spread(legs.map((l) => l.debit), worth, decimals);
  let paid = booked ? booked.paid : 0;
  return legs.map((l, i) => {
    if (!booked || l.account_code !== booked.account_code) return parts[i];
    const francs = fx.closing(booked, { before: paid, now: l.debit, decimals });
    paid = round2(paid + l.debit);
    return francs;
  });
}

/**
 * What a request's lines were spent on, over the advances that paid for them:
 * each instalment of cash is an advance of its own, used up before the next.
 * What is above them all stays on the last, which refuses it.
 */
function overAdvances(lines, opens) {
  const left = lines.map((l) => ({ ...l, amount: round2(Number(l.amount)) }));
  return opens.map((open, i) => {
    let room = i === opens.length - 1 ? Infinity : Number(open);
    const taken = [];
    for (const l of left) {
      const part = Math.min(l.amount, room);
      if (!(part > 0)) continue;
      taken.push({ ...l, amount: part });
      l.amount = round2(l.amount - part);
      room = round2(room - part);
    }
    return taken;
  });
}

module.exports = {
  NEXT, assertTransition, sumField, computeTotals, assertMethod, disbursementState,
  lineClaim, budgetBreaches, apportionSettlement, paymentShares, budgetControl, statusWords,
  TRANSITION_SEAL, DISBURSE_SEAL, RECEIPT_SEAL,
  SOURCE_KINDS, MANUAL_KINDS, assertSourceKind, sourceKindForCategory, defaultCashAdvance,
  CASH_ADVANCE_EDITABLE, assertCashAdvanceEditable, PAID_STATUSES, STAGES, assertAccountUsable, directPaymentLines, overAdvances,
};
