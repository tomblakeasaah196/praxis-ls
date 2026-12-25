"use strict";
/* global document, window */
/**
 * A paper the app just gave, shown on camera (doc/TRAINING_VIDEOS.md §4.3): the first page of the very file that was
 * downloaded, on a plain desk. A filming browser has no PDF viewer, so the client's own `pdfjs-dist` draws the
 * page in a tab of its own, off camera, and the scene's page shows the picture. The desk is `about:blank`, so the
 * Help Center's manifest does not take it for a screen of the product.
 */
const fs = require("node:fs");
const path = require("node:path");

const PDFJS = path.resolve(__dirname, "../../client/node_modules/pdfjs-dist/legacy/build");
const DESK = "http://desk.test/";

/** Page `n` of the PDF in `file`, as a PNG data URL twice the size it is shown at. */
async function picture(context, file, n = 1) {
  const tab = await context.newPage();
  try {
    await tab.route(`${DESK}**`, (route) => {
      const name = path.basename(new URL(route.request().url()).pathname);
      if (name === "paper.pdf") return route.fulfill({ body: fs.readFileSync(file), contentType: "application/pdf" });
      if (/^pdf(\.worker)?(\.min)?\.mjs$/.test(name)) return route.fulfill({ body: fs.readFileSync(path.join(PDFJS, name)), contentType: "text/javascript" });
      return route.fulfill({ body: "<!doctype html><title>desk</title>", contentType: "text/html" });
    });
    await tab.goto(DESK);
    return await tab.evaluate(async ([desk, page]) => {
      const lib = await import(`${desk}pdf.min.mjs`);
      lib.GlobalWorkerOptions.workerSrc = `${desk}pdf.worker.min.mjs`;
      const doc = await lib.getDocument({ url: `${desk}paper.pdf` }).promise;
      const p = await doc.getPage(page);
      const view = p.getViewport({ scale: 2.4 });
      const canvas = document.createElement("canvas");
      canvas.width = view.width;
      canvas.height = view.height;
      await p.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
      return canvas.toDataURL("image/png");
    }, [DESK, n]);
  } finally {
    await tab.close();
  }
}

/** Show a download's first page on the shot's own page, and move slowly down it. */
async function show(s, download) {
  const png = await picture(s.page.context(), await download.path());
  await s.page.goto("about:blank");
  await s.page.setContent(`<!doctype html><html><body style="margin:0;background:#dfe5ee">
    <div style="width:880px;margin:36px auto 60px;background:#fff;box-shadow:0 14px 46px rgba(16,30,52,.24)"><img alt="" src="${png}" style="display:block;width:100%"></div></body></html>`);
  await s.page.waitForFunction(() => { const i = document.images[0]; return i && i.complete && i.naturalWidth > 0; });
  await s.page.evaluate(() => window.scrollTo(0, 0));
}

module.exports = { show, picture };
