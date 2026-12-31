"use strict";
const service = require("./financial_statement.service");
const { asks, idFrom, day, word } = require("../../../services/ai/read-facts");
const { withCover, statementFilters } = require("../../../services/ai/figures-cover");

// Whose books and which days, as the page's own filters have them. With neither,
// every company together and every date in the books, and `covers` says so.
const books = {
  entity_id: idFrom("list_entities").optional(),
  from: day("The first day").optional(),
  to: day("The last day").optional(),
};
const ofTheBooks = asks(books);
const ofOneAccount = asks({ account_code: word("The account's code", { from: "list_accounts" }), ...books });

module.exports = {
  entity: "financial_statement",
  module_key: "MOD-59",
  screens: [],
  reads: [
    { key: "get_trial_balance", service: withCover(service.trialBalance), schema: ofTheBooks, permission: { module: "MOD-59", action: "view" }, describe: "Trial balance from the validated GL (per-account Σdebit/Σcredit), of one company or of all of them, between two days. covers says whose and which." },
    { key: "get_income_statement", service: withCover(service.compteDeResultat), schema: ofTheBooks, permission: { module: "MOD-59", action: "view" }, describe: "Compte de résultat (income statement, the profit or loss, bénéfice ou perte): charges (6), produits (7), result, of one company or of all of them, between two days. covers says whose and which. KB §12." },
    { key: "get_balance_sheet", service: withCover(service.bilan), schema: ofTheBooks, permission: { module: "MOD-59", action: "view" }, describe: "Bilan: active vs passif (classes 1-5) incl. period result, of one company or of all of them, up to a day. covers says whose and which. KB §12." },
    { key: "get_grand_livre", service: withCover(service.grandLivre, (p) => ({ accountCode: p.account_code, ...statementFilters(p) })), schema: ofOneAccount, permission: { module: "MOD-59", action: "view" }, describe: "Grand livre: one account's validated movements with their running balance, of one company or of all of them, between two days. covers says whose and which." },
    { key: "get_cash_flow", service: withCover(service.cashFlow), schema: ofTheBooks, permission: { module: "MOD-59", action: "view" }, describe: "Cash-flow summary (TAFIRE foundation): opening/closing cash, net change, of one company or of all of them, between two days. covers says whose and which." },
  ],
  writes: [],
};
