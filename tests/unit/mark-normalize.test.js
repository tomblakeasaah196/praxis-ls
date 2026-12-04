/**
 * A saved signature is trimmed to its ink and its paper made transparent, with
 * the ink's colour untouched (owner, 4 Dec 2026). Signatures saved before 14920
 * are trimmed once, the first time they are loaded.
 */
"use strict";

const sharp = require("sharp");
const { normalizeSignature, fromDataUrl } = require("../../src/services/signatures/mark-normalize");

const INK = [26, 42, 138];
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

/** A 1200×900 sheet with one stroke in the middle, as a phone photo would be. */
async function sheet({ paper = "#ffffff", extra = "" } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">`
    + (paper ? `<rect width="1200" height="900" fill="${paper}"/>` : "")
    + `<rect x="500" y="420" width="240" height="40" fill="${hex(INK)}"/>${extra}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function pixels(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => [...data.slice((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  return { info, at };
}

describe("normalizeSignature", () => {
  test("trims a sheet of paper down to the ink, with a small even margin", async () => {
    const out = await normalizeSignature(await sheet());
    const { info } = await pixels(out);
    // 240×40 of ink, plus a margin of max(4, 6% of 40) = 4 on every side.
    expect(info.width).toBe(248);
    expect(info.height).toBe(48);
  });

  test("the paper becomes transparent and the ink keeps its exact colour", async () => {
    const out = await normalizeSignature(await sheet({ paper: "#efe6cf" }));
    const { at, info } = await pixels(out);
    expect(at(0, 0)[3]).toBe(0);
    expect(at(info.width - 1, info.height - 1)[3]).toBe(0);
    expect(at(Math.floor(info.width / 2), Math.floor(info.height / 2))).toEqual([...INK, 255]);
  });

  test("a speck of dust at the edge of the sheet does not stretch the box", async () => {
    const out = await normalizeSignature(await sheet({ extra: '<rect x="30" y="30" width="3" height="3" fill="#333333"/>' }));
    const { info } = await pixels(out);
    expect(info.width).toBe(248);
  });

  test("an image already cut out is only trimmed", async () => {
    const out = await normalizeSignature(await sheet({ paper: null }));
    const { info, at } = await pixels(out);
    expect([info.width, info.height]).toEqual([248, 48]);
    expect(at(Math.floor(info.width / 2), Math.floor(info.height / 2))).toEqual([...INK, 255]);
  });

  test("is idempotent: a second pass changes nothing", async () => {
    const once = await normalizeSignature(await sheet({ paper: "#f4f4f4" }));
    const twice = await normalizeSignature(once);
    const a = await sharp(once).raw().toBuffer();
    const b = await sharp(twice).raw().toBuffer();
    expect(b.equals(a)).toBe(true);
  });

  test("a blank sheet is refused, not saved as an invisible signature", async () => {
    const blank = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await expect(normalizeSignature(blank)).rejects.toMatchObject({ code: "EMPTY_SIGNATURE" });
  });

  test("fromDataUrl reads the stored form", () => {
    const got = fromDataUrl("data:image/png;base64," + Buffer.from("abc").toString("base64"));
    expect(got.mime).toBe("image/png");
    expect(got.buffer.toString()).toBe("abc");
    expect(fromDataUrl("https://x/y.png")).toBeNull();
  });
});

/* ── The one-time trim of signatures saved before 14920 ───────────────────── */

jest.mock("../../src/modules/vault/my_signature/my_signature.repo", () => ({
  liveMarks: jest.fn(),
  writeNormalized: jest.fn(),
  stampNormalized: jest.fn(async () => {}),
  replaceMark: jest.fn(),
  sealsHeldBy: jest.fn(async () => []),
  userContact: jest.fn(async () => null),
}));
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn(async () => {}) }));
jest.mock("../../src/services/storage.service", () => ({
  put: jest.fn(async (_b, { key }) => ({ key, public_url: null })),
}));

const repo = require("../../src/modules/vault/my_signature/my_signature.repo");
const { audit } = require("../../src/shared/events/emit");
const mySignature = require("../../src/modules/vault/my_signature/my_signature.service");

const asDataUrl = (png) => "data:image/png;base64," + png.toString("base64");
const oldRow = async (over = {}) => ({
  mark_id: "m1", user_id: "u1", kind: "SIGNATURE", source: "UPLOADED", image_ref: asDataUrl(await sheet()),
  storage_key: "tenant_acme/marks/u1/signature_abc", content_hash: "old", proof_method: "PASSWORD",
  set_at: new Date("2026-11-20"), normalized_at: null, ...over,
});

describe("a signature saved before 14920", () => {
  beforeEach(() => jest.clearAllMocks());

  test("is trimmed once when it is loaded for signing, written as a new row and audited", async () => {
    const row = await oldRow();
    repo.liveMarks.mockResolvedValue([row]);
    repo.writeNormalized.mockImplementation(async (_c, mark, next) => ({ ...mark, mark_id: "m2", image_ref: next.imageRef, normalized_at: new Date() }));

    const got = await mySignature.forSigning({}, "u1");

    expect(repo.writeNormalized).toHaveBeenCalledTimes(1);
    const [, mark, next] = repo.writeNormalized.mock.calls[0];
    expect(mark.mark_id).toBe("m1");
    expect(next.storageKey).toMatch(/^tenant_acme\/marks\/u1\/signature_[0-9a-f]{12}$/);
    const { info } = await pixels(fromDataUrl(got.signature.image).buffer);
    expect([info.width, info.height]).toEqual([248, 48]);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "signature_mark.normalized" }));
  });

  test("is left alone once trimmed", async () => {
    repo.liveMarks.mockResolvedValue([await oldRow({ normalized_at: new Date() })]);
    await mySignature.forSigning({}, "u1");
    expect(repo.writeNormalized).not.toHaveBeenCalled();
  });

  test("an old upload with no ink keeps its image and is stamped as checked", async () => {
    const blank = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const row = await oldRow({ image_ref: asDataUrl(blank) });
    repo.liveMarks.mockResolvedValue([row]);
    const got = await mySignature.forSigning({}, "u1");
    expect(got.signature.image).toBe(row.image_ref);
    expect(repo.stampNormalized).toHaveBeenCalledWith(expect.anything(), "m1");
    expect(repo.writeNormalized).not.toHaveBeenCalled();
  });

  test("a failure to store never stops the person signing", async () => {
    const row = await oldRow();
    repo.liveMarks.mockResolvedValue([row]);
    repo.writeNormalized.mockRejectedValue(new Error("db down"));
    const got = await mySignature.forSigning({}, "u1");
    expect(got.signature.image).toBe(row.image_ref);
    expect(repo.stampNormalized).not.toHaveBeenCalled();
  });

  test("a name stamp is never trimmed", async () => {
    repo.liveMarks.mockResolvedValue([await oldRow({ kind: "NAME_STAMP" })]);
    await mySignature.forSigning({}, "u1");
    expect(repo.writeNormalized).not.toHaveBeenCalled();
  });
});

describe("saving a signature", () => {
  beforeEach(() => jest.clearAllMocks());

  test("stores it trimmed and transparent, and marks it as done", async () => {
    repo.replaceMark.mockImplementation(async (_c, a) => ({ mark_id: "m9", kind: a.kind, source: a.source, image_ref: a.imageRef }));
    const file = { buffer: await sheet({ paper: "#efe6cf" }), mimetype: "image/png", originalname: "scan.png" };
    const got = await mySignature.setMark({}, {
      userId: "u1", kindParam: "signature", source: "UPLOADED", file, proofMethod: "PASSWORD", slug: "acme",
    });
    expect(repo.replaceMark).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ normalized: true }));
    const { info, at } = await pixels(fromDataUrl(got.image).buffer);
    expect([info.width, info.height]).toEqual([248, 48]);
    expect(at(0, 0)[3]).toBe(0);
  });

  test("a name stamp is stored as uploaded", async () => {
    repo.replaceMark.mockImplementation(async (_c, a) => ({ mark_id: "m9", kind: a.kind, source: a.source, image_ref: a.imageRef }));
    const file = { buffer: await sheet(), mimetype: "image/png", originalname: "stamp.png" };
    const got = await mySignature.setMark({}, {
      userId: "u1", kindParam: "name-stamp", file, proofMethod: "PASSWORD", slug: "acme",
    });
    expect(repo.replaceMark).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ normalized: false }));
    const { info } = await pixels(fromDataUrl(got.image).buffer);
    expect(info.width).toBe(1024);
  });
});
