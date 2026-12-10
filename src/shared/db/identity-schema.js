/**
 * Where identity rows live, seen from a business-data client.
 *
 * People, their roles and their sign-in accounts are identity data and live in
 * the LIVE schema whatever environment a request runs in (session 3, "same you,
 * sandbox data"). A business client in TEST has `search_path = sandbox`, where
 * `user_role` is empty and `app_user` holds only a mirror. A query that asks
 * "who holds this role" or "which account belongs to this employee" on that
 * client answers "nobody" in TEST, which is how approval notifications reached
 * nobody in TEST (tracker APR-02).
 *
 * `identityPrefix(client)` returns "live." when the client is on the sandbox
 * schema and "" otherwise, so the same SQL reads the right rows in both. Any
 * other schema (a test database, a bare `public`) reads its own tables.
 */
"use strict";

async function identityPrefix(client) {
  try {
    const res = await client.query("SELECT current_schema() AS s");
    const s = res && res.rows && res.rows[0] ? res.rows[0].s : null;
    return s === "sandbox" ? "live." : "";
  } catch {
    /* @silent:expected a client that cannot say its schema reads its own tables. */
    return "";
  }
}

module.exports = { identityPrefix };
