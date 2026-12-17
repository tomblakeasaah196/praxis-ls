/**
 * Department = scope.
 *
 * "Department" was free text in three places (employee, vacancy,
 * purchase_request) with no table behind it, so it could not be grouped,
 * filtered reliably or connected to anything — `employees.repo` matched it with
 * string equality, which makes "Operations" and "operations" two departments
 * (audit findings B1/B4). 0490 adds `scope_id` alongside the text, pointing at
 * the `scope` tree, which the schema has always described as "the entity /
 * branch / department a user belongs to" and which approvals already route
 * through.
 *
 * WHY THIS HELPER EXISTS. There is no foreign key from the three tables to
 * `scope` (0490 explains why), so the reference is validated in code, and every
 * caller must do it the same way: hence one place rather than three. Since
 * 15460 (ORG-01) the departments live in the env-selected schema beside the
 * rows that name them, so the check runs on req.tenantDb: a department made in
 * TEST is accepted in TEST and unknown in LIVE.
 *
 * The pairing rule: `scope_id` is the meaning, `department` is a display
 * snapshot taken at write time (the pattern 0477 used for line items). Callers
 * pass whichever they have; this returns both, so a document that prints
 * `department` keeps working and a query that groups by `scope_id` becomes
 * possible.
 */
"use strict";

const { AppError } = require("../../utils/errors");

/**
 * Resolve a department reference against the mode's own departments.
 *
 * @param {object} identityClient  a client on the env-selected schema (the name
 *                                 is kept for its callers; see withDepartment)
 * @param {object} input           { scope_id?, department? }
 * @returns {Promise<{scope_id: string|null, department: string|null}>}
 *
 * · scope_id given  → verified; `department` is refreshed from the scope's name
 *                     so the snapshot can't drift from the thing it names.
 * · text only       → kept as-is, scope_id null. Tenants that haven't built
 *                     their organigramme yet, and imports, must not be blocked.
 * · neither         → both null.
 */
async function resolveDepartment(identityClient, { scope_id = null, department = null } = {}) {
  if (!scope_id) {
    const text = typeof department === "string" ? department.trim() : null;
    return { scope_id: null, department: text || null };
  }

  const { rows } = await identityClient.query(
    "SELECT scope_id, name FROM scope WHERE scope_id = $1 LIMIT 1",
    [scope_id],
  );
  if (!rows.length) {
    throw new AppError(
      "UNKNOWN_DEPARTMENT",
      "That department doesn't exist. Pick one from the list: departments are kept on People & HR › Organisation.",
      422,
    );
  }
  return { scope_id: rows[0].scope_id, department: rows[0].name };
}

/**
 * Controller-side convenience: resolve on req.tenantDb and merge into a body.
 * Keeps the three call sites to one line each. Call it BEFORE the controller's
 * own req.tenantDb callback, never inside it (see middleware/tenant-context).
 */
async function withDepartment(req, body = {}) {
  // A body that names neither field is a partial edit about something else (a
  // reporting line moved on the Organisation chart is `{ reports_to }` alone).
  // Resolving it anyway answered `{ scope_id: null, department: null }`, which
  // the merge below then wrote over the person's department: dragging somebody
  // onto a new manager emptied their department. Nothing to resolve, nothing
  // merged. A create without either key lands on the columns' NULL default,
  // which is what the old merge wrote too.
  const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
  if (!has("scope_id") && !has("department")) return body;
  const resolved = await req.tenantDb((c) =>
    resolveDepartment(c, { scope_id: body.scope_id, department: body.department }),
  );
  return { ...body, ...resolved };
}

module.exports = { resolveDepartment, withDepartment };
