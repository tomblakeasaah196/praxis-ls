"use strict";

/**
 * The Canvas downloads as a Word document in the company's look (Help Center
 * audit A21, owner's decision 09/12/2026). It used to download a `.md` file.
 *
 * Read back with mammoth (already a dependency, used for .docx previews), so
 * the test checks what a person opening the file would read, not the XML.
 */

const JSZip = require("jszip");
const mammoth = require("mammoth");
const { buildCanvasDocument, _internal } = require("../../src/modules/ai/assistant/assistant.docx");

const context = (extra = {}) => ({
  tenant: { name: "Example Logistics", primary: "#1F6F43", primaryForeground: "#FFFFFF", fontBody: "Inter, sans-serif", logo: null },
  entity: {},
  env: "live",
  timezone: "Africa/Douala",
  generatedAt: new Date("2026-07-27T10:00:00Z"),
  ...extra,
});

const DRAFT = [
  "# Overdue Receivables",
  "",
  "Three customers owe **12,400,000 XAF** past *60 days*.",
  "",
  "- Call [Atlas Freight](/finance/receivables) first",
  "- Hold new bookings",
  "",
  "1. Send reminders",
  "2. Escalate",
  "",
  "| Customer | Amount |",
  "| --- | --- |",
  "| Atlas Freight | 7,000,000 |",
  "| Delta Mining | 5,400,000 |",
  "",
  "> Figures from TEST data.",
].join("\n");

async function read(buf) {
  const { value } = await mammoth.extractRawText({ buffer: buf });
  return value;
}

describe("Canvas as a Word document", () => {
  it("is a real .docx carrying the title, the prose, the lists and the table", async () => {
    const buf = await buildCanvasDocument(DRAFT, context(), { title: "Receivables Follow-Up", askedBy: "Serge Mbarga" });
    expect(buf.subarray(0, 2).toString()).toBe("PK"); // a zip, as every .docx is
    const text = await read(buf);
    expect(text).toContain("Receivables Follow-Up");
    expect(text).toContain("Overdue Receivables");
    expect(text).toContain("Three customers owe 12,400,000 XAF past 60 days.");
    // A link keeps its words and loses an in-app address nobody can follow in Word.
    expect(text).toContain("Call Atlas Freight first");
    expect(text).not.toContain("/finance/receivables");
    expect(text).toContain("Atlas Freight");
    expect(text).toContain("5,400,000");
    expect(text).toContain("Figures from TEST data.");
    // No markdown markers survive into the document.
    expect(text).not.toMatch(/\*\*|^#|\|/m);
  });

  it("wears the company's look: its name in the header, its colour, its font", async () => {
    const buf = await buildCanvasDocument(DRAFT, context(), { title: "Draft" });
    const zip = await JSZip.loadAsync(buf);
    const files = Object.keys(zip.files);
    const header = await zip.file(files.find((f) => /word\/header\d*\.xml$/.test(f))).async("string");
    expect(header).toContain("Example Logistics");
    expect(header).toContain("1F6F43");
    const styles = await zip.file("word/styles.xml").async("string");
    expect(styles).toContain("Inter");
    const footer = await zip.file(files.find((f) => /word\/footer\d*\.xml$/.test(f))).async("string");
    // Day first, as every date a person reads in this product.
    expect(footer).toContain("27/07/2026");
  });

  it("says TEST SANDBOX on a TEST copy, and nothing of the kind on LIVE", async () => {
    const headerOf = async (env) => {
      const zip = await JSZip.loadAsync(await buildCanvasDocument("Hello", context({ env }), {}));
      const name = Object.keys(zip.files).find((f) => /word\/header\d*\.xml$/.test(f));
      return zip.file(name).async("string");
    };
    expect(await headerOf("sandbox")).toContain("TEST SANDBOX");
    expect(await headerOf("live")).not.toContain("TEST SANDBOX");
  });

  it("keeps text it does not recognise rather than dropping it", async () => {
    const text = await read(await buildCanvasDocument("~~struck~~ and <b>tags</b>", context(), {}));
    expect(text).toContain("~~struck~~ and <b>tags</b>");
  });

  it("falls back to neutral colours and Calibri when the company has no look yet", () => {
    expect(_internal.hex(null)).toBe("1F2937");
    expect(_internal.hex("#abcdef")).toBe("ABCDEF");
    expect(_internal.family(null, "Calibri")).toBe("Calibri");
    expect(_internal.family("'Source Sans 3', sans-serif", "Calibri")).toBe("Source Sans 3");
  });
});
