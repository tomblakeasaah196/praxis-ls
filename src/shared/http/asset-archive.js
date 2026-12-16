/**
 * The screen files of earlier versions, kept for a week (faults c3c11a11 and
 * 2d6b9bfd, 16/12/2026).
 *
 * THE FAULT. "A screen's code would not load, even after a reload" came back
 * twice. Every deploy replaces the hashed files under client/dist/assets with
 * new names, and the container that held the old ones is thrown away. A tab
 * opened before the deploy still asks for the old names. The fix of 16/12
 * (#881) taught the APP to reload onto the newest version when that happens,
 * but the tabs that fail are the ones still RUNNING the old app: their own
 * service worker serves them the old shell, which never contained the fix. The
 * fault came back on a tab of release 014a95b, a day older than #881. Code in
 * the app cannot reach a tab that cannot load the app's new code.
 *
 * THE CURE, ON THE SERVER. The one thing every tab reaches, whatever version it
 * runs, is this server. So at boot each version copies its screen files into a
 * folder that survives deploys (the `./data` volume, shared by the primary and
 * the standby), and a request for a file this version does not have is
 * answered from that folder before it is refused. An old tab then opens its
 * screens as it did before the deploy, and takes the new version when the
 * person accepts the update banner.
 *
 * A WEEK (owner's decision, 16/12/2026). Each boot stamps the files of the
 * running version with the time; a file that has not been part of a running
 * version for KEEP_MS is removed. A tab left open over a weekend or a short
 * holiday is covered, and the folder stays at a few hundred megabytes at most.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const fsp = fs.promises;

const KEEP_MS = 7 * 24 * 60 * 60_000;
/** A half-copied file (a crash between copy and rename) is cleared after this. */
const TEMP_MS = 60 * 60_000;

/** A built file's name: no folders, no leading dot, nothing to climb out with. */
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const ASSET_PATH = /^\/assets\/([^/]+)$/;

/**
 * Copy this version's files into the archive, stamp them as current, and
 * remove what no running version has named for `keepMs`. Safe to run from two
 * processes at once (primary and standby): a copy lands under a temporary name
 * and is renamed into place, so a reader never sees half a file.
 */
async function archiveBuildAssets({ distAssets, archiveDir, keepMs = KEEP_MS, now = Date.now() }) {
  await fsp.mkdir(archiveDir, { recursive: true });
  const stamp = new Date(now);
  const current = new Set();
  let copied = 0;

  for (const entry of await fsp.readdir(distAssets, { withFileTypes: true })) {
    if (!entry.isFile() || !FILE_NAME.test(entry.name)) continue;
    current.add(entry.name);
    const dest = path.join(archiveDir, entry.name);
    if (!fs.existsSync(dest)) {
      const tmp = `${dest}.${process.pid}.tmp`;
      await fsp.copyFile(path.join(distAssets, entry.name), tmp);
      await fsp.rename(tmp, dest);
      copied += 1;
    }
    await fsp.utimes(dest, stamp, stamp);
  }

  let removed = 0;
  for (const name of await fsp.readdir(archiveDir)) {
    if (current.has(name)) continue;
    const file = path.join(archiveDir, name);
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) continue;
    const limit = name.endsWith(".tmp") ? TEMP_MS : keepMs;
    if (now - st.mtimeMs > limit) {
      await fsp.rm(file, { force: true });
      removed += 1;
    }
  }
  return { current: current.size, copied, removed };
}

/** The archived file for a request path, or null when it is not one we keep. */
function archivedFileFor(archiveDir, reqPath) {
  const m = ASSET_PATH.exec(String(reqPath || ""));
  if (!m || !FILE_NAME.test(m[1])) return null;
  const file = path.join(archiveDir, m[1]);
  return fs.existsSync(file) ? file : null;
}

/**
 * Answer an earlier version's file from the archive. Calls `missing()` when
 * the archive does not have it (or it was removed between the look and the
 * send), so the caller's 404 stays the one answer for a file nobody has.
 */
function sendArchivedAsset(archiveDir, req, res, missing) {
  const file = archivedFileFor(archiveDir, req.path);
  if (!file) return missing();
  // Hashed names: the same hour every other built file gets (spa-cache.js).
  return res.sendFile(file, { maxAge: "1h" }, (err) => {
    if (err && !res.headersSent) missing();
  });
}

module.exports = { archiveBuildAssets, archivedFileFor, sendArchivedAsset, KEEP_MS };
