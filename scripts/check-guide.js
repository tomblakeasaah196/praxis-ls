#!/usr/bin/env node
"use strict";
/**
 * The Help Center gate (doc/HELP_CENTER.md §12.1, CLAUDE.md's eighth rule):
 * the guide follows the screens.
 *
 *   npm run check:guide          from the repo root; in `npm run ci` and CI
 *
 * A chapter in doc/manual/ names screens, buttons, grants, pictures and video moments. Each of
 * those can stop being true without a test going red: a button is renamed, a route moves, a
 * picture keeps showing last month's screen. This reads every chapter and fails on:
 *
 *   1. a chapter that does not parse; an id used twice in the guide; an area that is not an
 *      areas.ts key; a picture taken as someone the cast does not have;
 *   2. a `screen=`, a link or a picture's `open` that is not a route of the screen registry
 *      (a redirect included: link to where it goes), or a `?tab=` the screen does not have;
 *   3. a `#slug` link that names no section or task;
 *   4. a `needs` naming a module no code knows;
 *   5. a **bold** name not found in client/src (whitespace folded), so a renamed button fails
 *      its chapter;
 *   6. a picture with no spec, no file, or a stale file (its spec, the code that draws its screen
 *      or its `sources` changed since it was taken, doc/HELP_CENTER.md §6.2: retake it with
 *      `npm run guide:shots -- --stale`); a spec no chapter shows; a picture file nothing shows;
 *   7. a `video:` moment with no committed manifest, or past its end;
 *   8. an em dash, a double dash or a tenant's name in a chapter or a manifest's text (§6.3);
 *   9. ON A CHANGE: a branch that changes code a chapter covers (its sections' feature folders, its
 *      `covers`, the code its pictures count) without touching that chapter or its pictures, unless the
 *      PR body or a commit message says `Help-unchanged: <reason>`. Until an area has a chapter,
 *      its screens are not held to this;
 *  10. a chapter's French file (`<chapter>.fr.md`, doc/HELP_CENTER.md §5.4) that does not parse, has
 *      no English chapter, or is not in step with its English: the same sections, tasks, steps,
 *      bullets, notes, rows, pictures, links and grants in the same order, the same **bold** names
 *      (the screen's, in English), and every picture's captions in a ```legend block; and ON A
 *      CHANGE, an English chapter changed without its French, unless the PR body or a commit
 *      message says `French-unchanged: <reason>`.
 *
 * PAUSED UNTIL 4 JANUARY 2027 (owner, 26/12/2026). In the last week before the launch the same
 * pictures were retaken two and three times a day, and most conflicts between open branches were
 * only pictures. So 5 (a renamed button), 6 (a stale or missing picture) and 9 (a change without its
 * chapter) are counted and not failed until that day. Everything is corrected in one go on
 * 3 January, from the list `npm run check:guide -- --owed` prints. The date ends the pause by
 * itself: on 4 January this fails again on whatever is left. Every other rule holds all along.
 *
 * Reads files and git only; no database, no browser.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { URLSearchParams } = require("node:url");
const { parseChapter } = require("../packages/shared/guide/parse");
const { translateChapter } = require("../packages/shared/guide/translate");
const { parseAreas } = require("../packages/shared/guide/areas");
const src = require("./guide/sources");

const ROOT = src.ROOT;
const read = (p) => fs.readFileSync(p, "utf8");
const relOf = (p) => path.relative(ROOT, p).split(path.sep).join("/");

/* ── the repository's facts ──────────────────────────────────────────────── */

function registry() {
  return JSON.parse(read(path.join(ROOT, "client/src/app/screen-registry.json")));
}

/** A route's shape: params are one thing whatever they are called. */
const shape = (route) => route.split("?")[0].split("#")[0].replace(/:[A-Za-z_]+/g, ":").replace(/\/+$/, "") || "/";

function routesOf(reg) {
  const ok = new Map();
  for (const s of reg.screens || []) ok.set(shape(s.route), s.route);
  for (const h of reg.hubs || []) ok.set(shape(h.route), h.route);
  for (const h of reg.section_hubs || []) if (h.route) ok.set(shape(h.route), h.route);
  const redirects = new Map((reg.redirects || []).map((r) => [shape(r.route), r.to]));
  return { ok, redirects };
}

/** Does `route` (no query) match a registered route, params included? */
function registered(routes, route) {
  const want = shape(route);
  if (routes.ok.has(want)) return true;
  const ws = want.split("/");
  for (const have of routes.ok.keys()) {
    const hs = have.split("/");
    if (hs.length === ws.length && hs.every((h, i) => h === ":" || h === ws[i])) return true;
  }
  return false;
}

/** Every module key the code or the registry names. */
function knownModules(reg) {
  const out = new Set();
  for (const s of reg.screens || []) if (s.module_key) out.add(s.module_key.toUpperCase());
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules") walk(p);
      } else if (/\.js$/.test(e.name)) {
        for (const m of read(p).matchAll(/["'](MOD-[0-9]+[A-Z]?)["']/g)) out.add(m[1].toUpperCase());
      }
    }
  };
  walk(path.join(ROOT, "src"));
  return out;
}

/** client/src as one string, whitespace folded: where a bold name must be found. */
function clientCorpus() {
  const parts = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|json)$/.test(e.name) && !/\.(test|spec)\./.test(e.name)) parts.push(read(p));
    }
  };
  walk(path.join(ROOT, "client/src"));
  return fold(parts.join("\n"));
}
const fold = (s) => String(s).replace(/\s+/g, " ");

/** The names a chapter must never print: every tenant whose look the tooling carries (§6.3). */
function tenantNames() {
  const names = [/smart\s*ls/i];
  const brands = path.join(ROOT, "scripts/video/brand");
  if (fs.existsSync(brands)) {
    for (const slug of fs.readdirSync(brands)) {
      names.push(new RegExp(`\\b${slug.replace(/[^a-z0-9]/gi, "")}\\b`, "i"));
      const file = path.join(brands, slug, "branding.json");
      if (fs.existsSync(file)) {
        const name = JSON.parse(read(file)).appearance?.name;
        if (name) names.push(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"), "i"));
      }
    }
  }
  return names;
}

function castKeys() {
  try {
    return new Set(Object.keys(require("./video/cast").CAST));
  } catch {
    /* @silent:parse the cast is not on this branch: every `as` is reported instead */
    return new Set();
  }
}

/* ── walking a chapter ───────────────────────────────────────────────────── */

/** Every inline in a chapter, with the line of the block it sits in. */
function inlinesOf(chapter) {
  const out = [];
  const visit = (v, line) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, line); return; }
    if (!v || typeof v !== "object") return;
    const at = typeof v.line === "number" ? v.line : line;
    if (typeof v.t === "string") out.push({ node: v, line: at });
    for (const [k, x] of Object.entries(v)) if (k !== "shots" && x && typeof x === "object") visit(x, at);
  };
  visit(chapter.intro, 1);
  visit(chapter.sections, 1);
  return out;
}

/** Every picture a chapter shows: { shot, line }. */
function picturesOf(chapter) {
  const out = [];
  const visit = (v, line) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, line); return; }
    if (!v || typeof v !== "object") return;
    const at = typeof v.line === "number" ? v.line : line;
    if (v.kind === "picture" && v.shot) out.push({ shot: v.shot, line: at });
    if (v.t === "img" && v.shot) out.push({ shot: v.shot, line: at });
    for (const [k, x] of Object.entries(v)) if (k !== "shots" && x && typeof x === "object") visit(x, at);
  };
  visit(chapter.intro, 1);
  visit(chapter.sections, 1);
  const seen = new Set();
  return out.filter((p) => (seen.has(p.shot) ? false : seen.add(p.shot)));
}

/** Every section and task id, with its line. */
function idsOf(chapter) {
  const out = [];
  for (const s of chapter.sections) {
    out.push({ id: s.id, line: s.line });
    const visit = (blocks) => {
      for (const b of blocks || []) if (b.kind === "task") { out.push({ id: b.id, line: b.line }); visit(b.blocks); }
    };
    visit(s.blocks);
  }
  return out;
}

/** Every `needs` in a chapter: { need: [[{module, action}]], line }. */
function needsOf(chapter) {
  const out = [];
  const visit = (v, line) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, line); return; }
    if (!v || typeof v !== "object") return;
    const at = typeof v.line === "number" ? v.line : line;
    if (Array.isArray(v.need)) out.push({ need: v.need, text: v.needs, line: at });
    for (const [k, x] of Object.entries(v)) if (k !== "shots" && k !== "need" && x && typeof x === "object") visit(x, at);
  };
  visit(chapter.sections, 1);
  return out;
}

/* ── video manifests (the committed half of PR 2, §7.2) ─────────────────── */

function manifests(dir) {
  const vdir = path.join(dir, "videos");
  const out = new Map();
  if (!fs.existsSync(vdir)) return out;
  for (const f of fs.readdirSync(vdir).filter((x) => x.endsWith(".json"))) {
    out.set(f.replace(/\.json$/, ""), { file: path.join(vdir, f), data: JSON.parse(read(path.join(vdir, f))) });
  }
  return out;
}

/** A manifest's length in seconds, however it states it, or null. */
function lengthOf(m) {
  for (const k of ["duration", "length", "seconds"]) if (typeof m[k] === "number") return m[k];
  const cues = m.cues || m.lines || [];
  const ends = cues.map((c) => (typeof c.end === "number" ? c.end : typeof c.at === "number" ? c.at : 0));
  return ends.length ? Math.max(...ends) : null;
}

/** The text a viewer reads in a manifest: its cues' words and its titles. */
function manifestTexts(m) {
  const out = [];
  const visit = (v, key) => {
    if (typeof v === "string") { if (["en", "fr", "text", "title", "title_fr", "speech", "name"].includes(key)) out.push(v); return; }
    if (Array.isArray(v)) { for (const x of v) visit(x, key); return; }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visit(x, k);
  };
  visit(m, null);
  return out;
}

/* ── rule 9: the branch's changes ────────────────────────────────────────── */

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/**
 * What this branch changed, and what it says about Help, or null when there is nothing to
 * compare with (a push to main, a checkout with no base).
 */
function branchChange() {
  const baseRef = process.env.GUIDE_BASE || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : "origin/main");
  let base;
  try {
    base = git(["merge-base", baseRef, "HEAD"]);
  } catch {
    /* @silent:parse no base to compare with: rule 9 is reported as skipped below */
    return null;
  }
  const changed = new Set();
  const add = (out) => out.split("\n").filter(Boolean).forEach((f) => changed.add(f));
  add(git(["diff", "--name-only", base]));
  try {
    add(git(["ls-files", "--others", "--exclude-standard"]));
  } catch {
    /* @silent:parse untracked files are a local nicety; CI has none */
  }
  let messages = "";
  try {
    messages = git(["log", "--format=%B", `${base}..HEAD`]);
  } catch {
    /* @silent:parse a shallow history: the PR body below still counts */
  }
  if (process.env.GITHUB_EVENT_PATH && fs.existsSync(process.env.GITHUB_EVENT_PATH)) {
    const ev = JSON.parse(read(process.env.GITHUB_EVENT_PATH));
    if (ev.pull_request && ev.pull_request.body) messages += `\n${ev.pull_request.body}`;
  }
  return { base, changed: [...changed], messages };
}

const HELP_UNCHANGED = /^\s*Help-unchanged:\s*\S.*$/m;
const FRENCH_UNCHANGED = /^\s*French-unchanged:\s*\S.*$/m;

/** The pause of 5, 6 and 9. `from` is main when it began; `until` is the first day they fail again. */
const PAUSE = Object.freeze({ from: "408d9eeb5e", until: "2027-01-04" });
const isPaused = (day = new Date().toISOString().slice(0, 10)) => day < PAUSE.until;

/** Is `file` under one of `paths` (a folder or a file)? */
const under = (file, paths) => paths.some((p) => file === p || file.startsWith(`${p.replace(/\/+$/, "")}/`));
const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || f.includes("__snapshots__");

/* ── the check ───────────────────────────────────────────────────────────── */

/**
 * @param {object} [o]
 * @param {string} [o.dir]       the manual (doc/manual)
 * @param {object|null} [o.change] { changed: string[], messages: string } for rule 9; undefined reads git
 * @param {boolean} [o.paused]   whether 5, 6 and 9 only count; undefined reads the date
 * @returns {{ problems: {file: string, line: number, msg: string}[], owed: object[], notes: string[] }}
 *   `owed` is what the pause lets through, in the same shape as `problems`
 */
function check(o = {}) {
  const dir = o.dir || src.MANUAL_DIR;
  const problems = [];
  const notes = [];
  const owed = [];
  const say = (file, line, msg) => problems.push({ file, line: line || 1, msg });
  const paused = o.paused === undefined ? isPaused() : o.paused;
  /** A screen moved and the guide did not: owed while the pause lasts, a failure before and after it. */
  const behind = paused ? (file, line, msg) => owed.push({ file, line: line || 1, msg }) : say;

  const reg = o.registry || registry();
  const routes = routesOf(reg);
  const areas = new Set(parseAreas(o.areasSource || read(path.join(ROOT, "client/src/app/layout/areas.ts"))).map((a) => a.key));
  const modules = o.modules || knownModules(reg);
  const corpus = o.corpus || clientCorpus();
  const tenants = o.tenants || tenantNames();
  const cast = o.cast || castKeys();
  const videos = manifests(dir);

  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md").sort() : [];
  const FRENCH = /\.fr\.md$/;
  const files = all.filter((f) => !FRENCH.test(f));
  const frenchFiles = all.filter((f) => FRENCH.test(f));
  const chapters = [];
  for (const f of files) {
    const file = relOf(path.join(dir, f));
    const slug = f.replace(/\.md$/, "");
    const text = read(path.join(dir, f));
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) say(file, 1, `a chapter's file name is lowercase words and dashes, not "${f}"`);
    const { chapter, problems: parsed } = parseChapter(text, { slug });
    for (const p of parsed) say(file, p.line, p.msg);
    chapters.push({ slug, file, text, chapter });
  }

  // 1 · ids unique across the guide; areas real.
  const ids = new Map();
  for (const c of chapters) {
    for (const key of [c.chapter.area, ...c.chapter.areas].filter(Boolean)) {
      if (!areas.has(key)) say(c.file, 1, `area "${key}" is not an areas.ts key (${[...areas].join(", ")})`);
    }
    for (const { id, line } of idsOf(c.chapter)) {
      if (!id) continue;
      if (ids.has(id)) say(c.file, line, `#${id} is already used (${ids.get(id).file}:${ids.get(id).line}): an id is unique in the whole guide`);
      else ids.set(id, { file: c.file, line, slug: c.slug });
    }
  }

  const checkRoute = (file, line, route, what) => {
    const [pathPart, query = ""] = route.split("?");
    if (routes.redirects.has(shape(pathPart))) {
      say(file, line, `${what} ${route} is an old address that redirects to ${routes.redirects.get(shape(pathPart))}: use that`);
      return;
    }
    if (!registered(routes, pathPart)) {
      say(file, line, `${what} ${route} is not a route of client/src/app/screen-registry.json`);
      return;
    }
    const tab = new URLSearchParams(query).get("tab");
    if (tab !== null) {
      const folders = src.screenSources(pathPart);
      const has = (reg.tabs || []).some((t) => t.value === tab && under(t.source, folders));
      if (!has) say(file, line, `${what} ${route}: the screen has no tab "${tab}" in the registry's tabs[]`);
    }
  };

  for (const c of chapters) {
    const { chapter, file } = c;

    // 2 · screens and links are registered routes.
    for (const s of chapter.sections) if (s.screen) checkRoute(file, s.line, s.screen, "screen=");
    for (const { node, line } of inlinesOf(chapter)) {
      if (node.t === "link") checkRoute(file, line, node.to, "the link to");
      // 3 · a #slug link names a section or task somewhere in the guide.
      if (node.t === "ref" && !ids.has(node.id)) say(file, line, `the link to #${node.id} names no section or task`);
      // 5 · a bold name is on a screen.
      if (node.t === "b" && !corpus.includes(fold(node.v).trim())) {
        behind(file, line, `**${node.v}** is not found in client/src: name it exactly as the screen does (a renamed control renames its chapter)`);
      }
      // 7 · a video moment is inside a committed video.
      if (node.t === "video") {
        const m = videos.get(node.slug);
        if (!m) say(file, line, `video:${node.slug} has no manifest in doc/manual/videos/`);
        else {
          const len = lengthOf(m.data);
          if (len === null) say(file, line, `video:${node.slug}'s manifest states no length`);
          else if (node.at > len) say(file, line, `video:${node.slug}@${node.at}s is past the video's end (${Math.floor(len)}s)`);
        }
      }
    }

    // 4 · needs name modules the code knows.
    for (const { need, text, line } of needsOf(chapter)) {
      for (const any of need) for (const { module } of any) {
        if (!modules.has(String(module).toUpperCase())) say(file, line, `needs="${text}": ${module} is a module no code knows`);
      }
    }

    // 6 · pictures: a spec, files, current; nothing orphaned.
    const shown = picturesOf(chapter);
    const shownIds = new Set(shown.map((p) => p.shot));
    const shots = src.readShots(c.slug, dir);
    for (const { shot, line } of shown) {
      const spec = chapter.shots[shot];
      if (!spec) { say(file, line, `shot:${shot} has no \`\`\`shot ${shot} spec in the chapter`); continue; }
      for (const who of [spec.as, spec.ground && spec.ground.who].filter(Boolean)) {
        if (!cast.has(who)) say(file, spec.line, `shot ${shot}: "${who}" is not in scripts/video/cast.js (add people there, never in a spec)`);
      }
      checkRoute(file, spec.line, spec.open || "/", `shot ${shot} opens`);
      const why = src.staleness(c.slug, spec, shots, dir);
      if (why) behind(file, spec.line, `shot ${shot} is stale: ${why}. Retake it: npm run guide:shots -- --shot ${shot}`);
    }
    for (const spec of Object.values(chapter.shots)) {
      if (!shownIds.has(spec.id)) say(file, spec.line, `shot ${spec.id} is specified but no picture shows it`);
    }
    const img = src.imgDir(c.slug, dir);
    if (fs.existsSync(img)) {
      const wanted = new Set();
      for (const id of shownIds) {
        const spec = chapter.shots[id];
        if (spec) for (const d of src.devicesOf(spec)) wanted.add(`${id}.${d}.webp`);
      }
      for (const f of fs.readdirSync(img)) {
        if (f === "shots.json") continue;
        if (!wanted.has(f)) say(relOf(path.join(img, f)), 1, "a picture nothing shows: delete it, or show it");
      }
      for (const id of Object.keys(shots)) if (!shownIds.has(id)) say(relOf(path.join(img, "shots.json")), 1, `${id} is recorded but no chapter shows it`);
    }

    // 8 · no dashes, no tenant names.
    let fence = false;
    c.text.split("\n").forEach((l, i) => {
      if (/^\s*```/.test(l)) fence = !fence;
      if (/[–—―]/.test(l)) say(file, i + 1, "an em or en dash: use a colon, a full stop or a comma");
      else if (!fence && !/^\s*---+\s*$/.test(l) && /(?:\s--\s|\w--\w|^--\s)/.test(l)) say(file, i + 1, "a double dash: use a colon, a full stop or a comma");
      for (const re of tenants) if (re.test(l)) { say(file, i + 1, "a tenant's name: the guide says \"your company\" (doc/HELP_CENTER.md §6.3)"); break; }
    });
  }

  // 10 · French files: an English chapter each, in step with it, no dash, no tenant.
  const french = [];
  const bySlug = new Map(chapters.map((c) => [c.slug, c]));
  for (const f of frenchFiles) {
    const file = relOf(path.join(dir, f));
    const slug = f.replace(FRENCH, "");
    const text = read(path.join(dir, f));
    const en = bySlug.get(slug);
    if (!en) { say(file, 1, `a French file with no English chapter: ${slug}.md does not exist`); continue; }
    french.push({ slug, file, en });
    const enClean = !problems.some((p) => p.file === en.file);
    if (!enClean) { say(file, 1, `checked once ${en.file} is clean: a French file is held in step with a clean English chapter`); continue; }
    for (const p of translateChapter(en.chapter, text).problems) say(file, p.line, p.msg);
    let fence = false;
    text.split("\n").forEach((l, i) => {
      if (/^\s*```/.test(l)) fence = !fence;
      if (/[–—―]/.test(l)) say(file, i + 1, "an em or en dash: use a colon, a full stop or a comma");
      else if (!fence && !/^\s*---+\s*$/.test(l) && /(?:\s--\s|\w--\w|^--\s)/.test(l)) say(file, i + 1, "a double dash: use a colon, a full stop or a comma");
      for (const re of tenants) if (re.test(l)) { say(file, i + 1, "a tenant's name: the guide says \"your company\" (doc/HELP_CENTER.md §6.3)"); break; }
    });
  }

  // Pictures of a chapter that does not exist.
  const imgRoot = path.join(dir, "img");
  if (fs.existsSync(imgRoot)) {
    const slugs = new Set(chapters.map((c) => c.slug));
    for (const d of fs.readdirSync(imgRoot)) if (!slugs.has(d)) say(relOf(path.join(imgRoot, d)), 1, "pictures for a chapter that does not exist");
  }

  // 7 and 8 · the manifests' own text.
  for (const [slug, m] of videos) {
    const file = relOf(m.file);
    for (const t of manifestTexts(m.data)) {
      if (/[–—―]/.test(t) || /(?:\s--\s|\w--\w)/.test(t)) say(file, 1, `video ${slug}: a dash in "${t.slice(0, 60)}"`);
      for (const re of tenants) if (re.test(t)) { say(file, 1, `video ${slug}: a tenant's name in "${t.slice(0, 60)}"`); break; }
    }
  }

  // 9 · on a change.
  const change = o.change === undefined ? branchChange() : o.change;
  // 10 · on a change: an English chapter does not move without its French.
  if (change && !FRENCH_UNCHANGED.test(change.messages || "")) {
    for (const fr of french) {
      if (change.changed.includes(fr.en.file) && !change.changed.includes(fr.file)) {
        say(
          fr.file, 1,
          `this branch changes ${fr.en.file} and not its French: bring the French in step (doc/manual/README.md, French), ` +
            "or put `French-unchanged: <reason>` in the PR body or a commit message",
        );
      }
    }
  } else if (change) {
    notes.push(`rule 10: ${change.messages.match(FRENCH_UNCHANGED)[0].trim()}`);
  }
  if (!change) {
    notes.push("rule 9 skipped: no base to compare with (set GUIDE_BASE, or fetch origin/main)");
  } else if (HELP_UNCHANGED.test(change.messages || "")) {
    notes.push(`rule 9: ${change.messages.match(HELP_UNCHANGED)[0].trim()}`);
  } else {
    const changed = change.changed.filter((f) => !isTest(f));
    for (const c of chapters) {
      const covered = src.chapterSources(c.chapter);
      const moved = changed.filter((f) => under(f, covered));
      if (!moved.length) continue;
      const own = [c.file, relOf(src.imgDir(c.slug, dir))];
      if (changed.some((f) => under(f, own))) continue;
      behind(
        c.file, 1,
        `this branch changes what the chapter covers (${moved.slice(0, 3).join(", ")}${moved.length > 3 ? ", …" : ""}) and not the chapter or its pictures. ` +
          "Update it, retake its pictures (npm run guide:shots -- --stale), or put `Help-unchanged: <reason>` in the PR body or a commit message",
      );
    }
  }

  return { problems, owed, notes, chapters: chapters.length, french: french.length };
}

/**
 * Everything the pause let through, for the day it is corrected: what is owed now, with rule 9
 * asked of the whole pause and not of one branch. No message excuses a chapter here.
 */
function owedSincePause() {
  const change = { changed: git(["diff", "--name-only", PAUSE.from, "HEAD"]).split("\n").filter(Boolean), messages: "French-unchanged: asked of the whole pause" };
  return check({ paused: true, change });
}

function main() {
  const whole = process.argv.includes("--owed");
  const { problems, owed, notes, chapters, french } = whole ? owedSincePause() : check();
  if (!whole) for (const n of notes) console.error(`check:guide: ${n}`);
  if (whole) for (const p of owed) console.error(`  ${p.file}:${p.line}  ${p.msg}`);
  if (whole || owed.length) {
    console.error(`check:guide: ${owed.length} picture(s), name(s) and chapter(s) to correct before ${PAUSE.until}, not failed until then${whole ? "" : " (npm run check:guide -- --owed lists them)"}.`);
  }
  if (problems.length) {
    console.error(`\nThe guide does not follow the screens (${problems.length}):\n`);
    for (const p of problems) console.error(`  ${p.file}:${p.line}  ${p.msg}`);
    console.error("\nThe format is doc/manual/README.md; the rules are doc/HELP_CENTER.md §12.1.\n");
    process.exit(1);
  }
  console.error(`check:guide clean: ${chapters} chapter(s) and ${french} in French, every screen, link, grant, name, picture and moment checked.`);
}

module.exports = { check, shape, registered, routesOf, inlinesOf, picturesOf, lengthOf, tenantNames, HELP_UNCHANGED, FRENCH_UNCHANGED, PAUSE, isPaused };

if (require.main === module) main();
