/**
 * One person's access, on one page (owner decisions of 4 Dec 2026; SmartLS
 * tracker I-01, "you grant item by item across too many screens").
 *
 *   GET  /users/:id/access        everything this person can open and do, by
 *                                 module, split into what their roles give and
 *                                 what was given to them alone; plus their
 *                                 signing authorities and branch access
 *   PUT  /users/:id/extras        give this person a level on a family, some
 *                                 modules or everything, on top of their roles
 *   POST /users/:id/copy-access   this person gets another person's roles and
 *                                 extras
 *
 * ── EXTRAS ARE A ROLE THAT BELONGS TO ONE PERSON ──────────────────────────
 *
 * See migrations/tenant/14950_lean_access.sql. The role is made the first time
 * someone is given an extra, assigned through `user_role`, and read by
 * `requirePermission` exactly as every other role is. So an extra can never be
 * enforced differently from a role grant: there is one resolution path.
 *
 * ── WHO MAY ────────────────────────────────────────────────────────────────
 *
 * Writing extras writes `permission` rows, so it takes the same MOD-67
 * `approve` the permission matrix always took. And nobody may change their own
 * access (SEC H4, rule 2, which already applied to their roles): without that,
 * anyone with `approve` could give themselves Full on everything in one click.
 */
"use strict";

const { access } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const catalogueRepo = require("../../catalogue/catalogue.repo");
const identityCache = require("../../../shared/cache/identity-cache");
const grants = require("../permission/permission.access");
const guard = require("../permission/grant-guard");
const repo = require("./app_user.repo");
const service = require("./app_user.service");

const FLAG_COLS = access.FLAGS.join(", ");

async function loadUser(client, id) {
  const user = await repo.getUserSafe(client, id);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);
  return user;
}

async function personalRoleId(client, userId) {
  const { rows } = await client.query("SELECT role_id FROM role WHERE personal_user_id = $1", [userId]);
  return rows[0] ? rows[0].role_id : null;
}

/** The person's own-access role, made on first use, and assigned to them. */
async function ensurePersonalRole(client, user) {
  const existing = await personalRoleId(client, user.user_id);
  let roleId = existing;
  if (!roleId) {
    const code = `PERSONAL_${String(user.user_id).replace(/-/g, "").slice(0, 16).toUpperCase()}`;
    const { rows } = await client.query(
      `INSERT INTO role (code, name, description, is_system, personal_user_id)
       VALUES ($1, $2, $3, false, $4)
       RETURNING role_id`,
      [code, `Own access: ${user.full_name || user.email}`,
        "Access given to this one person on top of their roles.", user.user_id],
    );
    roleId = rows[0].role_id;
  }
  await client.query(
    "INSERT INTO user_role (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [user.user_id, roleId],
  );
  return roleId;
}

function assertNotSelf(actor, userId) {
  if (actor && String(actor.user_id) === String(userId)) {
    throw new AppError("SELF_ACCESS_CHANGE", "You cannot change your own access. Ask another administrator.", 403);
  }
}

async function isCeo(client, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM user_role ur JOIN role r ON r.role_id = ur.role_id
      WHERE ur.user_id = $1 AND r.code = 'CEO' LIMIT 1`,
    [userId],
  );
  return rows.length > 0;
}

/** GET /users/:id/access */
async function getAccess(client, userId) {
  const user = await loadUser(client, userId);
  const { rows: roles } = await client.query(
    `SELECT r.role_id, r.name, r.code, r.is_system, r.personal_user_id
       FROM user_role ur JOIN role r ON r.role_id = ur.role_id
      WHERE ur.user_id = $1
      ORDER BY r.is_system DESC, r.name`,
    [userId],
  );
  const assigned = roles.filter((r) => !r.personal_user_id);
  const personal = roles.find((r) => r.personal_user_id) || null;
  const { rows } = await client.query(
    `SELECT role_id, module_key, ${FLAG_COLS} FROM permission WHERE role_id = ANY($1::uuid[])`,
    [roles.map((r) => r.role_id)],
  );
  const byModule = new Map();
  for (const g of rows) {
    const key = String(g.module_key).toUpperCase();
    if (!byModule.has(key)) byModule.set(key, { roles: [], extra: null });
    const slot = byModule.get(key);
    if (personal && String(g.role_id) === String(personal.role_id)) slot.extra = g;
    else slot.roles.push(g);
  }
  const catalogue = await catalogueRepo.listModules();
  const pick = (g) => Object.fromEntries(access.FLAGS.map((f) => [f, g ? g[f] === true : false]));
  const modules = catalogue.map((m) => {
    const slot = byModule.get(String(m.module_key).toUpperCase()) || { roles: [], extra: null };
    const fromRoles = access.union(slot.roles);
    const extra = pick(slot.extra);
    const effective = access.union([fromRoles, extra]);
    return {
      module_key: m.module_key,
      group_key: m.group_key,
      name: m.name,
      from_roles: access.levelOf(fromRoles),
      extra: access.levelOf(slot.extra),
      effective: access.levelOf(effective),
      from_roles_flags: fromRoles,
      extra_flags: extra,
      effective_flags: effective,
    };
  });
  const { rows: capabilities } = await client.query(
    `SELECT c.capability_id, c.code, c.name, uc.document_type, uc.min_amount_xaf, uc.max_amount_xaf
       FROM user_capability uc JOIN capability c ON c.capability_id = uc.capability_id
      WHERE uc.user_id = $1 ORDER BY c.code`,
    [userId],
  );
  const { rows: scopes } = await client.query(
    `SELECT s.scope_id, s.name, s.code FROM user_scope us JOIN scope s ON s.scope_id = us.scope_id
      WHERE us.user_id = $1 ORDER BY s.name`,
    [userId],
  );
  return {
    user: { user_id: user.user_id, full_name: user.full_name, email: user.email, status: user.status },
    is_ceo: assigned.some((r) => String(r.code).toUpperCase() === "CEO"),
    roles: assigned.map((r) => ({ role_id: r.role_id, name: r.name, is_system: r.is_system })),
    personal_role_id: personal ? personal.role_id : null,
    modules,
    capabilities,
    scopes,
  };
}

/** PUT /users/:id/extras */
async function setExtras(client, { userId, data, actor }) {
  assertNotSelf(actor, userId);
  const user = await loadUser(client, userId);
  if (await isCeo(client, userId)) {
    throw new AppError("CEO_ROLE_FIXED", "The CEO already has full access to everything.", 409);
  }
  const modules = await grants.resolveModules(data);
  // D3: no person is given more than the actor holds on a module.
  await guard.assertMayGrant(client, actor, { rows: guard.rowsForLevel(modules, data.level) });
  const out = await grants.inTransaction(client, async () => {
    // "No Access" on someone with no extras yet has nothing to take away, and
    // must not leave an empty role behind it.
    const roleId = data.level === "none"
      ? await personalRoleId(client, userId)
      : await ensurePersonalRole(client, user);
    const written = roleId ? await grants.writeLevel(client, roleId, modules, data.level) : 0;
    await grants.record(client, actor, `app_user:${userId}`, {
      person: user.full_name || user.email, extras: data.level,
      family: data.family || null, all: Boolean(data.all), modules,
    });
    return { user_id: userId, level: data.level, modules: written };
  });
  await identityCache.invalidateGrants();
  await identityCache.invalidateUser(userId);
  return out;
}

/** POST /users/:id/copy-access */
async function copyAccess(client, { userId, data, actor }) {
  assertNotSelf(actor, userId);
  const fromUserId = data.from_user_id;
  if (String(fromUserId) === String(userId)) {
    throw new AppError("SAME_PERSON", "Pick a different person to copy from.", 422);
  }
  const user = await loadUser(client, userId);
  const from = await loadUser(client, fromUserId);

  // D3: the other person's extras are checked BEFORE anything is written, so a
  // refusal leaves this person exactly as they were.
  const theirExtras = await personalRoleId(client, fromUserId);
  if (theirExtras) await guard.assertMayGrant(client, actor, { rows: await guard.rowsOfRole(client, theirExtras) });

  // Roles through the one door every role change goes through, so SEC H4's
  // rules (you cannot grant a role you do not hold) and the last-CEO guard
  // apply exactly as they do on the user form.
  const roleIds = await repo.roleIds(client, fromUserId);
  await service.updateUser(client, { id: userId, patch: { role_ids: roleIds }, actor });

  // Then extras: the person ends up with exactly the other person's.
  const fromPersonal = await personalRoleId(client, fromUserId);
  const out = await grants.inTransaction(client, async () => {
    let copied = 0;
    if (fromPersonal) {
      const toPersonal = await ensurePersonalRole(client, user);
      copied = await grants.copyGrants(client, fromPersonal, toPersonal, { fieldVisibility: false });
    } else {
      const toPersonal = await personalRoleId(client, userId);
      if (toPersonal) await client.query("DELETE FROM permission WHERE role_id = $1", [toPersonal]);
    }
    await grants.record(client, actor, `app_user:${userId}`, {
      person: user.full_name || user.email,
      copied_from: from.full_name || from.email,
      roles: roleIds.length,
      extras: copied,
    });
    return { user_id: userId, copied_from: fromUserId, roles: roleIds.length, extras: copied };
  });
  await identityCache.invalidateGrants();
  await identityCache.invalidateUser(userId);
  return out;
}

module.exports = { getAccess, setExtras, copyAccess, personalRoleId };
