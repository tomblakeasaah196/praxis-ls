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
const { logger } = require("../../../config/logger");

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
  // Stream straight through nginx rather than letting it spool the response
  // into a temporary file first (up to 1 GB, on this server's own disk).
  // Spooling is also why a cut on 3 Dec 2026 reached the ops server minutes
  // late: nginx kept sending what it had stored after the API had restarted.
  res.set("X-Accel-Buffering", "no");
  if (found.local) {
    // sendFile handles Range, so an interrupted multi-gigabyte download
    // resumes where it stopped instead of starting again.
    return res.sendFile(found.local, { dotfiles: "deny", acceptRanges: true });
  }

  // No longer on this disk: passed on from the cloud copy, honouring Range
  // (only `bytes=N-` or `bytes=N-M`, which is all the agent sends).
  const range = /^bytes=\d+-\d*$/.test(String(req.headers.range || "")) ? req.headers.range : null;
  const store = require("../../../services/platform/backup-storage.service");
  let obj;
  try {
    obj = await store.cloud.openForDownload(found.cloud, range);
  } catch (err) {
    // R2 refuses a range that starts past the end: the agent's partial file is
    // longer than the object, and it must start again.
    if (err && (err.name === "InvalidRange" || (err.$metadata && err.$metadata.httpStatusCode === 416))) {
      return res.status(416).end();
    }
    throw err;
  }
  res.set("Content-Type", "application/octet-stream");
  res.set("Accept-Ranges", "bytes");
  if (obj.contentLength !== null) res.set("Content-Length", String(obj.contentLength));
  if (range && obj.contentRange) {
    res.status(206);
    res.set("Content-Range", obj.contentRange);
  }
  try {
    await require("stream/promises").pipeline(obj.body, res);
  } catch (err) {
    // The downloader went away, or the cloud stream broke, after the headers
    // were sent: nothing more can be said to this client, and the agent
    // resumes from what it has. Logged, not thrown into a response.
    logger.warn({ err: err.message, path: req.query.path }, "backup download ended early");
  }
});

const report = asyncHandler(async (req, res) => {
  res.json({ data: await agent.recordReport(req.body) });
});

/**
 * The newest settings capture, still encrypted to the backup key: the live
 * copy on the ops server runs with these settings (doc/STANDBY.md). 404 when
 * no deploy has captured them with the current key yet.
 */
const settings = asyncHandler(async (_req, res) => {
  const found = await agent.settingsCapture();
  if (!found) throw new AppError("NOT_FOUND", "Not found", 404);
  res.set("Cache-Control", "no-store");
  res.set("X-Captured-At", found.captured_at);
  return res.sendFile(found.file, { dotfiles: "deny", headers: { "Content-Type": "application/octet-stream" } });
});

module.exports = { requireAgent, catalogue, file, report, settings };
