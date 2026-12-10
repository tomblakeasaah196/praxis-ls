/**
 * Make a saved signature print at its real size (owner, 4 Dec 2026).
 *
 * ── THE DEFECT ─────────────────────────────────────────────────────────────
 *
 * A signature prints in a 14mm × 60mm box (kit.sealBlock), fitted with
 * `object-fit: contain`. The box fits the IMAGE, not the ink: a phone photo of
 * a signature in the middle of an A5 sheet is mostly paper, so the ink came out
 * a few millimetres wide in the corner of a correct-sized box, and the paper
 * printed as a grey or cream rectangle on the document.
 *
 * ── WHAT THIS DOES ─────────────────────────────────────────────────────────
 *
 *   1. Turns the PAPER transparent, when there is paper: an image that already
 *      carries real transparency (a drawn signature, a cut-out) is left as it
 *      is. The paper colour is measured, not assumed, so cream and grey paper
 *      go too.
 *   2. Trims to the ink, ignoring the odd speck of dust at the edge of a scan,
 *      and adds a small, even transparent margin so a stroke never touches the
 *      edge of the box.
 *
 * It NEVER changes the ink's colour. Only the alpha channel is written: a blue
 * signature stays exactly that blue, and a pixel of ink is copied byte for
 * byte. That is also why this is not the image pipeline's `enhance` step,
 * which levels tones and is off for `brand` marks on purpose.
 *
 * Idempotent: a normalised image has a transparent background, so a second
 * pass only re-trims, to the same box.
 */
"use strict";

const sharp = require("sharp");
const { AppError } = require("../../utils/errors");

// Bound the work: a 12-megapixel phone photo is 48MB of raw RGBA. The pipeline
// caps the stored master at 1024px anyway, so nothing printable is lost.
const WORK_EDGE = 2048;
// How far from the paper colour a pixel has to be before it starts to count as
// ink (fully transparent below LO, fully opaque from HI), in 0-255 levels on
// the channel that differs most. LO is above the grain of a phone photo of
// white paper; HI is below the faintest ballpoint we have been sent.
const LO = 28;
const HI = 90;
// An image counts as already cut out when this share of it is see-through.
const CUT_OUT_SHARE = 0.05;
// A speck: an outlying blob of ink holding less than this share of the whole,
// separated from the rest by a gap wider than SPECK_GAP of the rest's own
// extent. Dust on a scan, a stray pen touch at the edge of the sheet. A dot on
// an i or a full stop sits close to its word and is kept.
const SPECK_SHARE = 0.02;
const SPECK_GAP = 0.25;
// Below this many inked pixels there is nothing to print.
const MIN_INK_PX = 24;
// A seal's background is the colour of its border when at least this share of
// the outer ring is within SEAL_BORDER_TOLERANCE levels of that ring's median.
const SEAL_BORDER_SHARE = 0.9;
const SEAL_BORDER_TOLERANCE = 24;

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The paper: the brightest common colour. Null when the page is too dark to be paper. */
function paperColour(data, n) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) hist[Math.round(lum(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]))] += 1;
  // The 85th percentile of brightness: a signature is mostly paper, so this
  // lands on the paper even when a fifth of the sheet is ink or shadow.
  let seen = 0;
  let level = 255;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v];
    if (seen >= n * 0.85) { level = v; break; }
  }
  if (level < 140) return null;
  let r = 0; let g = 0; let b = 0; let count = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    if (Math.abs(lum(data[o], data[o + 1], data[o + 2]) - level) <= 12) {
      r += data[o]; g += data[o + 1]; b += data[o + 2]; count += 1;
    }
  }
  return count ? [r / count, g / count, b / count] : null;
}

/**
 * The span of a profile (ink per row, or per column) that holds the
 * signature: its inked runs, less any outer run that is a speck.
 */
function span(profile, total) {
  const runs = [];
  for (let i = 0; i < profile.length; i += 1) {
    if (!profile[i]) continue;
    const last = runs[runs.length - 1];
    if (last && last.end === i - 1) { last.end = i; last.ink += profile[i]; } else runs.push({ start: i, end: i, ink: profile[i] });
  }
  const speck = (run, next, rest) => run.ink < total * SPECK_SHARE
    && Math.abs(next - run[next > run.end ? "end" : "start"]) > SPECK_GAP * rest;
  while (runs.length > 1) {
    const first = runs[0];
    const last = runs[runs.length - 1];
    if (speck(first, runs[1].start, last.end - runs[1].start + 1)) runs.shift();
    else if (speck(last, runs[runs.length - 2].end, runs[runs.length - 2].end - first.start + 1)) runs.pop();
    else break;
  }
  return [runs[0].start, runs[runs.length - 1].end];
}

/**
 * Normalise a signature image. Takes any image sharp reads, returns a PNG
 * Buffer with a transparent background trimmed to the ink.
 * Throws EMPTY_SIGNATURE (422) when there is no ink to keep.
 */
async function normalizeSignature(input) {
  const { data, info } = await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: WORK_EDGE, height: WORK_EDGE, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const n = width * height;

  let seeThrough = 0;
  for (let i = 0; i < n; i += 1) if (data[i * 4 + 3] < 128) seeThrough += 1;
  const paper = seeThrough / n >= CUT_OUT_SHARE ? null : paperColour(data, n);

  // 1. The alpha channel, and only the alpha channel.
  if (paper) {
    for (let i = 0; i < n; i += 1) {
      const o = i * 4;
      const d = Math.max(
        Math.abs(paper[0] - data[o]), Math.abs(paper[1] - data[o + 1]), Math.abs(paper[2] - data[o + 2]),
      );
      const ink = Math.min(1, Math.max(0, (d - LO) / (HI - LO)));
      data[o + 3] = Math.round(data[o + 3] * ink);
    }
  }

  // 2. Where the ink is, less the specks.
  const rows = new Float64Array(height);
  const cols = new Float64Array(width);
  let total = 0;
  let inked = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = data[(y * width + x) * 4 + 3] / 255;
      if (a < 0.25) continue;
      rows[y] += a; cols[x] += a; total += a; inked += 1;
    }
  }
  if (inked < MIN_INK_PX) {
    throw new AppError("EMPTY_SIGNATURE", "We could not find a signature in that image. Sign on plain paper and photograph it closer.", 422);
  }
  const [top, bottom] = span(rows, total);
  const [left, right] = span(cols, total);
  const boxW = right - left + 1;
  const boxH = bottom - top + 1;
  const margin = Math.max(4, Math.round(boxH * 0.06));

  return sharp(data, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: boxW, height: boxH })
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

/**
 * The background of a seal: the colour its border is made of, when the border
 * is ONE colour. A seal is scanned or photographed on white paper, or exported
 * from a design tool on a solid fill, and either way the frame around the
 * stamp is that colour. Measured on the outer ring of the image rather than by
 * brightness (paperColour), because a solid fill need not be light: a seal
 * exported on pale blue or grey is still a seal on a background.
 *
 * Null when the border is busy (a photo of a seal on a desk, a gradient): there
 * is then no single colour to remove, and guessing would eat the seal.
 */
function borderColour(data, width, height) {
  const ring = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const px = [];
  const take = (x, y) => {
    const o = (y * width + x) * 4;
    px.push([data[o], data[o + 1], data[o + 2]]);
  };
  for (let y = 0; y < height; y += 1) {
    if (y < ring || y >= height - ring) {
      for (let x = 0; x < width; x += 1) take(x, y);
    } else {
      for (let x = 0; x < Math.min(ring, width); x += 1) take(x, y);
      for (let x = Math.max(ring, width - ring); x < width; x += 1) take(x, y);
    }
  }
  if (!px.length) return null;
  const median = [0, 1, 2].map((ch) => {
    const v = px.map((p) => p[ch]).sort((a, b) => a - b);
    return v[v.length >> 1];
  });
  const near = px.filter((p) => Math.max(
    Math.abs(p[0] - median[0]), Math.abs(p[1] - median[1]), Math.abs(p[2] - median[2]),
  ) <= SEAL_BORDER_TOLERANCE).length;
  return near / px.length >= SEAL_BORDER_SHARE ? median : null;
}

/**
 * Make a company seal's background transparent (owner, 10/12/2026, SIG-01).
 *
 * The same rule as a signature: ONLY THE ALPHA CHANNEL IS WRITTEN. The seal's
 * colours stay exactly as scanned, pixel for pixel, so a tenant's red or blue
 * ink is the red or blue that prints. The background, white or any solid
 * colour, becomes see-through, including the paper inside the ring, which is
 * what lets a seal sit over a signature or a table line on a document.
 *
 * An image that is already cut out is left as it is. One whose background is
 * not a single colour is also left as it is, and `removed: false` says so, so
 * the preview can tell the person before they save rather than after it
 * prints. Trimmed to the stamp with a small even margin, like a signature.
 *
 * Returns { buffer: PNG, removed: boolean }.
 * Throws EMPTY_SEAL (422) when nothing is left to print.
 */
async function normalizeSeal(input) {
  const { data, info } = await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: WORK_EDGE, height: WORK_EDGE, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const n = width * height;

  let seeThrough = 0;
  for (let i = 0; i < n; i += 1) if (data[i * 4 + 3] < 128) seeThrough += 1;
  const cutOut = seeThrough / n >= CUT_OUT_SHARE;
  const ground = cutOut ? null : borderColour(data, width, height);

  if (ground) {
    for (let i = 0; i < n; i += 1) {
      const o = i * 4;
      const d = Math.max(
        Math.abs(ground[0] - data[o]), Math.abs(ground[1] - data[o + 1]), Math.abs(ground[2] - data[o + 2]),
      );
      const ink = Math.min(1, Math.max(0, (d - LO) / (HI - LO)));
      data[o + 3] = Math.round(data[o + 3] * ink);
    }
  }

  // Nothing removed and nothing see-through: there is no edge to trim to, so
  // the image is kept whole, as uploaded.
  if (!ground && !cutOut) {
    const png = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { buffer: png, removed: false };
  }

  const rows = new Float64Array(height);
  const cols = new Float64Array(width);
  let total = 0;
  let inked = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = data[(y * width + x) * 4 + 3] / 255;
      if (a < 0.25) continue;
      rows[y] += a; cols[x] += a; total += a; inked += 1;
    }
  }
  if (inked < MIN_INK_PX) {
    throw new AppError("EMPTY_SEAL", "We could not find a seal in that image. Scan the stamp on plain paper.", 422);
  }
  const [top, bottom] = span(rows, total);
  const [left, right] = span(cols, total);
  const boxW = right - left + 1;
  const boxH = bottom - top + 1;
  const margin = Math.max(4, Math.round(Math.max(boxW, boxH) * 0.03));

  const buffer = await sharp(data, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: boxW, height: boxH })
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return { buffer, removed: Boolean(ground) };
}

/** A data URL's bytes, or null when it is not one. */
function fromDataUrl(ref) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(ref || ""));
  return m ? { mime: m[1], buffer: Buffer.from(m[2], "base64") } : null;
}

module.exports = { normalizeSignature, normalizeSeal, fromDataUrl };
