/**
 * The VAT a line of a quotation or an invoice says, and why a service carries
 * none.
 *
 *   "The invoice keeps the VAT the client accepted. Our own fees start at
 *    19.25%, choosing 0% needs a written reason, and Finance can correct it
 *    before posting." (owner, 23/12/2026; CGI art. 128 and 142)
 *
 * On an INVOICE line `tax_code_id` names the code. Without one, `vat_reason`
 * tells two cases apart (15855):
 *
 *   text, even empty   no VAT was chosen. Empty means the reason is still owed.
 *   NULL               nobody said, as on every line saved before: the charge's
 *                      own sale rule applies, as it always has in the ledger.
 *
 * On a QUOTATION line no code has always meant no VAT.
 *
 * A charge paid for the client never carries ours, so nothing here concerns it.
 */
"use strict";

const { lineMoney } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");
const { companyToday } = require("../../services/documents/numbering.service");
const { saleVatJoin, SALE_VAT_COLUMNS, companySalesVat, vatOf } = require("./sales-vat");

const ids = (values) => [...new Set(values.filter(Boolean).map(String))];

/** What an invoice line says: its code, null when no VAT was chosen, undefined when it says nothing and its charge's rule applies. */
const codeSaid = (l) => l.tax_code_id || (l.vat_reason === null || l.vat_reason === undefined ? undefined : null);

/** A quotation's line as its invoice reads it: no code there is a choice. */
const asChosen = (l) => (l.tax_code_id || l.is_disbursement === true ? l : { ...l, vat_reason: l.vat_reason ?? "" });

/** The rate a stored invoice line (`il`) prints: its own code's (`tc`), else its charge's sale rule's (`svat`, saleVatJoin). */
const LINE_RATE_SQL = "COALESCE(tc.rate_percent, CASE WHEN il.vat_reason IS NULL THEN svat.rate_percent END)";

/**
 * The VAT rules that apply to some lines on a day, read once for all of them.
 * `lines` is every line that will be asked about, the ones they follow too.
 */
async function vatOn(client, lines, { entityId = null, onDate = null } = {}) {
  const day = onDate || (await companyToday(client, entityId));
  const company = await companySalesVat(client, { entityId, onDate: day });
  const { rows: rules } = await client.query(
    `SELECT di.dictionary_item_id, ${SALE_VAT_COLUMNS}
       FROM dictionary_item di ${saleVatJoin("di", { day: "$2" })}
      WHERE di.dictionary_item_id = ANY($1::uuid[])`,
    [ids(lines.map((l) => l.dictionary_item_id)), day],
  );
  // A Finance Law change is a new row of the same code: the one in force that day, as the ledger reads it.
  const { rows: named } = await client.query(
    `SELECT t.tax_code_id AS named_id, COALESCE(eff.tax_code_id, t.tax_code_id) AS tax_code_id,
            COALESCE(eff.rate_percent, t.rate_percent) AS rate_percent
       FROM tax_code t
       LEFT JOIN LATERAL (
         SELECT v.tax_code_id, v.rate_percent
           FROM tax_code v
          WHERE v.jurisdiction_id = t.jurisdiction_id AND v.code = t.code
            AND v.effective_from <= $2::date AND (v.effective_to IS NULL OR v.effective_to >= $2::date)
          ORDER BY v.effective_from DESC LIMIT 1
       ) eff ON true
      WHERE t.tax_code_id = ANY($1::uuid[])`,
    [ids(lines.map((l) => l.tax_code_id)), day],
  );
  const ruleOf = new Map(rules.map((r) => [String(r.dictionary_item_id), r]));
  const rule = (l) => ruleOf.get(String(l.dictionary_item_id)) || null;
  /** What a line starts with: its charge's own VAT, else the company's. */
  const start = (l) => vatOf(rule(l), company);
  // Every code a line can hold once it has said its VAT, under the name it was given and the one in force.
  const codeOf = new Map([
    ...rules.filter((r) => r.sale_tax_code_id).map((r) => ({ tax_code_id: r.sale_tax_code_id, rate_percent: r.sale_tax_rate_percent })),
    ...(company.tax_code_id ? [company] : []), ...named,
  ].flatMap((c) => [[String(c.named_id || c.tax_code_id), c], [String(c.tax_code_id), c]]));
  const code = (l) => (l.tax_code_id ? codeOf.get(String(l.tax_code_id)) || l : null);
  const rateOf = (l) => (l.tax_code_id ? Number(code(l).rate_percent) : null);

  return {
    /**
     * An invoice's lines, each saying its VAT. One that says nothing takes what
     * the paper it follows charged on that charge (`follows`: the quotation the
     * client accepted, the invoice a credit note corrects), else its own.
     */
    said(asked, { follows = [] } = {}) {
      return asked.map((l) => {
        if (l.is_disbursement === true) return { ...l, tax_code_id: null, vat_reason: null };
        const same = (f) => f.is_disbursement !== true && f.dictionary_item_id && String(f.dictionary_item_id) === String(l.dictionary_item_id);
        const from = codeSaid(l) !== undefined ? l : follows.find((f) => same(f) && codeSaid(f) !== undefined) || start(l) || { vat_reason: "" };
        const reason = String(from.vat_reason || "").trim();
        if (!from.tax_code_id) return { ...l, tax_code_id: null, vat_reason: reason };
        return { ...l, tax_code_id: code(from).tax_code_id, vat_reason: rateOf(from) > 0 ? null : reason || null };
      });
    },

    /** The services with no VAT that have not said why yet: `[{ line_no, label }]`. */
    reasonsOwed(asked) {
      const owes = (l) =>
        lineMoney.needsVatReason(l, { rate: rateOf(l), ruled: (rule(l) || {}).sale_tax_rate_percent, charged: company.charged }) &&
        !lineMoney.vatReasonGiven(l.vat_reason);
      return asked.map((l, i) => (owes(l) ? { line_no: i + 1, label: l.label } : null)).filter(Boolean);
    },
  };
}

/** The refusal for services without VAT that do not say why, one sentence for each: French finds them one by one. */
function reasonRequired(owed) {
  const said = owed.map((l) => `Say why there is no VAT on “${l.label}”, in at least 10 characters.`).join(" ");
  return new AppError("VAT_REASON_REQUIRED", said, 422, { lines: owed });
}

module.exports = { vatOn, codeSaid, asChosen, reasonRequired, LINE_RATE_SQL };
