/**
 * The one look of every email Praxis LS sends its OWN people about the
 * platform: urgent alerts, notices, All Clears, the 8am summary, backup and
 * restore-test failures, fault alerts, the console's Test, and the ops
 * server's own mail when the main server cannot send.
 *
 *   render(model)  -> { html, text }   the branded HTML and the matching
 *                                      plain-text part, from the same model
 *   mime({ text, html }) -> { headers, body }
 *                                      a multipart/alternative body for the
 *                                      ops server's small SMTP clients
 *   fromDetail(detail)                 an alert's `detail` (a string, an
 *                                      object or a list) as lead, facts,
 *                                      sections and a link
 *
 * NOT FOR TENANT MAIL. OTPs, invoices and notifications a tenant's users get
 * go through src/services/email.service.js and carry the organisation's own
 * branding: Praxis LS is white-label, and this layout names Praxis LS.
 *
 * WHY THIS FILE HAS NO REQUIRES
 *
 *   The same layout renders on two servers. The main server sends through
 *   platform-mail; the ops server's watcher (ops/monitoring/watcher) and backup
 *   agent (ops-server/backup-agent) are plain Node with no packages, and send
 *   exactly when the main server cannot. ops-server/deploy/bundle.sh copies
 *   THIS file beside each of them, the way backup-ladder.js travels, so both
 *   servers send identical mail. A second copy of the layout would drift on
 *   the first colour change. So nothing here may reach for the config, the
 *   logger or a package; Buffer is a Node global.
 *
 * EMAIL CLIENTS, NOT BROWSERS
 *
 *   Tables for layout, every style inline, at most 600px wide, no web fonts
 *   (mail apps load none: the reader's own system face, see FONT), no images
 *   but the logo. The logo is a PNG at twice its shown size,
 *   served from the console's host, which the ops server serves too, so it
 *   still loads when the main server is down. It sits on its own white
 *   rounded tile, so a mail app that darkens the message (Gmail and Outlook
 *   on a phone in dark mode) still shows it on white. The message asks for
 *   light colours (color-scheme), which Apple Mail honours.
 *
 * SAFETY
 *
 *   Everything that reaches the HTML is escaped here, once, because the
 *   values are not ours: a fault's message can be text an outsider posted
 *   from a browser without signing in. A link is only a link when it is
 *   http(s); anything else is printed as text.
 *
 * COPY. Messages are sentence case, labels and headings Title Case, and no
 * em or en dashes anywhere (CLAUDE.md, sixth rule): this is read by a person
 * on a phone.
 */
"use strict";

/** platform-console/src/styles.css tokens. Change them there first. */
const COLOR = {
  canvas: "#f3f4f6",
  paper: "#ffffff",
  sunk: "#f7f8fa",
  line: "#e3e5ea",
  ink: "#14161b",
  slate: "#3b404a",
  muted: "#5d6370",
  accent: "#f26a21",
  accentInk: "#a9440a",
};

/** Word, colour and tint for each kind of message: never colour alone. */
const TONES = {
  urgent: { label: "Urgent", fg: "#b3261e", tint: "#fbe9e7", band: "#b3261e" },
  still: { label: "Still Happening", fg: "#b3261e", tint: "#fbe9e7", band: "#b3261e" },
  notice: { label: "Notice", fg: "#8a5700", tint: "#fbf1df", band: "#c98a1b" },
  clear: { label: "All Clear", fg: "#1a6e47", tint: "#e7f4ec", band: "#1a6e47" },
  summary: { label: "Summary", fg: "#044b6a", tint: "#e6f1f5", band: COLOR.accent },
  test: { label: "Test", fg: "#044b6a", tint: "#e6f1f5", band: COLOR.accent },
};

/** Item tags (a check's state, a fault's level). */
const TAG = {
  bad: { fg: "#b3261e", tint: "#fbe9e7" },
  warn: { fg: "#8a5700", tint: "#fbf1df" },
  ok: { fg: "#1a6e47", tint: "#e7f4ec" },
  info: { fg: "#044b6a", tint: "#e6f1f5" },
  neutral: { fg: COLOR.slate, tint: "#eef0f3" },
};

/**
 * The type, as whole declarations. A mail app loads no font files, so these
 * name the faces the reader's own device already has (scripts/check-fonts.mjs
 * admits exactly these, in this file only). Segoe UI comes FIRST: Outlook on
 * Windows draws Times New Roman when the first face in a stack is missing,
 * and every Windows has Segoe UI; Apple, Android and the rest fall through to
 * their own system face. Unquoted on purpose: valid CSS, and readable by the
 * font gate.
 */
const FONT = "font-family:Segoe UI,-apple-system,BlinkMacSystemFont,Roboto,Helvetica Neue,Arial,sans-serif";
const MONO = "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,Liberation Mono,monospace";

const DEFAULT_CONSOLE = "https://admin.praxisls.com";
/** platform-console/public/email/praxis-ls-logo.png: 2x of what is shown. */
const LOGO = { path: "/email/praxis-ls-logo.png", width: 170, height: 52 };

/* ── small helpers ─────────────────────────────────────────────────────── */

const nil = (v) => v === null || v === undefined;

function esc(v) {
  return String(nil(v) ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escaped, with the value's own line breaks kept. */
const escLines = (v) => esc(v).replace(/\r?\n/g, "<br>");

/** An http(s) URL, or null: never javascript:, data: or a bare path. */
function safeUrl(u) {
  const s = String(nil(u) ? "" : u).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : null;
}

const list = (v) => (nil(v) || v === "" ? [] : Array.isArray(v) ? v.filter((x) => !nil(x) && x !== "") : [v]);

function consoleBase(model) {
  return (safeUrl(model && model.consoleUrl) || DEFAULT_CONSOLE).replace(/\/+$/, "");
}

/** `last_ok_at` as "Last OK At": a label, so Title Case. */
const SMALL = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);
const UPPER = { ok: "OK", id: "ID", url: "URL", rpo: "RPO", api: "API", ip: "IP" };
function humanise(key) {
  return String(key)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((w, i) => {
      const lw = w.toLowerCase();
      if (UPPER[lw]) return UPPER[lw];
      if (i > 0 && SMALL.has(lw)) return lw;
      return lw.charAt(0).toUpperCase() + lw.slice(1);
    })
    .join(" ");
}

/** One value as words: a list joined, an object as "Key: value" pairs. */
function plain(v) {
  if (nil(v)) return "";
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    return Object.entries(v)
      .filter(([, x]) => !nil(x) && x !== "")
      .map(([k, x]) => `${humanise(k)}: ${plain(x)}`)
      .join(", ");
  }
  return String(v);
}

/**
 * An alert's `detail`, whatever shape a caller gave it, as parts of a message.
 *
 *   "Since: 14:05\nLast answer: refused\nOpen the console: https://..."
 *       facts Since / Last answer, and the link becomes the button
 *   { error: "...", mismatches: [{...}] }
 *       facts Error, and a section Mismatches with one line each
 *   [{ slug: "acme", reasons: [...] }]
 *       one line each
 */
function fromDetail(detail) {
  const out = { lead: [], facts: [], sections: [], items: [], action: null };
  if (nil(detail) || detail === "") return out;
  if (typeof detail === "string") {
    for (const raw of detail.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const link = /^open(?: the console| it)?:\s*(\S+)$/i.exec(line);
      if (link && safeUrl(link[1])) {
        out.action = { label: "Open the Console", url: link[1] };
        continue;
      }
      // "Label: value", where the label is a few words and not a sentence.
      const kv = /^([A-Z][A-Za-z0-9 '()/]{0,30}):\s+(\S.*)$/.exec(line);
      if (kv && kv[1].split(" ").length <= 4) {
        out.facts.push([kv[1], kv[2]]);
        continue;
      }
      out.lead.push(line);
    }
    return out;
  }
  if (Array.isArray(detail)) {
    out.items = detail.slice(0, 40).map(plain).filter(Boolean);
    if (detail.length > 40) out.items.push(`and ${detail.length - 40} more`);
    return out;
  }
  if (typeof detail === "object") {
    for (const [k, v] of Object.entries(detail)) {
      if (nil(v) || v === "") continue;
      if (Array.isArray(v)) {
        if (!v.length) continue;
        const items = v.slice(0, 20).map(plain).filter(Boolean);
        if (v.length > 20) items.push(`and ${v.length - 20} more`);
        out.sections.push({ title: humanise(k), items });
      } else {
        out.facts.push([humanise(k), plain(v)]);
      }
    }
    return out;
  }
  out.lead.push(String(detail));
  return out;
}

/* ── HTML pieces ───────────────────────────────────────────────────────── */

const P = `margin:0 0 12px 0;${FONT};font-size:15px;line-height:24px;color:${COLOR.slate};`;

function pill(label, t) {
  return (
    `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${t.tint};color:${t.fg};` +
    `${FONT};font-size:11px;line-height:18px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;` +
    `mso-line-height-rule:exactly;">${esc(label)}</span>`
  );
}

function paragraphs(lead) {
  return list(lead)
    .map((p) => `<p style="${P}">${escLines(p)}</p>`)
    .join("");
}

function factsTable(facts) {
  const rows = list(facts).filter((f) => Array.isArray(f) && f.length >= 2);
  if (!rows.length) return "";
  const body = rows
    .map(
      ([k, v], i) =>
        `<tr>` +
        `<td valign="top" style="padding:10px 14px;${i ? `border-top:1px solid ${COLOR.line};` : ""}width:36%;` +
        `${FONT};font-size:13px;line-height:20px;color:${COLOR.muted};">${esc(k)}</td>` +
        `<td valign="top" style="padding:10px 14px;${i ? `border-top:1px solid ${COLOR.line};` : ""}` +
        `${FONT};font-size:14px;line-height:20px;font-weight:600;color:${COLOR.ink};word-break:break-word;">${escLines(plain(v))}</td>` +
        `</tr>`,
    )
    .join("");
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
    `style="border-collapse:separate;background:${COLOR.sunk};border:1px solid ${COLOR.line};border-radius:8px;margin:4px 0 16px 0;">` +
    `${body}</table>`
  );
}

/** An item is a string, or { text, tag, tone } with a small coloured tag. */
function itemRows(items) {
  const rows = list(items);
  if (!rows.length) return "";
  const body = rows
    .map((it, i) => {
      const o = typeof it === "object" ? it : { text: it };
      const t = TAG[o.tone] || TAG.neutral;
      const tag = o.tag
        ? `<span style="display:inline-block;margin:0 8px 0 0;padding:1px 8px;border-radius:999px;background:${t.tint};color:${t.fg};` +
          `${FONT};font-size:11px;line-height:18px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">${esc(o.tag)}</span>`
        : "";
      return (
        `<tr><td style="padding:9px 0;${i ? `border-top:1px solid ${COLOR.line};` : ""}` +
        `${FONT};font-size:14px;line-height:21px;color:${COLOR.ink};word-break:break-word;">${tag}${escLines(o.text)}</td></tr>`
      );
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;">${body}</table>`;
}

function sectionHtml(s) {
  const groups = list(s.groups)
    .map(
      (g) =>
        `<p style="margin:4px 0 2px 0;${FONT};font-size:13px;line-height:20px;font-weight:700;color:${COLOR.slate};">${esc(g.title)}</p>` +
        itemRows(g.items),
    )
    .join("");
  return (
    `<tr><td class="px" style="padding:8px 32px 0 32px;">` +
    `<h2 style="margin:8px 0 10px 0;padding:0 0 8px 0;border-bottom:2px solid ${COLOR.line};${FONT};font-size:13px;line-height:20px;` +
    `font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${COLOR.muted};">${esc(s.title)}</h2>` +
    paragraphs(s.lead) +
    factsTable(s.facts) +
    itemRows(s.items) +
    groups +
    `</td></tr>`
  );
}

function button(action) {
  const url = action && safeUrl(action.url);
  if (!url) return "";
  const label = esc(action.label || "Open the Console");
  return (
    `<tr><td class="px" style="padding:8px 32px 4px 32px;">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td align="center" bgcolor="${COLOR.accent}" style="border-radius:8px;background:${COLOR.accent};">` +
    `<a href="${esc(url)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;border-radius:8px;` +
    `${FONT};font-size:15px;line-height:20px;font-weight:700;color:${COLOR.ink};text-decoration:none;">${label}</a>` +
    `</td></tr></table>` +
    `<p style="margin:10px 0 0 0;${FONT};font-size:12px;line-height:18px;color:${COLOR.muted};word-break:break-all;">` +
    `Or paste this link into a browser: <a href="${esc(url)}" target="_blank" rel="noopener" style="color:${COLOR.accentInk};text-decoration:underline;">${esc(url)}</a></p>` +
    `</td></tr>`
  );
}

/** Why this person got it and where to change that, by who sent it. */
function footerLines(model) {
  const lines = [];
  if (model.reason) lines.push(model.reason);
  else if (model.sender === "ops")
    lines.push(
      "Sent by the ops server, which emails on its own when the main server may not be able to.",
      "Its recipients are kept on the ops server, apart from the list in Console, Integrations, Ops alerts.",
    );
  else lines.push("You get this because your address is on the Praxis LS alert list. To change who receives these, open the Console, then Integrations, then Ops alerts.");
  return lines;
}

/* ── the message ───────────────────────────────────────────────────────── */

/**
 * @param {object} model
 * @param {"urgent"|"still"|"notice"|"clear"|"summary"|"test"} model.tone
 * @param {string} [model.label]   the tone's word, when another fits better ("Still Down")
 * @param {string} model.title     the headline, sentence case
 * @param {string|string[]} [model.lead]
 * @param {Array<[string, any]>} [model.facts]
 * @param {Array<{title, lead?, facts?, items?, groups?}>} [model.sections]
 * @param {{label, url}} [model.action]
 * @param {string} [model.event]   the [event.key] people filter on
 * @param {"main"|"ops"} [model.sender]
 * @param {string} [model.reason]  overrides the footer's why-you-got-this
 * @param {string} [model.consoleUrl]
 * @param {string} [model.preheader]
 * @returns {{ html: string, text: string }}
 */
function render(model) {
  const m = model || {};
  const tone = TONES[m.tone] || TONES.notice;
  const label = m.label || tone.label;
  const base = consoleBase(m);
  const logoUrl = `${base}${LOGO.path}`;
  const title = String(m.title || "");
  const preheader = String(m.preheader || list(m.lead)[0] || title).replace(/\s+/g, " ").slice(0, 140);
  const sections = list(m.sections);

  const html =
    `<!DOCTYPE html>` +
    `<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head>` +
    `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="x-apple-disable-message-reformatting"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
    `<title>${esc(title)}</title>` +
    `<style>:root{color-scheme:light;supported-color-schemes:light}body{margin:0;padding:0}` +
    `a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}` +
    `@media (max-width:620px){.px{padding-left:20px!important;padding-right:20px!important}.h1{font-size:22px!important;line-height:28px!important}}</style>` +
    `</head>` +
    `<body style="margin:0;padding:0;background:${COLOR.canvas};-webkit-text-size-adjust:100%;">` +
    // What the inbox shows beside the subject, then filler so the body does not follow it.
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLOR.canvas};opacity:0;">` +
    `${esc(preheader)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.canvas}" style="background:${COLOR.canvas};">` +
    `<tr><td align="center" style="padding:24px 12px 32px 12px;">` +
    `<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;">` +
    // The card.
    `<tr><td bgcolor="${COLOR.paper}" style="background:${COLOR.paper};border:1px solid ${COLOR.line};border-radius:12px;overflow:hidden;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
    `<tr><td height="4" bgcolor="${tone.band}" style="height:4px;background:${tone.band};font-size:0;line-height:0;mso-line-height-rule:exactly;">&nbsp;</td></tr>` +
    // Letterhead: the logo, and what this is.
    `<tr><td class="px" style="padding:16px 24px 14px 24px;border-bottom:1px solid ${COLOR.line};">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td valign="middle" style="padding:0;">` +
    `<a href="${esc(base)}" target="_blank" rel="noopener" style="text-decoration:none;">` +
    `<img src="${esc(logoUrl)}" width="${LOGO.width}" height="${LOGO.height}" alt="Praxis LS" ` +
    `style="display:block;width:${LOGO.width}px;height:${LOGO.height}px;border:0;outline:none;text-decoration:none;` +
    `${FONT};font-size:20px;line-height:${LOGO.height}px;font-weight:800;color:${COLOR.ink};"></a></td>` +
    `<td valign="middle" align="right" style="padding:0 8px 0 0;${FONT};font-size:12px;line-height:18px;font-weight:600;color:${COLOR.muted};">Operations</td>` +
    `</tr></table></td></tr>` +
    // Headline.
    `<tr><td class="px" style="padding:26px 32px 6px 32px;">` +
    pill(label, tone) +
    `<h1 class="h1" style="margin:14px 0 0 0;${FONT};font-size:24px;line-height:31px;font-weight:700;color:${COLOR.ink};">${esc(title)}</h1>` +
    `</td></tr>` +
    // Body.
    `<tr><td class="px" style="padding:14px 32px 0 32px;">` +
    paragraphs(m.lead) +
    factsTable(m.facts) +
    itemRows(m.items) +
    `</td></tr>` +
    sections.map(sectionHtml).join("") +
    button(m.action) +
    (m.event
      ? `<tr><td class="px" style="padding:18px 32px 0 32px;${FONT};font-size:12px;line-height:18px;color:${COLOR.muted};">` +
        `Event <span style="${MONO};font-size:12px;color:${COLOR.slate};">${esc(m.event)}</span></td></tr>`
      : "") +
    `<tr><td style="height:28px;font-size:0;line-height:0;">&nbsp;</td></tr>` +
    `</table></td></tr>` +
    // Footer, outside the card.
    `<tr><td style="padding:20px 24px 0 24px;${FONT};font-size:12px;line-height:19px;color:${COLOR.muted};">` +
    `<p style="margin:0 0 6px 0;${FONT};font-size:13px;line-height:19px;font-weight:700;color:${COLOR.ink};">Praxis LS operations</p>` +
    footerLines(m)
      .map((l) => `<p style="margin:0 0 6px 0;${FONT};font-size:12px;line-height:19px;color:${COLOR.muted};">${esc(l)}</p>`)
      .join("") +
    `</td></tr>` +
    `</table>` +
    `<!--[if mso]></td></tr></table><![endif]-->` +
    `</td></tr></table></body></html>`;

  return { html, text: renderText(m, label) };
}

/** The same message as plain text, for the text part and for any client that shows only that. */
function renderText(m, label) {
  const out = [];
  const push = (...l) => out.push(...l);
  const facts = (f) => list(f).forEach(([k, v]) => push(`${k}: ${plain(v)}`));
  const items = (xs, indent = "") =>
    list(xs).forEach((it) => {
      const o = typeof it === "object" ? it : { text: it };
      push(`${indent}${o.tag ? `${String(o.tag).toUpperCase()}  ` : ""}${o.text}`);
    });

  push(String(label).toUpperCase(), String(m.title || ""), "");
  if (list(m.lead).length) push(...list(m.lead), "");
  if (list(m.facts).length) {
    facts(m.facts);
    push("");
  }
  if (list(m.items).length) {
    items(m.items);
    push("");
  }
  for (const s of list(m.sections)) {
    push(String(s.title).toUpperCase());
    if (list(s.lead).length) push(...list(s.lead));
    facts(s.facts);
    items(s.items);
    for (const g of list(s.groups)) {
      push(`${g.title}:`);
      items(g.items, "  ");
    }
    push("");
  }
  const url = m.action && safeUrl(m.action.url);
  if (url) push(`${m.action.label || "Open the Console"}: ${url}`, "");
  if (m.event) push(`[${m.event}]`, "");
  push("Praxis LS operations", ...footerLines(m));
  return out.join("\n");
}

/* ── MIME, for the ops server's SMTP clients ───────────────────────────── */

/**
 * Quoted-printable (RFC 2045) of UTF-8 text: lines of at most 76, CRLF.
 * Chosen over base64 because spam filters score base64 text parts, and over
 * 8bit because HTML lines can pass SMTP's 998-character limit.
 */
function qp(input) {
  const out = [];
  for (const line of String(nil(input) ? "" : input).replace(/\r\n?/g, "\n").split("\n")) {
    const bytes = Buffer.from(line, "utf8");
    let cur = "";
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i];
      const last = i === bytes.length - 1;
      const tok =
        (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last)
          ? String.fromCharCode(b)
          : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
      if (cur.length + tok.length > 75) {
        out.push(`${cur}=`);
        cur = "";
      }
      cur += tok;
    }
    out.push(cur);
  }
  return out.join("\r\n");
}

/** A header value, encoded only when it is not plain ASCII (RFC 2047). */
function encodeHeader(v) {
  const s = String(nil(v) ? "" : v).replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/**
 * The content headers and body of one message: multipart/alternative with the
 * text part first (clients show the LAST part they can), or plain text alone.
 * Dot-stuffing is the SMTP client's job, not this one's.
 */
function mime({ text, html } = {}) {
  const part = (type, content) => [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable", "", qp(content)];
  if (!html) {
    const [ct, cte, , body] = part("text/plain", text || "");
    return { headers: [ct, cte], body };
  }
  let boundary;
  do {
    boundary = `praxis-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  } while (String(text).includes(boundary) || String(html).includes(boundary));
  const body = [
    "This is a message in two forms: plain text and HTML.",
    "",
    `--${boundary}`,
    ...part("text/plain", text || ""),
    `--${boundary}`,
    ...part("text/html", html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return { headers: [`Content-Type: multipart/alternative; boundary="${boundary}"`], body };
}

module.exports = { render, renderText, fromDetail, mime, qp, encodeHeader, esc, safeUrl, humanise, TONES, COLOR, LOGO, DEFAULT_CONSOLE };
