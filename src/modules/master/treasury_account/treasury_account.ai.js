"use strict";
const service = require("./treasury_account.service");
const validator = require("./treasury_account.validator");
const access = require("./treasury_account.access");
const { AppError } = require("../../../utils/errors");

/**
 * D4 (15/12/2026): MOD-09 `view` opens the pickers, not the money. The
 * assistant answers the same reader the screen does: whoever lacks MOD-09
 * `edit` and Journals `view` gets an account cut to picker fields and no
 * ledger lines. Grants are identity data, read on the LIVE schema even while
 * the assistant runs in TEST (as search_help does).
 */
async function wide(client, caller) {
  if (!caller || !caller.user_id) return false;
  if (caller.is_ceo) return true;
  const { onLedger } = require("../../ai/governance/governance.service");
  const user = { user_id: caller.user_id, role_ids: caller.role_ids || [], is_ceo: false };
  const reach = await onLedger(client, (live) => access.reachFor(live, user));
  return Boolean(reach && reach.wide);
}

async function listForReader(client, params, caller) {
  const reads = await wide(client, caller);
  // Nor an order by the day an account was last changed, which a picker does not say.
  const rows = await service.list(client, reads ? params : { ...params, sort: undefined });
  if (reads) return rows;
  const cut = rows.map(access.forPicker);
  for (const k of ["total", "limit", "offset"]) if (rows[k] !== undefined) cut[k] = rows[k];
  return cut;
}

async function getForReader(client, id, caller) {
  const row = await service.get(client, id);
  return row && !(await wide(client, caller)) ? access.forPicker(row) : row;
}

async function linesForReader(client, p, caller) {
  if (!(await wide(client, caller))) {
    throw new AppError("TREASURY_READ_DENIED", "Treasury balances, statements and bank papers are open to the people who keep the books.", 403);
  }
  return require("../treasury-360.service").movementLines(client, { id: p.treasury_account_id, side: p.side || null, period: p.period || "all", q: p });
}

module.exports = {
  entity: "treasury_account", module_key: "MOD-09", screens: [],
  reads: [
    { key: "list_treasury_accounts", service: listForReader, permission: { module: "MOD-09", action: "view" }, describe: "List treasury accounts (bank/cash/MoMo)." },
    { key: "get_treasury_account", service: getForReader, permission: { module: "MOD-09", action: "view" }, describe: "Get a treasury account by id." },
    // The ledger lines behind the account 360's movement tiles (Debits, Credits,
    // This month, This year) — the same rows those sums are added up from.
    { key: "treasury_account_lines", service: linesForReader, permission: { module: "MOD-09", action: "view" }, describe: "Validated ledger lines posted to a treasury account's GL leaf, newest first. Params: treasury_account_id, side ('debit' | 'credit', optional), period ('all' | 'mtd' | 'ytd', default all), limit (≤100), offset. Returns { rows, total }." },
  ],
  writes: [
    { key: "create_treasury_account", service: (c, p, actor) => (({ entity_id, category_id, ...body }) => service.create(c, { entityId: entity_id, categoryId: category_id, ...body, actor }))(p), schema: validator.schemas.create, permission: { module: "MOD-09", action: "create" }, confirm: true, describe: "Add a treasury account mapped to a class-5 GL account." },
    { key: "update_treasury_account", service: (c, p, actor) => (({ treasury_account_id, ...patch }) => service.update(c, { id: treasury_account_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-09", action: "edit" }, confirm: true, describe: "Edit a treasury account by id." },
    // Meeting 5 — the bank's signatory letter, generated from the active signatories and filed on the account.
    { key: "generate_bank_authorisation_letter", service: (c, p, actor) => service.authorisationLetter(c, { accountId: p.treasury_account_id, signedBy: p.signed_by || null, actor }), schema: validator.schemas.aiAuthorisationLetter, permission: { module: "MOD-09", action: "edit" }, confirm: true, describe: "Write the signatory authorisation letter for a treasury account's bank from its active signatories. It goes to its approver and has no effect until approved; it is then numbered, signed and filed under the account's documents. In a company that asks nobody to approve it, it is issued at once." },
    // In LIVE, Verify, a bank identity change, Set Primary and Deactivate wait for the
    // Treasury chain (owner decision D2): the service raises the request, so an AI write
    // is governed exactly like the screen's and answers { pending: true }.
    { key: "set_treasury_account_active", service: (c, p, actor) => service.setActive(c, { id: p.treasury_account_id, active: p.active, forceClearPrimary: p.force_clear_primary === true, replacementAccountId: p.replacement_account_id || null, actor }), schema: validator.schemas.aiSetActive, permission: { module: "MOD-09", action: "edit" }, confirm: true, describe: "Activate or deactivate a treasury account by id. Deactivating the primary account needs replacement_account_id (another active account of the same category) or force_clear_primary: true. In LIVE the deactivation waits for approval." },
  ],
  wide, listForReader, getForReader, linesForReader,
};
