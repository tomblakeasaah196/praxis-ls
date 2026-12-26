/**
 * What a login takes from the employee record it is linked to (PPL-01, PPL-02;
 * owner decision D15 of the year-end review).
 *
 *   The NAME, by itself. HR corrects it on the staff file, and the login, and
 *   with it Users, chat and every "by whom" in the company, says the same. The
 *   two were typed separately before and nothing kept them alike.
 *
 *   The EMAIL, never by itself. The work email is an address HR writes down;
 *   the sign-in email is the key to the account and to its password reset. So
 *   a new work email is shown on Users as changed, and becomes the sign-in
 *   email only when an administrator says so there (app_user.service
 *   `decideWorkEmail`). Nothing in this file writes `app_user.email`.
 *
 * A login with no employee record keeps the name and email typed on Users.
 */
"use strict";
const repo = require("./app_user.repo");
const events = require("./app_user.events");
const identityCache = require("../../../shared/cache/identity-cache");
const { audit } = require("../../../shared/events/emit");
const { afterCommit } = require("../../../shared/db/tx");
const { mirrorUserBestEffort } = require("../../../shared/db/sandbox-user-mirror");

/**
 * Bring the logins' names in step with the staff file: one person's when HR
 * saves them (`employeeId`), one login's when it is linked (`userId`), or
 * everybody's (neither), which is what the morning job does so that names that
 * already differed are put right too.
 *
 * It writes in the schema the caller is in. A name changed in TEST changes the
 * TEST copy of the login and nothing else, and that copy is not refreshed from
 * LIVE here: it would undo the change it was called for.
 */
async function takeNames(client, { employeeId = null, userId = null, actor = {} } = {}) {
  const changed = await repo.takeEmployeeNames(client, { employeeId, userId });
  for (const row of changed) {
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.UPDATED,
      moduleKey: events.MODULE,
      entityRef: "app_user:" + row.user_id,
      before: { full_name: row.was },
      after: { full_name: row.full_name, from_employee: row.employee_id },
    });
    if (row.schema === "sandbox") continue;
    // Once it is saved: the cache would be filled again with the old name, and
    // the copy into TEST may fail without taking the change with it.
    await afterCommit(client, async () => {
      await identityCache.invalidateUser(row.user_id);
      await mirrorUserBestEffort(client, row.user_id);
    });
  }
  return changed;
}

module.exports = { takeNames };
