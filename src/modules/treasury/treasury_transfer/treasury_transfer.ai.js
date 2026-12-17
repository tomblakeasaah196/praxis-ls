"use strict";
const service = require("./treasury_transfer.service");
const validator = require("./treasury_transfer.validator");

/**
 * Treasury › Transfers (MOD-82, §7.2). The AI reads transfers and drafts
 * them, and nothing more: approving, sending and receiving move real money
 * and stay a person's act on the screen (§7.2, "reads and drafts only").
 */
module.exports = {
  entity: "treasury_transfer",
  module_key: "MOD-82",
  screens: [],
  reads: [
    { key: "list_treasury_transfers", service: (c, p) => service.list(c, p || {}), permission: { module: "MOD-82", action: "view" }, describe: "Transfers between the company's own accounts. Filters: view (to-approve, to-send, in-transit, all), status (DRAFT, SUBMITTED, APPROVED, IN_TRANSIT, RECEIVED, REJECTED, CANCELLED), account_id (either end), q (number, purpose, account name). Each row has the number, both accounts, the amount and currency, what arrives (target_amount, target_currency), the fee, the dates sent and received, and who raised, approved, sent and received it. Returns rows, total and the tiles (to_approve, to_send, in_transit, in_transit_value, received_this_month)." },
    { key: "get_treasury_transfer", service: (c, p) => service.get(c, p.treasury_transfer_id || p.id || p), permission: { module: "MOD-82", action: "view" }, describe: "One transfer by treasury_transfer_id, with both accounts, its entries (send_entry_id, receive_entry_id), the payment requests for its fee and any counted shortfall, and warnings (a cash box that would go over its float)." },
  ],
  writes: [
    { key: "draft_treasury_transfer", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.aiDraft, permission: { module: "MOD-82", action: "create" }, confirm: true, describe: "Draft a transfer between two of the company's own accounts (source_account_id, target_account_id, amount in the source's currency). Across currencies give target_amount (what arrives) or exchange_rate (target units per source unit). fee_amount is the bank's fee, paid through a payment request when the transfer is sent. purpose and planned_on are optional. It stays a DRAFT: a person submits it, someone else approves it, and Treasury sends it." },
    { key: "update_treasury_transfer", service: (c, p, actor) => { const { treasury_transfer_id: id, ...data } = p; return service.update(c, { id, data, actor }); }, schema: validator.schemas.aiUpdate, permission: { module: "MOD-82", action: "edit" }, confirm: true, describe: "Change a DRAFT transfer by treasury_transfer_id: either account, the amount, what arrives or the rate, the fee, the purpose or the planned day." },
  ],
};
