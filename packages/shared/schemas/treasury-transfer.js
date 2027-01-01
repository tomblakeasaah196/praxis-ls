"use strict";
/**
 * Treasury transfers (Transact restructure §7.2, MOD-82): moving the
 * company's own money between its accounts. The API's adapter
 * (`treasury_transfer.validator.js`) parses with these, and so does the
 * Transfers screen, so "a transfer the form accepts" and "a transfer the API
 * accepts" are one definition, and the screen offers exactly the moves the
 * service allows (`TRANSITIONS`).
 *
 * ── WHAT IS NOT HERE ────────────────────────────────────────────────────────
 *
 * Balances, float limits, who is the cash box's custodian and who raised the
 * transfer (maker and checker differ) are the SERVICE's: each needs the
 * database.
 */

const { z } = require("zod");

const STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED", "REJECTED", "CANCELLED"];

/**
 * Every move the service allows, from → to. REJECTED reopens to DRAFT;
 * CANCELLED is open from DRAFT, SUBMITTED or APPROVED and never once money
 * has moved. APPROVED → RECEIVED is "Send and Receive", still through 585.
 */
const TRANSITIONS = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["IN_TRANSIT", "RECEIVED", "CANCELLED"],
  IN_TRANSIT: ["RECEIVED"],
  REJECTED: ["DRAFT"],
  RECEIVED: [],
  CANCELLED: [],
};

/** Whether `from → to` is a move the service makes. */
const canMove = (from, to) => (TRANSITIONS[String(from || "").toUpperCase()] || []).includes(String(to || "").toUpperCase());

/** The list's stage tabs. */
const VIEWS = ["drafts", "to-approve", "to-send", "in-transit", "all"];
const VIEW_STATUSES = {
  drafts: ["DRAFT"],
  "to-approve": ["SUBMITTED"],
  "to-send": ["APPROVED"],
  "in-transit": ["IN_TRANSIT"],
  all: null,
};

const guid = z.string().guid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected a date");
const money = z.coerce.number().positive().max(1e15);
const optionalText = (max) => z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(max).nullish());
const optionalDay = z.preprocess((v) => (v === "" ? null : v), day.nullish());

/**
 * A draft. `target_amount` and `exchange_rate` are needed only when the two
 * accounts hold different currencies; the service fills them in otherwise.
 */
const draftFields = {
  source_account_id: guid,
  target_account_id: guid,
  amount: money,
  target_amount: z.preprocess((v) => (v === "" ? null : v), money.nullish()),
  exchange_rate: z.preprocess((v) => (v === "" ? null : v), z.coerce.number().positive().max(1e9).nullish()),
  fee_amount: z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : v), z.coerce.number().min(0).max(1e15)),
  purpose: optionalText(500),
  planned_on: optionalDay,
};

const create = z.object(draftFields).strict()
  .refine((v) => v.source_account_id !== v.target_account_id, { message: "Pick two different accounts", path: ["target_account_id"] });

/** Editing a draft: any field, the same rules. */
const update = z.object(draftFields).partial().strict();

const reject = z.object({ reason: z.string().trim().min(1, "Say why").max(1000) }).strict();
const cancel = z.object({ reason: optionalText(1000) }).strict();

/** Sending, on a day (default today). */
const send = z.object({ sent_on: optionalDay }).strict();

/**
 * Receiving. A cash box's custodian confirms it with a count; what the count
 * finds short needs a note and leaves the box through a payment request.
 */
const receive = z.object({
  received_on: optionalDay,
  counted_amount: z.preprocess((v) => (v === "" ? null : v), z.coerce.number().min(0).max(1e15).nullish()),
  count_note: optionalText(500),
}).strict();

/** "Send and Receive": two bank accounts, one day, still through 585. */
const sendAndReceive = z.object({ on: optionalDay }).strict();

/** A slip already in the vault, tied to the transfer. */
const slip = z.object({ vault_id: guid }).strict();

const listQuery = z.object({
  view: z.enum(VIEWS).optional(),
  status: z.enum(STATUSES).optional(),
  account_id: guid.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
}).passthrough();

/** AI-facing: drafts only (§7.2: never approve or send). */
const aiDraft = create;
const aiUpdate = update.extend({ treasury_transfer_id: guid });
const aiById = z.object({ treasury_transfer_id: guid }).strict();

module.exports = {
  STATUSES, TRANSITIONS, canMove, VIEWS, VIEW_STATUSES,
  create, update, reject, cancel, send, receive, sendAndReceive, slip, listQuery,
  aiDraft, aiUpdate, aiById,
};
