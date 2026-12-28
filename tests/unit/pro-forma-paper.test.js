"use strict";
/**
 * The pro forma (BIL-01): the accepted quotation as a paper to pay on. The same
 * lines, total and number, the account to pay into, the deposit asked for, and
 * the order it pays in: disbursements first, then services.
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { facts, fileName } = require("../../src/services/documents/templates/document-facts");
const { depositAsked } = require("@praxis/shared");
const { text, box, boxes, summary, priceRows, signers } = require("../helpers/printed-paper");

const account = (over) => ({ is_active: true, status: "ACTIVE", kind: "BANK", currency: "XAF", bank_name: "Example Bank", holder_name: "Tenant SARL", account_number: "ACC-1", created_at: "2026-01-01", ...over });
const ENTITY = { legal_name: "Tenant SARL", address: "Douala", letterhead_row: {}, letterhead_sources: { treasuryAccounts: [account({ is_primary: true }), account({ currency: "EUR", bank_name: "Euro Bank", account_number: "ACC-2" })] } };
const draw = (docType, language, over = {}) => {
  const tpl = registry.get(docType);
  return tpl.build({ ...tpl.sampleData, ...over }, { ...kit.defaults(), language }, ENTITY, null);
};

const LINES = [
  { label: "Customs Duties", qty: 1, unit_price: 8000000, unit: 8000000, amount: 8000000, is_disbursement: true, tax_rate: null, client_heading_code: "CUSTOMS", client_heading_en: "Customs Formalities", client_heading_fr: "Formalités Douanières", client_heading_sort: 10 },
  { label: "Clearance", qty: 1, unit_price: 2000000, unit: 2000000, amount: 2000000, is_disbursement: false, tax_rate: 19.25, client_heading_code: "FEES", client_heading_en: "Our Fees", client_heading_fr: "Nos honoraires", client_heading_sort: 20 },
];
const TOTALS = { service_ht: 10000000, vat_total: 385000, total_ttc: 10385000 };
const OFFER = { lines: LINES, totals: TOTALS, currency: "XAF", number: "QUO-2027-0007", family_billing: {}, exchange: null };
const deposit = (basis, value) => depositAsked.askedOn({ basis, value, total: TOTALS.total_ttc, lines: LINES }, 0);
const drawn = (language, basis, value, over = {}) => draw("PRO_FORMA", language, { ...OFFER, deposit: deposit(basis, value), ...over });

test("the lines, the total and the number are the quotation's", () => {
  for (const language of ["en", "fr"]) {
    const [quotation, proForma] = [draw("QUOTATION", language, OFFER), drawn(language, "PERCENT", 50)];
    expect(priceRows(proForma)).toEqual(priceRows(quotation));
    expect(priceRows(proForma)).toHaveLength(2);
    // What stands under the lines, up to the total, before the deposit.
    const under = summary(quotation);
    expect(summary(proForma).slice(0, under.length)).toEqual(under);
    expect(text(proForma)).toContain("QUO-2027-0007");
  }
  expect(text(drawn("en", "TOTAL"))).toContain("Pro Forma Invoice");
  expect(text(drawn("fr", "TOTAL"))).toContain("Facture pro forma");
});

const FIRST_EN = "Your payment covers the disbursements first, then our services.";
const FIRST_FR = "Votre paiement couvre d'abord les débours, puis nos prestations.";

test.each([
  ["en", "PERCENT", 50, "To Pay Now (XAF)", "5 192 500", "Left for the Final Invoice (XAF)", "5 192 500", `50% of the total. ${FIRST_EN}`],
  ["fr", "PERCENT", 50, "À payer maintenant (XAF)", "5 192 500", "Reste pour la facture finale (XAF)", "5 192 500", `50 % du total. ${FIRST_FR}`],
  ["en", "AMOUNT", 9000000, "To Pay Now (XAF)", "9 000 000", "Left for the Final Invoice (XAF)", "1 385 000", FIRST_EN],
  ["en", "DISBURSEMENTS", null, "To Pay Now (XAF)", "8 000 000", "Left for the Final Invoice (XAF)", "2 385 000", "All the disbursements. Our services are paid on the final invoice."],
  ["fr", "DISBURSEMENTS", null, "À payer maintenant (XAF)", "8 000 000", "Reste pour la facture finale (XAF)", "2 385 000", "Tous les débours. Nos prestations se paient sur la facture finale."],
  ["en", "TOTAL", null, "To Pay Now (XAF)", "10 385 000", null, null, `The full total. ${FIRST_EN}`],
])("%s: a deposit of %s %s", (language, basis, value, label, amount, rest, left, words) => {
  const html = drawn(language, basis, value);
  expect(boxes(html).find((b) => b.label === label)).toEqual({ label, value: amount, words });
  if (rest) expect(box(html, rest)).toBe(left);
  else expect(text(html)).not.toMatch(/Left for the Final/);
});

test("to be discussed: the paper says so and names no figure to pay", () => {
  for (const basis of ["TO_DISCUSS", null]) {
    const en = drawn("en", basis);
    expect(box(en, "Deposit")).toBe("To be discussed");
    expect(text(en)).not.toMatch(/To Pay Now/);
    expect(text(en)).toContain(FIRST_EN);
    expect(box(drawn("fr", basis), "Acompte")).toBe("À convenir");
  }
});

test("the order it pays in is said only where there are both", () => {
  for (const line of LINES) {
    const alone = { lines: [line], totals: { service_ht: line.amount, vat_total: 0, total_ttc: line.amount } };
    const asked = depositAsked.askedOn({ basis: "PERCENT", value: 50, total: line.amount, lines: [line] }, 0);
    expect(text(drawn("en", "PERCENT", 50, { ...alone, deposit: asked }))).not.toContain("disbursements first");
  }
});

test("where to pay: an open account in the pro forma's currency, with its number to quote", () => {
  expect(box(drawn("en", "PERCENT", 50), "Bank")).toBe("Example Bank");
  expect(box(drawn("en", "PERCENT", 50), "Payment Reference")).toBe("QUO-2027-0007");
  expect(box(drawn("en", "PERCENT", 50, { currency: "EUR", exchange: { rate: 655.957 } }), "Bank")).toBe("Euro Bank");
});

test("who pays, when, and one place for us to sign", () => {
  const html = drawn("en", "PERCENT", 50, { date: "2027-01-05", accepted_on: "2027-01-04", file_ref: "FILE-2027-0003" });
  expect(box(html, "Bill To")).toBe(registry.get("PRO_FORMA").sampleData.party.name);
  expect(box(html, "Date")).toBe("05/01/2027");
  expect(box(html, "Quotation Accepted On")).toBe("04/01/2027");
  expect(box(html, "File")).toBe("FILE-2027-0003");
  expect(signers(html)).toEqual(["For Tenant SARL"]);
  // It is accepted: nothing asks for a yes, and no date runs out.
  expect(text(html)).not.toMatch(/How to Accept|Valid until/i);
});

test("the file it is saved as, the facts beside it and the email that brings it", () => {
  const data = { ...OFFER, deposit: deposit("PERCENT", 50), date: "2027-01-05", party: { name: "Client SA" } };
  expect(fileName("PRO_FORMA", data, "en")).toBe("Pro forma invoice QUO-2027-0007, Client SA.pdf");
  expect(fileName("PRO_FORMA", data, "fr")).toBe("Facture pro forma QUO-2027-0007, Client SA.pdf");
  const said = Object.fromEntries(facts("PRO_FORMA", data).map((f) => [f.key, f.value]));
  expect(said).toMatchObject({ client: "Client SA", total: 10385000, deposit: 5192500 });
  const mail = (language, over) => registry.emailCopy("PRO_FORMA", { ...data, ...over }, { language, entity: ENTITY });
  expect(mail("en").subject).toBe("Pro forma invoice // QUO-2027-0007");
  expect(mail("fr").subject).toBe("Facture pro forma // QUO-2027-0007");
  expect(mail("en").body.replace(/[\u00a0\u202f]/g, " ")).toContain("The amount to pay now is 5 192 500 XAF.");
  // None agreed: the email asks for none.
  expect(mail("en", { deposit: deposit("TO_DISCUSS") }).body).not.toMatch(/to pay now/);
});
