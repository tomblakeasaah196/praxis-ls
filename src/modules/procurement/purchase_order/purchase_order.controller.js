"use strict";
const service = require("./purchase_order.service");
const purchaseRequests = require("../purchase_request/purchase_request.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const { enqueueDocument } = require("../../../services/documents/generate");
const { withApproval } = require("../../workflow/pending-approval");
const signingProof = require("../../vault/document_signature/signing-proof.service");
const actor = (req) => req.user || { user_id: null };

/** The states in which somebody's answer is awaited: its approval, or the request to reopen it. */
const WAITING = ["ISSUED_LOCKED", "UNLOCK_REQUESTED"];

/** Header fields that flow through the body into the PO row (10720). */
const HEADER_KEYS = ["currency", "delivery_on", "delivery_location", "payment_means", "pay_days", "bank_block", "air_rate", "adv_paid", "terms", "remarks"];
const headerOf = (b) => {
  const out = {};
  for (const k of HEADER_KEYS) if (b[k] !== undefined) out[k] = b[k];
  return out;
};

/** The request it comes from, or why it has none (BIL-13): only what was sent. */
const originOf = (b) => ({ pr_id: b.pr_id, no_request_reason: b.no_request_reason, no_request_note: b.no_request_note });

module.exports = {
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query)))),
  get: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
    // Whose turn it is while it waits, and whether that is the reader (APP-51).
    res.json({ data: await withApproval(req, row, `purchase_order:${req.params.id}`, WAITING.includes(row.status)) });
  }),
  requests: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => purchaseRequests.toOrder(c, { q: req.query.q, limit: req.query.limit, offset: req.query.offset }, req.scope_ids ?? null)) });
  }),
  request: asyncHandler(async (req, res) => {
    const [row] = await req.tenantDb((c) => purchaseRequests.toOrder(c, { id: req.params.id }, req.scope_ids ?? null));
    if (!row) throw new AppError("NOT_FOUND", "Purchase request not found", 404);
    res.json({ data: row });
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, { prId: b.pr_id, noRequestReason: b.no_request_reason, noRequestNote: b.no_request_note, supplierId: b.supplier_id, dossierId: b.dossier_id, expenseCategory: b.expense_category, items: b.items || [], actor: actor(req), ...headerOf(b) }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.updateDraft(c, { poId: req.params.id, items: b.items || null, patch: { supplier_id: b.supplier_id, dossier_id: b.dossier_id, expense_category: b.expense_category, ...originOf(b), ...headerOf(b) }, actor: actor(req) }));
    res.json({ data });
  }),
  transition: asyncHandler(async (req, res) => {
    const b = req.body;
    // Approving signs: the approver's confirmation and their own signature, read from who is signed in.
    const signing = await signingProof.withMarks(req);
    const data = await req.tenantDb((c) => service.transition(c, { poId: req.params.id, to: b.to, reason: b.reason, entityId: b.entity_id, date: b.date, actor: actor(req), ...signing }));
    // Auto-generate the supplier-facing PO PDF the moment it is issued
    // (DOCUMENT_TEMPLATES_PLAN §6 — final_invoice is the exemplar).
    if (data && data.status === "ISSUED_LOCKED") {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "PURCHASE_ORDER", recordId: req.params.id });
    }
    res.json({ data });
  }),
  unlock: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.unlockTransition(c, { poId: req.params.id, action: b.action, reason: b.reason, actor: actor(req) }));
    res.json({ data });
  }),
};
