/**
 * One line on a candidate's timeline.
 *
 * Its own file, depending only on the repo, because vacancy.service writes
 * these too (a stage move on the board is the same event as one on the page)
 * and candidate.service depends on vacancy.service; putting the writer in
 * either would make a require cycle.
 *
 * NEVER THROWS. The timeline is the story of a hire, not its record of truth:
 * the audit ledger is that. A missing 14760 table on a tenant mid-upgrade, or
 * a sandbox user id that does not resolve, must not fail the stage move the
 * line was describing, so a failed write is logged and dropped.
 */
"use strict";

const { logger } = require("../../../config/logger");

const nameOf = (actor) => (actor && (actor.display_name || actor.full_name || actor.email)) || null;

/** Plain words for the pipeline stages, as the timeline says them. */
const STAGE_WORD = {
  APPLIED: "Applied",
  SHORTLISTED: "Shortlisted",
  INTERVIEWED: "Interviewed",
  HIRED: "Hired",
  REJECTED: "Rejected",
  TALENT_POOL: "Talent pool",
};

async function log(client, applicantId, { kind, summary, detail = {}, actor = {} }) {
  if (!applicantId || !kind || !summary) return null;
  // Inside a caller's transaction a failed INSERT would abort the whole
  // transaction, and "never throws" would be a lie told one statement later.
  // A savepoint confines the failure to this line. Outside a transaction the
  // SAVEPOINT itself fails (25P01) and the insert simply runs on its own.
  let savepoint = false;
  try {
    await client.query("SAVEPOINT candidate_activity_line");
    savepoint = true;
  } catch (notInTx) {
    // 25P01: not in a transaction, so there is nothing to protect.
    savepoint = false;
  }
  try {
    const { rows } = await client.query(
      `INSERT INTO candidate_activity (applicant_id, kind, summary, detail, actor_user_id, actor_name)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [applicantId, kind, String(summary).slice(0, 500), detail || {}, (actor && actor.user_id) || null, nameOf(actor)],
    );
    if (savepoint) await client.query("RELEASE SAVEPOINT candidate_activity_line");
    return (rows && rows[0]) || null;
  } catch (err) {
    if (savepoint) {
      await client
        .query("ROLLBACK TO SAVEPOINT candidate_activity_line")
        .catch((e) => logger.debug({ err: e }, "[candidate] savepoint rollback after a failed timeline line"));
    }
    // The timeline line is a convenience beside the audit ledger; the action
    // it describes has already succeeded.
    logger.warn({ err, applicantId, kind }, "[candidate] timeline line not written");
    return null;
  }
}

module.exports = { log, nameOf, STAGE_WORD };
