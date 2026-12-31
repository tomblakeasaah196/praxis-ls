/**
 * AI manifest (MOD-83, Treasury › Reconciliation).
 *
 * READ WHAT IS AND IS NOT HERE.
 *
 * The AI can look at a reconciliation, run the matcher, and build the period's
 * etat de rapprochement. It CANNOT confirm a match, cannot approve a
 * reconciliation, and cannot attest a cash count — those are the three acts
 * that carry accounting consequence, and each of them names a responsible human
 * in a database column. An action whose whole meaning is "a person took
 * responsibility for this" cannot be delegated to a model without becoming a
 * lie about who did.
 *
 * `run_matcher` is exposed with auto_confirm forced OFF: the assistant may do
 * the tedious part — sweep the statement and rank candidates — and leave every
 * pairing in the queue for a person. Even that is confirm-gated as an action
 * card, per doc/BUILD_CONVENTIONS.md §4.
 */
"use strict";

const service = require("./reconciliation.service");
const validator = require("./reconciliation.validator");
const access = require("../treasury_account/treasury_account.access");
const { asks, idFrom, oneOf } = require("../../../services/ai/read-facts");

/*
 * The bank's papers are open to the people who keep the books, not to everyone
 * who may open Reconciliation (`requireTreasuryReader`, on every route of this
 * module). The assistant answers the same reader: `forReader` runs that rule
 * before anything here is read or prepared.
 */
const forReader = (run) => async (client, p, caller) => {
  await access.assertReader(client, caller);
  return run(client, p || {}, caller);
};

// They are one account's, as on its page. With none named they were read as
// "of no account", and the answer was that there are none (31/12/2026).
const account = { treasury_account_id: idFrom("list_treasury_accounts") };
const ofOneAccount = asks(account);
const STATEMENT_STATUSES = ["UPLOADED", "NEEDS_MAPPING", "PARSED", "VALIDATED", "RECONCILING", "RECONCILED", "CLOSED", "REJECTED"];

module.exports = {
  entity: "reconciliation",
  module_key: "MOD-83",
  screens: [],
  reads: [
    {
      key: "list_bank_statements",
      service: forReader((c, p) => service.listStatements(c, p)),
      schema: asks({ ...account, status: oneOf(STATEMENT_STATUSES, "Statements in this status only").optional() }),
      permission: { module: "MOD-83", action: "view" },
      describe: "List imported bank / mobile-money statements for a treasury account.",
    },
    {
      key: "get_bank_statement",
      service: forReader((c, p) => service.getStatement(c, p.statement_id, p)),
      schema: asks({ statement_id: idFrom("list_bank_statements") }),
      permission: { module: "MOD-83", action: "view" },
      describe: "Get one statement with its lines and their match status.",
    },
    {
      key: "list_reconciliations",
      service: forReader((c, p) => service.listReconciliations(c, p)),
      schema: ofOneAccount,
      permission: { module: "MOD-83", action: "view" },
      describe: "List reconciliation statements (etats de rapprochement) for a treasury account.",
    },
    {
      key: "list_cash_counts",
      service: forReader((c, p) => service.listCashCounts(c, p)),
      schema: ofOneAccount,
      permission: { module: "MOD-83", action: "view" },
      describe: "List physical cash counts for a cash or petty-cash account.",
    },
  ],
  writes: [
    {
      key: "run_reconciliation_matcher",
      // auto_confirm is pinned false regardless of what the caller passes: an
      // assistant may propose pairings, never accept its own.
      service: forReader((c, p, actor) => service.runMatcher(c, { statementId: p.statement_id,
        options: { near_days: p.near_days, far_days: p.far_days, auto_confirm: false }, actor })),
      schema: validator.schemas.aiRunMatcher,
      permission: { module: "MOD-83", action: "create" },
      confirm: true,
      describe: "Sweep a statement against the ledger and queue candidate matches for a human to confirm.",
    },
    {
      key: "build_reconciliation",
      service: forReader((c, p, actor) => service.buildReconciliation(c, { treasuryAccountId: p.treasury_account_id,
        periodStart: p.period_start,
        periodEnd: p.period_end, actor })),
      schema: validator.schemas.aiBuildReconciliation,
      permission: { module: "MOD-83", action: "create" },
      confirm: true,
      describe: "Draft the etat de rapprochement for a treasury account and period. Does not approve it.",
    },
  ],
};
