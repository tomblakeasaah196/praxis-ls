/**
 * What a loan writes in the books (BIL-11).
 *
 *   received   Dr our account (what came in), Dr the fees and the interest the
 *              bank kept back / Cr the lender, for the whole loan
 *   handedOver a lease: Dr the thing / Cr the lessor
 *   opening    a loan from before: Dr the account its balance sits on / Cr the lender
 *   feeKept    a loan we grant, its fee kept back: Dr the borrower / Cr income.
 *              The money itself left by its payment request
 *
 * Money never leaves from here: that is a payment request's alone
 * (BUILD_CONVENTIONS §1.1). Every account is checked before it is used, and an
 * amount in another currency is booked at the day's rate (foreign-currency).
 */
"use strict";

const { loan: rules } = require("@praxis/shared");
const accounts = require("./debt.accounts");
const fx = require("../../../shared/finance/foreign-currency");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const journalEntry = require("../journal_entry/journal_entry.service");
const { AppError } = require("../../../utils/errors");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const ref = (id) => "debt_engagement:" + id;
/** An entry that moves no money goes in the general journal, as an invoice's does. */
const GENERAL = "OD";
const treasuryJournal = async (client) => (await require("../../costing/regie/regie.service").policy(client)).journals.issue;

/**
 * The day an entry is dated: its own, or the first open day after it when its
 * month is closed or comes before the books. Null when no month is open.
 */
async function bookingDay(client, { entityId, on }) {
  const shut = await journalEntry.dayNotOpen(client, { entityId, entryDate: on });
  return shut ? shut.first_open : on;
}

async function write(client, { loan, on, journal = GENERAL, description, lines, sourceRef = null, actor }) {
  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: journal, entityId: loan.entity_id, entryDate: on, description,
    sourceDocRef: sourceRef || ref(loan.debt_engagement_id), source: "SYSTEM_RULE", lines, validate: true, actor,
  });
  return entry;
}

const numbered = (loan) => (loan.doc_number ? ` (${loan.doc_number})` : "");

async function received(client, { loan, partyAccount, treasury, on, fees = 0, interest = 0, accountAmount = null, actor = {} }) {
  const kept = [];
  if (fees > 0) kept.push({ account_code: await accounts.usableRole(client, "bank_charges"), debit: fees, credit: 0 });
  if (interest > 0) kept.push({ account_code: await accounts.usableRole(client, rules.facility(loan.facility).interest), debit: interest, credit: 0 });
  const net = rules.moneyReceived(loan.principal, [fees, interest]);
  if (!(net > 0)) throw new AppError("NOTHING_RECEIVED", "What the bank keeps back must be less than the loan.", 422);
  const money = await fx.exchange(client, { amount: net, currency: loan.currency, accountCurrency: treasury.currency, accountAmount, date: on });
  // The loan is owed at the day's rate, to the franc; what is kept back takes what the account did not get.
  const decimals = await decimalsOf(client, fx.BASE);
  const whole = fx.valued(Number(loan.principal), money.rate, decimals).base;
  const keptFrancs = kept.length ? fx.spread(kept.map((k) => k.debit), clean(whole - money.asked), decimals) : [];
  return write(client, {
    loan, on, journal: await treasuryJournal(client), actor,
    description: `Loan received from ${loan.lender_name}${numbered(loan)}`,
    lines: fx.movement({
      lines: [{ account_code: partyAccount, debit: 0, credit: Number(loan.principal) }, ...kept],
      francs: [whole, ...keptFrancs], money, accountCode: treasury.coa_code, into: true, accounts: await financeAccounts(client),
    }),
  });
}

/** Two accounts, one amount in the loan's currency, at the day's rate. */
async function plain(client, { loan, on, debit, credit, amount, description, sourceRef, actor }) {
  const { lines } = await fx.entryAt(client, [
    { account_code: debit, debit: amount, credit: 0 },
    { account_code: credit, debit: 0, credit: amount },
  ], { currency: loan.currency, amount, date: on });
  return write(client, { loan, on, lines, description, sourceRef, actor });
}

const handedOver = (client, { loan, partyAccount, on, actor }) => plain(client, {
  loan, on, actor, debit: loan.counterpart_account, credit: partyAccount, amount: Number(loan.principal),
  description: `Leased from ${loan.lender_name}${numbered(loan)}`,
});

const opening = (client, { loan, partyAccount, on, actor }) => plain(client, {
  loan, on, actor, debit: loan.counterpart_account, credit: partyAccount, amount: Number(loan.principal),
  description: `Owed to ${loan.lender_name} from before${numbered(loan)}`,
});

const feeKept = async (client, { loan, partyAccount, on, amount, actor }) => plain(client, {
  loan, on, actor, amount, debit: partyAccount, credit: await accounts.usableRole(client, "loan_income"),
  description: `Fee kept back on the loan to ${loan.lender_name}${numbered(loan)}`,
});

module.exports = { ref, bookingDay, received, handedOver, opening, feeKept, plain, write };
