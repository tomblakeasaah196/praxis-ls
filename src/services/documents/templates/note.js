"use strict";

/**
 * One person's note from My Notes, on the company's letterhead (owner decision,
 * 25/12/2026). It reads as the note does on screen: headings, points, ticked
 * and unticked boxes, starred lines on their tint with a star in the margin,
 * and a sentence taken from a document with its name and page under it.
 *
 * It carries no number, no seal and no signature: it is what somebody wrote
 * down, and it says who and when. The note prints in the words it was written
 * in; only what stands around them follows the language asked for.
 *
 * PURE. The document it draws is the one `cleanDoc` stores (@praxis/shared
 * schemas/my-note.js), so there is no node or mark here it can be given and not
 * draw. Everything a person typed is escaped.
 */

const k = require("./kit");

const L = (en, fr) => ({ en, fr });
const WORDS = {
  note: L("Note", "Note"),
  by: L("Written by", "Rédigé par"),
  on: L("Last changed", "Modifiée le"),
  about: L("About", "Concerne"),
  page: L("Page", "Page"),
  of: L("of", "sur"),
};

/** What a line was taken from, under it. */
const source = (from, w) => (from ? `<span class="src">${k.esc(from.name)} · ${w(WORDS.page).toLowerCase()} ${from.page}</span>` : "");

const MARK = { bold: "b", italic: "i", underline: "u", strike: "s", highlight: "mark" };

function inline(nodes) {
  return (nodes || []).map((n) => {
    if (n.type === "hardBreak") return "<br>";
    return (n.marks || []).reduce(
      (html, m) => (m.type === "link" ? `<a href="${k.esc(m.attrs.href)}">${html}</a>` : MARK[m.type] ? `<${MARK[m.type]}>${html}</${MARK[m.type]}>` : html),
      k.esc(n.text || ""),
    );
  }).join("");
}

const STAR = '<svg class="st" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>';
const BOX = (done) =>
  `<svg class="bx" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/>${done ? '<path d="M7.5 12.3l3.1 3.1 6-6.6"/>' : ""}</svg>`;

function block(n, w) {
  if (n.type === "paragraph" || n.type === "heading") {
    const tag = n.type === "heading" ? "h2" : "p";
    const { starred, from } = n.attrs || {};
    const is = [starred && "on", from && "quote"].filter(Boolean).join(" ");
    return `<${tag}${is ? ` class="${is}"` : ""}>${starred ? STAR : ""}${inline(n.content) || "&nbsp;"}${source(from, w)}</${tag}>`;
  }
  const items = (n.content || []).map((i) => {
    const done = i.attrs && i.attrs.checked === true;
    const inside = (i.content || []).map((x) => block(x, w)).join("");
    return n.type === "taskList" ? `<li class="${done ? "done" : ""}">${BOX(done)}<div>${inside}</div></li>` : `<li>${inside}</li>`;
  }).join("");
  if (n.type === "orderedList") return `<ol>${items}</ol>`;
  return `<ul${n.type === "taskList" ? ' class="todo"' : ""}>${items}</ul>`;
}

function style(cfg, fonts) {
  const c = { ...k.defaults(), ...cfg };
  const face = (name) => (name ? `'${String(name).replace(/'/g, "")}', ${c.font}` : c.font);
  const ink = k.accentInk(c.accent);
  return `<style>
    .nt { font-family: ${face(fonts.body)}; font-size: 11pt; line-height: 1.5; margin: 5mm 0 0; padding-left: 7mm; overflow-wrap: anywhere; }
    .nt p { margin: 0 0 1.6mm; orphans: 2; widows: 2; }
    .nt h2 { font-family: ${face(fonts.display)}; font-size: 12.5pt; margin: 5mm 0 1.6mm; break-after: avoid; }
    .nt ul, .nt ol { margin: 0 0 2mm; padding-left: 6mm; }
    .nt li { margin: 0 0 0.8mm; }
    .nt li p { margin: 0 0 0.8mm; }
    .nt li::marker { color: ${ink}; }
    .nt ul.todo { list-style: none; padding-left: 0; }
    .nt ul.todo > li { display: flex; gap: 2.4mm; }
    .nt ul.todo > li > div { flex: 1; min-width: 0; }
    .nt .bx { flex: none; width: 4mm; height: 4mm; margin-top: 0.8mm; fill: none; stroke: ${c.muted}; stroke-width: 1.8; }
    .nt .done > .bx { stroke: ${ink}; }
    .nt .done > div > p:first-child { color: ${c.muted}; text-decoration: line-through; }
    .nt .on { background: ${c.accent}14; border-radius: 1mm; box-shadow: 0 0 0 0.7mm ${c.accent}14; }
    .nt .st { position: absolute; left: 0; width: 4mm; height: 4mm; margin-top: 0.8mm; fill: ${c.accent}; }
    .nt .quote { border-left: 0.8mm solid ${c.accent}; padding: 0.6mm 0 0.6mm 3mm; }
    .nt .src { display: block; margin-top: 0.6mm; font-size: 9pt; color: ${ink}; }
    .nt mark { background: ${c.accent}33; color: inherit; }
    .nt a { color: ${ink}; }
  </style>`;
}

const foot = (cfg, w) => {
  const c = { ...k.defaults(), ...cfg };
  return `<div style="width:100%;font-size:7.5pt;color:${c.muted};padding:0 ${c.margin_mm}mm;text-align:right;font-family:sans-serif;">`
    + `${w(WORDS.page)} <span class="pageNumber"></span> ${w(WORDS.of)} <span class="totalPages"></span></div>`;
};

/**
 * @param {{ title: string, doc: object, links: {label: string}[], author: string, updated_at: string|Date }} note
 * @param {object} cfg     the kit's merged settings, as resolveCfg gives them
 * @param {object} entity
 * @param {{ body?: string|null, display?: string|null }} [fonts]  the Appearance fonts
 */
function toHtml(note, cfg = {}, entity = {}, fonts = {}) {
  const w = (pair) => (cfg.language === "fr" ? pair.fr : pair.en);
  const zone = cfg.time_zone || k.DEFAULT_TIME_ZONE;
  const at = new Date(note.updated_at);
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
  const title = note.title || w(WORDS.note);
  const meta = [
    [WORDS.by, note.author],
    [WORDS.on, `${k.dateFmt(at, zone)} ${clock}`],
    [WORDS.about, (note.links || []).map((l) => l.label).join(", ")],
  ];
  const body = [
    `<meta name="praxis-page-footer" content="${k.esc(foot(cfg, w))}">`,
    style(cfg, fonts),
    k.standardHead(entity, cfg, { title: L(title, title), meta }),
    `<div class="nt">${(note.doc.content || []).map((n) => block(n, w)).join("")}</div>`,
  ].join("");
  return k.shell(title, body, cfg);
}

module.exports = { toHtml };
