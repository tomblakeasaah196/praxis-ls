#!/usr/bin/env node
"use strict";
/* global document, window */
/**
 * Take the Help Center's pictures (doc/HELP_CENTER.md §6, doc/manual/README.md §4.8).
 *
 *   npm run guide:shots                              every picture of every chapter
 *   npm run guide:shots -- --chapter getting-started one chapter
 *   npm run guide:shots -- --shot gs-sign-in         one picture (any chapter)
 *   npm run guide:shots -- --stale                   only those check:guide calls stale
 *   npm run guide:shots -- --list                    say what is stale, take nothing
 *   npm run guide:shots -- --no-prepare              skip the ground (branding, cast, TEST data)
 *
 * For each ```shot``` spec a chapter shows, on each of its devices (desktop 1440 × 900, phone
 * 390 × 844): sign in off camera as the spec's `as` (a key of scripts/video/cast.js), in TEST, open
 * `open`, run the `do` steps, hide what comes and goes, draw the numbered markers, and save
 * `doc/manual/img/<chapter>/<shot>.<device>.webp` (PNG at device scale 2, then WebP quality 90).
 * `shots.json` beside them records the hashes of each spec and of the code it shows
 * (scripts/guide/sources.js), which is how the gate knows a picture is stale. A picture whose
 * steps end on another screen than the one it opens is refused, because that code is not counted.
 *
 * WHERE IT RUNS. It stands on the training-video tooling and does not copy it: scripts/video/ground.js
 * refuses anything but a development database on this machine, applies the tenant's look through the
 * product's own branding service, makes the invented cast and loads the TEST sample data. Never a
 * deployed site, never a real tenant. The brand is `GUIDE_BRAND` (default smartls, §6.3), so a retake
 * in another look is one command.
 *
 * The app must be running on this machine (`npm start`, serving the built client, and `npm run
 * worker`), as for filming (doc/TRAINING_VIDEOS.md §4.1). `bash scripts/guide/practice-copy.sh` sets
 * all of it up in a cloud session, on a clock that stands at the pictures' own day, and
 * `bash scripts/guide/practice-copy.sh shots <flags>` runs this script on that clock (doc/HELP_CENTER.md §6.1).
 */
process.env.VIDEO_TENANT = process.env.GUIDE_BRAND || process.env.VIDEO_TENANT || "smartls";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { parseChapter } = require("../../packages/shared/guide/parse");
const src = require("./sources");
const { dropClockReminder } = require("../video/quiet-reminder");
const { inEnglish, launch, localArgs, playwright } = require("../video/browser");

/** The fixed clock every picture is taken at (§6.1): 01/12/2026, 10:00 in Douala. */
const CLOCK = new Date("2026-12-01T10:00:00+01:00");

const DEVICES = Object.freeze({
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
});

/** The browsers the pictures present as, as filming does: Chrome on Windows and on an Android phone. */
const UA = Object.freeze({
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  phone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
});

/** The marker colour: the product's brand blue (the training videos' own), ringed in white to read on any surface. */
const MARK = "#1c9bd7";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A name as a person reads it: exact, in any case. */
const named = (name) => new RegExp(`^\\s*${escapeRe(name)}\\s*$`, "i");

function args(argv) {
  const out = { chapter: null, shot: null, stale: false, list: false, prepare: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => (a.includes("=") ? a.split("=").slice(1).join("=") : argv[++i]);
    if (a.startsWith("--chapter")) out.chapter = val();
    else if (a.startsWith("--shot")) out.shot = val();
    else if (a === "--stale") out.stale = true;
    else if (a === "--list") out.list = true;
    else if (a === "--no-prepare") out.prepare = false;
    else throw new Error(`Unknown argument ${a}. See the head of scripts/guide/shoot.js.`);
  }
  return out;
}

/** Every chapter and the pictures it shows: [{ slug, chapter, specs: [spec] }]. */
function chapters(dir = src.MANUAL_DIR) {
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => /^[a-z0-9-]+\.md$/.test(f) && f !== "README.md").sort()) {
    const slug = file.replace(/\.md$/, "");
    const { chapter, problems } = parseChapter(fs.readFileSync(path.join(dir, file), "utf8"), { slug });
    if (problems.length) {
      throw new Error(`${file} does not parse (run npm run check:guide):\n${problems.map((p) => `  line ${p.line}: ${p.msg}`).join("\n")}`);
    }
    const shown = new Set();
    const visit = (blocks) => {
      for (const b of blocks || []) {
        if (b.kind === "picture") shown.add(b.shot);
        visit(b.blocks);
        for (const it of b.items || []) visit(it.blocks);
        if (b.kind === "steps" || b.kind === "list") for (const it of b.items || []) for (const x of it.inlines || []) if (x.t === "img") shown.add(x.shot);
      }
    };
    visit(chapter.intro);
    for (const s of chapter.sections) visit(s.blocks);
    const specs = Object.values(chapter.shots).filter((s) => shown.has(s.id));
    out.push({ slug, chapter, specs });
  }
  return out;
}

/* ── the browser ─────────────────────────────────────────────────────────── */

/**
 * The browser. On the practice copy this process runs on the pictures' day (libfaketime, set by
 * scripts/guide/practice-copy.sh), and a browser cannot: Chromium crawls under it, and Playwright sets the
 * page's clock from the time of the process that drives it, so with the two on different days the page's
 * timers never fire and the loading screen stays. The browser and what drives it then run in a process of
 * their own, on the real clock, and this one connects to it.
 */
async function openBrowser(options) {
  if (!/faketime/.test(process.env.LD_PRELOAD || "")) return launch(options);
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k === "LD_PRELOAD" || k.startsWith("FAKETIME")) delete env[k];
  const child = spawn(process.execPath, [path.join(__dirname, "browser-server.js"), JSON.stringify(options)], { env, stdio: ["pipe", "pipe", "inherit"] });
  const address = await new Promise((resolve, reject) => {
    child.stdout.once("data", (d) => resolve(String(d).trim()));
    child.once("exit", (code) => reject(new Error(`The browser did not start (exit ${code}).`)));
  });
  return playwright().chromium.connect(address);
}

/** A Locator for a spec target: `button "Post"`, `label "Date"`, `row "DLA-…"`, `dialog`, or CSS. */
function locate(page, t) {
  if (t.css) return page.locator(t.css).first();
  let loc;
  if (t.role === "label") loc = page.getByLabel(t.name, { exact: true });
  else if (t.role === "text") loc = page.getByText(t.name, { exact: true });
  else if (t.role === "row" || t.role === "cell") loc = page.getByRole(t.role, t.name ? { name: new RegExp(escapeRe(t.name), "i") } : {});
  else loc = page.getByRole(t.role, t.name !== undefined ? { name: named(t.name) } : {});
  if (t.nth) return loc.nth(t.nth - 1);
  // A window opened on top answers for the screen, not the one under it.
  return t.role === "dialog" ? loc.last() : loc.first();
}

const describe = (t) => (t.css ? t.css : `${t.role}${t.name !== undefined ? ` "${t.name}"` : ""}${t.nth ? ` ${t.nth}` : ""}`);

/** Let a screen finish drawing: the data, the fonts and a beat. */
async function settle(page, ms = 500) {
  await page.waitForLoadState("domcontentloaded").catch(() => null);
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => null);
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => null);
  await sleep(ms);
}

/** Answer what opens by itself over a first screen, as a person would. */
async function clearOffers(page) {
  for (let i = 0; i < 4; i++) {
    let any = false;
    for (const name of ["Not Now", "Not now", "Dismiss", "Maybe later"]) {
      const b = page.getByRole("button", { name, exact: true }).first();
      if (await b.isVisible().catch(() => false)) {
        await b.click({ timeout: 2000 }).catch(() => null);
        any = true;
        await sleep(400);
      }
    }
    if (!any) break;
  }
}

/** Sign in through the real sign-in window, off camera, as filming does (scripts/video/film.js). */
async function signIn(page, origin, email, password) {
  await page.goto(`${origin}/login`);
  await settle(page, 700);
  const enter = page.getByRole("button", { name: /enter workspace/i });
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).last().click();
  const account = page.getByRole("button", { name: /^(Account|Compte\s?):/ });
  const offer = page.getByRole("button", { name: /^not now$/i });
  const until = Date.now() + 30000;
  while (Date.now() < until && !(await account.isVisible().catch(() => false))) {
    if (await offer.isVisible().catch(() => false)) await offer.click({ timeout: 2000 }).catch(() => null);
    await sleep(400);
  }
  await account.waitFor({ state: "visible", timeout: 5000 });
  await settle(page, 600);
  await clearOffers(page);
}

/** One `do` step. */
async function step(page, s, { phone, fillIn }) {
  const at = s.target ? locate(page, s.target) : null;
  const visible = async () => {
    await at.waitFor({ state: "visible", timeout: 15000 });
    await at.scrollIntoViewIfNeeded().catch(() => null);
  };
  switch (s.verb) {
    case "click":
      await visible();
      if (phone) await at.tap();
      else await at.click();
      break;
    case "fill":
      await visible();
      await at.fill(await fillIn(s.value));
      break;
    case "select":
      await visible();
      if (await at.evaluate((el) => el.tagName === "SELECT").catch(() => false)) await at.selectOption({ label: s.value });
      else {
        await at.click();
        await page.getByRole("option", { name: named(s.value) }).first().click();
      }
      break;
    case "press":
      await page.keyboard.press(s.value);
      break;
    case "wait":
      if (s.ms) await sleep(s.ms);
      else await at.waitFor({ state: "visible", timeout: 20000 });
      break;
    case "upload": {
      const file = path.join(__dirname, "samples", s.value);
      if (!fs.existsSync(file)) throw new Error(`No sample ${s.value} in scripts/guide/samples/ (a made-up file, never a real document).`);
      await at.setInputFiles(file);
      break;
    }
    case "hover":
      await visible();
      await at.hover();
      break;
    case "scroll":
      await visible();
      // On a phone the page scrolls BEHIND the bottom navigation, so a target can sit inside the
      // viewport and still be covered: scrollIntoViewIfNeeded calls that visible and does nothing,
      // and the mark is drawn over the nav instead (ws-security-authenticator, seen 08/12/2026).
      // Lift it just clear of whatever covers it, moving the scroller as little as possible, and
      // again if what it lands under is the next floating thing up (the Quick actions button).
      await at.evaluate((el) => {
        let n = el.parentElement;
        while (n && !(n.scrollHeight > n.clientHeight + 2 && /(auto|scroll)/.test(window.getComputedStyle(n).overflowY))) n = n.parentElement;
        const scroller = n || document.scrollingElement;
        for (let i = 0; i < 4; i++) {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!top || el === top || el.contains(top)) return;
          const lift = r.bottom - top.getBoundingClientRect().top + 16;
          if (lift <= 0) return;
          const before = scroller.scrollTop;
          scroller.scrollBy(0, lift);
          if (scroller.scrollTop === before) return;
        }
      });
      break;
    default:
      throw new Error(`Unknown step ${s.verb}`);
  }
  await settle(page, 350);
}

/** Hide what comes and goes (§6.1): toasts, banners, tooltips, the caret; and the spec's own `hide`. */
async function hideTransient(page, spec) {
  const hovers = spec.do.some((s) => s.verb === "hover");
  const rules = [
    "[data-transient] { visibility: hidden !important; }",
    "* { caret-color: transparent !important; }",
    // A tooltip shows only when the spec hovers on purpose.
    hovers ? "" : '[role="tooltip"], [data-radix-popper-content-wrapper]:has([role="tooltip"]) { visibility: hidden !important; }',
    ...spec.hide.map((sel) => `${sel} { visibility: hidden !important; }`),
  ].filter(Boolean);
  await page.addStyleTag({ content: rules.join("\n") });
  if (!hovers) await page.mouse.move(1, 1).catch(() => null);
}

/** Draw the numbered markers over their targets; returns their boxes (CSS pixels, viewport). */
async function drawMarks(page, spec) {
  const boxes = [];
  for (const m of spec.marks) {
    const loc = locate(page, m.target);
    await loc.waitFor({ state: "visible", timeout: 10000 }).catch((err) => {
      const why = /strict mode violation/.test(err.message) ? "matches more than one thing" : "is not on screen";
      throw new Error(`shot ${spec.id}: mark ${m.n} (${describe(m.target)}) ${why}`);
    });
    // What a person sees as the control: a text box's styled frame (the field with its icon), not
    // the bare <input> inside it, which is narrower and makes the ring cut through the text.
    const box = await loc.evaluate((el) => {
      let shown = el;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
        let p = el.parentElement;
        for (let i = 0; i < 2 && p; i++, p = p.parentElement) {
          const cs = window.getComputedStyle(p);
          const framed = parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== "none";
          // A field's frame, not a whole card: no taller than a generous single line.
          const tall = p.getBoundingClientRect().height;
          if (framed && tall < Math.max(64, el.getBoundingClientRect().height * 2.5)) { shown = p; break; }
        }
      }
      // Only the part a person can see: a group in a scrolling list is cut where the list is.
      const r = shown.getBoundingClientRect();
      let [x1, y1, x2, y2] = [r.left, r.top, r.right, r.bottom];
      for (let a = shown.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = window.getComputedStyle(a);
        if (!/(auto|scroll|hidden|clip)/.test(cs.overflowX + cs.overflowY)) continue;
        const c = a.getBoundingClientRect();
        [x1, y1, x2, y2] = [Math.max(x1, c.left), Math.max(y1, c.top), Math.min(x2, c.right), Math.min(y2, c.bottom)];
      }
      return x2 - x1 > 0 && y2 - y1 > 0 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
    });
    if (!box) throw new Error(`shot ${spec.id}: mark ${m.n} (${describe(m.target)}) has no box`);
    boxes.push({ n: m.n, box });
  }
  await page.evaluate(
    ({ marks, colour }) => {
      const layer = document.createElement("div");
      layer.id = "guide-marks";
      Object.assign(layer.style, { position: "fixed", inset: "0", zIndex: "2147483647", pointerEvents: "none" });
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      for (const { n, box } of marks) {
        // The ring stays inside the screen: a bar along an edge is ringed, not drawn as one line.
        const pad = 5;
        const left = Math.max(box.x - pad, 4);
        const top = Math.max(box.y - pad, 4);
        const right = Math.min(box.x + box.width + pad, vw - 4);
        const bottom = Math.min(box.y + box.height + pad, vh - 4);
        const ring = document.createElement("div");
        Object.assign(ring.style, {
          position: "absolute", left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
          border: `2px solid ${colour}`, borderRadius: "8px", boxShadow: "0 0 0 2px #fff", boxSizing: "border-box",
        });
        layer.appendChild(ring);
        // The badge sits just outside the ring's top-left corner, so it never covers what it marks.
        const size = 24;
        const cx = Math.min(Math.max(left - 8, size / 2 + 2), vw - size / 2 - 2);
        const cy = Math.min(Math.max(top - 8, size / 2 + 2), vh - size / 2 - 2);
        const badge = document.createElement("div");
        badge.textContent = String(n);
        Object.assign(badge.style, {
          position: "absolute", left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size}px`,
          borderRadius: "999px", background: colour, color: "#fff", border: "2px solid #fff",
          font: "700 13px/20px system-ui, sans-serif", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,.35)",
        });
        layer.appendChild(badge);
      }
      document.body.appendChild(layer);
    },
    { marks: boxes, colour: MARK },
  );
  return boxes;
}

/** The clip of a `modal` or selector crop, padded, inside the viewport; null for page and viewport. */
async function clipFor(page, spec, viewport) {
  if (spec.crop === "page" || spec.crop === "viewport") return null;
  const loc = spec.crop === "modal" ? page.locator('[role="dialog"], [role="alertdialog"]').last() : page.locator(spec.crop).first();
  await loc.waitFor({ state: "visible", timeout: 10000 }).catch(() => {
    throw new Error(`shot ${spec.id}: crop ${spec.crop} is not on screen`);
  });
  const box = await loc.boundingBox();
  const pad = 36;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  return {
    x, y,
    width: Math.min(viewport.width, box.x + box.width + pad) - x,
    height: Math.min(viewport.height, box.y + box.height + pad) - y,
  };
}

/** A clip in the picture's own pixels, whole ones, never past its edges (the clip is inside the screen). */
function cropOf(clip, scale) {
  const left = Math.floor(clip.x * scale);
  const top = Math.floor(clip.y * scale);
  return {
    left,
    top,
    width: Math.floor((clip.x + clip.width) * scale) - left,
    height: Math.floor((clip.y + clip.height) * scale) - top,
  };
}

/**
 * What a spec's `ground:` asks of the filming copy, before the picture (README §4.8). Returns the
 * address to open instead of `open` (an invitation's own link), how a `fill` value's {email},
 * {password} and {code} read, and what to put back afterwards.
 */
async function prepareGround(spec, ctx) {
  const none = { open: null, fillIn: async (v) => v, undo: async () => {} };
  if (!spec.ground) return none;
  const { kind, who } = spec.ground;
  const email = ctx.emailOf(who);
  let secret = null;
  const out = {
    open: null,
    fillIn: async (v) => {
      let text = String(v).replace(/\{email\}/g, email).replace(/\{password\}/g, ctx.password);
      if (text.includes("{code}")) text = text.replace(/\{code\}/g, await ctx.ground.freshCode(secret));
      return text;
    },
    undo: async () => {},
  };
  if (kind === "invite") {
    // A colleague invited afresh, as a new one meets the page; their password is put back after.
    const mail = await ctx.ground.invite(who, null, { reset: true });
    const link = new URL(mail.link);
    if (link.pathname !== spec.open.split("?")[0]) throw new Error(`shot ${spec.id}: the invitation opens ${link.pathname}, so open is ${link.pathname}`);
    out.open = `${link.pathname}${link.search}`;
    out.undo = () => ctx.ground.ready([email]);
  } else if (kind === "authenticator") {
    await ctx.ground.ready([email]);
    secret = await ctx.ground.enableAuthenticator(email);
    out.undo = () => ctx.ground.resetSecurity([email], ["authenticator"]);
  } else {
    await ctx.ground.ready([email]);
  }
  return out;
}

async function takeOne(browser, ctx, item, spec, device) {
  const phone = device === "phone";
  const prepared = await prepareGround(spec, ctx);
  await ctx.ground.steady();
  const context = await browser.newContext({
    ...DEVICES[device],
    userAgent: UA[device],
    locale: "en-GB",
    timezoneId: "Africa/Douala",
    colorScheme: "light",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    permissions: ["geolocation"],
    geolocation: { latitude: 4.0511, longitude: 9.7679 },
  });
  let page = null;
  try {
    await context.clock.setFixedTime(CLOCK);
    // The clock reminder is decided by the server from the REAL time of day,
    // not from CLOCK, so it drew over every retake after the start time
    // (10/12/2026). Dropped from this browser only: scripts/video/quiet-reminder.js.
    await dropClockReminder(context);
    await inEnglish(context);
    await context.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.setAttribute("spellcheck", "false")));
    // The pictures are of a Windows PC and an Android phone (UA above), and
    // both have their own sign-in (Windows Hello, the screen lock). Headless
    // Chromium answers that it has none, which drops the passkey panel from My
    // Security and "Use Windows Hello" from the lock screen, so a retake on
    // such a machine no longer matched the published pictures (10/12/2026).
    // Only the question is answered, and no passkey is held. The sign-in window
    // then offers "Sign in with a passkey" under Sign In, as it does on any
    // device with its own sign-in.
    await context.addInitScript(() => {
      if (window.PublicKeyCredential) window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
    });
    if (spec.env === "test") {
      await context.addInitScript(() => {
        try {
          window.localStorage.setItem("praxis.env", "sandbox");
        } catch {
          /* storage unavailable: the shot is taken in LIVE and the picture shows it */
        }
      });
    }
    page = await context.newPage();
    page.setDefaultTimeout(20000);
    if (spec.as) await signIn(page, ctx.origin, ctx.emailOf(spec.as), ctx.password);
    await page.goto(ctx.origin + (prepared.open || spec.open));
    await settle(page, 800);
    if (spec.as) await clearOffers(page);
    for (const s of spec.do) {
      if (s.device && s.device !== device) continue;
      try {
        await step(page, s, { phone, fillIn: prepared.fillIn });
      } catch (err) {
        throw new Error(`shot ${spec.id} (${device}), line ${s.line}: ${s.verb} ${s.target ? describe(s.target) : s.value || ""}: ${err.message.split("\n")[0]}`);
      }
    }
    await settle(page, 600);
    // The gate counts the code of the screen a spec OPENS. A picture that ends on another one (a
    // link, another section's tab, a redirect) would be checked against the wrong code.
    const ends = new URL(page.url());
    const elsewhere = src.endsElsewhere(spec, `${ends.pathname}${ends.search}`);
    if (elsewhere) throw new Error(`shot ${spec.id} (${device}): ${elsewhere}`);
    await hideTransient(page, spec);
    const viewport = DEVICES[device].viewport;
    const clip = await clipFor(page, spec, viewport);
    const boxes = await drawMarks(page, spec);
    if (clip) {
      for (const { n, box } of boxes) {
        if (box.x < clip.x || box.y < clip.y || box.x + box.width > clip.x + clip.width || box.y + box.height > clip.y + clip.height) {
          throw new Error(`shot ${spec.id} (${device}): mark ${n} is outside the ${spec.crop} crop`);
        }
      }
    }
    await sleep(150);
    // The whole screen, cropped here: asked for a part of it, a recent Chromium leaves a strip of the
    // page behind a dialog unblurred.
    const png = await page.screenshot({ type: "png", fullPage: spec.crop === "page", animations: "disabled" });
    const out = src.pictureFile(item.slug, spec.id, device);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const picture = require("sharp")(png);
    if (clip) picture.extract(cropOf(clip, DEVICES[device].deviceScaleFactor));
    await picture.webp({ quality: 90 }).toFile(out);
    return out;
  } catch (err) {
    // GUIDE_DEBUG=<dir>: keep what the screen showed when a picture failed, to fix its spec.
    if (process.env.GUIDE_DEBUG && page) {
      const base = path.join(process.env.GUIDE_DEBUG, `${spec.id}.${device}`);
      fs.mkdirSync(process.env.GUIDE_DEBUG, { recursive: true });
      await page.screenshot({ path: `${base}.png` }).catch(() => null);
      const aria = await page.locator("body").ariaSnapshot().catch(() => "");
      fs.writeFileSync(`${base}.aria.txt`, aria);
    }
    throw err;
  } finally {
    await context.close();
    await prepared.undo();
  }
}

/* ── main ────────────────────────────────────────────────────────────────── */

async function main() {
  const opts = args(process.argv.slice(2));
  const all = chapters();
  const work = [];
  for (const item of all) {
    if (opts.chapter && item.slug !== opts.chapter) continue;
    const shots = src.readShots(item.slug);
    for (const spec of item.specs) {
      if (opts.shot && spec.id !== opts.shot) continue;
      const why = src.staleness(item.slug, spec, shots);
      if (opts.stale && !why) continue;
      work.push({ item, spec, why });
    }
  }
  if (opts.chapter && !all.some((c) => c.slug === opts.chapter)) throw new Error(`No chapter ${opts.chapter} in doc/manual/.`);
  if (opts.shot && !work.length && !opts.stale) throw new Error(`No picture ${opts.shot} is shown by a chapter.`);

  if (opts.list) {
    for (const w of work) console.warn(`${w.item.slug}/${w.spec.id}: ${w.why || "current"}`);
    return;
  }
  if (!work.length) {
    console.warn("Nothing to take.");
    return;
  }

  const ground = require("../video/ground");
  const cast = require("../video/cast");
  const { config } = require("../../src/config/env");
  ground.guard();
  const used = [...new Set(work.flatMap((w) => [w.spec.as, w.spec.ground && w.spec.ground.who]).filter(Boolean))];
  for (const u of used) if (!cast.CAST[u]) throw new Error(`A picture is taken as "${u}" but scripts/video/cast.js has no such person (add them there, never in a spec).`);
  if (opts.prepare) {
    await ground.applyBranding(console.warn);
    await ground.ensureCast({ log: console.warn });
    await ground.ensureSandboxData(console.warn);
    // One complete client and supplier, a draft, the company's VAT registration and bank (Master Data parties).
    await ground.ensureMasterDataParties(console.warn);
    // Treasury accounts in their categories on postable ledger accounts, the primary bank complete with its
    // signatories, papers and a month of entries, a wallet left to verify (Master Data money, audit G-01).
    await ground.ensureMasterDataMoney(console.warn);
    // Expense rates with a history and a scheduled rate, on two lines (Master Data services, audit G-01).
    await ground.ensureMasterDataServices(console.warn);
    // Quotations of earlier months, for Sales & CRM, Margins.
    await ground.ensurePastQuotations(console.warn);
    await ground.ensureWorkspaceData(console.warn);
    // Brice's HR record (his month of attendance, the query, the review, the contracts, the advance, August's
    // leave in the ledger): the My HR pictures read it. Only the ws2 video's prepare made it before, so on a
    // fresh filming copy his balance read "0 taken" and ws-my-hr-leave could not be taken.
    await ground.ensureMyHrData(console.warn);
    // His staff papers (a CV HR filed, a diploma he sent, HR's request for his ID card): My HR › Documents.
    await ground.ensureMyPapers(console.warn);
    // A filming leaves replies, reactions and a sent summary behind; a picture shows the sample as seeded.
    await ground.resetCommsTakes(console.warn);
    await ground.ensureCommsData(console.warn);
    // Support & Feedback's sample tickets, put back as seeded (a take may have added a reply or a rating).
    await ground.ensureSupportData(console.warn);
    // The Library's own files, a second version, an expiring certificate, an operations file's bill of lading,
    // two documents in the Trash, and the party papers filed as the product files them (Library chapter).
    await ground.ensureLibraryData(console.warn);
    // Settings & Admin: the Website package on, as the tenant has it, so Website Pages has its cards.
    await ground.ensureSettingsData(console.warn);
    // Praxis AI's conversations: real reads of the TEST data, the model's side scripted (scripts/video/ai-ground.js).
    if (work.some((w) => w.item.slug === "praxis-ai")) await require("../video/ai-ground").ensureAiConversations(console.warn);
    // A transit order at each place where somebody has something to do (scripts/video/transit-ground.js).
    if (work.some((w) => w.item.slug === "operations-transit-orders")) await require("../video/transit-ground").ensureTransitOrders(console.warn);
    // Three files with the stages of today: one to deliver, two delivered (scripts/video/milestone-ground.js).
    if (work.some((w) => w.item.slug === "operations-milestones")) await require("../video/milestone-ground").ensureMilestones(console.warn);
    // Control's Portal Access (an auditor) and an open access review (Control audit G-01).
    await ground.ensureControlData(console.warn);
    // People & HR: departments with their heads, and four invented people of TEST only (scripts/video/people-ground.js).
    await require("../video/people-ground").ensurePeopleData(console.warn);
    await require("../video/hiring-ground").ensureHiringData(console.warn);
    await require("../video/time-ground").ensureTimeData(console.warn);
    await require("../video/pay-ground").ensurePayData(console.warn);
    // Messages from the website, success stories and purchases, each waiting for somebody (scripts/video/engage-ground.js).
    if (work.some((w) => ["sales-website", "procurement"].includes(w.item.slug))) await require("../video/engage-ground").ensureEngageData(console.warn);
    // Brice's own notebook (My Workspace, My Notes), put back as seeded.
    await require("../video/notes-ground").ensureNotesData(console.warn);
    // No real company in a picture: the sample's borrowed names become invented ones (scripts/guide/names.js).
    await require("./names").putNames("invented");
  }
  await ground.ready([...new Set(work.map((w) => w.spec.as).filter(Boolean))].map((u) => cast.emailOf(u)));

  // At device scale 2 a recent Chromium paints only a quarter of a sandboxed frame it runs in a process of
  // its own: the signature card on Email Setup was cut off half way across and half way down.
  const browser = await openBrowser({ args: [...localArgs(ground.ORIGIN, config.PORT), "--disable-features=IsolateSandboxedIframes"] });
  const ctx = { origin: ground.ORIGIN, password: ground.PASSWORD, emailOf: cast.emailOf, ground };
  let failed = 0;
  try {
    for (const { item, spec } of work) {
      const shots = src.readShots(item.slug);
      try {
        for (const device of src.devicesOf(spec)) {
          process.stdout.write(`${item.slug}/${spec.id} ${device} ... `);
          const file = await takeOne(browser, ctx, item, spec, device);
          console.warn(path.relative(src.ROOT, file));
        }
        shots[spec.id] = { spec: src.hashSpec(spec), source: src.hashSources(src.pictureSources(spec)), devices: src.devicesOf(spec) };
        src.writeShots(item.slug, shots);
      } catch (err) {
        failed += 1;
        console.warn(`\n  FAILED: ${err.message}`);
      }
    }
  } finally {
    await browser.close();
  }
  if (failed) throw new Error(`${failed} picture(s) could not be taken.`);
  console.warn("\nNow look at every picture before committing (doc/manual/README.md §4.8).");
}

module.exports = { chapters, locate, cropOf, CLOCK, DEVICES };

if (require.main === module) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  );
}
