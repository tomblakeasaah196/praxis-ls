/**
 * IAM roles (MOD-67). Generic CRUD + (a) grant-cache invalidation on every write
 * (roles drive what grants resolve to) and (b) a guard: seeded system roles and
 * the CEO role cannot be archived/deleted (they're structural).
 *
 * THE CODE IS MADE FROM THE NAME AND NEVER CHANGES (owner decision, 4 Dec 2026,
 * tracker I-03). An administrator types a name; the code is derived once, with
 * a suffix on a clash and on the two codes the product gives meaning to (CEO is
 * the bypass every check honours), and is then locked here, in the validator,
 * and by 14950's trigger. Before this, `PATCH /roles/:id` on an `edit` grant
 * could set any role's code to CEO.
 *
 * START FROM ANOTHER ROLE. `from_role_id` creates the role as a copy of an
 * existing one's access and hidden fields, in the same transaction, so the
 * starter roles work as templates ("Copy, plus ready-made roles").
 *
 * A NEW ROLE DOES NOT SEE SALARIES (PEO-59; owner decision, 24/12/2026). A field
 * with no rule is shown, so a role somebody made to post entries could read
 * every salary the day it was given Staff, and nothing on its page said so. The
 * rule is now written with the role, copied or not, and shows under Hidden
 * Fields, where an administrator removes it for the roles that work on pay. A
 * person's own extras (`personal_user_id`) are not made here and get no rule:
 * the strictest role wins, so one would hide pay from the HR person it is given to.
 */
"use strict";
const { access } = require("@praxis/shared");
const { makeService } = require("../../../shared/crud/resource");
const identityCache = require("../../../shared/cache/identity-cache");
const { AppError } = require("../../../utils/errors");
const repo = require("./iam_role.repo");
const events = require("./iam_role.events");
const grants = require("../permission/permission.access");
const guard = require("../permission/grant-guard");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "iam_role", events, deleteMode: "hard"});

/** Hidden from a new role until somebody chooses to show it. */
const HIDDEN_AT_FIRST = "employee.salary";

const hideSalary = (client, roleId) => client.query(
  `INSERT INTO field_visibility (role_id, field_key, visibility) VALUES ($1, $2, 'masked')
   ON CONFLICT (role_id, field_key) DO NOTHING`,
  [roleId, HIDDEN_AT_FIRST],
);

async function create(client, { data, actor }) {
  const { from_role_id: fromRoleId, ...fields } = data || {};
  const code = access.roleCodeFromName(fields.name, await repo.codes(client));
  if (!fromRoleId) {
    const r = await grants.inTransaction(client, async () => {
      const row = await base.create(client, { data: { ...fields, code }, actor });
      await hideSalary(client, row.role_id);
      return row;
    });
    await identityCache.invalidateGrants();
    return r;
  }
  // Copying grants is a permission write, so the route asks for the matrix's
  // `approve` on top of `create` when the body carries from_role_id.
  const source = await grants.loadRole(client, fromRoleId);
  grants.assertOrdinary(source);
  // D3: Start From copies the source's ticks onto the new role.
  await guard.assertMayGrant(client, actor, { rows: await guard.rowsOfRole(client, fromRoleId) });
  const r = await grants.inTransaction(client, async () => {
    const row = await base.create(client, { data: { ...fields, code }, actor });
    const copied = await grants.copyGrants(client, fromRoleId, row.role_id);
    // After the copy, which replaces the role's hidden fields by the source's.
    await hideSalary(client, row.role_id);
    await grants.record(client, actor, `role:${row.role_id}`, {
      role: row.name, copied_from: source.name, modules: copied,
    });
    return row;
  });
  await identityCache.invalidateGrants();
  return r;
}

async function update(client, { id, patch, actor }) {
  const before = await repo.findById(client, id);
  if (before && before.personal_user_id) {
    throw new AppError("PERSONAL_ROLE", "This is one person's own access. Change it on that person.", 409);
  }
  // `code` is not in the shared schema, so the route refuses it with a 422.
  // This is for any other caller of the service.
  const { code, ...rest } = patch || {};
  // Never a caller's to change: what the product seeded, and whose own role it is.
  delete rest.is_system;
  delete rest.personal_user_id;
  if (code !== undefined && before && String(code) !== String(before.code)) {
    throw new AppError("ROLE_CODE_LOCKED", "A role's code is made from its first name and cannot change.", 422);
  }
  const r = await base.update(client, { id, patch: rest, actor });
  await identityCache.invalidateGrants();
  return r;
}

module.exports = {
  ...base,
  create,
  update,
  async archive(client, args) {
    const before = await repo.findById(client, args.id);
    if (before && (before.is_system === true || String(before.code).toUpperCase() === "CEO")) {
      throw new AppError("PROTECTED_ROLE", "System/CEO roles cannot be deleted", 409);
    }
    if (before && before.personal_user_id) {
      throw new AppError("PERSONAL_ROLE", "This is one person's own access. Change it on that person.", 409);
    }
    const r = await base.archive(client, args);
    await identityCache.invalidateGrants();
    return r;
  },
};
