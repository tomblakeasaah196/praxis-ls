#!/usr/bin/env node
/**
 * Does LibreOffice convert, inside the built image, as the user the API runs as?
 *
 * Run by CI's docker-build job (`docker exec praxis-ci node
 * scripts/ci/office-preview-probe.js`). The unit tests mock the process and a
 * developer PC has no LibreOffice, so this is the one place the real thing is
 * exercised before a deploy: a missing package, a missing import filter, a
 * profile directory `node` cannot write, or a musl incompatibility would all
 * otherwise surface as "This file could not be read" on the first Word file a
 * person opens.
 *
 * Three real conversions through the same runner the preview uses
 * (src/services/office-preview/soffice.js): a Word file (Writer), a workbook
 * (Calc) and a CSV with French separators (Calc's text import). Prints one
 * line, `OFFICE_PREVIEW_REPORT {json}`, and exits non-zero on any failure.
 */
"use strict";

const soffice = require("../../src/services/office-preview/soffice");

/** The smallest .docx Writer opens: content types, the package relation, one paragraph. */
async function tinyDocx() {
  const JSZip = require("jszip");
  const zip = new JSZip();
  zip.file("[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + "<w:body><w:p><w:r><w:t>Preview probe</w:t></w:r></w:p></w:body></w:document>");
  return zip.generateAsync({ type: "nodebuffer" });
}

async function tinyXlsx() {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Probe");
  ws.addRow(["Item", "Amount"]);
  ws.addRow(["Freight", 1250]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function main() {
  const report = { binary: soffice.resolveSofficePath(), results: [] };
  const cases = [
    ["docx", await tinyDocx(), {}],
    ["xlsx", await tinyXlsx(), {}],
    ["csv", Buffer.from("Article;Montant\nFret;1250\n"), { csvSeparator: ";" }],
  ];
  for (const [ext, buffer, opts] of cases) {
    const started = Date.now();
    try {
      const pdf = await soffice.convertToPdf(buffer, ext, opts);
      report.results.push({ ext, ok: pdf.subarray(0, 5).toString("latin1") === "%PDF-", pdf_bytes: pdf.length, ms: Date.now() - started });
    } catch (err) {
      report.results.push({ ext, ok: false, code: err.code || null, error: String(err.message).slice(0, 300), ms: Date.now() - started });
    }
  }
  const ok = Boolean(report.binary) && report.results.every((r) => r.ok);
  console.warn("OFFICE_PREVIEW_REPORT " + JSON.stringify({ ok, ...report }));
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.warn("OFFICE_PREVIEW_REPORT " + JSON.stringify({ ok: false, error: String(err && err.message) }));
  process.exit(1);
});
