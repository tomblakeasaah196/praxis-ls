/**
 * AI action manifest (AI_ARCHITECTURE §2) for credit notes (MOD-51).
 *
 * A credit note is how a posted FINAL invoice is undone — the ledger is never
 * edited in place (KB §23.16) — so "cancel that invoice" is one of the things
 * an operator most often asks for in words. It had no manifest, so the
 * assistant could neither find one nor raise one.
 */
"use strict";

const service = require("./credit_note.service");
const validator = require("./credit_note.validator");

const MOD = "MOD-51";

module.exports = {
  entity: "credit_note",
  module_key: MOD,
  screens: [],

  reads: [
    { key: "list_credit_notes", service: service.list, permission: { module: MOD, action: "view" }, describe: "List credit notes (filter by entity, client, dossier or status)." },
    { key: "get_credit_note", service: service.get, permission: { module: MOD, action: "view" }, describe: "Get one credit note by id, with its lines." },
  ],

  writes: [
    {
      key: "draft_credit_note",
      service: (c, p, actor) => service.createDraft(c, { entityId: p.entity_id, clientId: p.client_id, dossierId: p.dossier_id, reversesInvoiceId: p.reverses_invoice_id, lines: p.lines || [], actor }),
      schema: validator.schemas.create,
      permission: { module: MOD, action: "create" },
      confirm: true,
      describe: "Draft a credit note, optionally against the posted FINAL invoice it reverses, whose client and operations file it then takes. Without one, client_id is needed before it can be submitted. Nothing posts until it is approved.",
    },
    {
      key: "update_credit_note",
      service: (c, p, actor) => (({ credit_note_id, lines, ...patch }) => service.updateDraft(c, { creditNoteId: credit_note_id, patch, lines: lines === undefined ? null : lines, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Edit a DRAFT credit note by id (client, dossier, the invoice it reverses, or its lines).",
    },
    {
      key: "submit_credit_note",
      service: (c, p, actor) => service.submit(c, { creditNoteId: p.credit_note_id, entryDate: p.entry_date, actor }),
      schema: validator.schemas.aiSubmit,
      permission: { module: MOD, action: "edit" },
      confirm: true,
      describe: "Send a DRAFT credit note for approval by id, dated entry_date (today when left out). It takes nothing off the invoice until its approver approves it: it is then numbered, posted and signed by them. One that was refused is corrected and submitted again.",
    },
    {
      key: "post_credit_note",
      service: (c, p, actor) => service.post(c, { creditNoteId: p.credit_note_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }),
      schema: validator.schemas.aiPost,
      permission: { module: MOD, action: "approve" },
      confirm: true,
      describe: "Post a credit note by id, only in a company with no approval chain on credit notes: allocate its number and write the reversing sale entry to the ledger, on the client's own account. With a chain, use submit_credit_note.",
    },
  ],
};
