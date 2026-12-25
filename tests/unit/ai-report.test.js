"use strict";
/**
 * AI-06: the Canvas downloads as a real report, in Word or PDF, from ONE layout.
 *
 * The first case is modelled on a real export of 10/12/2026, with invented records: its title
 * was the first sentence cut at 57 characters, its file references were the
 * stored form, an ampersand printed as its HTML entity, its records were
 * prose, and it said "13 of the 14 milestones are overdue" (11 + 1 + 1 overdue,
 * set against one file's 14). Each of those is pinned here.
 */
const JSZip = require("jszip");
const report = require("../../src/services/documents/templates/ai-report");
const kit = require("../../src/services/documents/templates/kit");
const { reportReference } = require("../../src/modules/ai/assistant/assistant.service");

const OWNER = [
  "Operations files report, 9 December 2026: three files are in flight (two open, one in progress), carrying 282 082 kg across 778 packages.",
  "## Files at a glance",
  "- SLA4B7C2D9E3F5HT (Generators to Garoua), client SAVANNA TRADING. Arrival was 2026-11-28, at \"Transit documents verified\".",
  "- SLG8H2J6K3M7N4SM (Pipes &amp; Fittings), 254 866 kg in 766 packages.",
  "## Points to act on",
  "Milestones: the Generators file has the most overdue work.",
  "Costings: all three files show a costing total of zero.",
].join("\n");

const TABLE = {
  title: "Operations files",
  columns: [
    { key: "ref", label: "Reference", type: "text" },
    { key: "title", label: "Title", type: "text" },
    { key: "weight_kg", label: "Weight (kg)", type: "number" },
    { key: "milestones_overdue", label: "Overdue milestones", type: "number" },
    { key: "dossier_id", label: "Id", type: "id" },
  ],
  rows: [
    { ref: "SLA4B7C2D9E3F5HT", title: "Generators to Garoua", weight_kg: 17316, milestones_overdue: 11, dossier_id: "d69be65d-0000-4000-8000-000000000001" },
    { ref: "SLG8H2J6K3M7N4SM", title: "Pipes &amp; Fittings", weight_kg: 254866, milestones_overdue: 1, dossier_id: "d69be65d-0000-4000-8000-000000000002" },
    { ref: null, title: "Paint", weight_kg: 9900, milestones_overdue: 1, dossier_id: "d69be65d-0000-4000-8000-000000000003" },
  ],
  total: 3,
};

const base = {
  markdown: OWNER,
  title: "Operations files report, 9 December 2026: three files are…",
  tables: [TABLE],
  figures: [{ label: "Overdue milestones", value: 13, unit: null }],
  reference: "RPT-20261210-7F3K",
  // 00:30 on 10/12 in Douala, still 9 December in UTC.
  generatedAt: new Date("2026-12-09T23:30:00Z"),
  timezone: "Africa/Douala",
  preparedBy: "Ada Okafor",
  preparedFor: "Example Logistics Ltd",
};

const role = (layout, r) => layout.parts.filter((p) => p.role === r);
const text = (p) => (p.spans || []).map((s) => s.text).join("");

describe("the report's layout (the owner's case)", () => {
  const layout = report.reportLayout(base);

  it("is titled by the words before the colon, without the model's date, and never cut", () => {
    expect(layout.title).toBe("Operations files report");
    expect(role(layout, "title")[0].text).toBe("Operations files report");
    // The opening paragraph starts after the title instead of repeating it.
    expect(text(role(layout, "para")[0])).toMatch(/^Three files are in flight/);
  });

  it("carries a document block: reference, the company's date, period, for and by", () => {
    const block = Object.fromEntries(role(layout, "block")[0].rows);
    expect(block).toEqual({
      Reference: "RPT-20261210-7F3K",
      Date: "10/12/2026",
      Period: "As at 10/12/2026",
      "Prepared for": "Example Logistics Ltd",
      "Prepared by": "Ada Okafor with Praxis AI",
    });
    expect(layout.foot.left).toBe("Confidential. For internal use");
    expect(layout.foot.middle).toBe("Figures read from Praxis on 10/12/2026");
  });

  it("prints the records as a table with totals computed from the rows, never from the prose", () => {
    const t = role(layout, "table")[0];
    expect(t.columns.map((c) => c.label)).toEqual(["Reference", "Title", "Weight (kg)", "Overdue milestones"]);
    expect(t.rows).toEqual([
      ["SL-A4B7C2D9E3F5-HT", "Generators to Garoua", "17,316", "11"],
      ["SL-G8H2J6K3M7N4-SM", "Pipes & Fittings", "254,866", "1"],
      ["Draft", "Paint", "9,900", "1"],
    ]);
    expect(t.total).toEqual(["Total", "", "282,082", "13"]);
  });

  it("puts the computed figures and the table's count in the KPI row", () => {
    expect(role(layout, "kpis")[0].items).toEqual([
      { label: "Overdue milestones", value: "13" },
      { label: "Operations files", value: "3" },
    ]);
  });

  it("groups references as screens do, decodes entities, dates day-first, typographic quotes", () => {
    const list = role(layout, "list")[0].items.map(text);
    expect(list[0]).toBe("SL-A4B7C2D9E3F5-HT (Generators to Garoua), client SAVANNA TRADING. Arrival was 28/11/2026, at “Transit documents verified”.");
    expect(list[1]).toBe("SL-G8H2J6K3M7N4-SM (Pipes & Fittings), 254,866 kg in 766 packages.");
  });

  it("keeps each line the assistant wrote as its own paragraph", () => {
    const paras = role(layout, "para").map(text);
    expect(paras).toContain("Milestones: the Generators file has the most overdue work.");
    expect(paras).toContain("Costings: all three files show a costing total of zero.");
  });

  it("never prints a database id, even when the replay hands the id column back as text", () => {
    expect(JSON.stringify(layout)).not.toMatch(/d69be65d/);
    const replayed = { ...TABLE, columns: TABLE.columns.map((c) => (c.type === "id" ? { ...c, key: "row_ref", type: "text" } : c)), rows: TABLE.rows.map(({ dossier_id, ...r }) => ({ ...r, row_ref: dossier_id })) };
    expect(JSON.stringify(report.reportLayout({ ...base, tables: [replayed] }))).not.toMatch(/d69be65d/);
  });
});

describe("one language, the AI's own", () => {
  const fr = report.reportLayout({
    ...base,
    markdown: "# Rapport des dossiers\nTrois dossiers sont en cours, pour 282 082 kg et la mention \"Urgent\". Le client n'a pas payé.\nLe taux est de 1,234 et la date 2026-12-10.",
    tables: [],
    figures: [{ label: "Jalons en retard", value: 1250000.5 }],
  });

  it("speaks French throughout when the answer is French", () => {
    expect(fr.lang).toBe("fr");
    const block = Object.fromEntries(role(fr, "block")[0].rows);
    expect(block["Préparé par"]).toBe("Ada Okafor avec l'IA Praxis");
    expect(block.Période).toBe("Au 10/12/2026");
    expect(fr.foot.left).toBe("Confidentiel. Usage interne");
    expect(fr.foot.of).toBe("sur");
  });

  it("writes numbers and quotes the French way, and leaves an ambiguous comma alone", () => {
    const p = text(role(fr, "para")[0]);
    expect(p).toContain("282 082 kg");
    expect(p).toContain("« Urgent »");
    expect(p).toContain("n’a pas");
    expect(text(role(fr, "para")[1])).toBe("Le taux est de 1,234 et la date 10/12/2026.");
    expect(role(fr, "kpis")[0].items[0].value).toBe("1 250 000,5");
  });

  it("keeps the apostrophes and the spaces French puts before : and ;", () => {
    const { tidy } = report._internal;
    expect(tidy("L'échéance est dépassée et l'écart augmente. Le solde s'élève à 5.", "fr")).toBe("L’échéance est dépassée et l’écart augmente. Le solde s’élève à 5.");
    expect(tidy("Montant : 18 000 000 XAF ; merci .", "fr").replace(/[\u00a0\u202f]/g, " ")).toBe("Montant : 18 000 000 XAF ; merci.");
    expect(tidy("Amount : 5 ; thanks", "en")).toBe("Amount: 5; thanks");
  });

  it("knows a short French text from an English one", () => {
    const { languageOf } = report._internal;
    for (const s of ["Relance de paiement", "Bonjour, merci", "Montant dû : 5 XAF", "Échéance dépassée"]) expect(languageOf(s)).toBe("fr");
    for (const s of ["Payment reminder", "Invoice total: 5 XAF", ""]) expect(languageOf(s)).toBe("en");
  });

  it("leaves years, plain numbers and day-first dates untouched in English", () => {
    const { tidy } = report._internal;
    expect(tidy("In 2026, 14 files; on 03/07/2026 and 1,234.50 XAF.", "en")).toBe("In 2026, 14 files; on 03/07/2026 and 1,234.50 XAF.");
    expect(tidy("1 250 000 XAF", "en")).toBe("1,250,000 XAF");
  });
});

describe("what a report will not compute", () => {
  it("prints no total when not every row was read", () => {
    const layout = report.reportLayout({ ...base, tables: [{ ...TABLE, truncated: true, total: 900 }] });
    const t = role(layout, "table")[0];
    expect(t.total).toBeUndefined();
    expect(role(layout, "kpis")[0].items[1]).toEqual({ label: "Operations files", value: "900" });
  });

  it("falls back to the report's own name when the text has no title", () => {
    const layout = report.reportLayout({ markdown: "This is a long first sentence that explains the situation at some length. Then a second one.", title: "This is a long first sentence that explains the situation at…" });
    expect(layout.title).toBe("Praxis AI Report");
  });
});

describe("one layout, two formats", () => {
  const entity = { legal_name: "Example Logistics Ltd", address_lines: ["1 Example Street", "Douala"], phone: "+237 600 00 00 00" };
  const cfg = kit.mergeCfg({ accent: "#1F6F43" }, { language: "en" });

  it("draws the PDF's HTML on the kit's shell, with page X of Y and the watermark only on TEST", () => {
    const live = report.toHtml(report.reportLayout(base), cfg, entity);
    expect(live).toContain("Operations files report");
    expect(live).toContain('name="praxis-page-footer"');
    expect(live).toContain("pageNumber");
    expect(live).toContain("totalPages");
    expect(live).not.toMatch(/class="wm"/);
    const test = report.toHtml(report.reportLayout({ ...base, test: true }), cfg, entity);
    expect(test).toMatch(/<div class="wm"><span>TEST<\/span><\/div>/);
  });

  it("writes the same parts into Word, with the letterhead, the totals and a page count", async () => {
    const buf = await report.toDocx(report.reportLayout({ ...base, test: true }), cfg, entity);
    const zip = await JSZip.loadAsync(buf);
    const body = await zip.file("word/document.xml").async("string");
    const files = Object.keys(zip.files);
    const header = await zip.file(files.find((f) => /word\/header\d*\.xml$/.test(f))).async("string");
    const footer = await zip.file(files.find((f) => /word\/footer\d*\.xml$/.test(f))).async("string");
    expect(body).toContain("Operations files report");
    expect(body).toContain("RPT-20261210-7F3K");
    expect(body).toContain("282,082");
    expect(body).toContain("SL-A4B7C2D9E3F5-HT");
    expect(body).toContain("1F6F43");
    expect(header).toContain("Example Logistics Ltd");
    expect(header).toContain("behindDoc=\"1\"");
    expect(footer).toContain("Confidential. For internal use");
    expect(footer).toMatch(/NUMPAGES/);
    expect(body).not.toMatch(/d69be65d/);
  });
});

describe("the report reference", () => {
  it("is the company's day and four unambiguous characters", () => {
    expect(reportReference(new Date("2026-12-09T23:30:00Z"), "Africa/Douala")).toMatch(/^RPT-20261210-[0-9A-HJKMNP-TV-Z]{4}$/);
  });
});

// The service: the records and figures come from the stored answer, read again
// with the reader's rights, never from the model's prose.
describe("exporting a canvas as a report", () => {
  const repo = require("../../src/modules/ai/assistant/assistant.repo");
  const replay = require("../../src/services/ai/answer-replay");
  const templates = require("../../src/modules/documents/template/template.service");
  const spreadsheet = require("../../src/services/spreadsheet");
  const service = require("../../src/modules/ai/assistant/assistant.service");
  const { AppError } = require("../../src/utils/errors");
  const user = { user_id: "u1", full_name: "Ada Okafor" };
  let file;

  beforeEach(() => {
    jest.restoreAllMocks();
    file = null;
    jest.spyOn(spreadsheet, "resolveContext").mockResolvedValue({
      tenant: { name: "Example", fontBody: "Inter", fontDisplay: null },
      entity: { legal_name: "Example Logistics Ltd" },
      timezone: "Africa/Douala",
      env: "sandbox",
    });
    jest.spyOn(templates, "reportFile").mockImplementation(async (_c, args) => {
      file = args;
      return Buffer.from("file");
    });
  });

  it("prints the stored answer's tables, read again, and its computed figures", async () => {
    jest.spyOn(repo, "answerForUser").mockResolvedValue({ visuals: { figures: [{ label: "Overdue milestones", value: 13 }], tables: [{ n: 1, replay: { action_key: "x" } }, { n: 2 }] } });
    jest.spyOn(replay, "replayTable")
      .mockResolvedValueOnce({ ...TABLE, truncated: false })
      .mockRejectedValueOnce(new AppError("NOT_FOUND", "This table cannot be downloaded again", 404));
    const out = await service.exportReport({}, { user, body: { markdown: OWNER, message_id: "00000000-0000-4000-8000-000000000001", format: "pdf" } });
    expect(out.format).toBe("pdf");
    expect(file.format).toBe("pdf");
    expect(file.fonts).toEqual({ body: "Inter", display: null });
    const tables = file.layout.parts.filter((p) => p.role === "table");
    expect(tables).toHaveLength(1);
    expect(tables[0].total).toEqual(["Total", "", "282,082", "13"]);
    expect(file.layout.watermark).toBe("TEST");
    const block = Object.fromEntries(file.layout.parts.find((p) => p.role === "block").rows);
    expect(block.Reference).toMatch(/^RPT-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(block["Prepared by"]).toBe("Ada Okafor with Praxis AI");
  });

  it("refuses an answer that is not the reader's own", async () => {
    jest.spyOn(repo, "answerForUser").mockResolvedValue(null);
    await expect(service.exportReport({}, { user, body: { markdown: "x", message_id: "00000000-0000-4000-8000-000000000001" } })).rejects.toMatchObject({ status: 404 });
  });

  it("downloads a draft with no answer behind it as its text, in Word by default", async () => {
    const out = await service.exportReport({}, { user, body: { markdown: "# Memo\nHello." } });
    expect(out).toMatchObject({ format: "docx", title: "Memo" });
  });
});

// The lead's review of #854: the report printed the false total right under the
// table that disproved it, and named one file "Draft" in the table and by a
// reference in the prose. The records decide both.
describe("the prose never contradicts the records", () => {
  const FILES = {
    title: "Operations files",
    columns: [
      { key: "reference", label: "Reference", type: "text" },
      { key: "title", label: "Title", type: "text" },
      { key: "milestones_total", label: "Milestones", type: "number" },
      { key: "milestones_overdue", label: "Overdue milestones", type: "number" },
      { key: "file_id", label: "File", type: "text" },
    ],
    rows: [
      { reference: "SLA4B7C2D9E3F5HT", title: "Generators to Garoua", milestones_total: 14, milestones_overdue: 11, file_id: "d69be65d-0000-4000-8000-000000000001" },
      { reference: "SLG8H2J6K3M7N4SM", title: "Pipes &amp; Fittings", milestones_total: 1, milestones_overdue: 1, file_id: "d69be65d-0000-4000-8000-000000000002" },
      { reference: null, title: "Paint", milestones_total: 1, milestones_overdue: 1, file_id: "d69be65d-0000-4000-8000-000000000003" },
    ],
    total: 3,
  };
  const prose = (layout) => layout.parts.filter((p) => p.role === "para" || p.role === "list")
    .flatMap((p) => (p.role === "list" ? p.items : [p])).map(text);

  it("drops '13 of the 14' (three files' overdue against one file's milestones) and says a sentence went", () => {
    const layout = report.reportLayout({ ...base, tables: [FILES], markdown: "# Files\nThree files are open. None has a costing yet, and 13 of the 14 milestones on the three files are overdue.\n- The Generators file has 1 of 14 milestones done." });
    const all = prose(layout).join("\n");
    expect(all).not.toMatch(/13 of the 14/);
    expect(all).toContain("Three files are open.");
    expect(all).toContain("1 of 14 milestones done"); // one file's own figures: true, kept
    expect(all).toContain("A sentence whose figures did not match the records was left out of this report.");
  });

  it("drops the same claim in French ('13 des 14 jalons'), with the note in French", () => {
    const layout = report.reportLayout({ ...base, tables: [FILES], markdown: "# Dossiers\nTrois dossiers sont ouverts. Aucun n'a de coût, et 13 des 14 jalons sont en retard.\n- Le dossier Generators a 11 jalons en retard sur 14." });
    const all = prose(layout).join("\n");
    expect(layout.lang).toBe("fr");
    expect(all).not.toMatch(/13 des 14/);
    expect(all).toContain("11 jalons en retard sur 14");
    expect(all).toContain("Une phrase dont les chiffres ne correspondaient pas aux données a été retirée de ce rapport.");
  });

  it("keeps a total set against a total ('13 of the 16 milestones')", () => {
    const layout = report.reportLayout({ ...base, tables: [FILES], markdown: "# Files\n13 of the 16 milestones on the three files are overdue." });
    expect(prose(layout).join("\n")).toContain("13 of the 16 milestones");
    expect(prose(layout).join("\n")).not.toMatch(/left out/);
  });

  it("judges nothing when not every row was read", () => {
    const layout = report.reportLayout({ ...base, tables: [{ ...FILES, truncated: true, total: 40 }], markdown: "# Files\n13 of the 14 milestones are overdue." });
    expect(prose(layout).join("\n")).toContain("13 of the 14");
  });

  it("a file with no number is 'Draft' in the prose too, never a reference the table does not hold", () => {
    const layout = report.reportLayout({ ...base, tables: [FILES], markdown: "# Files\n- SLK5P8Q3R6S2T9SM (Paint), 10 packages.\n- Paint (SLK5P8Q3R6S2T9SM) again." });
    const list = prose(layout);
    expect(list[0]).toBe("Draft (Paint), 10 packages.");
    expect(list[1]).toBe("Paint (Draft) again.");
    const row = layout.parts.find((p) => p.role === "table").rows[2];
    expect(row[0]).toBe("Draft");
  });

  it("a file the table numbers carries the table's number in the prose, and an id becomes that number", () => {
    const numbered = { ...FILES, rows: FILES.rows.map((r) => (r.title === "Paint" ? { ...r, reference: "SLK5P8Q3R6S2T9SM" } : r)) };
    const layout = report.reportLayout({ ...base, tables: [numbered], markdown: "# Files\n- SLWRONGWRONG12SM (Paint) is late.\n- d69be65d-0000-4000-8000-000000000002 (Pipes & Fittings) is fine." });
    const list = prose(layout);
    expect(list[0]).toBe("SL-K5P8Q3R6S2T9-SM (Paint) is late.");
    expect(list[1]).toBe("SL-G8H2J6K3M7N4-SM (Pipes & Fittings) is fine.");
    expect(layout.parts.find((p) => p.role === "table").rows[2][0]).toBe("SL-K5P8Q3R6S2T9-SM");
  });

  it("an operations file past draft is never called 'Draft', even when its number was not read", () => {
    const unread = { ...FILES, columns: [...FILES.columns, { key: "status", label: "Status", type: "text" }],
      rows: FILES.rows.map((r) => ({ ...r, status: r.title === "Paint" ? "IN_PROGRESS" : "OPEN" })) };
    const layout = report.reportLayout({ ...base, tables: [unread], markdown: "# Files\n- SLK5P8Q3R6S2T9SM (Paint) is late." });
    expect(layout.parts.find((p) => p.role === "table").rows[2][0]).toBe("");
    expect(prose(layout)[0]).toBe("SL-K5P8Q3R6S2T9-SM (Paint) is late.");
    const draft = { ...unread, rows: unread.rows.map((r) => (r.title === "Paint" ? { ...r, status: "DRAFT" } : r)) };
    expect(report.reportLayout({ ...base, tables: [draft], markdown: "x" }).parts.find((p) => p.role === "table").rows[2][0]).toBe("Draft");
  });

  it("an id no record owns is removed, not called a draft", () => {
    expect(report._internal.tidy("Ask about d69be65d-0000-4000-8000-00000000ffff (Paint) today.", "en")).toBe("Ask about (Paint) today.");
  });
});

describe("the letterhead and the footer", () => {
  const entity = { legal_name: "Example Logistics Ltd", address_lines: ["1 Example Street", "Douala"] };
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const named = (lh) => lh.header.filter((b) => b.visible && b.lines.some((l) => /Example Logistics/i.test(l.text || "")));

  it("the tenant's logo sits in the logo's place, and the company is named once", () => {
    const lh = report._internal.letterhead(entity, { ...kit.defaults(), logo: { url: PNG } }, "en");
    expect(lh.header.find((b) => b.id === "logo").kind).toBe("image");
    expect(named(lh).map((b) => b.id)).toEqual(["company_name"]);
  });

  it("a WebP logo from Appearance reaches the Word letterhead, as PNG", async () => {
    const webp = await require("sharp")({ create: { width: 40, height: 20, channels: 3, background: "#F5821F" } }).webp().toBuffer();
    const out = await report.toDocx(report.reportLayout({ ...base, markdown: "Text." }), { ...kit.defaults(), logo: { url: `data:image/webp;base64,${webp.toString("base64")}` } }, entity);
    const zip = await JSZip.loadAsync(out);
    const media = Object.keys(zip.files).filter((f) => f.startsWith("word/media/") && !zip.files[f].dir);
    const plain = await JSZip.loadAsync(await report.toDocx(report.reportLayout({ ...base, markdown: "Text." }), kit.defaults(), entity));
    const plainMedia = Object.keys(plain.files).filter((f) => f.startsWith("word/media/") && !plain.files[f].dir);
    expect(media.length).toBe(plainMedia.length + 1); // the logo, on top of whatever else (the TEST mark) the page carries
    const pngs = await Promise.all(media.map(async (f) => (await zip.file(f).async("nodebuffer")).subarray(1, 4).toString()));
    expect(pngs.every((x) => x === "PNG")).toBe(true); // the WebP went in as PNG
    const headers = Object.keys(zip.files).filter((f) => /^word\/header\d*\.xml$/.test(f));
    const xml = (await Promise.all(headers.map((f) => zip.file(f).async("string")))).join("");
    expect(xml).toMatch(/<pic:pic/); // the letterhead, in the page header, carries the logo
    expect(xml).not.toMatch(/Example Logistics Ltd[\s\S]*Example Logistics Ltd/); // and names the company once
  });

  it("a company with no logo is named once, by the wordmark", () => {
    const lh = report._internal.letterhead(entity, kit.defaults(), "en");
    expect(named(lh).map((b) => b.id)).toEqual(["logo"]);
    const html = report.toHtml(report.reportLayout({ ...base, preparedFor: "", markdown: "# Files\nText." }), kit.defaults(), entity);
    expect(html.match(/Example Logistics Ltd/gi)).toHaveLength(1); // the "Prepared for" line is the block's, not the letterhead's
  });

  it("the PDF footer prints in the body's own face, not the system sans", () => {
    const foot = report._internal.pageFooter(report.reportLayout({ ...base, markdown: "Text." }), kit.defaults());
    expect(foot).toMatch(/@font-face\{font-family:'Noto Sans'/);
    expect(foot).toMatch(/font-family:'Noto Sans', sans-serif/);
    expect(foot).not.toMatch(/JetBrains/);
  });
});
