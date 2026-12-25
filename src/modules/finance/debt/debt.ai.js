"use strict";
const service = require("./debt.service");
const validator = require("./debt.validator");
module.exports = {
  entity: "debt_engagement", ai_writes: false, module_key: "MOD-53", screens: [],
  reads: [
    { key: "list_debt", service: service.list, permission: { module: "MOD-53", action: "view" }, describe: "List debt engagements." },
    { key: "get_debt", service: service.get, permission: { module: "MOD-53", action: "view" }, describe: "Get a debt engagement with repayments, outstanding principal and its monthly repayment schedule (each instalment PAID, OVERDUE or DUE)." },
    { key: "financing_summary", service: (c) => service.summary(c), permission: { module: "MOD-53", action: "view" }, describe: "Financing's KPIs in the base currency: we_owe (principal left on active loans), owed_to_us (loans the company granted, from the ledger's 27), awaiting_approval (loan repayments asked for and not yet approved: count, amount), next_instalment (the earliest unpaid one across active loans, with lender, date, amount and whether it is overdue)." },
  ],
  writes: [
    { key: "create_debt", service: (c, p, actor) => service.createEngagement(c, { entityId: p.entity_id, dossierId: p.dossier_id, lenderKind: p.lender_kind, lenderName: p.lender_name, principal: p.principal, currency: p.currency, interestRate: p.interest_rate, coaCode: p.coa_code, startedOn: p.started_on, dueOn: p.due_on, actor }), schema: validator.schemas.create, permission: { module: "MOD-53", action: "create" }, confirm: true, describe: "Record a loan/financing engagement." },
    { key: "drawdown_debt", service: (c, p, actor) => service.drawdown(c, { id: p.debt_id, entityId: p.entity_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, treasuryCoa: p.treasury_coa, accountAmount: p.account_amount, actor }), schema: validator.schemas.aiDrawdown, permission: { module: "MOD-53", action: "approve" }, confirm: true, describe: "Post a loan drawdown (by debt id): Dr treasury / Cr 162." },
  ],
};
