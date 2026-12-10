// ai:none — the purge console is Praxis staff deleting a tenant's data on the tenant CEO's written yes; Praxis AI must never reach it.
// search:none — platform console only; nothing here is a tenant record a tenant's user could look up.
/**
 * Purge console (PRG-01 to PRG-04). Thin: every rule lives in
 * services/platform/purge/purge.service.js.
 */
"use strict";

const { asyncHandler } = require("../../../utils/errors");
const service = require("../../../services/platform/purge/purge.service");

const actor = (req) => req.platformUser.platform_user_id;

const types = asyncHandler(async (_req, res) => res.json({ data: service.types() }));

const search = asyncHandler(async (req, res) =>
  res.json({ data: await service.search(req.params.slug, req.purgeQuery) }),
);

const preview = asyncHandler(async (req, res) =>
  res.json({ data: await service.preview(req.params.slug, req.body) }),
);

const createRequest = asyncHandler(async (req, res) =>
  res.status(201).json({ data: await service.createRequest(actor(req), req.body, req.ip) }),
);

const listRequests = asyncHandler(async (req, res) => res.json({ data: await service.listRequests(req.purgeQuery) }));
const getRequest = asyncHandler(async (req, res) => res.json({ data: await service.getRequest(req.params.id) }));
const resend = asyncHandler(async (req, res) => res.json({ data: await service.resendApproval(actor(req), req.params.id, req.ip) }));
const cancel = asyncHandler(async (req, res) => res.json({ data: await service.cancel(actor(req), req.params.id, req.ip) }));

const attach = asyncHandler(async (req, res) =>
  res.json({ data: await service.attachApproval(actor(req), req.params.id, { file: req.file, signedBy: req.body.signed_by }, req.ip) }),
);

const sendCode = asyncHandler(async (req, res) => res.json({ data: await service.sendCode(actor(req), req.params.id, req.ip) }));
const run = asyncHandler(async (req, res) => res.json({ data: await service.run(actor(req), req.params.id, req.body, req.ip) }));

const listLog = asyncHandler(async (req, res) => res.json({ data: await service.listLog(req.purgeQuery) }));
const getLog = asyncHandler(async (req, res) => res.json({ data: await service.getLog(req.params.id) }));

/** The removed rows as one JSON file, for safekeeping or a manual restore. */
const snapshot = asyncHandler(async (req, res) => {
  const log = await service.getLog(req.params.id);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${log.ref}-snapshot.json"`);
  res.send(JSON.stringify(log, null, 2));
});

const file = asyncHandler(async (req, res) => {
  const f = await service.quarantinedFile(req.params.id, req.params.docId);
  const name = String(f.name || "file").replace(/[^A-Za-z0-9._ -]/g, "_");
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(f.bytes);
});

// The CEO's approval page: public, the token is the credential.
const approvalView = asyncHandler(async (req, res) => res.json({ data: await service.approvalView(req.params.token) }));
const decide = asyncHandler(async (req, res) => res.json({ data: await service.decide(req.params.token, req.body, req.ip) }));

module.exports = {
  types, search, preview, createRequest, listRequests, getRequest, resend, cancel, attach,
  sendCode, run, listLog, getLog, snapshot, file, approvalView, decide,
};
