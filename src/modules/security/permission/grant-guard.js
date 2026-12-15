/**
 * Nobody raises their own access, and nobody gives more than they hold.
 *
 * Owner decision D3, Control audit 15/12/2026 (finding S-05). Changing what a
 * role or a person can do needs Roles `approve` (MOD-67), which only the CEO
 * holds on a new company. A company that gives `approve` to a Head of IT must
 * not be handing them a way to raise their own access, so for anyone but a CEO:
 *
 *   OWN_ROLE          the access of a role the actor holds is not theirs to
 *                     change, in either direction (a role they share with
 *                     others is changed by somebody else);
 *   ABOVE_OWN_ACCESS  no role and no person is given a tick on a module that
 *                     the actor does not hold on that module themselves.
 *
 * The CEO passes both: every check already lets them through (rbac.js), so
 * "more than they hold" cannot happen. One guard, called by every write that
 * changes what a role or a person can do (permission.service, the lean access
 * routes, Start From on a new role, Extra Access, Copy Access), so the rule
 * cannot be stepped around by picking another screen.
 */
"use strict";

const { access } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const catalogueRepo = require("../../catalogue/catalogue.repo");

const FLAGS = access.FLAGS;
const KEY = (k) => String(k || "").toUpperCase();

/** The union of the actor's ticks per module, over every role they hold (their own extras included). */
async function actorGrants(client, actorId, modules) {
  const { rows } = await client.query(
    `SELECT p.* FROM permission p JOIN user_role ur ON ur.role_id = p.role_id
      WHERE ur.user_id = $1 AND upper(p.module_key) = ANY($2::text[])`,
    [actorId, modules.map(KEY)],
  );
  const mine = new Map();
  for (const r of rows) {
    const k = KEY(r.module_key);
    const cur = mine.get(k) || {};
    for (const f of FLAGS) cur[f] = Boolean(cur[f] || r[f]);
    mine.set(k, cur);
  }
  return mine;
}

async function holdsRole(client, actorId, roleId) {
  const { rows } = await client.query(
    "SELECT 1 FROM user_role WHERE user_id = $1 AND role_id = $2 LIMIT 1",
    [actorId, roleId],
  );
  return rows.length > 0;
}

/**
 * Throw unless `actor` may write `rows` (each `{ module_key, can_* }`, the
 * ticks the role or person will HAVE) onto `roleId`. `roleId` is checked for
 * OWN_ROLE; pass null for a person's own-access role, whose owner is checked
 * by the caller (assertNotSelf). Rows with no tick at all are a removal and
 * are never above anybody's access.
 */
async function assertMayGrant(client, actor, { roleId = null, rows = [] } = {}) {
  if (!actor || actor.is_ceo) return;
  if (!actor.user_id) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  if (roleId && (await holdsRole(client, actor.user_id, roleId))) {
    throw new AppError(
      "OWN_ROLE",
      "You hold this role, so its access is changed by somebody else. Ask another administrator or the CEO.",
      403,
    );
  }
  const granting = rows.filter((r) => FLAGS.some((f) => r[f] === true));
  if (!granting.length) return;
  const mine = await actorGrants(client, actor.user_id, [...new Set(granting.map((r) => r.module_key))]);
  const over = granting
    .filter((r) => FLAGS.some((f) => r[f] === true && !(mine.get(KEY(r.module_key)) || {})[f]))
    .map((r) => KEY(r.module_key));
  if (!over.length) return;
  const names = new Map((await catalogueRepo.listModules()).map((m) => [KEY(m.module_key), m.name]));
  const listed = [...new Set(over)].map((k) => names.get(k) || k);
  throw new AppError(
    "ABOVE_OWN_ACCESS",
    `You cannot give more than you hold yourself on ${listed.join(", ")}.`,
    403,
    { modules: [...new Set(over)] },
  );
}

/** The rows a role currently holds, for a copy (Copy Access, Start From). */
async function rowsOfRole(client, roleId) {
  const { rows } = await client.query("SELECT * FROM permission WHERE role_id = $1", [roleId]);
  return rows;
}

/** What `level` writes on each of `modules`, as rows. */
function rowsForLevel(modules, level) {
  if (level === "none") return [];
  const f = access.flagsFor(level);
  return modules.map((m) => ({ module_key: m, ...f }));
}

module.exports = { assertMayGrant, rowsOfRole, rowsForLevel, actorGrants };
