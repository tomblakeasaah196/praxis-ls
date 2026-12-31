"use strict";
/**
 * The quotation, printed as ONE document (owner, 17/12/2026: "No more Full
 * Proposal. We have just the commercial terms"; E2E-11, E2E-12).
 *
 *   1. The price table, family by family: a family set to Show Lines prints
 *      its lines; One Total and One Price print one row (two when it mixes
 *      disbursements with fees). The rows always add up to the totals.
 *   2. Notes and Terms print as typed: bullets as bullets, numbers as numbers.
 *   3. No Full Proposal sections, whatever is stored.
 *   4. One language per sheet; dates day-first; no em dash a client reads.
 *   5. One page, signed or not, in English and in French (owner, 22/12/2026):
 *      the seven-line quotation of that day's test, with its notes, its terms
 *      and both stamps, fits at a readable size.
 *   6. What a client reads: the service's name and never the word for how we
 *      book it (E2E-49); a contact who follows the client, never the account
 *      that made the paper
 *      (E2E-48).
 */
const registry = require("../../src/services/documents/templates/registry");
const { summary, priceRows, text } = require("../helpers/printed-paper");
const sheet = require("../../src/services/documents/templates/sheet");
const doc = require("../../src/services/documents/templates/quotation-document");
const rules = require("../../src/modules/commercial/quotation/quotation.rules");

const entity = { legal_name: "Exemple Logistique SARL", address: "Douala", niu: "M0123" };
const cfg = (language) => ({ language, show: { signature: true } });

const record = (over = {}) => ({
  number: "DEV-2026-0042",
  date: "2026-11-03T10:00:00.000Z",
  valid_until: "2026-12-03",
  currency: "XAF",
  title: "Sea freight, Douala to N'Djamena",
  version: 2,
  party: { name: "Exemple Trading SARL", lines: ["NIU P0123"] },
  payment_terms_days: 30,
  lines: [
    { label: "Ocean freight 40ft", qty: 2, unit: 450000, tax: 19.25, tax_rate: 19.25, amount: 900000, client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret", client_heading_sort: 10 },
    { label: "Bunker surcharge", qty: 2, unit: 50000, tax: 19.25, tax_rate: 19.25, amount: 100000, client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret", client_heading_sort: 10 },
    { label: "Port handling", qty: 1, unit: 185500, tax: 19.25, tax_rate: 19.25, amount: 185500, client_heading_code: "PORT", client_heading_en: "Port", client_heading_fr: "Port", client_heading_sort: 20 },
    { label: "Customs duties (advance)", qty: 1, unit: 320000, tax: 19.25, tax_rate: null, amount: 320000, is_disbursement: true, client_heading_code: "CUSTOMS", client_heading_en: "Customs", client_heading_fr: "Douane", client_heading_sort: 5 },
  ],
  client_headings: [],
  totals: { service_ht: 1505500, vat_total: 228233.75, total_ttc: 1733733.75 },
  // Stored by a quotation from before 17/12/2026: never printed now.
  sections: [{ section_key: "needs", enabled: true, body_en: "Two boxes a month, cleared in Douala." }],
  notes: "Included:\n- port handling\n- one declaration\n  - in Douala\n\nNot included:\n1. demurrage\n2. inspection",
  terms: "Disbursements at cost.",
  family_billing: {},
  contact: { name: "Awa Ndiaye", email: "awa@example.com", phone: null },
  ...over,
});

/** What a reader sees: the markup without its stylesheets and comments. */
const visible = (h) => h.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ");
const html = (over = {}, language = "en") => registry.get("QUOTATION").build(record(over), cfg(language), entity, null);
const rowsOf = (over = {}, language = "en") => doc.priceRows(record(over), cfg(language));
const sum = (rows) => Math.round(rows.filter((r) => r.kind !== "family").reduce((a, r) => a + r.amount, 0) * 100) / 100;

describe("each family prints its way", () => {
  test("by default every family is one row, as before the worksheet", () => {
    const rows = rowsOf();
    expect(rows.every((r) => r.kind === "group")).toBe(true);
    expect(rows.find((r) => r.label === "Freight").amount).toBe(1000000);
    expect(sum(rows)).toBe(1505500);
  });

  test("Show Lines prints the family's name, then each line with its quantity and price", () => {
    const rows = rowsOf({ family_billing: { FREIGHT: "LINES" } });
    const at = rows.findIndex((r) => r.kind === "family" && r.label === "Freight");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(rows.slice(at + 1, at + 3).map((r) => [r.kind, r.label, r.qty, r.unit, r.amount])).toEqual([
      ["line", "Ocean freight 40ft", 2, 450000, 900000],
      ["line", "Bunker surcharge", 2, 50000, 100000],
    ]);
    // The rows still add up to the subtotal.
    expect(sum(rows)).toBe(1505500);
  });

  test("One Price prints one row, like One Total", () => {
    expect(rowsOf({ family_billing: { FREIGHT: "PRICE" } })).toEqual(rowsOf({ family_billing: { FREIGHT: "TOTAL" } }));
  });

  test("an unknown choice reads as One Total", () => {
    expect(rowsOf({ family_billing: { FREIGHT: "BANANA" } })).toEqual(rowsOf());
  });

  test("the families keep the document's order", () => {
    const rows = rowsOf({ family_order: ["PORT", "FREIGHT", "CUSTOMS"] });
    expect(rows.map((r) => r.label).filter((l) => ["Port", "Freight", "Customs"].some((f) => l.startsWith(f)))[0]).toMatch(/^Port/);
  });
});

describe("notes and terms print as typed (E2E-12)", () => {
  test("bullets print as a bullet list, nested; numbers as a numbered list", () => {
    const h = html();
    expect(h).toMatch(/<ul class="q-p"><li>port handling<\/li><li>one declaration<ul class="q-p"><li>in Douala<\/li><\/ul><\/li><\/ul>/);
    expect(h).toMatch(/<ol class="q-p"><li>demurrage<\/li><li>inspection<\/li><\/ol>/);
    expect(h).toContain("Disbursements at cost.");
    expect(h).toContain("30 days from invoice");
  });

  test("nothing typed becomes markup", () => {
    expect(html({ notes: "<script>x</script>" })).toContain("&lt;script&gt;x&lt;/script&gt;");
  });
});

describe("one document: no Full Proposal", () => {
  test("stored proposal sections never print", () => {
    const h = html();
    expect(h).not.toContain("Your Needs");
    expect(h).not.toContain("Two boxes a month");
    expect(h).toContain("Description");
    expect(h).toContain("Terms");
    expect(h).toContain("How to Accept");
  });

  test("the title is Quotation, Devis in French; a draft says Draft", () => {
    expect(html()).toContain("Quotation");
    expect(html({}, "fr")).toContain("Devis");
    expect(html({ number: null })).toContain("Draft");
    expect(html({ number: null }, "fr")).toContain("Brouillon");
  });
});

describe("one language per sheet", () => {
  test("French chrome in sentence case", () => {
    const h = html({}, "fr");
    expect(h).toContain("Conditions");
    expect(h).toContain("Pour accepter");
    expect(h).not.toContain("How to Accept");
  });

  test("a quotation offers its own language only; none (or a legacy BILINGUAL) reads as English", () => {
    expect(rules.languagesOf({ language: "BILINGUAL" })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: null })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: "FR" })).toEqual(["FR"]);
    expect(rules.pickLanguage({ language: "FR" }, "EN")).toBe("FR");
    expect(rules.pickLanguage({ language: "BILINGUAL" }, "fr")).toBe("EN");
  });
});

describe("what a client reads", () => {
  test.each(["en", "fr"])("%s: day-first dates, no em dash", (language) => {
    const h = html({ family_billing: { FREIGHT: "LINES" } }, language);
    expect(h).toContain("03/11/2026");
    expect(h).toContain("03/12/2026");
    expect(h).not.toMatch(/2026-11-03|2026-12-03/);
    expect(visible(h)).not.toContain("—");
  });

  test("the sample record renders, for the Document Studio", () => {
    const t = registry.get("QUOTATION");
    const h = t.build(t.sampleData, cfg("en"), entity, null);
    expect(h).toContain("Unit Price");
    expect(h).toContain("<ol");
    expect(visible(h)).not.toContain("—");
  });
});

/** The quotation of the 22/12/2026 test: seven lines, all shown, with real notes and terms. */
const L7 = [
  ["Air freight, 1,240 kg chargeable weight", "Fret aérien, 1 240 kg de poids taxable", "FREIGHT", 1240, 2650],
  ["Fuel and security surcharges", "Surcharges carburant et sûreté", "FREIGHT", 1240, 310],
  ["Terminal handling at Douala airport", "Manutention au terminal de l'aéroport de Douala", "PORT", 1, 185500],
  ["Storage, first five days", "Magasinage, cinq premiers jours", "PORT", 5, 24000],
  ["Import customs declaration", "Déclaration en douane à l'importation", "CUSTOMS", 1, 250000],
  ["Customs duties and taxes, at cost", "Droits et taxes de douane, au réel", "CUSTOMS", 1, 3480000],
  ["Delivery to the consignee's warehouse", "Livraison à l'entrepôt du destinataire", "DELIVERY", 1, 165000],
];
const HEADINGS = {
  FREIGHT: ["Freight & Carrier Charges", "Fret et frais du transporteur"],
  PORT: ["Port & Terminal Charges", "Frais portuaires et de terminal"],
  CUSTOMS: ["Customs Formalities", "Formalités douanières"],
  DELIVERY: ["Delivery & Transport", "Livraison et transport"],
};
const seven = (language, over = {}) => record({
  title: language === "fr" ? "Fret aérien import et dédouanement, Paris à Douala" : "Air freight import and clearance, Paris to Douala",
  party: { name: "Société Industrielle des Plantations du Littoral SA", lines: ["NIU P000000000000X", "RCCM RC/DLA/2019/B/0000", "Zone industrielle de Bassa, Douala"] },
  lines: L7.map(([en, fr, h, qty, unit], i) => ({
    label: language === "fr" ? fr : en, qty, unit, amount: qty * unit, tax: 19.25, tax_rate: h === "CUSTOMS" && i === 5 ? null : 19.25,
    is_disbursement: h === "CUSTOMS" && i === 5, client_heading_code: h, client_heading_en: HEADINGS[h][0], client_heading_fr: HEADINGS[h][1], client_heading_sort: i,
  })),
  family_billing: { FREIGHT: "LINES", PORT: "LINES", CUSTOMS: "LINES", DELIVERY: "LINES" },
  notes: "Prices include:\n- airport handling and the airway bill\n- one customs declaration\n- one delivery attempt in working hours\n\nNot included:\n1. storage after five days\n2. inspection fees asked by the authorities\n3. insurance, on request",
  terms: "Duties, taxes and third party charges are invoiced at cost, on receipts.\nRates are subject to space and to the carrier's surcharges on the day of departure.\nAny change in weight, volume or route is quoted again before we ship.\nClaims are received within seven days of delivery.",
  ...over,
});
const seal = (party, signerName) => ({ party, signerName, signerRole: "Managing Director", reason: "Approved", signedAt: "22/12/2026 11:00 (UTC+01:00)", contentHash: "a".repeat(64), verifyCode: "ABCD-EFGH-JKLM", qr: "data:image/png;base64,AAAA" });
const build = (data, language) => registry.get("QUOTATION").build(data, cfg(language), entity, null);
const sheets = (h) => h.split('<div class="sheet"').slice(1);
const size = (h) => Number([...h.matchAll(/--k:\s*([\d.]+)/g)].pop()[1]);

describe("what it is for (E2E-70)", () => {
  test("its subject: the title, or the service and route it answers", () => {
    const { subjectOf } = require("../../src/modules/commercial/quotation/quotation.mail");
    const { subjectInWords } = require("../../src/modules/operations/_shared/file-route");
    const asked = { service: "Air Freight Import", from: "Paris", to: "Douala" };
    // An email draws the route, the paper says it.
    expect(subjectOf({ title: null, ...asked })).toBe("Air Freight Import, Paris → Douala");
    expect(subjectInWords({ title: null, ...asked }, "en")).toBe("Air Freight Import, Paris to Douala");
    for (const say of [subjectOf, subjectInWords]) expect(say({ title: "Machines for the plant", ...asked })).toBe("Machines for the plant");
    const printed = build(seven("en", { title: null, subject: subjectInWords(asked, "en") }), "en");
    expect(printed).toContain("Air Freight Import, Paris to Douala");
    expect(build(seven("en", { title: null, subject: null }), "en")).not.toContain("Subject");
  });
});

describe("one page (owner, 22/12/2026)", () => {
  const stages = { draft: {}, "signed by us": { seals: [seal("INTERNAL", "Awa Ndiaye")] }, "signed by both": { seals: [seal("INTERNAL", "Awa Ndiaye"), seal("CLIENT", "Marie Nguema")] } };
  const cases = ["en", "fr"].flatMap((language) => Object.keys(stages).map((stage) => [language, stage]));
  test.each(cases)("seven lines, notes and terms, %s, %s", (language, stage) => {
    const h = build(seven(language, stages[stage]), language);
    expect(sheets(h)).toHaveLength(1);
    expect(h).toContain("Page 1 / 1");
    // Readable: never under the approved payslip's own size.
    expect(size(h)).toBeGreaterThanOrEqual(0.7);
  });

  test("each party's seal stands in its own box, and a box still to sign says what to write", () => {
    const h = build(seven("en", stages["signed by us"]), "en");
    const strip = h.slice(h.lastIndexOf('<div class="strip">'));
    const [ours, theirs] = strip.split('<div class="sb"').slice(1);
    expect(ours).toContain("For Exemple Logistique SARL");
    expect(ours).toContain("Awa NDIAYE");
    expect(theirs).toContain("For Société Industrielle des Plantations du Littoral SA");
    expect(theirs).toContain("Name, signature, date and stamp");
    expect(theirs).not.toContain("Awa NDIAYE");
  });

  test("a truly long one continues on clean pages, the total with its last rows", () => {
    const lines = Array.from({ length: 70 }, (_, i) => ({ ...seven("en").lines[i % 7], label: `Charge ${i + 1}` }));
    const pages = sheets(build(seven("en", { lines }), "en"));
    expect(pages.length).toBeGreaterThan(1);
    const withTotal = pages.find((p) => p.includes('class="s-sum"'));
    expect((withTotal.match(/Charge \d+</g) || []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the reading order and the figures", () => {
  test("prices, totals, notes, terms, how to accept, signatures (E2E-12)", () => {
    const h = build(seven("en"), "en");
    const order = ["Unit Price", 'class="s-sum"', "Prices include:", "Claims are received", "How to Accept", 'class="strip"'].map((x) => h.indexOf(x));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("the currency is in the headings and in each box, in the quotation's own, never on a line (QUO-3)", () => {
    const page = build(seven("en", { currency: "EUR" }), "en");
    const labels = summary(page).map(([label]) => label);
    expect(labels.map((label) => /[A-Za-z0-9%] \(EUR\)$/.test(label))).toEqual([true, true, true, true]);
    // The three boxes and the total, and the headings of four columns.
    expect(visible(page).match(/\bEUR\b/g)).toHaveLength(8);
    expect(visible(build(seven("en"), "en"))).toMatch(/3\D?286\D?000/);
  });

  test("the amounts beside the total stand level, whatever their labels take (QUO-2)", () => {
    const levels = (page) => [...page.slice(page.indexOf('class="s-sum"')).matchAll(/<div class="k"([^>]*)>/g)].map((m) => m[1]).slice(0, 3);
    expect(levels(build(seven("en"), "en"))).toEqual(["", "", ""]);
    // One label too long for its box, as "Paid on your behalf, no VAT" was: every box is given its two lines.
    const long = sheet.summary([["Services", "1"], ["VAT", "2"], ["Paid on your behalf by us and by our agents, no VAT", "3"]], { label: "Total", value: "6" });
    const [first, ...others] = levels(long.html({ width: 120, lang: "en" }));
    expect(first).toMatch(/min-height:[\d.]+em/);
    expect(others).toEqual([first, first]);
  });
});

/**
 * A family on one row says how many and at what price (QUO-1): the quantity
 * typed for it, else the one its lines all have, else one, at its total (owner,
 * 31/12/2026). Whatever it says, quantity times unit price is the amount.
 */
describe("a family on one row has a quantity and a unit price", () => {
  const priced = (over) => rowsOf(over).filter((r) => r.kind === "group").map((r) => [r.label, r.qty, r.unit, r.amount]);
  const customs = (qty, unit, amount = qty * unit) => ({ label: `Duties ${unit}`, qty, unit, tax: 19.25, tax_rate: 19.25, amount, client_heading_code: "CUSTOMS", client_heading_en: "Customs", client_heading_fr: "Douane", client_heading_sort: 1 });

  test("the one its lines share, and else one; never the containers of the shipment", () => {
    // Freight is two lines of two; port is a single service.
    for (const shipment of [undefined, { boxes: 0 }, { boxes: 4 }]) {
      expect(priced({ shipment })).toEqual([["Customs", 1, 320000, 320000], ["Freight", 2, 500000, 1000000], ["Port", 1, 185500, 185500]]);
    }
    // Employees by the head, a fee and a file by the one: they count different things.
    const mixed = [customs(5, 10000), customs(1, 300000), customs(1, 20000)];
    expect(priced({ lines: mixed, totals: { service_ht: 370000, vat_total: 71225, total_ttc: 441225 } })).toEqual([["Customs", 1, 370000, 370000]]);
  });

  test("the one typed for it, with the price typed or the total shared", () => {
    const [freight] = priced({ family_units: { FREIGHT: { qty: 4, unit_price: null } } }).slice(1);
    expect(freight).toEqual(["Freight", 4, 250000, 1000000]);
    // A price for one keeps two decimals: 3 x 333,333.33 is 1,000,000 in francs. In euros it is a cent short: one, at the total.
    expect(priced({ family_units: { FREIGHT: { qty: 3, unit_price: null } } })[1]).toEqual(["Freight", 3, 333333.33, 1000000]);
    expect(priced({ currency: "EUR", family_units: { FREIGHT: { qty: 3, unit_price: null } } })[1]).toEqual(["Freight", 1, 1000000, 1000000]);
    // A price typed before the total changed no longer says it.
    expect(priced({ family_units: { FREIGHT: { qty: 4, unit_price: 400000 } } })[1]).toEqual(["Freight", 4, 250000, 1000000]);
  });

  test("the page multiplies out, and each row is complete: before VAT, the VAT, and with it", () => {
    for (let qty = 1; qty < 13; qty += 1) {
      const rows = priceRows(html({ family_units: { FREIGHT: { qty }, PORT: { qty } }, family_billing: { CUSTOMS: "LINES" } }));
      for (const r of rows) {
        expect(Math.round(r.qty * r.unit)).toBe(r.amount);
        expect(r.ttc).toBe(r.amount + r.vat);
      }
    }
    expect(rowsOf({ family_units: { FREIGHT: { qty: 5 } }, family_billing: { FREIGHT: "LINES" } }).filter((r) => r.kind === "line").map((r) => [r.qty, r.unit])).toEqual([[2, 450000], [2, 50000]]);
  });
});

test.each([
  ["en", "To accept, choose what suits you: sign and return this quotation, send us your purchase order, or reply to our email."],
  ["fr", "Pour accepter, à votre convenance : retournez ce devis signé, envoyez-nous votre bon de commande, ou répondez à notre courriel."],
])("how to accept: any of the three ways, and no link on the paper (%s, QUO-6)", (language, words) => {
  expect(text(html({}, language))).toContain(words);
});

/**
 * The rows are plain (owner, 25/12/2026): nothing beside a name and no sentence
 * under the total says how a charge is billed. What was paid for the client is
 * one row of the total.
 */
test.each(["en", "fr"])("a charge paid for the client prints like any other row (%s)", (language) => {
  const [freight, , , duties] = record().lines;
  const inOneFamily = [freight, { ...duties, supplier_vat: 51681.42, client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret" }];
  for (const over of [{}, { family_billing: { CUSTOMS: "LINES" } }, { lines: inOneFamily }]) {
    const h = html({ ...over, terms: null }, language);
    expect(h).not.toContain('class="tag"');
    expect(visible(h)).not.toMatch(/at cost|coût réel/i);
  }
  expect(doc.priceRows(record({ lines: inOneFamily }), cfg(language)).map((r) => r.label)).toEqual([language === "fr" ? "Fret" : "Freight"]);
});

/**
 * Our services are our revenue and carry VAT; what we pay for the client is
 * neither. A quotation with both says each beside its total (QUO-02).
 */
describe("what the total is made of", () => {
  const made = (over = {}, language = "en") => doc.totalRows(record(over), cfg(language)).map((r) => [r.label[language], r.amount]);

  test("services, their VAT, and what is paid on the client's behalf, adding up to the total", () => {
    expect(made()).toEqual([["Services, taxed", 1185500], ["VAT 19.25%", 228234], ["Disbursement", 320000]]);
    expect(made({}, "fr").map(([label]) => label)).toEqual(["Prestations taxées", expect.stringMatching(/^TVA 19,25\s%$/), "Débours"]);
  });

  test("one kind alone needs no split: a subtotal, and its VAT when it has any", () => {
    const { lines } = record();
    const ours = lines.filter((l) => !l.is_disbursement);
    expect(made({ lines: ours, totals: { service_ht: 1185500, vat_total: 228208.75, total_ttc: 1413708.75 } })).toEqual([["Subtotal", 1185500], ["VAT 19.25%", 228209]]);
    expect(made({ lines: [lines[3]], totals: { service_ht: 320000, vat_total: 0, total_ttc: 320000 } })[0]).toEqual(["Subtotal", 320000]);
  });

  test("a service sold with no VAT is not called taxed: it stands apart", () => {
    const lines = record().lines.map((l, i) => (i === 0 ? { ...l, tax: null, tax_rate: 0 } : l));
    const free = lines[0].amount;
    expect(made({ lines, totals: { service_ht: 1505500, vat_total: 54958.75, total_ttc: 1560458.75 } })).toEqual([
      ["Services, taxed", 1185500 - free], ["Services, no VAT", free], ["VAT 19.25%", 54959], ["Disbursement", 320000],
    ]);
  });
});

describe("the names a client reads (E2E-49)", () => {
  const dictionary = { dictionary_label_en: "Air Freight (Client Account)", dictionary_label_fr: "Fret Aérien (Pour Compte Client)" };
  const named = (label, extra = {}) => record({ lines: [{ ...record().lines[0], label, ...extra }], family_billing: { FREIGHT: "LINES" } });
  const name = (data, language) => doc.priceRows(data, cfg(language)).find((r) => r.kind === "line").label;

  test("never the word for how we book the charge", () => {
    expect(name(named("Air Freight (Client Account)", dictionary), "en")).toBe("Air Freight");
    expect(name(named("Gate-Pass Fee — Client Account"), "en")).toBe("Gate-Pass Fee");
  });

  test("the dictionary's name follows the document's language, whichever one the line was saved with", () => {
    expect(name(named("Air Freight (Client Account)", dictionary), "fr")).toBe("Fret Aérien");
    expect(name(named("Fret Aérien (Pour Compte Client)", dictionary), "en")).toBe("Air Freight");
  });

  test("a charge priced per container says which one, in the document's language", () => {
    const container = { en: "20' Reefer", fr: "20' Frigo" };
    expect(name(named("Air Freight (Client Account)", { ...dictionary, container }), "en")).toBe("Air Freight, 20' Reefer");
    expect(name(named("Air Freight (Client Account)", { ...dictionary, container }), "fr")).toBe("Fret Aérien, 20' Frigo");
    // A name typed with the box in it is not told twice.
    expect(name(named("Port charges, 20' reefer", { container }), "en")).toBe("Port charges, 20' reefer");
  });

  test("a name typed for this client prints as typed, in either language", () => {
    expect(name(named("Paris to Douala, direct flight", dictionary), "fr")).toBe("Paris to Douala, direct flight");
  });
});

describe("who the client is told to call (E2E-48, QUO-4)", () => {
  const document = require("../../src/modules/commercial/quotation/quotation.document");
  const asked = [];
  const db = ({ company = {}, person = null }) => ({
    query: async (sql, params) => {
      asked.push(sql);
      if (/current_schema/.test(sql)) return { rows: [{ current_schema: "live", schema: "live" }] };
      if (/FROM \(SELECT 1\) one/.test(sql)) return { rows: [company] };
      if (/app_user u/.test(sql)) return { rows: person ? [person] : [] };
      return { rows: [], params };
    },
  });
  const q = { quotation_id: "q1", entity_id: "e1", quote_request_id: "r1", lead_id: "l1", sent_by: "maker", created_by: "maker" };
  const company = { people: ["u1", null, "u2"], company_name: "Demo Freight SARL", company_email: "contact@demo-freight.test", company_phone: "+237 600 000 001" };

  test("the person, on their work address and phone", async () => {
    const out = await document.contact(db({ company, person: { name: "Paul Ekambi", email: "paul@demo-freight.test", phone: "+237 600 000 002" } }), q);
    expect(out).toEqual({ name: "Paul Ekambi", email: "paul@demo-freight.test", phone: "+237 600 000 002" });
  });

  test("what the person does not have, the company answers for; the sign-in address is never read", async () => {
    asked.length = 0;
    const out = await document.contact(db({ company, person: { name: "Paul Ekambi", email: null, phone: null } }), q);
    expect(out).toEqual({ name: "Paul Ekambi", email: "contact@demo-freight.test", phone: "+237 600 000 001" });
    // Neither the login's own address or phone, nor the mailbox or signature somebody set up on it.
    expect(asked.join("\n")).not.toMatch(/\bu\.(email|phone|whatsapp)|email_connection|user_signature_profile/i);
  });

  test("nobody follows them: the sales contact of the company, never whoever made or sent it", async () => {
    const desk = { ...company, people: [null, null, null], desk_name: "Sales Desk", company_email: "sales@demo-freight.test" };
    const seen = [];
    const { query } = db({ company: desk, person: { name: "The Platform Account", email: "platform@demo-freight.test", phone: "1" } });
    expect(await document.contact({ query: (sql, params) => { seen.push(params); return query(sql, params); } }, q))
      .toEqual({ name: "Sales Desk", email: "sales@demo-freight.test", phone: "+237 600 000 001" });
    expect(JSON.stringify(seen)).not.toContain("maker");
  });

  test("nobody at all: the company; nothing at all: no contact block", async () => {
    expect(await document.contact(db({ company: { ...company, people: [] } }), q)).toEqual({ name: "Demo Freight SARL", email: "contact@demo-freight.test", phone: "+237 600 000 001" });
    expect(await document.contact(db({ company: {} }), q)).toBeNull();
  });
});

describe("a quotation prints in its own language, whoever asks (LNG-01)", () => {
  const template = require("../../src/modules/documents/template/template.service");
  const nothingSaved = { query: async () => ({ rows: [] }) };
  test.each([
    ["FR", "en", "fr"],
    ["EN", "fr", "en"],
    ["FR", null, "fr"],
  ])("saved in %s, asked in %s: %s", async (language, asked, prints) => {
    expect(await template.documentLanguage(nothingSaved, "QUOTATION", { entity_id: null, data: { language } }, asked)).toBe(prints);
  });
});
