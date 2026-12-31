"use strict";
/**
 * Purchase orders: what writing one, moving it along and reopening it take.
 *
 *   create      a new order, with the approved request it comes from or why it
 *               has none (BIL-13); which of the two is missing is the service's
 *               question, since a draft made before may have neither
 *   update      the same, every field optional: what is left out stays
 *   transition  where a person moves it. The API adds the proof of who signs
 *   unlock      asking to write an approved order again, and the answer (10721)
 *   ai…         the same three for the assistant, which names the order in the
 *               payload where the API has it in the address. It never holds a
 *               proof, so it cannot approve
 */
const { z } = require("zod");
const orderWithoutRequest = require("../rules/order-without-request");

/** The longest reason somebody writes when an order has no request. */
const NOTE_MAX = 200;
/** The longest reason for closing an order with what arrived, or for refusing it. */
const REASON_MAX = 500;

const id = z.string().guid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const item = z.object({
  dictionary_item_id: id.optional().nullable(),
  label: z.string().optional(),
  qty: z.number().positive(),
  unit_price: z.number().nonnegative(),
  // Per-line VAT, resolved through the dictionary item's tax code when absent
  // (10720). Explicit only for a line whose rate differs from the item's.
  tax_code_id: id.optional().nullable(),
});

/** The approved purchase request it comes from, or why it has none (BIL-13). */
const origin = {
  pr_id: id.optional().nullable(),
  no_request_reason: z.enum(orderWithoutRequest.CODES).optional().nullable(),
  no_request_note: z.string().max(NOTE_MAX).optional().nullable(),
};

// The header an order may carry: the legacy Finance & Treasury payment block,
// withholding and advance (analysis doc §6.1). bank_block mirrors
// supplier_master.bank_block.
const fields = {
  ...origin,
  supplier_id: id.optional().nullable(),
  dossier_id: id.optional().nullable(),
  expense_category: z.enum(["OPERATIONS", "OVERHEAD"]).optional(),
  items: z.array(item).optional(),
  currency: z.string().length(3).optional(),
  delivery_on: day.optional().nullable(),
  // Nullable so a DRAFT's edit form can clear them, not only replace them: it
  // sends null for a field the operator emptied, and refusing that is what kept
  // deleted remarks coming back.
  delivery_location: z.string().optional().nullable(),
  payment_means: z.enum(["BANK", "CASH", "MOBILE_MONEY", "CHEQUE"]).optional(),
  pay_days: z.number().int().nonnegative().optional(),
  bank_block: z.object({
    bank: z.string().optional().nullable(),
    account_number: z.string().optional().nullable(),
    account_name: z.string().optional().nullable(),
    momo_network: z.string().optional().nullable(),
    momo_number: z.string().optional().nullable(),
  }).optional(),
  air_rate: z.number().nonnegative().optional(),
  adv_paid: z.number().nonnegative().optional(),
  terms: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
};

/** What a person decides; DRAFT refuses an issued one. It is received by its goods receipts, and paid by its payment requests. */
const TO = Object.freeze(["ISSUED_LOCKED", "APPROVED_LOCKED", "DRAFT", "CLOSED", "CANCELLED"]);

const move = {
  to: z.enum(TO),
  /** Why it is closed with what arrived, or why it is refused. */
  reason: z.string().max(REASON_MAX).optional().nullable(),
  entity_id: id.optional().nullable(),
  date: day.optional(),
};
const reopen = { action: z.enum(["REQUEST_UNLOCK", "UNLOCK", "DENY_UNLOCK"]), reason: z.string().optional().nullable() };

const named = { purchase_order_id: id };

// Named exports: see common.js.
exports.NOTE_MAX = NOTE_MAX;
exports.REASON_MAX = REASON_MAX;
exports.TO = TO;
exports.create = z.object(fields);
exports.update = z.object(fields);
exports.transition = z.object(move);
exports.unlock = z.object(reopen);
exports.aiUpdate = z.object({ ...named, ...fields });
exports.aiTransition = z.object({ ...named, ...move });
exports.aiUnlock = z.object({ ...named, ...reopen });
