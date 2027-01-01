"use strict";
const service = require("./cost_tracking.service");
const validator = require("./cost_tracking.validator");
const { asks, idFrom, oneOf } = require("../../../services/ai/read-facts");
const { ALLOWED } = require("../../operations/operations_file/operations_file.rules");

// Every file, or the files of one client, one file, one status: the page's own filters.
const ofTheFiles = { dossier_id: idFrom("list_dossiers").optional(), client_id: idFrom("list_clients").optional() };
const ofTheFilesIn = asks({ ...ofTheFiles, status: oneOf(Object.keys(ALLOWED).filter((s) => s !== "DRAFT"), "Files in this status only").optional() });

module.exports = {
  entity: "cost_entry", module_key: "MOD-47", screens: [],
  reads: [
    { key: "reconcile_dossier", service: (c, p) => service.reconcileDossier(c, { dossierId: p.dossier_id }), schema: asks({ dossier_id: idFrom("list_dossiers") }), permission: { module: "MOD-47", action: "view" }, describe: "Budget vs actual reconciliation for one operations file, with how much the client has advanced against it (MOD-48). `variance` is the budget less the actual: above zero is money left, below zero is over the budget." },
    { key: "file_money", service: (c, p) => service.fileMoney(c, { dossierId: p.dossier_id }), schema: asks({ dossier_id: idFrom("list_dossiers") }), permission: { module: "MOD-47", action: "view" }, describe: "One operations file's money, line by line: budget (the approved costing, supplier VAT included), paid_out (cash given on payment requests), spent (receipts and supplier invoices) and left (budget less paid out). `outside` is money on no budget line, `received` what the client gave. Answers how much is left to pay out on a file." },
    { key: "cost_tracking_portfolio", service: (c, p) => service.portfolio(c, p, { every: true }), schema: ofTheFilesIn, permission: { module: "MOD-47", action: "view" }, describe: "Every operations file with a budget or an actual, each with budget, actual, variance (budget less actual, below zero is over the budget) and advance coverage, and its money: budget with supplier VAT, paid_out, spent and left. Answers portfolio questions such as which files are over budget." },
    { key: "cost_tracking_kpis", service: (c, p) => service.portfolioKpis(c, p), schema: ofTheFilesIn, permission: { module: "MOD-47", action: "view" }, describe: "Portfolio totals: files tracked, how many are over budget, total budget, actual and variance (budget less actual, below zero is over the budget) and overall advance coverage." },
    { key: "cost_tracking_matrix", service: (c, p) => service.matrix(c, p, { every: true }), schema: ofTheFilesIn, permission: { module: "MOD-47", action: "view" }, describe: "The master-ledger matrix (§3.4): files × cost items, columns derived from the dictionary, with TOTAL SPEND and TOTAL BALANCE per file. Answers 'which file is bleeding on Demurrage' at a glance." },
    { key: "cost_tracking_advances", service: (c, p) => service.advances(c, p.dossier_id), schema: asks({ dossier_id: idFrom("list_dossiers") }), permission: { module: "MOD-47", action: "view" }, describe: "Advances received against one file (per FILE by design), each with its optional per-item earmarks." },
  ],
  writes: [{ key: "record_cost", service: (c, p, actor) => service.recordCost(c, { dossierId: p.dossier_id, dictionaryItemId: p.dictionary_item_id, amount: p.amount, category: p.category, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.record, permission: { module: "MOD-47", action: "create" }, confirm: true, describe: "Record an actual operations file cost against the file's actuals, in francs: a charge of the company's own before VAT, a charge paid for the client with its supplier's VAT. source_doc_ref is the paper it comes from. It does not post or pay: the money leaves through a payment request. KB §6.7." }],
};
