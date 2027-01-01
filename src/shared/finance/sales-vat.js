/**
 * THE VAT WE CHARGE: one definition of the code a line starts with.
 *
 * Two questions, asked in this order:
 *
 *   1. What VAT is this charge sold at? The charge's own sale rule
 *      (`posting_rule`, context `sale`) names it, and the invoice posts that
 *      very code, so the costing and the quotation start from it too.
 *   2. When the charge names none (a line typed by hand, a charge whose rule
 *      says nothing), what does this company charge? The standard rate of the
 *      country it is registered in, or none at all when it is on the franchise
 *      regime or no longer registered.
 *
 * It used to skip the first and answer the second with whichever sales code the
 * database returned first. With the standard rate, the goods rate and the 0%
 * export rate all in force, File Opening started at 0% on one environment and
 * 19.25% on the other (row E2E-10, retest of 22/12/2026).
 *
 * A Finance Law change is a new row of the same code, so a code is always read
 * in the version in force on the day, as posting does (services/accounting/
 * determination.js `effectiveTax`).
 */
"use strict";

const IDENT = /^[a-z_][a-z0-9_]*$/i;
/** Only a parameter ("$3") or today: this is built into SQL. */
const DAY = /^(\$\d+|\(SELECT company_today\(\)\))$/;

/**
 * Joins a dictionary item to the VAT code of its own sale rule.
 * Usage: `FROM dictionary_item di ${saleVatJoin("di", { day: "$3" })}`, then
 * select `${SALE_VAT_COLUMNS}`. NULL when the charge names none.
 */
function saleVatJoin(itemAlias = "di", { day = "(SELECT company_today())", alias = "svat" } = {}) {
  if (!IDENT.test(itemAlias) || !IDENT.test(alias)) throw new Error("saleVatJoin: bad alias");
  if (!DAY.test(day)) throw new Error("saleVatJoin: bad day");
  return `LEFT JOIN LATERAL (
         SELECT tc.tax_code_id, tc.code::text AS code, tc.rate_percent
           FROM posting_rule pr
           JOIN tax_code named ON named.tax_code_id = pr.tax_code_id
           JOIN tax_code tc ON tc.jurisdiction_id = named.jurisdiction_id AND tc.code = named.code
          WHERE pr.dictionary_item_id = ${itemAlias}.dictionary_item_id
            AND pr.applies_context = 'sale'
            AND tc.kind = 'VAT' AND tc.rate_percent IS NOT NULL
            AND tc.effective_from <= ${day}::date
            AND (tc.effective_to IS NULL OR tc.effective_to >= ${day}::date)
          ORDER BY pr.created_at, pr.posting_rule_id
          LIMIT 1
       ) ${alias} ON true`;
}

function saleVatColumns(alias = "svat") {
  if (!IDENT.test(alias)) throw new Error("saleVatColumns: bad alias");
  return `${alias}.tax_code_id AS sale_tax_code_id, ${alias}.code AS sale_tax_code, ${alias}.rate_percent AS sale_tax_rate_percent`;
}

const SALE_VAT_COLUMNS = saleVatColumns("svat");

/**
 * What this company charges when a charge's own rule says nothing.
 *
 *   charged       false when the company is on the franchise regime, or its VAT
 *                 registration has ended: no line of its carries VAT.
 *   tax_code_id   the standard rate in force on the day, or null.
 *
 * A company with no VAT registration on file at all is read as charging VAT:
 * the missing row is a setup screen nobody filled in, and the invoice will
 * charge what the charge's rule says.
 */
async function companySalesVat(client, { entityId = null, onDate = null } = {}) {
  // A sheet priced before anyone named a company is priced for the main one.
  const company = entityId || (await require("../../modules/master/corporate_entity/corporate_entity.repo").mainEntityId(client));
  const { rows } = await client.query(
    `WITH day AS (SELECT COALESCE($2::date, (SELECT company_today())) AS d),
          reg AS (
            SELECT etr.jurisdiction_id, etr.country_code, etr.regime, etr.is_primary, etr.created_at,
                   (etr.is_active AND (etr.deregistered_on IS NULL OR etr.deregistered_on >= day.d)) AS in_force
              FROM entity_tax_registration etr CROSS JOIN day
             WHERE etr.entity_id = $1::uuid AND etr.tax_kind = 'VAT'
          ),
          cur AS (SELECT * FROM reg WHERE in_force ORDER BY is_primary DESC, created_at LIMIT 1),
          place AS (
            SELECT COALESCE(
              (SELECT jurisdiction_id FROM cur),
              (SELECT default_tax_jurisdiction_id FROM corporate_entity WHERE entity_id = $1::uuid),
              (SELECT tj.jurisdiction_id
                 FROM tax_jurisdiction tj
                WHERE tj.is_active
                  AND tj.country_code = COALESCE((SELECT country_code FROM cur),
                                                 (SELECT country_code FROM corporate_entity WHERE entity_id = $1::uuid))
                ORDER BY tj.created_at LIMIT 1)
            ) AS jurisdiction_id
          )
     SELECT (SELECT count(*)::int FROM reg) AS registrations,
            (SELECT count(*)::int FROM cur) AS registered,
            (SELECT regime FROM cur) AS regime,
            std.tax_code_id, std.code, std.rate_percent
       FROM place
       LEFT JOIN LATERAL (
         SELECT tc.tax_code_id, tc.code::text AS code, tc.rate_percent
           FROM tax_code tc CROSS JOIN day
          WHERE tc.kind = 'VAT' AND tc.rate_percent > 0
            AND (tc.applies_to IS NULL OR tc.applies_to = 'sales')
            AND (place.jurisdiction_id IS NULL OR tc.jurisdiction_id = place.jurisdiction_id)
            AND tc.effective_from <= day.d
            AND (tc.effective_to IS NULL OR tc.effective_to >= day.d)
          -- The standard rate is the highest; between two at that rate, the
          -- one for services, which is what we sell.
          ORDER BY tc.rate_percent DESC, (tc.base_rule = 'service_ht') DESC NULLS LAST, tc.code
          LIMIT 1
       ) std ON true`,
    [company, onDate],
  );
  const r = rows[0] || {};
  const regime = r.regime || null;
  const ended = Number(r.registrations) > 0 && !(Number(r.registered) > 0);
  const charged = !ended && String(regime || "").toUpperCase() !== "FRANCHISE";
  return {
    charged,
    regime,
    tax_code_id: charged ? r.tax_code_id || null : null,
    code: charged ? r.code || null : null,
    rate_percent: charged && r.rate_percent !== null && r.rate_percent !== undefined ? Number(r.rate_percent) : null,
  };
}

/**
 * The VAT one charge starts with: its own sale rule's, else the company's
 * standard rate; none on a disbursement (the database refuses it) and none for
 * a company that charges no VAT.
 *
 * @param {object|null} item     a row selected with SALE_VAT_COLUMNS
 * @param {object} company       companySalesVat's answer
 */
function vatOf(item, company) {
  if (!company || !company.charged || (item && item.is_disbursement === true)) return null;
  if (item && item.sale_tax_code_id)
    return { tax_code_id: item.sale_tax_code_id, code: item.sale_tax_code || null, rate_percent: Number(item.sale_tax_rate_percent) };
  return company.tax_code_id ? { tax_code_id: company.tax_code_id, code: company.code, rate_percent: company.rate_percent } : null;
}

module.exports = { saleVatJoin, saleVatColumns, SALE_VAT_COLUMNS, companySalesVat, vatOf };
