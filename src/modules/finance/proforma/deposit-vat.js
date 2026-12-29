/**
 * The VAT in a client's deposit (BIL-03, KB §8.1).
 *
 * A deposit pays the disbursements of its file first, which carry no VAT, then
 * our services with theirs, and the VAT on a service is due the day the money
 * for it arrives. What the file bills is what its accepted quotation says, less
 * what its invoices already charge. The final invoice charges its whole VAT and
 * takes off the part declared with the deposits it deducts.
 *
 * Only for a company that turned it on (corporate_entity.deposit_vat, 15975).
 * Off, a deposit is booked whole on the client's advance account, as it always
 * was. A deposit keeps what was counted on it, whatever the setting says later.
 */
"use strict";

const { lineMoney, rounding: { round, percentOf } } = require("@praxis/shared");
const repo = require("./proforma.repo");
const invoices = require("../final_invoice/final_invoice.repo");
const { coverOf, vatBetween, serviceGone } = require("../../../services/accounting/invoicing.rules");
const { effectiveTax } = require("../../../services/accounting/determination");
const { linesInFrancs } = require("../../../shared/finance/quotation-in-francs");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");
const { QUOTATION_NEEDED, RATE_NEEDED } = require("./proforma.rules");

const refused = (code, message) => new AppError(code, message, 422, { dossier_id: [message] });

/** The disbursements and the services of an accepted quotation, in francs, each service under its VAT code on that day. */
async function quotedOn(client, quotation, onDate, decimals) {
  const lines = await linesInFrancs(client, quotation, await invoices.quotationLinesFor(client, quotation.quotation_id));
  if (!lines) throw refused("QUOTATION_NO_RATE", RATE_NEEDED);
  const services = new Map();
  let disbursement = 0;
  for (const line of lines) {
    const amount = lineMoney.lineAmount(line, decimals);
    if (line.is_disbursement === true) {
      disbursement += amount;
      continue;
    }
    // A quotation's line with no code has no VAT: that was chosen (shared/finance/line-vat).
    const tax = line.tax_code_id ? await effectiveTax(client, line.tax_code_id, onDate) : null;
    const vat = tax ? percentOf(amount, tax.rate_percent, decimals) : 0;
    if (vat > 0 && !tax.posts_credit_account) throw new AppError("NO_VAT_ACCOUNT", `The VAT code ${tax.code} has no account for the VAT it collects. Give it one, then record the deposit.`, 422);
    const code = vat > 0 ? { tax_code_id: tax.tax_code_id, account_code: tax.posts_credit_account } : { tax_code_id: null, account_code: null };
    const same = services.get(code.tax_code_id) || { ...code, ttc: 0, vat: 0 };
    services.set(code.tax_code_id, { ...same, ttc: round(same.ttc + amount + vat, decimals), vat: round(same.vat + vat, decimals) });
  }
  return { disbursement: round(disbursement, decimals), services: [...services.values()] };
}

/**
 * What a deposit of `amount` francs pays for on its file, or null when the
 * company does not count VAT on its deposits. `forUpdate` holds the quotation,
 * so two deposits recorded together do not both start from the same place.
 */
async function coverFor(client, { entityId, clientId, dossierId, amount, onDate, forUpdate = false }) {
  if (!(await repo.countsDepositVat(client, entityId))) return null;
  const quotation = await invoices.acceptedQuotationFor(client, { dossierId });
  if (!quotation) throw refused("QUOTATION_REQUIRED", QUOTATION_NEEDED);
  if (forUpdate) await repo.holdQuotation(client, quotation.quotation_id);
  return shareOf(client, { quotation, entityId, clientId, dossierId, amount, onDate });
}

/** What `amount` pays for on its quotation, after what was billed, what is held and what was `asked` for before it. */
async function shareOf(client, { quotation, entityId, clientId, dossierId, amount, onDate, asked = [] }) {
  const decimals = await decimalsOf(client);
  const held = await repo.heldOn(client, { clientId, dossierId, entityId });
  for (const { amount: whole, received, disbursement, service } of asked) {
    // What came on it already is held; what is still to come pays for the rest of its own share, disbursements first.
    const toServices = Math.max(round(service - Math.max(received - disbursement, 0), decimals), 0);
    held.service = round(held.service + toServices, decimals);
    held.rest = round(held.rest + whole - received - toServices, decimals);
  }
  return coverOf(amount, {
    quoted: await quotedOn(client, quotation, onDate, decimals),
    billed: await repo.billedOn(client, { dossierId, entityId }),
    held,
  }, decimals);
}

/**
 * What a deposit asked for will pay for, whether or not the company counts VAT
 * on its deposits (`counted` says which): what its paper says before the money.
 * `asked` is what other deposits on the file still wait for. A company that
 * counts it is refused what `coverFor` would refuse when the money comes. For
 * any other this is a line on a paper, so a file that cannot say it (no
 * accepted quotation, no rate) has none: null.
 */
async function foreseen(client, { entityId, clientId, dossierId, amount, onDate, asked = [] }) {
  const counted = await repo.countsDepositVat(client, entityId);
  const quotation = await invoices.acceptedQuotationFor(client, { dossierId });
  if (!quotation) {
    if (counted) throw refused("QUOTATION_REQUIRED", QUOTATION_NEEDED);
    return null;
  }
  try {
    return { ...(await shareOf(client, { quotation, entityId, clientId, dossierId, amount, onDate, asked })), counted };
  } catch (err) {
    if (counted || !(err instanceof AppError)) throw err;
    return null;
  }
}

/** The lines that put a deposit on the client's account and its VAT on the State's. */
const creditLines = (cover, { amount, advanceCoa, dossierId }) => [
  { account_code: advanceCoa, debit: 0, credit: round(amount - (cover ? cover.vat : 0), 2), dossier_id: dossierId },
  ...(cover ? cover.vats : []).map((v) => ({ account_code: v.account_code, debit: 0, credit: v.amount, tax_code_id: v.tax_code_id })),
];

/**
 * The VAT already declared in what an invoice takes off its deposits, on the
 * accounts and under the codes each deposit was booked with. `advances` are the
 * open ones and `allocations` what is taken of each (invoicing.rules.applyAdvances),
 * below zero for what goes back to a deposit (deposit-moves.js).
 * Returns { total, of: Map(advance_id -> [{ account_code, tax_code_id, amount }]) }.
 */
async function declaredIn(client, { advances, allocations }) {
  const decimals = await decimalsOf(client);
  const of = new Map();
  let total = 0;
  for (const { advance_id: id, service_amount: taken } of allocations) {
    const advance = advances.find((a) => a.advance_id === id);
    if (!taken || !(Number(advance.vat_amount) > 0)) continue;
    const from = serviceGone(advance);
    const vats = (await repo.vatOnEntry(client, advance.entry_id)).map((v) => ({
      account_code: v.account_code, tax_code_id: v.tax_code_id,
      amount: vatBetween({ vat: Number(v.amount), whole: Number(advance.service_amount), from, to: from + taken }, decimals),
    }));
    of.set(id, vats.filter((v) => v.amount !== 0));
    total += vats.reduce((n, v) => n + v.amount, 0);
  }
  return { total: round(total, decimals), of };
}

module.exports = { coverFor, foreseen, creditLines, declaredIn };
