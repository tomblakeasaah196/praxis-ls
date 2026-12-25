"use strict";
/**
 * The ground of the video about getting help (scenes/hc1-getting-help.js). Two things it needs that no other video does:
 *
 *   - THE VIDEO LIBRARY. A fresh copy has the manifests and no file, so the Videos tab, Video Moments and the player are
 *     empty. `publishLibrary` puts the finished files up through the product's own upload (each is checked on what it
 *     contains and on its length against this release's manifest) and publishes them. The files are found by the names
 *     in the manifests, under the folders of `VIDEO_LIBRARY`; a video whose files are not there, or are of another
 *     length, is left out and said. Nothing is copied into the repository.
 *   - BRICE'S LEAVE, his tasks and his tickets, as the videos about them have them (ground.js), around today.
 *
 * Refused anywhere but a development database on this machine (ground.guard).
 */
const fs = require("node:fs");
const path = require("node:path");
const ground = require("./ground");
const { emailOf } = require("./cast");
const { people, with_, clockIn } = require("./notes-video-ground");

const PEOPLE = ["brice", "nadege", "patrick", "carine"].map(emailOf);
/** Today in Douala (UTC+1, no summer time), as YYYY-MM-DD: the day Brice's month is built around. */
const today = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);

/** Every video, caption and poster under the library's folders, by its name; the first found answers. */
function filesUnder(dirs, depth = 3) {
  const found = new Map();
  const walk = (dir, left) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (left > 0 && !e.name.startsWith(".")) walk(full, left - 1); }
      else if (/^Praxis-LS-.+\.(mp4|vtt|jpg)$/i.test(e.name) && !found.has(e.name)) found.set(e.name, full);
    }
  };
  for (const dir of dirs) if (fs.existsSync(dir)) walk(dir, depth);
  return found;
}

/** The four files of a manifest, or what is missing. */
function filesOf(manifest, found) {
  const names = { video: manifest.file, captions_en: manifest.captions.en, captions_fr: manifest.captions.fr, poster: manifest.poster };
  const missing = Object.values(names).filter((n) => !found.has(n));
  return missing.length ? { missing } : { files: Object.fromEntries(Object.entries(names).map(([kind, n]) => [kind, found.get(n)])) };
}

async function publishLibrary(log = console.warn) {
  ground.guard();
  const dirs = (process.env.VIDEO_LIBRARY || "").split(path.delimiter).filter(Boolean);
  if (!dirs.length) throw new Error("VIDEO_LIBRARY is not set: name the folders the finished videos are in (doc/TRAINING_VIDEOS.md §4.1).");
  const videos = require("../../src/modules/help/help-video.service");
  const manifests = require("../../src/modules/help/help-video.manifests");
  const repo = require("../../src/modules/help/help-video.repo");
  const actor = { platform_user_id: null };
  const found = filesUnder(dirs);
  let up = 0;
  for (const m of manifests.all().values()) {
    if (videos.stateOf(m, await repo.getVideo(m.slug)) === "published") { up += 1; continue; }
    const { files, missing } = filesOf(m, found);
    if (missing) { log(`videos: ${m.slug} left out, not found: ${missing.join(", ")}`); continue; }
    try {
      const rev = await videos.startRevision(m.slug, actor);
      for (const [kind, file] of Object.entries(files)) {
        const body = fs.readFileSync(file);
        const u = await videos.startUpload(m.slug, rev.revision_id, { kind, bytes: body.length }, actor);
        for (let n = 1; n <= u.piece_count; n++) await videos.putPiece(m.slug, u.upload_id, n, body.subarray((n - 1) * u.piece_bytes, n * u.piece_bytes));
        await videos.finishUpload(m.slug, u.upload_id);
      }
      await videos.finishRevision(m.slug, rev.revision_id, actor);
      await videos.setState(m.slug, "published", actor);
      up += 1;
    } catch (err) {
      // taxonomy: degraded-optional: a file of another release is refused by the product's own check, and said here.
      log(`videos: ${m.slug} left out: ${err.message}`);
    }
  }
  log(`videos: ${up} published on this copy`);
  for (const slug of ["ws2-your-hr"]) if (videos.stateOf(manifests.get(slug), await repo.getVideo(slug)) !== "published") throw new Error(`The video needs ${slug} in the library.`);
}

async function ensureHelpVideoData(log = console.warn) {
  await ground.switchOnAssistant(log);
  await ground.ensureSandboxData(log);
  await ground.ready(PEOPLE);
  await ground.resetSecurity(PEOPLE);
  await ground.ensureWorkspaceData(log, { day: today() });
  await ground.ensureMyHrData(log, { day: today() });
  await publishLibrary(log);
  await fresh();
}

/**
 * Where every shot starts: no request, answer or ticket a take left, no video marked Watched, and Brice at work since
 * this morning. `tickets` are added to the sample ones.
 */
async function fresh({ tickets = [] } = {}) {
  const quiet = () => {};
  await ground.resetMyHrTakes(quiet, { day: today() });
  await ground.ensureSupportData(quiet, { anchor: new Date(Date.now() - 4 * 60000), extra: tickets });
  await with_(async (c) => {
    const who = await people(c);
    await c.query("DELETE FROM help_video_view WHERE user_id = $1", [who.brice.user_id]);
    await clockIn(c, who);
  });
}

module.exports = { ensureHelpVideoData, fresh, publishLibrary, filesUnder, filesOf };
