// search:none — goods-received notes are opened from the purchase order they receive, which ⌘K finds by number.
"use strict";
const service = require("./goods_received.service");
const page = require("./goods_received.page");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const { withApproval } = require("../../workflow/pending-approval");
const { enqueueDocument } = require("../../../services/documents/generate");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const actor = (req) => req.user || { user_id: null };
module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => page.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Goods received note not found", 404);
    // Its paper waits under its own name, the one its signature goes by.
    res.json({ data: await withApproval(req, row, "goods_received:" + row.grn_id, row.paper?.state === "WAITING") });
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.record(c, {
      poId: b.po_id, receivedBy: b.received_by, supplierInvoiceRef: b.supplier_invoice_ref,
      entityId: b.entity_id, date: b.date, lines: b.lines || [], note: b.note, deliveryNoteId: b.delivery_note_id || null, actor: actor(req),
    }));
    // The GRN is a document the moment it is recorded — mint its PDF.
    if (data && data.grn_id) {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "GOODS_RECEIVED", recordId: data.grn_id });
    }
    res.status(201).json({ data });
  }),
  deliveryNotes: asyncHandler(async (req, res) => {
    const poId = String(req.query.po_id || "");
    if (!UUID.test(poId)) throw new AppError("VALIDATION_ERROR", "po_id is required", 422);
    res.json({ data: await req.tenantDb((c) => service.deliveryNotes(c, { poId })) });
  }),
  deliveryNote: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.linkDeliveryNote(c, { id: req.params.id, deliveryNoteId: req.body.delivery_note_id, actor: actor(req) })) });
  }),
  sendToWarehouse: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.sendToWarehouse(c, { id: req.params.id, actor: actor(req) }));
    res.json({ data });
  }),
};
