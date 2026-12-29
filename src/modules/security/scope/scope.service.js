/**
 * scope (RBAC-affecting). Wraps generic CRUD so every write invalidates the
 * identity/grant cache — a role/scope/visibility/capability change must be
 * reflected by requirePermission on the NEXT request, not after the 30s TTL
 * (stale RBAC is a security bug). Mirrors permission.service.js.
 *
 * Also guards the shape of the tree itself. `parent_scope_id` is the
 * organigramme, and it is now load-bearing: identity-cache.getUserScopeClosure()
 * recurses over it to decide who may act on a scoped approval step. Nothing
 * previously stopped a caller making a scope its own ancestor — the validator was
 * `passthrough` and the FE only excluded the node being edited from its parent
 * dropdown, which catches A→A and not A→B→A (audit finding A4).
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const identityCache = require("../../../shared/cache/identity-cache");
const { AppError } = require("../../../utils/errors");
const repo = require("./scope.repo");
const events = require("./scope.events");
const companyWall = require("../../../services/tenant/company-wall.service");
const members = require("./scope.members");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "scope", events, deleteMode: "hard"});

/** A department and everything beneath it, in this company. */
async function takeCompany(client, scopeId, entityId) {
  await client.query(
    `WITH RECURSIVE down AS (
       SELECT scope_id FROM scope WHERE scope_id = $1
       UNION SELECT s.scope_id FROM scope s JOIN down d ON s.parent_scope_id = d.scope_id)
     UPDATE scope SET entity_id = $2 WHERE scope_id IN (SELECT scope_id FROM down) AND entity_id IS DISTINCT FROM $2`,
    [scopeId, entityId]);
}

/**
 * Reject a parent that would put `scopeId` inside its own ancestry.
 *
 * Walks UP from the proposed parent: if we reach `scopeId`, attaching would
 * close a loop. `UNION` terminates on an already-cyclic tree (it discards rows
 * it has seen) and the depth cap is a second brake, so this is safe to run even
 * against data that predates the guard.
 *
 * No-ops when there is no parent (a root) or no id (a create — a row that does
 * not exist yet cannot be its own ancestor).
 */
async function assertNoCycle(client, scopeId, parentScopeId) {
  if (!parentScopeId || !scopeId) return;
  if (parentScopeId === scopeId) {
    throw new AppError("SCOPE_CYCLE", "A scope cannot be its own parent", 422);
  }
  const { rows } = await client.query(
    `WITH RECURSIVE up AS (
       SELECT scope_id, parent_scope_id, 0 AS depth
         FROM scope WHERE scope_id = $1
       UNION
       SELECT s.scope_id, s.parent_scope_id, up.depth + 1
         FROM scope s JOIN up ON s.scope_id = up.parent_scope_id
        WHERE up.depth < 32
     )
     SELECT 1 FROM up WHERE scope_id = $2 LIMIT 1`,
    [parentScopeId, scopeId],
  );
  if (rows.length) {
    throw new AppError(
      "SCOPE_CYCLE",
      "That parent sits beneath this scope: it would make the organigramme loop",
      422,
    );
  }
}

/**
 * The entity must exist in the schema the FK will check: the one the department
 * is written to, the mode's own since 15460. Without this the caller got a raw
 * 23503 "Referenced record not found", which is true and tells them nothing.
 * See scope.members.entities. The code is kept: clients may still read it.
 */
async function assertEntityResolvable(client, entityId) {
  if (!entityId) return;
  if (!(await members.entityExists(client, entityId))) {
    throw new AppError(
      "ENTITY_NOT_IN_IDENTITY_SCHEMA",
      "That company is not in this mode's records. Pick one from the list, or leave it blank for a company-wide department.",
      422,
    );
  }
}

/**
 * Set (or clear) the employee who heads a department (14940).
 *
 * Runs on the env-selected connection, where the department row and its
 * employees both live since 15460; the route checks the employee first (see
 * assertHeadOnStaff). Unlike a parent change, a head changes nobody's access,
 * so the grant cache is left alone.
 */
async function setHead(client, { id, employeeId = null, actor = {} }) {
  const row = await base.update(client, { id, patch: { head_employee_id: employeeId || null }, actor });
  if (!row) throw new AppError("NOT_FOUND", "Department not found", 404);
  return row;
}

/**
 * The head must be somebody on the chart: an employee in the ENV-SELECTED
 * schema who has not left. Run on req.tenantDb, before setHead. A clear 422
 * rather than a head the chart then cannot draw (it resolves heads against the
 * people it shows).
 */
async function assertHeadOnStaff(tenantClient, employeeId) {
  const { rows } = await tenantClient.query(
    "SELECT status FROM employee WHERE employee_id = $1",
    [employeeId],
  );
  if (!rows.length || rows[0].status === "TERMINATED") {
    throw new AppError("UNKNOWN_EMPLOYEE", "That person is not in HR records, or has left", 422);
  }
}

/** `2 people`, `1 person`, or nothing. */
const counted = (n, one, many) => (Number(n) > 0 ? `${n} ${Number(n) === 1 ? one : many}` : null);

/**
 * A department is removed only when nothing hangs from it (PEO-23): nobody in
 * it, no department under it, no open vacancy in it, no approval step that
 * waits for it and nobody given access through it. Only two of those are
 * foreign keys, and one of the two cascades: removing a department with members
 * took their access away without a word, and left its people pointing at a
 * department that was gone. Somebody who has left does not hold it open.
 */
async function assertEmpty(client, id) {
  const { rows } = await client.query(
    `SELECT (SELECT count(*)::int FROM employee e WHERE e.scope_id = $1 AND e.status <> 'TERMINATED') AS people,
            (SELECT count(*)::int FROM scope s WHERE s.parent_scope_id = $1) AS under,
            (SELECT count(*)::int FROM vacancy v WHERE v.scope_id = $1 AND v.status <> 'CLOSED') AS vacancies,
            (SELECT count(*)::int FROM workflow_step w WHERE w.scope_id = $1) AS steps,
            (SELECT count(*)::int FROM user_scope us WHERE us.scope_id = $1) AS members`,
    [id],
  );
  const n = rows[0] || {};
  const held = [
    counted(n.people, "person", "people"),
    counted(n.under, "department under it", "departments under it"),
    counted(n.vacancies, "open vacancy", "open vacancies"),
    counted(n.steps, "approval step", "approval steps"),
    counted(n.members, "user given access through it", "users given access through it"),
  ].filter(Boolean);
  if (!held.length) return;
  throw new AppError(
    "DEPARTMENT_NOT_EMPTY",
    `This department still has ${held.join(", ")}. Move them first, then remove it.`,
    409,
    { people: n.people, departments: n.under, vacancies: n.vacancies, approval_steps: n.steps, members: n.members },
  );
}

module.exports = {
  ...base,
  assertNoCycle,
  assertEmpty,
  assertEntityResolvable,
  setHead,
  assertHeadOnStaff,
  async create(client, args) {
    const data = (args && args.data) || {};
    await assertEntityResolvable(client, data.entity_id);
    const company = await companyWall.companyForDepartment(client, data.entity_id, data.parent_scope_id);
    const r = await base.create(client, { ...args, data: { ...data, entity_id: company } });
    await identityCache.invalidateGrants();
    // PERF S4: the closure cache is keyed on a tree version; any scope or
    // user_scope write retires every cached closure for this tenant.
    await identityCache.bumpScopeVersion();
    return r;
  },
  async update(client, args) {
    // args is { id, patch, actor } — see shared/crud/resource.js makeService.
    const parent = args && args.patch ? args.patch.parent_scope_id : null;
    if (parent) await assertNoCycle(client, args.id, parent);
    const company = args && args.patch ? args.patch.entity_id : undefined;
    await assertEntityResolvable(client, company);
    if (company) await companyWall.companyForDepartment(client, company, null);
    // Behind the company wall a department follows the one it is moved under,
    // and what is beneath it comes along.
    const above = parent && company === undefined ? await companyWall.companyAbove(client, parent) : null;
    const r = await base.update(client, above ? { ...args, patch: { ...args.patch, entity_id: above } } : args);
    if (above) await takeCompany(client, args.id, above);
    await identityCache.invalidateGrants();
    // PERF S4: the closure cache is keyed on a tree version; any scope or
    // user_scope write retires every cached closure for this tenant.
    await identityCache.bumpScopeVersion();
    return r;
  },
  async archive(client, args) {
    await assertEmpty(client, args.id);
    const r = await base.archive(client, args);
    await identityCache.invalidateGrants();
    // PERF S4: the closure cache is keyed on a tree version; any scope or
    // user_scope write retires every cached closure for this tenant.
    await identityCache.bumpScopeVersion();
    return r;
  },
};
