/**
 * Typed text with its lists, as HTML (end-to-end test row E2E-12, owner
 * 17/12/2026): "if we use bullet points it should be used on the quotation.
 * If we use numbering it should appear like that on what we print."
 *
 * A person types plain text in a box. This prints it as typed:
 *
 *   - Item, * Item, • Item, ▪ Item, ◦ Item   a bullet list
 *   1. Item, 1) Item                         a numbered list, starting at the
 *                                            number typed, so "3." starts at 3
 *   a. Item, a) Item                         a lettered list (a, b, c)
 *   indented by two spaces or a tab          one level deeper (a sub list)
 *   any other line                           a paragraph line; a blank line
 *                                            ends the paragraph
 *
 * Everything is escaped first; nothing a person types becomes markup. The
 * output is plain <p>, <ul>, <ol> and <li>, styled by the caller.
 */
"use strict";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// A typed en dash (U+2013) is a bullet too, written as an escape here.
const BULLET = /^([-*\u2022\u25aa\u25e6\u2013])\s+(.*)$/;
const NUMBER = /^(\d{1,4})[.)]\s+(.*)$/;
const LETTER = /^([a-zA-Z])[.)]\s+(.*)$/;

/** The indent level of a raw line: a tab or two spaces per level. */
function levelOf(raw) {
  const lead = raw.match(/^[\t ]*/)[0].replace(/\t/g, "  ");
  return Math.floor(lead.length / 2);
}

/** One line read: a list item (kind, start, text, level) or plain text. */
function readLine(raw) {
  const level = levelOf(raw);
  const body = raw.trim();
  let m = body.match(BULLET);
  if (m) return { item: true, kind: "ul", text: m[2], level };
  m = body.match(NUMBER);
  if (m) return { item: true, kind: "ol", start: Number(m[1]), text: m[2], level };
  m = body.match(LETTER);
  if (m) {
    const lower = m[1] === m[1].toLowerCase();
    return { item: true, kind: "ol", type: lower ? "a" : "A", start: m[1].toLowerCase().charCodeAt(0) - 96, text: m[2], level };
  }
  return { item: false, text: body, level };
}

/**
 * The HTML of a typed text, or "" when it is empty. `cls` is added to the
 * paragraphs and lists, so a document can style them.
 */
function listHtml(text, { cls = "" } = {}) {
  const source = String(text || "").replace(/\r\n?/g, "\n");
  if (!source.trim()) return "";
  const klass = cls ? ` class="${esc(cls)}"` : "";
  const out = [];
  let para = [];
  // The open lists, innermost last: { kind, type, level }.
  const stack = [];
  const flushPara = () => {
    if (para.length) out.push(`<p${klass}>${para.map(esc).join("<br>")}</p>`);
    para = [];
  };
  const closeTo = (level) => {
    while (stack.length && stack[stack.length - 1].level >= level) {
      out.push(`</li></${stack.pop().kind}>`);
    }
  };
  const open = (l) => {
    const attrs = [];
    if (l.kind === "ol" && l.start && l.start !== 1) attrs.push(`start="${l.start}"`);
    if (l.type) attrs.push(`type="${l.type}"`);
    out.push(`<${l.kind}${klass}${attrs.length ? ` ${attrs.join(" ")}` : ""}><li>${esc(l.text)}`);
    stack.push({ kind: l.kind, type: l.type || null, level: l.level });
  };

  for (const raw of source.split("\n")) {
    if (!raw.trim()) {
      flushPara();
      closeTo(0);
      continue;
    }
    const l = readLine(raw);
    if (!l.item) {
      // A plain line under a list item, indented, continues that item.
      if (stack.length && l.level > 0) {
        out.push(`<br>${esc(l.text)}`);
        continue;
      }
      closeTo(0);
      para.push(l.text);
      continue;
    }
    flushPara();
    // Deeper than any open list is one level deeper, never a jump of two.
    const top = stack[stack.length - 1];
    if (top && l.level > top.level) {
      open({ ...l, level: top.level + 1 });
      continue;
    }
    closeTo(l.level + 1);
    const same = stack[stack.length - 1];
    if (same && same.level === l.level && same.kind === l.kind && (same.type || null) === (l.type || null)) {
      out.push(`</li><li>${esc(l.text)}`);
    } else {
      closeTo(l.level);
      open({ ...l, level: stack.length ? stack[stack.length - 1].level + 1 : 0 });
    }
  }
  flushPara();
  closeTo(0);
  return out.join("");
}

const BLOCK = /<div class="val block"([^>]*)>([\s\S]*?)<\/div>|<p>([\s\S]*?)<\/p>|<(ul|ol)>([\s\S]*?)<\/\4>/g;

/**
 * Text already made into HTML (hr_contract/library/markdown.js), as the parts a
 * page may stop between: each paragraph, and each item of a list under its own
 * bullet or number. A list a contract editor can click on keeps its mark on
 * every item. Anything else is one part, as it stands.
 */
function htmlParts(html) {
  const found = [...String(html || "").matchAll(BLOCK)];
  if (!found.length) return String(html || "").trim() ? [html] : [];
  return found.flatMap(([, mark, block, paragraph, list, items]) => {
    if (block !== undefined) return htmlParts(block).map((part) => `<div class="val block"${mark}>${part}</div>`);
    if (paragraph !== undefined) return [paragraph];
    return [...items.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item], i) => `<${list} class="q-p"${list === "ol" && i ? ` start="${i + 1}"` : ""}><li>${item}</li></${list}>`);
  });
}

module.exports = { listHtml, readLine, htmlParts };
