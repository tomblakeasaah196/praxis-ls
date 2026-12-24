"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const base = makeRepo({ table: "field_visibility", pk: "field_visibility_id", activeColumn: null, searchColumn: "field_key", orderBy: "field_key ASC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "field_key"],
  // API F-28: any other key is refused by name, not silently ignored.
  filterable: ["role_id"],
});

module.exports = {
  ...base,
  /**
   * `?role_id=` answers every rule of one role, with no page. The role's page
   * used to read the first 50 rules of all roles and pick its own, so past 50 it
   * could say "every field is visible" of a role with hidden fields. Every new
   * role now brings a rule with it (PEO-59), which makes 50 easy to reach.
   */
  async list(client, q = {}, scopeIds = null) {
    if (!q.role_id) return base.list(client, q, scopeIds);
    const { rows } = await client.query(
      "SELECT * FROM field_visibility WHERE role_id::text = $1 ORDER BY field_key ASC", [String(q.role_id)]);
    return rows;
  },
};
