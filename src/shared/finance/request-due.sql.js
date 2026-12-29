/**
 * The day a payment request has to be paid by, read from what asked for it: the
 * bill's due date, the order's, the tax return's, or the loan instalment's. The
 * request keeps no date of its own, so one changed on the source is never told
 * two ways. NULL for a request a person typed, and for a source with no day.
 */
"use strict";

const { ident } = require("../db/query-helpers");

const requestDueSql = (alias) => `(CASE ${ident(alias)}.source_kind
  WHEN 'SUPPLIER_INVOICE' THEN (SELECT due_si.due_on FROM supplier_invoice due_si WHERE due_si.supplier_invoice_id = ${alias}.source_id)
  WHEN 'PURCHASE_ORDER' THEN (SELECT due_po.due_on FROM purchase_order due_po WHERE due_po.po_id = ${alias}.source_id)
  WHEN 'TAX' THEN (SELECT due_td.due_on FROM tax_declaration due_td WHERE due_td.tax_declaration_id = ${alias}.source_id)
  WHEN 'LOAN_REPAYMENT' THEN (SELECT MIN(due_dl.due_on) FROM debt_schedule_line due_dl WHERE due_dl.cash_request_id = ${alias}.cash_request_id)
END)::text`;

module.exports = { requestDueSql };
