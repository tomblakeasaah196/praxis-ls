/**
 * The process that compares two PDFs: the certified copy as it was issued, and
 * the file a stranger dropped on the public page (file-check.js).
 *
 * It answers WHICH parts differ and never what they say: the public page must
 * not become a way to read emails with nothing but a code.
 */
"use strict";

const path = require("path");
const { createCanvas } = require("@napi-rs/canvas");
const { words } = require("./words");

/** Points across the drawn part of a page when two are compared: a digit of an email's text is about twenty wide. */
const ACROSS = 2400;
/** A page is compared in squares about one letter wide, each allowed to sit this far from its place. */
const SQUARE = 24;
const NEAR = 2;
/**
 * How different a square may be, from 0 to 255 a point. Measured on 24/12/2026:
 * copies saved again by Ghostscript, Cairo and MuPDF, on other paper and other
 * margins, stay under 13; one digit swapped in the same font, size and place
 * starts at 28, printed again or not (tests/unit/mail-certified-copy-file.test.js).
 */
const CHANGED = 18;
/** Two points less apart than this look alike. */
const SEEN = 24;
/**
 * A page laid out in another way differs from top to bottom; a line covered or
 * redrawn differs where it is and nowhere else, however little the page holds.
 * So it is the share of the page's HEIGHT that differs which tells them apart:
 * 0.65 to 0.74 for a copy saved by LibreOffice, 0.02 for one line covered.
 */
const RELAID = 0.3;
/** The looking stops here, and says the look was not compared: the words are compared whatever the length. */
const LOOK_MS = 30 * 1000;
/** A picture with more points than this is not drawn: a small file can hold a picture the size of a house. */
const MAX_IMAGE = 40 * 1000 * 1000;
/** For a file that names a font every reader is meant to have: without them its text is not drawn at all. */
const FONTS = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts", path.sep);

let pdfjs = null;

async function open(data) {
  // ESM only since version 4, and the build Node runs (see signatures/barcode.js).
  pdfjs = pdfjs || await import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0, maxImageSize: MAX_IMAGE, standardFontDataUrl: FONTS }).promise;
}

/** The words of every page: as they were written into the file, and as they sit on the page. */
async function read(doc) {
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const items = (await page.getTextContent()).items.filter((i) => i.str && i.str.trim());
    const seated = items
      .map((i) => ({ text: i.str, x: i.transform[4], y: Math.round(i.transform[5] / 2) }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    pages.push({ written: words(items.map((i) => i.str).join("")), seated: words(seated.map((i) => i.text).join("")) });
  }
  return pages;
}

const quoted = (text) => words(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The line at the foot of a page, whole: "EY4B-0TZ5-D0ZG Page 1 of 3 Check this copy at …". */
const footOf = ([code, page, of, at]) => new RegExp(`${quoted(code)}${quoted(page)}\\d{1,4}${quoted(of)}\\d{1,4}${quoted(at)}`, "g");

/** Without that line: a file saved again on another paper breaks its pages elsewhere. */
const body = (pages, how, foot) => pages.map((p) => p[how].replace(foot, "")).join("");

/**
 * The text cut at our own headings: what comes before the first email, each
 * email, and the closing block. A part whose heading is not there is null.
 */
function parts(text, marks) {
  const at = [];
  let from = 0;
  for (const mark of marks.emails) {
    const i = text.indexOf(mark, from);
    at.push(i);
    if (i !== -1) from = i + mark.length;
  }
  const end = text.lastIndexOf(marks.end);
  const edges = [...at, end].filter((i) => i !== -1);
  const cut = (start) => (start === -1 ? null : text.slice(start, edges.find((e) => e > start) ?? text.length));
  return { front: text.slice(0, edges.length ? edges[0] : text.length), emails: at.map(cut), end: cut(end) };
}

/* ── How a page looks ─────────────────────────────────────────────────────── */

/** A page, or the part of it at (x, y), as how dark each point is. */
async function draw(page, scale, { x = 0, y = 0, w = null, h = null } = {}) {
  const viewport = page.getViewport({ scale, offsetX: -x, offsetY: -y });
  const canvas = createCanvas(w || Math.ceil(viewport.width), h || Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const px = canvas.data();
  const dark = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, p = 0; i < dark.length; i += 1, p += 4) dark[i] = 255 - ((px[p] * 77 + px[p + 1] * 151 + px[p + 2] * 28) >> 8);
  return { dark, w: canvas.width, h: canvas.height };
}

/** The box around everything drawn: paper and margins may differ between two printings. */
function drawnBox({ dark, w, h }) {
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0, i = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1, i += 1) {
      if (dark[i] <= 40) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Where the drawn part of a page is, or null for a page with nothing on it. */
async function place(page) {
  const natural = page.getViewport({ scale: 1 });
  if (!(natural.width > 0) || natural.height / natural.width > 4) return { odd: true };
  const scale = 700 / natural.width;
  const box = drawnBox(await draw(page, scale));
  return box && { scale, box };
}

/** Both pages drawn so that what is on them has the same size and the same corner. */
async function sideBySide(ours, theirs) {
  const [a, b] = [await place(ours), await place(theirs)];
  if (!a || !b) return a || b ? null : { empty: true };
  if (a.odd || b.odd || a.box.h / a.box.w > 4) return null;
  const w = ACROSS + 16;
  const k = ACROSS / a.box.w;
  const h = Math.round(a.box.h * k) + 16;
  const left = await draw(ours, a.scale * k, { x: a.box.x * k - 8, y: a.box.y * k - 8, w, h });
  const here = drawnBox(left);

  const m = ACROSS / b.box.w;
  let [scale, x, y] = [b.scale * m, b.box.x * m - 8, b.box.y * m - 8];
  let right = await draw(theirs, scale, { x, y, w, h });
  // The first look places it to a point or two; twice more and it is exact.
  for (let turn = 0; turn < 2; turn += 1) {
    const there = drawnBox(right);
    if (!here || !there) return null;
    const f = Math.sqrt((here.w / there.w) * (here.h / there.h));
    const [nx, ny] = [(x + there.x) * f - here.x, (y + there.y) * f - here.y];
    if (Math.abs(f - 1) < 1e-4 && Math.abs(nx - x) < 0.5 && Math.abs(ny - y) < 0.5) break;
    [scale, x, y] = [scale * f, nx, ny];
    right = await draw(theirs, scale, { x, y, w, h });
  }
  return { left: soft(left), right: soft(right) };
}

/** Each point eased into its neighbours: two programs smooth the edge of a letter differently. */
function soft({ dark: g, w, h }) {
  const out = new Uint8Array(g.length);
  for (let y = 1; y < h - 1; y += 1) {
    for (let i = y * w + 1; i < y * w + w - 1; i += 1) {
      out[i] = (4 * g[i] + 2 * (g[i - 1] + g[i + 1] + g[i - w] + g[i + w])
        + g[i - w - 1] + g[i - w + 1] + g[i + w - 1] + g[i + w + 1]) >> 4;
    }
  }
  return { dark: out, w, h };
}

/** How far one square of ours is from theirs, moved by (dx, dy) halves of a point. Stops once past `limit`. */
function apart(a, b, w, at, dx, dy, limit) {
  const [x0, x1, y0, y1] = [Math.floor(dx / 2), Math.ceil(dx / 2), Math.floor(dy / 2), Math.ceil(dy / 2)];
  const corners = [y0 * w + x0, y0 * w + x1, y1 * w + x0, y1 * w + x1];
  let sum = 0;
  for (let r = 0; r < SQUARE && sum < limit; r += 1) {
    for (let i = at + r * w, end = i + SQUARE; i < end; i += 1) {
      sum += Math.abs(a[i] - (b[i + corners[0]] + b[i + corners[1]] + b[i + corners[2]] + b[i + corners[3]]) / 4);
    }
  }
  return sum;
}

/** The places a square is tried at, the nearest first: whole points, then the halves around the best of them. */
const around = (reach, by) => {
  const list = [];
  for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) list.push([dx * by, dy * by]);
  return list.sort(([x, y], [p, q]) => x * x + y * y - p * p - q * q);
};
const WHOLE = around(NEAR, 2);
const HALF = around(1, 1);

/** The lightest and the darkest point of each quarter of a square, on both pages, and whether they differ there. */
function quarters(a, b, w, h, side) {
  const across = Math.floor(w / side);
  const down = Math.floor(h / side);
  const [low, high, differs] = [new Uint8Array(across * down).fill(255), new Uint8Array(across * down), new Uint8Array(across * down)];
  for (let y = 0; y < down * side; y += 1) {
    const row = Math.floor(y / side) * across;
    for (let x = 0, i = y * w; x < across * side; x += 1, i += 1) {
      const k = row + ((x / side) | 0);
      const p = a[i];
      const q = b[i];
      const lo = p < q ? p : q;
      const hi = p < q ? q : p;
      if (lo < low[k]) low[k] = lo;
      if (hi > high[k]) high[k] = hi;
      if (hi - lo > SEEN) differs[k] = 1;
    }
  }
  return { across, down, low, high, differs };
}

/** The squares that differ wherever they are moved to, and the share of the page's rows with one in them. */
function difference({ left, right }) {
  const { dark: a, w, h } = left;
  const b = right.dark;
  const side = SQUARE / 2;
  const { across, down, low, high, differs } = quarters(a, b, w, h, side);
  let [rows, changedRows, changed] = [0, 0, 0];
  // Each square starts a quarter after the last, and none so near the edge that moving it leaves the page.
  for (let r = 1; r < down - 2; r += 1) {
    const before = changed;
    let drawn = false;
    for (let c = 1; c < across - 2; c += 1) {
      const four = [r * across + c, r * across + c + 1, (r + 1) * across + c, (r + 1) * across + c + 1];
      const contrast = Math.max(...four.map((k) => high[k])) - Math.min(...four.map((k) => low[k]));
      if (contrast <= SEEN) continue;
      drawn = true;
      if (!four.some((k) => differs[k])) continue;
      const at = r * side * w + c * side;
      // Pale writing counts as much as black: what matters is how it stands out.
      const limit = CHANGED * SQUARE * SQUARE * (Math.max(contrast, 96) / 255);
      let best = Infinity;
      let [bx, by] = [0, 0];
      const tryAt = (dx, dy) => {
        const sum = apart(a, b, w, at, dx, dy, best);
        if (sum < best) [best, bx, by] = [sum, dx, dy];
        return best <= limit;
      };
      if (WHOLE.some(([dx, dy]) => tryAt(dx, dy))) continue;
      const [cx, cy] = [bx, by];
      if (!HALF.some(([dx, dy]) => tryAt(cx + dx, cy + dy))) changed += 1;
    }
    if (drawn) rows += 1;
    if (changed > before) changedRows += 1;
  }
  return { changed, share: changedRows / (rows || 1) };
}

/**
 * The pages of ours that do not look like the page of theirs beside them
 * (`pairs`: [ours, theirs]). Null when their look cannot be compared.
 */
async function changedLooks(ours, theirs, pairs) {
  const until = Date.now() + LOOK_MS;
  const pages = [];
  for (const [n, m] of pairs) {
    if (Date.now() > until) return null;
    const both = await sideBySide(await ours.getPage(n), await theirs.getPage(m));
    if (!both) return null;
    if (both.empty) continue;
    const { changed, share } = difference(both);
    if (share > RELAID) return null;
    if (changed) pages.push(n);
  }
  return pages;
}

/* ── The answer ───────────────────────────────────────────────────────────── */

/** Which of our pages each of theirs is, when all of theirs are pages of ours and some are missing. */
function pagesKept(ours, theirs) {
  const pairs = [];
  let from = 0;
  for (const [i, text] of theirs.entries()) {
    const n = ours.indexOf(text, from);
    if (n === -1) return null;
    pairs.push([n + 1, i + 1]);
    from = n + 1;
  }
  return pairs;
}

async function compare({ ours, theirs, marks: headings }) {
  const marks = { emails: headings.emails.map(words), end: words(headings.end), foot: headings.foot };
  let given;
  try {
    given = await open(theirs);
  } catch (err) {
    return { verdict: err && err.name === "PasswordException" ? "LOCKED" : "UNREADABLE" };
  }
  const issued = await open(ours);
  try {
    if (given.numPages > issued.numPages * 3 + 10) return { verdict: "OTHER" };
    const [a, b] = [await read(issued), await read(given)];
    const foot = footOf(marks.foot);
    const full = body(a, "written", foot);
    const said = body(b, "written", foot);
    // Drawing pages takes a second or so each, so only when the answer needs it.
    const look = () => (a.length === b.length ? changedLooks(issued, given, a.map((_p, i) => [i + 1, i + 1])) : null);

    if (full === said || (a.length === b.length && body(a, "seated", foot) === body(b, "seated", foot))) {
      const looked = await look();
      if (!looked) return { verdict: "SAME_WORDS_ONLY" };
      return looked.length ? { verdict: "LOOKS_CHANGED", pages: looked } : { verdict: "SAME_WORDS" };
    }
    if (said.length < Math.min(60, full.length / 10)) {
      const looked = await look();
      return { verdict: looked && !looked.length ? "SAME_LOOK" : "NO_TEXT" };
    }

    const written = (pages) => pages.map((p) => p.written.replace(foot, ""));
    const kept = b.length < a.length ? pagesKept(written(a), written(b)) : null;
    if (kept) {
      const altered = await changedLooks(issued, given, kept);
      if (altered && altered.length) return { verdict: "LOOKS_CHANGED", pages: altered };
      const there = new Set(kept.map(([n]) => n));
      return { verdict: "INCOMPLETE", missing: a.map((_p, i) => i + 1).filter((n) => !there.has(n)) };
    }

    const [mine, yours] = [parts(full, marks), parts(said, marks)];
    const missing = [];
    const changed = [];
    mine.emails.forEach((text, i) => {
      if (yours.emails[i] === null) missing.push(i + 1);
      else if (yours.emails[i] !== text) changed.push(i + 1);
    });
    if (missing.length === mine.emails.length) {
      // Some programs draw a page faithfully and spoil the words under it, so
      // not even our headings can be read: the look is all there is to go by.
      const looked = await look();
      if (!looked) return { verdict: "OTHER" };
      return looked.length ? { verdict: "LOOKS_CHANGED", pages: looked } : { verdict: "SAME_LOOK" };
    }
    return { verdict: "CHANGED", changed, missing, around: yours.front !== mine.front || yours.end !== mine.end };
  } finally {
    await Promise.all([issued.destroy(), given.destroy()]);
  }
}

process.once("message", (job) => {
  compare(job).then((answer) => process.send({ answer }), (err) => process.send({ error: err.message }));
});
// The app went away in the middle of a check: nobody is waiting for the answer.
process.once("disconnect", () => process.exit(0));
