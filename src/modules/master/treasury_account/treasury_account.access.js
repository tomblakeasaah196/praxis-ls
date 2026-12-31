/**
 * Who may read a treasury account's money (owner decision D4 of 15/12/2026,
 * doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md, audit A-03).
 *
 * Operations and Sales hold Treasury (MOD-09) `view` because the account
 * pickers on other screens (Receivables, Supplier Invoices, the client portal's
 * proof of payment) call GET /treasury-accounts. With it they also opened every
 * account's balance, statement, signatories and bank letters.
 *
 * The Treasury page and everything behind it (the 360, the ledger lines, the
 * documents, the signatories, reconciliation) now need MOD-09 `view` AND one
 * of: MOD-09 `edit` (the people who keep the accounts) or Journals (MOD-55)
 * `view` (the people who read the books: Finance, Management, Accountant,
 * Super Admin on a new company). The CEO bypasses RBAC as everywhere.
 *
 * The picker list stays on `view` and answers a reader without this wider
 * right with only what a picker needs (`PICKER_COLUMNS`): no numbers, no IBAN,
 * no opening balance.
 *
 * The client asks the same question in `client/src/lib/route-access.ts`
 * (`WIDER_READ`), so the page, the Master Data tab and every link into it are
 * offered only to a reader the server will answer.
 */
"use strict";
const { readPermissions } = require("../../../middleware/rbac");
const { AppError } = require("../../../utils/errors");

/** The grants that open a treasury account's money, any one of them. */
const WIDER = [["MOD-09", "edit"], ["MOD-55", "view"]];

/** What a picker reads: enough to name and choose an account, nothing more. */
const PICKER_COLUMNS = [
  "treasury_account_id", "entity_id", "kind", "category_id", "category_code", "category_label",
  "label", "coa_code", "currency", "is_primary", "is_active", "is_verified", "bank_name", "momo_network",
];

/** May this request read balances, statements and documents? */
async function mayReadTreasury(req) {
  if (!req || !req.user) return false;
  if (req.user.is_ceo === true) return true;
  const answers = await readPermissions(req, WIDER);
  return answers.some(Boolean);
}

/**
 * The gate, mounted after `requirePermission("MOD-09", "view")`. Refuses in
 * words a person can act on, never a module code.
 */
async function requireTreasuryReader(req, _res, next) {
  if (!req.user) return next(new AppError("AUTH_REQUIRED", "Authentication required", 401));
  try {
    if (await mayReadTreasury(req)) return next();
  } catch (err) {
    return next(err);
  }
  return next(new AppError(
    "TREASURY_READ_DENIED",
    "Treasury balances, statements and bank papers are open to the people who keep the books. Ask an administrator if you need them.",
    403,
  ));
}

/**
 * The same question for ⌘K, which works out a reader's reach once per search
 * on the identity connection (src/services/search/provider.js `prepare`).
 * Answers `{ wide }`: a narrow reader finds no treasury account, because the
 * result opens a page the server would refuse them.
 */
async function reachFor(identityClient, user) {
  if (!user) return { wide: false };
  if (user.is_ceo === true) return { wide: true };
  const identityCache = require("../../../shared/cache/identity-cache");
  const column = { view: "can_read", edit: "can_update" };
  for (const [module, action] of WIDER) {
    const grants = await identityCache.getGrants(identityClient, { role_ids: user.role_ids || [], module });
    if (grants.some((g) => g[column[action]] === true)) return { wide: true };
  }
  return { wide: false };
}

/**
 * The same question for Praxis AI, which runs a service with no request. The
 * assistant answers the reader the screen does. Grants are identity data, read
 * on the LIVE schema even while the assistant runs in TEST (as search_help does).
 */
async function wideFor(client, caller) {
  if (!caller || !caller.user_id) return false;
  if (caller.is_ceo) return true;
  const { onLedger } = require("../../ai/governance/governance.service");
  const user = { user_id: caller.user_id, role_ids: caller.role_ids || [], is_ceo: false };
  const reach = await onLedger(client, (live) => reachFor(live, user));
  return Boolean(reach && reach.wide);
}

/** `requireTreasuryReader`, for what the assistant runs: a balance, a statement, a bank paper. */
async function assertReader(client, caller) {
  if (await wideFor(client, caller)) return;
  throw new AppError("TREASURY_READ_DENIED", "Treasury balances, statements and bank papers are open to the people who keep the books.", 403);
}

/** A row cut down to what a picker needs. */
function forPicker(row) {
  const out = {};
  for (const k of PICKER_COLUMNS) if (row[k] !== undefined) out[k] = row[k];
  return out;
}

module.exports = { WIDER, PICKER_COLUMNS, mayReadTreasury, requireTreasuryReader, reachFor, wideFor, assertReader, forPicker };
