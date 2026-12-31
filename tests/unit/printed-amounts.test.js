"use strict";
/**
 * A paper adds up as it is read (review of 25/12/2026).
 *
 * The invoice that showed the fault: five families paid for the client, two of
 * them with half a franc. Each was printed to the nearest franc, so the rows
 * came to 4,965,988 and the page said 4,965,987. An amount has been whole since
 * 15810; this is about every paper of a record written before, and it adds up
 * the printed page itself, not the data behind it.
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const canonical = require("../../src/services/signatures/canonical");
const { partsOf, rowsReaching } = require("../../src/services/documents/templates/printed-amounts");
const { readPaper, addedUp } = require("../helpers/printed-paper");

const ENTITY = { legal_name: "Tenant SARL", address: "Douala", niu: "M0" };
const cfg = (language, over = {}) => ({ ...kit.defaults(), language, ...over });
const FAMILIES = ["CUSTOMS", "DUTIES", "PORT", "TRANSPORT", "DOCUMENTS", "FEES"].map((code, i) => ({
  client_heading_code: code, client_heading_en: `Family ${code}`, client_heading_fr: `Famille ${code}`, client_heading_sort: i * 10,
}));
const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (list) => cents(list.reduce((n, v) => n + v, 0));

const paid = (label, qty, amount, family) => ({ label, qty, unit: cents(amount / qty), amount, tax: 19.25, tax_rate: null, is_disbursement: true, ...FAMILIES[family] });
const ours = (label, qty, amount, rate, family) => ({ label, qty, unit: cents(amount / qty), amount, tax: 19.25, tax_rate: rate, is_disbursement: false, ...FAMILIES[family] });

/** The lines of the invoice above, as they were recorded. */
const RECORDED = [
  paid("Customs clearance", 1, 149062.5, 0), paid("Duties", 1, 2802375, 1), paid("Documentation", 1, 53662.5, 4),
  ours("File opening", 1, 90000, 19.25, 5), paid("Haulage", 1, 453150, 3), paid("Port charges, 20ft", 3, 345228.75, 2),
  paid("Port charges, 40ft", 2, 338670, 2), paid("Handling, 20ft", 3, 424828.13, 2), paid("Handling, 40ft", 2, 399010.5, 2),
];

/** Totals as they were worked out then: on the whole document, to the cent. */
function totalsOf(lines) {
  const services = sum(lines.filter((l) => !l.is_disbursement).map((l) => l.amount));
  const passed = sum(lines.filter((l) => l.is_disbursement).map((l) => l.amount));
  const vat = sum(lines.filter((l) => !l.is_disbursement).map((l) => (l.amount * (l.tax_rate || 0)) / 100));
  return { service_ht: services, disbursement_total: passed, vat_total: vat, total_ttc: sum([services, passed, vat]) };
}

/** A paper of ours or of a supplier has no charge "paid for the client". */
const plain = (lines) => lines.map(({ is_disbursement: _kind, ...l }, i) => ({ ...l, tax_rate: i % 2 ? 0 : 19.25, ...FAMILIES[0] }));

/** The same lines as each priced paper carries them. */
const PAPERS = {
  FINAL_INVOICE: (lines) => ({ lines, totals: totalsOf(lines) }),
  CREDIT_NOTE: (lines) => ({ lines, totals: totalsOf(lines) }),
  QUOTATION: (lines, i) => {
    const t = totalsOf(lines);
    // Some families line by line, some as one price.
    const family_billing = Object.fromEntries(FAMILIES.map((f, n) => [f.client_heading_code, (n + i) % 2 ? "LINES" : "TOTAL"]));
    return { lines, family_billing, totals: { service_ht: cents(t.service_ht + t.disbursement_total), vat_total: t.vat_total, total_ttc: t.total_ttc } };
  },
  PURCHASE_ORDER: (lines) => ({ lines: plain(lines), totals: totalsOf(plain(lines)), air_rate: 0, adv_paid: 0 }),
  SUPPLIER_INVOICE: (lines) => ({ lines: plain(lines), totals: totalsOf(plain(lines)) }),
  // Signed before 16640, when our VAT was counted, and since.
  COSTING: (lines, i) => {
    const old = i % 2 === 1;
    const list = lines.map((l) => ({ ...l, tax: l.is_disbursement ? null : l.tax_rate, upstream_vat: l.is_disbursement ? cents(l.amount * 0.1925) : null }));
    const vat = sum(list.map((l) => (l.is_disbursement ? l.upstream_vat : old ? (l.amount * (l.tax || 0)) / 100 : 0)));
    const ht = sum(list.map((l) => l.amount));
    const upstream = sum(list.map((l) => l.upstream_vat || 0));
    return { lines: list, with_our_vat: old, totals: { total_ht: ht, disbursement_total: sum(list.filter((l) => l.is_disbursement).map((l) => l.amount)), vat_total: vat, upstream_vat_total: upstream, total_ttc: sum([ht, vat]) } };
  },
};
const page = (docType, language, over, settings) => {
  const { sampleData, build } = registry.get(docType);
  const data = { ...sampleData, advance_received: 0, ...over };
  return readPaper(build({ ...data, amount_in_words: data.totals.net_payable ?? data.totals.total_ttc }, cfg(language, settings), ENTITY, null));
};

/** Papers written before amounts were whole, the same ones on every run. */
function recorded(seed) {
  let s = seed * 7919 + 17;
  const next = (n) => { s = (s * 48271) % 2147483647; return s % n; };
  return Array.from({ length: 1 + next(11) }, (_, i) => {
    const qty = 1 + next(4);
    const amount = (1000 + next(90000000)) / 100;
    return next(3) ? paid(`Charge ${i}`, qty, amount, next(6)) : ours(`Fee ${i}`, qty, amount, [19.25, 0, null][next(3)], next(6));
  });
}

test.each(["en", "fr"])("the invoice that was a franc short adds up: one row moved, and its total is still what was billed (%s)", (language) => {
  const paper = page("FINAL_INVOICE", language, PAPERS.FINAL_INVOICE(RECORDED));
  expect(paper.total).toBe(5073312);
  expect(paper.parts.map(([, amount]) => amount)).toEqual([90000, 17325, 4965987]);
  expect(paper.rows.map((r) => r.amount)).toEqual([149062, 2802375, 1507737, 453150, 53663, 90000]);
  expect(addedUp(paper)).toEqual({ rows: 5073312, parts: 5073312 });
  expect(paper.text.includes(kit.words(5073312, language, 0))).toBe(true);
});

describe.each(Object.keys(PAPERS))("%s", (docType) => {
  test.each(["en", "fr"])("whatever was recorded, its lines and its parts add up to its total (%s)", (language) => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const over = PAPERS[docType](recorded(seed), seed);
      const paper = page(docType, language, over);
      const total = Math.round(over.totals.total_ttc);
      expect([seed, paper.rows.length > 0, paper.total, addedUp(paper)]).toEqual([seed, true, total, { rows: total, parts: total }]);
    }
  });

  test("one of a charge costs what its line comes to", () => {
    for (const row of page(docType, "en", PAPERS[docType](RECORDED, 1)).rows.filter((r) => r.qty === 1 && r.unit !== null)) {
      expect([row.label, row.unit]).toEqual([row.label, row.amount]);
    }
  });

  test("a total its lines do not explain is not hidden in them", () => {
    const over = PAPERS[docType]([paid("Duties", 1, 40000, 1), ours("Agency", 1, 10000, 19.25, 5)], 1);
    const paper = page(docType, "en", { ...over, totals: { ...over.totals, total_ttc: over.totals.total_ttc + 5000 } });
    expect(paper.rows.map((r) => r.amount).sort((a, b) => a - b)).toEqual([10000, 40000]);
    expect(paper.total - addedUp(paper).rows).toBe(5000);
  });
});

test("euros keep their cents, and add up in cents", () => {
  const lines = [paid("Freight", 1, 1234.56, 3), ours("Agency", 3, 100.01, 19.25, 5), ours("Permit", 1, 33.33, 19.25, 5)];
  const paper = page("FINAL_INVOICE", "en", { ...PAPERS.FINAL_INVOICE(lines), currency: "EUR" });
  expect([paper.total, addedUp(paper)]).toEqual([1393.57, { rows: 1393.57, parts: 1393.57 }]);
});

test("the total, the advance and what is left make one subtraction", () => {
  const lines = [ours("Agency", 1, 1000.4, 0, 5)];
  const { total, after } = page("FINAL_INVOICE", "en", { ...PAPERS.FINAL_INVOICE(lines), advance_received: 500.6 });
  expect([total, ...after]).toEqual([1000, ["Advance Received (XAF)", -501], ["Left to Pay (XAF)", 499]]);
  // The email that carries it says the same three.
  const { body } = registry.emailCopy("FINAL_INVOICE", { ...PAPERS.FINAL_INVOICE(lines), advance_received: 500.6, currency: "XAF" }, { language: "en", entity: ENTITY });
  expect([...body.replace(/\s/g, " ").matchAll(/([\d ]*\d) XAF/g)].map((m) => m[1].trim())).toEqual(["1 000", "501", "499"]);
});

// What we withhold and what we paid before come off what we owe a supplier.
const OWED = {
  SUPPLIER_INVOICE: (t) => ({ wht_total: cents(t.service_ht * 0.022) }),
  PURCHASE_ORDER: (t) => ({ withholding: cents(t.service_ht * 0.022), advance: cents(t.total_ttc * 0.3 + 0.37) }),
};
describe.each(Object.keys(OWED))("%s, with something to take off its total", (docType) => {
  test.each(["en", "fr"])("the total less what comes off it is what is paid, and what the words say (%s)", (language) => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const over = PAPERS[docType](recorded(seed), seed);
      const { advance = 0, ...off } = OWED[docType](over.totals);
      const net = cents(over.totals.total_ttc - advance - sum(Object.values(off)));
      const { total, after, text } = page(docType, language, { ...over, air_rate: 2.2, adv_paid: advance, totals: { ...over.totals, ...off, net_payable: net } });
      const amounts = after.map(([, amount]) => amount);
      const left = amounts.pop();
      expect([seed, amounts.length > 0, amounts.reduce((n, v) => n + v, total), left]).toEqual([seed, true, Math.round(net), Math.round(net)]);
      expect([seed, text.includes(kit.words(left, language, 0))]).toEqual([seed, true]);
    }
  });
});

test("whole amounts print as they are", () => {
  const lines = [paid("Duties", 2, 40000, 1), ours("Agency", 3, 10001, 19.25, 5)];
  const { service_ht: services, disbursement_total: passedOn } = totalsOf(lines);
  const parts = partsOf(lines, { services, passedOn, vat: 1925, total: 51926 }, 0);
  expect(parts).toEqual({ services: 10001, passedOn: 40000, ht: 50001, vat: 1925, total: 51926 });
  expect(rowsReaching(lines, parts.ht, 0)).toEqual(lines);
});

test("a paper that has one total and no parts prints its lines as they are", () => {
  const lines = [{ label: "Paper", qty: 2, unit: 100, amount: 200 }, { label: "Ink", amount: 50 }];
  const parts = partsOf(lines, { total: 250 }, 0);
  expect(parts).toEqual({ services: null, passedOn: 0, ht: null, vat: null, total: 250 });
  expect(rowsReaching(lines, parts.ht, 0)).toEqual(lines);
  expect([partsOf(undefined, undefined, 0).total, rowsReaching(undefined, null, 0)]).toEqual([null, []]);
});

test("printing changes nothing on the record, nor on what a signature covers", () => {
  for (const docType of ["FINAL_INVOICE", "QUOTATION"]) {
    const data = { ...registry.get(docType).sampleData, ...PAPERS[docType](RECORDED, 1) };
    const [before, hash] = [JSON.stringify(data), canonical.hash(docType, data)];
    registry.get(docType).build(data, cfg("fr"), ENTITY, null);
    expect([JSON.stringify(data), canonical.hash(docType, data)]).toEqual([before, hash]);
  }
});
