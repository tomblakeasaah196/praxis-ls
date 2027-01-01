"use strict";
const service = require("./credit_note.service");
const page = require("./credit_note.page");
const { withApproval } = require("../../workflow/pending-approval");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };

module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => page.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Credit note not found", 404);
    // Whose turn it is while it waits, and whether that is the reader.
    res.json({ data: await withApproval(req, r, `credit_note:${req.params.id}`, r.status === "SUBMITTED_FOR_APPROVAL") });
  }),
  totals: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.previewTotals(c, { creditNoteId: req.params.id, entryDate: req.query.entry_date })) })),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, { entityId: b.entity_id, clientId: b.client_id, dossierId: b.dossier_id, reversesInvoiceId: b.reverses_invoice_id, lines: b.lines, actor: actor(req) }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const b = req.body;
    res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { creditNoteId: req.params.id, patch: b, lines: b.lines || null, actor: actor(req) })) });
  }),
  submit: asyncHandler(async (req, res) => {
    const b = req.body || {};
    res.json({ data: await req.tenantDb((c) => service.submit(c, { creditNoteId: req.params.id, entryDate: b.entry_date, actor: actor(req), ip: req.ip })) });
  }),
  post: asyncHandler(async (req, res) => {
    const b = req.body || {};
    res.json({ data: await req.tenantDb((c) => service.post(c, { creditNoteId: req.params.id, entryDate: b.entry_date, sourceDocRef: b.source_doc_ref, actor: actor(req) })) });
  }),
};
