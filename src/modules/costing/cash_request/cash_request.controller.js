"use strict";

const signingProof = require("../../vault/document_signature/signing-proof.service");
const service = require("./cash_request.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendList } = require("../../../shared/http/paged");
const { sameList } = require("../../../shared/db/query-helpers");
const { enqueueDocument } = require("../../../services/documents/generate");
const { withApproval, withApprovals } = require("../../workflow/pending-approval");
const { holdsAuthority } = require("../../../middleware/rbac");
const events = require("./cash_request.events");
const actor = (req) => req.user || { user_id: null };

/** Context fields that flow through the PATCH body into the request row. */
const CTX_KEYS = ["dossier_id", "costing_id", "beneficiary", "category", "cost_center", "overhead_justification", "remarks", "disbursement_method", "disbursement_details", "currency", "exchange_rate_to_xaf"];
const ctxOf = (b) => {
  const out = {};
  for (const k of CTX_KEYS) if (b[k] !== undefined) out[k] = b[k];
  return out;
};

/** It waits for an answer: on its approval chain, or on the request itself. */
const refOf = (r) => "cash_request:" + r.cash_request_id;
const waits = (r) => ["SUBMITTED", "VALIDATED"].includes(r.status);

/**
 * What is somebody else's to do on this request, whatever rights the reader
 * holds (D4): to pay what they approved, or to approve what they asked for.
 * The CEO may do both. The service refuses the same.
 */
function barredFor(user, r) {
  const me = user && user.is_ceo !== true && user.user_id ? String(user.user_id) : null;
  if (!me) return null;
  if (["APPROVED", "PARTIALLY_DISBURSED"].includes(r.status) && String(r.approver_id) === me) return "PAY";
  return r.status === "VALIDATED" && String(r.requested_by) === me ? "APPROVE" : null;
}

/**
 * Whether this reader may approve, and whether they may pay. Each is a right AND
 * the Signing Authority, asked as the two routes ask it, and neither says
 * anything of the other: whoever approves is not always whoever pays.
 */
async function readerMay(req) {
  // One after the other: they share the request's connection, which moves between LIVE and TEST around each.
  const may_sign = await holdsAuthority(req, events.MODULE, "approve", "APPROVER");
  const may_pay = await holdsAuthority(req, events.MODULE, "disburse", "APPROVER");
  return { may_sign, may_pay };
}

module.exports = {
  // "Request payment" from a source's own screen (TRX-33).
  requestPayment: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.requestPayment(c, {
      sourceKind: b.source_kind, sourceId: b.source_id, amount: b.amount ?? null,
      principalPart: b.principal_part ?? null, interestPart: b.interest_part ?? null, actor: actor(req),
    }));
    res.status(201).json({ data });
  }),
  // The bills whose payment is asked for, for the Payables list (BIL-09).
  askedBills: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.askedBills(c)) })),
  setCashAdvance: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.setCashAdvance(c, { id: req.params.id, isCashAdvance: req.body.is_cash_advance, actor: actor(req) })) })),
  payingAccounts: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.payingAccounts(c)) })),
  list: asyncHandler(async (req, res) => {
    const rows = await withApprovals(req, await req.tenantDb((c) => service.list(c, req.query)), refOf, waits);
    sendList(res, sameList(rows, rows.map((r) => ({ ...r, barred: barredFor(req.user, r) }))));
  }),
  // The KPI strip, over the same filter the page used — so "Approved: 3" means
  // three matching requests, not three on this page.
  kpis: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.kpis(c, req.query)) })),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    res.json({ data: { ...(await withApproval(req, r, refOf(r), waits(r))), barred: barredFor(req.user, r), ...(await readerMay(req)) } });
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.createDraft(c, { dossierId: b.dossier_id, costingId: b.costing_id, requestedBy: b.requested_by, lines: b.lines || [], beneficiary: b.beneficiary, category: b.category, costCenter: b.cost_center, overheadJustification: b.overhead_justification, remarks: b.remarks, disbursementMethod: b.disbursement_method, disbursementDetails: b.disbursement_details, currency: b.currency, exchangeRateToXaf: b.exchange_rate_to_xaf, isCashAdvance: b.is_cash_advance, actor: actor(req) }));
    res.status(201).json({ data });
  }),
  update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { id: req.params.id, lines: req.body.lines || null, patch: ctxOf(req.body), actor: actor(req) })) })),
  importCosting: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.importCostingLines(c, { id: req.params.id, actor: actor(req) })) })),
  transition: asyncHandler(async (req, res) => {
    const b = req.body;
    const proof = await signingProof.fromRequest(req);
    const data = await req.tenantDb((c) => service.transition(c, { id: req.params.id, to: b.to, entityId: b.entity_id, date: b.date, reason: b.reason, overBudgetReason: b.over_budget_reason, actor: actor(req), proof }));
    // Submitting captures the request and approving gives it its number: its PDF is made at both.
    if (data && ["SUBMITTED", "APPROVED"].includes(b.to)) {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_REQUEST", recordId: req.params.id });
    }
    // A payroll paid by its request: the payslips go out as they did when the
    // run was marked paid by hand. The job mails only a run that is DISBURSED,
    // so a part payment queues nothing that sends.
    const cr = data && data.cash_request;
    if (cr && cr.source_kind === "PAYROLL" && cr.source_id) {
      const payslipMail = require("../../hr/payroll/payslip.mail");
      await payslipMail.queueRun({ tenantMeta: req.tenant, env: req.env || "live", runId: cr.source_id, origin: `${req.protocol}://${req.get("host")}` });
    }
    res.json({ data });
  }),
  disburse: asyncHandler(async (req, res) => {
    const b = req.body;
    const data = await req.tenantDb((c) => service.disburse(c, { id: req.params.id, amount: b.amount === undefined ? null : b.amount, accountAmount: b.account_amount ?? null, entityId: b.entity_id || null, entryDate: b.entry_date, treasuryAccountId: b.treasury_account_id, holderUserId: b.holder_user_id, memo: b.memo || null, actor: actor(req), ip: req.ip }));
    /*
     * The receipt for THIS instalment (12773). The service captured the vault
     * row and sealed it inside the transaction; the bytes are rendered out of
     * band here, exactly as the voucher's are on submit — a PDF render must
     * never sit inside a transaction that has money in it.
     *
     * The VOUCHER is re-rendered too: its payments table and its balance have
     * both just changed, and the copy in the file would otherwise disagree with
     * the ledger from the moment the first franc left.
     */
    if (data && data.payment) {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_PAYMENT_RECEIPT", recordId: data.payment.cash_request_payment_id });
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_REQUEST", recordId: req.params.id });
    }
    // A payroll paid by its request: the payslips go out as they did when the
    // run was marked paid by hand. The job mails only a run that is DISBURSED,
    // so a part payment queues nothing that sends.
    const cr = data && data.cash_request;
    if (cr && cr.source_kind === "PAYROLL" && cr.source_id) {
      const payslipMail = require("../../hr/payroll/payslip.mail");
      await payslipMail.queueRun({ tenantMeta: req.tenant, env: req.env || "live", runId: cr.source_id, origin: `${req.protocol}://${req.get("host")}` });
    }
    res.json({ data });
  }),
  justify: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.justify(c, { id: req.params.id, lines: req.body.lines || [], entityId: req.body.entity_id || null, entryDate: req.body.entry_date || null, actor: actor(req), ip: req.ip })) })),
  // 15570: Finance confirms what the requester submitted (which posts), or
  // sends it back with a reason. Neither may be done by the requester, the
  // submitter or the holder of the advance (the service refuses them).
  confirmJustification: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.confirmJustification(c, { id: req.params.id, entityId: req.body.entity_id || null, entryDate: req.body.entry_date || null, actor: actor(req), ip: req.ip })) })),
  returnJustification: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.returnJustification(c, { id: req.params.id, reason: req.body.reason, actor: actor(req), ip: req.ip })) })),
  // Settle a part-paid request at what actually moved, releasing the rest of the
  // commitment back to the file's budget (12771).
  closeBalance: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.closeBalance(c, { id: req.params.id, reason: req.body.reason, actor: actor(req) })) })),
  // The holder acknowledging one instalment — the third signature on the
  // voucher, recorded per tranche because each is handed over separately.
  acknowledge: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.acknowledgeReceipt(c, { id: req.params.id, paymentId: req.params.paymentId, ackKind: req.body.ack_kind, receivedBy: req.body.received_by, actor: actor(req) })) })),
};
