/**
 * Treasury transfers (MOD-82, Transact restructure §2.2 and §7.2): the pure
 * rules. No database here; the service reads, these decide.
 *
 * ── THE POSTINGS ────────────────────────────────────────────────────────────
 *
 * A transfer moves the company's own money between two of its accounts, so it
 * never leaves treasury (class 5). It goes through the transit account 585
 * (Virements de fonds), in two entries, each under 'treasury_transfer:<id>':
 *
 *   sent      Dr 585 / Cr source          the money has left the source
 *   received  Dr target / Cr 585          the money has arrived
 *
 * Between the two, 585 holds what is in transit, and the Accounts board shows
 * it. Across currencies the two legs are booked at their own rates to the base
 * currency, so the base value that reaches the target can differ from the one
 * that left: the difference is an exchange gain (Cr 776) or loss (Dr 676) on
 * the receipt, the one non-class-5 line the ledger's one-exit trigger lets a
 * transfer write (15550).
 *
 * The bank's fee, and any shortfall a custodian counts on receipt, are NOT
 * here: they leave the company, so they leave through payment requests
 * recorded after the fact (BUILD_CONVENTIONS §1.1).
 */
"use strict";

const { treasuryTransfer, rounding: { round } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const round8 = (n) => Math.round(Number(n || 0) * 1e8) / 1e8;

/** Refuse a move the shared table does not allow. */
function assertMove(from, to) {
  if (!treasuryTransfer.canMove(from, to)) {
    throw new AppError("INVALID_TRANSITION", `A ${String(from).toLowerCase().replace("_", " ")} transfer cannot become ${String(to).toLowerCase().replace("_", " ")}`, 409, { from, to });
  }
}

/**
 * What arrives, from what leaves. Same currency: the same amount, rate 1, and
 * a different target amount is refused (money does not change on its way
 * between two accounts in one currency). Different currencies: the target
 * amount or the agreed rate, the other derived. Each in what its own currency
 * has: `decimals(code)`.
 */
function resolveAmounts({ amount, currency, targetCurrency, targetAmount = null, exchangeRate = null, decimals }) {
  const out = round(amount, decimals(currency));
  if (!(out > 0)) throw new AppError("BAD_AMOUNT", "The amount must be more than zero", 422);
  const same = String(currency || "XAF").toUpperCase() === String(targetCurrency || "XAF").toUpperCase();
  if (same) {
    if (targetAmount !== null && targetAmount !== undefined && round(targetAmount, decimals(targetCurrency)) !== out) {
      throw new AppError("SAME_CURRENCY", "Both accounts hold the same currency, so the same amount arrives", 422);
    }
    return { amount: out, target_amount: out, exchange_rate: 1 };
  }
  if (targetAmount !== null && targetAmount !== undefined && Number(targetAmount) > 0) {
    const arrives = round(targetAmount, decimals(targetCurrency));
    return { amount: out, target_amount: arrives, exchange_rate: round8(arrives / out) };
  }
  if (exchangeRate !== null && exchangeRate !== undefined && Number(exchangeRate) > 0) {
    return { amount: out, target_amount: round(out * Number(exchangeRate), decimals(targetCurrency)), exchange_rate: round8(exchangeRate) };
  }
  throw new AppError("RATE_REQUIRED", `The accounts hold ${currency} and ${targetCurrency}. Give the amount that arrives, or the rate agreed with the bank.`, 422);
}

/**
 * What an account's own amount is worth in the base currency, rounded to what
 * that has, and the rate that gives exactly it: the ledger works a line's base
 * value out from its rate, and both sides of the entry must meet.
 */
function valued(amount, rateToBase, decimals) {
  const own = Number(amount);
  const rate = Number(rateToBase || 1);
  if (rate === 1) return { own, base: own, rate };
  const base = round(own * rate, decimals);
  return { own, base, rate: round8(base / own) };
}

/** The send entry: Dr 585 at the base value / Cr the source in its own currency. `decimals` are the base's. */
function sendLegs({ amount, sourceCoa, currency, rateToBase, transitCoa = "585", decimals }) {
  const { own, base, rate } = valued(amount, rateToBase, decimals);
  return [
    { account_code: transitCoa, debit: base, credit: 0, currency: "XAF", fx_rate: 1 },
    { account_code: sourceCoa, debit: 0, credit: own, currency: currency || "XAF", fx_rate: rate },
  ];
}

/**
 * The receipt entry: Dr the target in its own currency / Cr 585 at the base
 * value that was sent, and the difference on the exchange rate.
 */
function receiveLegs({ targetAmount, targetCoa, targetCurrency, rateToBase, transitValue, transitCoa = "585", fxLoss = "676", fxGain = "776", decimals }) {
  const { own, base: arrived, rate } = valued(targetAmount, rateToBase, decimals);
  const sent = round2(transitValue);
  const legs = [
    { account_code: targetCoa, debit: own, credit: 0, currency: targetCurrency || "XAF", fx_rate: rate },
  ];
  const diff = round2(arrived - sent);
  if (diff < -0.005) legs.push({ account_code: fxLoss, debit: -diff, credit: 0, currency: "XAF", fx_rate: 1 });
  legs.push({ account_code: transitCoa, debit: 0, credit: sent, currency: "XAF", fx_rate: 1 });
  if (diff > 0.005) legs.push({ account_code: fxGain, debit: 0, credit: diff, currency: "XAF", fx_rate: 1 });
  return { legs, difference: diff };
}

/**
 * What the source must hold, in its own currency: the amount and the fee,
 * which both leave it (§7.2 Checks, at approval and at send).
 */
function assertFunds({ balance, amount, fee = 0, label = "The source account" }) {
  const need = round2(Number(amount) + Number(fee || 0));
  if (need > round2(balance) + 0.005) {
    throw new AppError(
      "INSUFFICIENT_FUNDS",
      `${label} holds ${round2(balance)}. It cannot send ${need}. Move money into it first, or send less.`,
      422,
      { balance: round2(balance), amount: need },
    );
  }
}

/** A cash box over its float once the money arrives: a warning, never a refusal. */
function floatWarning({ kind, floatLimit, balance, incoming }) {
  if (floatLimit === null || floatLimit === undefined) return null;
  const after = round2(Number(balance) + Number(incoming));
  if (after <= Number(floatLimit) + 0.005) return null;
  return { code: "ABOVE_FLOAT", kind: kind || null, balance_after: after, float_limit: Number(floatLimit) };
}

/**
 * The custodian's count on a cash box receipt. Never more than arrived (a
 * surplus belongs to a cash count of the whole box); short needs a note, and
 * the shortfall leaves through a payment request.
 */
function countOutcome({ targetAmount, counted, note, decimals }) {
  if (counted === null || counted === undefined || counted === "") {
    throw new AppError("COUNT_REQUIRED", "Count the cash that arrived before confirming it", 422);
  }
  const c = round(counted, decimals);
  const expected = round2(targetAmount);
  if (c > expected + 0.005) {
    throw new AppError("COUNT_OVER", `The count (${c}) is more than was sent (${expected}). Count again, or record the surplus in a cash count.`, 422);
  }
  const shortfall = round2(expected - c);
  if (shortfall > 0.005 && !String(note || "").trim()) {
    throw new AppError("SHORTFALL_UNEXPLAINED", `The count is short by ${shortfall}. Say what happened before confirming it.`, 422, { shortfall });
  }
  return { counted: c, shortfall: shortfall > 0.005 ? shortfall : 0 };
}

/** "Send and Receive" in one step is for two bank accounts (§7.2). */
function assertSameDayPair(sourceKind, targetKind) {
  if (sourceKind !== "BANK" || targetKind !== "BANK") {
    throw new AppError("NOT_TWO_BANKS", "Send and Receive in one step is for a transfer between two bank accounts. Send it, then confirm when it arrives.", 422);
  }
}

module.exports = {
  round2, assertMove, resolveAmounts, sendLegs, receiveLegs, assertFunds, floatWarning, countOutcome, assertSameDayPair,
};
