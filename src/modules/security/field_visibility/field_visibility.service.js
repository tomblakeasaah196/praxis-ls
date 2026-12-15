/**
 * field_visibility (RBAC-affecting). Wraps generic CRUD so every write invalidates the
 * identity/grant cache — a role/scope/visibility/capability change must be
 * reflected by requirePermission on the NEXT request, not after the 30s TTL
 * (stale RBAC is a security bug). Mirrors permission.service.js.
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const identityCache = require("../../../shared/cache/identity-cache");
const repo = require("./field_visibility.repo");
const events = require("./field_visibility.events");
const { AppError } = require("../../../utils/errors");
const { FIELD_MAP } = require("../../../shared/rbac/field-mask");

/**
 * Only a field the server masks can be hidden (Control audit R-03, 15/12/2026).
 * The screen offered `invoice.cost_price` and `quotation.margin`, which nothing
 * masks, so hiding one saved a row and protected nothing.
 */
function assertKnownField(fieldKey) {
  if (fieldKey === undefined) return;
  if (!Object.prototype.hasOwnProperty.call(FIELD_MAP, String(fieldKey))) {
    throw new AppError("UNKNOWN_FIELD", "Praxis does not hide that field. Pick one from the list.", 422);
  }
}

const base = makeService({ repo, moduleKey: events.MODULE, entity: "field_visibility", events, deleteMode: "hard"});

module.exports = {
  ...base,
  assertKnownField,
  async create(client, args) { assertKnownField((args.data || {}).field_key); const r = await base.create(client, args); await identityCache.invalidateGrants(); return r; },
  async update(client, args) { assertKnownField((args.patch || {}).field_key); const r = await base.update(client, args); await identityCache.invalidateGrants(); return r; },
  async archive(client, args) { const r = await base.archive(client, args); await identityCache.invalidateGrants(); return r; },
};
