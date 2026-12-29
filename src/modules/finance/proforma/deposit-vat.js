/**
 * The VAT in a client's deposit (BIL-03, KB §8.1).
 *
 * A deposit pays the disbursements of its file first, which carry no VAT, then
 * our services with theirs, and the VAT on a service is due the day the money
 * for it arrives. What the file bills is what its accepted quotations say, less
 * what its invoices already charge. The final invoice charges its whole VAT and
 * takes off the part declared with the deposits it deducts.
 *
 * WHICH QUOTATION, when a file has several (INV-44): the one the deposit was
 * asked on, and for that part of it its paper says, whatever other money came
 * before; then the file's others, oldest first. A file with none (storage, small
 * works) says it itself: whoever asks for the deposit or records it says what
 * part of it pays disbursements, and the rest is our services with their VAT.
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
const { companySalesVat } = require("../../../shared/finance/sales-vat");
const { linesInFrancs } = require("../../../shared/finance/quotation-in-francs");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");
const { QUOTATION_NEEDED, RATE_NEEDED, PART_ABOVE } = require("./proforma.rules");

const refused = (code, message, field = "dossier_id") => new AppError(code, message, 422, { [field]: [message] });

/** A VAT code in force on a day, with the account it is collected on: null for one that charges nothing. */
async function vatCode(client, id, onDate) {
  const tax = id ? await effectiveTax(client, id, onDate) : null;
  if (!tax || !(Number(tax.rate_percent) > 0)) return null;
  if (!tax.posts_credit_account) throw new AppError("NO_VAT_ACCOUNT", `The VAT code ${tax.code} has no account for the VAT it collects. Give it one, then record the deposit.`, 422);
  return { tax_code_id: tax.tax_code_id, account_code: tax.posts_credit_account, rate: Number(tax.rate_percent) };
}

/** The disbursements and the services of an accepted quotation, in francs, each service under its VAT code on that day. Null with no rate to say them at. */
async function quotedOn(client, quotation, onDate, decimals) {
  const lines = await linesInFrancs(client, quotation, await invoices.quotationLinesFor(client, quotation.quotation_id));
  if (!lines) return null;
  const services = new Map();
  let disbursement = 0;
  for (const line of lines) {
    const amount = lineMoney.lineAmount(line, decimals);
    if (line.is_disbursement === true) {
      disbursement += amount;
      continue;
    }
    // A quotation's line with no code has no VAT: that was chosen (shared/finance/line-vat).
    const tax = await vatCode(client, line.tax_code_id, onDate);
    const vat = tax ? percentOf(amount, tax.rate, decimals) : 0;
    const code = vat > 0 ? { tax_code_id: tax.tax_code_id, account_code: tax.account_code } : { tax_code_id: null, account_code: null };
    const same = services.get(code.tax_code_id) || { ...code, ttc: 0, vat: 0 };
    services.set(code.tax_code_id, { ...same, ttc: round(same.ttc + amount + vat, decimals), vat: round(same.vat + vat, decimals) });
  }
  return { disbursement: round(disbursement, decimals), services: [...services.values()] };
}

/** What is still to come on a deposit invoice, part by part. What came on it already paid its disbursements first. */
const leftOn = ({ disbursement, service, received }) => ({
  disbursement: Math.max(disbursement - received, 0),
  service: Math.max(service - Math.max(received - disbursement, 0), 0),
});

/**
 * The file's accepted quotations as invoicing.rules.coverOf reads them: the one
 * the deposit is on first, the others oldest first, each with its own invoices
 * and deposits. A paper that names none is on the last one accepted before it
 * was written. `offers` is empty when the client accepted none, and `unrated`
 * says one of the others has no rate to be said in francs at.
 */
async function offersOn(client, { entityId, clientId, dossierId, quotationId, onDate, asked }, decimals) {
  const accepted = await invoices.acceptedQuotations(client, dossierId);
  if (!accepted.length) return { offers: [], unrated: false };
  const named = (id) => accepted.find((q) => q.quotation_id === id);
  const own = named(quotationId) || accepted[0];
  const of = (paper) => named(paper.quotation_id) || accepted.find((q) => q.answered_at && q.answered_at <= paper.at) || accepted[accepted.length - 1];
  const billed = await repo.billedOn(client, { dossierId, entityId });
  // What other deposits still wait for pays for its own part, as the money held does.
  const waiting = asked.map((a) => ({ ...a, ...leftOn(a) })).map((a) => ({ ...a, rest: a.amount - a.received - a.service }));
  const held = [...(await repo.heldOn(client, { clientId, dossierId, entityId })), ...waiting];
  const offers = [];
  let unrated = false;
  for (const quotation of [own, ...accepted.filter((q) => q !== own).reverse()]) {
    const quoted = await quotedOn(client, quotation, onDate, decimals);
    if (!quoted && quotation === own) throw refused("QUOTATION_NO_RATE", RATE_NEEDED);
    if (!quoted) {
      unrated = true;
      continue;
    }
    const sum = (papers, part) => round(papers.filter((x) => of(x) === quotation).reduce((n, x) => n + x[part], 0), decimals);
    offers.push({
      quoted,
      billed: { disbursement: Math.max(sum(billed, "disbursement"), 0), service: Math.max(sum(billed, "service"), 0) },
      held: { service: sum(held, "service"), rest: sum(held, "rest") },
    });
  }
  return { offers, unrated };
}

/**
 * What a deposit pays for on a file with no accepted quotation: the part said to
 * pay disbursements, and our services for the rest, at the company's own VAT.
 */
async function saidFor(client, { entityId, amount, onDate, share, disbursementPart }, decimals) {
  if (disbursementPart !== null && disbursementPart > amount) throw refused("PART_ABOVE_DEPOSIT", PART_ABOVE, "disbursement_part");
  const part = disbursementPart ?? (share && share.disbursement);
  if (part === null || part === undefined) throw refused("QUOTATION_REQUIRED", QUOTATION_NEEDED);
  const disbursement = round(Math.min(part, amount), decimals);
  const service = round(amount - disbursement, decimals);
  const tax = await vatCode(client, (await companySalesVat(client, { entityId, onDate })).tax_code_id, onDate);
  const vat = tax ? round((service * tax.rate) / (100 + tax.rate), decimals) : 0;
  return { disbursement, service, beyond: 0, vat, vats: vat > 0 ? [{ tax_code_id: tax.tax_code_id, account_code: tax.account_code, amount: vat }] : [] };
}

/**
 * What `amount` francs pay for on a file. `quotationId` and `share` are what the
 * deposit invoice they come on says (deposit_invoice.askedFor), `asked` the other
 * deposits the file still waits for.
 */
async function shareOf(client, { entityId, clientId, dossierId, amount, onDate, quotationId = null, share = null, disbursementPart = null, asked = [] }) {
  const decimals = await decimalsOf(client);
  const { offers, unrated } = await offersOn(client, { entityId, clientId, dossierId, quotationId, onDate, asked }, decimals);
  if (!offers.length) return saidFor(client, { entityId, amount, onDate, share, disbursementPart }, decimals);
  const cover = coverOf(amount, { offers, share }, decimals);
  // Beyond the others, it pays for the one nobody can count yet.
  if (cover.beyond > 0 && unrated) throw refused("QUOTATION_NO_RATE", RATE_NEEDED);
  return cover;
}

/**
 * What a deposit pays for on its file, or null when the company does not count
 * VAT on its deposits. The caller holds the file (proforma.repo.holdFile), so two
 * deposits recorded together do not both start from the same place.
 */
const coverFor = async (client, deposit) => ((await repo.countsDepositVat(client, deposit.entityId)) ? shareOf(client, deposit) : null);

/**
 * What a deposit asked for will pay for, whether or not the company counts VAT
 * on its deposits (`counted` says which): what its paper says before the money.
 * A company that counts it is refused what `coverFor` would refuse when the
 * money comes. For any other this is a line on a paper, so a file that cannot
 * say it (no accepted quotation, no rate) has none: null.
 */
async function foreseen(client, deposit) {
  const counted = await repo.countsDepositVat(client, deposit.entityId);
  try {
    return { ...(await shareOf(client, deposit)), counted };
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

module.exports = { coverFor, foreseen, leftOn, creditLines, declaredIn };
