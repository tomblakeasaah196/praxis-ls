"use strict";
const { makeRepo } = require("../../../shared/crud/resource");

const base = makeRepo({ table: "role", pk: "role_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
  // SEC H3. The body reaches only these. `code` is here for CREATE, where the
  // service makes it from the name; an update never carries it (the validator
  // refuses it, the service drops it, and 14950's trigger refuses the change).
  // `is_system` and `personal_user_id` are never a request's to write.
  writable: ["code", "name", "description", "is_line_manager"],
});

/**
 * Every role an administrator can see and assign: everything except the
 * hidden per-person roles that hold one person's extras (14950). Unpaginated,
 * because the role list is short and every picker needs all of it; the old
 * page of 50 would have cut roles off a picker without saying so. System
 * roles first, then by name, so the starter roles read as the templates.
 */
async function list(client) {
  const { rows } = await client.query(
    `SELECT * FROM role WHERE personal_user_id IS NULL ORDER BY is_system DESC, name`,
  );
  Object.defineProperty(rows, "_total", { value: rows.length, enumerable: false });
  return rows;
}

async function codes(client) {
  const { rows } = await client.query("SELECT code FROM role");
  return rows.map((r) => String(r.code));
}

module.exports = { ...base, list, codes };
