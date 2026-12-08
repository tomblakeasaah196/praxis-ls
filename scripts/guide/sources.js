"use strict";
/**
 * What a Help Center chapter and its pictures depend on (doc/HELP_CENTER.md §6.2, §12.1 rule 9).
 *
 * A picture goes stale when the screen it shows changes: the feature folder of the screen its spec
 * opens, plus the spec's own `sources`. A chapter's text goes stale the same way, over every screen
 * its sections name, its `covers` and its pictures' sources. `scripts/guide/shoot.js` writes these
 * hashes into `doc/manual/img/<chapter>/shots.json` when it takes a picture; `scripts/check-guide.js`
 * computes them again and fails a picture whose screen moved since.
 *
 * Which code draws a route is read from `client/src/app/app.tsx` as source: its `<Route path
 * element>` pairs, and the import each element's component comes from. Routes there are flat under
 * one layout, so a route's path is the URL less its leading slash.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { stripComments } = require("../../packages/shared/guide/areas");

const ROOT = path.resolve(__dirname, "..", "..");
const CLIENT_SRC = path.join(ROOT, "client", "src");
const APP_FILE = path.join(CLIENT_SRC, "app", "app.tsx");

const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");

/** The text from `open` (a `{`) to its matching `}`, strings skipped. */
function balanced(src, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) return src.slice(open + 1, i);
  }
  return "";
}

/** `@/features/x/y` → the file on disk, or null. */
function resolveImport(spec, from = null) {
  let base;
  if (spec.startsWith("@/")) base = path.join(CLIENT_SRC, spec.slice(2));
  else if (from && /^\.\.?\//.test(spec)) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/** Component name → the file it is imported from (lazy or not). */
function componentFiles(src) {
  const out = new Map();
  const lazy = /const\s+([A-Z]\w*)\s*=\s*lazy(?:Named)?\(\s*\(\)\s*=>\s*import\(\s*"([^"]+)"\s*\)/g;
  let m;
  while ((m = lazy.exec(src))) out.set(m[1], m[2]);
  const named = /import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g;
  while ((m = named.exec(src))) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (/^[A-Z]/.test(name) && !out.has(name)) out.set(name, m[2]);
    }
  }
  const dflt = /import\s+([A-Z]\w*)\s+from\s*"([^"]+)"/g;
  while ((m = dflt.exec(src))) if (!out.has(m[1])) out.set(m[1], m[2]);
  return out;
}

let routesCache = null;

/**
 * Every routed screen: { path: "/finance/:section", files: [file, …] }, the files being where the
 * components of its element come from (a wrapper's file included; it draws the screen too).
 */
function appRoutes() {
  if (routesCache) return routesCache;
  const src = stripComments(fs.readFileSync(APP_FILE, "utf8"));
  const imports = componentFiles(src);
  const out = [];
  const re = /<Route\b/g;
  let m;
  while ((m = re.exec(src))) {
    const tagEnd = src.indexOf(">", m.index);
    const head = src.slice(m.index, Math.max(tagEnd, m.index + 400));
    const p = head.match(/^<Route\b[^>]*?\s(?:(index)\b|path=(?:"([^"]+)"|\{"([^"]+)"\}))/);
    if (!p) continue;
    const route = p[1] ? "/" : `/${(p[2] || p[3]).replace(/^\//, "")}`;
    if (route === "/*") continue;
    const el = src.indexOf("element={", m.index);
    if (el < 0) continue;
    // The element belongs to this Route only if no other tag opens before it.
    const between = src.slice(m.index + 6, el);
    if (/<Route\b/.test(between)) continue;
    const body = balanced(src, el + "element=".length);
    const files = [];
    for (const c of body.matchAll(/<([A-Z]\w*)/g)) {
      const file = imports.has(c[1]) ? resolveImport(imports.get(c[1])) : null;
      if (file && !files.includes(file)) files.push(file);
    }
    out.push({ path: route, files });
  }
  routesCache = out;
  return out;
}

const segments = (p) => p.split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").filter(Boolean);

/** The routed screen that draws `url`: every static segment equal, the most static ones winning. */
function routeFor(url) {
  const want = segments(url);
  let best = null;
  let bestScore = -1;
  for (const r of appRoutes()) {
    const have = segments(r.path);
    if (have.length !== want.length) continue;
    let score = 0;
    let ok = true;
    for (let i = 0; i < have.length; i++) {
      if (have[i].startsWith(":")) continue;
      if (have[i] !== want[i]) { ok = false; break; }
      score += 1;
    }
    if (ok && score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

/**
 * The folder a file belongs to as a SCREEN: `client/src/features/<feature>/` for a feature file,
 * the file itself otherwise (a shared component is not a whole folder of screens).
 */
function folderOf(file) {
  const parts = rel(file).split("/");
  if (parts[0] === "client" && parts[1] === "src" && parts[2] === "features" && parts.length > 4) return parts.slice(0, 4).join("/");
  return rel(file);
}

/** The code that draws `url` (repo-relative paths), or [] for a route app.tsx does not have. */
function screenSources(url) {
  const r = routeFor(url);
  if (!r) return [];
  return [...new Set([...r.files, ...sectionFiles(r, url)].map(folderOf))];
}

/**
 * A hub route (`workspace/:section`) draws a different page for each section, often from another
 * feature: My Workspace's My HR is `features/hr/my-hr.tsx`. Its element is only the hub, so follow
 * the hub's section map (`"my-hr": MyHrPage`) to the page it renders for this URL. Without it, a My
 * HR picture never went stale when My HR changed, and its tabs were looked for in the hub's folder.
 */
function sectionFiles(r, url) {
  const want = segments(url);
  const out = [];
  segments(r.path).forEach((seg, i) => {
    if (!seg.startsWith(":") || !want[i]) return;
    const key = want[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const entry = new RegExp(`(?:["']${key}["']|(?<![\\w-])${key}(?![\\w-]))\\s*:\\s*([A-Z]\\w*)\\b`);
    for (const file of r.files) {
      const src = stripComments(fs.readFileSync(file, "utf8"));
      const m = src.match(entry);
      const spec = m && componentFiles(src).get(m[1]);
      const page = spec && resolveImport(spec, file);
      if (page && !out.includes(page)) out.push(page);
    }
  });
  return out;
}

/** What a picture depends on: its screen's code and its spec's `sources`. */
function pictureSources(spec) {
  return [...new Set([...screenSources(spec.open || "/"), ...(spec.sources || [])])].sort();
}

/** What a chapter's text depends on: its sections' screens, its `covers`, its pictures' sources. */
function chapterSources(chapter) {
  const out = new Set(chapter.covers || []);
  for (const s of chapter.sections || []) if (s.screen) for (const p of screenSources(s.screen)) out.add(p);
  for (const spec of Object.values(chapter.shots || {})) for (const p of pictureSources(spec)) out.add(p);
  return [...out].sort();
}

/** Tests and snapshots never change what a screen looks like. */
const COUNTED = (file) => !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file) && !file.includes("__snapshots__");

/** Every file under the given repo-relative paths, sorted, repo-relative. */
function filesUnder(paths) {
  const out = [];
  const walk = (abs) => {
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) walk(path.join(abs, name));
    } else if (COUNTED(abs)) {
      out.push(rel(abs));
    }
  };
  for (const p of paths) walk(path.join(ROOT, p));
  return [...new Set(out)].sort();
}

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

/** One hash over the paths' files (their names and contents); a missing path counts as missing. */
function hashSources(paths) {
  const h = crypto.createHash("sha256");
  for (const p of [...paths].sort()) h.update(`path ${p} ${fs.existsSync(path.join(ROOT, p)) ? "" : "missing"}\n`);
  for (const f of filesUnder(paths)) {
    h.update(`file ${f}\n`);
    h.update(fs.readFileSync(path.join(ROOT, f)));
  }
  return h.digest("hex").slice(0, 16);
}

/** A spec's hash, without where it sits in the chapter (moving a block is not a new picture). */
function hashSpec(spec) {
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v).sort()) if (k !== "line") o[k] = strip(v[k]);
      return o;
    }
    return v;
  };
  return sha(JSON.stringify(strip(spec)));
}

/** The devices a spec is taken on. */
const devicesOf = (spec) => (spec.device === "both" || !spec.device ? ["desktop", "phone"] : [spec.device]);

const MANUAL_DIR = path.join(ROOT, "doc", "manual");
const imgDir = (slug, dir = MANUAL_DIR) => path.join(dir, "img", slug);
const pictureFile = (slug, shot, device, dir = MANUAL_DIR) => path.join(imgDir(slug, dir), `${shot}.${device}.webp`);

function readShots(slug, dir = MANUAL_DIR) {
  const file = path.join(imgDir(slug, dir), "shots.json");
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeShots(slug, data, dir = MANUAL_DIR) {
  const sorted = Object.fromEntries(Object.keys(data).sort().map((k) => [k, data[k]]));
  fs.mkdirSync(imgDir(slug, dir), { recursive: true });
  fs.writeFileSync(path.join(imgDir(slug, dir), "shots.json"), `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * Why a picture must be retaken, or null when it is current: no record, its spec changed, its
 * screen changed, or a device's file is missing.
 */
function staleness(slug, spec, shots, dir = MANUAL_DIR) {
  const rec = shots[spec.id];
  if (!rec) return "never taken";
  if (rec.spec !== hashSpec(spec)) return "its spec changed";
  if (rec.source !== hashSources(pictureSources(spec))) return `its screen changed (${pictureSources(spec).join(", ") || "no source"})`;
  const missing = devicesOf(spec).filter((d) => !fs.existsSync(pictureFile(slug, spec.id, d, dir)));
  if (missing.length) return `no ${missing.join(" or ")} picture`;
  return null;
}

module.exports = {
  ROOT,
  MANUAL_DIR,
  appRoutes,
  routeFor,
  screenSources,
  pictureSources,
  chapterSources,
  filesUnder,
  hashSources,
  hashSpec,
  devicesOf,
  imgDir,
  pictureFile,
  readShots,
  writeShots,
  staleness,
};
