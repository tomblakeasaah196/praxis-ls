/**
 * Praxis AI answers as a designed Excel workbook (answer-workbook.js).
 *
 * WHAT THIS IS GUARDING. A download that goes wrong does so silently: an
 * amount written as text still displays, a month-first date is still a date, a
 * Total row of pre-baked numbers still looks right, and a file that stopped at
 * the row ceiling looks complete. Each of those is a person making a decision
 * on a file that is not what it says, so each is pinned here against the cells
 * Excel will actually hold, read back from the bytes.
 */
"use strict";

const ExcelJS = require("exceljs");
const {
  buildAnswerWorkbook,
  EXPORT_ROW_CEILING,
} = require("../../src/modules/ai/assistant/assistant.export");
const { ROW, chrome, looksFrench, undash, dayFirstText } = require("../../src/modules/ai/assistant/answer-workbook");
const { sampleAnswer, sampleContext } = require("../fixtures/ai-answer-sample.fixture");

async function load(answer, context = sampleContext()) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildAnswerWorkbook(answer, context));
  return wb;
}

/** Every string a person can read in the workbook: cells (and formula
 *  results), sheet names, print headers and footers. */
function readableText(wb) {
  const out = [];
  for (const ws of wb.worksheets) {
    out.push(ws.name);
    const hf = ws.headerFooter || {};
    out.push(hf.oddHeader || "", hf.oddFooter || "");
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const v = cell.value;
        if (typeof v === "string") out.push(v);
        else if (v && typeof v === "object" && typeof v.result === "string") out.push(v.result);
        else if (v && typeof v === "object" && typeof v.text === "string") out.push(v.text);
      });
    });
  }
  return out;
}

/** The header row of a table sheet, as label → column number. */
function headerIndex(ws) {
  const out = {};
  ws.getRow(ROW.header).eachCell((cell, col) => {
    out[cell.value] = col;
  });
  return out;
}

/** One small table, for the tests that need a single behaviour. */
const oneTable = (table, extra = {}) => ({
  title: "Test answer",
  question: "What is in it?",
  askedBy: "Brice Mbarga",
  askedAt: "2026-12-01T09:00:00Z",
  figures: [],
  tables: [{ source: { label: "Sales invoices", filters: [] }, masked: [], ...table }],
  ...extra,
});

describe("buildAnswerWorkbook: the shape of the file", () => {
  it("leads with the Summary, a sheet per table, and ends on About This File", async () => {
    const wb = await load(sampleAnswer());
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Summary",
      "Overdue Invoices",
      "Outstanding by Customer",
      "Payments Received in 2026",
      "About This File",
    ]);
  });

  it("has no Summary when the answer has no headline figures", async () => {
    const wb = await load({ ...sampleAnswer(), figures: [] });
    expect(wb.worksheets[0].name).toBe("Overdue Invoices");
  });

  it("puts the title block above a frozen, filterable, branded header", async () => {
    const wb = await load(sampleAnswer());
    const ws = wb.getWorksheet("Overdue Invoices");
    expect(ws.getCell(ROW.title, 1).value).toBe("Overdue Invoices");
    expect(ws.getCell(ROW.meta, 1).value).toMatch(/^36 rows/);
    expect(ws.getCell(ROW.header, 1).value).toBe("Invoice");
    expect(ws.getCell(ROW.header, 1).fill.fgColor.argb).toBe("FFF5821F");
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: ROW.header });
    // The filter covers the header and the data, never the Total row under it.
    expect(ws.autoFilter).toBe(`A${ROW.header}:J${ROW.data + 35}`);
  });

  it("is a real xlsx", async () => {
    const buf = await buildAnswerWorkbook(sampleAnswer(), sampleContext());
    expect(buf.slice(0, 2).toString()).toBe("PK");
  });
});

describe("typed cells: numbers, money and dates are never text", () => {
  let ws;
  let col;
  beforeAll(async () => {
    const wb = await load(sampleAnswer());
    ws = wb.getWorksheet("Overdue Invoices");
    col = headerIndex(ws);
  });

  it("writes money as a number in the currency's decimals, the code in the header", () => {
    const cell = ws.getCell(ROW.data, col["Amount (XAF)"]);
    expect(typeof cell.value).toBe("number");
    // The franc has no subdivision: no ".00" on a XAF amount.
    expect(cell.numFmt).toBe("#,##0;[Red]-#,##0");
  });

  it("gives a euro column its two decimals", async () => {
    const wb = await load(sampleAnswer());
    const pay = wb.getWorksheet("Payments Received in 2026");
    const eur = headerIndex(pay)["Amount (EUR)"];
    expect(pay.getCell(ROW.data, eur).numFmt).toBe("#,##0.00;[Red]-#,##0.00");
  });

  it("writes dates as real dates shown day-first", () => {
    const cell = ws.getCell(ROW.data, col.Issued);
    expect(cell.value).toBeInstanceOf(Date);
    expect(cell.numFmt).toBe("dd/mm/yyyy");
  });

  it("shows an instant on the entity's wall clock, day-first", async () => {
    const wb = await load(
      oneTable({
        title: "Reminders",
        columns: [{ key: "at", label: "Sent", type: "datetime" }],
        rows: [{ at: "2026-11-30T23:30:00Z" }],
      }),
    );
    const cell = wb.getWorksheet("Reminders").getCell(ROW.data, 1);
    expect(cell.numFmt).toBe("dd/mm/yyyy hh:mm");
    // 23:30 UTC is 00:30 the next day in Douala (UTC+1).
    expect(cell.value.toISOString()).toBe("2026-12-01T00:30:00.000Z");
  });

  it("reads Postgres NUMERIC strings as numbers, percent points as fractions, booleans as Yes/No", async () => {
    const wb = await load(
      oneTable({
        title: "Mixed",
        columns: [
          { key: "w", label: "Weight (kg)", type: "number" },
          { key: "p", label: "Margin", type: "percent" },
          { key: "n", label: "Containers", type: "integer" },
          { key: "b", label: "Insured", type: "boolean" },
        ],
        rows: [{ w: "1250.50", p: 18.5, n: "4", b: true }],
      }),
    );
    const s = wb.getWorksheet("Mixed");
    expect(s.getCell(ROW.header, 1).value).toBe("Weight (kg)");
    expect(s.getCell(ROW.data, 1).value).toBe(1250.5);
    expect(s.getCell(ROW.data, 1).numFmt).toBe("#,##0.0");
    expect(s.getCell(ROW.data, 2).value).toBe(0.185);
    expect(s.getCell(ROW.data, 2).numFmt).toBe("0.0%");
    expect(s.getCell(ROW.data, 3).value).toBe(4);
    expect(s.getCell(ROW.data, 4).value).toBe("Yes");
  });

  it("keeps a value that is not a number visible as text rather than blank", async () => {
    const wb = await load(
      oneTable({ title: "Odd", columns: [{ key: "a", label: "Amount", type: "money", currency: "XAF" }], rows: [{ a: "n/a" }] }),
    );
    expect(wb.getWorksheet("Odd").getCell(ROW.data, 1).value).toBe("n/a");
  });

  it("locks a value that would run as a formula", async () => {
    const wb = await load(
      oneTable({ title: "Names", columns: [{ key: "n", label: "Name", type: "text" }], rows: [{ n: "=HYPERLINK(\"x\")" }] }),
    );
    expect(wb.getWorksheet("Names").getCell(ROW.data, 1).value).toBe("'=HYPERLINK(\"x\")");
  });
});

describe("the Total row", () => {
  it("adds money and number columns with live SUBTOTAL formulas, the sum cached", async () => {
    const answer = sampleAnswer();
    const wb = await load(answer);
    const ws = wb.getWorksheet("Overdue Invoices");
    const col = headerIndex(ws);
    const rows = answer.tables[0].rows;
    const r = ROW.data + rows.length;
    expect(ws.getCell(r, 1).value).toBe("Total");
    const total = ws.getCell(r, col["Outstanding (XAF)"]).value;
    const L = ws.getColumn(col["Outstanding (XAF)"]).letter;
    expect(total.formula).toBe(`SUBTOTAL(109,${L}${ROW.data}:${L}${r - 1})`);
    expect(total.result).toBe(rows.reduce((s, x) => s + x.outstanding, 0));
    // Days overdue is an integer column: summing days is not a figure.
    expect(ws.getCell(r, col["Days Overdue"]).value).toBeNull();
  });

  it("totals an integer column when the column asks, and drops the row when the table does", async () => {
    const wb = await load(sampleAnswer());
    const by = wb.getWorksheet("Outstanding by Customer");
    const col = headerIndex(by);
    const r = ROW.data + 11;
    expect(by.getCell(r, col.Invoices).value.formula).toMatch(/^SUBTOTAL\(109,/);

    const none = await load(
      oneTable({
        title: "Statement",
        totals: false,
        columns: [{ key: "a", label: "Amount", type: "money", currency: "XAF" }],
        rows: [{ a: 1 }, { a: 2 }],
      }),
    );
    expect(none.getWorksheet("Statement").getCell(ROW.data + 2, 1).value).toBeNull();
  });
});

describe("the row ceiling", () => {
  const big = (rows, total) =>
    oneTable({
      title: "Gate moves",
      columns: [
        { key: "ref", label: "Move", type: "text" },
        { key: "kg", label: "Weight", type: "number" },
      ],
      rows: Array.from({ length: rows }, (_, i) => ({ ref: `GM-${i}`, kg: 10 })),
      total,
      complete: false,
    });

  it("stops at 25,000 rows and says so on the sheet and in About This File", async () => {
    const wb = await load(big(EXPORT_ROW_CEILING + 1, 41200));
    const ws = wb.getWorksheet("Gate Moves");
    expect(ws.getCell(ROW.data + EXPORT_ROW_CEILING - 1, 1).value).toBe(`GM-${EXPORT_ROW_CEILING - 1}`);
    const totalRow = ROW.data + EXPORT_ROW_CEILING;
    expect(ws.getCell(totalRow, 1).value).toBe("Total of These 25,000 Rows");
    expect(ws.getCell(totalRow, 2).value.result).toBe(EXPORT_ROW_CEILING * 10);
    expect(ws.getCell(ROW.notice, 1).value).toMatch(/^Stopped at 25,000 of 41,200 rows, the most one file holds\./);

    const about = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(about).toContain(
      "\u2022  Gate Moves stopped at 25,000 rows, the most one file holds. The answer has 41,200 rows: ask a narrower question, such as a shorter period or one customer, to get the rest.",
    );
  });

  it("calls a short file short without blaming the ceiling", async () => {
    const wb = await load(big(40, 31480));
    const about = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(about).toContain("\u2022  Gate Moves holds 40 of the answer's 31,480 rows.");
    expect(about.join(" ")).not.toMatch(/stopped at/);
  });
});

describe("About This File", () => {
  it("names the question, the person, the time, the environment and each table's source", async () => {
    const wb = await load(sampleAnswer());
    const text = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(text).toEqual(
      expect.arrayContaining([
        "Which customer invoices were still unpaid at the end of November, who owes the most, and what came in this year?",
        "Nadège Tchouameni",
        "03/12/2026 22:58 (Africa/Douala)",
        "03/12/2026 23:15 (Africa/Douala)",
        "Live",
        "Sales Invoices",
        "Status: Unpaid, Part paid\nDue Before: 30/11/2026",
      ]),
    );
  });

  it("says which fields were hidden for this person, in plain words", async () => {
    const wb = await load(
      oneTable({
        title: "Payroll lines",
        columns: [{ key: "n", label: "Name", type: "text" }],
        rows: [{ n: "A" }],
        masked: ["Base salary", "Bank account"],
      }),
    );
    const text = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(text).toContain("Base Salary, Bank Account");
    expect(text).toContain("\u2022  Your role does not see Base Salary and Bank Account, so they are not in Payroll Lines.");
    expect(wb.getWorksheet("Payroll Lines").getCell(ROW.meta, 1).value).toMatch(/2 fields hidden for your role$/);
  });
});

describe("Summary: the headline figures as typed tiles", () => {
  it("stores each figure as a number in its own format", async () => {
    const answer = sampleAnswer();
    const wb = await load(answer);
    const ws = wb.getWorksheet("Summary");
    const values = [];
    ws.eachRow((row) => row.eachCell((cell) => {
      // A tile is a merged pair; read its master cell once.
      if (cell.master !== cell) return;
      if (typeof cell.value === "number") values.push([cell.value, cell.numFmt]);
    }));
    const [money, count, days, share] = answer.figures;
    expect(values.map(([, fmt]) => fmt)).toEqual(["#,##0;[Red]-#,##0", "#,##0", "#,##0", "0.0%"]);
    expect(values.slice(0, 3).map(([v]) => v)).toEqual([money.value, count.value, days.value]);
    // Percent points become the fraction Excel formats as a percentage.
    expect(values[3][0]).toBeCloseTo(share.value / 100, 10);
  });
});

describe("copy: Title Case chrome, French untouched, day-first, no em dash", () => {
  it("title-cases English chrome and leaves French as written", () => {
    expect(chrome("outstanding by customer")).toBe("Outstanding by Customer");
    expect(chrome("Factures impayées par client")).toBe("Factures impayées par client");
    expect(chrome("Montant de la facture")).toBe("Montant de la facture");
    expect(chrome("Weight (kg)")).toBe("Weight (kg)");
    expect(chrome("VAT on XAF invoices")).toBe("VAT on XAF Invoices");
    expect(looksFrench("Unpaid invoices")).toBe(false);
  });

  it("turns a dash into what it meant", () => {
    expect(undash("7064 \u2014 Services rendered")).toBe("7064: Services rendered");
    expect(undash("31\u201360 days")).toBe("31-60 days");
    expect(undash("Revenue -- by month")).toBe("Revenue: by month");
  });

  it("writes ISO days in filters day-first", () => {
    expect(dayFirstText("2026-01-01..2026-11-30")).toBe("01/01/2026 to 30/11/2026");
  });

  it("holds no em dash and no ISO day anywhere a person reads, even when the input does", async () => {
    const answer = sampleAnswer();
    answer.title = "Receivables \u2014 November";
    answer.tables[0].columns[1].label = "Customer \u2013 trading name";
    answer.tables[0].source.filters.push({ label: "Issued", value: "2026-06-01\u20142026-11-30" });
    for (const env of ["live", "sandbox"]) {
      const wb = await load({ ...answer, env }, sampleContext({ env }));
      const text = readableText(wb);
      for (const s of text) {
        expect(s).not.toMatch(/[\u2012-\u2015]|\s--\s/);
        expect(s).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
      }
      wb.eachSheet((ws) => {
        ws.eachRow((row) => row.eachCell((cell) => {
          if (cell.numFmt) expect(cell.numFmt).not.toMatch(/y{2,4}[-/]m|m{1,2}\/d/);
        }));
      });
    }
  });
});

describe("Test is stamped wherever the file can be read", () => {
  it("marks every sheet, its print header and the file's title", async () => {
    const answer = { ...sampleAnswer(), env: "sandbox" };
    const wb = await load(answer, sampleContext({ env: "sandbox" }));
    expect(wb.title).toBe("TEST Unpaid Invoices at the End of November");
    const ws = wb.getWorksheet("Overdue Invoices");
    expect(ws.getCell(ROW.notice, 1).value).toMatch(/^TEST: sample data, not your live records\./);
    expect(ws.headerFooter.oddHeader).toMatch(/TEST/);
    const summary = readableText({ worksheets: [wb.getWorksheet("Summary")] });
    expect(summary).toContain("TEST: made in Test with sample data, not your live records.");
    const about = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(about).toContain("Test: sample data, not your live records");
  });

  it("does not stamp a live file", async () => {
    const wb = await load(sampleAnswer());
    expect(readableText(wb).join(" ")).not.toMatch(/\bTEST\b/);
  });
});

describe("defensive input", () => {
  it("builds from an empty answer: just About This File", async () => {
    const wb = await load({});
    expect(wb.worksheets.map((w) => w.name)).toEqual(["About This File"]);
  });

  it("says a table with no rows has none", async () => {
    const wb = await load(oneTable({ title: "Nothing", columns: [{ key: "a", label: "A" }], rows: [] }));
    expect(wb.getWorksheet("Nothing").getCell(ROW.data, 1).value).toBe("No rows matched this question.");
  });

  it("says 'more' when an answer is short but does not know by how much", async () => {
    const wb = await load(
      oneTable({ title: "Partial", columns: [{ key: "a", label: "A" }], rows: [{ a: "x" }, { a: "y" }], complete: false }),
    );
    const ws = wb.getWorksheet("Partial");
    expect(ws.getCell(ROW.meta, 1).value).toMatch(/^First 2 rows/);
    expect(ws.getCell(ROW.notice, 1).value).toBe("Holds the first 2 rows. The answer has more.");
    const about = readableText({ worksheets: [wb.getWorksheet("About This File")] });
    expect(about).toContain("More than 2");
    expect(about.join(" ")).not.toMatch(/2 of 2/);
  });

  it("keeps a very long title inside Excel's 255-character limits", async () => {
    const long = `Receivables ${"and payables ".repeat(30)}`.trim();
    const answer = oneTable({ title: long, columns: [{ key: "a", label: "A" }], rows: [{ a: 1 }] }, { title: long });
    answer.figures = [{ label: "Rows", value: 1, unit: "count" }];
    const wb = await load(answer);
    for (const ws of wb.worksheets) {
      expect(ws.headerFooter.oddHeader.length).toBeLessThanOrEqual(255);
    }
    wb.getWorksheet("Summary").eachRow((row) => row.eachCell((cell) => {
      if (cell.value && cell.value.formula) {
        for (const literal of cell.value.formula.match(/"(?:[^"]|"")*"/g)) expect(literal.length).toBeLessThanOrEqual(257);
      }
    }));
  });

  it("reads a table that arrives without columns from its first row", async () => {
    const wb = await load(oneTable({ title: "Loose", rows: [{ customer: "Akwa Electronics" }] }));
    const ws = wb.getWorksheet("Loose");
    expect(ws.getCell(ROW.header, 1).value).toBe("Customer");
    expect(ws.getCell(ROW.data, 1).value).toBe("Akwa Electronics");
  });
});
