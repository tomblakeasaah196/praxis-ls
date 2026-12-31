// ai:none — self-scoped: every route here reads its owner from the session and carries NO requirePermission by design (asking for money needs no grant; approval is the control). `services/ai/action-authz` fails CLOSED on a null required_permission, so a manifest here would advertise actions the runtime refuses, and borrowing MOD-49 would enforce a different rule on the AI path from the HTTP one. The assistant raises and reads payment requests through cash_request.ai.js under MOD-49.
// search:none — these are payment requests, and ⌘K already finds them by number through cash_request.search.js; this module only narrows them to the person signed in.
"use strict";
const service = require("./my_payment_request.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { enqueueDocument } = require("../../../services/documents/generate");
const { readUpload } = require("../../../shared/http/upload.middleware");

// The person signed in. Never a body or query field: the session decides whose rows.
const actor = (req) => req.user || { user_id: null };
const me = (req) => (req.user && req.user.user_id) || null;

module.exports = {
  list: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.list(c, me(req), req.query)) })),
  kpis: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.kpis(c, me(req))) })),
  files: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.files(c, me(req), req.query)) })),
  gate: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.gate(c, me(req), req.params.dossierId)) })),
  get: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.get(c, me(req), req.params.id));
    if (!data) throw new AppError("NOT_FOUND", "Payment request not found", 404);
    res.json({ data });
  }),
  budget: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.budget(c, me(req), req.params.id)) })),
  create: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => service.create(c, actor(req), req.body)) })),
  update: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.update(c, actor(req), req.params.id, req.body)) })),
  importCosting: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.importCosting(c, actor(req), req.params.id)) })),
  transition: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.transition(c, actor(req), req.params.id, req.body));
    // Submitting numbers and captures the request: mint its PDF then too, as
    // Finance's own route does.
    if (data && req.body.to === "SUBMITTED") {
      enqueueDocument({ tenantMeta: req.tenant, env: req.env, docType: "CASH_REQUEST", recordId: req.params.id });
    }
    res.json({ data });
  }),
  acknowledge: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.acknowledge(c, actor(req), req.params.id, req.params.paymentId)) })),
  // Submits what was spent for Finance to check; posts nothing (15570).
  justify: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.justify(c, actor(req), req.params.id, req.body)) })),
  receipt: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.receipt(c, actor(req), req.params.id, {
      file: readUpload(req), slug: req.tenant && req.tenant.slug,
    }));
    res.status(201).json({ data });
  }),
};
