// ai:none — session lifecycle. The AI never issues, extends or revokes a session — it runs on the caller's.
// search:none — sessions are the person's own devices, on My security.
"use strict";
const repo = require("./session.repo");
const { asyncHandler } = require("../../../utils/errors");
const { makeController } = require("../../../shared/crud/resource");
const { withResult } = require("../../../shared/crud/with-result");
const { sendPaged } = require("../../../shared/http/paged");
const service = require("./session.service");

// Sessions are identity data (env-independent) — pin to the live schema so the
// sessions UI works identically under LIVE and TEST.
const crud = makeController(service, "Session", { identity: true });

// A page at a time (`limit`, `offset`, `q`, `state`), the true match count on
// X-Total-Count. See repo.listForUser for why this is never the whole list.
const mine = asyncHandler(async (req, res) =>
  sendPaged(res, await req.identityDb((client) => service.mine(client, req.user, req.query))));

// kill + killAllMine are action endpoints — the reference adoption of the
// mutation envelope (see src/shared/crud/with-result.js and
// doc/ERROR_HANDLING.md). withResult sends
// { ok, changed:true, data } on a real revocation and
// { ok, changed:false, message } when the session was already revoked, which
// is what makes the client's "That session was already revoked" toast honest.
const kill = withResult(
  (req) => req.identityDb((client) => service.kill(client, { id: req.params.id, actor: req.user })),
  { idle: "That session was already revoked." },
);

const killAllMine = withResult(
  (req) => req.identityDb((client) => service.killAllMine(client, req.user)),
  { idle: "No other sessions to revoke." },
);

// One person's sessions, newest first, with whether each has expired. The
// same read /mine makes for the caller, for an administrator holding MOD-68.
const forUser = asyncHandler(async (req, res) =>
  sendPaged(res, await req.identityDb((client) => repo.listForUser(client, req.params.userId, req.query))));

module.exports = { ...crud, mine, kill, killAllMine, forUser };
