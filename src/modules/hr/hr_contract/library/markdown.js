"use strict";

/**
 * Contract markdown to HTML, on the server.
 *
 * The SAME grammar as `client/src/lib/contract-md.ts`, which is what the clause
 * editor reads and writes: blank-line separated blocks, each a paragraph (single
 * newlines are hard breaks), a bullet list (every line starts `-` or `*`) or an
 * ordered list (every line starts `1.` or `1)`); inline `**bold**`, `*italic*`
 * and `_italic_`. Nothing else, on purpose: whatever the editor cannot write,
 * the document must not be able to print, or a clause looks different on paper
 * from the screen it was edited on.
 *
 * Text is escaped before any markup is added, so a clause can never inject
 * HTML into a signed document. Field values are NOT handled here: merge.js
 * swaps each `{token}` for an opaque marker first, renders, and puts the value
 * back afterwards, so a value containing `*` or `_` is printed as typed.
 */

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const BULLET = /^[-*]\s+/;
const ORDERED = /^\d+[.)]\s+/;

/** One line of inline markdown, escaped, to HTML. */
function inline(text) {
  const pattern = /(\*\*[^*]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)/;
  let rest = String(text ?? "");
  let out = "";
  while (rest.length) {
    const m = pattern.exec(rest);
    if (!m) {
      out += esc(rest);
      break;
    }
    if (m.index > 0) out += esc(rest.slice(0, m.index));
    const tok = m[0];
    out += tok.startsWith("**")
      ? `<strong>${esc(tok.slice(2, -2))}</strong>`
      : `<em>${esc(tok.slice(1, -1))}</em>`;
    rest = rest.slice(m.index + tok.length);
  }
  return out;
}

/** Split markdown into its blocks: `{ type: "p" | "ul" | "ol", lines }`. */
function blocks(md) {
  const text = String(md ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  const out = [];
  for (const raw of text.split(/\n{2,}/)) {
    const block = raw.trim();
    if (!block) continue;
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.every((l) => BULLET.test(l))) out.push({ type: "ul", lines: lines.map((l) => l.replace(BULLET, "")) });
    else if (lines.every((l) => ORDERED.test(l))) out.push({ type: "ol", lines: lines.map((l) => l.replace(ORDERED, "")) });
    else out.push({ type: "p", lines });
  }
  return out;
}

/** Contract markdown to HTML: `<p>`, `<ul>`, `<ol>`, `<strong>`, `<em>`, `<br>`. */
function toHtml(md) {
  return blocks(md)
    .map((b) => {
      if (b.type === "p") return `<p>${b.lines.map(inline).join("<br>")}</p>`;
      const items = b.lines.map((l) => `<li>${inline(l)}</li>`).join("");
      return b.type === "ul" ? `<ul>${items}</ul>` : `<ol>${items}</ol>`;
    })
    .join("");
}

/** Contract markdown to plain text, for a search index or a signature payload. */
function toText(md) {
  return blocks(md)
    .map((b) => b.lines.map((l, i) => {
      const plain = l.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*\n]+)\*|_([^_\n]+)_/g, (_m, a, b2) => a || b2);
      if (b.type === "ul") return `- ${plain}`;
      if (b.type === "ol") return `${i + 1}. ${plain}`;
      return plain;
    }).join("\n"))
    .join("\n\n");
}

/**
 * The blank lines the grammar asks for, put into a text that lacks them.
 *
 * A procedure drafted by AI runs a sentence straight into its list. The blocks
 * above are split on blank lines, so that list printed as one paragraph of
 * lines. No word moves. The editor does the same on its side
 * (`client/src/lib/plain-md.ts`).
 */
function spaced(md) {
  const kindOf = (l) => (!l.trim() ? "blank" : BULLET.test(l.trim()) ? "ul" : ORDERED.test(l.trim()) ? "ol" : "text");
  const out = [];
  let prev = "blank";
  for (const line of String(md ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const kind = kindOf(line);
    if (kind !== "blank" && prev !== "blank" && kind !== prev) out.push("");
    out.push(line);
    prev = kind;
  }
  return out.join("\n");
}

module.exports = { spaced, toHtml, toText, inline, blocks, esc };
