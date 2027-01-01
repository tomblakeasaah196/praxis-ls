"use strict";
const service = require("./costing.service");
const validator = require("./costing.validator");
const { asks, idFrom, day, word, amount, oneOf, whichOne } = require("../../../services/ai/read-facts");

/** A charge set is a file's, or a request's before there is a file. Without either there is nothing to price. */
function suggested(client, p) {
  if (!p.dossier_id && !p.quote_request_id) throw whichOne(["dossier_id"], { dossier_id: "list_dossiers" });
  return service.suggestLines(client, p);
}

module.exports = {
  entity: "costing", module_key: "MOD-46", screens: [],
  reads: [
    { key: "list_costings", service: service.list, permission: { module: "MOD-46", action: "view" }, describe: "List operations file costings. A costing is numbered when it is approved: one whose doc_number is null is named to people by client_name, else its request or file (\"Draft costing for Acme\"), never by its id. Filters: dossier_id, status (SENT_BACK lists the drafts an approver sent back), currency, q (reference / file / client), from, to." },
    { key: "get_costing", service: service.get, permission: { module: "MOD-46", action: "view" }, describe: "Get a costing with lines + totals (doc_number is null until it is approved; total_ht before VAT; total_ttc the planned cost: services before VAT, charges paid for the client with their supplier's VAT; recoverable_vat the VAT suppliers charge us on our own services, which we recover; cash_budget what it takes to pay every supplier in full), the amendment diff when it has been approved before and has since changed, every time an approver sent it back with the reason (`returns`), and the one still to answer (`sent_back`)." },
    { key: "costing_kpis", service: service.kpis, schema: asks({ dossier_id: idFrom("list_dossiers").optional(), status: oneOf(validator.schemas.listQuery.shape.status.unwrap().options, "Costings in this status only").optional(), currency: word("One currency, its three letters", { max: 3 }).optional(), q: word("Part of a reference, a file number or a client's name").optional(), from: day("Written on or after this day").optional(), to: day("Written up to this day").optional() }), permission: { module: "MOD-46", action: "view" }, describe: "Counts by status and planned cost in XAF, over the same filter list_costings takes: total_ttc_xaf adds every costing whatever its status, approved_ttc_xaf only the approved ones." },
    // Read-only by design: it returns a PROPOSAL. The assistant may show it and
    // may create a costing from what the person picks, but suggesting is not
    // choosing — which is why this is a read and not a write.
    { key: "price_costing_line", service: service.priceLine, schema: asks({ dictionary_item_id: idFrom("list_dictionary_items"), dossier_id: idFrom("list_dossiers").optional(), container_type_ref_id: idFrom("list_expense_rates").optional(), on_date: day("The day of the price, today when left out").optional(), currency: word("The costing's currency, its three letters").optional(), exchange_rate_to_xaf: amount("What one unit of that currency is in XAF").optional() }), permission: { module: "MOD-46", action: "view" }, describe: "Price ONE dictionary item as a costing line, by the same cascade as suggest_costing_lines: the file's carrier rate (dossier_id), then the item's standard rate. Params: dictionary_item_id, dossier_id (optional), container_type_ref_id (optional), on_date (optional), currency + exchange_rate_to_xaf (optional — the costing's; the price is converted into it). Nothing is saved." },
    { key: "costing_fx_rate", service: service.fxRate, schema: asks({ currency: word("The costing's currency, its three letters"), on_date: day("The day of the rate, today when left out").optional() }), permission: { module: "MOD-46", action: "view" }, describe: "The exchange rate a costing in `currency` defaults to: 1 <currency> = rate_to_xaf XAF, from the Currencies module on today or on_date. found=false when no quote is on file." },
    { key: "suggest_costing_lines", service: suggested, schema: asks({ dossier_id: idFrom("list_dossiers").optional(), quote_request_id: idFrom("list_quote_requests").optional(), tier: oneOf(["BASIC", "ADVANCED", "FULL"], "How much of the service's charge set, all of it when left out").optional(), on_date: day("The day of the prices, today when left out").optional(), currency: word("The costing's currency, its three letters").optional() }), permission: { module: "MOD-46", action: "view" }, describe: "The standard charge set for an operations file (dossier_id), or for a quote request that has no file yet (quote_request_id), from its service type's BASIC/ADVANCED/FULL tiers, priced against the file's carrier and expanded one line per container type. Nothing is saved." },
  ],
  writes: [
    // Meeting 6, G1 — "Create quotation" on the costing sheet. The quotation
    // module owns the write (MOD-27 create, the quotation's own grant); it is
    // advertised here too because it is the costing the user is looking at.
    // Same execution contract: payload mapped, the full actor forwarded.
    { key: "quote_costing", service: (c, p, actor) => require("../../commercial/quotation/quotation.service").createFromCosting(c, { costingId: p.costing_id, quoteRequestId: Object.prototype.hasOwnProperty.call(p, "quote_request_id") ? p.quote_request_id : undefined, validUntil: p.valid_until || null, actor }), schema: require("../../commercial/quotation/quotation.validator").schemas.aiFromCosting, permission: { module: "MOD-27", action: "create" }, confirm: true, describe: "Turn this validated or approved costing into a DRAFT quotation in one step: débours at cost without VAT, services at cost until a price is typed, own costs not billed (they set the floor). Families cross intact. Params: costing_id, quote_request_id (optional), valid_until (optional)." },
    { key: "create_costing", service: service.createDraft, schema: validator.schemas.create, permission: { module: "MOD-46", action: "create" }, confirm: true, describe: "Create a DRAFT operations file costing: what the file will cost us. No margin, and none of our own sales VAT (the quotation adds it). upstream_vat_rate_percent is the VAT a supplier charges us on a line: part of the cost on a charge paid for the client, recovered and outside the cost on a service of ours. Leave unit_cost out of a line whose price nobody has given: it reads \"No price yet\", and the costing cannot be submitted until somebody types it. Never send 0 for an unknown price: 0 means the charge costs nothing." },
    { key: "update_costing", service: (c, p, actor) => (({ costing_id, lines, ...patch }) => service.updateDraft(c, { id: costing_id, patch, lines: lines || null, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-46", action: "edit" }, confirm: true, describe: "Edit a DRAFT costing by id. `lines` replaces the sheet's lines: send back unit_cost null for a line whose `price_missing` is true and that is still unpriced." },
    /*
     * `actor` — the generic write adapter's THIRD argument
     * (services/ai/action-registrar.writeAdapter), which this arrow used to
     * drop. Without it a transition proposed through the assistant wrote no
     * `validated_by`, no `approver_id` and no audit actor, so an approval that
     * a person had confirmed was recorded as nobody's. It now also decides
     * whether the transition can be SEALED: `sealTransition` signs as the
     * acting user and returns early when there is none.
     */
    { key: "costing_status", service: (c, p, actor) => service.setStatus(c, { id: p.costing_id, to: p.to, reason: p.reason, actor }), schema: validator.schemas.aiSetStatus, permission: { module: "MOD-46", action: "approve" }, confirm: true, describe: "Advance a costing by id: SUBMIT_APPROVAL (submit a draft: it goes straight into its approval chain; there is no validation step; refused with LINE_NEEDS_PRICE, naming them, while a charge has no price) or REJECT (needs a reason: the costing returns to its author as a draft with that reason, and is corrected and submitted again). It gets its number when it is approved and keeps it for life, so a costing never approved yet has none. Approving (APPROVE) needs the signer's own fingerprint or face on their device, so the assistant cannot do it: tell the user the approver decides it from Approvals." },
    // The unlock loop (10718). Exposed for the same reason régie's retirement
    // is: the assistant could already APPROVE a costing, and approving is what
    // locks it. Leaving unlock off the manifest would let it reach a state it
    // has no way to leave. `approve` matches the strictest of the three actions
    // the route gates — the middleware still applies the per-action split.
    // The describe no longer claims the invoice guard: 12766 removed it. A
    // carrier can send a detention bill a week after the file was invoiced,
    // and the sheet has to be able to take it — the final invoice prices from
    // the accepted quotation, never from the costing, so reopening the budget
    // moves nothing that has been booked. Leaving the old sentence here would
    // have the assistant refusing, in words, something the code allows.
    { key: "costing_unlock", service: (c, p, actor) => service.unlockTransition(c, { id: p.costing_id, action: p.action, reason: p.reason, actor }), schema: validator.schemas.aiUnlock, permission: { module: "MOD-46", action: "approve" }, confirm: true, describe: "Reopen an APPROVED_LOCKED costing: REQUEST_UNLOCK (needs a reason), then UNLOCK (returns it to DRAFT) or DENY_UNLOCK. Allowed even after the file has been invoiced — a carrier may bill detention weeks later." },
  ],
};
