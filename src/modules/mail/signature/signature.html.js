/**
 * Signature HTML — PURE. Same email-safe rules as mail.compose.js:
 * tables, inline styles, web-safe font stack, no <style>, no classes, no
 * flex/grid, no CSS variables, logo as absolute HTTPS with alt + width +
 * display:block.
 *
 * TWO KINDS, TWO RELATIONSHIPS TO THE PNG.
 *
 * For `classic` and `compact`, the PNG renderer screenshots THIS output, so the
 * two cannot drift: they share one HTML.
 *
 * For `card` they do not, and cannot — the card is flexbox, gradients and two
 * webfonts, none of which an email client can render (signature.card.js explains
 * why at length). There the PNG is screenshotted from the card document and this
 * file emits the `<img>` plus a live-text fallback. What keeps THOSE two honest
 * is that both are computed from the same resolved model, and
 * `mail-signature.test.js` asserts their text content is identical — the
 * drift-guard moved from "one HTML" to "one model", it did not disappear.
 */
"use strict";

const { textContent } = require("./signature.resolve");
const { SIGNATURE_SLOT, SIGNATURE_WIDTH: COLUMN } = require("../../../services/mail-layout");

const FONT = "Arial, Helvetica, sans-serif";

/**
 * The card fallback's stack: a library face first, then a generic keyword.
 *
 * That is the rule doc/TYPOGRAPHY.md sets for email specifically — "Name only.
 * Outlook and most desktop clients ignore @font-face; the stack names library
 * faces first over a generic keyword." Montserrat is in the library and is the
 * card's own face, so a recipient who happens to have it installed sees the
 * signature set in the same type as the image above it, and everyone else gets
 * their system sans. Naming Arial instead, as this did, guaranteed the second
 * outcome for everybody.
 */
const CARD_FONT = "'Montserrat', sans-serif";

/** `tel:` needs digits and a leading +, nothing else. */
const telHref = (v) => String(v || "").replace(/[^\d+]/g, "");

/** An anchor that stays readable if a client strips the href. */
function link(href, text, style) {
  if (!text) return "";
  return `<a href="${esc(href)}" style="${style};text-decoration:none">${esc(text)}</a>`;
}

function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cell(html, style) {
  return `<td style="${style}">${html}</td>`;
}

function line(text, style) {
  if (!text) return "";
  return `<div style="${style}">${esc(text)}</div>`;
}

/**
 * @param {object} model  output of signature.resolve
 * @returns {string} email-safe HTML fragment (not a full document)
 */
function render(model) {
  if (!model) return "";
  const brand = model.brand_color || "#0f4c81";
  const accent = model.accent_color || "#c9a227";
  const width = Number(model.width_px) || 650;
  const p = model.person || {};
  const c = model.contact || {};
  const co = model.company || {};
  const kind = model.kind || "classic";

  if (kind === "card") {
    return cardHtml({ width, p, c, co, model });
  }
  if (kind === "compact") {
    return compactHtml({ width, brand, p, c, co });
  }
  return classicHtml({ width, brand, accent, p, c, co, model });
}

/**
 * The CARD, as an email body: the rendered PNG, with the same content as live
 * text underneath it.
 *
 * WHY BOTH, and not just the image. The card is a designed object — Montserrat,
 * a script motto, four gradients — and no email client can lay that out (see
 * the header of signature.card.js). A picture of it is the only way a recipient
 * sees what the tenant designed. But an image alone is a bad signature: Outlook
 * and Gmail block remote images by default for unknown senders, so the first
 * mail a new client receives would carry a grey box where the sender's phone
 * number should be; a screen reader gets one alt string instead of a contact
 * block; and a mail full of image and empty of text scores worse with spam
 * filters. So the image carries the design and the text carries the content,
 * and a recipient who has images turned off still gets a working signature
 * rather than a broken one.
 *
 * The text half is deliberately the SAME markup the classic layout emits —
 * tables, inline styles, web-safe stack — because it is the half that has to
 * survive Outlook's Word engine.
 */
function cardHtml({ width, p, c, co, model }) {
  const src = model.card_png_url || "";
  const pal = model.palette || {};
  // THE TENANT'S palette, not a literal. This read `model.brand_color ||
  // "#0f4c81"`, and the card template deliberately sets no `brand_color`
  // (its colours resolve from branding), so every fallback ever rendered used
  // that hard-coded blue — the one colour on the page belonging to nobody.
  const ink = pal.ink || model.brand_color || "#0f4c81";
  const warm = pal.warm || model.accent_color || "#c9a227";
  // Keep image and live-text markup exclusive. A concise alt identifies the
  // blocked image to screen readers/mail clients without embedding a second
  // full signature (including motto and contact details) in the HTML source.
  // When no image exists, the full styled text block below is used instead.
  const [resolvedName, resolvedTitle] = textContent(model).split("\n");
  // A Set: a company signature's second line already IS the company.
  const alt = [...new Set([resolvedName, resolvedTitle, co.legal_name].filter(Boolean))].join(", ") || "Email signature";

  const image = src
    ? `<tr><td style="padding:0 0 14px 0"><img src="${esc(src)}" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;outline:none;text-decoration:none" /></td></tr>`
    : "";

  // A TEAM render carries no personal number; the company line stands in.
  const phones = (model.team ? [co.phone] : [c.phone_desk, c.phone_mobile]).filter(Boolean);
  const phoneLine = phones
    .map((v) => link(`tel:${telHref(v)}`, v, "color:#334155"))
    .join('<span style="color:#cbd5e1"> &nbsp;|&nbsp; </span>');

  // The image cell already leaves 14px under the card.
  const notices = noticeRows(co, ink, src ? 0 : 14);

  if (src) {
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" style="width:100%;max-width:${width}px;border-collapse:collapse">${image}${notices}</table>`;
  }

  const rows = [
    p.person_line
      && `<div style="font-family:${CARD_FONT};font-size:14px;font-weight:bold;color:${ink};letter-spacing:0.3px;line-height:20px">${esc(p.person_line)}</div>`,
    // The warm dash, echoing the card's title rule — the one mark that ties the
    // text block to the image above it without repeating anything.
    p.job_title
      && `<div style="font-family:${CARD_FONT};font-size:12px;color:#475569;line-height:18px;padding-top:1px">`
        // @dash:keep a drawn mark in the card's colour, not punctuation in a sentence
        + `<span style="color:${warm};font-weight:bold">—</span>&nbsp; ${esc(p.job_title)}</div>`,
    co.legal_name
      && `<div style="font-family:${CARD_FONT};font-size:12px;color:#334155;line-height:18px;padding-top:6px">${esc(co.legal_name)}</div>`,
    phoneLine
      && `<div style="font-family:${CARD_FONT};font-size:12px;line-height:18px;padding-top:6px">${phoneLine}</div>`,
    c.email
      && `<div style="font-family:${CARD_FONT};font-size:12px;line-height:18px">${link(`mailto:${c.email}`, c.email, "color:#334155")}</div>`,
    ...officeLines(co, model.language).map((t) => `<div style="font-family:${CARD_FONT};font-size:12px;color:#64748b;line-height:18px">${esc(t)}</div>`),
    co.website
      && `<div style="font-family:${CARD_FONT};font-size:12px;line-height:18px;padding-top:2px">`
        + `${link(webHref(co.website), displayWebsite(co.website), `color:${ink};font-weight:bold`)}</div>`,
  ].filter(Boolean).join("");

  // A 3px rule in the brand colour, then the block. Two cells rather than a
  // border-left because Outlook's Word engine drops CSS borders on a <td> but
  // renders a background-coloured cell reliably — the same reason the classic
  // layout puts its logo panel in its own cell.
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" style="width:100%;max-width:${width}px;border-collapse:collapse">
  ${image}
  <tr><td style="padding:0">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">
      <tr>
        <td width="3" bgcolor="${ink}" style="width:3px;background:${ink};font-size:0;line-height:0">&nbsp;</td>
        <td width="14" style="width:14px">&nbsp;</td>
        <td style="vertical-align:top">${rows}</td>
      </tr>
    </table>
  </td></tr>${notices}
</table>`;
}

/**
 * The offices as text lines, for the fallback. A labelled office reads
 * "European Office: Rheingoldstr. 103, ...", one line each, so a recipient with
 * images off still knows which address is which.
 */
function officeLines(co, language) {
  // French sets a space before a colon.
  const colon = language === "fr" ? " : " : ": ";
  const offices = Array.isArray(co.offices) && co.offices.length
    ? co.offices
    : [{ label: null, lines: [co.address_line].filter(Boolean) }];
  return offices
    .map((o) => {
      const text = (o.lines || []).filter(Boolean).join(", ");
      return text && (o.label ? `${o.label}${colon}${text}` : text);
    })
    .filter(Boolean);
}

/**
 * The domain notice and the confidentiality notice, as live text under the
 * card, in the email-safe stack. They are text and never part of the picture:
 * legal wording has to be readable on a phone, searchable, and present when a
 * client blocks images. A leading "Label:" is set bold, so "New domain:" and
 * "CONFIDENTIALITY NOTICE:" read as headings without anyone typing markup.
 */
function noticeRows(co, ink, gapAbove = 14) {
  const para = (text, style, labelColour) => {
    const m = /^([^:\n]{1,40}):\s*([\s\S]*)$/.exec(text);
    const body = m
      ? `<strong style="color:${labelColour}">${esc(m[1])}:</strong> ${esc(m[2])}`
      : esc(text);
    return `<tr><td style="${style}">${body}</td></tr>`;
  };
  return [
    co.notice && para(co.notice, `padding:${gapAbove}px 0 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:#334155`, ink),
    co.confidentiality && para(co.confidentiality, `padding:${co.notice ? 10 : gapAbove}px 0 0 0;font-family:${FONT};font-size:10px;line-height:15px;color:#64748b`, "#64748b"),
  ].filter(Boolean).join("");
}

/** A website as people type it: no scheme, no trailing slash. */
function displayWebsite(v) {
  return String(v || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

/** A bare domain is not a link until it has a scheme. */
function webHref(v) {
  const s = String(v || "").trim();
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

function compactHtml({ width, brand, p, c, co }) {
  const nameTitle = [p.person_line, p.job_title].filter(Boolean).join(" · ");
  const companyWeb = [co.legal_name, co.website].filter(Boolean).join(" · ");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" style="width:100%;max-width:${width}px;border-collapse:collapse;font-family:${FONT};font-size:13px;color:#111827">
  <tr>${cell(
    line(nameTitle, `font-weight:bold;color:${brand};font-size:14px;line-height:20px`)
    + line(c.contact_line, "color:#374151;line-height:18px;margin-top:2px")
    + line(companyWeb, "color:#6b7280;line-height:18px;margin-top:2px"),
    "padding:0",
  )}</tr>
</table>`;
}

function classicHtml({ width, brand, accent, p, c, co, model }) {
  const logo = model.show_logo && co.logo_url
    ? `<img src="${esc(co.logo_url)}" alt="${esc(co.legal_name || "Logo")}" width="96" style="display:block;width:96px;border:0;outline:none" />`
    : "";
  const left = logo
    ? `<td width="120" valign="top" style="width:120px;padding:12px;border:1px solid ${accent};background:#ffffff">${logo}</td>`
    : "";
  const name = p.person_line || (model.system ? (p.department || co.legal_name) : "");
  const body = line(name, `font-weight:bold;color:${brand};font-size:16px;line-height:22px`)
    + line(p.job_title, "color:#111827;font-size:13px;line-height:18px")
    + line(p.department, "color:#6b7280;font-size:12px;line-height:18px")
    + line(c.contact_line, "color:#374151;font-size:12px;line-height:18px;margin-top:8px")
    + line(c.whatsapp && `WhatsApp ${c.whatsapp}`, "color:#374151;font-size:12px;line-height:18px")
    + (c.booking_url
      ? `<div style="margin-top:4px"><a href="${esc(c.booking_url)}" target="_blank" rel="noopener noreferrer" style="color:${brand};text-decoration:underline">${esc(c.booking_url)}</a></div>`
      : "")
    + line(co.legal_name, "color:#111827;font-size:12px;line-height:18px;margin-top:8px")
    + line(co.address_line, "color:#6b7280;font-size:12px;line-height:18px")
    + line(joinPhoneWeb(co), "color:#6b7280;font-size:12px;line-height:18px")
    + line(co.legal_line, "color:#6b7280;font-size:11px;line-height:16px;margin-top:6px")
    + line(co.notice, "color:#374151;font-size:11px;line-height:16px;margin-top:8px")
    + line(co.confidentiality, "color:#9ca3af;font-size:10px;line-height:14px;margin-top:8px");

  const motto = model.show_motto_bar && co.motto
    ? `<tr><td colspan="2" style="background:${brand};color:#ffffff;font-family:${FONT};font-size:11px;letter-spacing:0.04em;padding:8px 12px;text-align:center">${esc(co.motto)}</td></tr>`
    : "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" style="width:100%;max-width:${width}px;border-collapse:collapse;font-family:${FONT}">
  <tr>${left}${cell(body, "padding:12px 16px;vertical-align:top")}</tr>
  ${motto}
</table>`;
}

/** Values on one line, with no dangling separator when one is absent. */
function joinDot(parts) {
  return parts.map((v) => (v === null || v === undefined ? "" : String(v).trim())).filter(Boolean).join(" · ");
}

function joinPhoneWeb(co) {
  return [co.phone, co.website].filter(Boolean).join(" · ");
}

/**
 * Append a signature fragment below a serialized message without re-parsing it.
 * The serializer already produced a full HTML document; we inject before </body>.
 */
/**
 * The line the law asks of the company, under the signature or on its own: text
 * in the email, never only in the picture. `lang` is the language of the line,
 * which may be German under an English signature.
 */
function legalHtml(text, lang = "en", width = 650) {
  if (!text) return "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${width}" style="width:100%;max-width:${width}px;border-collapse:collapse"><tr><td lang="${esc(lang)}" style="padding:10px 0 0 0;font-family:${FONT};font-size:11px;line-height:16px;color:#64748b">${esc(text)}</td></tr></table>`;
}

/** The signature fragment in the rule-topped block every message carries it in. */
function blockHtml(signatureHtml) {
  return signatureHtml
    ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #e5e7eb">${signatureHtml}</div>`
    : "";
}

/** The plain-text signature, behind the conventional "-- " delimiter. */
function blockText(signatureText) {
  return signatureText ? `-- \n${String(signatureText).trimStart()}` : "";
}

/**
 * A signature is at most 650px wide and shrinks to a phone by itself
 * (`width:100%; max-width`). Outlook obeys only the width ATTRIBUTE, so inside
 * a system mail's column that is brought down to the column, or the signature
 * would stretch the whole message past it.
 */
const withinColumn = (html) =>
  html.replace(/(<(?:table|img)\b[^>]*? width=")(\d+)(")/g, (whole, before, width, after) => (Number(width) > COLUMN ? `${before}${COLUMN}${after}` : whole));

function appendToHtml(html, signatureHtml) {
  if (!signatureHtml) return html || "";
  const block = blockHtml(signatureHtml);
  const src = String(html || "");
  // A system mail marks where its signature belongs (src/services/mail-layout.js),
  // so the signature sits inside the same column as the message instead of
  // pinned to the left edge of a wide page. Anything without the marker is
  // handled exactly as before.
  if (src.includes(SIGNATURE_SLOT)) return src.replace(SIGNATURE_SLOT, () => withinColumn(block));
  if (/<\/body>/i.test(src)) return src.replace(/<\/body>/i, `${block}</body>`);
  return src + block;
}

function appendToText(text, signatureText) {
  if (!signatureText) return text || "";
  const body = String(text || "").trimEnd();
  return body ? `${body}\n\n${blockText(signatureText)}` : blockText(signatureText);
}

module.exports = { render, legalHtml, appendToHtml, appendToText, blockHtml, blockText, textContent, esc };
