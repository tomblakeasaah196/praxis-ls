"use strict";

/**
 * What a suite prints on the way, as bytes: a page, and the picture of a
 * sender's signature. Both are stored and filed as the real ones are.
 *
 * Each is drawn by a browser, and the first browser a new machine starts takes
 * from 8 to 24 seconds. A case may take 15, so whichever suite printed first
 * could fail for nothing it tests (26/12/2026). Which one that is changes with
 * the size of the files: jest runs the largest first.
 */
const PAGE = Buffer.from("%PDF-1.4 test");

function noBrowser() {
  const pdf = require("../../../src/services/pdf.service");
  const { renderAndStore } = pdf;
  jest.spyOn(pdf, "renderHtml").mockResolvedValue(PAGE);
  jest.spyOn(pdf, "renderAndStore").mockImplementation((client, doc) => renderAndStore(client, { ...doc, render: async () => PAGE }));
  jest.spyOn(require("../../../src/modules/mail/signature/signature.png"), "render").mockResolvedValue({ buffer: Buffer.from("card"), scale: 2 });
}

module.exports = { noBrowser };
