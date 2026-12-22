/**
 * The one frame every system email wears (password reset, account invitation,
 * sign-in code, notification).
 *
 * WHY THIS EXISTS
 *
 * Five templates each carried their own copy of a 520px card. On a desktop or a
 * laptop that is a postage stamp in the middle of a very wide grey page, with
 * 13px grey text under it, and the signature appended below as a separate block
 * pinned to the LEFT edge of the page, so the card and the signature did not
 * line up with each other at all. Mobile hid all of it because everything is
 * narrow there. Desktop is where people read these.
 *
 * WHAT IT DOES
 *
 *   - one 600px column, centred, on every desktop client (Gmail, Outlook,
 *     Apple Mail, Thunderbird), and full width on a phone;
 *   - tables, not flexbox or grid: Outlook for Windows renders with Word's
 *     engine and ignores both. The button is a table cell for the same reason,
 *     so its colour survives where `display:inline-block` padding does not;
 *   - 16px body text, 26px heading, and colours that clear WCAG AA. The old grey
 *     (#84a0b0) was 2.7:1 on white and the old white-on-orange button 2.6:1;
 *   - the signature is placed INSIDE that column, under the card, by a slot
 *     (`SIGNATURE_SLOT`) that `signature.html.js` fills. Without the slot it
 *     falls back to the end of the body, exactly as before.
 *
 * FONTS. Roboto and Noto Sans only, over a generic keyword. Email cannot embed a
 * webfont (Outlook and most desktop clients strip @font-face), so naming the
 * library faces is the most this surface can honestly do. `scripts/check-fonts.mjs`
 * is the gate.
 *
 * Every string passed in is plain text and is escaped here. The templates this
 * replaces interpolated names and tenant names raw.
 */
"use strict";

/** Where `signature.html.js` puts the signature, if the message has one. */
const SIGNATURE_SLOT = "<!--signature-slot-->";
/** What the slot's cell leaves a signature: the 600px column less its two 4px edges. */
const SIGNATURE_WIDTH = 592;

const FONT = "Roboto,'Noto Sans',sans-serif";
const MONO = "'JetBrains Mono',monospace";

const C = {
  page: "#eef2f7",
  card: "#ffffff",
  rule: "#dde4ee",
  ink: "#101e34",
  body: "#34465f",
  quiet: "#5b6b82",
  link: "#0b6aa8",
  accent: "#F5821F",
  well: "#f3f6fb",
};

function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** One paragraph; a line break typed in it stays one. */
const para = (text, { size = 16, color = C.body, after = 16 } = {}) =>
  `<p style="margin:0 0 ${after}px;font-family:${FONT};font-size:${size}px;line-height:1.6;color:${color}">${esc(text).replace(/\r?\n/g, "<br>")}</p>`;

/* ── the company's look (owner decision D7, audit X-01) ──────────────────── */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const rgbOf = (hex) => {
  let h = String(hex).slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lum = (hex) => {
  const [r, g, b] = rgbOf(hex).map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/**
 * `brand` is either a plain name (the old shape) or the company's look from
 * services/mail-brand.js: { name, primary, onPrimary, logo }. The button label
 * is the tenant's own foreground when it reads on the fill, else whichever of
 * ink and white reads better: a navy primary with ink on it is unreadable.
 */
function look(brand) {
  const b = brand && typeof brand === "object" ? brand : { name: brand };
  const accent = HEX.test(String(b.primary || "")) ? b.primary : C.accent;
  const own = HEX.test(String(b.onPrimary || "")) ? b.onPrimary : null;
  const label = own && ratio(own, accent) >= 4.5 ? own : ratio(C.ink, accent) >= ratio("#ffffff", accent) ? C.ink : "#ffffff";
  return {
    name: String(b.name || "Praxis LS"),
    accent,
    label,
    logo: typeof b.logo === "string" && /^https:\/\//.test(b.logo) ? b.logo : null,
  };
}

function button({ href, label }, l = look(null)) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px">
        <tr><td bgcolor="${l.accent}" style="background:${l.accent};border-radius:10px">
          <a href="${esc(href)}" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:16px;font-weight:700;line-height:1.2;color:${l.label};text-decoration:none;border-radius:10px">${esc(label)}</a>
        </td></tr>
      </table>`;
}

function codeBox(code) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px">
        <tr><td style="background:${C.well};border:1px solid ${C.rule};border-radius:10px;padding:18px 28px;font-family:${MONO};font-size:34px;line-height:1;font-weight:700;letter-spacing:8px;color:${C.ink}">${esc(code)}</td></tr>
      </table>`;
}

/**
 * A few labelled facts in a quiet well: what a message is about, at a glance.
 * A two-column table, because a definition list loses its layout in Outlook.
 */
function factsBox(facts) {
  const rows = facts
    .map(
      (f, i) => `<tr>
            <td valign="top" style="padding:${i ? 8 : 0}px 16px 0 0;font-family:${FONT};font-size:14px;line-height:1.5;color:${C.quiet};white-space:nowrap">${esc(f.label)}</td>
            <td valign="top" style="padding:${i ? 8 : 0}px 0 0;font-family:${FONT};font-size:15px;line-height:1.5;font-weight:600;color:${C.ink}">${esc(f.value)}</td>
          </tr>`,
    )
    .join("\n          ");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px">
        <tr><td style="background:${C.well};border:1px solid ${C.rule};border-radius:10px;padding:18px 20px">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          ${rows}
          </table>
        </td></tr>
      </table>`;
}

/**
 * A numbered list under a small heading: the questions a questionnaire asks.
 * The number is a table cell of its own, not an <ol>, so a long line wraps
 * under its own words and not under the number, in every client.
 */
function numberedList({ title = "", items = [] }) {
  const rows = items
    .map(
      (t, i) => `<tr>
            <td valign="top" width="28" style="padding:0 0 12px;font-family:${FONT};font-size:15px;line-height:1.5;font-weight:700;color:${C.quiet}">${i + 1}.</td>
            <td valign="top" style="padding:0 0 12px;font-family:${FONT};font-size:15px;line-height:1.5;color:${C.body}">${esc(t)}</td>
          </tr>`,
    )
    .join("\n          ");
  return `${title ? `<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:1.4;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.quiet}">${esc(title)}</p>` : ""}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">
          ${rows}
      </table>`;
}

function linkFallback(href, intro) {
  return `<p style="margin:0 0 6px;font-family:${FONT};font-size:14px;line-height:1.5;color:${C.quiet}">${esc(intro)}</p>
      <p style="margin:0 0 4px;font-family:${FONT};font-size:14px;line-height:1.5;word-break:break-all"><a href="${esc(href)}" style="color:${C.link};text-decoration:underline">${esc(href)}</a></p>`;
}

/**
 * @param {object} o
 * @param {string|{name:string,primary?:string|null,onPrimary?:string|null,logo?:string|null}} o.brand
 *        who the mail is from: a name, or the company's look (services/mail-brand.js),
 *        whose logo heads the mail and whose primary colours the rule and button
 * @param {string} o.heading
 * @param {string} [o.preheader]  the grey preview line an inbox shows beside the subject
 * @param {string[]} [o.lead]     paragraphs above the action
 * @param {{label:string,value:string}[]} [o.facts]  labelled facts in a quiet well, under the lead
 * @param {{title?:string,items:string[]}} [o.list]   a numbered list under the facts
 * @param {string} [o.code]       a one-time code, shown large
 * @param {{href:string,label:string}} [o.action]
 * @param {string} [o.linkIntro]  the words above the pasted link under the button
 * @param {string[]} [o.notes]    small print under a rule
 * @param {string} [o.footer]     one line under the whole card
 * @param {"en"|"fr"} [o.lang]    the language the mail is written in
 */
function systemMailHtml({ brand, heading, preheader = "", lead = [], facts = [], list = null, code = "", action = null, linkIntro = "", notes = [], footer = "", lang = "en" }) {
  const l = look(brand);
  const head = l.logo
    ? `<img src="${esc(l.logo)}" alt="${esc(l.name)}" height="32" style="display:block;height:32px;max-width:200px;border:0">`
    : esc(l.name);
  const rows = [
    `<h1 style="margin:0 0 20px;font-family:${FONT};font-size:26px;line-height:1.25;font-weight:700;color:${C.ink}">${esc(heading)}</h1>`,
    ...lead.map((t, i) => para(t, { after: i === lead.length - 1 ? 24 : 16 })),
    facts && facts.length ? factsBox(facts) : "",
    list && list.items && list.items.length ? numberedList(list) : "",
    code ? codeBox(code) : "",
    action ? button(action, l) : "",
    action && linkIntro ? linkFallback(action.href, linkIntro) : "",
  ].filter(Boolean);

  const small = notes.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr><td style="border-top:1px solid ${C.rule};padding-top:20px">
        ${notes.map((t, i) => para(t, { size: 14, color: C.quiet, after: i === notes.length - 1 ? 0 : 10 })).join("\n        ")}
      </td></tr></table>`
    : "";

  return `<!doctype html>
<html lang="${lang === "fr" ? "fr" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<title>${esc(heading)}</title>
<style>
  @media only screen and (max-width:640px){
    .sm-pad{padding:28px 22px !important}
    .sm-outer{padding:16px 8px !important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};font-family:${FONT};color:${C.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.page}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}">
  <tr><td align="center" class="sm-outer" style="padding:40px 16px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
      <tr><td style="padding:0 4px 14px;font-family:${FONT};font-size:12px;line-height:1.4;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.quiet}">${head}</td></tr>
      <tr><td class="sm-pad" style="background:${C.card};border:1px solid ${C.rule};border-top:4px solid ${l.accent};border-radius:12px;padding:40px 44px">
      ${rows.join("\n      ")}
      ${small}
      </td></tr>
      <tr><td style="padding:20px 4px 0">${SIGNATURE_SLOT}</td></tr>
      ${footer ? `<tr><td style="padding:20px 4px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.quiet}">${esc(footer)}</td></tr>` : ""}
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

/**
 * The same message for a client that shows no HTML, and for the inboxes that
 * judge a mail by its plain half: what `systemMailHtml` says, in its order.
 */
function systemMailText({ heading, lead = [], facts = [], list = null, code = "", action = null, notes = [], footer = "", lang = "en" }) {
  const some = (v) => v !== null && v !== undefined && String(v) !== "";
  const says = lang === "fr" ? "\u00a0: " : ": ";
  return [
    heading,
    ...lead,
    (facts || []).map((f) => `${f.label}${says}${f.value}`).join("\n"),
    list && list.items && list.items.length ? [list.title, ...list.items.map((t, i) => `${i + 1}. ${t}`)].filter(some).join("\n") : "",
    code,
    action && action.href ? `${action.label}${says}${action.href}` : "",
    ...notes,
    footer,
  ].filter(some).join("\n\n");
}

module.exports = { systemMailHtml, systemMailText, SIGNATURE_SLOT, SIGNATURE_WIDTH, esc, look };
