/**
 * Print a certified copy: our pages, with other people's emails inside them.
 *
 * ── WHY AN EMAIL IS NOT SIMPLY PASTED INTO THE PAGE ─────────────────────────
 *
 * An email is HTML and CSS written by a stranger. Pasted in, its style sheet
 * would apply to the whole document: a sender could hide the line that says
 * their signature does not match, or draw a second heading over ours. The
 * reading pane keeps it in a sandboxed frame; a frame does not print across
 * pages. So each email is mounted in its own shadow tree, inside a box it
 * cannot paint outside of:
 *
 *   · its CSS reaches only its own content, and is read by the browser's own
 *     parser first: only ordinary rules are kept, never `@page`, `@import`,
 *     `@font-face` or a rule that reaches for the box itself (`:host`);
 *   · the box clips what is drawn outside it, and is the frame of reference
 *     for anything `position: fixed`;
 *   · the page may load nothing at all: not a picture, not a font. A sender
 *     would learn from it that their email was printed, and the picture may
 *     not be the one that was there when the email arrived.
 *
 * An email wider than the paper is scaled down whole, never cut.
 */
"use strict";

const pdf = require("../../../services/pdf.service");
const { withPage } = require("../../../services/print-browser");

/** A hundred long emails take a while to lay out. */
const DEADLINE_MS = 3 * 60 * 1000;
/** 182 mm of A4 between 14 mm margins, at 96 px to the inch. */
const PAGE_WIDTH_PX = 688;

/** The document's own rule about loading: its fonts and the pictures it carries, nothing else. */
const POLICY = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'";

/* global document, CSSStyleSheet, getComputedStyle -- this function runs in the page, not in Node */
function mount(bodies) {
  // The scoped twin of what mail expects of a page: its own `body`.
  const own = (selector) => selector.replace(/(^|[\s,>+~(])(?:html|body)(?![\w-])/gi, "$1[data-email-body]");
  const kept = (rules) => Array.from(rules, (rule) => {
    const kind = rule.constructor.name;
    if (kind === "CSSStyleRule") return /:host|::slotted|::part/i.test(rule.selectorText) ? "" : `${own(rule.selectorText)}{${rule.style.cssText}}`;
    if (kind === "CSSMediaRule") return `@media ${rule.conditionText}{${kept(rule.cssRules)}}`;
    if (kind === "CSSSupportsRule") return `@supports ${rule.conditionText}{${kept(rule.cssRules)}}`;
    return "";
  }).join("\n");

  for (const slot of document.querySelectorAll("[data-mail]")) {
    const n = slot.getAttribute("data-mail");
    const { html, notice } = bodies[n] || { html: "" };
    const holder = document.createElement("template");
    holder.innerHTML = html;
    const content = holder.content;

    let css = "";
    for (const el of content.querySelectorAll("style")) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(el.textContent);
      css += kept(sheet.cssRules);
      el.remove();
    }

    // A picture kept on somebody else's server is not in the email: an empty
    // box says so. One a few pixels wide is a tracker, or a spacer.
    let left = 0;
    for (const img of content.querySelectorAll("img")) {
      if (/^data:image\//i.test(img.getAttribute("src") || "")) continue;
      const size = (name) => parseInt(img.getAttribute(name) || img.style[name] || "", 10);
      if (size("width") <= 4 || size("height") <= 4) {
        img.remove();
        continue;
      }
      left += 1;
      const box = document.createElement("span");
      box.className = "px-missing";
      box.textContent = [notice, img.getAttribute("alt")].filter(Boolean).join(": ");
      img.replaceWith(box);
    }
    for (const el of content.querySelectorAll("[srcset]")) el.removeAttribute("srcset");
    const note = document.querySelector(`[data-pictures="${n}"]`);
    if (note && left) note.querySelector("span").textContent = note.dataset[left === 1 ? "one" : "many"].replace("{n}", String(left));
    else if (note) note.remove();

    const root = slot.attachShadow({ mode: "closed" });
    const base = document.createElement("style");
    // Ours first, so the email's own rules win over them. The frame they
    // cannot reach is the slot itself, styled by the document.
    base.textContent = `
      [data-email-body]{margin:0}
      img{max-width:100%;break-inside:avoid}
      pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0}
      .px-missing{display:inline-block;max-width:100%;border:1px dashed #9AA6B6;color:#5B6B82;font:11px/1.4 sans-serif;padding:3px 6px}
      ${css}`;
    const wrap = document.createElement("div");
    if (!content.querySelector("[data-email-body]")) wrap.setAttribute("data-email-body", "");
    wrap.append(content);
    root.append(base, wrap);

    const room = slot.clientWidth;
    const wide = Math.max(wrap.scrollWidth, ...Array.from(wrap.querySelectorAll("table,img,div,pre"), (el) => el.scrollWidth));
    if (room && wide > room + 1) slot.style.zoom = String(Math.max(0.35, room / wide));
  }
}

/** Fonts laid out and every picture decoded, the ones inside the emails included. */
async function settle() {
  document.body.getBoundingClientRect();
  await document.fonts.ready;
  await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => null)));
}

/**
 * @param {string} html      the document, with `<div data-mail="1">` where each email goes
 * @param {Record<string, { html: string, notice: string }>} bodies  the emails, already sanitised
 * @param {{ signal?: AbortSignal|null }} [options]
 * @returns {Promise<{ buffer: Buffer, pages: number }>}
 */
async function printCopy(html, bodies, { signal = null } = {}) {
  const doc = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${POLICY}">`);
  return withPage(async (page) => {
    await page.route("**/*", (route) => route.abort());
    await page.setViewportSize({ width: PAGE_WIDTH_PX, height: 1000 });
    await page.emulateMedia({ media: "print" });
    await page.setContent(doc, { waitUntil: "load" });
    await page.evaluate(mount, bodies);
    await page.evaluate(settle);
    // Buffer.from: see pdf.service.renderHtml.
    const buffer = Buffer.from(await page.pdf({
      format: "A4", printBackground: true, ...pdf.pageFooterOptions(html),
    }));
    return { buffer, pages: pdf.pdfPageCount(buffer) };
  }, { signal, deadlineMs: DEADLINE_MS });
}

module.exports = { printCopy, mount, POLICY };
