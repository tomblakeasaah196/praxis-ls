"use strict";
/**
 * Deposit invoices (BIL-01): the paper that asks a client for a deposit on one
 * operations file, before the money.
 *
 *   issue    the file, which says whose it is and which company runs it, and
 *            how much, in francs. `entity_id` is for a file that names no company,
 *            `disbursement_part` for one with no accepted quotation to say what
 *            of the amount pays disbursements (INV-44)
 *   cancel   why one that nobody paid is withdrawn
 *   covers   what an amount would pay for, asked while it is typed
 *   list     the register's filters
 */
const { z } = require("zod");
const { uuid, sort } = require("./common");

const FILE_NEEDED = "Choose the client's file. If there is none yet, open it first.";
const file = z.string({ error: FILE_NEEDED }).guid(FILE_NEEDED);
const amount = z.number({ error: "Enter the amount to ask for." }).positive("The amount must be more than zero").max(1e13, "This amount is too large.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date.");

const STATUSES = Object.freeze(["UNPAID", "PART_PAID", "PAID", "CANCELLED"]);

const issue = z.object({
  dossier_id: file,
  quotation_id: uuid.nullish(),
  entity_id: uuid.nullish(),
  amount,
  disbursement_part: z.number().nonnegative("The part for disbursements cannot be less than zero.").nullish(),
  issued_on: day.nullish(),
}).strict();

const cancel = z.object({ reason: z.string({ error: "Say why it is cancelled." }).trim().min(3, "Say why it is cancelled.").max(500, "At most 500 characters.") }).strict();

const covers = z.object({ dossier_id: file, quotation_id: uuid.optional(), entity_id: uuid.optional(), amount: z.coerce.number().positive(), disbursement_part: z.coerce.number().nonnegative().optional() });

const list = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(STATUSES).optional(),
  client_id: uuid.optional(),
  dossier_id: uuid.optional(),
  quotation_id: uuid.optional(),
  /** The one a link opens on, or the deposit recorded on it: it comes first, whatever its age. */
  focus: uuid.optional(),
  sort,
  limit: z.coerce.number().int().positive().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
  page: z.coerce.number().int().positive().optional(),
});

/** The assistant names the record in the payload; the API has it in the address. */
const aiCancel = cancel.extend({ deposit_invoice_id: uuid }).strict();

// Named exports: see common.js.
exports.STATUSES = STATUSES;
exports.FILE_NEEDED = FILE_NEEDED;
exports.issue = issue;
exports.cancel = cancel;
exports.covers = covers;
exports.list = list;
exports.aiCancel = aiCancel;
