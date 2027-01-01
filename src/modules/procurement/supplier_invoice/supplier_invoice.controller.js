"use strict";
const service = require("./supplier_invoice.service");
const page = require("./supplier_invoice.page");
const { withApproval } = require("../../workflow/pending-approval");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };
module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => page.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
    // Whose turn it is while it waits, and whether that is the reader.
    res.json({ data: await withApproval(req, row, `supplier_invoice:${req.params.id}`, Boolean(row.standing && row.standing.waiting)) });
  }),
  chargeBooking: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.chargeBooking(c, req.params.id)) })),
  budgetLines: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.budgetLines(c, { dossierId: req.query.dossier_id, exceptBill: req.query.except_bill || null })) })),
  ordersToBill: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.ordersToBill(c, req.query)) })),
  orderToBill: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.orderToBill(c, req.params.id)) })),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, {
      entityId: b.entity_id, supplierId: b.supplier_id, poId: b.po_id, noPoReason: b.no_po_reason, noPoNote: b.no_po_note, grnId: b.grn_id, dossierId: b.dossier_id,
      supplierRef: b.supplier_ref, currency: b.currency, vatTotal: b.vat_total, whtTotal: b.wht_total, invoiceDate: b.invoice_date, dueOn: b.due_on, acceptAlike: b.accept_alike === true, lines: b.lines || [], actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const { lines, ...patch } = req.body;
    res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { supplierInvoiceId: req.params.id, patch, lines, actor: actor(req) })) });
  }),
  submit: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.submit(c, { supplierInvoiceId: req.params.id, entryDate: req.body.entry_date, actor: actor(req) })) })),
  refuse: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => page.refuse(c, { supplierInvoiceId: req.params.id, reason: req.body.reason, actor: actor(req) })) })),
  match: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.match(c, { supplierInvoiceId: req.params.id, actor: actor(req) })) })),
  post: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.post(c, { supplierInvoiceId: req.params.id, entryDate: b.entry_date, sourceDocRef: b.source_doc_ref, actor: actor(req), ip: req.ip }));
    res.json({ data });
  }),
  reverse: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.reverse(c, { supplierInvoiceId: req.params.id, reason: b.reason, entryDate: b.entry_date, actor: actor(req), ip: req.ip }));
    res.json({ data });
  }),
};
