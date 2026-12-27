/**
 * Account-determination engine (KB §22 flow + §8 cookbook).
 *
 * Turns a document's economic lines (each a dictionary_item + amount) into a
 * BALANCED set of journal lines, then (optionally) posts them through the ledger
 * engine (finance/journal_entry.service). Two contexts today:
 *
 *   sale     (final invoice, §8.3): per line -> credit revenue 706/707 (+ output
 *            VAT 4432 from the tax code); débours -> credit 4731, NO VAT; the
 *            client's own account, under 4111, is debited the full total
 *            (HT + VAT + débours).
 *   purchase (supplier invoice, §8.5): per line -> debit expense 6xx (+ recoverable
 *            input VAT 4452); the supplier's own account, under 4011, is
 *            credited the full TTC.
 *
 * `compute` is pure (no DB) so it is unit-testable against the KB worked numbers.
 * Every leg is whole in the document's currency, francs for XAF, and VAT is
 * worked out line by line, so the entry balances to the franc and is the very
 * total the document prints (E2E-83). `resolve` does the DB lookups
 * (posting_rule + the tax_code version effective at the entry date, KB §23.13)
 * and hands the result to compute.
 * `postDocument` resolves then posts one validated entry via the ledger engine.
 * The final authority on balance is still the DB trigger in 0220_ledger.sql.
 */
"use strict";

const { rounding: { percentOf, sumOf } } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");
const { decimalsOf } = require("../../shared/finance/currency-decimals");
const { amountOf } = require("./invoicing.rules");
const journalEntry = require("../../modules/finance/journal_entry/journal_entry.service");

function compute({ context, counterpartAccount, currency = "XAF", decimals, resolvedLines }) {
  if (context !== "sale" && context !== "purchase") {
    throw new AppError("BAD_CONTEXT", "context must be 'sale' or 'purchase'", 422);
  }
  if (!counterpartAccount) throw new AppError("NO_COUNTERPART", "counterpartAccount is required", 422);
  if (!Array.isArray(resolvedLines) || resolvedLines.length === 0) {
    throw new AppError("NO_LINES", "at least one line is required", 422);
  }

  const legs = [];
  const [services, passedOn, taxes] = [[], [], []];

  const push = (account, side, amount, extra = {}) => {
    if (amount <= 0) return;
    legs.push({
      account_code: account,
      debit: side === "debit" ? amount : 0,
      credit: side === "credit" ? amount : 0,
      dossier_id: extra.dossierId || null,
      dictionary_item_id: extra.dictionaryItemId || null,
      is_disbursement: extra.isDisbursement === true,
      tax_code_id: extra.taxCodeId || null,
      currency,
    });
  };

  for (const ln of resolvedLines) {
    const ht = amountOf(ln.amount, decimals);
    if (ht === 0) throw new AppError("ZERO_LINE", "a line amount must be > 0", 422);

    if (context === "sale") {
      if (ln.isDisbursement) {
        if (!ln.creditAccount) throw new AppError("NO_DISBURSEMENT_ACCOUNT", "A disbursement line needs a credit account, for example 4731.", 422);
        push(ln.creditAccount, "credit", ht, { dossierId: ln.dossierId, dictionaryItemId: ln.dictionaryItemId, isDisbursement: true });
        passedOn.push(ht);
      } else {
        if (!ln.creditAccount) throw new AppError("NO_REVENUE_ACCOUNT", "service line needs a revenue account (706/707)", 422);
        push(ln.creditAccount, "credit", ht, { dossierId: ln.dossierId, dictionaryItemId: ln.dictionaryItemId });
        services.push(ht);
        if (ln.taxRate) {
          if (!ln.taxCreditAccount) throw new AppError("NO_VAT_ACCOUNT", "taxed line needs an output-VAT account (4432)", 422);
          const t = percentOf(ht, ln.taxRate, decimals);
          push(ln.taxCreditAccount, "credit", t, { taxCodeId: ln.taxCodeId });
          taxes.push(t);
        }
      }
    } else {
      if (!ln.debitAccount) throw new AppError("NO_EXPENSE_ACCOUNT", "purchase line needs an expense account (6xx)", 422);
      push(ln.debitAccount, "debit", ht, { dossierId: ln.dossierId, dictionaryItemId: ln.dictionaryItemId });
      services.push(ht);
      if (ln.taxRate) {
        if (!ln.taxDebitAccount) throw new AppError("NO_VAT_ACCOUNT", "taxed purchase line needs an input-VAT account (4452)", 422);
        const t = percentOf(ht, ln.taxRate, decimals);
        push(ln.taxDebitAccount, "debit", t, { taxCodeId: ln.taxCodeId });
        taxes.push(t);
      }
    }
  }

  const total = sumOf([...services, ...taxes, ...passedOn], decimals);
  if (context === "sale") {
    legs.unshift({ account_code: counterpartAccount, debit: total, credit: 0, dossier_id: null, dictionary_item_id: null, is_disbursement: false, tax_code_id: null, currency });
  } else {
    legs.push({ account_code: counterpartAccount, debit: 0, credit: total, dossier_id: null, dictionary_item_id: null, is_disbursement: false, tax_code_id: null, currency });
  }

  return {
    lines: legs,
    totals: {
      subtotal_ht: sumOf(services, decimals),
      tax_total: sumOf(taxes, decimals),
      disbursement_total: sumOf(passedOn, decimals),
      total,
    },
  };
}

/** Resolve the tax_code version effective at `date` for the rule's tax code (#23.13). */
async function effectiveTax(client, taxCodeId, date) {
  const base = (await client.query("SELECT code, jurisdiction_id FROM tax_code WHERE tax_code_id = $1", [taxCodeId])).rows[0];
  if (!base) return null;
  const eff = (await client.query(
    "SELECT * FROM tax_code WHERE jurisdiction_id = $1 AND code = $2 AND effective_from <= $3 AND (effective_to IS NULL OR effective_to >= $3) ORDER BY effective_from DESC LIMIT 1",
    [base.jurisdiction_id, base.code, date],
  )).rows[0];
  if (!eff) throw new AppError("NO_EFFECTIVE_TAX", "No tax_code " + base.code + " effective at " + date, 422);
  return eff;
}

const CONTEXT_NAME = { sale: "Sale", purchase: "Purchase", disbursement: "Disbursement" };

/**
 * The refusal for a line with no rule in this context, naming the line as a
 * person knows it (code and name) rather than by its id (services audit FD-01):
 * "No posting_rule for item 3f2a… (sale)" told an accountant nothing they could
 * act on. The id stays in the details for support.
 */
async function noRuleError(client, dictionaryItemId, context) {
  const item = (await client.query(
    "SELECT code::text AS code, COALESCE(NULLIF(label_en, ''), label_fr) AS label FROM dictionary_item WHERE dictionary_item_id = $1",
    [dictionaryItemId],
  )).rows[0];
  const name = item ? [item.code, item.label].filter(Boolean).join(" ") : "A line on this document";
  const ctx = CONTEXT_NAME[context] || context;
  return new AppError(
    "NO_POSTING_RULE",
    `${item ? "Line " : ""}${name} has no ${ctx} rule, so it cannot be posted on this document. Add a ${ctx} rule to it in the Financial Dictionary.`,
    422,
    { dictionary_item_id: dictionaryItemId, context },
  );
}

/** Lines with no charge, as a quotation allows them typed by hand: only a charge says which account a line goes to. */
const withoutCharge = (lines) =>
  lines.map((ln, i) => (ln.dictionary_item_id ? null : { line_no: i + 1, label: String(ln.label || "").trim() })).filter(Boolean);

function noChargeError(lines) {
  // One sentence for each line at fault: French finds them one by one.
  const message = lines
    .map((ln) => (ln.label ? `Pick the charge for “${ln.label}”, or remove that line.` : `Pick the charge for line ${ln.line_no}, or remove that line.`))
    .join(" ");
  return new AppError("LINE_NEEDS_CHARGE", message, 422, { lines });
}

/**
 * DB resolve: economic lines -> resolvedLines -> compute(). Each economic line is
 * { dictionary_item_id, amount, label?, is_disbursement?, dossier_id?, tax_code_id? }.
 *
 * A line that says its VAT keeps it: `tax_code_id` names the code, null means
 * none was chosen. One that does not say (undefined) is taxed by its charge's
 * rule. The paper read the line and the ledger only the rule, so an invoice
 * agreed at 0 % printed no VAT and booked 19.25 %.
 */
async function resolve(client, { context, counterpartAccount, entryDate, currency, lines }) {
  const unnamed = withoutCharge(lines);
  if (unnamed.length) throw noChargeError(unnamed);
  const resolvedLines = [];
  for (const ln of lines) {
    const rule = (await client.query(
      "SELECT * FROM posting_rule WHERE dictionary_item_id = $1 AND applies_context = $2 ORDER BY created_at ASC LIMIT 1",
      [ln.dictionary_item_id, context],
    )).rows[0];
    if (!rule) throw await noRuleError(client, ln.dictionary_item_id, context);

    const item = (await client.query("SELECT is_disbursement FROM dictionary_item WHERE dictionary_item_id = $1", [ln.dictionary_item_id])).rows[0];
    const isDisbursement = typeof ln.is_disbursement === "boolean" ? ln.is_disbursement : (rule.is_disbursement || (item && item.is_disbursement) || false);

    let taxRate = null; let taxDebitAccount = null; let taxCreditAccount = null; let taxCodeId = null;
    const named = ln.tax_code_id === undefined ? rule.tax_code_id : ln.tax_code_id;
    if (named && !isDisbursement) {
      const eff = await effectiveTax(client, named, entryDate);
      if (eff) {
        taxRate = eff.rate_percent;
        taxDebitAccount = eff.posts_debit_account;
        taxCreditAccount = eff.posts_credit_account;
        taxCodeId = eff.tax_code_id;
      }
    }

    resolvedLines.push({
      amount: ln.amount,
      isDisbursement,
      debitAccount: rule.debit_account,
      creditAccount: rule.credit_account,
      taxRate,
      taxDebitAccount,
      taxCreditAccount,
      taxCodeId,
      dossierId: ln.dossier_id,
      dictionaryItemId: ln.dictionary_item_id,
    });
  }
  return compute({ context, counterpartAccount, currency, decimals: await decimalsOf(client, currency), resolvedLines });
}

/**
 * Resolve + post one validated journal entry through the ledger engine. Used by
 * Phase-1 invoicing. Returns { entry, lines, totals }.
 */
async function postDocument(client, opts) {
  const { context, counterpartAccount, entryDate, journalCode, entityId, sourceDocRef, description, currency, lines, actor, ip } = opts;
  const determined = await resolve(client, { context, counterpartAccount, entryDate, currency, lines });
  const posted = await journalEntry.post(client, {
    journalCode,
    entityId,
    entryDate,
    description,
    sourceDocRef,
    source: "SYSTEM_RULE",
    lines: determined.lines,
    actor,
    ip,
  });
  return { ...posted, totals: determined.totals };
}

module.exports = { compute, resolve, withoutCharge, postDocument, effectiveTax };
