"use strict";
/**
 * MOD-32 event keys. Seeded in `migrations/tenant/10696_delivery_note_events.sql`
 * and, for its approval and its email, in 15754,
 * for its correction and the client's refusal in 15911.
 *
 * DELIVERED is the one worth wiring a milestone to: it is the only key that
 * means goods actually reached the client. `CREATED` means somebody opened a
 * form.
 */
module.exports = {
  MODULE: "MOD-32",
  CREATED: "delivery_note.created",
  UPDATED: "delivery_note.updated",
  // Send for Approval, and Send to Client. MAIL_FAILED is the audit trail's:
  // the note went nowhere, and the page says so.
  SUBMITTED: "delivery_note.submitted",
  SENT: "delivery_note.sent",
  MAIL_FAILED: "delivery_note.mail_failed",
  ISSUED: "delivery_note.issued",
  // An approved note opened again to be corrected, with its reason (15911).
  UNLOCKED: "delivery_note.unlocked",
  // The client was asked to sign it online, and said no.
  REFUSED: "delivery_note.refused",
  // The CEO let it leave before its file's steps were done, and why (16701): on
  // the note's trail, and on the file's. The trail's only.
  LET_THROUGH: "delivery_note.let_through",
  FILE_LET_THROUGH: "dossier.delivery_let_through",
  // On the FILE's trail: issuing the note gave its containers the day they left.
  LEFT_PORT: "dossier.containers_left_port",
  DELIVERED: "delivery_note.delivered",
  // The copy the client signed, added to a note delivered without it (BIL-10). The trail's only.
  SIGNED_COPY: "delivery_note.signed_copy_added",
  CANCELLED: "delivery_note.cancelled",
  ARCHIVED: "delivery_note.archived",
};
