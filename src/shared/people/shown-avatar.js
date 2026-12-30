/**
 * Which photo a person is shown with: ONE rule, written once.
 *
 * A person has two photos (owner, 17/12/2026):
 *   - `app_user.avatar_ref`  their OWN picture, set in My Security. They may
 *                            change or remove it at any time.
 *   - `employee.avatar_ref`  the HR photo, kept on their staff record. HR sets
 *                            it in one click from the Passport photograph on
 *                            file (employees.avatar.js). It is the one the
 *                            company retains, and always the fallback.
 *
 * Inside Praxis the person's own picture wins and the HR photo stands in when
 * there is none, so removing your own picture brings the HR photo back, never
 * initials. Before this, readers disagreed: the org chart read only the HR
 * photo, the header and chat only the own picture, the person card one way
 * round and the website the other.
 *
 * Readers OUTSIDE the company (the public website's article byline) show the
 * official HR photo first: the owner's choice, 17/12/2026.
 *
 * Every SQL reader that shows a person takes its fragment from here. Aliases
 * are the caller's: `u` is the app_user row, `e` the employee row.
 */
"use strict";

const ALIAS = /^[a-z_][a-z0-9_]*$/i;
function alias(a) {
  if (!ALIAS.test(a)) throw new Error(`shown-avatar: not a SQL alias: ${a}`);
  return a;
}

/** The photo shown inside Praxis, when both rows are joined. */
function shownAvatar(u = "u", e = "e") {
  return `COALESCE(${alias(u)}.avatar_ref, ${alias(e)}.avatar_ref)`;
}

/**
 * The same rule for a query that reads `app_user` only. The HR photo comes
 * from the employee the login belongs to, in the same schema as the login.
 * `staff_seen`: a CEO's photo is seen from both sides of the company wall.
 */
function shownAvatarOfUser(u = "u") {
  const a = alias(u);
  return `COALESCE(${a}.avatar_ref, (SELECT ea.avatar_ref FROM staff_seen ea WHERE ea.employee_id = ${a}.employee_id))`;
}

/** The photo shown OUTSIDE the company: the HR photo first. */
function officialAvatar(u = "u", e = "e") {
  return `COALESCE(${alias(e)}.avatar_ref, ${alias(u)}.avatar_ref)`;
}

/** The same rule in JavaScript, for a row that already carries both. */
function pickShown({ own = null, hr = null } = {}) {
  return own || hr || null;
}

module.exports = { shownAvatar, shownAvatarOfUser, officialAvatar, pickShown };
