// ai:none — the RBAC grant table. The AI never exceeds the calling user (AI_ARCHITECTURE §1), so granting permissions cannot be one of its tools.
// search:none — the permission matrix is configuration, not records.
"use strict";
const { asyncHandler } = require("../../../utils/errors");
const { makeController } = require("../../../shared/crud/resource");
const service = require("./permission.service");
const accessService = require("./permission.access");

// RBAC grants are identity data (env-independent) — pin to the live schema so
// the grant matrix is the same one the enforcement path (rbac.js) reads.
const base = makeController(service, "Permission", { identity: true });

// Every grant, unpaginated — the matrix needs the complete role×module picture
// or it silently wipes the grants it can't see. See permission.repo.listAll.
const matrix = asyncHandler(async (req, res) => {
  res.json({ data: await req.identityDb((c) => service.listAll(c)) });
});

// Upsert a role×module grant (the grant-matrix write). Body: { role_id,
// module_key, can_create, can_read, can_update, can_delete, can_approve }.
const upsertGrant = asyncHandler(async (req, res) => {
  const data = await req.identityDb((c) => service.upsertGrant(c, { data: req.body, actor: req.user }));
  res.json({ data });
});

// The caller's own navigation access. `identityDb` for the same reason the
// matrix uses it: grants are identity data, and the shell must agree with the
// enforcement path (rbac.js) rather than with whichever environment the user
// happens to be looking at.
const mine = asyncHandler(async (req, res) => {
  // What waits to be decided is the one part that belongs to the environment
  // being looked at: TEST has its own chains and its own approvals.
  res.json({ data: await req.identityDb((c) => service.navAccess(c, req.user, { inTenant: req.tenantDb })) });
});

// Lean access writes. Identity data, like every grant.
const setLevel = asyncHandler(async (req, res) => {
  res.json({ data: await req.identityDb((c) => accessService.setRoleLevel(c, { data: req.body, actor: req.user })) });
});
const copyRole = asyncHandler(async (req, res) => {
  res.json({ data: await req.identityDb((c) => accessService.copyRoleAccess(c, { data: req.body, actor: req.user })) });
});

module.exports = { ...base, matrix, upsertGrant, mine, setLevel, copyRole };
