/**
 * The assistant's Excel export.
 *
 * WHAT THIS IS GUARDING. The rows come out of a markdown table in an answer, so
 * every cell arrives as a string — "18,000,000", "**Total revenue (HT)**",
 * "(2,810,000)", "SBX-2026-0001". Whether each becomes a number or stays text is
 * the whole difference between a workbook you can sum and one you have to
 * retype, and it is the kind of thing that regresses silently: nothing throws
 * when an amount lands as text, the file just quietly stops being useful.
 *
 * The reference case is the one that would do real damage. `SBX-2026-0001` must
 * never be parsed as arithmetic — a document reference turning into a negative
 * number in an exported ledger is a data-integrity failure, not a formatting
 * one.
 */
"use strict";

const ExcelJS = require("exceljs");
const {
  buildTablesWorkbook,
  answerFromTables,
  coerce,
  sheetName,
} = require("../../src/modules/ai/assistant/assistant.export");
const { ROW } = require("../../src/modules/ai/assistant/answer-workbook");

describe("coerce — markdown cell to spreadsheet value", () => {
  it("reads grouped amounts as numbers", () => {
    expect(coerce("18,000,000")).toBe(18000000);
    expect(coerce("1 250 000")).toBe(1250000);
    expect(coerce("21465000")).toBe(21465000);
  });

  it("sees through the emphasis models put on total rows", () => {
    expect(coerce("**18,000,000**")).toBe(18000000);
    expect(coerce("**Total revenue (HT)**")).toBe("Total revenue (HT)");
  });

  it("reads a parenthesised amount as negative, per accounting convention", () => {
    expect(coerce("(2,810,000)")).toBe(-2810000);
    expect(coerce("-2,810,000")).toBe(-2810000);
  });

  it("keeps a percentage as a real fraction so Excel can format it", () => {
    expect(coerce("19.25%")).toBeCloseTo(0.1925);
  });

  it("tolerates a trailing currency code", () => {
    expect(coerce("5,940,000 XAF")).toBe(5940000);
  });

  it("reads the French comma as the decimal mark it is", () => {
    // "1 250,50" was exported as 125050 and "19,25 %" as 1925 % (24/12/2026).
    expect(coerce("1 250,50")).toBe(1250.5);
    expect(coerce("1\u202f250\u202f000,75 XAF")).toBe(1250000.75);
    expect(coerce("0,5")).toBe(0.5);
    expect(coerce("(5,25)")).toBe(-5.25);
    expect(coerce("19,25 %")).toBeCloseTo(0.1925);
  });

  it("NEVER turns a document reference into arithmetic", () => {
    // The failure worth a test of its own: SBX-2026-0001 parsed as a number is
    // a corrupted reference in an exported ledger.
    expect(coerce("SBX-2026-0001")).toBe("SBX-2026-0001");
    expect(coerce("SBX-INV-0001")).toBe("SBX-INV-0001");
    expect(coerce("7064 — Services rendered")).toBe("7064 — Services rendered");
    expect(coerce("1–30 days")).toBe("1–30 days");
  });

  it("leaves prose, blanks and nullish cells alone", () => {
    expect(coerce("Current")).toBe("Current");
    expect(coerce("")).toBe("");
    expect(coerce(null)).toBe("");
    expect(coerce(undefined)).toBe("");
  });
});

describe("sheetName", () => {
  it("strips the characters Excel forbids and caps at 31", () => {
    expect(
      sheetName("Scenario A — Conservative (flat run-rate, no pipeline)", 0),
    ).toHaveLength(31);
    expect(sheetName("a/b:c*d?e[f]g", 0)).not.toMatch(/[[\]:*?/\\]/);
  });

  it("falls back to a positional name when the title is empty", () => {
    expect(sheetName("", 2)).toBe("Table 3");
  });
});

describe("buildTablesWorkbook: the Table pane's download", () => {
  const tables = [
    {
      title: "Revenue (from trial balance)",
      header: ["Account", "Amount (XAF)"],
      rows: [
        ["7064 \u2014 Services rendered", "18,000,000"],
        ["**Total revenue (HT)**", "**18,000,000**"],
      ],
    },
    {
      title: "Receivables (from ageing)",
      header: ["Bucket", "Amount (XAF)"],
      rows: [
        ["Current", "21,465,000"],
        ["31\u201360 days", "1 250 000"],
      ],
    },
  ];

  it("writes one sheet per table, named after its heading, then About This File", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTablesWorkbook(tables));
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Revenue (from Trial Balance)",
      "Receivables (from Ageing)",
      "About This File",
    ]);
  });

  it("lands amounts as numbers in the currency's format, and labels as text", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTablesWorkbook(tables));
    const ws = wb.getWorksheet(1);
    expect(ws.getCell(ROW.header, 2).value).toBe("Amount (XAF)");
    expect(ws.getCell(ROW.data, 2).value).toBe(18000000);
    expect(ws.getCell(ROW.data, 2).numFmt).toBe("#,##0;[Red]-#,##0");
    // The model's dash is rewritten; the reference before it is untouched.
    expect(ws.getCell(ROW.data, 1).value).toBe("7064: Services rendered");
    // The model's own Total row: emphasis stripped, value still numeric, row
    // in bold, and no second computed Total under it.
    expect(ws.getCell(ROW.data + 1, 1).value).toBe("Total revenue (HT)");
    expect(ws.getCell(ROW.data + 1, 2).value).toBe(18000000);
    expect(ws.getCell(ROW.data + 1, 1).font.bold).toBe(true);
    expect(ws.getCell(ROW.data + 2, 2).value).toBeNull();
  });

  it("adds a live Total under a table the model did not total", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTablesWorkbook(tables));
    const ws = wb.getWorksheet(2);
    expect(ws.getCell(ROW.data + 1, 1).value).toBe("31-60 days");
    expect(ws.getCell(ROW.data + 1, 2).value).toBe(1250000);
    const total = ws.getCell(ROW.data + 2, 2).value;
    expect(total.formula).toBe(`SUBTOTAL(109,B${ROW.data}:B${ROW.data + 1})`);
    expect(total.result).toBe(22715000);
  });

  it("reads percentages, day-first dates and codes for what they are", () => {
    const answer = answerFromTables([
      {
        title: "Mixed",
        header: ["Account", "Margin", "Due", "Year", "Containers"],
        rows: [
          ["411000", "19.25%", "03/07/2026", "2026", "4"],
          ["401100", "(5%)", "2026-07-15", "2025", "12"],
        ],
      },
    ]);
    const [t] = answer.tables;
    expect(t.columns.map((c) => c.type)).toEqual(["text", "percent", "date", "text", "integer"]);
    // 03/07 is the 3rd of July: the product writes dates day-first.
    expect(t.rows[0]).toEqual({ c0: "411000", c1: 19.25, c2: "2026-07-03", c3: "2026", c4: 4 });
    expect(t.rows[1].c1).toBe(-5);
  });

  it("lets the column say what its comma is, and the language when it cannot", () => {
    const amounts = (rows, lang) =>
      answerFromTables([{ title: "T", header: ["Client", "Montant"], rows: rows.map((r) => ["A", r]) }], { lang }).tables[0].rows.map((r) => r.c1);
    // One cell that can only be French settles "12,500" for the whole column.
    expect(amounts(["12,500", "1 250,50"], "en")).toEqual([12.5, 1250.5]);
    // And one that can only be English does too, whatever the screen is in.
    expect(amounts(["12,500", "1,250,000"], "fr")).toEqual([12500, 1250000]);
    expect(amounts(["12,500", "8,000"], "en")).toEqual([12500, 8000]);
    expect(amounts(["12,500", "8,000"], "fr")).toEqual([12.5, 8]);
  });

  it.each(["Montant total", "Reste à payer", "Solde dû", "Solde restant dû", "Totaux", "Sous total", "Sous-total", "Ensemble", "Cumul", "Total général", "Balance due", "Invoice total", "Net à payer"])(
    "takes a last row called « %s » for the total it is", (label) => {
      const [t] = answerFromTables([{ title: "T", header: ["Facture", "Montant (XAF)"], rows: [["A", "1 000"], ["B", "2 000"], [label, "3 000"]] }], { lang: "fr" }).tables;
      expect(t.totals).toBe(false);
      expect(t.emphasis).toEqual([2]);
    });

  it.each(["N° de facture", "Facture n°", "Réf. facture", "Matricule", "Tél.", "Mobile", "Contact", "Numéro de facture", "Compte"])(
    "never adds up the codes under « %s »", (label) => {
      const [t] = answerFromTables([{ title: "T", header: ["Client", label], rows: [["A", "677 12 34 56"], ["B", "2045"]] }], { lang: "fr" }).tables;
      expect(t.columns[1].type).toBe("text");
      expect(t.rows[0].c1).toBe("677 12 34 56");
    });

  it("adds up a French answer's amounts, percentages and FCFA as they read", async () => {
    const answer = answerFromTables([{
      title: "Encours par client",
      header: ["Client", "Encours", "Part"],
      rows: [["Kribi Imports", "1 250 000,50 FCFA", "19,25 %"], ["Ndongo", "749 999,50 FCFA", "80,75 %"]],
    }], { lang: "fr" }, { baseCurrency: "XAF", currencies: {} });
    const [t] = answer.tables;
    expect(t.columns.map((c) => [c.type, c.currency])).toEqual([["text", undefined], ["money", "XAF"], ["percent", undefined]]);
    expect(t.rows).toEqual([
      { c0: "Kribi Imports", c1: 1250000.5, c2: 19.25 },
      { c0: "Ndongo", c1: 749999.5, c2: 80.75 },
    ]);
  });

  it("writes a French file in French, from the sheet names to the page foot", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTablesWorkbook(
      [{ title: "Encours par client", header: ["Client", "Encours (XAF)"], rows: [["Kribi Imports", "1 250 000"], ["Ndongo", "750 000"]] }],
      null,
      { lang: "fr", question: "Qui nous doit de l'argent ?", askedBy: "Carine Fokou", env: "sandbox" },
    ));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Encours par client", "À propos de ce fichier"]);
    const read = [];
    for (const ws of wb.worksheets) {
      read.push(ws.headerFooter.oddFooter);
      ws.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === "string") read.push(cell.value); }));
    }
    expect(read.join(" ")).toMatch(/2 lignes/);
    expect(read).toEqual(expect.arrayContaining(["La question", "Question posée par", "Tableau de la réponse", "Masqué pour vous", "Total"]));
    // No English of the file's own is left in it.
    expect(read.join(" ")).not.toMatch(/\b(rows|Asked|Sheet|Filters|Notes? This|None|Page \S+ of|Generated|sample data|Powered)\b/);
  });

  it("passes the question and the asker through to About This File", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await buildTablesWorkbook(tables, null, { question: "How did November close?", askedBy: "Carine Fokou" }),
    );
    const about = wb.getWorksheet("About This File");
    const text = [];
    about.eachRow((row) => row.eachCell((cell) => typeof cell.value === "string" && text.push(cell.value)));
    expect(text).toEqual(expect.arrayContaining(["How did November close?", "Carine Fokou", "Table in the Answer"]));
  });

  it("disambiguates two tables that share a heading", async () => {
    const dup = [tables[0], { ...tables[0], rows: [["x", "1"]] }];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTablesWorkbook(dup));
    const [a, b] = wb.worksheets.map((w) => w.name);
    expect(a).not.toBe(b);
    expect(wb.worksheets).toHaveLength(3);
  });

  it("produces a real xlsx (a zip) rather than an empty buffer", async () => {
    const buf = await buildTablesWorkbook(tables);
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.slice(0, 2).toString()).toBe("PK");
  });
});
