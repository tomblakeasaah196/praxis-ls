/**
 * Lean access (owner decisions of 4 Dec 2026; SmartLS tracker I-01): set a
 * role's access a FAMILY, a list of modules, or EVERYTHING at a time, at one of
 * five plain levels, instead of one tick on one module per click.
 *
 * Before this, giving a role one family at "work" meant opening every module's
 * cell in the permission matrix and ticking three boxes in each: 64 clicks for
 * Transact's 16 modules, about 790 for everything. Here it is one request.
 *
 * ── WHAT IT WRITES ─────────────────────────────────────────────────────────
 *
 * The same `permission` rows the matrix wrote and `requirePermission` reads.
 * A level is a named set of the nine `can_*` columns (`@praxis/shared`
 * access.flagsFor), so every module covered gets all nine columns set
 * explicitly, and "No Access" deletes the row (absence is no access, as the
 * seeds have always written it). Nothing else in the security boundary moves.
 *
 * ── ONE TRANSACTION, ONE AUDIT ROW ─────────────────────────────────────────
 *
 * Give All is ~79 rows. They land together or not at all, and the ledger gets
 * ONE sensitive entry that says which role, which modules and which level,
 * rather than 79 that nobody can read as one decision. The Watch-the-Watcher
 * event fires once for the same reason.
 *
 * ── WHAT IT REFUSES ────────────────────────────────────────────────────────
 *
 *   the CEO role      its rows are never read: the CEO passes every check by
 *                     design (rbac.js), so writing them would only mislead.
 *   a personal role   one person's extras. They are written through
 *                     PUT /users/:id/extras, which refuses your own.
 *   unknown modules   a key the catalogue does not hold is a typo, and a typo
 *                     here would grant nothing while reading as a success.
 */
"use strict";

const { access } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const catalogueRepo = require("../../catalogue/catalogue.repo");
const identityCache = require("../../../shared/cache/identity-cache");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const roleKpi = require("../role_kpi/role_kpi.service");
const events = require("./permission.events");
const guard = require("./grant-guard");

/** The module keys a target names, checked against the catalogue. */
async function resolveModules(target) {
  const catalogue = await catalogueRepo.listModules();
  if (target.all) return catalogue.map((m) => m.module_key);
  if (target.family) {
    return catalogue.filter((m) => m.group_key === target.family).map((m) => m.module_key);
  }
  const known = new Map(catalogue.map((m) => [String(m.module_key).toUpperCase(), m.module_key]));
  const unknown = target.modules.filter((k) => !known.has(String(k).toUpperCase()));
  if (unknown.length) {
    throw new AppError("UNKNOWN_MODULE", `Not a module: ${unknown.join(", ")}`, 422, {
      fields: { modules: `Not a module: ${unknown.join(", ")}` },
    });
  }
  return [...new Set(target.modules.map((k) => known.get(String(k).toUpperCase())))];
}

async function loadRole(client, roleId) {
  const { rows } = await client.query("SELECT * FROM role WHERE role_id = $1", [roleId]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "Role not found", 404);
  return rows[0];
}

function assertOrdinary(role, { allowPersonal = false } = {}) {
  if (String(role.code).toUpperCase() === "CEO") {
    throw new AppError("CEO_ROLE_FIXED", "The CEO role always has full access and cannot be changed.", 409);
  }
  if (role.personal_user_id && !allowPersonal) {
    throw new AppError("PERSONAL_ROLE", "This is one person's own access. Change it on that person.", 409);
  }
}

/**
 * Write `level` on `modules` for one role, inside the caller's transaction.
 * Returns the number of modules written. No audit, no cache: the callers do
 * that once for the whole operation.
 */
async function writeLevel(client, roleId, modules, level) {
  if (!modules.length) return 0;
  if (level === "none") {
    await client.query(
      "DELETE FROM permission WHERE role_id = $1 AND module_key = ANY($2::citext[])",
      [roleId, modules],
    );
    return modules.length;
  }
  const f = access.flagsFor(level);
  await client.query(
    `INSERT INTO permission (role_id, module_key,
       can_read, can_create, can_update, can_delete, can_approve,
       can_validate, can_disburse, can_export, can_test)
     SELECT $1, m, $3, $4, $5, $6, $7, $8, $9, $10, $11 FROM unnest($2::text[]) AS m
     ON CONFLICT (role_id, module_key) DO UPDATE SET
       can_read = EXCLUDED.can_read, can_create = EXCLUDED.can_create,
       can_update = EXCLUDED.can_update, can_delete = EXCLUDED.can_delete,
       can_approve = EXCLUDED.can_approve, can_validate = EXCLUDED.can_validate,
       can_disburse = EXCLUDED.can_disburse, can_export = EXCLUDED.can_export,
       can_test = EXCLUDED.can_test`,
    [roleId, modules, f.can_read, f.can_create, f.can_update, f.can_delete, f.can_approve,
      f.can_validate, f.can_disburse, f.can_export, f.can_test],
  );
  return modules.length;
}

/** Replace every grant (and hidden-field rule) of `toRoleId` with `fromRoleId`'s. */
async function copyGrants(client, fromRoleId, toRoleId, { fieldVisibility = true } = {}) {
  await client.query("DELETE FROM permission WHERE role_id = $1", [toRoleId]);
  const { rowCount } = await client.query(
    `INSERT INTO permission (role_id, module_key,
       can_read, can_create, can_update, can_delete, can_approve,
       can_validate, can_disburse, can_export, can_test)
     SELECT $2, module_key, can_read, can_create, can_update, can_delete, can_approve,
            can_validate, can_disburse, can_export, can_test
       FROM permission WHERE role_id = $1`,
    [fromRoleId, toRoleId],
  );
  if (fieldVisibility) {
    // Hidden fields only ever narrow what a role sees, so a copy that carries
    // them can never show the new role more than the one it came from.
    await client.query("DELETE FROM field_visibility WHERE role_id = $1", [toRoleId]);
    await client.query(
      `INSERT INTO field_visibility (role_id, field_key, visibility)
       SELECT $2, field_key, visibility FROM field_visibility WHERE role_id = $1`,
      [fromRoleId, toRoleId],
    );
  }
  return rowCount;
}

async function pruneKpiBestEffort(client, roleId, why) {
  try {
    await roleKpi.pruneUnreadable(client, roleId);
  } catch (err) {
    logger.warn({ err, roleId, why }, "[permissions] role KPI config prune skipped");
  }
}

/** The one ledger entry and the one Watch-the-Watcher event per operation. */
async function record(client, actor, entityRef, after) {
  await emitEvent(client, {
    eventTypeKey: events.UPDATED, // "permission.changed"
    moduleKey: events.MODULE,
    entityRef,
    actorUserId: actor.user_id,
  });
  await audit(client, {
    actorUserId: actor.user_id,
    actorName: actor.display_name || actor.email || null,
    actorEmail: actor.email || null,
    action: events.UPDATED,
    moduleKey: events.MODULE,
    entityRef,
    after,
    isSensitive: true,
  });
}

async function inTransaction(client, fn) {
  await client.query("BEGIN");
  try {
    const out = await fn();
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/** PUT /permissions/level */
async function setRoleLevel(client, { data, actor }) {
  const { role_id: roleId, level } = data;
  const modules = await resolveModules(data);
  const out = await inTransaction(client, async () => {
    const role = await loadRole(client, roleId);
    assertOrdinary(role);
    await guard.assertMayGrant(client, actor, { roleId, rows: guard.rowsForLevel(modules, level) });
    const written = await writeLevel(client, roleId, modules, level);
    await record(client, actor, `role:${roleId}`, {
      role: role.name, level, family: data.family || null, all: Boolean(data.all), modules,
    });
    return { role_id: roleId, level, modules: written };
  });
  await identityCache.invalidateGrants();
  if (level === "none") await pruneKpiBestEffort(client, roleId, "setRoleLevel");
  return out;
}

/** POST /permissions/copy */
async function copyRoleAccess(client, { data, actor }) {
  const { from_role_id: fromId, to_role_id: toId } = data;
  if (String(fromId) === String(toId)) {
    throw new AppError("SAME_ROLE", "Pick a different role to copy from.", 422);
  }
  const out = await inTransaction(client, async () => {
    const from = await loadRole(client, fromId);
    const to = await loadRole(client, toId);
    assertOrdinary(from);
    assertOrdinary(to);
    await guard.assertMayGrant(client, actor, { roleId: toId, rows: await guard.rowsOfRole(client, fromId) });
    const copied = await copyGrants(client, fromId, toId);
    await record(client, actor, `role:${toId}`, { role: to.name, copied_from: from.name, modules: copied });
    return { role_id: toId, copied_from: fromId, modules: copied };
  });
  await identityCache.invalidateGrants();
  await pruneKpiBestEffort(client, toId, "copyRoleAccess");
  return out;
}

module.exports = {
  resolveModules,
  loadRole,
  assertOrdinary,
  writeLevel,
  copyGrants,
  record,
  inTransaction,
  pruneKpiBestEffort,
  setRoleLevel,
  copyRoleAccess,
};
