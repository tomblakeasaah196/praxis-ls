"use strict";
/* global document, window */
/**
 * Film a video's shots (doc/TRAINING_VIDEOS.md §4): each desktop or phone shot is signed in off
 * camera, then recorded as full-resolution captures taken back to back, each with its time, while
 * its lines play out. A line's actions start as its narration starts and the next line waits for
 * both, so the picture and the voice stay together however long a screen takes.
 *
 * Writes <out>/shots/<shot>/NNNNN.jpg and <out>/shots/<shot>/take.json:
 *   { start, end, frames: [{ file, t }], lines: [{ id, at }], routes: [{ t, path }] }
 * (times in seconds since the epoch). `routes` is the address on screen, sampled with every frame and
 * kept when it changes: the Help Center's manifest ties each line to the screen it was spoken over
 * (doc/HELP_CENTER.md §7.2), and this is where that comes from.
 */
const fs = require("node:fs");
const path = require("node:path");
const { inEnglish, launch, localArgs } = require("./browser");
const { dropClockReminder } = require("./quiet-reminder");
const { DESKTOP, PHONE } = require("./style");
const { tabQuery } = require("./manifest");

/** The browsers filming presents as: Chrome on a Windows computer and on an Android phone. */
const UA = Object.freeze({
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  phone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
});

/** The pause between sentences, and before a shot's first line and after its last (so a cut never clips a word). */
const GAP = 0.7;
const LEAD = 0.35;
const TAIL = 0.45;

const sleep = (s) => new Promise((r) => setTimeout(r, Math.max(0, s) * 1000));
/** `promise`, or a rejection after `seconds`: a browser connection that stops answering must not hold a take for ever. */
const within = (promise, seconds, what) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} did not answer in ${seconds}s`)), seconds * 1000))]);
const now = () => Date.now() / 1000;

/** The pointer drawn on desktop shots: a white arrow with a dark edge that follows the mouse. */
const CURSOR = `(() => {
  const draw = () => {
    if (document.getElementById("video-cursor")) return;
    const c = document.createElement("div");
    c.id = "video-cursor";
    c.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2 L2 24 L8 18.5 L12.2 28 L16 26.3 L11.8 17 L19.5 17 Z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
      transform: "translate(760px, 420px)", filter: "drop-shadow(0 1px 1.5px rgba(0,0,0,.35))" });
    document.documentElement.appendChild(c);
    const follow = (e) => { if (e.clientX || e.clientY) c.style.transform = "translate(" + (e.clientX - 2) + "px," + (e.clientY - 2) + "px)"; };
    for (const type of ["mousemove", "dragover", "drag"]) addEventListener(type, follow, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", draw); else draw();
})();`;

/**
 * A passkey held until the person "touches" the reader. The browser's virtual authenticator answers
 * at once, so the screen would flash "Waiting for your device..." for no time at all. This holds
 * each passkey call until `window.__touch()` (the hand's `touch`), so the viewer sees the wait, then
 * the finger, then the answer. Password-manager autofill (conditional mediation) is not held.
 */
const TOUCH_GATE = `(() => {
  let release = null, early = false;
  window.__touch = () => { if (release) { release(); release = null; } else early = true; };
  const gate = () => new Promise((resolve) => { if (early) { early = false; resolve(); } else release = resolve; });
  const creds = navigator.credentials;
  if (!creds) return;
  for (const name of ["create", "get"]) {
    if (!creds[name]) continue;
    const real = creds[name].bind(creds);
    creds[name] = async (opts) => { if (opts && opts.publicKey && opts.mediation !== "conditional") await gate(); return real(opts); };
  }
})();`;

/**
 * The browser's own question before a page may use the microphone. It belongs to the browser and not to the page,
 * so a headless one never draws it, and it is where a person stops the first time. For a shot with
 * `microphone: "ask"` it is drawn where Chrome puts it, in Chrome's words, and the microphone waits for its answer.
 */
const MIC_QUESTION = `(() => {
  const media = navigator.mediaDevices;
  if (!media) return;
  const real = media.getUserMedia.bind(media);
  let asked = false;
  media.getUserMedia = async (want) => {
    if (!asked) await new Promise((yes) => {
      asked = true;
      const box = document.createElement("div");
      box.setAttribute("role", "group");
      Object.assign(box.style, { position: "fixed", left: "96px", top: "8px", width: "330px", zIndex: "2147483000", background: "#fff", color: "#1f1f1f",
        borderRadius: "14px", padding: "18px", boxShadow: "0 8px 34px rgba(0,0,0,.34)", font: "14px/1.45 'Segoe UI', system-ui, sans-serif", pointerEvents: "auto" });
      box.innerHTML = '<div style="font-size:15px;font-weight:600;margin-bottom:12px">' + location.hostname + ' wants to</div>'
        + '<div style="display:flex;gap:12px;align-items:center;margin-bottom:16px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#444" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>Use your microphones</div>'
        + ["Allow while visiting the site", "Allow this time", "Never allow"].map((t) => '<button type="button" style="display:block;width:100%;height:38px;margin-top:8px;border:0;border-radius:19px;background:#d3e3fd;color:#041e49;font:inherit;font-weight:600">' + t + '</button>').join("");
      box.querySelector("button").addEventListener("click", () => { box.remove(); yes(); });
      document.body.appendChild(box);
    });
    return real(want);
  };
})();`;

/**
 * The browser's clock moved to `iso` when the shot opens, and running from there: a scene filmed over a dated
 * sample (the morning of 1 December, a punch still open) reads the day the sample was written for, however late
 * it is filmed. Only the browser's Date moves; timers and the camera keep real time, and the server keeps its own
 * clock. `at` is the moment the shot opened, so every page of it stands on the same clock.
 */
const clockFrom = (iso, at = Date.now()) => `(() => {
  const by = ${new Date(iso).getTime() - at};
  const Real = Date;
  const now = () => Real.now() + by;
  const Moved = new Proxy(Real, {
    construct: (t, args, as) => Reflect.construct(t, args.length ? args : [now()], as),
    apply: () => new Real(now()).toString(),
    get: (t, key) => (key === "now" ? now : Reflect.get(t, key)),
  });
  Real.prototype.constructor = Moved;
  globalThis.Date = Moved;
})();`;

/** Let a screen finish drawing: the page loaded, and a beat for the data and the entrance animations. */
async function settle(page, ms = 450) {
  await page.waitForLoadState("domcontentloaded").catch(() => null);
  await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => null);
  await sleep(ms / 1000);
}

/** A name as a person reads it: exact, in any case (the screen sets labels in capitals; the page holds them in sentence case). */
const named = (name) => (name instanceof RegExp ? name : new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"));

/** What a line's `do`, `before` and `after` receive: the page and the moves a person makes on it. */
function hands(page, { phone, origin }) {
  let at = { x: 760, y: 420 };
  const find = (target) => {
    if (typeof target !== "string" && !(target instanceof RegExp)) return target;
    const opts = { name: named(target) };
    return page.getByRole("button", opts).or(page.getByRole("link", opts)).or(page.getByRole("tab", opts))
      .or(page.getByRole("menuitem", opts)).or(page.getByRole("option", opts)).first();
  };
  const glide = async (loc) => {
    await loc.waitFor({ state: "visible", timeout: 15000 });
    await loc.scrollIntoViewIfNeeded();
    // Measured again after each glide: a list that closes or opens as the pointer travels moves what
    // it aims at, and a press where it was can land outside a dialog and close it.
    for (let tries = 0; tries < 4; tries++) {
      const box = await loc.boundingBox();
      const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (tries && Math.hypot(to.x - at.x, to.y - at.y) < 3) break;
      const steps = tries ? 6 : Math.max(12, Math.round(Math.hypot(to.x - at.x, to.y - at.y) / 18));
      await page.mouse.move(to.x, to.y, { steps });
      at = to;
      await sleep(0.18);
    }
  };
  const s = {
    page,
    phone,
    find,
    /** Open an address in the app (a cut, not a click). */
    go: async (where) => { await page.goto(origin + where); await settle(page); },
    /** Move to and press a button, link, tab, menu item or option by its name, or a Locator. */
    click: async (target) => {
      const loc = find(target);
      if (phone) { await loc.waitFor({ state: "visible", timeout: 15000 }); await loc.scrollIntoViewIfNeeded(); await sleep(0.25); await loc.tap(); }
      else { await glide(loc); await page.mouse.down(); await sleep(0.06); await page.mouse.up(); }
      await settle(page, 350);
    },
    /** Move the pointer to something without pressing it (nothing on a phone). */
    hover: async (target) => { if (!phone) await glide(find(target)); },
    /** Type into a field by its label (or a Locator), at a person's pace. */
    type: async (field, text, { delay = 45, clear = true } = {}) => {
      const loc = typeof field === "string" ? page.getByLabel(field, { exact: true }).first() : field;
      if (phone) await loc.tap(); else { await glide(loc); await loc.click(); }
      if (clear) await loc.fill("");
      await loc.pressSequentially(text, { delay });
    },
    /** Press a key or a chord (Control+K), as a person would. */
    key: async (combo) => { await page.keyboard.press(combo); await sleep(0.25); },
    /** Scroll the page (or the element `inside`) by `dy` pixels, smoothly. */
    scroll: async (dy, inside) => {
      if (inside) await glide(find(inside));
      for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, dy / 12); await sleep(0.03); }
      await sleep(0.2);
    },
    wait: sleep,
    settle: (ms) => settle(page, ms),
  };
  return s;
}

/**
 * Chromium for filming. The app runs on this machine, but every address on screen must read as the
 * tenant's own (smartls.praxisls.com), never localhost: Chromium sends that host to the local server.
 */
async function browserFor(origin, port, args = []) {
  return launch({ args: [...localArgs(origin, port), ...args] });
}

const FAKE_MICROPHONE = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
/**
 * A shot in which a person speaks into the microphone (`microphone: true`) gets a browser of its own whose
 * microphone hears that person: the recording of the shot's one line in another voice than the narrator's
 * (narrate.py). What the app records is then what the viewer hears. Played once, and silence after it.
 */
function microphoneArgs(shot, audioDir) {
  const said = shot.lines.filter((l) => l.voice);
  if (said.length !== 1) throw new Error(`${shot.id} has a microphone: exactly one of its lines needs a \`voice\`, the one spoken into it.`);
  const wav = path.join(audioDir, `${said[0].id}.wav`);
  if (!fs.existsSync(wav)) throw new Error(`${wav} is missing: run the narrate step.`);
  return [...FAKE_MICROPHONE, `--use-file-for-fake-audio-capture=${wav}%noloop`];
}

/** Answer what opens by itself over a first screen, as a person would before a demonstration. */
async function clearOffers(page) {
  for (let i = 0; i < 4; i++) {
    let any = false;
    for (const name of ["Not Now", "Dismiss", "Maybe later", "Not now"]) {
      const b = page.getByRole("button", { name, exact: true }).first();
      if (await b.isVisible().catch(() => false)) { await b.click({ timeout: 2000 }).catch(() => null); any = true; await sleep(0.4); }
    }
    if (!any) break;
  }
}

/** Sign in through the real sign-in window, off camera. */
async function signIn(page, origin, email, password) {
  await page.goto(origin + "/login");
  await settle(page, 700);
  const enter = page.getByRole("button", { name: /enter workspace/i });
  if (await enter.isVisible().catch(() => false)) await enter.click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  // The window's own button, not "Sign in with a passkey" (shown once the browser has an authenticator).
  await page.getByRole("button", { name: /^sign in$/i }).last().click();
  // On a browser with a built-in reader, the sign-in window offers a passkey before the app opens: a person who
  // is not setting one up answers "Not now", as filming does here.
  const account = page.getByRole("button", { name: /^(Account|Compte\s?):/ });
  const offer = page.getByRole("button", { name: /^not now$/i });
  const until = now() + 30;
  while (now() < until && !(await account.isVisible().catch(() => false))) {
    if (await offer.isVisible().catch(() => false)) await offer.click({ timeout: 2000 }).catch(() => null);
    await sleep(0.4);
  }
  await account.waitFor({ state: "visible", timeout: 5000 });
  await settle(page, 700);
  await clearOffers(page);
  // Nothing in flight before the shot opens its own page: a session refresh the first page sent just after the
  // sign-in, cut off by that load, rotated the token on the server while the browser kept the old one, and the
  // next page's refresh then read as a stolen token and ended the session (doc/TRAINING_VIDEOS.md §6.37).
  await quietApi(page);
}

/**
 * Until no call to the API has been in flight for `still` ms (at most `max` ms). `waitForLoadState` cannot do it:
 * once a page has been idle, it answers at once, whatever started since.
 */
async function quietApi(page, { still = 1500, max = 8000 } = {}) {
  const open = new Set();
  const api = (r) => new URL(r.url()).pathname.startsWith("/api/");
  const on = (r) => { if (api(r)) open.add(r); };
  const off = (r) => open.delete(r);
  page.on("request", on);
  page.on("requestfinished", off);
  page.on("requestfailed", off);
  try {
    const until = now() + max / 1000;
    let calm = now();
    while (now() < until) {
      if (open.size) calm = now();
      else if (now() - calm >= still / 1000) break;
      await sleep(0.1);
    }
  } finally {
    page.off("request", on);
    page.off("requestfinished", off);
    page.off("requestfailed", off);
  }
}

/**
 * Film one shot. `shot` is { kind: "desktop"|"phone", as, start, env, setup, lines }, each line
 * { id, duration, before, do, after, hold }. A shot with no `as` is filmed signed out (a sign-in
 * shown on camera). `env: "sandbox"` starts it in TEST. `still` asks for reduced motion. `authenticator: true`
 * gives the browser a built-in reader and the hand a `touch()`, for a shot about passkeys. `clock` moves the
 * browser's clock to a day and time (`clockFrom`). `microphone: true` gives it a microphone that hears the
 * shot's own spoken line (`microphoneArgs`), and `"ask"` the browser's question first (`MIC_QUESTION`). `ground` runs before the sign-in, `setup` after it.
 */
async function filmShot(browser, shot, dir, opts) {
  const { origin, password, emailOf } = opts;
  const phone = shot.kind === "phone";
  const context = await browser.newContext({
    ...(phone ? { viewport: PHONE.viewport, deviceScaleFactor: PHONE.deviceScaleFactor, isMobile: true, hasTouch: true }
      : { viewport: DESKTOP.viewport, deviceScaleFactor: DESKTOP.deviceScaleFactor }),
    // A person's own browser, as the sessions list names it ("Chrome on Windows"): the headless
    // browser's own name is no browser a person uses.
    userAgent: phone ? UA.phone : UA.desktop,
    locale: "en-GB",
    timezoneId: "Africa/Douala",
    acceptDownloads: true,
    // No service worker: its "Ready to work offline" toast is not what a person sees on a day-to-day visit.
    serviceWorkers: "block",
    // The browser's location is allowed and fixed on Douala, as a person's is after answering the clock once:
    // left unanswered, a tap on Clock In opens the location step of the clock-in dialog before the punch.
    permissions: ["geolocation", ...(phone ? [] : ["clipboard-read", "clipboard-write"]), ...(shot.microphone ? ["microphone"] : [])],
    geolocation: { latitude: 4.0511, longitude: 9.7679 },
    ...(shot.still ? { reducedMotion: "reduce" } : {}),
  });
  // The clock reminder window follows the REAL time of day on the server, so a video filmed after
  // the start time showed "Time to Clock In" over every scene. Dropped in this browser only.
  await dropClockReminder(context);
  await inEnglish(context);
  if (!phone) await context.addInitScript(CURSOR);
  if (shot.authenticator) await context.addInitScript(TOUCH_GATE);
  if (shot.microphone === "ask") await context.addInitScript(MIC_QUESTION);
  if (shot.clock) await context.addInitScript(clockFrom(shot.clock));
  // No red underline under words the dictionary lacks as a person types.
  await context.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.documentElement.setAttribute("spellcheck", "false")));
  if (shot.env === "sandbox") await context.addInitScript(() => { try { window.localStorage.setItem("praxis.env", "sandbox"); } catch { /* storage unavailable */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  // A built-in reader (Windows Hello, Touch ID, a phone's fingerprint) for a shot about passkeys. It is added
  // before anything loads, because the app asks the browser whether it has one when a page opens.
  let reader = null;
  if (shot.authenticator) {
    reader = await context.newCDPSession(page);
    await reader.send("WebAuthn.enable");
    await reader.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
  }
  // What a shot needs from the database BEFORE anyone signs in (a colleague who has two-step verification on cannot be signed in
  // off camera): `setup` runs after the sign-in, so this is the one that can put such a person back.
  if (shot.ground) await shot.ground();
  if (shot.as) await signIn(page, origin, emailOf(shot.as), password);
  if (shot.start) { await page.goto(origin + shot.start); await settle(page, 700); }
  if (shot.as) await clearOffers(page);

  const s = hands(page, { phone, origin });
  s.password = password;
  s.clearOffers = () => clearOffers(page);
  /** Put a finger on the reader: releases the passkey the screen is waiting for (a shot with `authenticator: true`). */
  s.touch = async () => {
    if (!reader) throw new Error("touch() needs a shot with authenticator: true");
    await page.evaluate(() => window.__touch && window.__touch());
    await settle(page, 700);
  };
  if (shot.setup) await shot.setup(s);
  await sleep(0.6);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const take = { start: 0, end: 0, frames: [], lines: [], routes: [] };
  /** The address on screen, kept when it changes: the screen and its tab (the rest of a query is neither). */
  const sampleRoute = (t) => {
    let where;
    try {
      const url = new URL(page.url());
      // A page the scene drew itself (about:blank) is no screen of the product.
      where = /^https?:$/.test(url.protocol) ? url.pathname + tabQuery(url.search) : null;
    } catch { return; /* @silent:parse a page between addresses has none yet */ }
    const last = take.routes[take.routes.length - 1];
    if (!last || last.path !== where) take.routes.push({ t, path: where });
  };
  // Full-resolution captures, one after another (about 20 a second): Chromium's screencast sends
  // frames at CSS size and ignores the device scale, which would leave the text soft.
  let cdp = await context.newCDPSession(page);
  const vp = phone ? PHONE.viewport : DESKTOP.viewport;
  const scale = phone ? PHONE.deviceScaleFactor : DESKTOP.deviceScaleFactor;
  let n = 0;
  let rolling = !opts.rehearse;
  const camera = (async () => {
    while (rolling) {
      const t0 = now();
      // A page reload (switching to TEST) can leave the capture session talking to the old page, and a
      // call to it never returns: each call is timed, and a failed one opens a new session.
      const img = await within((async () => {
        const view = await cdp.send("Page.getLayoutMetrics").then((m) => m.cssVisualViewport, () => ({ pageX: 0, pageY: 0 }));
        return cdp.send("Page.captureScreenshot", {
          format: "jpeg", quality: 92, optimizeForSpeed: true,
          clip: { x: view.pageX, y: view.pageY, width: vp.width, height: vp.height, scale },
        });
      })(), 6, "the camera").catch(async () => {
        cdp = await context.newCDPSession(page).catch(() => cdp);
        return null;
      });
      if (!img) { await sleep(0.03); continue; }
      const file = String(++n).padStart(5, "0") + ".jpg";
      fs.writeFileSync(path.join(dir, file), Buffer.from(img.data, "base64"));
      const t = (t0 + now()) / 2;
      take.frames.push({ file, t });
      sampleRoute(t);
    }
  })();
  take.start = now();
  sampleRoute(take.start);
  try {
    await sleep(LEAD);
    for (const [i, line] of shot.lines.entries()) {
      if (opts.rehearse) {
        await rehearseLine(line, s, dir);
        continue;
      }
      if (line.before) await line.before(s);
      const at = now();
      take.lines.push({ id: line.id, at });
      await Promise.all([sleep(line.duration), line.do ? line.do(s) : null]);
      if (line.after) await line.after(s);
      const spoken = now() - at;
      await sleep((line.hold || 0) + (i < shot.lines.length - 1 ? GAP : TAIL) - Math.max(0, spoken - line.duration));
    }
  } finally {
    take.end = now();
    rolling = false;
    await camera;
  }
  fs.writeFileSync(path.join(dir, "take.json"), JSON.stringify(take, null, 1));
  await context.close();
  return take;
}

/** One line without its voice: its moves, then one picture. A move that fails is reported with a picture of where it stopped. */
async function rehearseLine(line, s, dir) {
  const snap = (name) => s.page.screenshot({ path: path.join(dir, `${name}.jpg`), type: "jpeg", quality: 70, scale: "css" }).catch(() => null);
  try {
    if (line.before) await line.before(s);
    if (line.do) await line.do(s);
    await sleep(0.5);
    await snap(line.id);
    if (line.after) await line.after(s);
  } catch (err) {
    await snap(`${line.id}-stopped`);
    throw new Error(`${line.id}: ${err.message.split("\n").slice(0, 4).join(" ")}`);
  }
}

/** Film every shot of `plan` that is not a card, or only those in `only` (a Set of shot ids). */
async function film(plan, out, opts) {
  const browser = await browserFor(opts.origin, opts.port);
  try {
    for (const shot of plan.shots) {
      if (shot.kind === "card" || (opts.only && !opts.only.has(shot.id))) continue;
      process.stdout.write(`filming ${shot.id} (${shot.kind}, ${shot.lines.length} lines) ... `);
      // A shot takes about as long as its narration; far longer means it is stuck, and the run stops there.
      const limit = shot.lines.reduce((n, l) => n + l.duration + 2, 0) * 1.6 + 120;
      const own = shot.microphone ? await browserFor(opts.origin, opts.port, opts.rehearse ? FAKE_MICROPHONE : microphoneArgs(shot, opts.audioDir)) : null;
      const dir = path.join(out, opts.rehearse ? "rehearsal" : "shots", shot.id);
      const filming = within(filmShot(own || browser, shot, dir, opts), limit, `shot ${shot.id}`).finally(() => own && own.close());
      if (opts.rehearse) {
        // One shot that stops does not hold the others back: a rehearsal is there to find every one.
        console.warn(await filming.then(() => "ok", (err) => { process.exitCode = 1; return `STOPPED at ${err.message}`; }));
        continue;
      }
      const take = await filming;
      console.warn(`${(take.end - take.start).toFixed(1)}s, ${take.frames.length} frames`);
    }
  } finally {
    await browser.close();
  }
}

module.exports = { film, settle, clearOffers, named, quietApi, clockFrom, microphoneArgs, GAP, LEAD, TAIL };
