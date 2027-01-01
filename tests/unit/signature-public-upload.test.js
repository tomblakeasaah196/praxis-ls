/**
 * An external signer may upload a picture of their signature instead of
 * drawing it (Configure review SET-02, 10/12/2026). The picture goes through
 * the same clean-up engine as My Signature's uploads before it is stored: its
 * paper made transparent, trimmed to the ink, and kept under the stored
 * mark's 200 KB ceiling.
 */
"use strict";

const sharp = require("sharp");
const { cleanUploadedMark } = require("../../src/modules/vault/signature_public/signature_public.service");
const { schemas: { completeBody } } = require("../../src/modules/vault/signature_public/signature_public.validator");

const asDataUrl = (buf, mime = "image/png") => `data:${mime};base64,${buf.toString("base64")}`;

/** A sheet of paper with one stroke on it, as a phone photo of a signature is. */
async function photo() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">`
    + `<rect width="1200" height="900" fill="#f4efe2"/>`
    + `<rect x="500" y="420" width="240" height="40" fill="#1a2a8a"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

describe("an uploaded signature on the public signing page", () => {
  test("is trimmed to the ink, with the paper made transparent", async () => {
    const out = await cleanUploadedMark(asDataUrl(await photo(), "image/jpeg"), "en");
    expect(out.startsWith("data:image/png;base64,")).toBe(true);
    const png = Buffer.from(out.split(",")[1], "base64");
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBeLessThan(300);
    expect(info.height).toBeLessThan(80);
    expect(data[3]).toBe(0); // the corner is paper, so see-through
    expect(out.length).toBeLessThanOrEqual(200_000);
  });

  test("a picture with no signature in it is refused in the signer's language", async () => {
    const blank = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await expect(cleanUploadedMark(asDataUrl(blank), "en")).rejects.toMatchObject({
      code: "EMPTY_SIGNATURE", status: 422, message: expect.stringMatching(/draw your signature/),
    });
    await expect(cleanUploadedMark(asDataUrl(blank), "fr")).rejects.toMatchObject({
      code: "EMPTY_SIGNATURE", message: expect.stringMatching(/dessinez votre signature/),
    });
  });

  test("the page says where the mark came from, and nothing else is accepted", () => {
    const base = { preset_code: "DRAWN", mark_image_b64: "data:image/png;base64,AAAA" };
    expect(completeBody.safeParse({ ...base, mark_source: "UPLOADED" }).success).toBe(true);
    expect(completeBody.safeParse({ ...base, mark_source: "DRAWN" }).success).toBe(true);
    expect(completeBody.safeParse(base).success).toBe(true);
    expect(completeBody.safeParse({ ...base, mark_source: "PROVIDER" }).success).toBe(false);
  });

  test("the code comes with the signature, six digits (SIG-35)", () => {
    const base = { preset_code: "STAMP" };
    expect(completeBody.parse({ ...base, code: "123456" })).toMatchObject({ code: "123456" });
    for (const code of ["12345", "1234567", "12345a", ""]) expect(completeBody.safeParse({ ...base, code }).success).toBe(false);
  });
});
