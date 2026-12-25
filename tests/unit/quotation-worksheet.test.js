"use strict";

/**
 * The quotation worksheet's rules that live on the server and in shared
 * (owner, 17/12/2026):
 *
 *   · One Price: a price typed for a family is shared over its services by what
 *     each costs us; what is paid for the client keeps its price; the family
 *     adds up to the price typed, to the franc.
 *   · Notes and Terms: bullets print as bullets, numbering as numbers (E2E-12).
 *   · The send subject names the quotation's number (E2E-25).
 */
const { quotation: shared } = require("@praxis/shared");
const { listHtml } = require("../../src/services/documents/templates/list-text");
const { subjectWithNumber } = require("../../src/modules/commercial/quotation/quotation.send");

const { lineMoney } = require("@praxis/shared");

/** In francs (E2E-83). Each line's share, and what the family's lines come to, printed. */
const share = (lines, price, over = {}) => shared.shareFamilyPrice(lines, price, { decimals: 0, vatOf: (l) => l.vat || 0, ...over });
const amounts = (lines, price) => share(lines, price).shares.map((s) => s && s.line_ht);
const total = (lines, price) => {
  const { shares } = share(lines, price);
  return lines.reduce((a, l, i) => a + lineMoney.lineAmount({ ...l, ...shares[i] }, 0), 0);
};

describe("One Price is shared over the services of a family (QUO-07)", () => {
  const lines = [
    { qty: 1, unit_price: 100000, unit_cost: 100000 },
    { qty: 2, unit_price: 50000, unit_cost: 50000 },
    { qty: 1, unit_price: 320000, unit_cost: 320000, is_disbursement: true },
  ];

  test("by cost, what is paid for the client untouched, adding up to the price typed", () => {
    // 400 000 left for services, shared 100 000 : 100 000 of cost.
    expect(share(lines, 720000)).toEqual({ shares: [{ unit_price: 200000, line_ht: 200000 }, { unit_price: 100000, line_ht: 200000 }, null] });
    expect(total(lines, 720000)).toBe(720000);
  });

  test("a service nobody has costed counts as an average one, so no charge carries the whole margin", () => {
    // The owner's case, in other figures: one small cost among several services.
    const family = [{ qty: 1, unit_cost: 60000 }, { qty: 1, unit_cost: 0 }, { qty: 1 }, lines[2]];
    expect(amounts(family, 1220000)).toEqual([300000, 300000, 300000, null]);
    expect(amounts([{ qty: 1, unit_cost: 100000 }, { qty: 1, unit_cost: 300000 }, { qty: 1 }], 600000)).toEqual([100000, 300000, 200000]);
  });

  test("to the franc whatever the price and the quantity, and no share below zero", () => {
    const three = [{ qty: 3, unit_cost: 1 }, { qty: 1, unit_cost: 1 }, { qty: 7, unit_cost: 1 }];
    const large = [{ qty: 12500, unit_cost: 40 }, { qty: 1, unit_cost: 72700 }, lines[2]];
    for (const price of [1000001, 1, 0, 999999]) expect(total(three, price)).toBe(price);
    for (const price of [1320001, 987654, 320000]) expect(total(large, price)).toBe(price);
    // The price for one has two decimals: 12,500 of them do not come to it, and the share does.
    const [bulk] = share(large, 1320001).shares;
    expect(12500 * bulk.unit_price).not.toBe(bulk.line_ht);
    const many = Array.from({ length: 9 }, () => ({ qty: 1 }));
    expect(amounts(many, 5).every((x) => x >= 0)).toBe(true);
    expect(total(many, 5)).toBe(5);
  });

  test("no cost known: by what they are priced at now, else equally", () => {
    expect(amounts([{ qty: 1, unit_price: 30 }, { qty: 1, unit_price: 10 }], 80)).toEqual([60, 20]);
    expect(amounts([{ qty: 1, unit_price: 0 }, { qty: 1, unit_price: 0 }], 80)).toEqual([40, 40]);
  });

  test("shared again, the same price gives the same amounts", () => {
    for (const family of [[{ qty: 3, unit_price: 7 }, { qty: 7, unit_price: 11 }], [{ qty: 3, unit_cost: 7 }, { qty: 7 }]]) {
      const once = share(family, 1001).shares;
      const again = share(family.map((l, i) => ({ ...l, ...once[i] })), 1001).shares;
      expect(again).toEqual(once);
    }
  });

  test("in euros, to the cent", () => {
    const { shares } = share([{ qty: 3, unit_cost: 1 }, { qty: 1, unit_cost: 1 }, { qty: 1, unit_cost: 1 }], 100, { decimals: 2 });
    expect(shares.map((s) => s.line_ht)).toEqual([60, 20, 20]);
    expect(share([{ qty: 1 }, { qty: 1 }, { qty: 1 }], 100, { decimals: 2 }).shares.map((s) => s.line_ht)).toEqual([33.33, 33.34, 33.33]);
  });

  test("the supplier's VAT on a charge paid for the client is part of what the price has to cover", () => {
    const paid = { qty: 1, unit_cost: 1000, unit_price: 1000, supplier_vat_amount: 193, is_disbursement: true };
    expect(amounts([{ qty: 1, unit_cost: 10 }, paid], 2193)).toEqual([1000, null]);
    expect(share([{ qty: 1, unit_cost: 10 }, paid], 1192)).toEqual({ refused: "BELOW_PASSED_ON" });
  });

  test("refused when it cannot be shared: two rates of VAT, below what we pay for the client, or nothing of our own", () => {
    expect(share([{ qty: 1, vat: 19.25 }, { qty: 1, vat: 0 }], 100)).toEqual({ refused: "DIFFERENT_VAT" });
    // What we pay for the client carries no VAT of ours: it is not a second rate.
    expect(share([{ qty: 1, unit_cost: 5, vat: 19.25 }, lines[2]], 400000).refused).toBeUndefined();
    expect(share(lines, 300000)).toEqual({ refused: "BELOW_PASSED_ON" });
    expect(share(lines, -1)).toEqual({ refused: "BELOW_PASSED_ON" });
    expect(share([lines[2]], 400000)).toEqual({ refused: "ONLY_PASSED_ON" });
    expect(Object.keys(shared.FAMILY_PRICE_REFUSALS).sort()).toEqual(["BELOW_PASSED_ON", "DIFFERENT_VAT", "ONLY_PASSED_ON"]);
  });

  test("a whole quotation: each family at its own price, the others as they are, the refused one named", () => {
    const sheet = [{ f: "A", qty: 1, unit_cost: 10, unit_price: 12 }, { f: "B", qty: 1, unit_price: 50 }, { f: "A", qty: 1, unit_cost: 30, unit_price: 31 }, { f: "C", qty: 1, vat: 1 }, { f: "C", qty: 1 }];
    const held = shared.holdFamilyPrices(sheet, { A: 100, C: 7, GONE: 5 }, { keyOf: (l) => l.f, vatOf: (l) => l.vat || 0, decimals: 0 });
    expect(held.lines.map((l) => l.line_ht)).toEqual([25, undefined, 75, undefined, undefined]);
    expect(held.lines[1]).toBe(sheet[1]);
    expect(held.refused).toEqual({ C: "DIFFERENT_VAT" });
  });

  test("the prices are amounts, by family", () => {
    expect(shared.familyPrices.safeParse({ FREIGHT: 1200000, "custom:handling": 0 }).success).toBe(true);
    for (const wrong of [{ FREIGHT: -1 }, { FREIGHT: "12" }, { "": 4 }]) expect(shared.familyPrices.safeParse(wrong).success).toBe(false);
  });

  test("the family choices are Show Lines, One Total and One Price; One Total by default", () => {
    expect(shared.FAMILY_MODES).toEqual(["LINES", "TOTAL", "PRICE"]);
    expect(shared.DEFAULT_FAMILY_MODE).toBe("TOTAL");
    expect(shared.familyBilling.safeParse({ FREIGHT: "LINES", "custom:handling": "PRICE" }).success).toBe(true);
    expect(shared.familyBilling.safeParse({ FREIGHT: "ALL" }).success).toBe(false);
  });
});

describe("typed lists print as typed", () => {
  test.each([
    ["- a\n- b", "<ul><li>a</li><li>b</li></ul>"],
    ["* a\n• b", "<ul><li>a</li><li>b</li></ul>"],
    ["1. a\n2. b", "<ol><li>a</li><li>b</li></ol>"],
    ["3) a\n4) b", '<ol start="3"><li>a</li><li>b</li></ol>'],
    ["a. one\nb. two", '<ol type="a"><li>one</li><li>two</li></ol>'],
    ["- a\n  1. sub\n- b", "<ul><li>a<ol><li>sub</li></ol></li><li>b</li></ul>"],
    ["Hello\nworld\n\nNext", "<p>Hello<br>world</p><p>Next</p>"],
    ["Intro\n- a", "<p>Intro</p><ul><li>a</li></ul>"],
  ])("%j", (text, html) => {
    expect(listHtml(text)).toBe(html);
  });

  test("empty is nothing, and nothing typed becomes markup", () => {
    expect(listHtml("  \n ")).toBe("");
    expect(listHtml(null)).toBe("");
    expect(listHtml("- <b>x</b> & y")).toBe("<ul><li>&lt;b&gt;x&lt;/b&gt; &amp; y</li></ul>");
  });

  test("a class for the document's styles", () => {
    expect(listHtml("- a", { cls: "q-p" })).toBe('<ul class="q-p"><li>a</li></ul>');
  });
});

describe("the send subject names the quotation", () => {
  test("the number joins the subject once", () => {
    expect(subjectWithNumber("Quotation for Prospect SARL", "SLAS-QT-2026-0004")).toBe("Quotation for Prospect SARL (SLAS-QT-2026-0004)");
    expect(subjectWithNumber("Quotation SLAS-QT-2026-0004 for Prospect SARL", "SLAS-QT-2026-0004")).toBe("Quotation SLAS-QT-2026-0004 for Prospect SARL");
    expect(subjectWithNumber("Quotation for X", null)).toBe("Quotation for X");
  });
});
