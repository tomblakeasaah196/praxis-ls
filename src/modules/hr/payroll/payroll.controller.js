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
const { sendListOrPage } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };
const mySignature = require("../../vault/my_signature/my_signature.service");
const payslipSeal = require("./payslip.seal");
const payslipMail = require("./payslip.mail");
const payListOf = require("./payroll.paylist");
const pay = require("./payroll.pay");
const { withApproval } = require("../../workflow/pending-approval");
const { canSeeRegistrations } = require("../../master/_shared/confidential");
/** The host the employee opens the acknowledgement link on: the one the payroll officer is using. */
const origin = (req) => `${req.protocol}://${req.get("host")}`;

/**
 * Send an advance agreement's PDF (B-09). The language is in the filename and
 * in a header, so the screen can say which printing arrived; `disposition` is
 * `attachment` for the employee's own copy and `inline` for HR's, as before.
 */
function sendAgreement(res, out, disposition) {
  const suffix = out.language ? `-${out.language}` : "";
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `${disposition}; filename="advance-agreement-${out.number}${suffix}.pdf"`);
  if (out.language) res.setHeader("X-Agreement-Language", out.language);
  if (out.signed_language) res.setHeader("X-Agreement-Signed-Language", out.signed_language);
  res.send(out.buffer);
}
/** What both agreement reads take from the request: the printing, and where the QR should resolve. */
const agreementOpts = (req) => ({
  id: req.params.requestId,
  actor: actor(req),
  language: (req.validatedQuery && req.validatedQuery.lang) || null,
  origin: origin(req),
  env: req.env,
});

module.exports = {
  // `limit` asks for a page and its true count (X-Total-Count); without it the
  // answer is the list, as it always was.
  list: asyncHandler(async (req, res) =>
    sendListOrPage(req, res, {
      whole: () => req.tenantDb((c) => service.list(c, req.query)),
      page: () => req.tenantDb((c) => service.listPage(c, req.query)),
    })),
  mine: asyncHandler(async (req, res) => {
    // `limit` asks for a page and its total (X-Total-Count); without it the
    // answer is the whole list, as it always was.
    if (req.query.limit === undefined) {
      return res.json({ data: await req.tenantDb((c) => service.myPayslips(c, req.user.employee_id)) });
    }
    const out = await req.tenantDb((c) => service.myPayslipsPage(c, req.user.employee_id, req.query));
    res.set("X-Total-Count", String(out.total));
    return res.json({ data: out.rows });
  }),
  /** The manager's view of one employee's payslip history (profile 360). */
  employeePayslips: asyncHandler(async (req, res) => {
    await pay.assertSeesPayslips(req);
    res.json({ data: await req.tenantDb((c) => service.employeePayslips(c, req.params.employeeId)) });
  }),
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
    // Whose answer it waits for: its page offers Approve and Reject to them alone (APP-50).
    const run = await withApproval(req, r, `payroll_run:${req.params.id}`, r.status === "SUBMITTED");
    res.json({ data: await pay.forReader(req, run) });
  }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await pay.forReader(req, await req.tenantDb((c) => service.createRun(c, { data: req.body, actor: actor(req) }))) })),
  compute: asyncHandler(async (req, res) => res.json({ data: await pay.forReader(req, await req.tenantDb((c) => service.compute(c, { id: req.params.id, config: req.body?.config || null, actor: actor(req) }))) })),
  listConfig: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listConfig(c, { entityId: req.query.entity_id })) })),
  /* The rates that WILL be used and which layer each came from — default, the
     accountant's tax code, or this entity's override (meeting 7, 01:20:56). */
  rates: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.rates(c)) })),
  effectiveRates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.effectiveRates(c, { entityId: req.query.entity_id, asOf: req.query.as_of || null })) })),
  saveConfig: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.saveConfig(c, { entityId: req.body.entity_id, effectiveDate: req.body.effective_date, config: req.body.config || {}, actor: actor(req) })) })),
  /*
   * Validating seals every payslip in the validator's own name (14820), so
   * their My Signature is read here, on the identity connection, from the
   * session's user and never from the body; and their one confirmation is
   * verified here too, before the tenant transaction. Marking the run Paid
   * queues the payslip emails AFTER the transaction has committed.
   */
  setStatus: asyncHandler(async (req, res) => {
    const status = req.body.status;
    const proof = status === "VALIDATED" ? await signingProof.fromRequest(req) : null;
    const marks = status === "VALIDATED" && req.user && req.user.user_id
      ? await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id))
      : null;
    const data = await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, status, actor: actor(req), marks, proof }));
    if (status === "DISBURSED") {
      await payslipMail.queueRun({ tenantMeta: req.tenant, env: req.env || "live", runId: req.params.id, origin: origin(req) });
    }
    res.json({ data: await pay.forReader(req, data) });
  }),
  /* Cancel and redo, before anybody is paid; discard; and a paid payslip put
     right on the next one (owner, 22/12/2026). */
  cancel: asyncHandler(async (req, res) =>
    res.json({ data: await pay.forReader(req, await req.tenantDb((c) => service.cancelRun(c, { id: req.params.id, reason: req.body.reason, actor: actor(req) }))) })),
  discard: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.discardRun(c, { id: req.params.id, actor: actor(req) })) })),
  correct: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.correct(c, { runItemId: req.params.runItemId, ...req.body, actor: actor(req) })) })),
  withdrawArrears: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.withdrawArrears(c, { runItemId: req.params.runItemId, actor: actor(req) })) })),
  /* The Pay List, on screen or as a file for the bank (PAY-11). */
  payList: asyncHandler(async (req, res) => {
    const { format, lang } = req.validatedQuery;
    if (format === "json") return res.json({ data: await req.tenantDb((c) => payListOf.payList(c, { id: req.params.id })) });
    const registrationNumbers = await canSeeRegistrations(req);
    const out = await req.tenantDb((c) => payListOf.exportList(c, {
      id: req.params.id, format, language: lang || null, env: req.env, actor: actor(req), registrationNumbers,
    }));
    res.setHeader("Content-Type", out.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${out.filename}"`);
    return res.send(out.buffer);
  }),
  /* Post to the Ledger, for a run validated without its entry (PAY-01). */
  postMissed: asyncHandler(async (req, res) =>
    res.json({ data: await pay.forReader(req, await req.tenantDb((c) => service.postMissed(c, { id: req.params.id, actor: actor(req) }))) })),
  /* Send the run's payslips that have not gone yet (a fixed address, a mail
     server that was down). The same job, the same once-each stamp. */
  sendPayslips: asyncHandler(async (req, res) => {
    const run = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (run.status !== "DISBURSED") throw new AppError("RUN_NOT_PAID", "Payslips are emailed once the run is marked Paid.", 422);
    await payslipMail.queueRun({ tenantMeta: req.tenant, env: req.env || "live", runId: req.params.id, origin: origin(req) });
    res.status(202).json({ data: { queued: true } });
  }),
  /* The employee confirms receipt of their own payslip, with their own
     signature (14820). Ownership is checked in the service. */
  acknowledgePayslip: asyncHandler(async (req, res) => {
    const proof = await signingProof.fromRequest(req);
    const marks = await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id));
    const data = await req.tenantDb((c) => payslipSeal.acknowledge(c, {
      runItemId: req.params.runItemId, actor: req.user || {}, marks, proof,
      ip: req.ip || null, userAgent: req.get("user-agent") || null,
    }));
    res.status(201).json({ data });
  }),

  /* ── Salary advances (0698) ── */
  listAdvances: asyncHandler(async (req, res) =>
    sendListOrPage(req, res, {
      whole: () => req.tenantDb((c) => advances.list(c, req.query)),
      page: () => req.tenantDb((c) => advances.listPage(c, req.query)),
    })),
  /** What the Deductions tab totals, over every deduction and not the page in view. */
  advancesSummary: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.deductionsSummary(c)) })),
  // The caller's own — "what do I still owe?" is theirs to know without a grant
  // over everybody else's advances.
  myAdvances: asyncHandler(async (req, res) => {
    if (req.query.limit === undefined) {
      return res.json({ data: await req.tenantDb((c) => advances.mine(c, req.user.employee_id)) });
    }
    const out = await req.tenantDb((c) => advances.minePage(c, req.user.employee_id, req.query));
    res.set("X-Total-Count", String(out.total));
    return res.json({ data: out.rows });
  }),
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
  myAdvanceRequests: asyncHandler(async (req, res) => {
    if (req.query.limit === undefined) {
      return res.json({ data: await req.tenantDb((c) => advanceRequests.mine(c, req.user.employee_id)) });
    }
    const out = await req.tenantDb((c) => advanceRequests.minePage(c, req.user.employee_id, req.query));
    res.set("X-Total-Count", String(out.total));
    return res.json({ data: out.rows });
  }),
  requestAdvance: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => advanceRequests.requestMine(c, { data: req.body, actor: actor(req) })) })),
  signAdvanceRequest: asyncHandler(async (req, res) => {
    // The passkey is verified on the identity connection BEFORE the tenant
    // transaction (signing-proof.fromRequest), as every signing route does.
    const proof = await signingProof.fromRequest(req);
    // Apply My Signature (14800), as a payslip's receipt does: the employee's
    // own marks, loaded on the identity connection from the SESSION's user.
    const marks = await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id));
    const data = await req.tenantDb((c) => advanceRequests.signMine(c, {
      id: req.params.requestId,
      marks,
      addNameStamp: req.body.add_name_stamp === true,
      // The language the employee read and signed in (B-09).
      language: req.body.language || null,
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
    const out = await req.tenantDb((c) => advanceRequests.agreementPdf(c, { ...agreementOpts(req), own: true }));
    sendAgreement(res, out, "attachment");
  }),
  myAdvanceAgreementView: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.agreementView(c, { ...agreementOpts(req), own: true })) })),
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
    const out = await req.tenantDb((c) => advanceRequests.agreementPdf(c, agreementOpts(req)));
    sendAgreement(res, out, "inline");
  }),
  advanceRequestAgreementView: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => advanceRequests.agreementView(c, agreementOpts(req))) })),
  cancelAdvance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => advances.cancel(c, { id: req.params.advanceId, reason: req.body.reason, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Deduction not found", 404);
    res.json({ data: row });
  }),
  updateAdvance: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => advances.update(c, { id: req.params.advanceId, patch: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Advance not found", 404);
    res.json({ data: row });
  }),
};
