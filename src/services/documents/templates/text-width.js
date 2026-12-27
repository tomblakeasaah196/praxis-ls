/**
 * How many lines a text prints on, worked out before anything is rendered.
 *
 * A one-page sheet solves its type size from what it is about to print
 * (sheet.js). Counting characters per line is right on average and wrong on a
 * name in capitals or a column of figures, and one line guessed short is a
 * second page. These are the advance widths of the two fonts every PDF embeds
 * (services/pdf.fonts.js), in thousandths of an em: Noto Sans at 400 and at
 * 700, JetBrains Mono at its single width.
 *
 * An accented letter is as wide as its base letter in Noto Sans (checked over
 * Latin-1 and Latin Extended-A; the few that differ do so by under 1%), so the
 * tables hold ASCII and the punctuation French and English print.
 */
"use strict";

/** One point in millimetres. */
const MM_PER_PT = 0.352778;

/** Characters 32 to 126, in order. */
const REGULAR = [
  260, 269, 408, 646, 572, 831, 732, 225, 300, 300, 551, 572, 268, 322, 268, 372, 572, 572, 572, 572, 572, 572, 572, 572,
  572, 572, 268, 268, 572, 572, 572, 434, 899, 639, 650, 632, 730, 556, 519, 728, 741, 339, 273, 619, 524, 907, 760, 781,
  605, 781, 622, 549, 556, 731, 600, 930, 586, 566, 572, 329, 372, 329, 572, 444, 281, 561, 615, 480, 615, 564, 344, 615,
  618, 258, 258, 534, 258, 935, 618, 605, 615, 615, 413, 479, 361, 618, 508, 786, 529, 510, 470, 380, 551, 380, 572,
];
const BOLD = [
  260, 282, 479, 646, 572, 902, 750, 266, 339, 339, 542, 572, 285, 320, 281, 415, 572, 572, 572, 572, 572, 572, 572, 572,
  572, 572, 281, 285, 572, 572, 572, 477, 898, 692, 665, 642, 732, 560, 549, 724, 765, 389, 331, 664, 559, 943, 813, 791,
  621, 791, 656, 551, 577, 756, 650, 967, 670, 626, 579, 331, 415, 331, 572, 411, 365, 599, 632, 516, 632, 597, 387, 632,
  650, 299, 298, 620, 298, 975, 650, 625, 632, 632, 447, 502, 434, 650, 571, 856, 578, 571, 493, 394, 551, 394, 572,
];
const MONO = 600;

/** Beyond ASCII: [regular, bold]. */
const OTHER = {
  "\u00a0": [260, 260], "\u202f": [260, 260], "\u00b7": [268, 281], "\u2019": [175, 217], "\u2018": [175, 217],
  "\u201c": [359, 445], "\u201d": [359, 445], "\u2013": [500, 500], "\u2014": [1000, 1000], "\u2022": [376, 376],
  "\u00b0": [428, 424], "\u00ab": [509, 614], "\u00bb": [509, 614], "\u20ac": [572, 572], "\u0152": [928, 973],
  "\u0153": [946, 978], "\u00c6": [881, 952], "\u00e6": [864, 917], "\u00df": [631, 704], "\u00d8": [781, 791],
  "\u00f8": [605, 619], "\u2026": [791, 855], "\u2212": [572, 572],
};

function charWidth(ch, bold) {
  const table = bold ? BOLD : REGULAR;
  const cp = ch.codePointAt(0);
  if (cp >= 32 && cp < 127) return table[cp - 32];
  if (OTHER[ch]) return OTHER[ch][bold ? 1 : 0];
  const base = ch.normalize("NFD").codePointAt(0);
  if (base >= 32 && base < 127) return table[base - 32];
  return 1000; // a sign neither font holds prints from a fallback, about an em wide
}

/**
 * A text's width in ems. `spacing` is its letter-spacing in ems; `upper` is
 * CSS `text-transform: uppercase`, which the caller's string does not show.
 */
function widthEm(text, { bold = false, mono = false, upper = false, spacing = 0 } = {}) {
  const s = upper ? String(text === null || text === undefined ? "" : text).toUpperCase() : String(text === null || text === undefined ? "" : text);
  let n = 0;
  for (const ch of s) n += (mono ? MONO : charWidth(ch, bold)) / 1000 + spacing;
  return n;
}

/** A text's width in millimetres at `pt` points. */
const widthMm = (text, { pt, ...style }) => widthEm(text, style) * pt * MM_PER_PT;

/*
 * Lines are counted a shade narrower than the box: the browser rounds each
 * glyph run to a 64th of a pixel, and a count that is one line high costs a
 * slightly smaller type size where one that is a line low costs a page.
 */
const SAFE = 0.985;

/** Where a line may break: after a space, or after a hyphen inside a word. */
const chunksOf = (para) => para.split(/(?<=-)(?=\p{L})|[ \t]+/u).filter(Boolean);

function wrap(para, room, style) {
  const total = widthEm(para, style);
  if (total <= room) return 1;
  const space = widthEm(" ", style);
  let count = 1;
  let used = 0;
  let glue = 0; // no space before the first word of a line, none after a hyphen
  for (const word of chunksOf(para)) {
    const w = widthEm(word, style);
    if (used > 0 && used + glue + w > room) {
      count += 1;
      used = 0;
      glue = 0;
    }
    if (w > room) {
      // overflow-wrap: anywhere. The word fills whole lines and starts another.
      const full = Math.ceil(w / room);
      count += full - 1;
      used = w - (full - 1) * room;
    } else {
      used += glue + w;
    }
    glue = word.endsWith("-") ? 0 : space;
  }
  return count;
}

/**
 * How many lines `text` takes in a box `mm` wide at `pt` points. A line break
 * typed in the text is a new line; an empty text still takes one.
 */
function lines(text, { mm, pt, ...style }) {
  const room = (mm * SAFE) / (pt * MM_PER_PT);
  const s = String(text === null || text === undefined ? "" : text);
  if (!(room > 0)) return 1;
  return s.split(/\r\n?|\n/).reduce((n, para) => n + wrap(para, room, style), 0);
}

const ENTITY = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&nbsp;": "\u00a0" };
/** What a tag changes in the words inside it: their weight, and millimetres of its own. */
const TAGS = [
  [/^<(b|strong)\b/i, { bold: true, mm: 0 }],
  [/^<span class="blank/i, { bold: false, mm: 34 }], // a rule to write on by hand (employment-contract.js)
  [/^<span class="fill/i, { bold: true, mm: 1.6 }],
];

/** As `lines`, for a paragraph of markup: its bold words are measured in bold, and a `<br>` is a new line. */
function htmlLines(html, { mm, pt }) {
  const em = pt * MM_PER_PT;
  const room = (mm * SAFE) / em;
  if (!(room > 0)) return 1;
  const open = [];
  const bold = () => open.some((x) => x.bold);
  let count = 1;
  let used = 0;
  let glue = 0;
  let word = 0;
  const flush = () => {
    if (!word) return;
    if (used > 0 && used + glue + word > room) {
      count += 1;
      used = 0;
      glue = 0;
    }
    const full = word > room ? Math.ceil(word / room) : 1;
    count += full - 1;
    used = full > 1 ? word - (full - 1) * room : used + glue + word;
    glue = 0;
    word = 0;
  };
  for (const [piece] of String(html || "").matchAll(/<[^>]*>|&[a-z#0-9]+;|[^<&]+|[<&]/gi)) {
    if (/^<br/i.test(piece)) {
      flush();
      count += 1;
      used = 0;
      glue = 0;
    } else if (/^<\//.test(piece)) {
      open.pop();
    } else if (/^<[a-z]/i.test(piece)) {
      const [, style] = TAGS.find(([tag]) => tag.test(piece)) || [null, { bold: false, mm: 0 }];
      open.push(style);
      word += style.mm / em;
    } else {
      const text = [...(ENTITY[piece] || piece)];
      text.forEach((ch, i) => {
        if (/[ \t\r\n]/.test(ch)) {
          flush();
          glue = charWidth(" ", bold()) / 1000;
          return;
        }
        word += charWidth(ch, bold()) / 1000;
        if (ch === "-" && /\p{L}/u.test(text[i + 1] || "")) flush();
      });
    }
  }
  flush();
  return count;
}

module.exports = { MM_PER_PT, widthEm, widthMm, lines, htmlLines };
