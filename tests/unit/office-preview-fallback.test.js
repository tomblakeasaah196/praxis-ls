"use strict";
/**
 * The light preview of an Office file (DOC-05), used where LibreOffice is not
 * installed or its queue is full. It must show the words and the numbers, run
 * nothing, fetch nothing, and say plainly when a file cannot be read.
 *
 * sanitize-html's ESM parser cannot load under jest (see mail-compose.test.js),
 * so in this process it is a marker that proves every rendering is ROUTED
 * through it; the real library runs in a child process at the bottom.
 */
jest.mock("sanitize-html", () => {
  const fn = (html, opts) => {
    fn.calls.push(opts);
    return String(html || "");
  };
  fn.calls = [];
  return fn;
});

const { execFileSync } = require("child_process");
const path = require("path");
const JSZip = require("jszip");
const ExcelJS = require("exceljs");
const sanitizeHtml = require("sanitize-html");
const { SANITIZE } = require("../../src/modules/hr/candidate/candidate.preview");
const fallback = require("../../src/services/office-preview/fallback");

beforeEach(() => {
  sanitizeHtml.calls.length = 0;
});
afterEach(() => {
  // Whatever was rendered went through the Word-CV rules, once.
  for (const opts of sanitizeHtml.calls) expect(opts).toBe(SANITIZE);
});

async function docx(bodyXml) {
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
    + `<w:body>${bodyXml}</w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

const para = (text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

describe("Word, through mammoth", () => {
  it("renders the text as sanitised HTML, markup in the text escaped rather than run", async () => {
    const out = await fallback.lightPreview(await docx(para("Delivery terms") + para("&lt;script&gt;alert(1)&lt;/script&gt;")), "docx");
    expect(out.kind).toBe("html");
    expect(out.html).toContain("Delivery terms");
    expect(out.html).not.toMatch(/<script/i);
  });

  it("is a 422 with one plain sentence when the file is not a Word file", async () => {
    await expect(fallback.lightPreview(Buffer.from("not a zip at all"), "docx"))
      .rejects.toMatchObject({ status: 422, code: "PREVIEW_UNREADABLE", message: "This Word file could not be read." });
  });
});

describe("Excel, through exceljs", () => {
  it("renders each visible sheet as a plain table, dates day-first and values escaped", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Costs");
    ws.addRow(["Item", "Due", "Amount"]);
    ws.addRow(["<b>Freight</b>", new Date(Date.UTC(2026, 6, 3)), 1250]);
    ws.addRow(["Total", null, { formula: "C2", result: 1250 }]);
    wb.addWorksheet("Notes").addRow(["See contract"]);
    const hidden = wb.addWorksheet("Secret");
    hidden.state = "hidden";
    hidden.addRow(["hidden value"]);
    const out = await fallback.lightPreview(Buffer.from(await wb.xlsx.writeBuffer()), "xlsx");
    expect(out.kind).toBe("html");
    expect(out.html).toContain("<table>");
    expect(out.html).toContain("03/07/2026"); // the 3rd of July, never March
    expect(out.html).toContain("&lt;b&gt;Freight&lt;/b&gt;");
    expect(out.html).toContain("1250");
    expect(out.html).toContain("Costs");
    expect(out.html).toContain("See contract");
    expect(out.html).not.toContain("hidden value");
    expect(out.truncated).toBe(false);
  });

  it("stops at the row cap and says it did", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Big");
    for (let i = 1; i <= fallback.MAX_ROWS + 20; i += 1) ws.addRow([`row ${i}`]);
    const out = await fallback.lightPreview(Buffer.from(await wb.xlsx.writeBuffer()), "xlsx");
    expect(out.truncated).toBe(true);
    expect(out.html).toContain(`row ${fallback.MAX_ROWS}<`);
    expect(out.html).not.toContain(`row ${fallback.MAX_ROWS + 1}<`);
  });

  it("is a 422 when the workbook cannot be read", async () => {
    await expect(fallback.lightPreview(Buffer.from("garbage"), "xlsx")).rejects.toMatchObject({ status: 422 });
  });
});

describe("CSV", () => {
  it("finds the separator a French export uses and keeps quoted fields whole", () => {
    const { rows, separator } = fallback.parseCsv('Article;Montant;Note\nFret;1250;"a; b"\n"say ""hi""";2;\n');
    expect(separator).toBe(";");
    expect(rows).toEqual([["Article", "Montant", "Note"], ["Fret", "1250", "a; b"], ['say "hi"', "2", ""]]);
  });

  it("renders a table and caps the rows", async () => {
    const lines = ["a,b"];
    for (let i = 0; i < fallback.MAX_ROWS + 5; i += 1) lines.push(`${i},<x>`);
    const out = await fallback.lightPreview(Buffer.from(lines.join("\r\n")), "csv");
    expect(out.kind).toBe("html");
    expect(out.truncated).toBe(true);
    expect(out.html).toContain("&lt;x&gt;");
    expect((out.html.match(/<tr>/g) || []).length).toBe(fallback.MAX_ROWS);
  });

  it("caps the columns too", async () => {
    const wide = Array.from({ length: fallback.MAX_COLS + 3 }, (_, i) => `c${i}`).join(",");
    const out = await fallback.lightPreview(Buffer.from(wide), "csv");
    expect(out.truncated).toBe(true);
    expect(out.html).toContain(`c${fallback.MAX_COLS - 1}<`);
    expect(out.html).not.toContain(`c${fallback.MAX_COLS}<`);
  });
});

describe("with the real sanitize-html, in a Node child process", () => {
  it("renders a Word file and a sheet, and strips what the rules do not allow", async () => {
    const word = (await docx(para("Delivery terms"))).toString("base64");
    const code = `
      const f = require(${JSON.stringify(path.join(__dirname, "..", "..", "src", "services", "office-preview", "fallback.js"))});
      const sanitize = require("sanitize-html");
      const { SANITIZE } = require(${JSON.stringify(path.join(__dirname, "..", "..", "src", "modules", "hr", "candidate", "candidate.preview.js"))});
      (async () => {
        const w = await f.lightPreview(Buffer.from(${JSON.stringify(word)}, "base64"), "docx");
        const s = await f.lightPreview(Buffer.from("a,b\\n1,2\\n"), "csv");
        const hostile = sanitize('<p onclick="x()">hi</p><script>bad()</script><img src="https://elsewhere.example/t.png">', SANITIZE);
        process.stdout.write(JSON.stringify({ w, s, hostile }));
      })();`;
    const out = JSON.parse(execFileSync(process.execPath, ["-e", code], { cwd: path.join(__dirname, "..", ".."), encoding: "utf8" }));
    expect(out.w).toEqual({ kind: "html", html: "<p>Delivery terms</p>" });
    expect(out.s.html).toBe("<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>");
    // No script, no handler, and no image that would make the reader's browser fetch from elsewhere.
    expect(out.hostile).toBe("<p>hi</p><img />");
  });
});

describe("what has no light reader", () => {
  it.each(["pptx", "ppt", "doc", "xls"])("offers %s as a download", async (ext) => {
    await expect(fallback.lightPreview(Buffer.from("x"), ext)).resolves.toEqual({ kind: "download", reason: "no_converter" });
  });
});
