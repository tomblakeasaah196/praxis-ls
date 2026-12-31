/**
 * The person in charge of an operations file (owner, 24/12/2026).
 *
 * Chosen when the file is opened: the form suggests the name of whoever is
 * opening it and never insists. Shown on the file, and handed to a colleague
 * there. Kept in `dossier.owner_ops_id`, a column that was read in five places
 * (a payment request, the receipts of a cash advance, a client's message, the
 * closing notice, the file's own card in a mail) and written by none, so all
 * five treated every file as nobody's.
 *
 * A LOGIN, and one that is ACTIVE: being in charge is mostly being told, and
 * nobody else can be. Somebody who leaves afterwards stays on the file, shown as
 * unable to be reached, until a colleague is named in their place.
 *
 * The same shape as a client's account manager (account_manager.service).
 */
"use strict";

const events = require("./operations_file.events");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { mirrorUserBestEffort } = require("../../../shared/db/sandbox-user-mirror");
const { page } = require("../../../shared/db/query-helpers");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** The name the team knows somebody by: the employee's, else the login's. `u` and
 *  `e` are the login and its employee record in the caller's query. */
const nameSql = (u, e) => `COALESCE(NULLIF(${e}.full_name, ''), NULLIF(${u}.full_name, ''), ${u}.email)`;

/**
 * Who can be put in charge: the active people who can open operations files, by
 * name or job. Whoever chooses holds MOD-29, not the staff list (MOD-02) nor the
 * user list (MOD-67), so this answers with a name and a job and nothing else.
 *
 * People and their rights are identity data, read in the live schema in TEST too.
 */
async function candidates(c, { q = "", limit = 20, offset = 0, userId = null } = {}) {
  const term = String(q || "").trim().slice(0, 80);
  const at = page({ limit: limit || 20, offset });
  const id = await identityPrefix(c);
  const name = nameSql("u", "e");
  const { rows } = await c.query(
    `SELECT u.user_id, ${name} AS name, e.job_title, e.department
       FROM ${id}app_user u
       LEFT JOIN ${id}staff_seen e ON e.employee_id = u.employee_id
      WHERE u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM ${id}user_role ur
                      JOIN ${id}role r ON r.role_id = ur.role_id
                      LEFT JOIN ${id}permission p ON p.role_id = r.role_id AND p.module_key = $3 AND p.can_read
                     WHERE ur.user_id = u.user_id AND (r.code = 'CEO' OR p.role_id IS NOT NULL))
        AND ($4::uuid IS NULL OR u.user_id = $4)
        AND ($1 = '' OR ${name} ILIKE '%' || $1 || '%' OR e.job_title ILIKE '%' || $1 || '%')
      ORDER BY 2, 1
      LIMIT $2 OFFSET $5`,
    [term, at.limit, events.MODULE, userId, at.offset],
  );
  return rows;
}

/** One of them? Asked before the system names somebody by itself. */
const canBe = async (c, userId) => (await candidates(c, { userId, limit: 1 })).length === 1;

/**
 * Refuse somebody nobody could tell. Asked only when the person changes: a file
 * whose person has left must still save.
 *
 * TEST holds a copy of the company's people. Somebody missing from it is copied
 * now, or the file could not name them there (the column is a foreign key).
 */
async function assertCanBe(c, userId) {
  if (!userId) return;
  const here = async () => (await c.query("SELECT status FROM app_user WHERE user_id = $1", [userId])).rows[0] || null;
  let person = await here();
  if (!person && (await identityPrefix(c))) {
    await mirrorUserBestEffort(c, userId);
    person = await here();
  }
  if (!person || person.status !== "ACTIVE") {
    throw new AppError(
      "IN_CHARGE_INACTIVE",
      "Choose somebody with an active login to be in charge of this file: nobody else would be told about it.",
      422,
      { owner_ops_id: ["not an active login"] },
    );
  }
}

/**
 * Tell somebody the file is theirs, unless they took it themselves. After the
 * file is saved, and never throws: the file stands whether or not they hear.
 */
async function tell(c, { file, actor = {} }) {
  const userId = file && file.owner_ops_id;
  if (!userId || userId === actor.user_id) return;
  try {
    await require("../../notification/notification.service").notify(c, {
      userId,
      eventTypeKey: events.IN_CHARGE,
      category: "files",
      title: `You are in charge of file ${file.ref}`,
      body: "Its late milestones and its client's messages now reach you.",
      entityRef: `dossier:${file.dossier_id}`,
      about: { file: file.ref, actorUserId: actor.user_id || null },
    });
  } catch (err) {
    logger.warn({ err, dossierId: file.dossier_id }, "[operations] the person put in charge of a file could not be told");
  }
}

module.exports = { candidates, canBe, assertCanBe, tell, nameSql };
