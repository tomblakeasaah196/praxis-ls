"use strict";
const service = require("./final_invoice.service");
const page = require("./final_invoice.page");
const files = require("./final_invoice.by-file");
const { MODULE } = require("./final_invoice.events");
const { withApproval } = require("../../workflow/pending-approval");
const { holdsAuthority } = require("../../../middleware/rbac");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const { companySalesVat } = require("../../../shared/finance/sales-vat");
const actor = (req) => req.user || { user_id: null };
/**
 * Whether the person saving may approve invoices (§2.7). Their reason covers any
 * difference from the quotation, an editor's only a larger quantity.
 */
const approves = (req) => holdsAuthority(req, MODULE, "approve", "APPROVER");
module.exports = {
  list: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => service.listPaged(c, req.query)))),
  byFile: asyncHandler(async (req, res) =>
    sendPaged(res, await req.tenantDb((c) => files.listPaged(c, req.validQuery)))),
  byFileTotals: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => files.totals(c, req.validQuery)) })),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => page.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Invoice not found", 404);
    // Whose turn it is while it waits, and whether that is the reader.
    res.json({ data: await withApproval(req, row, `invoice:${req.params.id}`, row.type === "FINAL" && row.status === "SUBMITTED_FOR_APPROVAL") });
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const mayApprove = await approves(req);
    const data = await req.tenantDb((c) => service.createDraft(c, {
      entityId: b.entity_id, clientId: b.client_id, dossierId: b.dossier_id, lines: b.lines || [],
      pricingOverride: b.pricing_override || null, approves: mayApprove, actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const b = req.body;
    const mayApprove = await approves(req);
    const data = await req.tenantDb((c) => service.updateDraft(c, {
      invoiceId: req.params.id, patch: { client_id: b.client_id, dossier_id: b.dossier_id }, lines: b.lines || null,
      pricingOverride: b.pricing_override || null, approves: mayApprove, actor: actor(req),
    }));
    res.json({ data });
  }),
  salesVat: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => companySalesVat(c, { entityId: req.query.entity_id })) })),
  realCosts: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.realCosts(c, { dossierId: req.query.dossier_id, invoiceId: req.query.invoice_id || null })) })),
  alreadyBilled: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.alreadyBilled(c, { dossierId: req.query.dossier_id, invoiceId: req.query.invoice_id || null })) })),
  toBill: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.toBill(c, { dossierId: req.query.dossier_id, invoiceId: req.query.invoice_id || null })) })),
  totals: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.previewTotals(c, { invoiceId: req.params.id, entryDate: req.query.entry_date })) })),
  submit: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.submit(c, {
      invoiceId: req.params.id, entryDate: b.entry_date, sourceDocRef: b.source_doc_ref, slug: (req.tenant && req.tenant.slug) || null, actor: actor(req), ip: req.ip,
    }));
    res.json({ data });
  }),
};
