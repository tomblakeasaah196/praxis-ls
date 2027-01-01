/**
 * Money in another currency, on its way into the books (E2E-95).
 *
 * The books are in francs. A journal line in euros keeps its euros, its
 * currency and the rate its francs are worked out with (`debit_base` =
 * debit × fx_rate), so an account in euros still reads in euros and every
 * report adds francs (KB §8.14 and §23, rule 12). A payment used to post its
 * 5,000 euros as 5,000 francs.
 *
 * ONE RULE for every path that moves money: payments, cash advances, receipts,
 * client advances, loans, supplier bills and transfers between our accounts.
 *
 *   · the account's line is what the account gained or lost, in its currency;
 *   · what is settled leaves the books at the francs it was booked at, so the
 *     client's, the supplier's or the lender's account closes at zero;
 *   · what is new is worth what was really paid for it;
 *   · the difference between the two sides is a gain (776) or a loss (676).
 *
 * A currency with no rate on the day is refused, never taken as 1.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const currencySvc = require("../../modules/master/currency/currency.service");
const { decimalsOf, decimalsTable } = require("./currency-decimals");
const { dayFirst } = require("../date/day-first");
const { companyToday } = require("../../services/documents/numbering.service");
const { AppError } = require("../../utils/errors");

const BASE = "XAF";
const codeOf = (code) => String(code || BASE).trim().toUpperCase();
const isBase = (code) => codeOf(code) === BASE;

/** What the ledger keeps of a rate, and of a line's francs. */
const round8 = (n) => Math.round(Number(n || 0) * 1e8) / 1e8;
const round2 = (n) => round(n, 2);

/**
 * A currency's rate to the franc on a day, or null when none is known: for a
 * figure that says which currencies it left out. A fixed parity is the law, so
 * no stored rate is read for it.
 */
async function rateOrNull(client, code, date = null) {
  if (isBase(code)) return 1;
  const c = codeOf(code);
  const fixed = currencySvc.parityToXaf(c, null);
  if (fixed !== null) return fixed;
  try {
    const hit = await currencySvc.rateFor(client, { base: c, quote: BASE, date: date || (await companyToday(client)) });
    const r = Number(hit && hit.rate);
    return Number.isFinite(r) && r > 0 ? r : null;
  } catch (err) {
    if (err && err.code === "NO_FX_RATE") return null; // @silent:expected no rate on file for that day; the caller says so or refuses
    throw err;
  }
}

/** The same, for money that moves: no rate is a refusal, or it would be booked at 1. */
async function rateToBase(client, code, onDate = null) {
  const rate = await rateOrNull(client, code, onDate);
  if (rate !== null) return rate;
  const c = codeOf(code);
  const date = onDate || (await companyToday(client));
  throw new AppError("FX_RATE_MISSING", `There is no ${c} rate for ${dayFirst(date)}. Add it in Master Data › Currencies first.`, 422, { currency: c, date });
}

/**
 * Whether nobody has said this currency's rate yet. A draft keeps 1 meanwhile,
 * so 1 is a rate only for a currency that is worth a franc.
 */
const lacksRate = (code, rate) => !isBase(code)
  && currencySvc.parityToXaf(codeOf(code), null) !== 1
  && !(Number(rate) > 0 && Number(rate) !== 1);

const francsAt = async (client, amount, rate) => (rate === 1 ? Number(amount) : round(Number(amount) * rate, await decimalsOf(client, BASE)));

/** What an amount is worth in francs on a day: what an approval limit is compared with. */
async function inFrancs(client, amount, code, date = null) {
  if (amount === null || amount === undefined) return null;
  return francsAt(client, amount, await rateToBase(client, code, date));
}

/** The same for a list or a task, which no missing rate may stop: null, and every approval step then applies. */
async function francsOrNull(client, amount, code, date = null) {
  if (amount === null || amount === undefined) return null;
  const rate = await rateOrNull(client, code, date);
  return rate === null ? null : francsAt(client, amount, rate);
}

/** What an entry put on one account: the amount in its own currency, and its francs. Null when it put nothing there. */
async function bookedOn(client, { entryId, accountCode }) {
  if (!entryId || !accountCode) return null;
  const { rows: [r] } = await client.query(
    `SELECT ABS(SUM(debit - credit)) AS own, ABS(SUM(debit_base - credit_base)) AS base
       FROM journal_line WHERE entry_id = $1 AND account_code = $2`,
    [entryId, accountCode],
  );
  return r && Number(r.own) > 0 ? { own: Number(r.own), base: Number(r.base) } : null;
}

/** The rate that gives an amount those francs. A line too small to be worth one keeps the day's own. */
const rateGiving = (own, base, rate = 1) => (Number(own) > 0 && Number(base) > 0 ? round8(Number(base) / Number(own)) : round8(rate));

/** The francs the ledger works out for an amount at a rate, to the hundredth as it does. */
const ledgerFrancs = (own, rate) => round2(Number(own || 0) * Number(rate || 1));

/**
 * What an amount in its own currency is worth in francs, in whole ones, and the
 * rate that gives exactly them: the ledger works a line's francs out from its
 * rate, and both sides of the entry must meet. (Past a million of the currency
 * the ledger's eight decimals may miss by a hundredth or two; `base` is then
 * what the ledger will have.)
 */
function valued(amount, rateToFrancs, decimals) {
  const own = Number(amount);
  const day = Number(rateToFrancs || 1);
  if (day === 1) return { own, base: own, rate: 1 };
  const rate = rateGiving(own, round(own * day, decimals), day);
  return { own, base: ledgerFrancs(own, rate), rate };
}

/**
 * Share francs over amounts, in proportion and to the last franc: each takes
 * its part of the running total, so they add up to it exactly.
 */
function spread(amounts, total, decimals) {
  const sum = amounts.reduce((a, v) => a + Number(v || 0), 0);
  let seen = 0;
  let given = 0;
  return amounts.map((v) => {
    seen += Number(v || 0);
    const upTo = sum > 0 ? round((Number(total) * seen) / sum, decimals) : 0;
    const part = round2(upTo - given);
    given = upTo;
    return part;
  });
}

/**
 * The francs that leave the books when part of something already booked is
 * settled: its share of all that is settled now, less its share of what was
 * before. The last part takes what is left, so the account closes at zero.
 */
function closing({ own, base }, { before = 0, now, decimals }) {
  if (!(Number(own) > 0)) return 0;
  const upTo = (paid) => (paid >= Number(own) - 0.005 ? Number(base) : round((Number(base) * paid) / Number(own), decimals));
  return round2(upTo(round2(Number(before) + Number(now))) - upTo(round2(before)));
}

/** The amount of a line, on whichever side it is. */
const amountOn = (line) => Number(line.debit || 0) || Number(line.credit || 0);

/** A journal line in its own currency, worth those francs. A line in francs is left as it is. */
function worth(line, { currency, base, rate = 1 }) {
  if (isBase(currency)) return line;
  return { ...line, currency: codeOf(currency), fx_rate: rateGiving(amountOn(line), base, rate) };
}

/** Lines that are all in one currency, sharing `total` francs between them. */
function worthOf(lines, { currency, total, rate = 1, decimals }) {
  if (isBase(currency)) return lines;
  const parts = spread(lines.map(amountOn), total, decimals);
  return lines.map((l, i) => worth(l, { currency, base: parts[i], rate }));
}

/**
 * An entry whose lines are all in one currency, at the day's rate: `amount` is
 * what each of its sides adds up to, so both are worth the same francs. A
 * supplier's bill. In francs it is left as it is.
 */
async function entryAt(client, lines, { currency, amount, date }) {
  if (isBase(currency)) return { lines, rate: 1 };
  const decimals = await decimalsOf(client, BASE);
  const rate = await rateToBase(client, currency, date);
  const total = valued(amount, rate, decimals).base;
  const side = (k) => worthOf(lines.filter((l) => Number(l[k]) > 0), { currency, total, rate, decimals });
  return { lines: [...side("debit"), ...side("credit")], rate };
}

/**
 * The entry, with the exchange difference on its last line when the francs of
 * its two sides differ: a loss when more went out, or less came in, than the
 * books held. Worked out as the ledger does, so it never misses by a hundredth.
 */
function withDifference(lines, { fx_loss: loss, fx_gain: gain }) {
  const sum = (side) => lines.reduce((a, l) => a + ledgerFrancs(l[side], l.fx_rate), 0);
  const diff = round2(sum("credit") - sum("debit"));
  if (diff > 0.005) return [...lines, { account_code: loss, debit: diff, credit: 0 }];
  if (diff < -0.005) return [...lines, { account_code: gain, debit: 0, credit: -diff }];
  return lines;
}

/**
 * Money moving between a document in one currency and an account in another.
 *
 * `amount` is the document's. `accountAmount` is what really left or reached
 * the account when the bank applied its own rate; without it, the day's rate
 * says. Answers:
 *
 *   account_amount   on the account, in its currency
 *   asked            what the document's amount is worth that day, in francs
 *   worth            the francs that moved with the account
 *   base_decimals    of the franc, to share `worth` over several lines
 *
 * The two are one figure unless the bank's rate was not the day's: a cent lost
 * in turning francs into euros is not an exchange difference.
 */
async function exchange(client, { amount, currency, accountCurrency, accountAmount = null, date = null }) {
  const from = codeOf(currency);
  const to = codeOf(accountCurrency);
  const typed = accountAmount === null || accountAmount === undefined || accountAmount === "" ? null : Number(accountAmount);
  const pay = Number(amount);
  if (from === to && typed !== null && round2(typed) !== round2(pay)) {
    throw new AppError("SAME_CURRENCY", `The account is in ${to}, like the amount, so the same amount moves on it`, 422, { currency: to });
  }
  if (from === to && from === BASE) {
    return { amount: pay, currency: from, rate: 1, account_amount: pay, account_currency: to, account_rate: 1, asked: pay, worth: pay };
  }
  const decimals = await decimalsTable(client);
  const rate = await rateToBase(client, from, date);
  const accountRate = from === to ? rate : await rateToBase(client, to, date);
  const asked = valued(pay, rate, decimals(BASE)).base;
  const byRate = from === to ? pay : round(asked / accountRate, decimals(to));
  const moved = typed === null || from === to ? byRate : round(typed, decimals(to));
  if (!(moved > 0)) throw new AppError("BAD_AMOUNT", "The amount must be more than zero", 422);
  return {
    amount: pay, currency: from, rate,
    account_amount: moved, account_currency: to, account_rate: accountRate,
    asked, worth: moved === byRate ? asked : valued(moved, accountRate, decimals(BASE)).base,
    base_decimals: decimals(BASE),
  };
}

/**
 * The entry of one such movement: the document's lines, the account's own line,
 * and the exchange difference. `francs` is what each of the document's lines is
 * worth: what it was booked at when it settles something (`closing`), its share
 * of what was paid when it is new (`spread`). `into` is money coming in, and
 * `tags` what the account's line carries besides (the file it is for).
 *
 * Francs on both sides is the entry it has always been.
 */
function movement({ lines, francs = null, money, accountCode, into = false, tags = {}, accounts }) {
  const legs = isBase(money.currency) ? lines : lines.map((l, i) => worth(l, { currency: money.currency, base: francs[i], rate: money.rate }));
  const own = worth(
    { account_code: accountCode, debit: into ? money.account_amount : 0, credit: into ? 0 : money.account_amount, ...tags },
    { currency: money.account_currency, base: money.worth, rate: money.account_rate },
  );
  const entry = into ? [own, ...legs] : [...legs, own];
  return isBase(money.currency) && isBase(money.account_currency) ? entry : withDifference(entry, accounts);
}

module.exports = {
  BASE, isBase, lacksRate, rateOrNull, rateToBase, inFrancs, francsOrNull, bookedOn,
  valued, rateGiving, ledgerFrancs, spread, closing,
  worth, worthOf, entryAt, withDifference, exchange, movement,
};
