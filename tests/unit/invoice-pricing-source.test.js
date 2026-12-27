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
  reconcileAgainstQuotation, matchQuoted, atRealCost,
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
      expect(violations[0].message).toBe('"THC" is billed on several lines that together pass the quantity quoted (40): remove the extra one, or put the whole quantity on one line');
      expect(reconcileAgainstQuotation([thc(), thc()], QUOTED).violations).toMatchObject([{ line_no: 2, code: "QUOTED_ONCE" }]);
    });

    it("the surest match first, so a duplicate does not take another line's price", () => {
      const lots = [thc({ label: "First lot", unit_price: 3200 }), thc({ label: "Second lot", unit_price: 4100 })];
      // Read in order, the first line would have taken "Second lot" by its price.
      expect(matchQuoted([thc({ label: "Other words", unit_price: 4100 }), lots[1], lots[0]], lots).map((m) => m.quoted && m.quoted.label)).toEqual([null, "Second lot", "First lot"]);
      expect(reconcileAgainstQuotation([lots[1], lots[1]], lots).violations).toMatchObject([{ line_no: 2, code: "PRICE_MISMATCH", quoted: 3200, billed: 4100 }]);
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

  it("says a difference in words and in money, not in raw figures", () => {
    const { violations } = reconcileAgainstQuotation([{ dictionary_item_id: UUID(3), label: "THC", qty: 1, unit_price: 215000, is_disbursement: false }], QUOTED);
    expect(violations[0].message.replace(/\u00a0/g, " ")).toBe('"THC" was quoted at 210,000 XAF and is being billed at 215,000 XAF');
  });

  it("an empty invoice has nothing to reconcile", () => {
    expect(reconcileAgainstQuotation([], QUOTED).ok).toBe(true);
  });
});
