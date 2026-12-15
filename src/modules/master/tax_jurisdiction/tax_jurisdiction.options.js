/**
 * The values a tax code's Applies To and Base Rule may take (audit TX-04,
 * decision D6 of 15/12/2026: "pick lists of the values the posting engine
 * reads, with plain names; a value already stored that is not in the list is
 * still shown").
 *
 * WHERE THE LISTS COME FROM. `applies_to` is read by the engine: the sales VAT
 * default (costing.repo.defaultSalesTaxCode, expense_rate.repo) takes only a
 * code whose applies_to is `sales` or empty, so a typo ("sale", "Sales") made a
 * code that is never picked, which is the defect the audit found. The other
 * values, and every `base_rule`, are the vocabulary the seeds ship
 * (9010_seed_tax.sql, 909994_seed_payroll_rav_tdl.sql) and the migration
 * documents (0210_tax.sql); payroll reads its codes by code, not by base rule.
 * A value outside the list would match nothing a reader looks for.
 *
 * The client mirrors these values with their English names in
 * client/src/features/settings/tax-codes.ts; tests/unit/tax-jurisdiction-audit
 * pins that the two lists hold the same values.
 */
"use strict";

const APPLIES_TO = Object.freeze([
  "sales",
  "purchases",
  "income",
  "salary",
  "nonresident",
]);

const BASE_RULE = Object.freeze([
  "service_ht",
  "sale_ht",
  "purchase_ht",
  "taxable_profit",
  "turnover",
  "full_gross",
  "gross",
  "base_salary",
  "capped_750000",
  "taxable_salary",
  "net_taxable",
  "on_irpp",
]);

module.exports = { APPLIES_TO, BASE_RULE };
