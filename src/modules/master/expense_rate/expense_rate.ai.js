"use strict";
const service = require("./expense_rate.service");
const validator = require("./expense_rate.validator");
// Read when called: the dictionary service requires this module's service.
const dictionary = () => require("../financial_dictionary/financial_dictionary.service");
const { asks, idFrom, withLists, day } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "expense_rate", module_key: "MOD-10", screens: [],
  reads: [
    { key: "list_expense_rates", service: service.list, permission: { module: "MOD-10", action: "view" }, describe: "List expense rate cards." },
    { key: "get_expense_rate", service: service.get, permission: { module: "MOD-10", action: "view" }, describe: "Get an expense rate by id." },
    { key: "get_rate_vat_basis", service: (c, p) => service.vatBasisFor(c, { dictionaryItemId: p.dictionary_item_id, date: p.date }), schema: withLists(validator.schemas.vatBasisQuery, { dictionary_item_id: "list_dictionary_items" }), permission: { module: "MOD-10", action: "view" }, describe: "The VAT rate a dictionary line's VAT-inclusive (TTC) price is divided by to store its HT, and whether \"price includes VAT\" is offered (never on a débours)." },
    { key: "list_rates_to_review_for_vat", service: (c) => service.vatReview(c), permission: { module: "MOD-10", action: "view" }, describe: "Rates in force, entered HT, whose note says the price includes VAT (TTC / VAT inclusive / TVA incluse) — for a person to review. Nothing is changed." },
    { key: "resolve_expense_rate", service: (c, p) => service.resolve(c, { dictionaryItemId: p.dictionary_item_id, date: p.date, rateProviderId: p.rate_provider_id, containerTypeRefId: p.container_type_ref_id }), schema: asks({ dictionary_item_id: idFrom("list_dictionary_items"), date: day("The day it is wanted for, today when left out").optional(), rate_provider_id: idFrom("list_rate_providers").optional(), container_type_ref_id: idFrom("list_expense_rates").optional() }), permission: { module: "MOD-10", action: "view" }, describe: "Resolve the effective rate for an item at a date, optionally scoped to a carrier/authority and container type." },
  ],
  writes: [
    // Through the ONE supersede path (services audit ER-02): the rate in force
    // for the same scope closes the day before, and a rate saved again on its
    // own start day replaces it.
    { key: "create_expense_rate", service: (c, p, actor) => service.create(c, { dictionaryItemId: p.dictionary_item_id, rateProviderId: p.rate_provider_id, containerTypeRefId: p.container_type_ref_id, rate: p.rate, currency: p.currency, effectiveFrom: p.effective_from, effectiveTo: p.effective_to, note: p.note, priceIncludesVat: p.price_includes_vat === true, actor }), schema: validator.schemas.create, permission: { module: "MOD-10", action: "create" }, confirm: true, describe: "Add an effective-dated expense rate, optionally scoped to a carrier/authority and container type. The rate in force for the same scope closes the day before; one saved again on its own start day (today or later) replaces it; refused when a later rate is already set. Currency defaults to the company's base currency. rate is HT unless price_includes_vat is true, in which case it is the TTC price and the HT is stored (TTC ÷ (1 + the line's VAT rate)); never on a débours." },
    // The NOTE only (ER-02): a rate is superseded, never edited.
    { key: "update_expense_rate", service: (c, p, actor) => service.update(c, { id: p.expense_rate_id, patch: { note: p.note }, actor }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-10", action: "edit" }, confirm: true, describe: "Change the note on an expense rate by id. Nothing else on a rate is edited: to change its figure, dates or scope, set a new rate from a date with set_dictionary_rate." },
    // Decision D1: a rate that has not started can be withdrawn.
    { key: "withdraw_expense_rate", service: (c, p, actor) => dictionary().withdrawRate(c, { id: p.dictionary_item_id, rateId: p.expense_rate_id, actor }), schema: validator.schemas.aiWithdraw, permission: { module: "MOD-10", action: "edit" }, confirm: true, describe: "Withdraw an expense rate that has not started yet (its effective_from is after today): it is deleted and the rate it closed is open again. A rate already in force is never withdrawn. Params: dictionary_item_id, expense_rate_id." },
  ],
};
