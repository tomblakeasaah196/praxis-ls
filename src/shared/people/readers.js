/**
 * Who can open a kind of record: the active people whose role may view its
 * module, and the CEO, who may view them all (rbac.js).
 *
 * Asked twice about every note (owner, 25/12/2026): whose name the @ list may
 * offer, and who may be shown the note's words in a bell. ONE answer for both,
 * so nobody can be named who could not open what they were named on.
 *
 * People, roles and grants are identity data, read in the live schema in TEST
 * too (shared/db/identity-schema.js).
 */
"use strict";

const { identityPrefix } = require("../db/identity-schema");
const { shownAvatar } = require("./shown-avatar");

/**
 * What a note can be written on, and every module its reader needs to open it: a
 * meeting is read over its company, and a client's query on its operations file,
 * so each asks for the page it is on as well. A candidate has its own list
 * (candidate.controller).
 */
const NOTE_MODULES = {
  task: ["MOD-00A"], lead: ["MOD-20"], meeting: ["MOD-21", "MOD-20"], training: ["MOD-18"], q_ticket: ["MOD-31", "MOD-29"],
};

/**
 * @param {object} client
 * @param {string|string[]} moduleKey  the record's module, e.g. "MOD-20", or all of those it takes
 * @param {{ ids?: string[]|null }} [only]  ask about these people alone
 * @returns {Promise<{ user_id: string, name: string|null, avatar_ref: string|null }[]>} by name
 */
async function readersOf(client, moduleKey, { ids = null } = {}) {
  const modules = [moduleKey].flat().filter(Boolean);
  if (!modules.length || (ids && !ids.length)) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT u.user_id, COALESCE(NULLIF(u.full_name, ''), NULLIF(e.full_name, '')) AS name, ${shownAvatar("u", "e")} AS avatar_ref
       FROM ${id}app_user u
       LEFT JOIN ${id}staff_seen e ON e.employee_id = u.employee_id
      WHERE u.status = 'ACTIVE'
        AND ($2::uuid[] IS NULL OR u.user_id = ANY($2::uuid[]))
        AND (EXISTS (SELECT 1 FROM ${id}user_role ur JOIN ${id}role r ON r.role_id = ur.role_id
                      WHERE ur.user_id = u.user_id AND r.code = 'CEO')
             OR NOT EXISTS (SELECT 1 FROM unnest($1::text[]) AS needs(module_key)
                             WHERE NOT EXISTS (SELECT 1 FROM ${id}user_role ur
                                                 JOIN ${id}permission p ON p.role_id = ur.role_id
                                                WHERE ur.user_id = u.user_id AND p.module_key = needs.module_key AND p.can_read)))
      ORDER BY 2 NULLS LAST, 1`,
    [modules, ids],
  );
  return rows;
}

module.exports = { readersOf, NOTE_MODULES };
