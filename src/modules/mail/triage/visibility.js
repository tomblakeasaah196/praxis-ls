/**
 * ONE predicate. Used by list, get, search, timeline, context, AI grounding
 * and export. A second copy of this rule is a leak.
 */
"use strict";

const SQL = `
(  t.visibility = 'COMPANY'
OR (t.visibility = 'TEAM'    AND EXISTS (SELECT 1 FROM email_connection_member m
                                          WHERE m.email_connection_id = t.email_connection_id
                                            AND m.user_id = $USER
                                            AND m.revoked_at IS NULL))
OR (t.visibility = 'PRIVATE' AND (c.owner_user_id = $USER
                                  OR EXISTS (SELECT 1 FROM email_thread_share s
                                              WHERE s.email_thread_id = t.email_thread_id
                                                AND s.user_id = $USER))))
`;

function clause(userParam) {
  return SQL.replace(/\$USER/g, userParam);
}

/**
 * ── A TEAM MAILBOX HAS NO PRIVATE MAIL ──────────────────────────────────────
 *
 * Owner decision, 08/12/2026. A shared mailbox (info@, billing@) is worked by
 * everyone it is shared with, and every conversation in it is visible to all of
 * them. Nobody can mark one Private there.
 *
 * Until this, `email_thread.visibility` took its column default, PRIVATE, on
 * every insert, and nothing copied the mailbox's own visibility onto the
 * thread. So on a shared mailbox only the person who connected it could read
 * its mail: a colleague given "Can send" opened an empty Inbox while the rail
 * still counted the Sent folder (reported on info@smartlsgroup.com). Nothing
 * failed; the predicate above was doing exactly what the rows said.
 *
 * DELEGATED is grouped with SHARED, as it is for the sent-as ledger and SLA.
 * A personal mailbox has no members, so its threads stay PRIVATE to its owner.
 */
const TEAM_KINDS = ["SHARED", "DELEGATED"];
const isTeamMailbox = (kind) => TEAM_KINDS.includes(kind);

/** What a team mailbox shows its members: COMPANY if it says so, TEAM otherwise. Never PRIVATE. */
const teamVisibility = (wanted) => (wanted === "COMPANY" ? "COMPANY" : "TEAM");

/**
 * The visibility a NEW thread is born with, decided by its mailbox, as a SQL
 * scalar. `connParam` is the placeholder holding the connection id.
 */
function initialFor(connParam) {
  return `COALESCE((SELECT CASE WHEN c0.kind IN ('SHARED','DELEGATED')
                               THEN CASE WHEN c0.visibility = 'COMPANY' THEN 'COMPANY' ELSE 'TEAM' END
                               ELSE 'PRIVATE' END
                      FROM email_connection c0
                     WHERE c0.email_connection_id = ${connParam}), 'PRIVATE')`;
}

/**
 * A conversation nobody but this person reads: in their own mailbox, Private,
 * shared with nobody, and not a lead's, which whoever opens the lead reads.
 * For an email that must not be seen by colleagues, as a contract that states a
 * pay (record-conversations.js). Over `t` and `c`, as the predicate above.
 */
const theirsAlone = (userParam) => `(c.kind = 'PERSONAL' AND c.owner_user_id = ${userParam} AND t.visibility = 'PRIVATE'
  AND COALESCE(t.entity_ref, '') NOT LIKE 'lead:%'
  AND NOT EXISTS (SELECT 1 FROM email_thread_share s WHERE s.email_thread_id = t.email_thread_id))`;

function canSee(thread, { userId: _userId, isOwner, isMember, isShared, isGodMode }) {
  if (isGodMode) return { ok: true, breakglass: thread.visibility === "PRIVATE" && !isOwner && !isShared };
  if (thread.visibility === "COMPANY") return { ok: true };
  if (thread.visibility === "TEAM") return { ok: Boolean(isMember) };
  return { ok: Boolean(isOwner || isShared) };
}

module.exports = { clause, theirsAlone, canSee, SQL, TEAM_KINDS, isTeamMailbox, teamVisibility, initialFor };
