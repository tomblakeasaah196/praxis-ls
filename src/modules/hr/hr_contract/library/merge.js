"use strict";

/**
 * Wording plus values: the merge.
 *
 * ── HOW A `{token}` BECOMES TEXT ───────────────────────────────────────────
 *
 * Each `{key}` is swapped for an opaque marker BEFORE the markdown is rendered
 * and the value is put back AFTER. Substituting first would let a value change
 * the markup around it: an employee named `Jean_Paul_` would italicise half a
 * sentence, and a duties list pasted into the middle of a paragraph would be
 * read as part of it.
 *
 * ── A BLANK IS SHOWN, NEVER GUESSED ────────────────────────────────────────
 *
 * A field with no value renders, in a DRAFT, as its own label in a highlighted
 * pill the editor can click to jump to the input. In a FINAL rendering it is a
 * ruled blank to fill by hand. Issuing is refused while any blank remains (see
 * index.review), so the ruled blank is only ever seen on a printed draft or a
 * paper copy someone deliberately wanted to complete by pen.
 */
const md = require("./markdown");
const { BY_KEY, NBSP } = require("./fields");

const TOKEN = /\{([a-z][a-z0-9_]*)\}/g;
const OPEN = "";
const CLOSE = "";

/** Every field key a piece of wording names, in order of first use. */
function tokens(text) {
  const seen = [];
  for (const m of String(text || "").matchAll(TOKEN)) if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

/**
 * French typography: a non-breaking space before `; : ! ?` and inside « ».
 *
 * Only an existing ordinary space is replaced, so nothing a person typed
 * without a space moves. Applied to the WORDING, never to values: a reference
 * like `RC/DLA/2021:B` is printed exactly as it was entered.
 */
function frenchSpacing(text) {
  return String(text || "")
    .replace(/ ([;:!?»])/g, `${NBSP}$1`)
    .replace(/« /g, `«${NBSP}`);
}

const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/** The label of a field in the document's language, for a draft's fill pill. */
function labelOf(key, lang) {
  const f = BY_KEY.get(key);
  return f ? f.label[lang === "fr" ? "fr" : "en"] : `{${key}}`;
}

/**
 * One piece of wording to HTML, with its values in.
 *
 * `values` is `resolve()`'s output. `mode` is `draft` (fill pills, values
 * tagged for the editor) or `final` (plain text, ruled blanks).
 */
function renderHtml(text, values, { lang = "en", mode = "final" } = {}) {
  const slots = [];
  let src = lang === "fr" ? frenchSpacing(text) : String(text || "");
  src = src.replace(TOKEN, (_m, key) => {
    slots.push(key);
    return `${OPEN}${slots.length - 1}${CLOSE}`;
  });
  let html = md.toHtml(src);

  const draft = mode === "draft";
  const fill = (key) => {
    const known = BY_KEY.has(key);
    if (!draft) return `<span class="blank">${known ? "" : md.esc(`{${key}}`)}</span>`;
    return `<span class="fill${known ? "" : " unknown"}" data-field="${md.esc(key)}">${md.esc(known ? labelOf(key, lang) : `{${key}}`)}</span>`;
  };
  const wrap = (key, inner) => (draft ? `<span class="val" data-field="${md.esc(key)}">${inner}</span>` : inner);
  const isBlockField = (key) => (BY_KEY.get(key) || {}).type === "markdown";

  // A markdown field standing alone in its paragraph is a block: its lists
  // replace the paragraph rather than being nested inside a <p>.
  html = html.replace(new RegExp(`<p>${OPEN}(\\d+)${CLOSE}</p>`, "g"), (whole, i) => {
    const key = slots[Number(i)];
    if (!isBlockField(key)) return whole;
    const v = values[key];
    if (!v || blank(v.text)) return `<p>${fill(key)}</p>`;
    const inner = md.toHtml(v.text);
    return draft ? `<div class="val block" data-field="${md.esc(key)}">${inner}</div>` : inner;
  });

  html = html.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g"), (_m, i) => {
    const key = slots[Number(i)];
    const v = values[key];
    if (!v || blank(v.text)) return fill(key);
    const inner = isBlockField(key)
      ? String(v.text).split(/\n+/).map((l) => md.inline(l.replace(/^[-*]\s+|^\d+[.)]\s+/, ""))).join("<br>")
      : md.esc(v.text);
    return wrap(key, inner);
  });
  return html;
}

/** One piece of wording to markdown with its values in, for `body_md`. */
function renderMarkdown(text, values, { lang = "en" } = {}) {
  const src = lang === "fr" ? frenchSpacing(text) : String(text || "");
  return src.replace(TOKEN, (_m, key) => {
    const v = values[key];
    return v && !blank(v.text) ? String(v.text) : "__________";
  });
}

/** Does this clause print, given these values? */
function applies(clause, values) {
  if (clause.enabled === false) return false;
  const ended = values.end_on && !blank(values.end_on.raw);
  if (clause.term === "fixed" && !ended) return false;
  if (clause.term === "indefinite" && ended) return false;
  for (const key of clause.requires || []) {
    if (!values[key] || blank(values[key].raw)) return false;
  }
  return true;
}

module.exports = { tokens, frenchSpacing, renderHtml, renderMarkdown, applies, labelOf, TOKEN };
