/**
 * THE SHEET: the approved payslip's look, as parts every document is built from
 * (owner, 22 Dec 2026: "the current payslip, approved by the MD, is the design
 * every document in the app follows", and one page unless the content is truly
 * long). `payslip.js` is the reference; the sizes in `M` are its sizes.
 *
 * ── WHAT A DOCUMENT LOOKS LIKE ─────────────────────────────────────────────
 *
 *   the letterhead, the name in the middle, the number under it in the accent
 *   facts      ruled cells, a small label over a bold value, or room to write one
 *   table      one frame, a grey heading band, tight rows; it takes the page's
 *              slack, so a short document reads as a form with room to spare
 *   summary    the figures abreast, the one that matters tinted and in words
 *   text       a label band over notes, terms, a letter's paragraphs
 *   ticks      a checklist: every choice printed, the chosen ones ticked
 *   sign       one box per party, the same height signed or not
 *   the foot   the legal numbers on the left, the page on the right
 *
 * ── ONE PAGE ───────────────────────────────────────────────────────────────
 *
 * Every size follows `--k`, and `k` is solved from the content before anything
 * is rendered: each part knows its height at any `k`, from the numbers its own
 * CSS is written with and from the width of the words in it (text-width.js).
 * `pdf.service.holdToSheets` is the second line, for the last millimetre.
 *
 * ── AND WHEN IT TRULY DOES NOT FIT ─────────────────────────────────────────
 *
 * Nothing prints smaller than READABLE, which is the approved payslip's own
 * size. Past it the document takes another page: the table and long texts
 * break between rows and between paragraphs, the table's headings and the
 * current family are repeated, each following page opens with the mark and the
 * document's name and number, and the last page is never nearly empty.
 *
 * Everything a record carries is escaped here. The only raw markup is what a
 * caller passes under a name that says so (`html`).
 */
"use strict";

const k = require("./kit");
const { formatSignerName, formatSignerRole } = require("../../signatures/names");
const { listHtml, readLine } = require("./list-text");
const { MM_PER_PT, widthMm, lines, htmlLines } = require("./text-width");

/** The smallest a document sets its type, against the sizes below. */
const READABLE = 0.7;
/** The type of a letter's or an agreement's own paragraphs, in points at k = 1. */
const LETTER = 9;

/** Every size of the sheet at k = 1: millimetres, points and leadings. */
const M = {
  gap: 2.2, // above every block
  rule: 0.25, // a frame's line
  band: { pt: 6.4, lead: 1.5, pad: 0.9 },
  fact: { padY: 1, padX: 2.2, key: 6.2, keyLead: 1.3, val: 8.2, valLead: 1.3, sub: 7 },
  cell: { padY: 0.55, padX: 1.6, pt: 7.6, lead: 1.3, note: 6.6, hair: 0.15, indent: 3 },
  head: { pt: 6.2, lead: 1.5, pad: 1, spacing: 0.06 },
  group: { pt: 6.4, lead: 1.3, top: 0.9, bottom: 0.7, drop: 0.45 }, // `drop`: how far its name goes down to stand on the line of its own figures
  sum: { padY: 1.6, padX: 2.2, key: 6.2, val: 10.5, net: 15, lead: 1.5, words: 6.6, wordsLead: 1.3, gap: 0.4 },
  text: { padY: 1.6, padX: 2.2, pt: 7.8, lead: 1.35, key: 6.2, keyLead: 1.5, gap: 1, indent: 4 },
  article: { top: 1.8, bottom: 0.5, no: 6.6, spacing: 0.1, gap: 2 }, // an article's heading over its first paragraph
  sign: { padY: 1.6, padX: 2.2, hint: 7, hintLead: 1.35, line: 7.4, lineLead: 1.5 },
  tick: { box: 3.6, gapY: 0.7, gapX: 3 }, // a ticked box with its margin; between two choices
  pair: 3, // between two blocks abreast
  run: { mark: 9, pt: 9, gap: 1.6 }, // the head of a following page
};

const L = (fr, en) => ({ fr, en });
const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const word = (label, lang) => (typeof label === "string" ? k.esc(label) : k.t(label, lang));
const plain = (label, lang) => (typeof label === "string" ? label : (lang === "fr" ? label.fr ?? label.en : label.en ?? label.fr) || "");
/** What stands under a name, on one line: an address, a tax number. "NIU M0123" never parts from its number. */
const underName = (list) => (list || []).filter(has).map((said) => String(said).replace(/^(NIU|RCCM) /, "$1\u00a0")).join(" · ");
const strip = (html) => String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");

/**
 * Every rule on the sheet is thinner than a pixel in its own unit, and the
 * browser draws one at a whole pixel, at any size. The heights count that.
 */
const PX = 25.4 / 96;

/** One line of type, in millimetres at k = 1. */
const line = (pt, lead) => pt * MM_PER_PT * lead;
const cmm = (n) => `calc(${Math.round(n * 1000) / 1000}mm * var(--k))`;
const cpt = (n) => `calc(${n}pt * var(--k))`;
/** A label band across `width` millimetres, a long name on as many lines as it takes. */
const bandMm = (label, kk, width, lang) => (lines(plain(label, lang), { mm: width - 2 * PX - 2 * M.fact.padX * kk, pt: M.band.pt * kk, bold: true, upper: true, spacing: 0.1 })
  * line(M.band.pt, M.band.lead) + 2 * M.band.pad) * kk + PX;
const frameMm = (kk) => M.gap * kk + 2 * PX;

/**
 * A figure for proportional or large type: the kit's narrow no-break space is
 * no gap at all in bold sans, so the groups take a full one, as on the payslip.
 */
const fig = (value) => String(value).replace(/\u202f/g, "\u00a0");

/** What stands between a label and its value on one line: French puts a space before its colon. */
const colon = (lang) => (lang === "fr" ? "\u00a0:" : ":");

/* ── facts ───────────────────────────────────────────────────────────────── */

/** Lines taken by things of these widths, set one after the other and never broken. */
const flow = (widths, mm) => widths.reduce((at, w) => (at.used && at.used + w > mm ? { n: at.n + 1, used: w } : { n: at.n, used: at.used + w }), { n: 1, used: 0 }).n;

/**
 * Ruled cells: `cells` = [[label, value, { span, sub, html, ref, plain, mono,
 * keep, write, choices }]], `sub` being a smaller line under the value (an
 * address under a name). A cell with nothing to say is left out, and a block
 * with no cells is null. The last cell of each row runs to the edge, so no empty
 * box is ruled. `note` prints small under the last row, inside the frame.
 * `widths` sets the cells in order in twelfths of the page, for a row that four
 * equal columns would break in two.
 *
 * On a form the question stays when the answer is missing: `keep` prints the
 * cell empty. `write` is the height in millimetres it keeps to be filled in by
 * hand (a pen does not shrink with the type), the value being the unit at its
 * end, if any. `choices` = [{ on, label }] prints every choice with its box,
 * ticked or not, as the value.
 *
 * `under` is a line of the document's own words closing the block (a contract's
 * "hereinafter referred to as the Employee"), at the size `pt` its text is set.
 */
function facts(cells, { label = null, cols: equal = 4, widths = null, note = null, under = null } = {}) {
  const cols = widths ? 12 : equal;
  const set = widths ? (cells || []).map((c, i) => (Array.isArray(c) ? [c[0], c[1], { ...c[2], span: widths[i] }] : c)) : cells || [];
  const list = set.filter((c) => Array.isArray(c) && (has(c[1]) || (c[2] && (c[2].keep || c[2].write || c[2].choices))));
  if (!list.length) return null;
  const rows = [];
  let row = [];
  let used = 0;
  for (const [key, value, opt = {}] of list) {
    const span = Math.min(cols, Math.max(1, Number(opt.span) || 1));
    if (used + span > cols) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push({ key, value, opt, span });
    used += span;
  }
  rows.push(row);
  for (const r of rows) r[r.length - 1].span += cols - r.reduce((n, c) => n + c.span, 0);
  const F = M.fact;
  const valueMm = (c, kk, mm) => {
    if (c.opt.write) return Number(c.opt.write);
    if (c.opt.choices) {
      return flow(c.opt.choices.map((x) => (M.tick.box + M.tick.gapX) * kk + widthMm(x.label, { pt: F.val * kk, bold: Boolean(x.on) })), mm) * line(F.val, F.valLead) * kk;
    }
    const shown = !has(c.value) ? "\u00a0" : c.opt.html ? strip(c.value) : c.value;
    return lines(shown, { mm, pt: F.val * kk, bold: !c.opt.plain, mono: Boolean(c.opt.ref || c.opt.mono) }) * line(F.val, F.valLead) * kk;
  };
  const noteMm = (kk, width) => (has(note) ? lines(note, { mm: width - 2 * PX - 2 * F.padX * kk, pt: F.sub * kk }) * line(F.sub, F.valLead) * kk + 2 * F.padY * kk + PX : 0)
    + (under && has(under.html) ? paraMm(under.html, kk, width - 2 * PX - 2 * F.padX * kk, under.pt, true) + 2 * F.padY * kk + PX : 0);
  const valueHtml = (c) => {
    if (c.opt.write) return `<div class="wr" style="height:${Number(c.opt.write)}mm">${has(c.value) ? k.esc(c.value) : ""}</div>`;
    if (c.opt.choices) return `<div class="v plain">${c.opt.choices.map((x) => `<span class="ch${x.on ? " on" : ""}">${k.tick(Boolean(x.on))}${k.esc(x.label)}</span>`).join("")}</div>`;
    const v = ["v", c.opt.ref ? "ref" : "", c.opt.mono ? "mono" : "", c.opt.plain ? "plain" : ""].filter(Boolean).join(" ");
    return `<div class="${v}">${!has(c.value) ? "&nbsp;" : c.opt.html ? String(c.value) : k.esc(c.value).replace(/\n/g, "<br>")}</div>`;
  };
  return {
    kind: "facts",
    mm(kk, width, lang) {
      const unit = (width - 2 * PX) / cols;
      return frameMm(kk) + (label ? bandMm(label, kk, width, lang) : 0) + rows.reduce((sum, r, i) => sum + Math.max(...r.map((c) => {
        const mm = c.span * unit - 2 * F.padX * kk - PX;
        return lines(plain(c.key, lang), { mm, pt: F.key * kk, upper: true, spacing: 0.08 }) * line(F.key, F.keyLead) * kk
          + valueMm(c, kk, mm)
          + (has(c.opt.sub) ? lines(c.opt.sub, { mm, pt: F.sub * kk }) * line(F.sub, F.valLead) * kk : 0);
      })) + 2 * F.padY * kk + (i < rows.length - 1 ? PX : 0), 0) + noteMm(kk, width);
    },
    html({ lang }) {
      const body = rows.map((r, i) => r.map((c, j) => {
        const cls = ["c", i === rows.length - 1 ? "last-row" : "", j === r.length - 1 ? "end" : ""].filter(Boolean).join(" ");
        const sub = has(c.opt.sub) ? `<div class="sub">${k.esc(c.opt.sub).replace(/\n/g, "<br>")}</div>` : "";
        return `<div class="${cls}"${c.span > 1 ? ` style="grid-column:span ${c.span}"` : ""}><div class="k">${word(c.key, lang)}</div>${valueHtml(c)}${sub}</div>`;
      }).join("")).join("");
      const small = has(note) ? `<div class="s-note">${k.esc(note).replace(/\n/g, "<br>")}</div>` : "";
      const own = under && has(under.html) ? `<div class="s-note own" style="font-size:${cpt(under.pt)}">${under.html}</div>` : "";
      return k.ruledBlock(label, `<div class="facts" style="grid-template-columns:repeat(${cols},1fr)">${body}</div>${small}${own}`, { language: lang }, { bare: true });
    },
  };
}

/* ── the table ───────────────────────────────────────────────────────────── */

/** A total row: bold, ruled above, and never the first row of a page. */
const isTotal = (r) => r.kind === "sub" || r.kind === "soft";
/** The fewest rows worth starting a table for at the foot of a page. */
const MIN_ROWS = 3;

/**
 * The document's table.
 *
 * `columns` = [{ key, label, num, code, ink, muted, weight, min }]. A figure (`num`)
 * or a `code` column is as wide as the widest it holds, or `min` millimetres; the
 * text columns share the rest by `weight`. A code prints small and pale, unless it
 * is a fact the reader looks for (`ink`).
 * `rows` = [{ <key>: text, kind, note, tag, indent }], `kind` being nothing (a
 * line), "group" (a family's name across the table, or beside its own figures
 * when it has some), "sub" (a bold total) or "soft" (a quieter one). `note`
 * prints small under the line's first text and
 * `tag` small beside it: a word or two that say what the line is. `indent` sets
 * a row in by as many steps as it says (true is one), so a tree reads as one.
 * `grow` (the default) lets the frame take the page's slack.
 */
function table(columns, rows, { label = null, grow = true, empty = null } = {}) {
  const cols = columns.filter(Boolean);
  const list = (rows || []).filter(Boolean);
  const main = cols.find((c) => !c.num && !c.code) || cols[0];
  const C = M.cell;
  /** Words where a figure would stand (`{ words }`): in the text's own letters, muted. */
  const worded = (r, c) => Boolean(r[c.key]) && typeof r[c.key] === "object";
  const said = (r, c) => (r[c.key] === null || r[c.key] === undefined ? "" : String(worded(r, c) ? r[c.key].words : r[c.key]));
  const lead = cols.indexOf(main);
  /** Where a family's name stops: at the first figure column, when it has figures of its own. */
  const nameEnd = (r) => (cols.some((c) => c.num && has(said(r, c))) ? cols.findIndex((c, i) => c.num && i > lead) : cols.length);
  /** How far a row is set in, in millimetres at k = 1. Past eight steps the names would have no room. */
  const inset = (r) => Math.min(8, Number(r.indent) || 0) * C.indent;

  /** Each column's width in millimetres at `kk`; the text columns split what the figures leave. */
  const widths = (kk, width, lang) => {
    const inner = width - 2 * PX;
    const own = cols.map((c) => {
      if (!c.num && !c.code) return null;
      const head = widthMm(plain(c.label, lang), { pt: M.head.pt, bold: true, mono: Boolean(c.num), upper: true, spacing: M.head.spacing });
      const widest = list.filter((r) => r.kind !== "group" || c.num)
        .reduce((mm, r) => Math.max(mm, widthMm(said(r, c), { pt: c.code ? 7 : C.pt, mono: Boolean(c.num) && !worded(r, c), bold: isTotal(r) || r.kind === "group" })), head);
      // A hair over the figure's own width, so rounding never wraps a heading.
      return (Math.max(widest, Number(c.min) || 0) * 1.02 + 2 * C.padX + 0.3) * kk;
    });
    const left = inner - own.reduce((n, w) => n + (w || 0), 0);
    const weight = cols.reduce((n, c, i) => n + (own[i] === null ? Number(c.weight) || 1 : 0), 0);
    return own.map((w, i) => (w === null ? (left * (Number(cols[i].weight) || 1)) / weight : w));
  };

  const headMm = (kk, width, lang) => (line(M.head.pt, M.head.lead) + 2 * M.head.pad) * kk + PX + (label ? bandMm(label, kk, width, lang) : 0);
  const rowMm = (r, kk, ws) => {
    if (r.kind === "group") {
      const end = nameEnd(r);
      const n = lines([said(r, main), r.tag, r.cont ? "(continued)" : ""].filter(has).join(" "), { mm: ws.slice(lead, end).reduce((a, w) => a + w, 0) - (2 * C.padX + inset(r)) * kk, pt: M.group.pt * kk, bold: true, upper: true, spacing: 0.08 });
      const name = n * line(M.group.pt, M.group.lead);
      return ((end < cols.length ? Math.max(line(C.pt, C.lead), name + M.group.drop) : name) + M.group.top + M.group.bottom) * kk + PX;
    }
    const bold = isTotal(r);
    const tallest = Math.max(1, ...cols.map((c, i) => {
      if (c.num) return 1;
      const mm = ws[i] - (2 * C.padX + (c === main ? inset(r) : 0)) * kk;
      // The tag is set smaller; measured at the line's own size, it never surprises.
      const n = lines(c === main && has(r.tag) ? `${said(r, c)} ${r.tag}` : said(r, c), { mm, pt: (c.code ? 7 : C.pt) * kk, bold });
      const note = c === main && r.note ? lines(r.note, { mm, pt: C.note * kk }) * (C.note / C.pt) : 0;
      return n + note;
    }));
    return (tallest * line(C.pt, C.lead) + 2 * C.padY) * kk + PX;
  };

  const self = {
    kind: "table",
    grow,
    rows: list,
    mm(kk, width, lang) {
      const ws = widths(kk, width, lang);
      return frameMm(kk) + headMm(kk, width, lang) + (list.length ? list.reduce((n, r) => n + rowMm(r, kk, ws), 0) : rowMm({}, kk, ws));
    },
    html({ k: kk, width, lang }) {
      const ws = widths(kk, width, lang);
      // Figure columns follow --k and the text columns take what they leave, so
      // a sheet tightened at print time keeps its columns.
      const inner = width - 2 * PX;
      const scaled = ws.reduce((n, w, i) => n + (cols[i].num || cols[i].code ? w / kk : 0), 0);
      const share = cols.reduce((n, c) => n + (c.num || c.code ? 0 : Number(c.weight) || 1), 0);
      const group = cols.map((c, i) => `<col style="width:${c.num || c.code
        ? cmm(ws[i] / kk)
        : `calc((${Math.round(inner * 100) / 100}mm - ${Math.round(scaled * 1000) / 1000}mm * var(--k)) * ${((Number(c.weight) || 1) / share).toFixed(4)})`}">`).join("");
      const cls = (c) => [c.num ? "num" : "", c.code ? "code" : "", c.code && c.ink ? "ink" : "", c.muted ? "mut" : ""].filter(Boolean).join(" ");
      const inStyle = (r) => (inset(r) ? ` style="padding-left:${cmm(C.padX + inset(r))}"` : "");
      const th = cols.map((c) => `<th class="${cls(c)}">${word(c.label, lang)}</th>`).join("");
      const body = (list.length ? list : [{ [main.key]: plain(empty || L("Aucune ligne", "No lines"), lang), kind: "none" }]).map((r) => {
        if (r.kind === "group") {
          const end = nameEnd(r);
          const own = cols.slice(end).map((c) => `<td class="${cls(c)}">${k.esc(said(r, c))}</td>`).join("");
          const name = `${k.esc(said(r, main))}${has(r.tag) ? ` <span class="cont">${k.esc(r.tag)}</span>` : ""}${r.cont ? ` <span class="cont">${k.t(L("(suite)", "(continued)"), lang)}</span>` : ""}`;
          return `<tr class="grp">${lead ? `<td colspan="${lead}"></td>` : ""}<td colspan="${end - lead}"${inStyle(r)}>${name}</td>${own}</tr>`;
        }
        const tr = [r.kind === "sub" ? "sub" : "", r.kind === "soft" ? "sub soft" : "", r.kind === "none" ? "mut" : "", r.muted ? "mut" : ""].filter(Boolean).join(" ");
        return `<tr${tr ? ` class="${tr}"` : ""}>${cols.map((c) => {
          const note = c === main && r.note ? `<div class="note">${k.esc(r.note).replace(/\n/g, "<br>")}</div>` : "";
          const tag = c === main && has(r.tag) ? ` <span class="tag">${k.esc(r.tag)}</span>` : "";
          return `<td class="${cls(c)}${worded(r, c) ? " wd" : ""}"${c === main ? inStyle(r) : ""}>${k.esc(said(r, c)).replace(/\n/g, "<br>")}${tag}${note}</td>`;
        }).join("")}</tr>`;
      }).join("");
      return `<div class="s-t">${label ? `<div class="hd">${word(label, lang)}</div>` : ""}<table><colgroup>${group}</colgroup><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`;
    },
    /**
     * As many rows as fit in `room` millimetres, and the rest; null when too
     * few would. A family's name never ends a page and a total never opens one.
     */
    take(kk, width, lang, room) {
      const ws = widths(kk, width, lang);
      let mm = frameMm(kk) + headMm(kk, width, lang);
      let n = 0;
      while (n < list.length && mm + rowMm(list[n], kk, ws) <= room) {
        mm += rowMm(list[n], kk, ws);
        n += 1;
      }
      n = cleanCut(list, n);
      return n < MIN_ROWS ? null : self.cut(n);
    },
    /** The rows before `n`, and the rest under their family's name repeated: its own figures are said once. */
    cut(n) {
      const opts = { label, grow, empty };
      const family = list.slice(0, n).map((r) => r.kind).lastIndexOf("group");
      const inside = family >= 0 && list[n].kind !== "group" && !list.slice(family, n).some(isTotal);
      const once = Object.fromEntries(cols.filter((c) => c.num).map((c) => [c.key, null]));
      const rest = inside ? [{ ...list[family], ...once, cont: true }, ...list.slice(n)] : list.slice(n);
      return [table(columns, list.slice(0, n), opts), table(columns, rest, opts)];
    },
  };
  return self;
}

/** The nearest place at or before `n` where the rows may be parted. */
function cleanCut(list, n) {
  let at = n;
  while (at > 0 && at < list.length && (list[at - 1].kind === "group" || isTotal(list[at]))) at -= 1;
  return at;
}

/* ── the figures ─────────────────────────────────────────────────────────── */

/** Millimetres a figure needs at `pt`, and the point size that fits it in `room`. */
const fitted = (value, pt, room) => {
  const need = widthMm(fig(value), { pt, mono: true, bold: true });
  return need > room ? Math.max(6, Math.floor((pt * room * 10) / need) / 10) : pt;
};

/**
 * The figures abreast, the last one tinted: `cells` = [[label, text, part]],
 * `net` = { label, value, words, note }. A figure too long for its cell is set
 * smaller, never wrapped, and a label that would wrap takes the room the others
 * leave. One that wraps all the same keeps every amount on one line: each label
 * is given as many lines as the longest. `part` prints small under a figure: "of which disbursements, 420 000".
 *
 * `under`: how many cells the figures above this row have, when its last box
 * goes on from theirs (the total, then what is left to pay): the two stand one
 * under the other.
 */
function summary(cells, net, { under = 0 } = {}) {
  const list = (cells || []).filter((c) => Array.isArray(c) && has(c[1]));
  const S = M.sum;
  const WIDE = 1.6;
  const pad = 2 * S.padX;
  /** The cells' widths at k = 1, then the last box's. */
  const widths = (width, lang) => {
    const all = width - 2 * PX;
    const last = (all * WIDE) / (Math.max(list.length, under) + WIDE);
    const even = (all - last) / list.length;
    const needs = list.map(([key]) => widthMm(plain(key, lang), { pt: S.key, upper: true, spacing: 0.08 }) + pad + 0.8);
    const long = needs.filter((need) => need > even);
    const others = (all - last - long.reduce((n, need) => n + need, 0)) / (list.length - long.length);
    const roomy = long.length > 0 && long.length < list.length && needs.every((need) => need > even || need <= others);
    return { cells: needs.map((need) => (roomy ? (need > even ? need : others) : even)), last };
  };
  /** The lines each label is given, so that the amounts under them stand level. */
  const keyLines = (at, kk, lang) =>
    Math.max(1, ...list.map(([key], i) => lines(plain(key, lang), { mm: at.cells[i] - pad * kk, pt: S.key * kk, upper: true, spacing: 0.08 })));
  return {
    kind: "summary",
    mm(kk, width, lang) {
      const at = widths(width, lang);
      const inner = at.last - pad * kk;
      const saidMm = (w, mm) => S.gap + lines(w, { mm, pt: S.words * kk }) * line(S.words, S.wordsLead);
      const small = keyLines(at, kk, lang) * line(S.key, S.lead) + S.gap + line(S.val, S.lead)
        + Math.max(0, ...list.map(([, , part], i) => (has(part) ? saidMm(part, at.cells[i] - pad * kk) : 0)));
      const words = [net.words, net.note].filter(has).reduce((n, w) => n + saidMm(w, inner), 0);
      const big = line(S.key, S.lead) + S.gap + line(S.net, S.lead) + words;
      return frameMm(kk) + (Math.max(list.length ? small : 0, big) + 2 * S.padY) * kk;
    },
    html({ width, lang }) {
      // Sized at k = 1: the cell's padding follows --k and its width does not,
      // so a figure that fits here fits at every tighter setting.
      const at = widths(width, lang);
      const tall = keyLines(at, 1, lang);
      const key = tall > 1 ? ` style="min-height:${tall * S.lead}em"` : "";
      const cell = ([label, value, part], i) => {
        const pt = fitted(value, S.val, at.cells[i] - pad);
        return `<div><div class="k"${key}>${word(label, lang)}</div><div class="v"${pt < S.val ? ` style="font-size:${cpt(pt)}"` : ""}>${k.esc(fig(value))}</div>${has(part) ? `<div class="p">${k.esc(part)}</div>` : ""}</div>`;
      };
      const big = fitted(net.value, S.net, at.last - pad - 0.7);
      const extra = [net.words, net.note].filter(has).map((w) => `<div class="w">${k.esc(w)}</div>`).join("");
      const columns = [...at.cells, at.last].map((mm) => `${Math.round(mm * 100) / 100}fr`).join(" ");
      return `<div class="s-sum" style="grid-template-columns:${columns}">${list.map(cell).join("")}`
        + `<div class="net"><div class="k">${word(net.label, lang)}</div><div class="v"${big < S.net ? ` style="font-size:${cpt(big)}"` : ""}>${k.esc(fig(net.value))}</div>${extra}</div></div>`;
    },
  };
}

/** What a currency is called when an amount is written out: one of it, and several. */
const UNIT_WORDS = {
  XAF: k.CFA_WORDS, XOF: k.CFA_WORDS, EUR: L(["EURO", "EUROS"], ["EURO", "EUROS"]),
  USD: L(["DOLLAR AMÉRICAIN", "DOLLARS AMÉRICAINS"], ["US DOLLAR", "US DOLLARS"]), GBP: L(["LIVRE STERLING", "LIVRES STERLING"], ["POUND STERLING", "POUNDS STERLING"]),
};
function amountInWords(amount, ccy, cfg = {}, decimals = null) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const code = String(ccy || "XAF").toUpperCase();
  const dec = Number.isInteger(decimals) ? decimals : k.isoDecimals(code);
  const unit = k.unitFor(amount, UNIT_WORDS[code] ? UNIT_WORDS[code][lang] : code, lang, dec);
  return k.wordsWithUnit(k.words(amount, lang, dec), unit, lang);
}

/** The label of a figure that names the document's one currency. */
const inCurrency = (label, ccy) => ({ fr: `${label.fr} (${ccy})`, en: `${label.en} (${ccy})` });

/** A figure as typed, whole numbers whole, grouped like the amounts beside it: a quantity, a rate. */
function typedFigure(value, digits, cfg = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const out = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits }).format(n);
  return cfg.language === "fr" ? out : out.replace(",", ".");
}

/**
 * The price of ONE thing. It keeps two decimals in every currency
 * (packages/shared/rules/rounding.js): 3 at 1,250.50 come to 3,752 francs, and
 * "1 251" beside it would not say why. A whole price in francs stays whole; in
 * a currency with cents it shows them, as the amounts beside it do (E2E-120).
 */
function unitFigure(value, cfg = {}, ccy = "XAF") {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  const out = n.toLocaleString("fr-FR", { minimumFractionDigits: Number.isInteger(n) && k.isoDecimals(ccy) === 0 ? 0 : 2, maximumFractionDigits: 2 });
  return cfg.language === "fr" ? out : out.replace(",", ".");
}

/* ── text ────────────────────────────────────────────────────────────────── */

const paraMm = (words, kk, mm, pt = M.text.pt, html = false) => (html ? htmlLines : lines)(words, { mm, pt: pt * kk }) * line(pt, M.text.lead) * kk;
/** A list item set by the caller: its words start after the bullet. */
/** A line that announces the next ("The intern undertakes to:"): no page is turned between the two. */
const ANNOUNCES = /:\s*$/;
const announces = (p) => Boolean(p) && !has(p.typed) && ANNOUNCES.test(String((has(p.html) ? p.html.replace(/<[^>]*>/g, "") : p.text) || "").replace(/&nbsp;/g, " "));
/** Where a page is turned, after `n` parts at most: before a line that announces the next, unless there is nothing else. */
function turnAt(parts, n) {
  let at = n;
  while (at > 0 && announces(parts[at - 1])) at -= 1;
  return at || n;
}
const isItem = (html) => /^(<div[^>]*>)?<(ul|ol)/.test(html);

/**
 * A label band over text. `content` is a list of parts, each one of:
 *   { label, text }   a small label over a line or more
 *   { typed }         what a person typed: paragraphs, bullets, numbering
 *   { html }          a paragraph with markup the caller has escaped
 *   { text }          a plain paragraph
 * Parts with nothing in them are left out, and a block with none is null. A part
 * with a `head` ({ no, html }: "Article 3", "Remuneration") opens an article: its
 * heading stands over it and never ends a page. `apart` sets one off as a heading
 * would, for a closing line that belongs to no article.
 *
 * `reserve` is a height in millimetres the block keeps whatever it holds, so
 * somebody can write in it by hand (a client's reservations at the gate). It
 * does not shrink with the type, since a pen does not, and it prints the block
 * even when nothing was typed. `pt` is the type's size: LETTER for the
 * paragraphs a letter or an agreement is made of, small print otherwise. A text
 * that goes on over the page repeats its label there, unless `again` is false.
 */
function text(label, content, { grow = false, reserve = 0, pt = M.text.pt, again = true } = {}) {
  const parts = (Array.isArray(content) ? content : [content]).filter((p) => p && (has(p.text) || has(p.typed) || has(p.html)));
  if (!parts.length && !reserve) return null;
  const T = M.text;
  const A = M.article;
  /** An article's heading: its number small, in the accent, then its name. */
  const headMm = (head, kk, mm, first) => {
    const no = has(head.no) ? (widthMm(head.no, { pt: A.no * kk, bold: true, upper: true, spacing: A.spacing }) + A.gap * kk) : 0;
    return ((first ? 0 : A.top) + A.bottom) * kk + htmlLines(`<b>${head.html || ""}</b>`, { mm: mm - no, pt: pt * kk }) * line(pt, T.lead) * kk;
  };
  const partMm = (p, kk, mm, first) => {
    const key = (has(p.label) || (p.label && typeof p.label === "object") ? line(T.key, T.keyLead) * kk : 0) + (p.head ? headMm(p.head, kk, mm, first) : 0)
      + (p.apart && !first ? A.top * kk : 0);
    if (has(p.typed)) return key + typedMm(p.typed, kk, mm, pt);
    return key + (has(p.html) ? paraMm(p.html, kk, mm - (isItem(p.html) ? T.indent * kk : 0), pt, true) : paraMm(p.text, kk, mm, pt));
  };
  /** The same block on the following page, holding what is left of it. */
  const goesOn = (list, more = {}) => Object.assign(text(again ? label : null, list, { grow, pt, again, ...more }), { goneOn: true });
  const style = [reserve ? `min-height:${reserve}mm` : "", pt === T.pt ? "" : `font-size:${cpt(pt)}`].filter(Boolean).join(";");
  const self = {
    kind: "text",
    grow,
    parts,
    mm(kk, width, lang) {
      const mm = width - 2 * PX - 2 * T.padX * kk;
      return frameMm(kk) + (label ? bandMm(label, kk, width, lang) : 0) + 2 * T.padY * kk
        + Math.max(reserve, parts.reduce((n, p, i) => n + partMm(p, kk, mm, i === 0), 0) + Math.max(0, parts.length - 1) * T.gap * kk);
    },
    html({ lang }) {
      const body = parts.map((p) => {
        const key = p.label ? `<span class="k">${word(p.label, lang)}</span>` : "";
        if (p.head) return `<div class="ln art"><h3>${has(p.head.no) ? `<span class="no accent">${k.esc(p.head.no)}</span>` : ""}<span>${p.head.html || ""}</span></h3>${p.html}</div>`;
        const ln = `<div class="ln${p.apart ? " apart" : ""}">`;
        if (has(p.typed)) return `${ln}${key}${listHtml(p.typed, { cls: "q-p" })}</div>`;
        return `${ln}${key}${has(p.html) ? p.html : k.esc(p.text).replace(/\n/g, "<br>")}</div>`;
      }).join("");
      return k.ruledBlock(label, `<div class="s-tx"${style ? ` style="${style}"` : ""}>${body}</div>`, { language: lang });
    },
    /** The parts that fit in `room`, cutting one typed text between its lines when it must. */
    take(kk, width, lang, room) {
      const mm = width - 2 * PX - 2 * T.padX * kk;
      let used = frameMm(kk) + (label ? bandMm(label, kk, width, lang) : 0) + 2 * T.padY * kk;
      const fit = [];
      for (let i = 0; i < parts.length; i += 1) {
        const p = parts[i];
        const need = partMm(p, kk, mm, !fit.length) + (fit.length ? T.gap * kk : 0);
        if (used + need <= room) {
          fit.push(p);
          used += need;
          continue;
        }
        if (has(p.typed)) {
          const [now, later] = cutTyped(p.typed, kk, mm, room - used - (p.label ? line(T.key, T.keyLead) * kk : 0) - T.gap * kk, pt);
          if (now) return [text(label, [...fit, { ...p, typed: now }], { grow, pt, again }), goesOn([{ typed: later }, ...parts.slice(i + 1)], { reserve })];
        }
        break;
      }
      if (!fit.length || fit.length === parts.length) return null;
      const at = turnAt(parts, fit.length);
      return [text(label, parts.slice(0, at), { grow, pt, again }), goesOn(parts.slice(at), { reserve })];
    },
    /** The block without its last `n` parts, and those. */
    cut(n) {
      return [text(label, parts.slice(0, parts.length - n), { grow, pt, again }), parts.slice(parts.length - n)];
    },
    goesOn,
  };
  return self;
}

/**
 * A typed text's raw lines with the height each one takes, the space above a
 * new paragraph or list included (`.q-p + .q-p` in the stylesheet).
 */
function typedLines(source, kk, mm, pt) {
  const T = M.text;
  let before = null; // what the line above belongs to: a paragraph, a list, nothing after a blank line
  let first = true;
  return String(source || "").replace(/\r\n?/g, "\n").split("\n").map((raw) => {
    if (!raw.trim()) {
      before = null;
      return { raw, mm: 0 };
    }
    const l = readLine(raw);
    const nested = l.level > 0 && before !== null && before !== "p";
    const now = nested ? before : l.item ? `${l.kind}${l.type || ""}` : "p";
    const space = !first && now !== before ? T.gap * kk : 0;
    before = now;
    first = false;
    const indent = l.item ? (Math.min(l.level, 3) + 1) * T.indent * kk : 0;
    return { raw, mm: space + paraMm(l.text, kk, mm - indent, pt) };
  });
}
const typedMm = (source, kk, mm, pt) => typedLines(source, kk, mm, pt).reduce((n, l) => n + l.mm, 0);

/** The typed lines that fit in `room`, and the rest; [null, all] when under three would. */
function cutTyped(source, kk, mm, room, pt) {
  const list = typedLines(source, kk, mm, pt);
  let used = 0;
  let n = 0;
  while (n < list.length && used + list[n].mm <= room) {
    used += list[n].mm;
    n += 1;
  }
  while (n > 3 && (!list[n - 1].raw.trim() || ANNOUNCES.test(list[n - 1].raw))) n -= 1;
  if (n < 3 || list.length - n < 2) return [null, source];
  return [list.slice(0, n).map((l) => l.raw).join("\n"), list.slice(n).map((l) => l.raw).join("\n").replace(/^\n+/, "")];
}

/* ── a checklist ─────────────────────────────────────────────────────────── */

/**
 * Every choice printed, the chosen ones ticked, `cols` abreast. A form's
 * unticked boxes are part of what is signed: they say what was not asked for.
 *
 * `items` = [{ on, label, write, name }]. An item with a `write` key takes words
 * of its own after its label ("Other regime: IM5"), or a line to write them on by
 * hand when there are none; it carries no box. A ticked item with a `name` says
 * which one it is ("Other: Fumigation certificate"): in its place when that fits
 * on one line there, else on a line of the whole width. `open` is a form nobody has
 * filled in yet: its empty boxes print in full ink, to be ticked by hand.
 */
function ticks(label, items, { cols = 3, open = false } = {}) {
  const list = (items || []).filter(Boolean);
  if (!list.length) return null;
  const T = M.text;
  const K = M.tick;
  const writes = (it) => Object.prototype.hasOwnProperty.call(it, "write");
  const named = (it) => Boolean(it.on) && !writes(it) && has(it.name);
  const words = (it, lang) => `${plain(it.label, lang)}${writes(it) || named(it) ? `${colon(lang)} ${(writes(it) ? it.write : it.name) || ""}` : ""}`;
  const inner = (kk, width) => width - 2 * PX - 2 * T.padX * kk;
  const eachMm = (kk, width) => (inner(kk, width) - (cols - 1) * K.gapX * kk) / cols;
  const wide = (it, kk, width, lang) => named(it) && lines(words(it, lang), { mm: eachMm(kk, width) - K.box * kk, pt: T.pt * kk, bold: true }) > 1;
  return {
    kind: "ticks",
    mm(kk, width, lang) {
      const rows = [];
      let free = 0;
      for (const it of list) {
        const whole = wide(it, kk, width, lang);
        if (whole || !free) {
          rows.push([]);
          free = cols;
        }
        const mm = (whole ? inner(kk, width) : eachMm(kk, width)) - (writes(it) ? 0 : K.box * kk);
        rows.at(-1).push(lines(words(it, lang), { mm, pt: T.pt * kk, bold: it.on || has(it.write) }));
        free = whole ? 0 : free - 1;
      }
      return frameMm(kk) + (label ? bandMm(label, kk, width, lang) : 0) + 2 * T.padY * kk + (rows.length - 1) * K.gapY * kk
        + rows.reduce((n, r) => n + Math.max(...r), 0) * line(T.pt, T.lead) * kk;
    },
    html({ k: kk, width, lang }) {
      const body = list.map((it) => {
        if (named(it)) return `<div class="tk on"${wide(it, kk, width, lang) ? ' style="grid-column:1/-1"' : ""}>${k.tick(true)}<span>${word(it.label, lang)}${colon(lang)} ${k.esc(it.name)}</span></div>`;
        if (!writes(it)) return `<div class="tk ${it.on ? "on" : "off"}">${k.tick(Boolean(it.on))}<span>${word(it.label, lang)}</span></div>`;
        return `<div class="tk"><span class="off">${word(it.label, lang)}${colon(lang)}</span>${has(it.write) ? `<b>${k.esc(it.write)}</b>` : `<span class="wr"></span>`}</div>`;
      }).join("");
      return k.ruledBlock(label, `<div class="s-tk${open ? " open" : ""}" style="grid-template-columns:repeat(${cols},1fr)">${body}</div>`, { language: lang });
    },
  };
}

/* ── two abreast ─────────────────────────────────────────────────────────── */

/**
 * Two (or three) blocks abreast, `ratio` their shares. One of them empty: the
 * others take the width. One much longer than the other: they print one over
 * the other when that is the shorter way.
 */
function pair(blocks, ratio = null) {
  const at = (blocks || []).map((b, i) => [b, ratio ? ratio[i] : 1]).filter(([b]) => b);
  if (!at.length) return null;
  if (at.length === 1) return at[0][0];
  const total = at.reduce((n, [, r]) => n + r, 0);
  const widthsAt = (kk, width) => at.map(([, r]) => ((width - (at.length - 1) * M.pair * kk) * r) / total);
  const beside = (kk, width, lang) => {
    const ws = widthsAt(kk, width);
    return Math.max(...at.map(([b], i) => b.mm(kk, ws[i], lang)));
  };
  const over = (kk, width, lang) => heightOf(at.map(([b]) => b), kk, width, lang);
  return {
    kind: "pair",
    grow: at.some(([b]) => b.grow),
    parts: at.map(([b]) => b),
    mm: (kk, width, lang) => Math.min(beside(kk, width, lang), over(kk, width, lang)),
    html(ctx) {
      if (over(ctx.k, ctx.width, ctx.lang) <= beside(ctx.k, ctx.width, ctx.lang)) return at.map(([b]) => b.html(ctx)).join("");
      const ws = widthsAt(ctx.k, ctx.width);
      return `<div class="s-pair">${at.map(([b, r], i) => `<div class="s-side" style="flex:${r} 1 0">${b.html({ ...ctx, width: ws[i] })}</div>`).join("")}</div>`;
    },
  };
}

/* ── signatures ──────────────────────────────────────────────────────────── */

/** The row of stamps a half-width seal prints above the signature (kit `.seal.narrow`). */
const STAMP_ROW_MM = 21.2;
/** What a seal needs across: its QR, and a person's name beside it. */
const SEAL_WIDE_MM = 56;

/**
 * One box per party: `boxes` = [{ title, seals, says, hint, name, reserve, image, decided, side }].
 *
 * The space is reserved whether or not anybody has signed, so signing never
 * moves the page (the payslip's rule). `reserve` is the height an unsigned box
 * keeps, a seal's by default; a box nobody signs electronically can ask for
 * less. `name` prints under the line, `hint` above the space, and `image` in it
 * (a company's stamp, sent as a picture). `says` is what this person declares by
 * signing, as markup, at the size of a text. `decided` = { name, role, at } is
 * somebody who approved without putting a seal: who, their function and when.
 *
 * The boxes share the width evenly, except where that leaves a seal too little
 * to be read in: with four or five people to sign, a name needs less than a QR.
 *
 * `side` is "theirs" on the box of a client, a supplier or an employee; every
 * other box is ours. `show` = { ours, theirs } is what the company chose to
 * print (Settings, Numbering & Signatures; `cfg.boxes`).
 */
function sign(boxes, { ratio = null, show = null } = {}) {
  const list = (boxes || []).filter((b) => b && (!show || show[b.side || "ours"] !== false));
  if (!list.length) return null;
  const G = M.sign;
  const sealsOf = (b) => (Array.isArray(b.seals) ? b.seals.filter(Boolean) : []);
  const sealed = list.filter((b) => sealsOf(b).length).length;
  /** Each box's part of `room` millimetres, as weights that add up to it. */
  const share = (i, room) => {
    if (ratio) return (room * ratio[i]) / list.reduce((n, _b, j) => n + ratio[j], 0);
    const even = room / list.length;
    if (!sealed || sealed === list.length || even >= SEAL_WIDE_MM) return even;
    return sealsOf(list[i]).length ? SEAL_WIDE_MM : (room - sealed * SEAL_WIDE_MM) / (list.length - sealed);
  };
  const boxMm = (width, i, kk) => share(i, width - (list.length - 1) * M.pair * kk);
  /** Too narrow for the company seal, the signature, the stamp and the QR in one row. */
  const narrow = (width, i, kk) => boxMm(width, i, kk) < 125;
  const wellMm = (b, tight) => (sealsOf(b).length
    ? sealsOf(b).reduce((mm, s) => mm + k.SEAL_MM + (tight && (s.companySealB64 || s.nameStampB64) ? STAMP_ROW_MM : 0), 0)
    : Number(b.reserve) || k.SEAL_MM);
  return {
    kind: "sign",
    mm(kk, width, lang) {
      const band = Math.max(...list.map((b, i) => bandMm(b.title, kk, boxMm(width, i, kk), lang)));
      return frameMm(kk) + band + 2 * G.padY * kk + Math.max(...list.map((b, i) => {
        const mm = boxMm(width, i, kk) - 2 * PX - 2 * G.padX * kk;
        const hint = (b.hint ? lines(plain(b.hint, lang), { mm, pt: G.hint * kk }) * line(G.hint, G.hintLead) * kk : 0)
          + (has(b.says) ? paraMm(b.says, kk, mm, M.text.pt, true) + M.text.gap * kk : 0);
        const name = has(b.name) ? (1.9 + lines(b.name, { mm, pt: G.line * kk }) * line(G.line, G.lineLead)) * kk + PX : 0;
        return hint + wellMm(b, narrow(width, i, kk)) + name;
      }));
    },
    html({ k: kk, width, lang, cfg }) {
      // One name on two lines: both bands are as tall, so the boxes stay level.
      const tall = Math.max(...list.map((b, i) => bandMm(b.title, kk, boxMm(width, i, kk), lang))) - PX;
      const band = list.length > 1 ? ` style="min-height:${cmm(tall / kk)};box-sizing:border-box"` : "";
      return `<div class="strip">${list.map((b, i) => {
        const well = b.image && !sealsOf(b).length
          ? `<div class="s-stamp" style="height:${Number(b.reserve) || k.SEAL_MM}mm"><img src="${k.esc(b.image)}" alt=""></div>`
          : b.decided && !sealsOf(b).length
            ? `<div class="s-dec" style="min-height:${Number(b.reserve) || k.SEAL_MM}mm"><b>${k.esc(formatSignerName(b.decided.name))}</b>${[formatSignerRole(b.decided.role), b.decided.at].filter(has).map((x) => `<div>${k.esc(x)}</div>`).join("")}</div>`
            : k.sealsOrReserve(sealsOf(b), cfg, { titled: true, narrow: narrow(width, i, kk), reserveMm: Number(b.reserve) || k.SEAL_MM });
        const even = !ratio && Math.abs(boxMm(width, i, kk) - boxMm(width, 0, kk)) < 0.01 && Math.abs(boxMm(width, i, kk) * list.length - (width - (list.length - 1) * M.pair * kk)) < 0.1;
        return `<div class="sb"${even ? "" : ` style="flex:${Math.round(boxMm(width, i, kk) * 100) / 100} 1 0"`}><div class="hd"${band}>${word(b.title, lang)}</div><div class="bd">`
          + `${has(b.says) ? `<div class="s-says">${b.says}</div>` : ""}${b.hint ? `<div class="hint">${word(b.hint, lang)}</div>` : ""}<div class="grow2">${well}</div>${has(b.name) ? `<div class="ln">${k.esc(b.name)}</div>` : ""}</div></div>`;
      }).join("")}</div>`;
    },
  };
}

/* ── the page ────────────────────────────────────────────────────────────── */

/*
 * The sheet's colours are custom properties on it, each checked to be a hex
 * colour first: `cfg` is merged from a tenant-saved settings row, and a style
 * attribute is an injection point. Anything else falls back to the default.
 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const colour = (v, fallback) => (HEX.test(String(v || "")) ? v : fallback);
function vars(cfg) {
  const accent = colour(cfg.accent, "#F5821F");
  return `--s-rule:${colour(cfg.rule, "#B7C4D6")};--s-line:${colour(cfg.line, "#E4ECF6")};--s-band:${colour(cfg.band, "#F2F6FB")};`
    + `--s-muted:${colour(cfg.muted, "#6B7A90")};--s-net:color-mix(in srgb, ${accent} 9%, white);--s-accent:${accent};`;
}

/** A box to initial a page in, by hand: it keeps its size whatever the type does. */
const INITIALS_MM = 5;

const STYLE = `<style>
  .sheet + .sheet { break-before: page; page-break-before: always; }
  /* The site under the page's own code stays whole: the block is as wide as its name. */
  .sheet .sfoot .vfy { width: auto; min-width: 22mm; white-space: nowrap; }
  .sheet .sfoot .vfy svg { margin: 0 auto; }
  .sheet .facts .c.end { border-right: 0; }
  .sheet .facts .c { padding: ${cmm(M.fact.padY)} ${cmm(M.fact.padX)}; }
  .sheet .facts .k { line-height: ${M.fact.keyLead}; }
  .sheet .facts .v { font-size: ${cpt(M.fact.val)}; line-height: ${M.fact.valLead}; }
  .sheet .facts .v.mono { font-family: var(--s-mono); }
  .sheet .facts .sub { font-size: ${cpt(M.fact.sub)}; line-height: ${M.fact.valLead}; color: var(--s-muted); overflow-wrap: anywhere; }
  .sheet .facts .wr { display: flex; align-items: flex-end; justify-content: flex-end; font-size: ${cpt(M.fact.sub)}; line-height: ${M.fact.valLead}; color: var(--s-muted); }
  .sheet .facts .ch { display: inline-block; white-space: nowrap; margin-right: ${cmm(M.tick.gapX)}; }
  .sheet .facts .ch.on { font-weight: 700; }
  .s-note { border-top: ${M.rule}mm solid var(--s-rule); padding: ${cmm(M.fact.padY)} ${cmm(M.fact.padX)}; font-size: ${cpt(M.fact.sub)}; line-height: ${M.fact.valLead}; color: var(--s-muted); }
  .s-t { border: ${M.rule}mm solid var(--s-rule); border-radius: 3px; margin-top: ${cmm(M.gap)}; overflow: hidden; }
  .s-t > .hd { background: var(--s-band); border-bottom: ${M.rule}mm solid var(--s-rule); padding: ${cmm(M.band.pad)} ${cmm(M.fact.padX)};
    font-size: ${cpt(M.band.pt)}; line-height: ${M.band.lead}; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; }
  .s-t table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .s-t th { background: var(--s-band); border-bottom: ${M.rule}mm solid var(--s-rule); text-align: left; padding: ${cmm(M.head.pad)} ${cmm(M.cell.padX)};
    font-size: ${cpt(M.head.pt)}; line-height: ${M.head.lead}; font-weight: 700; letter-spacing: ${M.head.spacing}em; text-transform: uppercase; white-space: nowrap; }
  .s-t th.num { text-align: right; }
  .s-t td { padding: ${cmm(M.cell.padY)} ${cmm(M.cell.padX)}; font-size: ${cpt(M.cell.pt)}; line-height: ${M.cell.lead};
    border-bottom: ${M.cell.hair}mm solid var(--s-line); vertical-align: top; overflow-wrap: anywhere; }
  .s-t td.code { color: var(--s-muted); font-variant-numeric: tabular-nums; font-size: ${cpt(7)}; white-space: nowrap; }
  .s-t td.code.ink { color: inherit; }
  .s-t td.mut, .s-t tr.mut td, .s-t td.wd { color: var(--s-muted); }
  .s-t td.wd { font-family: inherit; }
  .s-t .note { font-size: ${cpt(M.cell.note)}; color: var(--s-muted); font-weight: 400; }
  /* No line height of its own: two sizes on one line, each rounded to a pixel, made the row taller than it was worked out. */
  .s-t .tag { font-size: ${cpt(M.cell.note)}; line-height: 0; color: var(--s-muted); font-weight: 400; white-space: nowrap; margin-left: ${cmm(0.6)}; }
  .s-t .cont { font-weight: 400; letter-spacing: 0; text-transform: none; color: var(--s-muted); }
  .s-t tr.grp td { background: var(--s-band); font-size: ${cpt(M.group.pt)}; line-height: ${M.group.lead}; font-weight: 700; letter-spacing: 0.08em;
    text-transform: uppercase; padding-top: ${cmm(M.group.top)}; padding-bottom: ${cmm(M.group.bottom)}; }
  .s-t tr.grp td { vertical-align: baseline; }
  .s-t tr.grp td.num { font-size: ${cpt(M.cell.pt)}; line-height: ${M.cell.lead}; letter-spacing: 0; }
  .s-t tr.sub td { font-weight: 700; border-top: ${M.rule}mm solid var(--s-rule); }
  .s-t tr.sub.soft td { font-weight: 600; color: var(--s-muted); }
  .s-t tbody tr:last-child td { border-bottom: 0; }
  .grow > .s-t { flex: 1 1 auto; }
  .s-sum { display: grid; margin-top: ${cmm(M.gap)}; border: ${M.rule}mm solid var(--s-rule); border-radius: 3px; overflow: hidden; }
  .s-sum > div { padding: ${cmm(M.sum.padY)} ${cmm(M.sum.padX)}; border-right: ${M.rule}mm solid var(--s-rule); min-width: 0; }
  .s-sum > div:last-child { border-right: 0; }
  .s-sum .k { font-size: ${cpt(M.sum.key)}; line-height: ${M.sum.lead}; text-transform: uppercase; letter-spacing: 0.08em; color: var(--s-muted); }
  .s-sum .v { font-family: var(--s-mono); font-variant-numeric: tabular-nums; font-size: ${cpt(M.sum.val)}; line-height: ${M.sum.lead}; font-weight: 700;
    margin-top: ${cmm(M.sum.gap)}; white-space: nowrap; }
  .s-sum .net { background: var(--s-net); border-left: 0.7mm solid var(--s-accent); }
  .s-sum .net .v { font-size: ${cpt(M.sum.net)}; }
  .s-sum .w, .s-sum .p { font-size: ${cpt(M.sum.words)}; line-height: ${M.sum.wordsLead}; color: var(--s-muted); margin-top: ${cmm(M.sum.gap)}; }
  .s-tx { font-size: ${cpt(M.text.pt)}; line-height: ${M.text.lead}; }
  .s-tx .ln + .ln { margin-top: ${cmm(M.text.gap)}; }
  .s-tx .k { display: block; font-size: ${cpt(M.text.key)}; line-height: ${M.text.keyLead}; text-transform: uppercase; letter-spacing: 0.08em; color: var(--s-muted); }
  .s-tx p, .s-tx ul, .s-tx ol { margin: 0; }
  .s-tx ul, .s-tx ol { padding-left: ${cmm(M.text.indent)}; }
  .s-tx .ln > .q-p + .q-p, .s-tx .ln > p + p { margin-top: ${cmm(M.text.gap)}; }
  .s-tx .ln + .ln.art, .s-tx .ln + .ln.apart { margin-top: ${cmm(M.text.gap + M.article.top)}; }
  .s-tx .art h3 { display: flex; align-items: baseline; gap: ${cmm(M.article.gap)}; margin: 0 0 ${cmm(M.article.bottom)}; font-size: inherit; line-height: inherit; font-weight: 700; }
  .s-tx .art .no { flex: none; font-size: ${cpt(M.article.no)}; line-height: 0; letter-spacing: ${M.article.spacing}em; text-transform: uppercase; }
  .s-note.own { color: inherit; line-height: ${M.text.lead}; }
  .s-says { font-size: ${cpt(M.text.pt)}; line-height: ${M.text.lead}; margin-bottom: ${cmm(M.text.gap)}; }
  .s-ini { flex: none; display: flex; align-items: center; gap: 1.5mm; }
  .s-ini i { display: inline-block; box-sizing: border-box; width: 9mm; height: ${INITIALS_MM}mm; border: ${M.rule}mm solid var(--s-rule); border-radius: 0.6mm; }
  .s-tk { display: grid; gap: ${cmm(M.tick.gapY)} ${cmm(M.tick.gapX)}; font-size: ${cpt(M.text.pt)}; line-height: ${M.text.lead}; }
  .s-tk .tk { display: flex; align-items: baseline; min-width: 0; }
  .s-tk .tk.on { font-weight: 700; }
  .s-tk .off { color: var(--s-muted); }
  .s-tk.open .off { color: inherit; }
  .s-tk .tk b { margin-left: ${cmm(1)}; }
  .s-tk .tick { flex: none; }
  .s-tk .wr { flex: 1 1 auto; margin-left: ${cmm(1)}; border-bottom: ${M.cell.hair}mm solid var(--s-rule); }
  .s-pair { display: flex; gap: ${cmm(M.pair)}; align-items: stretch; }
  .s-side { min-width: 0; display: flex; flex-direction: column; }
  .s-side > * { flex: 1 1 auto; }
  .grow > .s-pair { flex: 1 1 auto; }
  .s-run { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 0.7mm solid var(--s-accent); padding-bottom: ${cmm(M.run.gap)}; }
  .s-run img { height: ${M.run.mark}mm; width: auto; max-width: 50mm; object-fit: contain; object-position: left bottom; display: block; }
  .s-run .nm { font-weight: 800; font-size: ${cpt(M.run.pt)}; }
  .s-run .t { font-weight: 800; font-size: ${cpt(M.run.pt)}; line-height: 1.3; letter-spacing: 0.14em; text-transform: uppercase; }
  .s-run .no { font-family: var(--s-mono); letter-spacing: 0.02em; margin-left: ${cmm(2.4)}; }
  /* Set in points, as the seals beside it are: a signature never shrinks. */
  .s-dec { font-size: 7pt; line-height: 1.35; margin-top: 1.4mm; }
  .s-dec b { display: block; font-size: 8pt; }
  .s-stamp img { display: block; max-width: 100%; max-height: 100%; object-fit: contain; object-position: left top; }
  .s-end { margin-top: auto; }
</style>`;

const PAGE = L("Page", "Page");
const VERIFY_AT = L("Vérifiez sur", "Verify at");

/**
 * The company's mark as the first page's letterhead prints it, or null when that
 * letterhead shows none. The following pages carry the same picture, or the
 * company's name: never a logo of their own.
 */
const markOf = (entity, cfg) => k.composed(entity, cfg).header.find((b) => b.visible && b.kind === "image" && b.lines.length) || null;

/** The heights of the page's own parts at `kk`: the head, the following pages' head, the foot. */
function shellHeights({ entity, cfg, lang, title, number, foot }) {
  const width = pageWidthMm(cfg);
  const shell = k.shellMm(entity, cfg, { bank: foot.bank });
  const mark = markOf(entity, cfg);
  const markMm = mark ? Number(mark.height_mm) || 15 : 0;
  const name = plain(title, lang);
  const first = (kk) => {
    // Beside the identity column the mark sets the head's height once the type
    // has shrunk below it, whatever the two measured at full size.
    const head = Math.max(shell.headScaling * kk + shell.fixed, markMm ? markMm + 1.4 : 0);
    const title14 = lines(name, { mm: width, pt: 14 * kk, bold: true, upper: true, spacing: 0.18 }) * line(14, 1.15) * kk;
    return head + 2.6 * kk + title14 + (number ? 0.6 + line(11, 1.5) * kk : 0);
  };
  const next = (kk) => Math.max(markMm ? M.run.mark : 0, line(M.run.pt, 1.3) * kk) + M.run.gap * kk + 0.7;
  const custom = cfg.footer_text ? lines(cfg.footer_text, { mm: width * 0.7, pt: 7 }) * line(7, 1.45) : 0;
  // The page's own code: the symbol, the code to type, then "Verify at" over the site.
  const coded = foot.verify && foot.verify.code && !foot.signed && cfg.show && cfg.show.qr;
  const code = (kk) => (coded ? 22 + 0.8 + line(5.5, 1.45) + 2 * line(7, 1.45) * kk : 0);
  const byHand = k.barcodeMm(cfg);
  /** The foot; the code, or where to type one, is on the last page alone, a pen signature's own mark on each. */
  const end = (kk, last = true) => (2.2 + 1.4) * kk + PX
    + Math.max(byHand, (shell.foot + custom) * kk, (1 + [foot.provenance, last && foot.signed].filter(Boolean).length) * line(7, 1.45) * kk, last ? code(kk) : 0, foot.initials ? INITIALS_MM : 0);
  return { first, next, end };
}

/** The printed width between the margins. */
function pageWidthMm(cfg = {}) {
  const margin = Number.isFinite(Number(cfg.margin_mm)) ? Number(cfg.margin_mm) : 16;
  return (String(cfg.paper || "A4").toUpperCase() === "LETTER" ? 215.9 : 210) - 2 * margin;
}

const heightOf = (blocks, kk, width, lang) => blocks.reduce((n, b) => n + b.mm(kk, width, lang), 0);

/** The largest k between `floor` and 1 for which `fits(k)` holds, or null when none does. */
function largest(fits, floor) {
  if (fits(1)) return 1;
  if (!fits(floor)) return null;
  let low = floor;
  let high = 1;
  for (let i = 0; i < 10; i += 1) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return Math.floor(low * 1000) / 1000;
}

/**
 * The blocks laid over as many pages as they need at `kk`.
 *
 * In order, each block goes whole on the page it starts on when it fits, and is
 * cut (a table between rows, a text between lines) when it does not. A block
 * that cannot be cut opens the next page.
 */
function layOver(blocks, kk, { width, lang, room }) {
  const pages = [[]];
  const left = () => room(pages.length - 1, kk) - heightOf(pages[pages.length - 1], kk, width, lang);
  const queue = blocks.slice();
  while (queue.length) {
    const b = queue.shift();
    const page = pages[pages.length - 1];
    if (b.mm(kk, width, lang) <= left()) {
      page.push(b);
      continue;
    }
    // Two abreast taller than a whole page are laid one after the other, so
    // each can break where its own text allows.
    if (b.kind === "pair" && !page.length) {
      queue.unshift(...b.parts);
      continue;
    }
    const cut = b.take ? b.take(kk, width, lang, left()) : null;
    if (cut) {
      page.push(cut[0]);
      queue.unshift(cut[1]);
      pages.push([]);
      continue;
    }
    if (!page.length) {
      page.push(b); // alone on a page and still too tall: it prints as it is
      continue;
    }
    pages.push([]);
    queue.unshift(b);
  }
  return keepTogether(pages, kk, { width, lang, room });
}

/** Rows of the table that travel onto the next page with the total they add up to. */
const CARRY = 4;

/** Millimetres of the text they sign that signatures have over them, when it has them to give. */
const SIGNED_TEXT = 45;

/**
 * The end of a long text comes onto the page its signatures are on: enough of it
 * to be more than a line, and from an article's heading when one is near. True
 * when there was such a text, whether or not anything had to move.
 */
function textOverSignatures(pages, i, kk, { width, lang, room }) {
  const page = pages[i];
  const tail = pages[i - 1][pages[i - 1].length - 1];
  const here = page[0].goneOn ? page[0] : null;
  const under = here ? page.slice(1) : page;
  if (!tail || !tail.goesOn || !under.length || under[0].kind !== "sign" || tail.parts.length < 3) return false;
  if (here && here.mm(kk, width, lang) >= SIGNED_TEXT) return true;
  const left = room(i, kk) - heightOf(under, kk, width, lang);
  const withLast = (n) => tail.goesOn([...tail.parts.slice(-n), ...(here ? here.parts : [])]);
  let take = 0;
  let enough = false;
  for (let n = 1; n < tail.parts.length; n += 1) {
    const mm = withLast(n).mm(kk, width, lang);
    if (mm > left || (enough && mm > 2 * SIGNED_TEXT)) break;
    if (announces(tail.parts[tail.parts.length - n - 1])) continue;
    if (!enough || tail.parts[tail.parts.length - n].head) take = n;
    if (mm >= SIGNED_TEXT) {
      enough = true;
      if (tail.parts[tail.parts.length - n].head) break;
    }
  }
  if (!take) return true;
  pages[i] = [withLast(take), ...under];
  pages[i - 1].splice(-1, 1, tail.cut(take)[0]);
  return true;
}

/**
 * No total and no signature opens a page on its own: a total brings the last
 * rows it adds up, a signature the block it signs, or the end of it. Left as it
 * is when the page has no room for them.
 */
function keepTogether(pages, kk, { width, lang, room }) {
  for (let i = 1; i < pages.length; i += 1) {
    const before = pages[i - 1];
    if (!before.length || textOverSignatures(pages, i, kk, { width, lang, room })) continue;
    const page = pages[i];
    if (!["summary", "sign"].includes(page[0].kind)) continue;
    const tail = before[before.length - 1];
    let parted = null;
    if (tail.kind === "table") {
      const n = cleanCut(tail.rows, tail.rows.length - CARRY);
      if (n >= MIN_ROWS) parted = tail.cut(n);
    } else if (page[0].kind === "sign" && before.length > 1) {
      parted = [null, tail];
    }
    if (!parted || parted[1].mm(kk, width, lang) + heightOf(page, kk, width, lang) > room(i, kk)) continue;
    before.pop();
    if (parted[0]) before.push(parted[0]);
    page.unshift(parted[1]);
  }
  return pages;
}

/** Millimetres kept in hand, per page, against the browser's own rounding. */
const HAND_MM = { one: 0.6, many: 2 };

/**
 * One document.
 *
 *   title      { fr, en }, the document's name
 *   number     its reference, or the word that stands for one ("Draft"). A paper
 *              corrected after it was signed says its version there (cfg.version)
 *   docTitle   the browser's title, when it is not name and number
 *   blocks     the parts above, in reading order; empty ones may be null
 *   foot       { bank, provenance, verify, signed, initials }: a seal carries the
 *              page's one QR (§3.12a), so on a signed paper the foot only says
 *              where the code under it can be typed. `initials` names two boxes
 *              the parties initial every page in
 *   words      { page, verifyAt } for a document in a third language, whose
 *              every other word its own template has already resolved
 *   floor      the smallest its type may be set, READABLE unless it says more:
 *              pages of prose need a larger one than a table does
 *   whole      the smallest it may be set to stand on one page whole, when that
 *              is less than `floor`: one page is the rule, and two half-empty
 *              ones are no easier to read than a full one set a little smaller
 *   style      rules of its own, for markup only this document has
 */
function print({ title, number: ref = "", docTitle = null, blocks, foot = {}, words = {}, floor = READABLE, whole = floor, style = "" }, cfg, entity) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  // A document in a third language names itself in one word, already resolved.
  const heading = typeof title === "string" ? L(title, title) : title;
  const number = ref && cfg.version > 1 ? `${ref} · Version ${cfg.version}` : ref;
  const width = pageWidthMm(cfg);
  const budget = k.fitBudgetMm(cfg);
  const list = (blocks || []).filter(Boolean);
  const heights = shellHeights({ entity, cfg, lang, title: heading, number, foot });

  const oneFits = (kk) => heights.first(kk) + heightOf(list, kk, width, lang) + heights.end(kk) <= budget - HAND_MM.one;
  let fit = largest(oneFits, Math.min(whole, floor));
  let pages = [list];
  if (fit === null) {
    const roomOf = (i, kk, last) => budget - HAND_MM.many - (i === 0 ? heights.first(kk) : heights.next(kk)) - heights.end(kk, last);
    /** Which page is the last, and carries the whole foot, is known once they are laid: supposed, then checked. */
    const over = (kk) => {
      let laid = null;
      for (let n = 1; ; n += 1) {
        const next = layOver(list, kk, { width, lang, room: (i, at) => roomOf(i, at, i >= n - 1) });
        if (next.length === n) return next;
        if (next.length < n) return laid;
        laid = next;
      }
    };
    const count = Math.max(2, over(floor).length);
    fit = largest((kk) => over(kk).length <= count, floor) || floor;
    pages = over(fit);
  }

  const cfgFit = { ...cfg, fit };
  const ctx = { k: fit, width, lang, cfg: cfgFit };
  const host = foot.signed && cfg.show && cfg.show.qr ? k.verifyHost(foot.verify) : "";
  const checkAt = host ? `${words.verifyAt || plain(VERIFY_AT, lang)} ${host}/verify` : null;
  const mark = markOf(entity, cfg);
  const name = word(heading, lang);
  const beside = foot.initials ? `<div class="s-ini"><span>${word(foot.initials, lang)}</span><i></i><i></i></div>` : "";
  const run = `<div class="s-run"><div>${mark ? `<img src="${k.esc(mark.lines[0].src)}" alt="">` : `<div class="nm">${k.esc(entity.legal_name || "")}</div>`}</div>`
    + `<div class="t">${name}${number ? `<span class="no accent">${k.esc(number)}</span>` : ""}</div></div>`;

  const sheets = pages.map((page, i) => {
    const last = i === pages.length - 1;
    const grower = page.map((b) => Boolean(b.grow)).lastIndexOf(true);
    const body = page.map((b, j) => (j === grower ? `<div class="grow">${b.html(ctx)}</div>` : b.html(ctx))).join("");
    const end = k.standardFoot(entity, cfgFit, last && !foot.signed ? foot.verify || null : null, {
      bank: foot.bank,
      checkAt: last ? checkAt : null,
      verifyAt: words.verifyAt,
      hostLine: true,
      beside,
      pageLabel: `${words.page || plain(PAGE, lang)} ${i + 1} / ${pages.length}`,
      provenance: foot.provenance ? plain(foot.provenance, lang) : null,
    });
    return `<div class="sheet" style="${vars(cfg)}--s-mono:${k.esc(cfg.monoFont || k.defaults().monoFont)}">${i === 0 ? STYLE + (style && `<style>${style}</style>`) : ""}`
      + (i === 0 ? k.standardHead(entity, cfgFit, { bank: false }) + k.docName(heading, number, cfgFit, { ref: true }) : run)
      + body
      + (grower === -1 ? `<div class="s-end"></div>` : "")
      + end + "</div>";
  });
  return k.shell(docTitle || `${plain(heading, lang)} ${number || ""}`.trim(), sheets.join(""), cfgFit);
}

module.exports = {
  print, facts, table, summary, text, ticks, pair, sign, amountInWords, inCurrency, typedFigure, unitFigure, fig, colon, plain, underName, has, L,
  READABLE, LETTER, M, layOver, largest, pageWidthMm, STYLE,
};
