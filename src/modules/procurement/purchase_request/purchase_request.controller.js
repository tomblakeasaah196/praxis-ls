// search:none — purchase requests become purchase orders, which ⌘K finds; open requests are a short queue on Procurement › Requests.
"use strict";
const service = require("./purchase_request.service");
const page = require("./purchase_request.page");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const { withDepartment } = require("../../../shared/rbac/department-scope");
const { enqueueDocument } = require("../../../services/documents/generate");
const { pendingApprovalFor } = require("../../workflow/pending-approval");
const signingProof = require("../../vault/document_signature/signing-proof.service");
const actor = (req) => req.user || { user_id: null };
const me = (req) => (req.user && req.user.user_id) || null;
/** Its PDF, made when it is sent for approval and again once its number is on it. */
const draw = (req) => enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "PURCHASE_REQUEST", recordId: req.params.id });
module.exports = {
  // My purchase requests (TRX-72). The requester is the session's user, always.
  listMine: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listMine(c, me(req), req.query)) })),
  getMine: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.getMine(c, me(req), req.params.id)) })),
  createMine: asyncHandler(async (req, res) => {
    const b = await withDepartment(req, req.body);
    const data = await req.tenantDb((c) => service.createMine(c, { department: b.department, scopeId: b.scope_id, justification: b.justification, lines: b.lines, actor: actor(req) }));
    res.status(201).json({ data });
  }),
  updateMine: asyncHandler(async (req, res) => {
    const { lines, ...patch } = await withDepartment(req, req.body);
    res.json({ data: await req.tenantDb((c) => service.updateMine(c, { id: req.params.id, patch, lines, actor: actor(req) })) });
  }),
  submitMine: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.submitMine(c, { id: req.params.id, actor: actor(req) }));
    if (data) draw(req);
    res.json({ data });
  }),
  list: asyncHandler(async (req, res) => sendList(res, await req.tenantDb((c) => service.list(c, req.query, req.scope_ids ?? null)))),
  get: asyncHandler(async (req, res) => {
    // Asked first: whoever it waits for reads it, whatever part of the company they are held to.
    const approval = await pendingApprovalFor(req, "purchase_request:" + req.params.id);
    const row = await req.tenantDb((c) => page.get(c, req.params.id, { scopeIds: req.scope_ids ?? null, userId: me(req), decides: approval?.may_decide === true }));
    if (!row) throw new AppError("NOT_FOUND", "Purchase request not found", 404);
    res.json({ data: { ...row, approval } });
  }),
  create: asyncHandler(async (req, res) => {
    // Department is a scope (0490), checked against the mode's own departments
    // (15460): see shared/rbac/department-scope.js.
    const b = await withDepartment(req, req.body);
    const data = await req.tenantDb((c) => service.createDraft(c, { requestedBy: b.requested_by, department: b.department, scopeId: b.scope_id, justification: b.justification, lines: b.lines, actor: actor(req) }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => {
    const { lines, ...patch } = await withDepartment(req, req.body);
    res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { id: req.params.id, patch, lines, actor: actor(req), scopeIds: req.scope_ids ?? null })) });
  }),
  transition: asyncHandler(async (req, res) => {
    const b = req.body;
    // Approving signs: the approver's confirmation and their own signature, read from who is signed in.
    const signing = await signingProof.withMarks(req);
    const data = await req.tenantDb((c) => service.transition(c, { id: req.params.id, to: b.to, reason: b.reason, entityId: b.entity_id, date: b.date, actor: actor(req), ...signing }));
    if (data && ["SUBMITTED", "APPROVED"].includes(b.to)) draw(req);
    res.json({ data });
  }),
};
