"use strict";
const { z } = require("zod");
const { filePaper, deliveryProof, doorPlace } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A cargo line is its description (G23). `label` has `min(1)` so a blank one is
 * refused at the edge with a field-keyed 422 rather than reaching the service —
 * the service check stays as a backstop for the AI-action path.
 */
const lineSchema = z.object({
  inventory_item_id: z.string().guid().optional().nullable(),
  label: z.string().min(1).optional(),
  qty: z.number().nonnegative().optional(),
  /* 12749 — what a note says about PACKAGES, which is the whole document on a
     file that hands goods over in cartons rather than in boxes. Kilogrammes
     flat: the file stores a unit, a receipt should not need a conversion. */
  gross_weight_kg: z.number().nonnegative().optional().nullable(),
  marks: z.string().max(200).optional().nullable(),
});

/**
 * Either a pick from the file or a hand-typed box. The XOR is not enforced
 * here — `normaliseContainers` refuses a row that is neither, with an index in
 * the message, which is a better error than Zod can produce for a union.
 */
const containerSchema = z.object({
  dossier_container_unit_id: z.string().guid().optional().nullable(),
  // 10708 — the GROUPED shape: a container line ("3 × 40' HC") from a file
  // with no per-box numbers yet. Either a unit, a line or a typed number
  // identifies the row; the service checks the combination.
  dossier_container_line_id: z.string().guid().optional().nullable(),
  container_type_code: z.string().max(60).optional().nullable(),
  qty: z.number().int().positive().max(10000).optional().nullable(),
  container_no: z.string().max(40).optional().nullable(),
  seal_no: z.string().max(40).optional().nullable(),
  gross_weight_kg: z.number().nonnegative().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  /* Why this box is going out again when a signed note already covers it. The
     service REQUIRES it in that case and refuses it by container number; here
     it is merely allowed, because only the database knows what was delivered. */
  redelivery_reason: z.string().max(500).optional().nullable(),
});

const headerFields = {
  dossier_id: z.string().guid().optional().nullable(),
  entity_id: z.string().guid().optional().nullable(),
  consignee: z.string().max(200).optional().nullable(),
  city_zone: z.string().max(120).optional().nullable(),
  contact_person: z.string().max(120).optional().nullable(),
  // The gate or a landmark: what the driver looks for when the address is not enough.
  gate_note: z.string().max(doorPlace.CONTACT_MAX.gate_note).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  phone: z.string().max(60).optional().nullable(),
  delivery_date: z.string().regex(ISO_DATE).optional().nullable(),
};

const schemas = {
  create: z.object({
    ...headerFields,
    lines: z.array(lineSchema).optional(),
    containers: z.array(containerSchema).optional(),
    // Accepted for backward compatibility with the old create contract, which
    // required it; the entity is normally inherited from the file.
    date: z.string().regex(ISO_DATE).optional(),
  }),

  update: z.object({
    ...headerFields,
    reservations: z.string().max(2000).optional().nullable(),
    lines: z.array(lineSchema).optional(),
    containers: z.array(containerSchema).optional(),
    // Opens an approved note again with the correction it is saved for, in one
    // move: whoever closes the form has changed nothing.
    unlock_reason: filePaper.unlock.shape.reason.optional(),
  }),

  issue: z.object({}).passthrough(),

  deliver: z.object({
    received_by_name: z.string().min(1, "who received the goods"),
    received_at: z.string().datetime({ offset: true }).optional().nullable(),
    reservations: z.string().max(2000).optional().nullable(),
    signature_vault_id: z.string().guid().optional().nullable(),
    // How it was confirmed (BIL-10). What each one needs is the service's rule,
    // so the assistant is held to it too.
    proof: z.enum(deliveryProof.PROOFS).optional(),
    message_vault_id: z.string().guid().optional().nullable(),
    reason: z.string().trim().max(500).optional().nullable(),
  }),

  // The copy the client signed, added to a note already delivered.
  signedCopy: z.object({
    signature_vault_id: z.string().guid(),
    received_by_name: z.string().trim().min(1).max(200).optional().nullable(),
    reservations: z.string().max(2000).optional().nullable(),
  }).strict(),

  cancel: z.object({ reason: z.string().min(1, "a cancellation needs a reason") }),
  // A signed note is corrected through its own address, not by the PATCH: it
  // takes the client's signature out of force, and asks for another grant. The
  // reason is what the replaced version says.
  correct: z.object({
    ...headerFields,
    lines: z.array(lineSchema).optional(),
    containers: z.array(containerSchema).optional(),
    reason: filePaper.unlock.shape.reason,
  }),

  // Send for Approval, Withdraw and Send to Client: the rules both papers share.
  approval: filePaper.approval,
  unlock: filePaper.unlock,
  // Before the steps of its file are done: the CEO's, with a reason (16701).
  letThrough: filePaper.unlock,
  send: filePaper.send,

  transition: z.object({
    to: z.enum(["ISSUED", "DELIVERED", "CANCELLED"]),
    reason: z.string().max(2000).optional().nullable(),
    received_by_name: z.string().min(1).optional().nullable(),
  }),
};

// AI-facing: the note is in the URL for the HTTP routes, but an assistant call
// has no URL — it passes one flat object, so the id must be IN the schema.
schemas.aiIssue = z.object({ delivery_note_id: z.string().guid() });
schemas.aiDeliver = schemas.deliver.extend({ delivery_note_id: z.string().guid() });
schemas.aiSignedCopy = schemas.signedCopy.extend({ delivery_note_id: z.string().guid() });
schemas.aiApproval = z.object({ delivery_note_id: z.string().guid() });
schemas.aiUnlock = filePaper.unlock.extend({ delivery_note_id: z.string().guid() });
// The assistant sends the note; asking the client to sign is a person's to tick.
schemas.aiSend = filePaper.send.omit({ sign_online: true, signatory: true, bcc: true, from_connection_id: true, conversation_id: true }).extend({ delivery_note_id: z.string().guid() });

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = {
  create: mw("create"),
  update: mw("update"),
  issue: mw("issue"),
  deliver: mw("deliver"),
  signedCopy: mw("signedCopy"),
  cancel: mw("cancel"),
  correct: mw("correct"),
  transition: mw("transition"),
  approval: mw("approval"),
  unlock: mw("unlock"),
  letThrough: mw("letThrough"),
  send: mw("send"),
  schemas,
};
