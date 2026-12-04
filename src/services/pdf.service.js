/**
 * PDF service (KB §8.4). Renders HTML → PDF (playwright-core/Chromium, lazily required
 * so importing this module never launches a browser), stores it via the storage
 * driver, computes the SHA-256 content DNA, and captures it in document_vault
 * with a QR-verifiable token. Runs from the `pdf` worker job.
 */
"use strict";

const crypto = require("crypto");
const { config } = require("../config/env");
const storage = require("./storage.service");
const documents = require("./documents/document.service");
const { getSetting } = require("../shared/config/settings");
const { assertDocType } = require("../modules/vault/document_vault/document_vault.types");
const { AppError } = require("../utils/errors");

// Moved to services/chromium.js when the signature card renderer turned out to
// be launching WITHOUT it — see that file's header for the failure it caused.
// One definition, two callers.
const { resolveChromiumPath } = require("./chromium");

/** SHA-256 hex of the rendered bytes — the doc DNA a QR resolves and re-checks. */
function contentHash(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/*
 * `verifyToken()` used to live here. It returned a "praxis" custom-scheme URI
 * carrying an entity_ref and the first 16 hex of the RENDERED-BYTES hash, and
 * that string was printed on the page under "Verify authenticity", set as
 * the X-Praxis-Verify response header, and encoded into nothing at all — there
 * was no QR image anywhere in the product.
 *
 * It is deleted rather than fixed, for two reasons (guide §5.2):
 *
 *   1. That scheme is not one any phone, scanner or browser resolves. It
 *      promised a reader their document was checkable and handed them a token
 *      no tool on earth accepts.
 *   2. The hash in it was over the rendered bytes — which contain the QR — so
 *      it could never have been printed on the document it described. That
 *      circularity is the structural defect the canonical CONTENT hash exists
 *      to remove (services/signatures/canonical.js).
 *
 * The replacement is `services/signatures/verify-link.js`: a real https URL on
 * the tenant's own host, carrying a verify code minted BEFORE the render, with
 * the QR drawn into the page by `kit.verifyBlock`.
 */

/**
 * Render HTML to a PDF Buffer. Chromium is the system one, from
 * PUPPETEER_EXECUTABLE_PATH (the name is historical: the renderer was Puppeteer until 15/11/2026, when
 * it became playwright-core, which drives the same Chromium and has no dependencies of its own. The
 * variable keeps its name so no deployed .env, compose file or runbook has to change).
 */
/**
 * A per-page footer the document asks for, by carrying
 * `<meta name="praxis-page-footer" content="…">` (HTML-escaped).
 *
 * A multi-page document (the employment contract) prints its number, "Page n
 * of N" and the parties' initials boxes on every sheet. Chromium draws that
 * only through its own footer template, in the page's bottom margin, so the
 * template opts in here rather than every render growing a parameter. A
 * document without the tag renders exactly as before.
 *
 * The footer template is Chromium's, not ours: it has no access to the page's
 * fonts or styles, which is why the template inlines its own.
 */
function pageFooterOptions(html) {
  const m = /<meta name="praxis-page-footer" content="([^"]*)">/.exec(String(html || ""));
  if (!m) return {};
  const footerTemplate = m[1]
    .replace(/&quot;/g, "\"")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return { displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate };
}

/**
 * THE ONE-PAGE BACKSTOP (owner, 4 Dec 2026: "PAYSLIP IS ONE PAGE").
 *
 * A payslip, a delivery note and a transit order are each ONE sheet: signed,
 * stamped and filed as one, and the second sheet is the one that goes missing.
 * Each template solves its `--k` from a height model of measured constants
 * (kit.fitScale), and that model is right to within a millimetre or two. A
 * millimetre was enough: the unsigned payslip sample measured 265.4mm on a
 * 265mm page, and Chromium printed a second sheet for the last 0.4mm.
 *
 * So the model is the first line and this is the second. A document whose page
 * is a single `.doc > .sheet` declares itself a one-page instrument; if its PDF
 * comes out longer than one page, `--k` is tightened a step and it is printed
 * again, until it fits or `--k` reaches the kit's floor (where the blocks that
 * never shrink, the seals and their QR, own the page and it honestly spills).
 * Nothing is dropped and nothing is measured on a page that already fits, so
 * the ordinary render costs nothing extra.
 *
 * `page` is anything with Playwright's `evaluate` and `pdf`; `pdfOnce` prints.
 */
const ONE_PAGE_STEP = 0.97;
const { FIT_FLOOR: ONE_PAGE_FLOOR } = require("./documents/templates/kit"); // below it nothing is legible
const ONE_PAGE_TRIES = 12;

/** Pages in a PDF Chromium printed: one `/Type /Page` object each. */
function pdfPageCount(buffer) {
  return (Buffer.from(buffer).toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
}

/* global document, getComputedStyle -- the two evaluate callbacks below run in the page, not in Node */
async function holdToOnePage(page, pdfOnce) {
  let pdf = await pdfOnce();
  if (pdfPageCount(pdf) <= 1) return pdf;
  const k0 = await page.evaluate(() => {
    const sheets = document.querySelectorAll(".doc > .sheet");
    if (sheets.length !== 1) return null;
    const k = parseFloat(getComputedStyle(document.querySelector(".doc")).getPropertyValue("--k"));
    return Number.isFinite(k) ? k : 1;
  });
  if (k0 === null) return pdf; // not a one-page instrument: a contract may run to several
  let k = k0;
  for (let i = 0; i < ONE_PAGE_TRIES && k > ONE_PAGE_FLOOR; i += 1) {
    k = Math.max(ONE_PAGE_FLOOR, Math.round(k * ONE_PAGE_STEP * 1000) / 1000);
    await page.evaluate((next) => document.querySelector(".doc").style.setProperty("--k", String(next)), k);
    pdf = await pdfOnce();
    if (pdfPageCount(pdf) <= 1) return pdf;
  }
  return pdf;
}

async function renderHtml(html) {
  /// eslint-disable-next-line global-require
  const { chromium } = require("playwright-core");
  const executablePath = resolveChromiumPath();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle" });
    // Buffer.from IS the fix (BAD_STORAGE_BUFFER, live 22 Aug 2026).
    //
    // Puppeteer 23 changed `page.pdf()` to resolve a **Uint8Array** where it
    // used to resolve a Node Buffer. (Playwright returns a Buffer, but the wrapper stays: it is what
    // `storage.put` requires, it costs one copy, and it keeps the boundary correct whichever engine
    // renders.) Every byte is identical and every
    // downstream consumer that only reads bytes kept working — crypto's
    // .update() takes a Uint8Array happily, so the content hash was computed
    // fine — but `storage.put` requires a real Buffer, deliberately, and
    // Buffer.isBuffer(uint8Array) is false. So every render reached the storage
    // boundary and was rejected there with a 400: "Only binary buffers can be
    // stored". Contracts, payslips, invoices — all of them, on every tenant.
    //
    // It was invisible for so long because the deploy preflight has ALWAYS
    // wrapped it (scripts/ops/puppeteer-preflight.js:74). The preflight
    // therefore rendered a valid PDF and reported ok:true on the very same
    // container in which every real render was failing — a green check on a
    // code path that differed from production by exactly this call.
    //
    // Not `Buffer.from(u8.buffer)`: a typed array can be a VIEW into a larger
    // ArrayBuffer, and taking `.buffer` would grab the whole backing store
    // (trailing slack and all) rather than the view. `Buffer.from(typedArray)`
    // copies the view's own bytes, which is what we want.
    const options = { format: "A4", printBackground: true, ...pageFooterOptions(html) };
    return Buffer.from(await holdToOnePage(page, () => page.pdf(options)));
  } finally {
    await browser.close();
  }
}

/**
 * Render → store → capture. `key` is the storage key (tenant-namespaced by the
 * caller). Returns { key, public_url, doc_id, content_hash }. `render` is
 * injectable for tests.
 *
 * `doc_id` is the document_vault row created for the bytes — the only handle a
 * client can download through (GET /documents/:id/download is auth-gated, while
 * `/media` only serves the public allow-list prefixes; a generated document's
 * `public_url` is therefore never a working download target).
 */
async function renderAndStore(client, { html, key, entityRef, docType, render = renderHtml }) {
  const buffer = await render(html);
  const hash = contentHash(buffer);
  const stored = await storage.put(buffer, { key, contentType: "application/pdf" });
  const doc = await documents.capture(client, { entityRef, docType, storagePath: stored.key, contentHash: hash, status: "VERIFIED" });
  return { key: stored.key, public_url: stored.public_url, doc_id: doc.doc_id, content_hash: hash };
}

// ── Template-driven rendering (GAP_FIXES_PLAN §5.1) ───────────────────────────
// The `document_template` setting (§1.1) was validated on write but never read:
// renderAndStore took fully-formed `html` from the caller, so a tenant's
// body_html / css_vars / published status rendered nothing. renderDocType closes
// that gap — it resolves the template a tenant configured for a doc_type and is
// the enforcement point for the "settings are a contract" rule.

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** Resolve {{ path.to.value }} placeholders against `data` (HTML-escaped). */
function interpolate(body, data) {
  return String(body || "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path) => {
    const v = path.split(".").reduce((o, k) => (o === null || o === undefined ? o : o[k]), data);
    return v === null || v === undefined ? "" : escapeHtml(v);
  });
}

/** Turn the template's css_vars object into a :root custom-property block. */
function cssVarsBlock(vars) {
  if (!vars || typeof vars !== "object" || Array.isArray(vars)) return "";
  const decls = Object.entries(vars)
    .map(([k, v]) => "--" + String(k).replace(/[^\w-]/g, "") + ": " + String(v) + ";")
    .join(" ");
  return decls ? "<style>:root{" + decls + "}</style>" : "";
}

/** Assemble a full HTML document from a resolved template + row data. */
function buildHtml(template, data) {
  const body = interpolate(template.body_html, data);
  return "<!doctype html><html><head><meta charset=\"utf-8\">"
    + cssVarsBlock(template.css_vars)
    + "</head><body>" + body + "</body></html>";
}

/**
 * Render a document from the tenant's configured template for `docType`, then
 * store + capture it (via renderAndStore). Enforces the template contract:
 *  - unknown docType            → UNKNOWN_DOC_TYPE (422, via the registry)
 *  - no template configured     → NOT_CONFIGURED  (422)
 *  - template not published     → TEMPLATE_NOT_PUBLISHED (409)
 * `data` is the row/context the template interpolates. `render` is injectable
 * for tests. Returns the same shape as renderAndStore.
 */
async function renderDocType(client, { docType, data = {}, entityRef, key, render = renderHtml }) {
  assertDocType(docType);
  if (docType === null || docType === undefined) throw new AppError("NO_DOC_TYPE", "docType is required to resolve a template", 422);
  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entityRef is required", 422);
  const template = await getSetting(client, "document_template", docType, null);
  if (!template || typeof template !== "object") {
    // 424 CONFIG_MISSING — the request was valid; the template that would
    // render it hasn't been set up yet. The client renders a callout with a
    // link straight to the templates screen, so the user isn't left staring
    // at "Something went wrong" with no path forward.
    throw new AppError(
      "CONFIG_MISSING",
      `No '${docType}' document template has been set up yet.`,
      424,
      {
        setting_key: `document_template.${docType}`,
        settings_route: "/settings/document-templates",
        feature: `${docType} PDF rendering`,
      },
    );
  }
  const status = template.status || "draft";
  if (status !== "published") {
    throw new AppError("TEMPLATE_NOT_PUBLISHED", "document_template '" + docType + "' is '" + status + "'; publish it to render", 409);
  }
  const html = buildHtml(template, data);
  return renderAndStore(client, { html, key, entityRef, docType, render });
}

module.exports = {
  contentHash, renderHtml, renderAndStore, pageFooterOptions, holdToOnePage, pdfPageCount,
  renderDocType, interpolate, cssVarsBlock, buildHtml,
};
