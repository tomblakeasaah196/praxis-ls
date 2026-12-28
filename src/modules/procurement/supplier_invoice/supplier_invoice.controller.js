"use strict";
const service = require("./supplier_invoice.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { enqueueDocument } = require("../../../services/documents/generate");
const actor = (req) => req.user || { user_id: null };
module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
    res.json({ data: row });
  }),
  chargeBooking: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.chargeBooking(c, req.params.id)) })),
  ordersToBill: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.ordersToBill(c, req.query)) })),
  orderToBill: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.orderToBill(c, req.params.id)) })),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, {
      entityId: b.entity_id, supplierId: b.supplier_id, poId: b.po_id, noPoReason: b.no_po_reason, noPoNote: b.no_po_note, grnId: b.grn_id, dossierId: b.dossier_id,
      supplierRef: b.supplier_ref, currency: b.currency, vatTotal: b.vat_total, whtTotal: b.wht_total, invoiceDate: b.invoice_date, dueOn: b.due_on, lines: b.lines || [], actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const { lines, ...patch } = req.body;
    res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { supplierInvoiceId: req.params.id, patch, lines, actor: actor(req) })) });
  }),
  submit: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.submit(c, { supplierInvoiceId: req.params.id, entryDate: req.body.entry_date, actor: actor(req) })) })),
  match: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.match(c, { supplierInvoiceId: req.params.id, actor: actor(req) })) })),
  post: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.post(c, { supplierInvoiceId: req.params.id, entryDate: b.entry_date, sourceDocRef: b.source_doc_ref, actor: actor(req), ip: req.ip }));
    // Auto-generate the supplier-invoice PDF when it hits the ledger.
    if (data && data.supplier_invoice && data.supplier_invoice.status === "POSTED_LOCKED") {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "SUPPLIER_INVOICE", recordId: req.params.id });
    }
    res.json({ data });
  }),
  reverse: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.reverse(c, { supplierInvoiceId: req.params.id, reason: b.reason, entryDate: b.entry_date, actor: actor(req), ip: req.ip }));
    res.json({ data });
  }),
};
