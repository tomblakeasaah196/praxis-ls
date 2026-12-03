// search:none — payroll runs are one per period and entity, opened from Payroll by month.
/** Payroll (MOD-17) HTTP handlers — thin: req.tenantDb → service. */
"use strict";
const service = require("./payroll.service");
const advances = require("./salary_advance.service");
const advanceRequests = require("./advance_request.service");
const signingProof = require("../../vault/document_signature/signing-proof.service");
const { enqueueDocument } = require("../../../services/documents/generate");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { readUpload } = require("../../../shared/http/upload.middleware");
const actor = (req) => req.user || { user_id: null };

module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) })),
  mine: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.myPayslips(c, req.user.employee_id)) })),
  /** The manager's view of one employee's payslip history (profile 360). */
  employeePayslips: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.employeePayslips(c, req.params.employeeId)) })),
  // Self-service payslip PDF — ownership checked in the service (run item must
  // belong to the caller's employee record).
  ownPayslipPdf: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.ownPayslipPdf(c, { runItemId: req.params.runItemId, actor: req.user || {} }));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="payslip-${out.doc.period_code}.pdf"`);
    if (out.verify) res.setHeader("X-Praxis-Verify", out.verify);
    res.send(out.buffer);
  }),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    res.json({ data: r });
  }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createRun(c, { data: req.body, actor: actor(req) })) })),
  compute: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.compute(c, { id: req.params.id, config: req.body?.config || null, actor: actor(req) })) })),
  listConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listConfig(c, { entityId: req.query.entity_id })) })),
  /* The rates that WILL be used and which layer each came from — default, the
     accountant's tax code, or this entity's override (meeting 7, 01:20:56). */
  effectiveRates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.effectiveRates(c, { entityId: req.query.entity_id, asOf: req.query.as_of || null })) })),
  saveConfig: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.saveConfig(c, { entityId: req.body.entity_id, effectiveDate: req.body.effective_date, config: req.body.config || {}, actor: actor(req) })) })),
  setStatus: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, status: req.body.status, actor: actor(req) })) })),

  /* ── Salary advances (0698) ── */
  listAdvances: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advances.list(c, req.query)) })),
  // The caller's own — "what do I still owe?" is theirs to know without a grant
  // over everybody else's advances.
  myAdvances: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advances.mine(c, req.user.employee_id)) })),
  getAdvance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => advances.get(c, req.params.advanceId));
    if (!row) throw new AppError("NOT_FOUND", "Advance not found", 404);
    res.json({ data: row });
  }),
  createAdvance: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => advances.create(c, { data: req.body, actor: actor(req) })) })),
  /* The scan behind a deduction (14790). Multipart on `file`; the legacy base64
     body on `data_url` still works, as it does on POST /documents. */
  attachEvidence: asyncHandler(async (req, res) => {
    // readUpload takes the multipart file, or a legacy data URL and its name.
    const file = readUpload(req);
    if (!file) throw new AppError("BAD_FILE", "Choose a file to attach as evidence", 400);
    const row = await req.tenantDb((c) => advances.attachEvidence(c, {
      id: req.params.advanceId,
      file,
      slug: req.tenant && req.tenant.slug,
      actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Deduction not found", 404);
    res.status(201).json({ data: row });
  }),
  evidence: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => advances.evidence(c, req.params.advanceId));
    if (!out) throw new AppError("NOT_FOUND", "No evidence is filed for this deduction", 404);
    const { fileMeta } = require("../../vault/document_vault/document_vault.controller");
    const meta = fileMeta(out.doc);
    res.setHeader("Content-Type", meta.contentType);
    res.setHeader("Content-Disposition", `inline; filename="${meta.filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(out.buffer);
  }),
  /* ── An employee's own advance request (14810) ── */
  myAdvanceRequests: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.mine(c, req.user.employee_id)) })),
  requestAdvance: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => advanceRequests.requestMine(c, { data: req.body, actor: actor(req) })) })),
  signAdvanceRequest: asyncHandler(async (req, res) => {
    // The passkey is verified on the identity connection BEFORE the tenant
    // transaction (signing-proof.fromRequest), as every signing route does.
    const proof = await signingProof.fromRequest(req);
    const data = await req.tenantDb((c) => advanceRequests.signMine(c, {
      id: req.params.requestId,
      markImageB64: req.body.mark_image_b64,
      proof,
      actor: actor(req),
      // Captured from the connection, never from the body (§3.13).
      ip: req.ip,
      userAgent: req.get("user-agent") || null,
    }));
    // The signed agreement's PDF, out of band: a render never sits inside the
    // signing transaction. It fills the vault row the signature points at.
    enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "SALARY_ADVANCE_AGREEMENT", recordId: req.params.requestId });
    res.json({ data });
  }),
  cancelAdvanceRequest: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.cancelMine(c, { id: req.params.requestId, actor: actor(req) })) })),
  myAdvanceAgreement: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => advanceRequests.agreementPdf(c, { id: req.params.requestId, actor: actor(req), own: true }));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="advance-agreement-${out.number}.pdf"`);
    res.send(out.buffer);
  }),
  listAdvanceRequests: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.list(c, req.query)) })),
  getAdvanceRequest: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => advanceRequests.get(c, req.params.requestId));
    if (!row) throw new AppError("NOT_FOUND", "Advance request not found", 404);
    res.json({ data: row });
  }),
  approveAdvanceRequest: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.approve(c, { id: req.params.requestId, actor: actor(req) })) })),
  declineAdvanceRequest: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.decline(c, { id: req.params.requestId, reason: req.body.reason, actor: actor(req) })) })),
  advanceRequestAgreement: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => advanceRequests.agreementPdf(c, { id: req.params.requestId, actor: actor(req) }));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="advance-agreement-${out.number}.pdf"`);
    res.send(out.buffer);
  }),
  updateAdvance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => advances.update(c, { id: req.params.advanceId, patch: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Advance not found", 404);
    res.json({ data: row });
  }),
};
