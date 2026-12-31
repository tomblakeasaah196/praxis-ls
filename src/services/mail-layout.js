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
 * THE LETTERHEAD (owner, 23/12/2026)
 *
 * The first frame put the company's logo outside the card, small, on the grey
 * page, above a card whose thick top border curled round its corners: the logo
 * "just hanging on the top left". Now the mail is one sheet of paper:
 *
 *   - a thin strip in the company's colour along the top edge;
 *   - the letterhead: the logo on the left, on the same line as the text below
 *     it, and the record's reference on the right, over a hairline;
 *   - the headline, one or two sentences, then the one thing the mail is about
 *     drawn large (`hero`: a route, an amount, a message, a day);
 *   - the facts, one row each, then one button as wide as the sheet;
 *   - under the sheet, why the reader got it and where to change that.
 *
 * It works with any logo and any colour, because the logo always sits on white
 * and the colour is only ever a strip, an accent and the button.
 *
 * WHAT IT DOES
 *
 *   - one 600px column, centred, on every desktop client (Gmail, Outlook,
 *     Apple Mail, Thunderbird), and full width on a phone. The phone's spacing
 *     is the inline one and the media query WIDENS it: the Gmail app strips
 *     <style> for some accounts, and a phone is where that happens;
 *   - tables, not flexbox or grid: Outlook for Windows renders with Word's
 *     engine and ignores both. The button is a table cell for the same reason,
 *     so its colour survives where `display:inline-block` padding does not;
 *   - 16px body text, 26px heading, and colours that clear WCAG AA. The old grey
 *     (#84a0b0) was 2.7:1 on white and the old white-on-orange button 2.6:1;
 *   - the logo's `alt` is styled as the company's name: many inboxes hold
 *     pictures back until asked, and the letterhead must still read as one;
 *   - the signature is placed INSIDE that column, under the sheet, by a slot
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
  page: "#edf1f6",
  card: "#ffffff",
  rule: "#dde4ee",
  ink: "#101e34",
  body: "#34465f",
  quiet: "#5b6b82",
  link: "#0b6aa8",
  accent: "#F5821F",
  well: "#f5f8fc",
  outline: "#c6d1e0",
};

function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** What a person typed, as they typed it: the empty lines at either end go, everything between stays. */
const typedText = (text) =>
  String(text ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").replace(/^\n+|\n+$/g, "");

/**
 * The same words as paragraphs. AN EMPTY LINE TYPED STAYS AN EMPTY LINE
 * (MAI-39), drawn as the Mail composer draws one: a paragraph of its own with
 * nothing in it. Lines typed one under the other are one paragraph. Escaped
 * here; `style` is what each paragraph wears, `after` the space under the last.
 */
function typedHtml(text, { style = "", after = 0 } = {}) {
  const blocks = [];
  for (const line of typedText(text).split("\n")) {
    const last = blocks[blocks.length - 1];
    if (!line) blocks.push(null);
    else if (last) last.push(line);
    else blocks.push([line]);
  }
  return blocks
    .map((b, i) => `<p style="margin:0 0 ${i === blocks.length - 1 ? after : 0}px${style ? `;${style}` : ""}">${b ? b.map(esc).join("<br>") : "&nbsp;"}</p>`)
    .join("");
}

/** One paragraph, or the several a person typed. */
const para = (text, { size = 16, color = C.body, after = 16 } = {}) =>
  typedHtml(text, { after, style: `font-family:${FONT};font-size:${size}px;line-height:1.6;color:${color}` });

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

/** A layout table. Every one is `presentation`, so a screen reader reads the words and not a grid. */
const table = (rows, { width = "100%", style = "" } = {}) =>
  `<table role="presentation" width="${width}" cellpadding="0" cellspacing="0" border="0"${style ? ` style="${style}"` : ""}>${rows}</table>`;

/** The inline type every piece of text carries: a client that drops <style> keeps it. */
const type = (size, line, color, extra = "") => `font-family:${FONT};font-size:${size}px;line-height:${line}px;color:${color}${extra ? `;${extra}` : ""}`;

/** A cell that is only colour: Outlook gives an empty cell the height of a line of text unless told otherwise. */
const NOTHING = "font-size:0;line-height:0";

/** The one thing to do. As wide as the sheet, so a thumb finds it without aiming. */
function button({ href, label }, l = look(null)) {
  return table(
    `<tr><td bgcolor="${l.accent}" align="center" style="background:${l.accent};border-radius:10px">
          <a href="${esc(href)}" style="display:block;padding:16px 24px;${type(17, 22, l.label, "font-weight:700;text-decoration:none;border-radius:10px")}">${esc(label)}</a>
        </td></tr>`,
    { style: "margin:4px 0 14px" },
  );
}

/** What else the reader may want to do, side by side and quieter: call them, write to them. */
function secondaryRow(actions) {
  const cells = actions.slice(0, 2).map(
    (a, i) =>
      `${i ? `<td width="12" style="width:12px;${NOTHING}">&nbsp;</td>` : ""}<td align="center" style="border:1px solid ${C.outline};border-radius:10px"><a href="${esc(a.href)}" style="display:block;padding:12px 8px;${type(15, 20, C.ink, "font-weight:600;text-decoration:none")}">${esc(a.label)}</a></td>`,
  );
  return table(`<tr>${cells.join("")}</tr>`, { style: "margin:0 0 14px;table-layout:fixed" });
}

function codeBox(code) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px">
        <tr><td style="background:${C.well};border:1px solid ${C.rule};border-radius:12px;padding:18px 28px;font-family:${MONO};font-size:34px;line-height:1;font-weight:700;letter-spacing:8px;color:${C.ink}">${esc(code)}</td></tr>
      </table>`;
}

/* ── the hero: the one thing the mail is about, drawn large ───────────────── */

/** A quiet panel the hero sits in. */
const well = (inner, padding = "20px") => table(
  `<tr><td bgcolor="${C.well}" style="background:${C.well};border-radius:12px;padding:${padding}">${inner}</td></tr>`,
  { style: "margin:0 0 20px" },
);
const underRule = (text) =>
  `<div style="margin-top:16px;padding-top:14px;border-top:1px solid ${C.rule};${type(15, 22, C.body)}">${esc(text)}</div>`;

const HEROES = {
  /** Two ends joined by a line in the company's colour, the way a boarding pass draws a journey. */
  route: ({ from = {}, to = {}, note = "" }, l) => {
    const dot = (fill) => `<td width="16" style="width:16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="8" height="8" bgcolor="${fill}" style="width:8px;height:8px;border-radius:8px;border:4px solid ${l.accent};background:${fill};${NOTHING}">&nbsp;</td></tr></table></td>`;
    const line = `<td>${table(`<tr><td height="3" bgcolor="${l.accent}" style="height:3px;background:${l.accent};${NOTHING}">&nbsp;</td></tr>`)}</td>`;
    const end = (s, side) => `<td width="50%" valign="top" align="${side}" style="padding:12px ${side === "left" ? "8px 0 0" : "0 0 8px"}">${s.label ? `<div style="${type(13, 18, C.quiet)}">${esc(s.label)}</div>` : ""}<div style="${type(19, 25, C.ink, "font-weight:700")}">${esc(s.place)}</div>${s.sub ? `<div style="${type(14, 20, C.quiet)}">${esc(s.sub)}</div>` : ""}</td>`;
    return well(`${table(`<tr>${dot(C.card)}${line}${dot(l.accent)}</tr>`)}${table(`<tr>${end(from, "left")}${end(to, "right")}</tr>`)}${note ? underRule(note) : ""}`, "20px 20px 18px");
  },
  /** A figure. */
  amount: ({ label = "", value, note = "" }) =>
    well(`${label ? `<div style="${type(13, 18, C.quiet)}">${esc(label)}</div>` : ""}<div style="${type(32, 40, C.ink, "font-weight:700;letter-spacing:-0.5px")}">${esc(value)}</div>${note ? `<div style="${type(15, 22, C.body, "padding-top:4px")}">${esc(note)}</div>` : ""}`, "18px 20px"),
  /** What somebody wrote, in their words. */
  quote: ({ text, by = "" }, l) => table(
    `<tr><td width="4" bgcolor="${l.accent}" style="width:4px;background:${l.accent};border-radius:2px 0 0 2px;${NOTHING}">&nbsp;</td><td bgcolor="${C.well}" style="background:${C.well};border-radius:0 12px 12px 0;padding:18px 20px"><div style="${type(18, 27, C.ink)}">${esc(text).replace(/\r?\n/g, "<br>")}</div>${by ? `<div style="${type(14, 20, C.quiet, "padding-top:6px")}">${esc(by)}</div>` : ""}</td></tr>`,
    { style: "margin:0 0 20px" },
  ),
  /** A day: the tile off a wall calendar, with the hours and the place beside it. */
  when: ({ day, month, title, note = "" }, l) => well(table(
    `<tr><td width="64" valign="top" style="width:64px"><table role="presentation" width="64" cellpadding="0" cellspacing="0" border="0" style="width:64px"><tr><td align="center" bgcolor="${l.accent}" style="background:${l.accent};border-radius:10px 10px 0 0;padding:5px 0;${type(12, 16, l.label, "font-weight:700")}">${esc(month)}</td></tr><tr><td align="center" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.rule};border-top:0;border-radius:0 0 10px 10px;padding:6px 0 8px;${type(26, 32, C.ink, "font-weight:700")}">${esc(day)}</td></tr></table></td><td valign="middle" style="padding:0 0 0 18px"><div style="${type(19, 26, C.ink, "font-weight:700")}">${esc(title)}</div>${note ? `<div style="${type(15, 22, C.body, "padding-top:2px")}">${esc(note)}</div>` : ""}</td></tr>`,
  ), "18px 20px"),
};

/** The hero, or nothing: a hero whose one essential value is missing is left out, never drawn half empty. */
function heroBox(hero, l) {
  if (!hero || !Object.prototype.hasOwnProperty.call(HEROES, hero.kind)) return "";
  if (hero.kind === "route" && !(hero.from && hero.from.place && hero.to && hero.to.place)) return "";
  if (hero.kind === "amount" && !hero.value) return "";
  if (hero.kind === "quote" && !hero.text) return "";
  if (hero.kind === "when" && !(hero.day && hero.title)) return "";
  return HEROES[hero.kind](hero, l);
}

/**
 * Labelled facts, one row each between hairlines: what a message is about, at a
 * glance. A two-column table, because a definition list loses its layout in
 * Outlook. A fact may be a link (`href`): a phone number, an address, a file.
 */
function factsBox(facts) {
  const rows = facts
    .map((f, i) => {
      const line = i ? `border-top:1px solid ${C.rule};` : "";
      const value = f.href
        ? `<a href="${esc(f.href)}" style="color:${C.link};text-decoration:none">${esc(f.value)}</a>`
        : esc(f.value).replace(/\r?\n/g, "<br>");
      return `<tr>
            <td valign="top" width="34%" style="${line}padding:11px 12px 11px 0;${type(14, 21, C.quiet)}">${esc(f.label)}</td>
            <td valign="top" style="${line}padding:11px 0;${type(15, 21, C.ink, "font-weight:500;word-break:break-word")}">${value}</td>
          </tr>`;
    })
    .join("\n          ");
  return table(rows, { style: "margin:0 0 20px" });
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
            <td valign="top" width="28" style="padding:0 0 12px;${type(15, 23, C.quiet, "font-weight:700")}">${i + 1}.</td>
            <td valign="top" style="padding:0 0 12px;${type(15, 23, C.body)}">${esc(t)}</td>
          </tr>`,
    )
    .join("\n          ");
  return `${title ? `<p style="margin:0 0 12px;${type(16, 24, C.ink, "font-weight:700")}">${esc(title)}</p>` : ""}
      ${table(rows, { style: "margin:0 0 12px" })}`;
}

/**
 * A list of things, one row each between hairlines: the roles a job alert
 * tells of, the files a message came with, the updates a client is sent. Each
 * has its own words, a quieter line under them, and its own way in.
 */
function entriesBox({ title = "", items = [], more = "" }) {
  const rows = items
    .map((e, i) => {
      const line = i || title ? `border-top:1px solid ${C.rule};` : "";
      // The title is the link when nothing under it is, and then it looks like one.
      const name = e.href
        ? `<a href="${esc(e.href)}" style="${e.cta ? `color:${C.ink};text-decoration:none` : `color:${C.link};text-decoration:underline`}">${esc(e.title)}</a>`
        : esc(e.title);
      return `<tr><td style="${line}padding:13px 0">
            <div style="${type(16, 24, C.ink, `font-weight:${e.note || e.href ? 700 : 500}`)}">${name}</div>${e.note ? `
            <div style="${type(14, 21, C.quiet, "padding-top:2px")}">${esc(e.note).replace(/\r?\n/g, "<br>")}</div>` : ""}${e.href && e.cta ? `
            <div style="${type(15, 22, C.link, "padding-top:6px;font-weight:600")}"><a href="${esc(e.href)}" style="color:${C.link};text-decoration:underline">${esc(e.cta)}</a></div>` : ""}
          </td></tr>`;
    })
    .join("\n          ");
  return `${title ? `<p style="margin:0 0 10px;${type(16, 24, C.ink, "font-weight:700")}">${esc(title)}</p>` : ""}
      ${table(rows, { style: `margin:0 0 ${more ? 4 : 20}px` })}${more ? `
      <p style="margin:0 0 20px;${type(14, 21, C.quiet)}">${esc(more)}</p>` : ""}`;
}

/**
 * Words that are already HTML, in the sheet's own type: a template a tenant
 * wrote in the rich editor. The caller sanitised it; nothing else may come in
 * this way. The type sits on the cell because its <p>s carry none of their own.
 */
const richBox = (html) => table(`<tr><td style="${type(16, 26, C.body)}">${html}</td></tr>`, { style: "margin:0 0 8px" });

function linkFallback(href, intro) {
  return `<p style="margin:10px 0 4px;${type(14, 21, C.quiet)}">${esc(intro)}</p>
      <p style="margin:0 0 4px;${type(14, 21, C.link, "word-break:break-all")}"><a href="${esc(href)}" style="color:${C.link};text-decoration:underline">${esc(href)}</a></p>`;
}

/** The logo on the left, the reference on the right, over a hairline. */
function letterhead(l, reference) {
  const mark = l.logo
    // Both maxima, no fixed side: a wide logo stops at 220px and a tall one at
    // 44px, neither stretched. `height` alone is what Outlook reads.
    ? `<img src="${esc(l.logo)}" alt="${esc(l.name)}" height="44" style="display:block;border:0;outline:none;width:auto;height:auto;max-width:220px;max-height:44px;${type(19, 24, C.ink, "font-weight:700")}">`
    : esc(l.name);
  return `<tr><td class="lg-pad" style="padding:20px 24px 18px;border-bottom:1px solid ${C.rule}">${table(
    `<tr><td valign="middle" align="left" style="${type(19, 24, C.ink, "font-weight:700")}">${mark}</td>${reference ? `<td valign="middle" align="right" style="padding-left:16px;${type(14, 20, C.quiet)}">${esc(reference)}</td>` : ""}</tr>`,
  )}</td></tr>`;
}

/**
 * @param {object} o
 * @param {string|{name:string,primary?:string|null,onPrimary?:string|null,logo?:string|null}} o.brand
 *        who the mail is from: a name, or the company's look (services/mail-brand.js),
 *        whose logo heads the mail and whose primary colours the strip and button
 * @param {string} o.heading
 * @param {string} [o.reference]  the record's own number, on the letterhead
 * @param {string} [o.preheader]  the grey preview line an inbox shows beside the subject
 * @param {string[]} [o.lead]     paragraphs above the action
 * @param {object} [o.hero]       the one thing it is about, drawn large: `{kind:"route",from,to,note}`,
 *        `{kind:"amount",label,value,note}`, `{kind:"quote",text,by}` or `{kind:"when",day,month,title,note}`
 * @param {{label:string,value:string,href?:string}[]} [o.facts]  labelled facts, under the hero
 * @param {{title?:string,items:string[]}} [o.list]   a numbered list under the facts
 * @param {{title?:string,items:{title:string,note?:string,href?:string,cta?:string}[],more?:string}} [o.entries]
 *        a list of things, each with a quieter line and its own link
 * @param {string} [o.rich]       words that are already sanitised HTML (a template from the rich editor):
 *        the one thing here that is NOT escaped, so never anything a visitor typed
 * @param {string} [o.code]       a one-time code, shown large
 * @param {{href:string,label:string}} [o.action]
 * @param {{href:string,label:string}[]} [o.secondary]  up to two quieter actions under it
 * @param {string} [o.linkIntro]  the words above the pasted link under the button
 * @param {string[]} [o.notes]    small print under a rule
 * @param {string} [o.footer]     one line under the whole sheet
 * @param {{href:string,label:string}} [o.footerLink]  a link that ends that line
 * @param {"en"|"fr"|"de"} [o.lang]  the language the mail is written in
 */
function systemMailHtml({
  brand, heading, reference = "", preheader = "", lead = [], rich = "", hero = null, facts = [], list = null, entries = null, code = "",
  action = null, secondary = [], linkIntro = "", notes = [], footer = "", footerLink = null, lang = "en",
}) {
  const l = look(brand);
  const others = (secondary || []).filter((a) => a && a.href && a.label);
  const rows = [
    `<h1 style="margin:0 0 ${lead.length ? 10 : 20}px;${type(26, 33, C.ink, "font-weight:700;letter-spacing:-0.3px")}">${esc(heading)}</h1>`,
    ...lead.map((t, i) => para(t, { after: i === lead.length - 1 ? 22 : 14 })),
    rich ? richBox(rich) : "",
    heroBox(hero, l),
    facts && facts.length ? factsBox(facts) : "",
    list && list.items && list.items.length ? numberedList(list) : "",
    entries && entries.items && entries.items.length ? entriesBox(entries) : "",
    code ? codeBox(code) : "",
    action ? button(action, l) : "",
    others.length ? secondaryRow(others) : "",
    action && linkIntro ? linkFallback(action.href, linkIntro) : "",
  ].filter(Boolean);

  const small = notes.length
    ? table(
      `<tr><td style="border-top:1px solid ${C.rule};padding-top:18px">
        ${notes.map((t, i) => para(t, { size: 14, color: C.quiet, after: i === notes.length - 1 ? 0 : 10 })).join("\n        ")}
      </td></tr>`,
      { style: "margin-top:14px" },
    )
    : "";
  const more = footerLink && footerLink.href ? ` <a href="${esc(footerLink.href)}" style="color:${C.link};text-decoration:underline">${esc(footerLink.label)}</a>` : "";

  return `<!doctype html>
<html lang="${lang === "fr" || lang === "de" ? lang : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(heading)}</title>
<style>
  @media only screen and (min-width:640px){
    .lg-pad{padding-left:40px !important;padding-right:40px !important}
    .lg-body{padding:36px 40px 34px !important}
    .lg-outer{padding:36px 16px 44px !important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};font-family:${FONT};color:${C.ink}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${C.page}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}">
  <tr><td align="center" class="lg-outer" style="padding:14px 10px 28px">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
      <tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.rule};border-radius:16px">
      ${table(`<tr><td height="6" bgcolor="${l.accent}" style="height:6px;background:${l.accent};border-radius:15px 15px 0 0;${NOTHING}">&nbsp;</td></tr>
      ${letterhead(l, reference)}
      <tr><td class="lg-body" align="left" style="padding:28px 24px 26px">
      ${rows.join("\n      ")}
      ${small}
      </td></tr>`)}
      </td></tr>
      <tr><td style="padding:20px 4px 0">${SIGNATURE_SLOT}</td></tr>
      ${footer || more ? `<tr><td class="lg-pad" align="left" style="padding:0 24px;${type(13, 20, C.quiet)}">${esc(footer)}${more}</td></tr>` : ""}
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

/** The hero in words. */
function heroText(hero, says) {
  if (!heroBox(hero, look(null))) return "";
  const some = (list, glue) => list.filter(Boolean).join(glue);
  if (hero.kind === "route") {
    const end = (s) => some([s.label ? `${s.label}${says}${s.place}` : s.place, s.sub], ", ");
    return some([end(hero.from), end(hero.to), hero.note], "\n");
  }
  if (hero.kind === "amount") return some([hero.label ? `${hero.label}${says}${hero.value}` : hero.value, hero.note], "\n");
  if (hero.kind === "quote") return some([hero.text, hero.by], "\n");
  return some([hero.title, hero.note], "\n");
}

/**
 * The same message for a client that shows no HTML, and for the inboxes that
 * judge a mail by its plain half: what `systemMailHtml` says, in its order.
 */
function systemMailText({
  heading, reference = "", lead = [], hero = null, facts = [], list = null, entries = null, code = "", action = null,
  secondary = [], notes = [], footer = "", footerLink = null, lang = "en",
}) {
  const some = (v) => v !== null && v !== undefined && String(v) !== "";
  const says = lang === "fr" ? "\u00a0: " : ": ";
  const go = (a) => (a && a.href ? `${a.label}${says}${a.href}` : "");
  /** "- Manifest.pdf: https://…"; with words of its own, the link goes on the line under. */
  const entry = (e) => [
    `- ${e.title}${e.href && !e.cta ? `${says}${e.href}` : ""}`,
    e.note ? `  ${String(e.note).replace(/\r?\n/g, "\n  ")}` : "",
    e.href && e.cta ? `  ${go({ href: e.href, label: e.cta })}` : "",
  ].filter(some).join("\n");
  return [
    [heading, reference].filter(some).join("\n"),
    ...lead,
    heroText(hero, says),
    (facts || []).map((f) => `${f.label}${says}${f.value}`).join("\n"),
    list && list.items && list.items.length ? [list.title, ...list.items.map((t, i) => `${i + 1}. ${t}`)].filter(some).join("\n") : "",
    entries && entries.items && entries.items.length ? [entries.title, ...entries.items.map(entry), entries.more].filter(some).join("\n") : "",
    code,
    go(action),
    // A "tel:" or "mailto:" address means nothing typed out: the number is a fact above.
    (secondary || []).filter((a) => a && !/^(tel|mailto):/i.test(String(a.href))).map(go).filter(some).join("\n"),
    ...notes,
    [footer, go(footerLink)].filter(some).join("\n"),
  ].filter(some).join("\n\n");
}

module.exports = { systemMailHtml, systemMailText, typedHtml, typedText, SIGNATURE_SLOT, SIGNATURE_WIDTH, esc, look };
