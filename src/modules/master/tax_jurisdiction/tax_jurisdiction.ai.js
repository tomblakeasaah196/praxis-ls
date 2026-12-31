"use strict";
const service = require("./tax_jurisdiction.service");
const validator = require("./tax_jurisdiction.validator");
const { asks, idFrom, day, word } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "tax_jurisdiction", module_key: "MOD-07", screens: [],
  reads: [
    { key: "list_tax_jurisdictions", service: service.list, permission: { module: "MOD-07", action: "view" }, describe: "List tax jurisdictions." },
    { key: "get_tax_jurisdiction", service: service.get, permission: { module: "MOD-07", action: "view" }, describe: "Get a jurisdiction with its tax codes." },
    { key: "list_tax_codes", service: (c, p) => service.listCodes(c, p.jurisdiction_id), schema: asks({ jurisdiction_id: idFrom("list_tax_jurisdictions") }), permission: { module: "MOD-07", action: "view" }, describe: "List tax codes under a jurisdiction." },
    { key: "effective_tax_code", service: (c, p) => service.effectiveCode(c, { jurisdictionId: p.jurisdiction_id, code: p.code, date: p.date || null }), schema: asks({ jurisdiction_id: idFrom("list_tax_jurisdictions"), code: word("The tax code", { from: "list_tax_codes" }), date: day("The day it is wanted for, today when left out").optional() }), permission: { module: "MOD-07", action: "view" }, describe: "Resolve the tax code effective at a date." },
  ],
  writes: [
    { key: "create_tax_jurisdiction", service: (c, p, actor) => service.createJurisdiction(c, { countryCode: p.country_code, name: p.name, currency: p.currency, actor }), schema: validator.schemas.create, permission: { module: "MOD-07", action: "create" }, confirm: true, describe: "Create a tax jurisdiction." },
    { key: "update_tax_jurisdiction", service: (c, p, actor) => service.updateJurisdiction(c, { id: p.jurisdiction_id, patch: { name: p.name, currency: p.currency, country_code: p.country_code }, actor }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-07", action: "edit" }, confirm: true, describe: "Rename a tax jurisdiction or change its currency." },
    { key: "add_tax_code", service: (c, p, actor) => service.addCode(c, { jurisdictionId: p.jurisdiction_id, code: p.code, kind: p.kind, ratePercent: p.rate_percent, baseRule: p.base_rule, appliesTo: p.applies_to, recoverable: p.recoverable, postsDebitAccount: p.posts_debit_account, postsCreditAccount: p.posts_credit_account, brackets: p.brackets, effectiveFrom: p.effective_from, effectiveTo: p.effective_to, legalReference: p.legal_reference, actor }), schema: validator.schemas.aiAddCode, permission: { module: "MOD-07", action: "create" }, confirm: true, describe: "Add an effective-dated tax code (TVA/WHT/IS/min)." },
    { key: "withdraw_tax_code_version", service: (c, p, actor) => service.withdrawVersion(c, { jurisdictionId: p.jurisdiction_id, taxCodeId: p.tax_code_id, actor }), schema: validator.schemas.aiWithdrawCode, permission: { module: "MOD-07", action: "edit" }, confirm: true, describe: "Withdraw a tax code version that has not started yet; the version before it runs on again." },
  ],
};
