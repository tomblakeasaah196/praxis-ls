"use strict";

/**
 * The quotation worksheet's rules that live on the server and in shared
 * (owner, 17/12/2026):
 *
 *   · One Price: a price typed for a family is spread over its service lines
 *     by what each costs us; disbursements keep their price; the family adds
 *     up to the price typed, to the franc.
 *   · Notes and Terms: bullets print as bullets, numbering as numbers (E2E-12).
 *   · The send subject names the quotation's number (E2E-25).
 */
const { quotation: shared } = require("@praxis/shared");
const { listHtml } = require("../../src/services/documents/templates/list-text");
const { subjectWithNumber } = require("../../src/modules/commercial/quotation/quotation.send");

const { lineMoney } = require("@praxis/shared");

/** In francs (E2E-83): what the lines print, added up. */
const total = (lines, prices) => lines.reduce((a, l, i) => a + lineMoney.lineAmount({ ...l, unit_price: prices[i] }, 0), 0);
const spread = (lines, price) => shared.spreadFamilyPrice(lines, price, 0);

describe("One Price spreads over the service lines", () => {
  const lines = [
    { qty: 1, unit_price: 100000, unit_cost: 100000 },
    { qty: 2, unit_price: 50000, unit_cost: 50000 },
    { qty: 1, unit_price: 320000, unit_cost: 320000, is_disbursement: true },
  ];

  test("by cost, disbursements untouched, adding up to the price typed", () => {
    const prices = spread(lines, 720000);
    expect(prices[2]).toBe(320000);
    expect(total(lines, prices)).toBe(720000);
    // 400 000 left for services, shared 100 000 : 100 000 of cost.
    expect(prices[0]).toBe(200000);
    expect(prices[1]).toBe(100000);
  });

  test("an awkward price: what the lines print still adds up to the price typed, to the franc", () => {
    const three = [{ qty: 3, unit_price: 0, unit_cost: 1 }, { qty: 1, unit_price: 0, unit_cost: 1 }, { qty: 7, unit_price: 0, unit_cost: 1 }];
    expect(total(three, spread(three, 1000001))).toBe(1000001);
  });

  test("no cost known: by current price, else equally", () => {
    expect(spread([{ qty: 1, unit_price: 30 }, { qty: 1, unit_price: 10 }], 80)).toEqual([60, 20]);
    expect(spread([{ qty: 1, unit_price: 0 }, { qty: 1, unit_price: 0 }], 80)).toEqual([40, 40]);
  });

  test("refuses a price below the disbursements, or a family of disbursements only", () => {
    expect(spread(lines, 300000)).toBeNull();
    expect(spread([lines[2]], 400000)).toBeNull();
    expect(spread(lines, -1)).toBeNull();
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
