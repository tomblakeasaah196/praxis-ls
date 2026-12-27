"use strict";

/**
 * §2.7 — an invoice line may not invent its own price.
 *
 * The bypass: `PATCH /final-invoices/:id` took arbitrary lines at arbitrary
 * prices, with nothing comparing them to the accepted quotation. That is how
 * costing COST figures reached invoice fb7db2f3 (95,700,000 XAF, at cost, no
 * VAT). §2.2 stopped the numbers being mangled in transit; this stops the wrong
 * numbers being accepted at all.
 */

const {
  reconcileAgainstQuotation, matchQuoted, atRealCost, billedAlready, billedByCharge, onlyQuantities,
} = require("../../src/modules/finance/final_invoice/final_invoice.rules");

const UUID = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

// The quotation as the client accepted it.
const QUOTED = [
  { dictionary_item_id: UUID(1), label: "Fret maritime 40ft", qty: 40, unit_price: 2600000, is_disbursement: false, container_type_ref_id: null },
  { dictionary_item_id: UUID(2), label: "Droits de douane", qty: 1, unit_price: 8500000, is_disbursement: true, container_type_ref_id: null },
  { dictionary_item_id: UUID(3), label: "THC", qty: 40, unit_price: 210000, is_disbursement: false, container_type_ref_id: null },
];

describe("reconcileAgainstQuotation — the price is the quotation's (§2.7)", () => {
  it("passes lines billed exactly as quoted", () => {
    const r = reconcileAgainstQuotation(
      [
        { dictionary_item_id: UUID(1), qty: 40, unit_price: 2600000, is_disbursement: false },
        { dictionary_item_id: UUID(3), qty: 40, unit_price: 210000, is_disbursement: false },
      ],
      QUOTED,
    );
    expect(r.ok).toBe(true);
    expect(r.violations).toEqual([]);
  });

  it("catches the fb7db2f3 shape — cost billed as price", () => {
    // The costing's unit COSTS, not the quotation's prices.
    const r = reconcileAgainstQuotation(
      [
        { dictionary_item_id: UUID(1), label: "Fret maritime 40ft", qty: 40, unit_price: 2000000, is_disbursement: false },
        { dictionary_item_id: UUID(3), label: "THC", qty: 40, unit_price: 180000, is_disbursement: false },
      ],
      QUOTED,
    );
    expect(r.ok).toBe(false);
    expect(r.violations).toHaveLength(2);
    expect(r.violations[0].code).toBe("PRICE_MISMATCH");
    expect(r.violations[0].quoted).toBe(2600000);
    expect(r.violations[0].billed).toBe(2000000);
    // Every violation, not just the first — fixing one line at a time against
    // a silent endpoint is how an afternoon disappears.
    expect(r.violations[1].code).toBe("PRICE_MISMATCH");
  });

  it("refuses a charge that is not on the quotation at all", () => {
    const r = reconcileAgainstQuotation(
      [{ dictionary_item_id: UUID(9), label: "Mystery handling", qty: 1, unit_price: 750000 }],
      QUOTED,
    );
    expect(r.violations[0].code).toBe("NOT_QUOTED");
    expect(r.violations[0].message).toContain("Mystery handling");
  });

  it("refuses re-billing a quoted disbursement as taxable revenue", () => {
    const r = reconcileAgainstQuotation(
      [{ dictionary_item_id: UUID(2), label: "Droits de douane", qty: 1, unit_price: 8500000, is_disbursement: false }],
      QUOTED,
    );
    expect(r.violations[0].code).toBe("NATURE_MISMATCH");
    expect(r.violations[0].quoted).toBe("disbursement");
  });

  /* 15775: a charge passed on is quoted with the VAT its supplier charges, for
   * the whole line. One unit of it, that VAT included, is what is compared. */
  it("holds the supplier's VAT to the quotation too, whatever quantity was needed", () => {
    const quoted = [{ dictionary_item_id: UUID(2), label: "Manutention", qty: 2, unit_price: 1250000, supplier_vat_amount: 481250, is_disbursement: true }];
    const billed = (over) => reconcileAgainstQuotation([{ dictionary_item_id: UUID(2), qty: 2, unit_price: 1250000, supplier_vat_amount: 481250, is_disbursement: true, ...over }], quoted);
    expect(billed({}).ok).toBe(true);
    expect(billed({ qty: 1, supplier_vat_amount: 240625 }).ok).toBe(true);
    expect(billed({ supplier_vat_amount: null }).violations[0].code).toBe("PRICE_MISMATCH");
    expect(billed({ supplier_vat_amount: 600000 }).violations[0].code).toBe("PRICE_MISMATCH");
  });

  it("lets QUANTITY vary — 38 boxes cleared against 40 quoted is a fact, not a violation", () => {
    const r = reconcileAgainstQuotation(
      [{ dictionary_item_id: UUID(1), qty: 38, unit_price: 2600000, is_disbursement: false }],
      QUOTED,
    );
    expect(r.ok).toBe(true);
  });

  it("tolerates a centime of rounding but not a repricing", () => {
    expect(
      reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), qty: 1, unit_price: 210000.01, is_disbursement: false }], QUOTED).ok,
    ).toBe(true);
    expect(
      reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), qty: 1, unit_price: 210500, is_disbursement: false }], QUOTED).ok,
    ).toBe(false);
  });

  it("reads the deprecated `amount` shape as one unit at that price", () => {
    expect(
      reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), amount: 210000, is_disbursement: false }], QUOTED).ok,
    ).toBe(true);
  });

  it("distinguishes the same charge priced per container type (0663)", () => {
    // THC on a 20' and a 40' are different prices; collapsing them would let
    // the cheaper line justify the dearer one.
    const perBox = [
      { dictionary_item_id: UUID(3), label: "THC", qty: 10, unit_price: 150000, is_disbursement: false, container_type_ref_id: UUID(20) },
      { dictionary_item_id: UUID(3), label: "THC", qty: 30, unit_price: 210000, is_disbursement: false, container_type_ref_id: UUID(40) },
    ];
    expect(
      reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), qty: 30, unit_price: 210000, container_type_ref_id: UUID(40) }], perBox).ok,
    ).toBe(true);
    // billing the 40' line at the 20' price
    expect(
      reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), qty: 30, unit_price: 150000, container_type_ref_id: UUID(40) }], perBox).ok,
    ).toBe(false);
  });

  it("tells two lots of one charge apart by their words", () => {
    const lots = [
      { dictionary_item_id: UUID(1), label: "Air freight, first lot", qty: 420, unit_price: 3200, is_disbursement: false },
      { dictionary_item_id: UUID(1), label: "Air freight, second lot", qty: 80, unit_price: 4100, is_disbursement: false },
    ];
    const billed = lots.map((l) => ({ ...l }));
    expect(reconcileAgainstQuotation(billed, lots).ok).toBe(true);
    expect(reconcileAgainstQuotation([...billed].reverse(), lots).ok).toBe(true);
    // Its words changed on the invoice: its price still says which lot it is.
    expect(reconcileAgainstQuotation([{ ...lots[1], label: "Freight" }], lots).ok).toBe(true);
    const { violations } = reconcileAgainstQuotation([{ ...lots[1], unit_price: 5000 }], lots);
    expect(violations).toMatchObject([{ code: "PRICE_MISMATCH", quoted: 4100, billed: 5000 }]);
  });

  describe("lines Sales typed without a charge", () => {
    const typed = [
      { dictionary_item_id: null, label: "Weekend release", qty: 1, unit_price: 35000, is_disbursement: false },
      { dictionary_item_id: null, label: "Forklift at the depot", qty: 2, unit_price: 60000, is_disbursement: false },
    ];

    it("are each matched to their own words, not to the first typed line", () => {
      expect(reconcileAgainstQuotation(typed.map((l) => ({ ...l })), typed).violations).toEqual([]);
      expect(reconcileAgainstQuotation([{ ...typed[1], unit_price: 75000 }], typed).violations).toMatchObject([{ code: "PRICE_MISMATCH", quoted: 60000, billed: 75000 }]);
    });

    it("are still known once Finance gives them the charge they post under", () => {
      const posted = [{ ...typed[1], dictionary_item_id: UUID(7), label: "Handling" }];
      expect(reconcileAgainstQuotation(posted, typed).ok).toBe(true);
      expect(reconcileAgainstQuotation([{ ...posted[0], unit_price: 61000 }], typed).violations).toMatchObject([{ code: "NOT_QUOTED" }]);
    });

    it("never stand in for a charge the quotation names", () => {
      const quoted = [...QUOTED, { dictionary_item_id: null, label: "THC", qty: 1, unit_price: 1, is_disbursement: false }];
      expect(reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), label: "THC", qty: 40, unit_price: 210000, is_disbursement: false }], quoted).ok).toBe(true);
    });
  });

  describe("each quoted line is billed once", () => {
    const thc = (over = {}) => ({ dictionary_item_id: UUID(3), label: "THC", qty: 40, unit_price: 210000, is_disbursement: false, ...over });

    it("in parts, as long as they do not pass the quantity quoted", () => {
      expect(reconcileAgainstQuotation([thc({ qty: 25 }), thc({ qty: 14.5 })], QUOTED).ok).toBe(true);
      const { violations } = reconcileAgainstQuotation([thc({ qty: 25 }), thc({ qty: 16 })], QUOTED);
      expect(violations).toMatchObject([{ line_no: 2, code: "QUOTED_ONCE", quoted: 40 }]);
      expect(violations[0].message).toBe('"THC" is billed on several lines that together pass the quantity quoted (40): remove the extra one, or correct the quantities');
      expect(reconcileAgainstQuotation([thc(), thc()], QUOTED).violations).toMatchObject([{ line_no: 2, code: "QUOTED_ONCE" }]);
    });

    it("the surest match first, so a duplicate does not take another line's price", () => {
      const lots = [thc({ label: "First lot", unit_price: 3200 }), thc({ label: "Second lot", unit_price: 4100 })];
      // Read in order, the first line would have taken "Second lot" by its price.
      expect(matchQuoted([thc({ label: "Other words", unit_price: 4100 }), lots[1], lots[0]], lots).map((m) => m.quoted && m.quoted.label)).toEqual([null, "Second lot", "First lot"]);
      expect(reconcileAgainstQuotation([lots[1], lots[1]], lots).violations).toMatchObject([{ line_no: 2, code: "PRICE_MISMATCH", quoted: 3200, billed: 4100 }]);
    });

    it("a line too many is held to the price and the nature of the line it repeats", () => {
      const again = (over) => reconcileAgainstQuotation([thc(), thc({ qty: 2, ...over })], QUOTED).violations;
      expect(again({})).toMatchObject([{ line_no: 2, code: "QUOTED_ONCE" }]);
      expect(again({ unit_price: 260000 })).toMatchObject([{ code: "QUOTED_ONCE" }, { line_no: 2, code: "PRICE_MISMATCH", quoted: 210000, billed: 260000 }]);
      expect(again({ is_disbursement: true })).toMatchObject([{ code: "QUOTED_ONCE" }, { line_no: 2, code: "NATURE_MISMATCH" }]);
      // Quoted for two sizes of box, it repeats the one of its own size.
      const sizes = [thc({ container_type_ref_id: UUID(20) }), thc({ container_type_ref_id: UUID(40), unit_price: 390000 })];
      expect(reconcileAgainstQuotation([...sizes, thc({ qty: 2, container_type_ref_id: UUID(40), unit_price: 390000 })], sizes).violations).toMatchObject([{ line_no: 3, code: "QUOTED_ONCE" }]);
      // So does one Sales typed by hand, known by its words.
      const typed = [{ dictionary_item_id: null, label: "Weekend release", qty: 1, unit_price: 35000, is_disbursement: false }];
      const posted = { dictionary_item_id: UUID(7), label: "Weekend release", qty: 1, unit_price: 35000, is_disbursement: false };
      expect(reconcileAgainstQuotation([posted, posted], typed).violations).toMatchObject([{ line_no: 2, code: "QUOTED_ONCE" }]);
    });

    it("says when only the price ties a line to the quotation", () => {
      const typed = [{ dictionary_item_id: null, label: "Weekend release", qty: 1, unit_price: 35000, is_disbursement: false }];
      const posted = { dictionary_item_id: UUID(7), label: "Handling", qty: 1, unit_price: 35000, is_disbursement: false };
      expect(matchQuoted([posted], typed)).toEqual([{ quoted: typed[0], by_price: true }]);
      expect(matchQuoted([{ ...posted, label: "weekend  release" }], typed)).toEqual([{ quoted: typed[0], by_price: false }]);
      // A second one at the same price is not the quoted one again.
      expect(reconcileAgainstQuotation([posted, { ...posted, label: "Overtime" }], typed).violations).toMatchObject([{ line_no: 2, code: "NOT_QUOTED" }]);
    });
  });

  describe("a charge paid for the client, at what the file really paid", () => {
    const duty = (over = {}) => ({ dictionary_item_id: UUID(2), label: "Droits de douane", qty: 1, unit_price: 9000000, is_disbursement: true, ...over });
    const cost = (over = {}) => [{ dictionary_item_id: UUID(2), recorded: "9000000.00", billed: "0", ...over }];
    const paid = (lines, costs) => [...atRealCost(lines, QUOTED, costs, { decimals: 0 })];

    it("comes to the recorded cost less what is billed already, over all its lines", () => {
      expect(paid([duty()], cost())).toEqual([UUID(2)]);
      expect(paid([duty({ unit_price: 6000000 })], cost({ billed: "3000000.00" }))).toEqual([UUID(2)]);
      expect(paid([duty({ unit_price: 4000000 }), duty({ unit_price: 4000000, supplier_vat_amount: 1000000 })], cost())).toEqual([UUID(2)]);
    });

    it("to the franc, and never with no cost, on a service, or off the quotation", () => {
      expect(paid([duty({ unit_price: 9000001 })], cost())).toEqual([UUID(2)]);
      expect(paid([duty({ unit_price: 9000002 })], cost())).toEqual([]);
      expect(paid([duty({ unit_price: 0 })], cost({ recorded: "0" }))).toEqual([]);
      expect(paid([duty()], [])).toEqual([]);
      expect(paid([duty({ is_disbursement: false })], cost())).toEqual([]);
      expect([...atRealCost([duty()], [QUOTED[0]], cost(), { decimals: 0 })]).toEqual([]);
    });

    it("is then not compared with the quoted price, and still has to be a disbursement", () => {
      const atCost = new Set([UUID(2)]);
      expect(reconcileAgainstQuotation([duty()], QUOTED).violations).toMatchObject([{ code: "PRICE_MISMATCH" }]);
      expect(reconcileAgainstQuotation([duty()], QUOTED, { atCost }).ok).toBe(true);
      expect(reconcileAgainstQuotation([duty(), duty()], QUOTED, { atCost }).ok).toBe(true);
      expect(reconcileAgainstQuotation([duty({ is_disbursement: false })], QUOTED, { atCost }).violations).toMatchObject([{ code: "NATURE_MISMATCH" }]);
    });
  });

  /* E2E-117: the whole of a quoted line was billed again on a second invoice,
   * and it went for approval without a word. */
  describe("what the file's other invoices bill already", () => {
    const thc = (over = {}) => ({ dictionary_item_id: UUID(3), label: "THC", qty: 40, unit_price: 210000, is_disbursement: false, ...over });
    const paper = (id, lines, over = {}) => ({
      invoice_id: id, bills: id, credit: false, doc_number: `DEMO-INV-2027-000${id}`, status: "POSTED_LOCKED", day: "2027-01-04",
      lines: lines.map((l) => ({ line_ht: Math.round(l.qty * l.unit_price), ...l })), ...over,
    });
    const note = (id, bills, lines) => paper(id, lines, { bills, credit: true });
    const against = (lines, papers, { quoted = QUOTED, ...opts } = {}) =>
      reconcileAgainstQuotation(lines, quoted, { decimals: 0, already: billedAlready(papers, quoted, { decimals: 0 }), ...opts }).violations;
    const plain = (s) => s.replace(/\u00a0/g, " ");

    it("a line billed in full is not billed again without a word", () => {
      const violations = against([thc()], [paper("1", [thc()])]);
      expect(violations).toMatchObject([{
        line_no: 1, label: "THC", code: "ALREADY_BILLED", quoted: 8400000, billed: 8400000,
        on: [{ invoice_id: "1", doc_number: "DEMO-INV-2027-0001", status: "POSTED_LOCKED", day: "2027-01-04", amount: 8400000 }],
      }]);
      expect(plain(violations[0].message)).toBe('"THC" is already billed on DEMO-INV-2027-0001: 8,400,000 XAF of the 8,400,000 XAF quoted');
    });

    it("in parts it is free up to the quantity quoted, over all of them", () => {
      const parts = [paper("1", [thc({ qty: 15 })]), paper("2", [thc({ qty: 10 }), thc({ qty: 4.5 })])];
      expect(against([thc({ qty: 10.5 })], parts)).toEqual([]);
      expect(against([thc({ qty: 5 }), thc({ qty: 5.5 })], parts)).toEqual([]);
      const [above, ...others] = against([thc({ qty: 5 }), thc({ qty: 6 })], parts);
      expect(others).toEqual([]);
      expect(above).toMatchObject({ line_no: 2, code: "ALREADY_BILLED", billed: 29.5 * 210000 });
      expect(above.on.map((p) => [p.invoice_id, p.amount])).toEqual([["1", 15 * 210000], ["2", 14.5 * 210000]]);
    });

    it("one invoice alone does not go past the quantity quoted either", () => {
      const violations = against([thc({ qty: 42 })], []);
      expect(violations).toMatchObject([{ line_no: 1, code: "ABOVE_QUOTED", quoted: 40, billed: 42 }]);
      expect(violations[0].message).toBe('"THC" is billed for 42, and 40 were quoted');
      expect(against([thc({ qty: 38 })], [])).toEqual([]);
    });

    it("a larger quantity is one thing, another price or a charge nobody quoted another", () => {
      const billed = [paper("1", [thc()])];
      for (const lines of [[thc({ qty: 42 })], [thc(), thc({ qty: 2 })]]) expect(onlyQuantities(against(lines, []))).toBe(true);
      expect(onlyQuantities(against([thc({ qty: 2 })], billed))).toBe(true);
      expect(onlyQuantities(against([thc({ qty: 42, unit_price: 260000 })], []))).toBe(false);
      expect(onlyQuantities(against([thc(), thc({ qty: 2, unit_price: 260000 })], []))).toBe(false);
      expect(onlyQuantities(against([thc({ qty: 42 }), { dictionary_item_id: UUID(9), label: "Escort", qty: 1, unit_price: 5000, is_disbursement: false }], []))).toBe(false);
      expect(onlyQuantities([])).toBe(false);
    });

    it("more of them for no more money than was quoted asks nothing", () => {
      const cheaper = [paper("1", [thc({ unit_price: 105000 })])];
      expect(against([thc({ qty: 20 })], cheaper)).toEqual([]);
      expect(against([thc({ qty: 21 })], cheaper)).toMatchObject([{ code: "ALREADY_BILLED", billed: 4200000 }]);
    });

    it("a credit note gives back what it is worth, never more than was billed", () => {
      const billed = paper("1", [thc()]);
      const back = (amount) => [billed, note("9", "1", [thc({ qty: 1, unit_price: amount })])];
      expect(against([thc()], back(8400000))).toEqual([]);
      expect(against([thc({ qty: 10 })], back(2100000))).toEqual([]);
      expect(against([thc({ qty: 11 })], back(2100000))).toMatchObject([{ code: "ALREADY_BILLED", billed: 6300000, on: [{ invoice_id: "1", amount: 6300000 }] }]);
      expect(against([thc({ qty: 41 })], back(9000000))).toMatchObject([{ code: "ABOVE_QUOTED", quoted: 40, billed: 41 }]);
    });

    it("two deliveries quoted alike are billed one after the other", () => {
      const delivery = thc({ label: "Delivery", qty: 1, unit_price: 90000 });
      const quoted = [delivery, { ...delivery }];
      expect(against([delivery], [paper("1", [delivery])], { quoted })).toEqual([]);
      expect(against([delivery], [paper("1", [delivery]), paper("2", [delivery])], { quoted })).toMatchObject([{ code: "ALREADY_BILLED", billed: 90000 }]);
      expect(against([delivery, delivery], [paper("1", [delivery])], { quoted })).toHaveLength(1);
      // Named apart, the words say which one is billed again.
      const lots = [{ ...delivery, label: "First lot" }, { ...delivery, label: "Second lot" }];
      expect(against([lots[1]], [paper("1", [lots[0]])], { quoted: lots })).toEqual([]);
      expect(against([lots[0]], [paper("1", [lots[0]])], { quoted: lots })).toMatchObject([{ label: "First lot", code: "ALREADY_BILLED" }]);
    });

    it("a charge paid for the client is free up to what the file really paid for it", () => {
      const duty = { dictionary_item_id: UUID(2), label: "Droits de douane", qty: 1, unit_price: 8500000, is_disbursement: true };
      const costs = (recorded) => [{ dictionary_item_id: UUID(2), recorded: String(recorded), billed: "8500000.00" }];
      expect(against([duty], [paper("1", [duty])])).toMatchObject([{ code: "ALREADY_BILLED" }]);
      expect(against([duty], [paper("1", [duty])], { costs: costs(17000000) })).toEqual([]);
      expect(against([duty], [paper("1", [duty])], { costs: costs(16000000) })).toMatchObject([{ code: "ALREADY_BILLED" }]);
    });

    it("a franc of rounding on each line is no more than was quoted", () => {
      const kilos = thc({ label: "Air freight", qty: 3, unit_price: 33.5 });
      // 100.5 is quoted at 101 francs, and three times one kilo is 102.
      const papers = [paper("1", [{ ...kilos, qty: 1 }]), paper("2", [{ ...kilos, qty: 1 }])];
      expect(against([{ ...kilos, qty: 1.0001 }], papers, { quoted: [kilos] })).toEqual([]);
    });

    it("names an invoice that has no number yet by its day", () => {
      const waiting = [paper("1", [thc({ qty: 30 })], { doc_number: null, status: "DRAFT" }), paper("2", [thc({ qty: 10 })], { doc_number: null, status: "SUBMITTED_FOR_APPROVAL" })];
      expect(plain(against([thc({ qty: 1 })], waiting)[0].message))
        .toBe('"THC" is already billed on a draft of 04/01/2027, an invoice of 04/01/2027 waiting for approval: 8,400,000 XAF of the 8,400,000 XAF quoted');
    });

    it("is said charge by charge for the invoice window, quoted or not", () => {
      const papers = [
        paper("1", [thc({ qty: 10 }), thc({ dictionary_item_id: UUID(9), label: "Overtime", qty: 2, unit_price: 5000 }), thc({ dictionary_item_id: null })]),
        paper("2", [thc({ dictionary_item_id: UUID(1), label: "Fret maritime 40ft", qty: 1, unit_price: 2600000 })]),
        note("9", "2", [thc({ dictionary_item_id: UUID(1), qty: 1, unit_price: 2600000 })]),
      ];
      expect(billedByCharge(papers, QUOTED, { decimals: 0 })).toEqual([
        { dictionary_item_id: UUID(3), billed: 2100000, quoted: 8400000, on: [expect.objectContaining({ invoice_id: "1", amount: 2100000 })] },
        { dictionary_item_id: UUID(9), billed: 10000, quoted: null, on: [expect.objectContaining({ invoice_id: "1", amount: 10000 })] },
      ]);
    });
  });

  it("says a difference in words and in money, not in raw figures", () => {
    const { violations } = reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), label: "THC", qty: 1, unit_price: 215000, is_disbursement: false }], QUOTED);
    expect(violations[0].message.replace(/\u00a0/g, " ")).toBe('"THC" was quoted at 210,000 XAF and is being billed at 215,000 XAF');
  });

  it("an empty invoice has nothing to reconcile", () => {
    expect(reconcileAgainstQuotation([], QUOTED).ok).toBe(true);
  });
});
