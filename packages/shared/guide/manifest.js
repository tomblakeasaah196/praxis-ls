"use strict";
/**
 * A help video's manifest (doc/HELP_CENTER.md §7.2, schema 1): its chapters, every line of narration
 * in French and English with its time, and the screens it films.
 *
 * ONE PARSER, three readers. `scripts/video/assemble.js` checks what it writes with it, the API reads
 * the committed manifests with it (`src/modules/help/help-video.manifests.js`), and the guide gate
 * (`npm run check:guide`, Help Center PR 1) checks `doc/manual/videos/*.json` and every `video:` link
 * with it. A manifest that one of them accepts and another refuses would put a cue at the wrong
 * second, which is exactly the failure a manifest exists to prevent.
 *
 * Plain functions over plain objects, no Zod: the gate runs in CI before anything is installed in the
 * client, and the rules here are about order and time, which a schema library says badly.
 */

const SCHEMA = 1;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A bare file name beside the manifest: no folder, no traversal. */
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
/** What a tenant reads never carries an em dash or a double dash (CLAUDE.md, rule six). */
const DASH_RE = /—|--/;
/**
 * The partner's name stays out of every word a reader is given (HELP_CENTER §6.3, decision 4). The
 * pattern is built from parts so this file is not itself a match for a repository-wide search.
 */
const PARTNER_RE = new RegExp(["smart", "\\s?ls"].join(""), "i");
/** What names a tab in an address (client/src/lib/use-url-tab.ts). A cue's route may carry these, and nothing else. */
const TAB_PARAMS = Object.freeze(["tab", "view"]);
/** A cue's route without its tab: the screen, as `routes` lists it. */
const screenOf = (route) => String(route).split(/[?#]/)[0];
/** Half a second: how far an uploaded MP4's length may differ from its manifest (§7.1). */
const LENGTH_TOLERANCE = 0.5;

const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isTime = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** "02:14" or "1:02:14" to seconds; null when it is not a time. */
function parseMoment(text) {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(String(text || "").trim());
  if (!m) return null;
  const [, h, mm, ss] = m;
  if (Number(ss) > 59 || (h !== undefined && Number(mm) > 59)) return null;
  return Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss);
}

/** Seconds as "02:14", or "1:02:14" past an hour. */
function formatMoment(seconds) {
  const t = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/** The words of a manifest a reader is given, with where each sits, for the dash and partner checks. */
function wordsOf(m) {
  const out = [];
  if (m.title) for (const lang of ["fr", "en"]) out.push([`title.${lang}`, m.title[lang]]);
  if (isText(m.series)) out.push(["series", m.series]);
  (Array.isArray(m.chapters) ? m.chapters : []).forEach((c, i) => {
    if (c && c.title) for (const lang of ["fr", "en"]) out.push([`chapters[${i}].title.${lang}`, c.title[lang]]);
  });
  (Array.isArray(m.cues) ? m.cues : []).forEach((c, i) => {
    if (c) for (const lang of ["fr", "en"]) out.push([`cues[${i}].${lang}`, c[lang]]);
  });
  return out.filter(([, v]) => typeof v === "string");
}

function bilingual(problems, where, v) {
  if (!v || typeof v !== "object" || !isText(v.fr) || !isText(v.en)) problems.push(`${where} needs both fr and en.`);
}

/**
 * Every problem with a manifest, as sentences; an empty list means it is sound.
 *
 * `routeExists(route)` is optional: given, every route a cue or the manifest names must pass it (the
 * gate passes the screen registry's lookup; the API passes nothing, since a release that shipped the
 * manifest also shipped its routes).
 */
function checkManifest(m, { routeExists } = {}) {
  const problems = [];
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["The manifest is not an object."];
  if (m.schema !== SCHEMA) problems.push(`schema must be ${SCHEMA}.`);
  if (typeof m.slug !== "string" || !SLUG_RE.test(m.slug) || m.slug.length > 80)
    problems.push("slug must be lowercase letters, digits and dashes.");
  bilingual(problems, "title", m.title);
  if (m.series !== undefined && !isText(m.series)) problems.push("series, when given, is text.");
  if (m.part !== undefined || m.parts !== undefined) {
    if (!Number.isInteger(m.part) || !Number.isInteger(m.parts) || m.part < 1 || m.part > m.parts)
      problems.push("part and parts are whole numbers, part between 1 and parts.");
  }
  if (m.voice !== "fr" && m.voice !== "en") problems.push('voice is "fr" or "en".');
  if (!isTime(m.duration) || m.duration <= 0) problems.push("duration is a length in seconds.");
  if (typeof m.file !== "string" || !FILE_RE.test(m.file) || !/\.mp4$/i.test(m.file))
    problems.push("file is a bare .mp4 file name.");
  if (!m.captions || typeof m.captions !== "object") problems.push("captions names the en and fr .vtt files.");
  else for (const lang of ["en", "fr"]) {
    const f = m.captions[lang];
    if (typeof f !== "string" || !FILE_RE.test(f) || !/\.vtt$/i.test(f)) problems.push(`captions.${lang} is a bare .vtt file name.`);
  }
  if (typeof m.poster !== "string" || !FILE_RE.test(m.poster) || !/\.(jpe?g|png|webp)$/i.test(m.poster))
    problems.push("poster is a bare .jpg, .png or .webp file name.");
  if (m.audience !== undefined && m.audience !== "all") problems.push('audience is "all" or left out.');

  const routes = Array.isArray(m.routes) ? m.routes : null;
  if (!routes) problems.push("routes is a list.");
  else for (const r of routes) if (typeof r !== "string" || !r.startsWith("/") || r.includes("?")) problems.push(`routes holds "${r}", which is not a route.`);
  if (routes && !routes.length && m.audience !== "all") problems.push('A video with no routes must say audience "all", or no reader would ever see it.');

  const chapters = Array.isArray(m.chapters) ? m.chapters : null;
  if (!chapters || !chapters.length) problems.push("chapters is a list of at least one chapter.");
  else {
    let prevEnd = 0;
    chapters.forEach((c, i) => {
      const where = `chapters[${i}]`;
      if (!c || typeof c !== "object") return problems.push(`${where} is not an object.`);
      if (c.n !== i + 1) problems.push(`${where}.n must be ${i + 1}.`);
      bilingual(problems, `${where}.title`, c.title);
      if (!isTime(c.start) || !isTime(c.end) || c.end <= c.start) return problems.push(`${where} needs a start before its end.`);
      if (Math.abs(c.start - prevEnd) > 0.05) problems.push(`${where} starts at ${c.start}, not where the one before ended (${prevEnd}).`);
      prevEnd = c.end;
    });
    if (isTime(m.duration) && Math.abs(prevEnd - m.duration) > 0.05) problems.push(`The last chapter ends at ${prevEnd}, not at the video's end (${m.duration}).`);
  }

  const cues = Array.isArray(m.cues) ? m.cues : null;
  if (!cues || !cues.length) problems.push("cues is a list of at least one line.");
  else {
    let prev = -1;
    const named = new Set();
    cues.forEach((c, i) => {
      const where = `cues[${i}]`;
      if (!c || typeof c !== "object") return problems.push(`${where} is not an object.`);
      if (!isTime(c.start) || !isTime(c.end) || c.end <= c.start) problems.push(`${where} needs a start before its end.`);
      else {
        if (c.start < prev) problems.push(`${where} starts before the line ahead of it.`);
        prev = c.start;
        if (isTime(m.duration) && c.end > m.duration + 0.05) problems.push(`${where} ends after the video does.`);
      }
      if (!isText(c.fr) || !isText(c.en)) problems.push(`${where} needs both fr (spoken) and en (subtitle).`);
      const chapter = chapters && chapters[c.chapter - 1];
      if (!Number.isInteger(c.chapter) || !chapter) problems.push(`${where}.chapter names no chapter.`);
      else if (isTime(c.start) && (c.start < chapter.start - 0.05 || c.start >= chapter.end)) problems.push(`${where} is not inside chapter ${c.chapter}.`);
      if (c.route !== null && (typeof c.route !== "string" || !c.route.startsWith("/"))) problems.push(`${where}.route is a route or null.`);
      if (typeof c.route === "string") {
        named.add(screenOf(c.route));
        const query = [...new URLSearchParams(c.route.split("?")[1] || "").keys()];
        if (query.some((k) => !TAB_PARAMS.includes(k))) problems.push(`${where}.route carries more than its tab (${TAB_PARAMS.join(", ")}).`);
      }
    });
    if (routes) for (const r of named) if (!routes.includes(r)) problems.push(`routes misses "${r}", which a cue is spoken over.`);
  }

  // `offer`: the pages a line is also shown on, though it was filmed elsewhere (moments.js). It opens nothing: who
  // may see the video is still `routes` and `audience`.
  const offered = (cues || []).flatMap((c, i) => {
    if (!c || c.offer === undefined) return [];
    const sound = Array.isArray(c.offer) && c.offer.length > 0 && c.offer.every((r) => typeof r === "string" && r.startsWith("/") && !r.includes("?"));
    if (!sound) problems.push(`cues[${i}].offer is a list of routes, without a tab.`);
    return sound ? c.offer : [];
  });
  if (routeExists) for (const r of offered) if (!routeExists(r)) problems.push(`The offered route "${r}" is not in the screen registry.`);

  if (routeExists && routes) for (const r of routes) if (typeof r === "string" && !routeExists(r)) problems.push(`The route "${r}" is not in the screen registry.`);

  for (const [where, text] of wordsOf(m)) {
    if (DASH_RE.test(text)) problems.push(`${where} has an em dash or a double dash.`);
    if (PARTNER_RE.test(text)) problems.push(`${where} names the partner (doc/HELP_CENTER.md §6.3).`);
  }
  return problems;
}

/** Parse a manifest's text: `{ manifest, problems }`, `manifest` null when it is not JSON. */
function parseManifest(text, opts) {
  let m;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return { manifest: null, problems: [`Not JSON: ${e.message}`] };
  }
  return { manifest: m, problems: checkManifest(m, opts) };
}

/** May a reader see this video? `canOpen(route)` is the reader's route check (§7.4). */
function visibleTo(m, canOpen) {
  if (m.audience === "all") return true;
  return (m.routes || []).some((r) => canOpen(r));
}

/** The chapter a second falls in, or null. */
function chapterAt(m, seconds) {
  return (m.chapters || []).find((c) => seconds >= c.start && seconds < c.end) || null;
}

/** Does a `video:<slug>@mm:ss` moment land inside this video? */
function holdsMoment(m, seconds) {
  return isTime(seconds) && seconds < m.duration;
}

/** Is an uploaded file's length the manifest's, within half a second? */
function lengthMatches(m, seconds) {
  return isTime(seconds) && Math.abs(seconds - m.duration) <= LENGTH_TOLERANCE;
}

module.exports = {
  SCHEMA,
  SLUG_RE,
  FILE_RE,
  LENGTH_TOLERANCE,
  checkManifest,
  parseManifest,
  screenOf,
  TAB_PARAMS,
  visibleTo,
  chapterAt,
  holdsMoment,
  lengthMatches,
  parseMoment,
  formatMoment,
};
