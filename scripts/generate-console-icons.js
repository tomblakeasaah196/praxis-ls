#!/usr/bin/env node
/**
 * Builds every icon the platform console (admin.praxisls.com) ships, from ONE
 * vector: platform-console/icons-src/praxis-ls-mark.svg, the Praxis LS cube.
 *
 *   node scripts/generate-console-icons.js          write the files
 *   node scripts/generate-console-icons.js --check  fail if any file is stale
 *
 * WHY A VECTOR AND A SCRIPT. The first icons (PR #667) were the 95-pixel cube
 * from the owner's logo file blown up to 512, so the home-screen icon was soft.
 * No vector original exists, so the cube was redrawn from that file (owner,
 * 3 Dec 2026: "Redraw it now"). Every size is rendered from the vector, so
 * nothing is ever an upscale, and a change to the mark is one edit plus this
 * script rather than eleven hand-exported PNGs that drift apart.
 *
 * WHAT EACH FILE IS FOR (owner's choices: cube only, on a white rounded square):
 *   favicon.svg                 browser tab; lightens the grey in a dark browser
 *   favicon.ico                 16/32/48, for anything that asks for /favicon.ico
 *   icons/praxis-ls-<n>.png     "any": Windows title bar, taskbar and Start menu,
 *                               desktop Chrome and Edge, notification icon
 *   icons/praxis-ls-maskable-<n>.png  Android home screen and splash. Full-bleed
 *                               white, cube inside the 80% safe circle, because
 *                               the launcher cuts its own shape out of it
 *   icons/praxis-ls-monochrome-512.png  Android themed icons: alpha only
 *   icons/praxis-ls-badge-96.png      Android status-bar badge on a phone alert:
 *                               alpha only, white, drawn bolder to survive 24dp
 *   icons/praxis-ls-apple-touch-180.png  iOS home screen: opaque (iOS paints
 *                               transparency black) and full-bleed (iOS rounds)
 *
 * CACHE. The names are new on purpose. A browser that cached the old
 * /icons/icon-192.png, and an installed app that recorded it, both see a URL
 * they have never fetched, so they cannot keep showing the old picture.
 *
 * SMALL SIZES ARE DRAWN BOLDER. At 32 pixels the circuit's 2.3-unit lines are
 * a quarter of a pixel and vanish, leaving a grey cube with orange specks. The
 * small variant thickens the lines and enlarges the nodes, the same optical
 * correction a type designer makes for a caption size.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "../platform-console");
const SRC = path.join(ROOT, "icons-src/praxis-ls-mark.svg");
const OUT = path.join(ROOT, "public");

const GREY = "#717278";
const GREY_ON_DARK = "#a3a5ab";
const PLATE = "#ffffff";
const PLATE_EDGE = "#e2e4e8";
// The mark is drawn in a 128 x 160 box.
const MARK_W = 128;
const MARK_H = 160;

/** The mark's inner SVG markup (everything inside the root <svg>). */
function markBody(variant) {
  let svg = fs.readFileSync(SRC, "utf8");
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<title>[\s\S]*?<\/title>/, "");
  svg = inner;
  if (variant === "bold") {
    const swaps = [
      ['stroke-width="2.3"', 'stroke-width="5"'],
      ['r="4.3"', 'r="7"'],
      ['r="5.8"', 'r="9"'],
    ];
    for (const [from, to] of swaps) {
      if (!svg.includes(from)) throw new Error(`mark no longer contains ${from}; update the bold variant`);
      svg = svg.split(from).join(to);
    }
  }
  return svg;
}

/** Every colour in the mark replaced with one, for alpha-only icons. */
function solid(body, colour) {
  return body.replace(/#[0-9a-fA-F]{6}\b/g, colour);
}

/**
 * A size x size SVG with the mark centred at `markHeight` pixels tall, on an
 * optional plate.
 */
function compose({ size, markHeight, body, plate }) {
  const scale = markHeight / MARK_H;
  const tx = (size - MARK_W * scale) / 2;
  const ty = (size - MARK_H * scale) / 2;
  let bg = "";
  if (plate === "rounded") {
    const inset = Math.max(1, Math.round(size * 0.03));
    const w = size - inset * 2;
    const r = w * 0.22;
    const edge = Math.max(1, size / 256);
    bg =
      `<rect x="${inset + edge / 2}" y="${inset + edge / 2}" width="${w - edge}" height="${w - edge}" ` +
      `rx="${r}" fill="${PLATE}" stroke="${PLATE_EDGE}" stroke-width="${edge}"/>`;
  } else if (plate === "full") {
    bg = `<rect width="${size}" height="${size}" fill="${PLATE}"/>`;
  }
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      bg +
      `<g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})">${body}</g></svg>`,
  );
}

const png = (svg) => sharp(svg).png({ compressionLevel: 9 }).toBuffer();

/** A PNG-in-ICO container (Windows Vista and later read PNG entries). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

/** The sizes the manifest lists as "any". Kept in step with vite.config.ts. */
const ANY_SIZES = [48, 72, 96, 128, 144, 192, 256, 384, 512];
const MASKABLE_SIZES = [192, 512];
const BOLD_BELOW = 64;

async function build() {
  const files = {};
  const regular = markBody("regular");
  const bold = markBody("bold");
  const bodyFor = (size) => (size < BOLD_BELOW ? bold : regular);

  // Browser tab. Transparent, so the cube sits on the tab like any site's mark;
  // the grey is lifted in a dark browser, where #717278 on #35363a would fade.
  files["favicon.svg"] = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 0 160 160">` +
      `<style>@media (prefers-color-scheme: dark){[fill="${GREY}"]{fill:${GREY_ON_DARK}}}</style>` +
      `${bold}</svg>\n`,
  );
  const icoImages = [];
  for (const size of [16, 32, 48]) {
    icoImages.push({ size, data: await png(compose({ size, markHeight: size, body: bold, plate: null })) });
  }
  files["favicon.ico"] = ico(icoImages);

  for (const size of ANY_SIZES) {
    files[`icons/praxis-ls-${size}.png`] = await png(
      compose({ size, markHeight: Math.round(size * 0.66), body: bodyFor(size), plate: "rounded" }),
    );
  }
  for (const size of MASKABLE_SIZES) {
    files[`icons/praxis-ls-maskable-${size}.png`] = await png(
      compose({ size, markHeight: Math.round(size * 0.6), body: regular, plate: "full" }),
    );
  }
  files["icons/praxis-ls-monochrome-512.png"] = await png(
    compose({ size: 512, markHeight: Math.round(512 * 0.6), body: solid(regular, "#000000"), plate: null }),
  );
  files["icons/praxis-ls-badge-96.png"] = await png(
    compose({ size: 96, markHeight: 84, body: solid(bold, "#ffffff"), plate: null }),
  );
  files["icons/praxis-ls-apple-touch-180.png"] = await png(
    compose({ size: 180, markHeight: Math.round(180 * 0.62), body: regular, plate: "full" }),
  );
  return files;
}

async function main() {
  const check = process.argv.includes("--check");
  const files = await build();
  const stale = [];
  for (const [rel, data] of Object.entries(files)) {
    const dest = path.join(OUT, rel);
    const current = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
    if (current && current.equals(data)) continue;
    if (check) {
      stale.push(rel);
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    process.stdout.write(`wrote platform-console/public/${rel} (${data.length} bytes)\n`);
  }
  if (stale.length) {
    console.error(`Stale console icons: ${stale.join(", ")}\nRun: node scripts/generate-console-icons.js`);
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { build, ANY_SIZES, MASKABLE_SIZES };
