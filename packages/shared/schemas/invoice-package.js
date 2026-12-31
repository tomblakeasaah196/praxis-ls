"use strict";
/**
 * The supporting bills of a final invoice, and the package the client is sent
 * (BIL-05, owner decisions, 28/12/2026).
 *
 *   addBill      a document of the file, put on a charge of the invoice
 *   uploadBill   the same for a file sent with it: a form's fields are text
 *   changeBill   its tick, the amount it proves, the note the client reads
 *   removeBill   one that was added here, taken off again
 *   giveReason   why a charge the client pays back has no bill; empty takes it back
 *   send         the Send window: the one of every paper of a file, less signing
 */
const { z } = require("zod");
const { uuid } = require("./common");
const { send: paperSend } = require("./file-paper");

const amount = z.number({ error: "Enter the amount on this bill." }).nonnegative("An amount is not below zero.").max(1e13, "This amount is too large.");
const note = z.string().trim().max(500, "At most 500 characters.");
const charge = { dictionary_item_id: uuid };

const addBill = z.object({ ...charge, doc_id: uuid, amount: amount.nullish(), note: note.nullish() }).strict();

/** "90 000" typed in a form, or nothing. */
const typedAmount = z.preprocess(
  (v) => (typeof v === "string" ? (v.trim() === "" ? null : Number(v.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."))) : v),
  amount.nullish(),
);
const uploadBill = z.object({ ...charge, amount: typedAmount, note: note.nullish() });

const changeBill = z
  .object({ ...charge, included: z.boolean().optional(), amount: amount.nullish(), note: note.nullish() })
  .strict()
  .refine((b) => b.included !== undefined || b.amount !== undefined || b.note !== undefined, { message: "There is nothing to change.", path: ["included"] });

const removeBill = z.object(charge);

/** The shortest reason that says something to the person who approves it. */
const REASON_MIN = 10;
const giveReason = z.object({
  ...charge,
  reason: z.string().trim().max(500, "At most 500 characters.")
    .refine((r) => r === "" || r.length >= REASON_MIN, "Say why in at least 10 characters. The client reads it.")
    .nullable(),
}).strict();

const send = paperSend.omit({ sign_online: true, signatory: true });
const nothing = z.object({}).strict();

// Named exports: see common.js.
exports.REASON_MIN = REASON_MIN;
exports.addBill = addBill;
exports.uploadBill = uploadBill;
exports.changeBill = changeBill;
exports.removeBill = removeBill;
exports.giveReason = giveReason;
exports.send = send;
exports.nothing = nothing;
