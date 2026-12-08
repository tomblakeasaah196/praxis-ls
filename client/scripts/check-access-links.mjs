#!/usr/bin/env node
/**
 * A LINK INTO ANOTHER PART OF THE PRODUCT IS OFFERED ONLY TO SOMEONE WHO CAN
 * OPEN IT.
 *
 *     node scripts/check-access-links.mjs          # the gate
 *     node scripts/check-access-links.mjs --list   # every cross-area link found
 *
 * ── WHAT IT CATCHES ─────────────────────────────────────────────────────────
 *
 * The ribbon, the rail, the ⌘K palette, the Settings cards and the Control
 * Tower launcher all ask `canOpenRoute` before they offer a destination. The
 * links INSIDE screens did not: "Open client" on a sale, "Open their account"
 * on an employee, "New invoice" on the Control Tower. An access audit on
 * 17 Nov 2026 found 44 of them, 37 unguarded, each one a button that a role
 * without the target module could see and that ended in "… is not part of
 * your access". The tenant's answer was: hide it.
 *
 * So: a file under `src/features/<area>/` that links, by a literal path, into a
 * route gated by a module and belonging to a DIFFERENT area, must ask first.
 * Shared components (`src/components`) and the shell (`src/app`) belong to no
 * area, so there every gated destination must ask.
 *
 * A link INSIDE the area is held too, since 08/12/2026, when the target is
 * another module the file never names. An area is not one permission: Smart
 * Comms is five (Chat, Mail, Client Inbox, Calls, Email Setup), Costing is
 * costings, cash requests and reconciliation. "Same area" let a call record
 * offer Chat and a reconciliation offer the costing to people who held neither
 * (owner: "he should not even see the module at all"). A file that names the
 * module (`useCan("MOD-29")`, `useCanUseModule("MOD-64T")`) is working in it
 * and is trusted to know; any other must ask about the route.
 *
 * The destinations read: `navigate("/x")` and `to=` / `href=` / `route=`,
 * written on one line or wrapped onto the next by the formatter, and
 * `window.location.href = "/x"` / `.assign("/x")` / `.replace("/x")`.
 *
 * ── WHAT COUNTS AS ASKING ───────────────────────────────────────────────────
 *
 * Any of these, in the same file:
 *
 *   canOpen("/master/clients")        a `useCanOpenRoute()` predicate called on
 *                                     the target or on a prefix of it
 *   <AccessLink to="/master/clients"> the component that asks for you; so does
 *                                     `<HubCrumb>`, the breadcrumb
 *   canOpen(card.to)                  for a destination held as DATA (`to:`,
 *                                     `href=`, `route=` on a card list or a
 *                                     local link helper): the file asks about a
 *                                     variable, which is how a list is filtered
 *   // @access:open <reason>          on the line or the one above, for a link
 *                                     that is deliberately always offered. The
 *                                     reason is required.
 *
 * ── THE SECOND HALF: A WRITE BUTTON ASKS TOO ────────────────────────────────
 *
 * Opening a screen and being allowed to change what is on it are two grants.
 * Someone who could read invoices and not create them was shown "New draft",
 * filled the form in and was refused on Save. The same audit counted about
 * seventy such buttons, and the answer was the same: hide it.
 *
 * So: a `<Button>` in the `action` of a `<PageHeader>` or a `<ListPage>` whose
 * label opens with a write (New, Add, Create, Post, Record, Log, Issue,
 * Schedule, Upload, Report, Raise, Grant, Set, Invite, Import) must sit behind
 *
 *   can("create") && <Button…>     `const can = useCan("MOD-51")`, the module
 *                                  and action the ROUTE is guarded with
 *   // @access:open <reason>       inside the action, for a button every
 *                                  signed-in person may use
 *
 * It reads the page header because that is where a screen's primary write
 * lives and where a label is a reliable signal. Row actions, menus and the
 * buttons inside a 360 are read by the third half below, from the syntax tree.
 *
 * ── THE THIRD HALF: EVERY OTHER WRITE CONTROL ASKS TOO ─────────────────────
 *
 * Since 08/12/2026 the rest of a screen is read as well: a row's Edit and
 * Deactivate, a 360's Approve, a tab's New, a menu's Delete, a dialog's Send.
 * The page header was not where the View role met them: the Financial
 * Dictionary drew Edit and Deactivate on every row, Smart Comms drew New Shared
 * Mailbox, and the person found out on Save. `access-writes.mjs` reads the
 * syntax tree, so "is this button inside a `can(…) &&`?" has an answer; its
 * header says what a write control is, what counts as asking, and what it
 * cannot see.
 *
 * It RATCHETS. The controls that did not ask when it landed are listed per
 * area in `scripts/access-baseline/<area>.json`, as a count per file. A file
 * may not grow past its count, and a file that is not listed may have none:
 *
 *     node scripts/check-access-links.mjs --writes            # every one, open or not
 *     node scripts/check-access-links.mjs --update-baseline   # after a sweep
 *
 * The sweep shrinks those files to nothing. A count that is higher than what
 * is left is reported, not failed, so a change in another area never breaks
 * on it; `--update-baseline` takes it down. Areas whose writes are a person's
 * OWN (`OWN_AREAS`: their workspace, their AI conversations, the portal's
 * own sign-in) are not read, and `OWN_CONTROLS` names the few own-account
 * controls that sit on other areas' screens (My Security, My HR).
 *
 * ── ITS LIMITS, SAID PLAINLY ────────────────────────────────────────────────
 *
 * It reads literal paths. A destination built entirely at run time (the
 * server's `link_url` on a notification, a route held in a variable) is
 * invisible to it. It compares AREAS, so a link between two modules of the
 * same area (HR to Payroll) is not flagged. And it checks that the file asks
 * about the right path, not that the answer is wired to the right element: a
 * `canOpen` call that guards nothing would pass. It is a floor, not a proof.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeControls } from "./access-writes.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const client = join(here, "..");
const src = join(client, "src");
const features = join(src, "features");
const shared = [join(src, "components"), join(src, "app")];

const registry = JSON.parse(
  readFileSync(join(src, "app", "screen-registry.json"), "utf8"),
);
const screens = (registry.screens || []).filter((s) => typeof s.route === "string");
const byLength = [...screens].sort((a, b) => b.route.length - a.route.length);

/** The areas' base paths, read off areas.ts so a new area needs no edit here. */
const areasSrc = readFileSync(join(src, "app", "layout", "areas.ts"), "utf8");
const areaBases = [...areasSrc.matchAll(/basePath:\s*"(\/[^"]*)"/g)].map((m) => m[1]);

/** Folders whose name is not their area's first path segment. */
const FOLDER_BASE = {
  masterdata: "/master",
  // Screens that belong to no one area: every gated destination is "elsewhere".
  dashboard: null,
  help: null,
  access: null,
  auth: null,
  landing: null,
  public: null,
  legal: null,
  portal: null,
  scaffold: null,
};

const clean = (p) => p.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
const firstSegment = (p) => "/" + (clean(p).split("/")[1] || "");

/** The module that gates a path, or null when nothing does. */
function gateFor(path) {
  const p = clean(path);
  if (p === "/") return null; // home: everybody's
  const hit = byLength.find(
    (s) => s.route !== "/" && (p === s.route || p.startsWith(s.route + "/")),
  );
  if (hit) return hit.module_key || null;
  // A hub landing page is not registered; it is gated by its sections.
  if (areaBases.includes(p)) {
    const section = screens.find((s) => s.route.startsWith(p + "/") && s.module_key);
    return section ? section.module_key : null;
  }
  return null;
}

/** The distinct modules gating an area's registered screens (ungated ones aside). */
function areaModules(base) {
  return new Set(
    screens
      .filter((s) => s.module_key && (s.route === base || s.route.startsWith(base + "/")))
      .map((s) => s.module_key),
  );
}

/** Own-account pages every signed-in person may open (lib/route-access.ts). */
const OWN_ACCOUNT = ["/security/my-security", "/notifications"];
const isOwn = (p) => OWN_ACCOUNT.some((o) => clean(p) === o || clean(p).startsWith(o + "/"));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec|stories)\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * Every literal destination in a file: `navigate("/x")`, `to="/x"`,
 * `to: "/x"`, `href="/x"`, and the static head of a template literal
 * (`` `/operations/files/${id}` `` reads as `/operations/files`).
 */
const LINK = /(navigate\(\s*|\bto=\{?\s*|\bto:\s*|\bhref=\{?\s*|\broute=\{?\s*|\broute:\s*|location\.href\s*=\s*|location\.(?:assign|replace)\(\s*)(["'`])(\/[^"'`]*)\2?/g;
/** `navigate(` or `to={` at the END of a line: the formatter wrapped the
 *  destination onto the next one, which the per-line read never saw. */
const WRAPPED = /(navigate\(|\bto=\{|\bhref=\{|location\.(?:assign|replace)\()\s*$/;

function linksIn(text) {
  const out = [];
  const lines = text.split("\n");
  lines.forEach((raw, i) => {
    // Join a wrapped destination back onto its call, so it reads as one line.
    const next = lines[i + 1];
    const line = WRAPPED.test(raw) && next !== undefined ? raw.replace(/\s*$/, "") + next.trim() : raw;
    for (const m of line.matchAll(LINK)) {
      const how = m[1].trim();
      // A destination handed to something else as data, as opposed to a
      // `navigate()` call or a `<Link to>` written out in place.
      const asData =
        !/^(navigate\(|location\.)/.test(how) && !/<Link\b[^>]*$/.test(line.slice(0, m.index));
      // The components that ask for themselves.
      if (/<(?:AccessLink|HubCrumb)\b[^>]*$/.test(line.slice(0, m.index))) continue;
      let target = m[3];
      const cut = target.indexOf("${");
      if (cut >= 0) target = target.slice(0, cut);
      target = clean(target);
      if (target.length > 1) out.push({ line: i + 1, target, asData, text: line, above: lines[i - 1] || "" });
    }
  });
  return out;
}

/** Paths the file asks about: `canOpen("/x")`, `canOpenRoute(…, "/x")`, `<AccessLink to="/x">`. */
function askedIn(text) {
  const asked = [];
  for (const m of text.matchAll(/canOpen(?:Route)?\(\s*(?:[A-Za-z_.]+\s*,\s*)?(["'`])(\/[^"'`]*)\1?/g)) {
    const cut = m[2].indexOf("${");
    asked.push(clean(cut >= 0 ? m[2].slice(0, cut) : m[2]));
  }
  for (const m of text.matchAll(/<AccessLink\b[^>]*?\bto=\{?\s*(["'`])(\/[^"'`]*)\1?/gs)) {
    const cut = m[2].indexOf("${");
    asked.push(clean(cut >= 0 ? m[2].slice(0, cut) : m[2]));
  }
  return asked;
}

const MARKER = /@access:open\s+\S/;

const found = [];
/** The surfaces that ARE the navigation, or that own the access rule itself.
 *  They are filtered by `buildRibbon` / `canOpenRoute` as a whole and have
 *  their own tests; reading them link by link would only produce noise. */
const NAVIGATION = [
  "src/app/app.tsx",
  "src/app/layout/areas.ts",
  "src/app/layout/nav-model.ts",
  "src/app/layout/ribbon-model.ts",
  "src/components/command-palette.tsx",
];

const files = [
  ...walk(features).map((f) => ({ file: f, inFeatures: true })),
  // Shared components and the shell belong to no area, so for them every gated
  // destination is "somewhere else".
  ...shared.flatMap((d) => walk(d)).map((f) => ({ file: f, inFeatures: false })),
];

for (const { file, inFeatures } of files) {
  const rel = relative(client, file).split(sep).join("/");
  if (NAVIGATION.includes(rel)) continue;
  const folder = inFeatures ? relative(features, file).split(sep)[0] : null;
  const home = !inFeatures ? null : folder in FOLDER_BASE ? FOLDER_BASE[folder] : "/" + folder;
  const text = readFileSync(file, "utf8");
  const asked = askedIn(text);
  // `canOpen(card.to)`, `canOpen(href)`: the file asks about a variable.
  const asksVariable =
    /canOpen\(\s*[A-Za-z_][\w.]*\s*[),]/.test(text) ||
    // `<AccessLink to={card.to}>`: the component asks about whatever it is given.
    /<AccessLink\b[^>]*?\bto=\{\s*[A-Za-z_][\w.]*\s*\}/s.test(text);

  for (const link of linksIn(text)) {
    if (isOwn(link.target)) continue;
    const gate = gateFor(link.target);
    if (!gate) continue; // nothing gates it
    // Same area, a module the file already works in: nothing to ask. Same
    // area, a module the file never names: it asks like any other link.
    // An area that is ONE permission (Your Workspace is MOD-00A throughout)
    // has nothing to ask between its own screens.
    const sameArea = home && firstSegment(link.target) === home;
    if (sameArea && text.includes(`"${gate}"`)) continue;
    if (sameArea && areaModules(home).size === 1) continue;
    const guarded =
      asked.some((a) => link.target === a || link.target.startsWith(a + "/") || a.startsWith(link.target + "/")) ||
      (link.asData && asksVariable) ||
      MARKER.test(link.text) ||
      MARKER.test(link.above);
    found.push({ file: rel, ...link, gate, guarded });
  }
}

/* ── The second half: a write button in a page header asks too ───────────── */

const WRITE_LABEL =
  /^(New|Add|Create|Post|Record|Log|Issue|Schedule|Upload|Report|Raise|Grant|Set|Invite|Import)\b/;

/** The text between a `{` at `from` and its matching `}`. */
function braced(text, from) {
  let depth = 1;
  let i = from;
  while (i < text.length && depth > 0) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") depth -= 1;
    i += 1;
  }
  return text.slice(from, i - 1);
}

/** What a button says: `{tr("New client")}` and `{a ? "New template" : …}` read
 *  as their first literal, which is what the person sees first. */
function labelOf(inner) {
  return inner
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, " ")
    .replace(/\{\s*tr\(\s*["'`]([^"'`]*)["'`]\s*\)\s*\}/g, "$1")
    .replace(/\{[^{}]*?\?\s*["'`]([^"'`]*)["'`][^{}]*\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const writes = [];
for (const { file } of files.filter((f) => f.inFeatures)) {
  const rel = relative(client, file).split(sep).join("/");
  const text = readFileSync(file, "utf8");
  // `<ListPage<api.Dossier>` carries a type argument. Its `>` is not the end of
  // the tag, and reading it as one skipped every screen built that way.
  for (const head of text.matchAll(/<(?:PageHeader|ListPage)\b(?:<[^<>]*>)?/g)) {
    // The opening tag: up to the first `>` that is not inside a `{…}`.
    let depth = 0;
    let end = head.index + head[0].length;
    for (; end < text.length; end += 1) {
      const c = text[end];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (c === ">" && depth === 0) break;
    }
    const tag = text.slice(head.index, end);
    const at = tag.search(/\baction=\{/);
    if (at < 0) continue;
    const bodyFrom = at + tag.slice(at).indexOf("{") + 1;
    const body = braced(tag, bodyFrom);
    const BUTTON = /<Button\b((?:[^>{]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>([\s\S]*?)<\/Button>/g;
    for (const b of body.matchAll(BUTTON)) {
      const label = labelOf(b[2]);
      if (!WRITE_LABEL.test(label)) continue;
      const before = body.slice(0, b.index);
      const guarded = /\bcan\(/.test(before) || MARKER.test(before);
      const line = text.slice(0, head.index + bodyFrom + b.index).split("\n").length;
      writes.push({ file: rel, line, label, guarded });
    }
  }
}

/* ── The third half: every other write control asks too ──────────────────── */

/** Areas where every write is the person's own, or where no module gates the
 *  screen at all. Your Workspace is one grant every role holds (MOD-00A) and
 *  its writes are your calendar, your tasks, your reminders; the AI's history
 *  is your conversations; the portal is a client's own sign-in, outside the
 *  ERP's roles. Nothing here is a module a View role could be shown. */
const OWN_AREAS = new Set(["ai", "workspace", "portal", "auth", "help", "landing", "legal", "public", "scaffold"]);

/**
 * The person's OWN account, named control by control, with the route that
 * makes it theirs. The same idea as `OWN_ACCOUNT` above and in
 * lib/route-access.ts: these writes need a session and nothing else, so no
 * role can be refused them. They live here rather than as `@access:open` in
 * the screens because those screens are pictured in the Help Center, and a
 * picture goes stale on any edit to its source, a comment included.
 * Keyed by file, then by the control's words.
 */
const OWN_CONTROLS = {
  "src/features/comms/call/incoming-ring.tsx": {
    Decline: "a call ringing YOU: POST /calls/:id/decline needs only Calls view, and only a holder is rung",
  },
  "src/features/governance/notifications.tsx": {
    "Mark Read": "your own notification: POST /notifications/:id/read has no module guard",
    "Mark All Read": "your own inbox: POST /notifications/read-all has no module guard",
  },
  "src/features/hr/advance-request.tsx": {
    Sign: "your own advance: POST /payroll/advance-requests/mine/:id/sign has no module guard",
    Withdraw: "your own advance: POST /payroll/advance-requests/mine/:id/cancel has no module guard",
  },
  "src/features/hr/my-hr.tsx": {
    Sign: "your own advance: POST /payroll/advance-requests/mine/:id/sign has no module guard",
    "Withdraw Request": "your own leave: POST /leave/mine/:id/cancel has no module guard",
  },
  "src/features/security/my-security.tsx": {
    "Set Up a Passkey": "your own passkey: /auth/passkey/register needs only a fresh session",
    Remove: "your own passkey: DELETE /auth/passkey/credentials/:id is scoped to the caller",
    "Set Up": "your own two-factor: /auth/2fa/setup needs only your password",
  },
  "src/features/security/sessions.tsx": {
    Revoke: "your own session: the screen lists /sessions/mine and the kill is scoped to the caller",
    "Revoke All Others": "your own sessions: POST /sessions/mine/revoke-all",
  },
  "src/features/vault/my-signature/my-signature-page.tsx": {
    Remove: "your own signature or stamp: POST /my-signature/marks/:kind/remove has no module guard",
  },
};

const BASELINE_DIR = join(here, "access-baseline");
const areaOf = (rel) => rel.split("/")[2]; // src/features/<area>/…

const controls = [];
for (const { file } of files.filter((f) => f.inFeatures)) {
  const rel = relative(client, file).split(sep).join("/");
  if (OWN_AREAS.has(areaOf(rel))) continue;
  const own = OWN_CONTROLS[rel] || {};
  for (const c of writeControls(readFileSync(file, "utf8"), rel))
    controls.push(own[c.label] ? { ...c, asks: true, own: own[c.label] } : c);
}
const openControls = controls.filter((c) => !c.asks);

/** What the baseline allows, per file, read from every area's file. */
function readBaseline() {
  const allowed = {};
  if (!existsSync(BASELINE_DIR)) return allowed;
  for (const name of readdirSync(BASELINE_DIR).filter((n) => n.endsWith(".json")))
    Object.assign(allowed, JSON.parse(readFileSync(join(BASELINE_DIR, name), "utf8")));
  return allowed;
}

const openByFile = {};
for (const c of openControls) openByFile[c.file] = (openByFile[c.file] || 0) + 1;

if (process.argv.includes("--update-baseline")) {
  const byArea = {};
  for (const [f, n] of Object.entries(openByFile).sort()) (byArea[areaOf(f)] ||= {})[f] = n;
  mkdirSync(BASELINE_DIR, { recursive: true });
  for (const name of readdirSync(BASELINE_DIR).filter((n) => n.endsWith(".json")))
    if (!byArea[name.replace(/\.json$/, "")]) rmSync(join(BASELINE_DIR, name));
  for (const [area, counts] of Object.entries(byArea))
    writeFileSync(join(BASELINE_DIR, `${area}.json`), `${JSON.stringify(counts, null, 2)}
`);
  console.log(
    `access-baseline written: ${openControls.length} write controls that do not ask, in ${Object.keys(openByFile).length} files and ${Object.keys(byArea).length} areas.`,
  );
  process.exit(0);
}

const allowance = readBaseline();
const grown = Object.entries(openByFile).filter(([f, n]) => n > (allowance[f] || 0));
const shrunk = Object.entries(allowance).filter(([f, n]) => (openByFile[f] || 0) < n);

if (process.argv.includes("--writes")) {
  for (const c of controls)
    console.log(`${c.asks ? "ok  " : "OPEN"}  ${c.file}:${c.line}  ${c.label}${c.own ? `  (own: ${c.own})` : ""}`);
  console.log(`
${controls.length} write controls, ${controls.length - openControls.length} ask, ${openControls.length} do not.`);
  process.exit(0);
}

const list = process.argv.includes("--list");
const open = found.filter((f) => !f.guarded);
const openWrites = writes.filter((w) => !w.guarded);

if (list) {
  for (const f of found)
    console.log(`${f.guarded ? "ok  " : "OPEN"}  ${f.file}:${f.line}  →  ${f.target}  (${f.gate})`);
  console.log(`\n${found.length} cross-area links, ${found.length - open.length} guarded, ${open.length} open.\n`);
  for (const w of writes)
    console.log(`${w.guarded ? "ok  " : "OPEN"}  ${w.file}:${w.line}  ${w.label}`);
  console.log(`\n${writes.length} page-header write buttons, ${writes.length - openWrites.length} guarded, ${openWrites.length} open.`);
  process.exit(0);
}

if (open.length) {
  console.error(
    `\n✗ ${open.length} link(s) into another area are offered without asking whether the reader can open them:\n`,
  );
  for (const f of open) console.error(`    ${f.file}:${f.line}  →  ${f.target}  (${f.gate})`);
  console.error(
    `\n  Ask first: const canOpen = useCanOpenRoute(); … {canOpen("${open[0].target}") && <…>},` +
      `\n  or use <AccessLink to="…">, which draws nothing when the reader cannot open it.` +
      `\n  A link that is deliberately always offered takes // @access:open <reason>.` +
      `\n  doc/FRONTEND_GUIDE.md §3.19.\n`,
  );
  process.exit(1);
}

if (openWrites.length) {
  console.error(
    `\n✗ ${openWrites.length} page-header write button(s) are offered without asking whether the reader holds the grant:\n`,
  );
  for (const w of openWrites) console.error(`    ${w.file}:${w.line}  ${w.label}`);
  console.error(
    `\n  Ask first: const can = useCan("MOD-xx"); … action={can("create") && <Button…>},` +
      `\n  with the module and action the ROUTE is guarded with (requirePermission in its routes file).` +
      `\n  A button every signed-in person may use takes // @access:open <reason> inside the action.` +
      `\n  doc/FRONTEND_GUIDE.md §3.19.\n`,
  );
  process.exit(1);
}

if (grown.length) {
  console.error(`
✗ ${grown.length} file(s) draw a write control that does not ask whether the reader holds the grant:
`);
  for (const [f, n] of grown) {
    console.error(`    ${f}  (${n} open, ${allowance[f] || 0} allowed)`);
    for (const c of openControls.filter((x) => x.file === f)) console.error(`        :${c.line}  ${c.label}`);
  }
  console.error(
    `
  Ask first: const can = useCan("MOD-xx"); … {can("edit") && <Button…>Edit</Button>},` +
      `
  with the module and action the ROUTE is guarded with (requirePermission in its routes file).` +
      `
  Something every signed-in person may do takes // @access:open <reason> on the line above.` +
      `
  doc/FRONTEND_GUIDE.md §3.19.
`,
  );
  process.exit(1);
}

if (shrunk.length)
  console.log(
    `check:access: ${shrunk.length} file(s) in scripts/access-baseline now have fewer open write controls than listed.` +
      ` Run \`node scripts/check-access-links.mjs --update-baseline\` so the ratchet holds.`,
  );

console.log(
  `check:access clean: ${found.length} links into another area, ${writes.length} page-header write buttons and ` +
    `${controls.length} other write controls; ${openControls.length} of those are in the baseline and none is new.`,
);
