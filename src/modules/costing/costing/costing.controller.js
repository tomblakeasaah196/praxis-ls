"use strict";

const signingProof = require("../../vault/document_signature/signing-proof.service");
const { withApproval } = require("../../workflow/pending-approval");
const service = require("./costing.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const actor = (req) => req.user || { user_id: null };
// The shipment-details projection is label-bearing, so the sheet renders in the
// reader's language. Same accessor as transit_order.controller.js:6.
const lang = (req) => (req.query && req.query.lang === "fr" ? "fr" : "en");
/** The validated filter, or the raw query for callers mounted without the
 *  middleware (there are none today; the fallback keeps the read total). */
const q = (req) => req.validQuery || req.query;
module.exports = {
  list: asyncHandler(async (req, res) => sendPaged(res, await req.tenantDb((c) => service.listPaged(c, q(req))))),
  // The KPI strip, over the same filter the page used — so "Approved: 3" means
  // three matching costings, not three on this page.
  kpis: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.kpis(c, q(req))) })),
  validators: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.validatorCandidates(c)) })),
  // Read-only: returns a PROPOSAL. Nothing is written until the person picks.
  suggest: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.suggestLines(c, q(req))) })),
  fxRate: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.fxRate(c, q(req))) })),
  priceLine: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.priceLine(c, q(req))) })),
  // With whose answer it waits for: the sheet itself, the version that would take
  // its place (15872), or a request to open it again.
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id, { lang: lang(req) }));
    if (!r) throw new AppError("NOT_FOUND", "Costing not found", 404);
    const waiting = Boolean(r.next_version) || ["SUBMITTED_FOR_APPROVAL", "UNLOCK_REQUESTED"].includes(r.status);
    res.json({ data: await withApproval(req, r, `costing:${r.costing_id}`, waiting) });
  }),
  // The budget ledger for one sheet — per line, what is approved, committed and
  // left. Read-only; the service throws 404 for an unknown sheet.
  budget: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.budget(c, req.params.id, {
      excludeCashRequestId: q(req).for_cash_request || null,
    })),
  })),
  // The costing gate for one operations file (12774) — what its budget is doing
  // and who, if anyone, is holding it up. Read-only; `null` costing is a real
  // answer (the file has none yet), not a 404.
  gate: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.gate(c, { dossierId: q(req).dossier_id })),
  })),
  // Chase whoever is holding a pending sheet. Three a day (12774); the service
  // answers 429 with the count rather than silently doing nothing.
  nudge: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.nudge(c, { id: req.params.id, actor: actor(req) })),
  })),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.createDraft(c, { data: req.body, actor: actor(req) })) })),
  update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.updateDraft(c, { id: req.params.id, patch: req.body, lines: req.body.lines || null, actor: actor(req) })) })),
  // The passkey is verified on the identity connection first (signing-proof.service
  // header); the transition then checks it against the sheet as it stands.
  setStatus: asyncHandler(async (req, res) => {
    const proof = await signingProof.fromRequest(req);
    res.json({ data: await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, to: req.body.to, reason: req.body.reason, actor: actor(req), proof })) });
  }),
  unlock: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.unlockTransition(c, { id: req.params.id, action: req.body.action, reason: req.body.reason, actor: actor(req) })) })),
};
