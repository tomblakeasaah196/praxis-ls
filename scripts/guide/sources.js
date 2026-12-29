"use strict";
/**
 * What a Help Center chapter and its pictures depend on (doc/HELP_CENTER.md §6.2, §12.1 rule 9).
 *
 * A picture goes stale when the code that draws it changes: the feature files the component of the
 * screen its spec opens imports, directly or through others (`screenCode`, one hub section at a
 * time), plus the spec's own `sources`. Until 08/12/2026 it was the screen's whole feature folder,
 * so a one-file fix to the Blockages card staled all 40 My Workspace pictures; where the import walk
 * is not sure, it still is. A chapter's text (rule 9) is held to the feature folders of the screens
 * its sections name, its `covers` and its pictures' sources. `scripts/guide/shoot.js` writes these
 * hashes into `doc/manual/img/<chapter>/shots.json` when it takes a picture; `scripts/check-guide.js`
 * computes them again and fails a picture whose code moved since.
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

const isFile = (p) => fs.existsSync(p) && fs.statSync(p).isFile();

/** Is `spec` an import of this app's own code (`@/…` or relative), rather than a package? */
const isLocal = (spec) => spec.startsWith("@/") || /^\.\.?\//.test(spec);

/** `@/features/x/y` → the file on disk, or null. A `?raw` or `?url` suffix is the same file. */
function resolveImport(spec, from = null) {
  const bare = spec.split("?")[0];
  let base;
  if (bare.startsWith("@/")) base = path.join(CLIENT_SRC, bare.slice(2));
  else if (from && /^\.\.?\//.test(bare)) base = path.resolve(path.dirname(from), bare);
  else return null;
  const tries = [base];
  for (const ext of [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json", ".css"]) tries.push(`${base}${ext}`);
  for (const idx of ["index.tsx", "index.ts", "index.jsx", "index.js"]) tries.push(path.join(base, idx));
  // `./x.js` naming a TypeScript file, as ESM style writes it.
  if (/\.jsx?$/.test(base)) tries.push(base.replace(/\.js(x?)$/, ".ts$1"), base.replace(/\.jsx?$/, ".tsx"));
  for (const c of tries) if (isFile(c)) return c;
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
    const open = el + "element=".length;
    const body = balanced(src, open);
    const files = [];
    const names = [];
    for (const c of body.matchAll(/<([A-Z]\w*)/g)) {
      if (!names.includes(c[1])) names.push(c[1]);
      const file = imports.has(c[1]) ? resolveImport(imports.get(c[1])) : null;
      if (file && !files.includes(file)) files.push(file);
    }
    out.push({ path: route, files, names, at: [open, open + body.length + 2] });
  }
  routesCache = out;
  return out;
}

let frameCache = null;

/**
 * The feature files the app draws AROUND every routed screen: what main.tsx and app.tsx mount
 * outside a `<Route path>` (the shell, the lock screen, the call overlays in comms-live.tsx).
 * A routed page's own component is left out, so this is the frame, not every screen. So is a
 * window the frame opens only when something is pressed, `import(/* @guide:pressed *\/ "…")`:
 * the task form My Notes opens is in no picture of another screen, and would otherwise stale
 * all of them.
 */
function frameCode() {
  if (frameCache) return frameCache;
  const text = stripComments(fs.readFileSync(APP_FILE, "utf8"));
  const routes = appRoutes();
  const inRoute = (i) => routes.some((r) => i >= r.at[0] && i < r.at[1]);
  const routed = new Set();
  for (const name of new Set(routes.flatMap((r) => r.names))) {
    const at = [...text.matchAll(new RegExp(`<${name}\\b`, "g"))].map((m) => m.index);
    if (at.length && at.every(inRoute)) routed.add(name);
  }
  const main = path.join(CLIENT_SRC, "main.tsx");
  const g = importGraph([isFile(main) ? main : APP_FILE], new Map([[APP_FILE, routed]]), { pressed: false });
  frameCache = g.files.map(rel).filter((f) => f.startsWith(FEATURES) && COUNTED(f));
  return frameCache;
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

/* ── the code a picture shows: the import graph ──────────────────────────── */

const FEATURES = `${rel(path.join(CLIENT_SRC, "features"))}/`;

/**
 * The local names a static import clause binds, or null when it binds only types (the build
 * drops it, so it draws nothing). `Default, { a as b, type C }` → ["Default", "b"].
 */
function bindings(clause, typeKeyword) {
  if (typeKeyword) return null;
  const names = [];
  let types = 0;
  const braces = clause.match(/\{([^}]*)\}/);
  for (const head of clause.replace(/\{[^}]*\}/, "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const ns = head.match(/^\*\s*as\s+([\w$]+)$/);
    names.push(ns ? ns[1] : head);
  }
  if (braces) {
    for (const part of braces[1].split(",").map((s) => s.trim()).filter(Boolean)) {
      if (/^type\s/.test(part)) { types += 1; continue; }
      names.push(part.split(/\s+as\s+/).pop().trim());
    }
  }
  return !names.length && types ? null : names;
}

/**
 * Every module a source file imports: { spec, names } (names null when unknown: a side-effect
 * import, a re-export, a dynamic import with nothing to call it; `pressed` when it is marked
 * `@guide:pressed`), and `unsure` for an import whose
 * target cannot be read off the text (a template string, a variable, `import.meta.glob`).
 *
 * Read twice and kept both ways: from the RAW text, and with comments stripped. A comment inside
 * an import's braces (`// Human Capital (PR-4)`, found in use-control-tower.ts) hides it from the
 * raw reading; a string the comment stripper misreads can hide one from the other. A commented-out
 * import read by the raw pass can only ADD a file, which is the safe way to be wrong.
 */
function importsOf(text) {
  const out = [];
  const unsure = [];
  let m;
  for (const t of [text, stripComments(text)]) {
    const stat = /(?<![\w$.])import\s+(type\s+)?([^"'`;()]*?)\s*from\s*["']([^"'\n]+)["']/g;
    while ((m = stat.exec(t))) {
      const names = bindings(m[2], m[1]);
      if (names) out.push({ spec: m[3], names });
    }
    const bare = /(?<![\w$.])import\s*["']([^"'\n]+)["']/g;
    while ((m = bare.exec(t))) out.push({ spec: m[1], names: null });
    const reexport = /(?<![\w$.])export\s+(type\s+)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*["']([^"'\n]+)["']/g;
    while ((m = reexport.exec(t))) if (!m[1]) out.push({ spec: m[2], names: null });
  }
  const dyn = /(?<![\w$.])(import|require)\s*\(\s*((?:\/\*[\s\S]*?\*\/\s*)*)(?:(["'])([^"'\n]+)\3\s*[,)]|(\S))/g;
  while ((m = dyn.exec(text))) {
    const [, how, comments, , spec, other] = m;
    if (spec === undefined) {
      // `import()` and `import(...)` are prose in a comment (neither is valid code). Anything
      // else that is not a plain string is a template or a variable: no file can be named.
      if (/^[).…]$/.test(other)) continue;
      if (how === "import" || /^[`\w$]/.test(other)) unsure.push(`${how}(${other}…)`);
      continue;
    }
    const before = text.slice(Math.max(0, m.index - 200), m.index);
    // `const X = lazy(() => import("…"))`: the name the module is drawn by.
    const named = before.match(/(?:const|let|var)\s+([\w$]+)\s*=(?!>)(?:[^;=]|=>)*$/);
    out.push({ spec, names: named ? [named[1]] : null, ...(comments.includes("@guide:pressed") ? { pressed: true } : {}) });
  }
  if (/import\.meta\.glob/.test(text)) unsure.push("import.meta.glob");
  return { imports: out, unsure };
}

/**
 * The components a hub draws for OTHER sections than `key`, which this URL does not mount.
 * `tabs={hubTabs("/workspace", { today: TodayPage, tasks: TasksPage, … })}` with key "tasks" →
 * TodayPage and the rest. Null when there is no map with `key` in it, or when the hub switches
 * tabs without changing the URL (`inPlace`): then nothing can be left out.
 *
 * A component named anywhere else in the file (outside its import and its map entry) is drawn
 * some other way too and is never left out.
 */
function otherSections(text, key) {
  if (/\binPlace\b/.test(text)) return null;
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const entry = new RegExp(`(?:["']${k}["']|(?<![\\w$-])${k}(?![\\w$-]))\\s*:\\s*([A-Z][\\w$]*)\\b`);
  const hit = entry.exec(text);
  if (!hit) return null;
  // The innermost object literal around the entry.
  let body = null;
  for (let i = hit.index; i >= 0 && body === null; i--) {
    if (text[i] !== "{") continue;
    const inner = balanced(text, i);
    if (i + inner.length + 1 >= hit.index + hit[0].length) body = inner;
  }
  if (body === null) return null;
  const others = new Set();
  for (const e of body.matchAll(/(?:["']([\w-]+)["']|(?<![\w$-])([A-Za-z_$][\w$-]*))\s*:\s*([A-Z][\w$]*)\b/g)) {
    if ((e[1] || e[2]) !== key) others.add(e[3]);
  }
  others.delete(hit[1]);
  for (const name of [...others]) {
    const uses = text.match(new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g")) || [];
    if (uses.length > 2) others.delete(name);
  }
  return others;
}

const readCache = new Map();
const readFile = (file) => {
  if (!readCache.has(file)) readCache.set(file, fs.readFileSync(file, "utf8"));
  return readCache.get(file);
};

/**
 * Every file of this app reachable by import from `starts`, and where an import could not be
 * followed. `skip` maps a file to the local names whose imports are not followed from it (a hub's
 * other sections); an import that binds anything else is followed. `pressed: false` leaves out
 * what opens only when something is pressed; one that shared code opens so is left out always
 * (My Notes beside a document is in no picture of the page the document was opened from). The walk goes through shared
 * code too (a component can render a feature's file), but stays in client/src: a package or
 * `@shared` is not this app's screen code.
 */
function importGraph(starts, skip = new Map(), { pressed = true } = {}) {
  const seen = new Set();
  const unsure = [];
  const queue = [...starts];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const { imports, unsure: why } = importsOf(readFile(file));
    for (const w of why) unsure.push({ file: rel(file), why: w });
    const skipped = skip.get(file);
    for (const { spec, names, pressed: onPress } of imports) {
      if (!isLocal(spec) || (onPress && (!pressed || !rel(file).startsWith(FEATURES)))) continue;
      if (skipped && names && names.length && names.every((n) => skipped.has(n))) continue;
      const target = resolveImport(spec, file);
      if (!target) { unsure.push({ file: rel(file), why: `${spec} does not resolve` }); continue; }
      if (!target.startsWith(CLIENT_SRC + path.sep)) continue;
      if (!seen.has(target)) queue.push(target);
    }
  }
  return { files: [...seen], unsure };
}

const graphCache = new Map();

/**
 * The code that draws the screen a picture opens: every file under client/src/features/ the
 * route's component imports, directly or through others, repo-relative and sorted. For a hub
 * (`workspace/:section`) the walk starts from the section the URL names and leaves out the hub's
 * other sections, which are not mounted.
 *
 * Shared code (components/ui, lib, app) is walked through but not counted, as before: a change
 * there is not a change to one screen, and a picture that depends on one names it in `sources`.
 *
 * When the walk meets an import it cannot follow, it does not guess: the picture counts the whole
 * feature folder of its screen and of every file where that happened, as the rule before did.
 * A URL no route draws has no code.
 */
function screenCode(url) {
  const key = url.split("#")[0];
  if (graphCache.has(key)) return graphCache.get(key);
  const r = routeFor(url);
  let out = { files: [], unsure: [] };
  if (r) {
    const want = segments(url);
    const params = segments(r.path).map((seg, i) => (seg.startsWith(":") ? want[i] : null)).filter(Boolean);
    const skip = new Map();
    for (const file of r.files) {
      const text = readFile(file);
      for (const p of params) {
        const others = otherSections(text, p);
        if (others && others.size) skip.set(file, new Set([...(skip.get(file) || []), ...others]));
      }
    }
    const g = importGraph(r.files, skip);
    const folders = screenSources(url);
    let files = g.files.map(rel).filter((f) => f.startsWith(FEATURES) && COUNTED(f));
    // The frame draws around this screen too. Its files in this screen's own feature folders were
    // counted before, so they still are; the frame's other files were not, and are not.
    files.push(...frameCode().filter((f) => under(f, folders)));
    if (g.unsure.length) {
      const whole = [...folders, ...g.unsure.map((u) => folderOf(path.join(ROOT, u.file))).filter((f) => f.startsWith(FEATURES))];
      files = [...files.filter((f) => !under(f, whole)), ...whole];
    }
    out = { files: [...new Set(files)].sort(), unsure: g.unsure };
  }
  graphCache.set(key, out);
  return out;
}

/** Is `file` under one of `paths` (a folder or a file)? */
const under = (file, paths) => paths.some((p) => file === p || file.startsWith(`${p.replace(/\/+$/, "")}/`));

/** What a picture depends on: the code that draws its screen, and its spec's `sources`. */
function pictureSources(spec) {
  return [...new Set([...screenCode(spec.open || "/").files, ...(spec.sources || [])])].sort();
}

/**
 * A picture is taken after its `do` steps, so it can end on another screen than the one it opens:
 * a click on a link or another section's tab. Its sources would then be the wrong screen's code.
 * Says why, or null when the screen it ends on (`endUrl`) draws nothing its sources do not count.
 * `scripts/guide/shoot.js` asks this before it saves a picture.
 */
function endsElsewhere(spec, endUrl) {
  const need = screenCode(endUrl).files;
  const have = pictureSources(spec);
  const missing = need.filter((f) => !under(f, have));
  if (!missing.length) return null;
  return (
    `it opens ${spec.open} but ends on ${endUrl.split("?")[0]}, whose code it does not count (${missing.slice(0, 3).join(", ")}` +
    `${missing.length > 3 ? `, and ${missing.length - 3} more` : ""}). Open the screen the picture shows, or name its folder in sources:`
  );
}

/**
 * A picture's sources as a person reads them: a whole folder as itself, one file as itself, and
 * several files of one feature as "client/src/features/workspace (31 files)".
 */
function describeSources(paths) {
  const by = new Map();
  for (const p of paths) {
    const f = folderOf(path.join(ROOT, p));
    if (!by.has(f)) by.set(f, []);
    by.get(f).push(p);
  }
  return [...by]
    .map(([f, ps]) => (ps.includes(f) ? f : ps.length === 1 ? ps[0] : `${f} (${ps.length} files)`))
    .join(", ");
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
  if (rec.source !== hashSources(pictureSources(spec))) return `its screen changed (${describeSources(pictureSources(spec)) || "no source"})`;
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
  screenCode,
  frameCode,
  importsOf,
  importGraph,
  resolveImport,
  otherSections,
  pictureSources,
  endsElsewhere,
  describeSources,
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
