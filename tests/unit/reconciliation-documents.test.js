/**
 * The two signed control documents, and the scanned-statement reader.
 *
 * All three exist because a reconciliation is not finished when the screen goes
 * green — it is finished when there is a document an auditor can hold, and a
 * record of where its figures came from.
 */
"use strict";

const zlib = require("zlib");
const k = require("../../src/services/documents/templates/kit");
const registry = require("../../src/services/documents/templates/registry");
const { text, box, summary, signers } = require("../helpers/printed-paper");
const ocr = require("../../src/services/statements/pdf-ocr");
const statements = require("../../src/services/statements");
const { assertDocType } = require("../../src/modules/vault/document_vault/document_vault.types");

describe("doc-type registry", () => {
  it("knows both control documents, so neither is captured under a typo", () => {
    expect(assertDocType("BANK_RECONCILIATION")).toBe("BANK_RECONCILIATION");
    expect(assertDocType("CASH_COUNT_SHEET")).toBe("CASH_COUNT_SHEET");
  });
});

/** Exactly what the service gives the bank reconciliation. */
const WALK = {
  number: "RAP-2026-0001", account: "Main Account", account_code: "521101", currency: "XAF",
  period_start: "2026-04-01", period_end: "2026-04-30", matched_count: 12,
  balances: {
    ledger_balance: "1000000.00", deposits_in_transit: "200000.00", outstanding_payments: "50000.00",
    unrecorded_credits: "0.00", unrecorded_debits: "0.00", statement_balance: "1150000.00", unexplained_difference: "0.00",
  },
  outstanding: {
    deposits_in_transit: [{ date: "2026-04-28", label: "Dépôt chèque 445120", amount: 200000 }],
    outstanding_payments: [{ date: "2026-04-29", label: "Chèque 445121", amount: 50000 }],
  },
};
const ENTITY = { legal_name: "Example Logistics SARL" };
const print = (docType, data, language = "en") => registry.get(docType).build(data, k.mergeCfg({}, { language }), ENTITY, null);
const walk = (over = {}, language) => print("BANK_RECONCILIATION", { ...WALK, status: "APPROVED_LOCKED", ...over }, language);
/** The rows of the paper's table, the text of each cell. */
const rows = (html) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => text(cell)));

describe("the bank reconciliation statement", () => {
  it("walks from our ledger to the bank's statement, each step with its entries", () => {
    expect(rows(walk()).filter((r) => r.length)).toEqual([
      ["Balance per Our Ledger", "30/04/2026", "", "1 000 000"],
      ["Deposits in Transit", "", "", "+200 000"],
      ["Dépôt chèque 445120", "28/04/2026", "200 000", ""],
      ["Unpresented Payments", "", "", "-50 000"],
      ["Chèque 445121", "29/04/2026", "50 000", ""],
      ["Credits We Have Not Booked", "", "", "0"],
      ["Charges We Have Not Booked", "", "", "0"],
    ]);
  });

  it("ends on what the walk reaches, what the bank says, and what is left between them", () => {
    expect(summary(walk())).toEqual([
      ["Reconciled Balance", "1 150 000"], ["Balance per the Statement", "1 150 000"], ["Unexplained Difference (XAF)", "0"],
    ]);
    const short = walk({ status: "DRAFT", balances: { ...WALK.balances, statement_balance: 1151500, unexplained_difference: 1500 } });
    expect(summary(short).at(-1)).toEqual(["Unexplained Difference (XAF)", "+1 500"]);
    expect(text(short)).toContain("To be explained before the approval.");
  });

  /** A working paper that looks like a signed one is a problem in an audit file. */
  it("says it is a draft across the page, in its status and at its foot, and leaves no place to sign", () => {
    for (const status of ["DRAFT", "SUBMITTED_FOR_APPROVAL"]) {
      const html = walk({ status });
      expect(html).toContain('<div class="wm"><span>DRAFT</span></div>');
      expect(text(html)).toContain("not approved yet: do not sign it, do not file it");
      expect(signers(html)).toEqual([]);
    }
    expect(box(walk({ status: "DRAFT" }), "Status")).toBe("Draft, Not Approved");
    expect(walk({ status: "CANCELLED" })).toContain("<span>CANCELLED</span>");
    expect(signers(walk({ status: "CANCELLED" }))).toEqual([]);
  });

  it("once approved, names who prepared it and who approved it, each with the day", () => {
    const html = walk({
      prepared_by_name: "Jean Mballa", prepared_at: "2026-05-02", approved_by_name: "Awa Mbarga", approved_at: new Date("2026-05-03T23:30:00Z"),
    });
    expect(html).not.toContain('class="wm"');
    expect(signers(html)).toEqual(["Prepared By", "Approved By"]);
    expect(text(html)).toContain("Jean Mballa, 02/05/2026");
    // Half past midnight in Douala: the fourth.
    expect(text(html)).toContain("Awa Mbarga, 04/05/2026");
  });

  it("is in one language, French as well as English", () => {
    const fr = text(walk({}, "fr"));
    for (const words of ["État de rapprochement bancaire", "Du 01/04/2026 au 30/04/2026", "Remises non encore créditées", "Paiements non encore débités", "Écart inexpliqué"]) expect(fr).toContain(words);
    expect(fr).not.toMatch(/Balance per|Unpresented|Statement Lines/i);
    expect(text(walk())).not.toMatch(/Solde|Écart|Remises/);
  });

  it("a long list goes on under the name of its step, whose total is said once", () => {
    const many = Array.from({ length: 90 }, (_, i) => ({ date: "2026-04-10", label: `Transfer ${i + 1}`, amount: 1000 }));
    const html = walk({ balances: { ...WALK.balances, outstanding_payments: 90000, statement_balance: 1110000 }, outstanding: { outstanding_payments: many } });
    const pages = html.split('class="sheet"').slice(1);
    expect(pages).toHaveLength(2);
    expect(rows(pages[1])[1]).toEqual(["Unpresented Payments (continued)"]);
    expect(text(html).split("-90 000")).toHaveLength(2);
  });

  /**
   * A statement narrative is untrusted text: it arrives from a bank export, or
   * from OCR of a photograph, and lands in a document that gets rendered by a
   * browser engine.
   *
   * ASSERTED AS AN INVARIANT, NOT AS A STRING MATCH: no angle bracket of the
   * injected text survives as markup, whatever the case of its tags (CodeQL
   * js/bad-tag-filter), and its words still print.
   */
  it.each([
    ["lowercase", "<script>alert(1)</script>"],
    ["uppercase", "<SCRIPT>alert(1)</SCRIPT>"],
    ["mixed case with an attribute", "<ImG sRc=x onerror=alert(1)>"],
  ])("escapes a bank narrative carrying %s markup", (_label, payload) => {
    const html = walk({ status: "DRAFT", outstanding: { deposits_in_transit: [{ date: "2026-04-28", label: payload, amount: 1 }] } });
    // The page itself: the sheet's own style names an <img> in a comment.
    const page = html.slice(html.indexOf("</head>"));
    expect(page).not.toMatch(/<script/i);
    expect(page).not.toMatch(/<img/i);
    expect(page).not.toContain(payload);
    expect(html).toContain(payload.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  });
});

describe("the cash count sheet", () => {
  const COUNT = {
    number: "RAP-2026-0002", status: "ATTESTED", account: "Petty Cash", account_code: "571101", counted_on: "2026-05-02", attested_at: "2026-05-02", currency: "XAF",
    denominations: [{ note: 5000, qty: 3 }, { note: 10000, qty: 14 }, { note: 500, qty: 0 }],
    counted_total: "155000.00", ledger_balance: "155000.00", difference: "0.00", custodian_name: "Jean Mballa", witness_name: "Awa Mbarga",
  };
  const count = (over = {}, language) => print("CASH_COUNT_SHEET", { ...COUNT, ...over }, language);

  /** A total is an assertion; a breakdown is what makes a recount possible. */
  it("prints every note and coin that was there, the largest first, and none that was not", () => {
    expect(rows(count()).filter((r) => r.length)).toEqual([["10 000", "14", "140 000"], ["5 000", "3", "15 000"]]);
    expect(text(count({ denominations: [], counted_total: 0 }))).toContain("The box was empty");
  });

  it("names the custodian and the witness, and the approver once there is one", () => {
    expect(signers(count())).toEqual(["Custodian", "Witness"]);
    const html = count({ status: "APPROVED_LOCKED", approved_by_name: "Paul Essomba", approved_at: "2026-05-03" });
    expect(signers(html)).toEqual(["Custodian", "Witness", "Approved By"]);
    expect(text(html)).toContain("Paul Essomba, 03/05/2026");
  });

  it("gives the reason of a difference, and says which way it goes", () => {
    expect(text(count())).not.toContain("Reason for the Difference");
    const short = count({ counted_total: 150000, difference: -5000, variance_reason: "advance to the driver" });
    expect(text(short)).toMatch(/-5 000 Short/);
    expect(text(short)).toMatch(/Reason for the Difference advance to the driver/);
    expect(text(count({ counted_total: 156000, difference: 1000, variance_reason: "x" }, "fr"))).toMatch(/\+1 000 Excédent/);
    expect(count({ difference: -1, variance_reason: "<SCRIPT>alert(1)</SCRIPT>" })).toContain("&lt;SCRIPT&gt;");
  });

  it("a cancelled count says so and leaves no place to sign", () => {
    const html = count({ status: "CANCELLED" });
    expect(html).toContain('<div class="wm"><span>CANCELLED</span></div>');
    expect(signers(html)).toEqual([]);
  });
});

/** Build a PDF-shaped buffer carrying one embedded image stream. */
function pdfWithImage(dict, payload) {
  return Buffer.concat([
    Buffer.from("%PDF-1.7\n1 0 obj\n"),
    Buffer.from(`<< /Type /XObject /Subtype /Image ${dict} >>\nstream\n`),
    payload,
    Buffer.from("\nendstream\nendobj\n%%EOF"),
  ]);
}

describe("scanned statements", () => {
  it("lifts a JPEG page image straight out of the container — no rasteriser needed", () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const { images, undecodable } = ocr.extractImages(pdfWithImage("/Filter /DCTDecode", jpeg));
    expect(images).toHaveLength(1);
    expect(images[0].mimeType).toBe("image/jpeg");
    expect(undecodable).toEqual([]);
  });

  it("ignores content streams — only image XObjects are page pictures", () => {
    const content = Buffer.concat([
      Buffer.from("%PDF-1.7\n<< /Filter /FlateDecode /Length 10 >>\nstream\n"),
      zlib.deflateSync(Buffer.from("BT (x) Tj ET")),
      Buffer.from("\nendstream\n%%EOF"),
    ]);
    expect(ocr.extractImages(content).images).toHaveLength(0);
  });

  /**
   * A bitonal fax encoding genuinely cannot be opened without a decoder. Saying
   * which one, and what to do instead, is worth more than a generic failure.
   */
  it("names a fax-encoded scan it cannot open, with the way out", async () => {
    const buf = pdfWithImage("/Filter /CCITTFaxDecode", Buffer.from([0, 1, 2, 3]));
    await expect(ocr.parse(buf)).rejects.toMatchObject({
      code: "SCAN_ENCODING_UNSUPPORTED",
      status: 422,
    });
    await expect(ocr.parse(buf)).rejects.toThrow(/CCITT/);
  });

  it("reads page images through the vision service and returns canonical rows", async () => {
    const vision = {
      extract: jest.fn().mockResolvedValue({
        provider: "gemini",
        fields: {
          opening_balance: 1000000,
          closing_balance: 1245000,
          currency: "XAF",
          rows: [
            { booking_date: "2026-04-03", description: "VIR RECU DUPONT SARL", amount: 250000, fee: 0, running_balance: 1250000, external_ref: "FT26094XYZ12" },
            { booking_date: "2026-04-05", description: "FRAIS TENUE DE COMPTE", amount: -5000, fee: 0, running_balance: 1245000, external_ref: null },
          ],
        },
      }),
    };
    const out = await ocr.parse(pdfWithImage("/Filter /DCTDecode", Buffer.from([0xff, 0xd8, 1])), { vision });

    expect(vision.extract).toHaveBeenCalledTimes(1);
    expect(out.meta.canonical).toBe(true);
    expect(out.meta.ocr).toMatchObject({ used: true, provider: "gemini", pages: 1, pages_read: 1 });
    expect(out.rows.map((r) => r.amount)).toEqual([250000, -5000]);
    expect(out.rows[0].external_ref).toBe("FT26094XYZ12");
  });

  /**
   * The reason an imperfect reader is safe to offer: the same arithmetic that
   * checks every other source checks this one, and a bad read stops footing.
   */
  it("produces rows the footing check can verify, and fails one that was misread", () => {
    const rules = require("../../src/modules/master/reconciliation/reconciliation.rules");
    const good = [{ amount: 250000 }, { amount: -5000 }];
    expect(rules.checkFooting({ openingBalance: 1000000, closingBalance: 1245000, lines: good }).foots).toBe(true);

    const misread = [{ amount: 250000 }, { amount: -500 }];   // a lost zero
    expect(rules.checkFooting({ openingBalance: 1000000, closingBalance: 1245000, lines: misread }).foots).toBe(false);
  });

  it("says so plainly when a page opened but nothing could be read from it", async () => {
    const vision = { extract: jest.fn().mockResolvedValue({ provider: "gemini", fields: { rows: [] } }) };
    await expect(ocr.parse(pdfWithImage("/Filter /DCTDecode", Buffer.from([0xff, 0xd8, 1])), { vision }))
      .rejects.toMatchObject({ code: "SCAN_UNREADABLE" });
  });

  it("rescues a locale-formatted figure without re-implementing the number rules", () => {
    expect(ocr.toNumber(1234.5)).toBe(1234.5);
    expect(ocr.toNumber("1234,50")).toBe(1234.5);
    expect(ocr.toNumber("1,234.50")).toBe(1234.5);
    expect(ocr.toNumber("")).toBeNull();
    expect(ocr.toNumber(null)).toBeNull();
  });

  it("lets a caller ask whether a PDF is readable without spending a vision call", async () => {
    const scan = pdfWithImage("/Filter /DCTDecode", Buffer.from([0xff, 0xd8, 1]));
    await expect(statements.parse(scan, { filename: "s.pdf", allowOcr: false }))
      .rejects.toMatchObject({ code: "SCANNED_PDF" });
  });
});
