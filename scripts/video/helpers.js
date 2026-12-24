"use strict";
/* global document, window, performance, requestAnimationFrame, innerHeight */
/**
 * Moves every scene shares (doc/TRAINING_VIDEOS.md §4.3): finding a window, a field, a button or a
 * heading the way a person reads the screen, pointing softly, touring a row of buttons, and the
 * email a new colleague opens, shown as the product wrote it.
 *
 * Names are matched in any case and exactly, because the screen sets many labels in capitals while
 * the page holds them in sentence case ("Sign in" reads SIGN IN).
 */
const { named } = require("./film");

const button = (s, name, within) => (within || s.page).getByRole("button", { name: named(name) }).first();
const link = (s, name, within) => (within || s.page).getByRole("link", { name: named(name) }).first();
const tab = (s, name) => s.page.getByRole("tab", { name: named(name) }).first();
const heading = (s, name) => s.page.getByRole("heading", { name: named(name) }).first();
/** A window by its name; the last one, so a help popup opened on top never answers for the record. */
const dialog = (s, name) => s.page.getByRole("dialog", { name: named(name) }).last();
const field = (s, label) => s.page.getByLabel(label, { exact: true }).first();
/** Words on the page itself. */
const text = (s, words) => s.page.getByText(words).first();

/** Glide to `loc` when it shows within a few seconds: a line that only points never costs a whole take. */
async function soft(s, loc, wait = 4000) {
  if (await loc.waitFor({ state: "visible", timeout: wait }).then(() => true, () => false)) await s.hover(loc);
}

/**
 * Choose in a list, by the option's words (or a pattern of them): open it, press the option. The lists are
 * the app's own since 24/12/2026, so the choice is in the picture. The client portal's and the console's are
 * still the browser's, which is never in the picture: there the choice is made when the pointer reaches it.
 */
async function choose(s, list, label) {
  await s.hover(list);
  if (await list.evaluate((el) => el.tagName === "SELECT")) await list.selectOption({ label });
  else {
    await s.click(list);
    // An option may carry a second line ("Salaries in XAF"), which is part of its name.
    await s.click(s.page.getByRole("option").filter({ has: s.page.getByText(label, { exact: true }) }).first());
  }
  await s.wait(0.4);
}

/** Point at each of `locs` in turn, pausing on each. */
async function tour(s, locs, pause = 0.5) {
  for (const loc of locs) {
    await soft(s, loc);
    await s.wait(pause);
  }
}

/**
 * The invitation, as a mail window around the product's own message: the subject and the address it
 * was sent to are the real ones; the body is the HTML the product wrote, untouched, so its button
 * is the real link. `mail` is { to, subject, html } from ground.invite().
 */
function mailPage(mail) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(mail.html);
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(mail.subject)}</title></head>
<body style="margin:0;background:#e9eef5;font-family:'Public Sans',system-ui,sans-serif">
<div style="max-width:860px;margin:44px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 10px 40px rgba(16,30,52,.14)">
  <div style="padding:20px 28px;border-bottom:1px solid #e3e8ef">
    <div style="font-size:21px;font-weight:700;color:#101e34">${esc(mail.subject)}</div>
    <div style="margin-top:6px;font-size:14px;color:#5a6b85">To: ${esc(mail.to)}</div>
  </div>
  <div style="background:#f3f6fb;padding:8px 0 24px">${body ? body[1] : mail.html}</div>
</div></body></html>`;
}

/**
 * Scroll `loc` into view the way a person's wheel would: the nearest container that scrolls (most screens
 * scroll inside the shell, not the window, §6.22) eases there in about `ms`. A smooth `scrollIntoView` was cut
 * short by the next move and left the card it aimed at below the picture; this one always lands, and is still
 * a glide rather than a jump. `block` is where it ends up: "start", "center" or "end".
 */
async function bring(s, loc, block = "center", ms = 650) {
  await loc.waitFor({ state: "attached", timeout: 15000 });
  await loc.evaluate(async (el, [where, D]) => {
    const scrolls = (n) => n.scrollHeight > n.clientHeight + 2 && /(auto|scroll)/.test(window.getComputedStyle(n).overflowY);
    const chain = [];
    for (let n = el.parentElement; n; n = n.parentElement) if (scrolls(n)) chain.push(n);
    chain.push(document.scrollingElement);
    const glideTo = (sc, to) => new Promise((done) => {
      const from = sc.scrollTop;
      const was = sc.style.scrollBehavior;
      sc.style.scrollBehavior = "auto";
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / D);
        sc.scrollTop = from + (to - from) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
        if (k < 1) requestAnimationFrame(step); else { sc.style.scrollBehavior = was; done(); }
      };
      requestAnimationFrame(step);
    });
    // Innermost first, then outward: a side panel scrolls inside the shell, and an element centred in the
    // panel can still sit below the window when the panel runs past it.
    for (const [i, sc] of chain.entries()) {
      const box = sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect();
      const top = Math.max(0, box.top);
      const bottom = Math.min(innerHeight, box.bottom);
      const r = el.getBoundingClientRect();
      if (i > 0 && r.top >= top + 8 && r.bottom <= bottom - 8) continue;
      const want = where === "start" ? top + 16 : where === "end" ? bottom - r.height - 16 : top + (bottom - top - r.height) / 2;
      const to = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, sc.scrollTop + r.top - want));
      if (Math.abs(to - sc.scrollTop) > 1) await glideTo(sc, to);
    }
  }, [block, ms]);
  await s.wait(0.25);
}

module.exports = { button, link, tab, heading, dialog, field, text, soft, choose, tour, bring, mailPage };
