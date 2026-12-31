"use strict";
const { sendListOrPage } = require("../../../shared/http/paged");
const service = require("./client_master.service");
const accountManager = require("./account_manager.service");
const actions = require("../_shared/actions").build("client");
// Bulk import from the Excel template (D7): template, preview, commit.
const { importHandlers } = require("../_shared/party.import.http");
const { asyncHandler, AppError } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };
module.exports = {
  // X-01: a screen that pages sends `limit` and reads X-Total-Count; a picker
  // that sends none gets the bare rows it always did.
  list: asyncHandler(async (req, res) => sendListOrPage(req, res, {
    whole: () => req.tenantDb((c) => service.list(c, req.query)),
    page: () => req.tenantDb((c) => service.listPaged(c, req.query)),
  })),
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb((c) => service.get(c, req.params.id));
    if (!r) throw new AppError("NOT_FOUND", "Client not found", 404);
    res.json({ data: r });
  }),
  create: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.create(c, { data: req.body, actor: actor(req) })) })),
  // Meeting 6, 3.6 — discard a DRAFT client with no history.
  discardCheck: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.discardCheck(c, { id: req.params.id })) })),
  discard: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.discard(c, { id: req.params.id, actor: actor(req) })) })),
  update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.update(c, { id: req.params.id, patch: req.body, actor: actor(req), env: req.env })) })),
  setPublicReferenceConsent: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.setPublicReferenceConsent(c, { id: req.params.id, consent: req.body.consent, actor: actor(req) })) })),
  // The account manager (PR 3, 14200) — who looks after this client.
  accountManager: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => accountManager.get(c, { clientId: req.params.id })) })),
  setAccountManager: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => accountManager.set(c, { clientId: req.params.id, userId: req.body.user_id, actor: actor(req) })) })),
  // Who is told about this client (D7): the whole list, and its "Also notify" half.
  told: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => accountManager.told(c, { clientId: req.params.id })) })),
  setAlsoNotify: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => accountManager.setAlsoNotify(c, { clientId: req.params.id, userIds: req.body.user_ids, actor: actor(req) })) })),
  accountManagerCandidates: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => accountManager.candidates(c, { q: req.query.q, limit: req.query.limit, offset: req.query.offset })) })),
  creditCheck: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.creditCheck(c, { clientId: req.params.id, additionalAmount: Number(req.query.amount) || 0 })) })),
  // 360° dossier + lifecycle actions (shared with the supplier master).
  dossier: actions.dossier,
  agingDetail: actions.agingDetail,
  block: actions.block,
  unblock: actions.unblock,
  verify: actions.verify,
  convert: actions.convert,
  cloneFromOrigin: actions.cloneFromOrigin,
  dedupeCheck: actions.dedupeCheck,
  mergePreview: actions.mergePreview,
  merge: actions.merge,
  approveChange: actions.approveChange,
  rejectChange: actions.rejectChange,
  revealBank: actions.revealBank,
  ...importHandlers("client"),
};
