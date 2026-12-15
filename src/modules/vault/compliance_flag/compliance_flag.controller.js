// search:none — compliance flags point at a record (client, file) that ⌘K finds; the flags are a queue on Vault.
"use strict";
const service = require("./compliance_flag.service");
const requests = require("./compliance_request.service");
const { asyncHandler } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const { readPermissions } = require("../../../middleware/rbac");
const actor = (req) => req.user || { user_id: null };
// Staff flags name an employee: shown only to a reader who may open Employees.
const seesStaff = async (req) => (await readPermissions(req, [["MOD-02", "view"]]))[0] === true;
// Mail is sent on identity storage and the request is recorded on the
// request's own schema; the service runs each step on the right one.
const dbs = (req) => ({ tenantDb: req.tenantDb, identityDb: req.identityDb });
const sendCtx = (req) => ({ actor: actor(req), env: req.env || "live", slug: req.tenant && req.tenant.slug });

module.exports = {
  catalogue: asyncHandler(async (_req, res) => res.json({ data: service.catalogue() })),
  // UI callers opt into paging with limit/offset. Calls without those params
  // retain the legacy full-array contract used by service and AI consumers.
  list: asyncHandler(async (req, res) => {
    if (req.query.limit !== undefined || req.query.offset !== undefined) {
      const result = await req.tenantDb((c) => service.listPaged(c, req.query));
      return sendPaged(res, result);
    }
    return res.json({ data: await req.tenantDb((c) => service.list(c, req.query)) });
  }),
  board: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return res.json({ data: await req.tenantDb((c) => service.board(c, req.query, { canSeeStaff })) });
  }),
  waivers: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return sendPaged(res, await req.tenantDb((c) => service.waivers(c, req.query, { canSeeStaff })));
  }),
  run: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.run(c, { rules: req.body.rules, actor: actor(req) })) })),
  waive: asyncHandler(async (req, res) => {
    const canSeeStaff = await seesStaff(req);
    return res.json({ data: await req.tenantDb((c) => service.waive(c, { id: req.params.id, reason: req.body.reason, actor: actor(req), canSeeStaff })) });
  }),
  revokeWaiver: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.revokeWaiver(c, { id: req.params.id, actor: actor(req) })) })),
  syncParty: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.syncParty(c, { kind: req.params.kind, partyId: req.params.partyId })) })),
  requestOptions: asyncHandler(async (req, res) => {
    const opts = await req.tenantDb((c) => requests.options(c, { kind: req.params.kind, partyId: req.params.partyId }));
    const mailboxes = await req.identityDb((c) => requests.senderMailboxes(c, actor(req)));
    return res.json({ data: { ...opts, mailboxes } });
  }),
  request: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.request(dbs(req), { kind: req.params.kind, partyId: req.params.partyId, input: req.body, ...sendCtx(req) }),
  })),
  chase: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.chase(dbs(req), { requestId: req.params.id, input: req.body, ...sendCtx(req) }),
  })),
  approve: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => requests.approve(c, { receivedId: req.params.id, input: req.body, actor: actor(req) })),
  })),
  sendBack: asyncHandler(async (req, res) => res.status(202).json({
    data: await requests.sendBack(dbs(req), { receivedId: req.params.id, input: req.body, ...sendCtx(req) }),
  })),
};
