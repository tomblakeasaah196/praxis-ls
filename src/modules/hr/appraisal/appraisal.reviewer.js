/**
 * Who may rate a review (PAY-61; owner decision 23/12/2026).
 *
 *   HR             `edit` on Appraisals (MOD-13): anybody's review.
 *   LINE MANAGER   the person set as Line Manager on the employee's page: their
 *                  own team's reviews, and nobody else's. No right to give: the
 *                  reporting line is the right, and it moves with it.
 *
 * A manager reads, rates, comments, submits and answers a disagreement. The
 * targets, the round's stages, sending a review back and rewards stay with HR.
 *
 * The reporting line is read from the record at each request, so somebody who
 * changed team this morning is rated by their new manager this afternoon.
 */
"use strict";
const { AppError } = require("../../../utils/errors");
const { requirePermission, readPermissions } = require("../../../middleware/rbac");

const MODULE = "MOD-13";

const NOT_YOURS = "You can open and rate the reviews of the people who report to you. For anybody else, ask HR.";

/** Is this employee the line manager of the person the review is about? */
async function managesReview(client, { reviewId, employeeId }) {
  if (!employeeId) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM appraisal_review r
       JOIN employee e ON e.employee_id = r.employee_id
      WHERE r.appraisal_review_id = $1 AND e.reports_to = $2 AND e.employee_id <> $2`,
    [reviewId, employeeId],
  );
  return rows.length > 0;
}

/**
 * Lets HR and the person's line manager through to `/reviews/:reviewId…`.
 * `action` is what the screen needs of a reader who is not the manager.
 * `req.mayRate` tells the read whether the window is open to typing.
 */
function requireReviewer(action) {
  const byRight = requirePermission(MODULE, action);
  const check = async function reviewerCheck(req, res, next) {
    if (!req.user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
    const manages = await req.tenantDb((c) => managesReview(c, { reviewId: req.params.reviewId, employeeId: req.user.employee_id }));
    if (manages) {
      req.mayRate = true;
      return next();
    }
    [req.mayRate] = await readPermissions(req, [[MODULE, "edit"]]);
    try {
      return await byRight(req, res, next);
    } catch (err) {
      if (err.code === "PERMISSION_DENIED") throw new AppError("NOT_YOUR_TEAM", NOT_YOURS, 403);
      throw err;
    }
  };
  // Which module this address belongs to, as requirePermission says it itself.
  check.moduleKey = byRight.moduleKey;
  check.moduleKeys = byRight.moduleKeys;
  return check;
}

/**
 * The caller's team in every round being scored or already released, what is
 * waiting for them first: a draft to rate, a disagreement to answer.
 */
async function teamReviews(client, employeeId) {
  if (!employeeId) return [];
  const { rows } = await client.query(
    `SELECT r.appraisal_review_id, r.appraisal_cycle_id, r.employee_id, r.status, r.overall_score,
            e.full_name AS employee_name, e.job_title,
            c.name AS cycle_name, c.status AS cycle_status, c.starts_on, c.ends_on,
            (r.status = 'DISPUTED' OR (r.status = 'DRAFT' AND c.status = 'SCORING')) AS to_do
       FROM appraisal_review r
       JOIN employee e ON e.employee_id = r.employee_id
       JOIN appraisal_cycle c ON c.appraisal_cycle_id = r.appraisal_cycle_id
      WHERE e.reports_to = $1 AND e.employee_id <> $1 AND c.status IN ('SCORING', 'RELEASED')
      ORDER BY to_do DESC, c.ends_on DESC NULLS LAST, e.full_name`,
    [employeeId],
  );
  return rows;
}

module.exports = { requireReviewer, managesReview, teamReviews, NOT_YOURS };
