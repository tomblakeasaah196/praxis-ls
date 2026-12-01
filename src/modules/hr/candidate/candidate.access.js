/**
 * Who may open one candidate.
 *
 * Two doors, and only the first one writes:
 *
 *   1. The recruitment grant (MOD-11), checked by the SAME `requirePermission`
 *      every other recruitment route uses, so the action vocabulary, the CEO
 *      bypass, the denial metric and the caller's organigramme scope are all
 *      the standard ones.
 *
 *   2. For a READ only, a live `candidate_view_grant` naming this caller and
 *      THIS candidate: the fourteen-day view a note's @mention opens for a
 *      colleague with no recruitment grant (a hiring manager in Operations).
 *      It reads the candidate and nothing else: not the list, not another
 *      candidate, not a single write.
 *
 * A caller through door 2 is marked `req.candidateViaGrant`, which the service
 * reads to skip the scope check (the grant names the person, so the branch
 * they sit in is not the question) and the controller reads to say so.
 */
"use strict";

const { requirePermission } = require("../../../middleware/rbac");
const { asyncHandler, AppError } = require("../../../utils/errors");
const repo = require("./candidate.repo");

const M = "MOD-11";

function requireCandidate(action = "view", { param = "id" } = {}) {
  const gate = requirePermission(M, action);
  return asyncHandler(async function candidateGate(req, res, next) {
    let passed = false;
    try {
      await gate(req, res, () => { passed = true; });
    } catch (err) {
      if (action !== "view" || !err || err.code !== "PERMISSION_DENIED") throw err;
    }
    if (passed) {
      req.candidateViaGrant = false;
      return next();
    }
    const applicantId = req.params[param];
    const userId = req.user && req.user.user_id;
    const grant = applicantId && userId
      ? await req.tenantDb((c) => repo.liveGrant(c, applicantId, userId))
      : null;
    if (!grant) throw new AppError("PERMISSION_DENIED", `No permission for ${M}.${action}`, 403);
    req.candidateViaGrant = true;
    req.candidateGrant = grant;
    req.scope_ids = null;
    return next();
  });
}

module.exports = { requireCandidate };
