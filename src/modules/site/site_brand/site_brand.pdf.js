"use strict";
/**
 * A trust document as a PDF, on the design every document follows
 * (services/documents/templates/sheet.js): the company's letterhead, the title,
 * the facts (version, effective date, approved by), the body, and the
 * letterhead's own foot. A long one goes on over the page, headed and numbered.
 *
 * ── IT PRINTS THE PUBLISHED COPY, NOTHING ELSE ─────────────────────────────
 *
 * `doc` is one language of `site_document.published`, the frozen copy the
 * public page serves. So the PDF a procurement officer downloads and the page
 * they read cannot disagree: both come from the same snapshot.
 *
 * ── THE BODY IS THE SAME MARKDOWN SUBSET THE PAGE RENDERS ──────────────────
 *
 * Headings, paragraphs, bulleted and numbered lists, bold, italic and links.
 * Every character is escaped before any tag is added, so the only markup in
 * the output is markup this file wrote. That is the rule the public renderer
 * (`public-web/src/components/ui/markdown.tsx`) follows with React nodes.
 */

const k = require("../../../services/documents/templates/kit");
const s = require("../../../services/documents/templates/sheet");
const { htmlParts } = require("../../../services/documents/templates/list-text");

/** Read like a letter: its type gives up to a fifth to stay on one page, and no more. */
const FLOOR = 0.8;

const SAFE_HREF = /^(https?:|mailto:)/i;

/** Inline: escape first, then the four inline forms on the escaped text. */
function inline(text) {
  return k
    .esc(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, href) =>
      SAFE_HREF.test(href) ? `<a href="${href}">${label}</a>` : label);
}

/** Block level: one pass over the lines, closing a list when its run ends. */
function markdownToHtml(src) {
  const out = [];
  let list = null;
  let para = [];
  // A line ending in two spaces is a hard break (standard Markdown), which is
  // how an address block keeps one line per line.
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.map((l, i) => inline(l.trim()) + (i < para.length - 1 ? (/ {2}$/.test(l) ? "<br>" : " ") : "")).join("")}</p>`);
    }
    para = [];
  };
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of String(src || "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, (ws) => (/ {2}$/.test(ws) ? "  " : ""));
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if (heading) {
      flushPara();
      closeList();
      // The document's own title is the h1 on the cover, so a heading is never
      // above h2 and the outline stays correct.
      const level = Math.min(4, Math.max(2, heading[1].length));
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      flushPara();
      const want = bullet ? "ul" : "ol";
      if (list !== want) {
        closeList();
        out.push(`<${want}>`);
        list = want;
      }
      out.push(`<li>${inline((bullet || numbered)[1])}</li>`);
    } else {
      closeList();
      para.push(line.replace(/^\s+/, ""));
    }
  }
  flushPara();
  closeList();
  return out.join("\n");
}

const LABELS = {
  en: { version: "Version", effective: "Effective", approved: "Approved By", page: "Page" },
  fr: { version: "Version", effective: "En vigueur le", approved: "Approuvée par", page: "Page" },
  de: { version: "Version", effective: "Gültig ab", approved: "Freigegeben durch", page: "Seite" },
};

/**
 * The body in parts a page may be turned between: a paragraph, one item of a
 * list. A heading is held to what stands under it, so it never ends a page; a
 * chapter's own heading prints in the company's colour, the ones inside it in ink.
 */
function partsOf(body) {
  const out = [];
  let over = [];
  for (const chunk of markdownToHtml(body).split(/(?=<h[234]>)/)) {
    const [, level, heading, rest] = /^<h([234])>([\s\S]*?)<\/h\1>([\s\S]*)$/.exec(chunk) || [null, null, null, chunk];
    if (heading) over.push(level === "2" ? `<span class="accent">${heading}</span>` : heading);
    const parts = htmlParts(rest).map((html) => ({ html }));
    if (!parts.length) continue;
    out.push(...parts.map((part, i) => (i === 0 && over.length ? { ...part, head: { html: over.join("<br>") } } : part)));
    over = [];
  }
  // A heading somebody left with nothing under it still prints.
  return over.length ? [...out, { html: `<b>${over.join("<br>")}</b>`, apart: true }] : out;
}

/**
 * @param {object} doc   { kind, lang, title, summary, body, version_label, effective_on, approved_by }
 * @param {object} cfg   the renderer's resolved letterhead config
 * @param {object} entity the issuing company, as the template service resolved it
 */
function build(doc, cfg, entity) {
  const L = LABELS[doc.lang] || LABELS.en;
  const letter = { pt: s.LETTER, again: false };
  return s.print({
    title: doc.title, number: null, docTitle: doc.title,
    blocks: [
      s.facts([
        [L.version, doc.version_label],
        [L.effective, doc.effective_on ? k.dateFmt(doc.effective_on) : null],
        [L.approved, doc.approved_by, { span: 2 }],
      ]),
      doc.summary ? s.text(null, [{ html: inline(doc.summary) }], letter) : null,
      s.text(null, partsOf(doc.body), letter),
    ],
    foot: {}, words: { page: L.page }, floor: FLOOR,
    style: ".s-tx a { color: inherit; }",
  }, cfg, entity);
}

module.exports = { build, markdownToHtml, inline };
