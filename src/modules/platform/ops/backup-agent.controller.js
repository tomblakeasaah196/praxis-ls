// ai:none — the ops server's machine-to-machine backup channel. No person and no copilot calls it.
// search:none — it serves encrypted files to the ops server; there are no records a person opens here.
/**
 * The ops server's backup channel (OPS_PLATFORM_PLAN decision 5). See
 * services/platform/backup-agent.service.js for why the ops server pulls.
 *
 * Mounted at /api/platform/backup-agent, BEFORE platformAuth: the caller is a
 * server, not a console user, and it authenticates with the agent token
 * (derived from the backup key) in `Authorization: Bearer …`.
 *
 * A refusal says as little as possible: 401 for any token problem, 404 for any
 * file that is not on offer. Telling a caller WHICH part was wrong helps only
 * the caller who should not be here.
 */
"use strict";

const agent = require("../../../services/platform/backup-agent.service");
const { asyncHandler, AppError } = require("../../../utils/errors");

async function checkAgent(req) {
  const h = String(req.headers.authorization || "");
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  const auth = await agent.authenticate(token);
  if (!auth.ok) {
    // 503 for "this server has no key yet" so the ops server can say the
    // problem is on this side, not with its own key.
    if (auth.reason === "no_key") {
      throw new AppError("BACKUP_KEY_NOT_SET", "No backup encryption key is set on this server", 503);
    }
    throw new AppError("UNAUTHORIZED", "Not authorised", 401);
  }
}

/**
 * Named, so the route-table test (platform-capability-coverage) can see that
 * every route here carries it: these are the platform router's only routes
 * with no capability, because the caller is a server and not a console user.
 */
function backupAgentCheck(req, _res, next) {
  checkAgent(req).then(() => next(), next);
}
const requireAgent = backupAgentCheck;

const catalogue = asyncHandler(async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ data: await agent.catalogue() });
});

const file = asyncHandler(async (req, res) => {
  const found = await agent.resolveFile(req.query.path);
  if (!found) throw new AppError("NOT_FOUND", "Not found", 404);
  res.set("Cache-Control", "no-store");
  if (found.local) {
    // sendFile handles Range, so an interrupted multi-gigabyte download
    // resumes where it stopped instead of starting again.
    return res.sendFile(found.local, { dotfiles: "deny", acceptRanges: true });
  }
  // No longer on this disk: streamed from the cloud copy, whole (a 200, which
  // the agent takes as "start the file again").
  const body = await require("../../../services/platform/backup-storage.service").cloud.openStream(found.cloud);
  res.set("Content-Type", "application/octet-stream");
  await require("stream/promises").pipeline(body, res);
});

const report = asyncHandler(async (req, res) => {
  res.json({ data: await agent.recordReport(req.body) });
});

module.exports = { requireAgent, catalogue, file, report };
