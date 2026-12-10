/**
 * A company seal uploaded on a white or solid background has that background
 * made transparent, and its colours stay exactly as scanned (owner, 10/12/2026,
 * SIG-01). A seal whose background is not one colour is kept as uploaded, and
 * the preview says so.
 */
"use strict";

const sharp = require("sharp");
const { normalizeSeal } = require("../../src/services/signatures/mark-normalize");

const RED = [178, 34, 52];
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

/** An 800×800 picture of a round seal: a ring, a star in the middle, on `ground`. */
async function seal({ ground = "#ffffff", defs = "" } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">${defs}`
    + (ground ? `<rect width="800" height="800" fill="${ground}"/>` : "")
    + `<circle cx="400" cy="400" r="250" fill="none" stroke="${hex(RED)}" stroke-width="30"/>`
    + `<rect x="370" y="370" width="60" height="60" fill="${hex(RED)}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function pixels(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => [...data.slice((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  return { info, at };
}

describe("normalizeSeal", () => {
  test("white paper becomes transparent, inside the ring too, and the red is the red that was scanned", async () => {
    const { buffer, removed } = await normalizeSeal(await seal());
    expect(removed).toBe(true);
    const { info, at } = await pixels(buffer);
    const mid = Math.floor(info.width / 2);
    expect(at(0, 0)[3]).toBe(0);
    // Paper between the ring and the centre square: see-through.
    expect(at(mid - 100, mid)[3]).toBe(0);
    // The centre square: the exact colour, fully opaque.
    expect(at(mid, mid)).toEqual([...RED, 255]);
  });

  test("a solid coloured background goes too, not only white", async () => {
    const { buffer, removed } = await normalizeSeal(await seal({ ground: "#c9d8ea" }));
    expect(removed).toBe(true);
    const { info, at } = await pixels(buffer);
    expect(at(1, 1)[3]).toBe(0);
    expect(at(Math.floor(info.width / 2), Math.floor(info.height / 2))).toEqual([...RED, 255]);
  });

  test("is trimmed to the stamp with a small margin", async () => {
    const { buffer } = await normalizeSeal(await seal());
    const { info } = await pixels(buffer);
    // The ring is 530 px across (r 250 + half a 30 px stroke, each side),
    // plus a margin of 3% on each side.
    expect(info.width).toBeGreaterThanOrEqual(530);
    expect(info.width).toBeLessThan(600);
    expect(info.height).toBe(info.width);
  });

  test("a background that is not one colour is kept as uploaded, and says so", async () => {
    const defs = '<defs><linearGradient id="g"><stop offset="0" stop-color="#202020"/><stop offset="1" stop-color="#f0f0f0"/></linearGradient></defs>';
    const input = await seal({ ground: "url(#g)", defs });
    const { buffer, removed } = await normalizeSeal(input);
    expect(removed).toBe(false);
    const { info, at } = await pixels(buffer);
    expect([info.width, info.height]).toEqual([800, 800]);
    expect(at(0, 0)[3]).toBe(255);
  });

  test("a seal already cut out is only trimmed", async () => {
    const { buffer, removed } = await normalizeSeal(await seal({ ground: null }));
    expect(removed).toBe(false);
    const { info, at } = await pixels(buffer);
    expect(info.width).toBeLessThan(600);
    expect(at(Math.floor(info.width / 2), Math.floor(info.height / 2))).toEqual([...RED, 255]);
  });

  test("a blank page is refused rather than saved as an empty seal", async () => {
    const blank = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await expect(normalizeSeal(blank)).rejects.toMatchObject({ code: "EMPTY_SEAL" });
  });
});
