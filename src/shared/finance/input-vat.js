/**
 * THE VAT A SUPPLIER CHARGES US: the account it is deducted on, line by line.
 *
 * Each charge says it in its own purchase rule (`posting_rule`, context
 * `purchase`): the tax code named there debits 4453 for transport, 4452 for
 * purchases, and so on (KB §8.4, §8.5). A supplier's bill, a payment and a
 * file's settlement each put the whole of it on one general account, so the
 * VAT on a carrier's bill was deducted as VAT on purchases.
 *
 * Asked in this order: the tax code the line itself names, its charge's
 * purchase rule, then the company's general account for it (`vat_input` in the
 * finance accounts, 4452). A code that is one of ours on a sale answers
 * nothing here: it says what we charge, not what we are charged.
 *
 * A charge paid for the client has none of this. The VAT on it is not ours to
 * deduct: it stays with the charge on 4731, and the client is billed both
 * (KB §8.2, §8.3). The callers settle that before they ask.
 *
 * A Finance Law change is a new row of the same code, so a code is read in the
 * version in force on the day, as posting does (determination `effectiveTax`).
 */
"use strict";

const { accountFor } = require("../config/finance-accounts");

const idsOf = (lines, key) => [...new Set(lines.map((l) => l && l[key]).filter(Boolean).map(String))];

/**
 * @param {object[]} lines   anything with `tax_code_id` and/or `dictionary_item_id`
 * @param {object} [o]
 * @param {string|null} [o.onDate]   the entry's day; today when it has none yet
 * @returns {Promise<string[]>}      one account per line, in the lines' order
 */
async function inputVatAccounts(client, lines, { onDate = null } = {}) {
  const general = await accountFor(client, "vat_input");
  const codes = idsOf(lines, "tax_code_id");
  const charges = idsOf(lines, "dictionary_item_id");
  if (!codes.length && !charges.length) return lines.map(() => general);
  const { rows } = await client.query(
    `WITH named AS (
       SELECT 'code' AS via, tc.tax_code_id AS id, tc.tax_code_id FROM tax_code tc WHERE tc.tax_code_id = ANY($1::uuid[])
       UNION ALL
       SELECT 'charge', rule.dictionary_item_id, rule.tax_code_id
         FROM (SELECT DISTINCT ON (pr.dictionary_item_id) pr.dictionary_item_id, pr.tax_code_id
                 FROM posting_rule pr
                WHERE pr.dictionary_item_id = ANY($2::uuid[]) AND pr.applies_context = 'purchase'
                ORDER BY pr.dictionary_item_id, pr.created_at) rule
     )
     SELECT named.via, named.id::text AS id, COALESCE(in_force.posts_debit_account, tc.posts_debit_account) AS account
       FROM named
       JOIN tax_code tc ON tc.tax_code_id = named.tax_code_id
       LEFT JOIN LATERAL (
         SELECT v.posts_debit_account
           FROM tax_code v
          WHERE v.jurisdiction_id = tc.jurisdiction_id AND v.code = tc.code
            AND v.effective_from <= COALESCE($3::date, CURRENT_DATE)
            AND (v.effective_to IS NULL OR v.effective_to >= COALESCE($3::date, CURRENT_DATE))
          ORDER BY v.effective_from DESC
          LIMIT 1
       ) in_force ON true
      WHERE tc.kind = 'VAT' AND tc.applies_to IS DISTINCT FROM 'sales'`,
    [codes, charges, onDate],
  );
  const found = new Map(rows.filter((r) => r.account).map((r) => [`${r.via}:${r.id}`, r.account]));
  return lines.map((l) =>
    (l && l.tax_code_id && found.get(`code:${l.tax_code_id}`))
    || (l && l.dictionary_item_id && found.get(`charge:${l.dictionary_item_id}`))
    || general);
}

module.exports = { inputVatAccounts };
