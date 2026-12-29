"use strict";
/**
 * What the money papers say: to whom, for what, where to pay, and under their total.
 *
 *   · an invoice names who is billed as the tax code asks, the shipment, and the
 *     account to pay into, unless the company keeps it off its letterhead;
 *   · an invoice whose client had paid an advance says what was deducted and
 *     what is left to pay (INV-08), on the page and in the email that carries it;
 *   · an invoice and a credit note name their operations file and write their
 *     total in words, outside what a signature covers;
 *   · a receipt says what the money paid, and an advance is a receipt, not a proforma;
 *   · a supplier's bill comes from the supplier, to us, and reads in the order
 *     it is paid: with VAT, less the tax withheld, what they receive (INV-06);
 *   · nothing prints as "-0" (E2E-101).
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const canonical = require("../../src/services/signatures/canonical");
const { facts } = require("../../src/services/documents/templates/document-facts");
const { text, boxes, box, summary, priceRows } = require("../helpers/printed-paper");

const ENTITY = { legal_name: "Tenant SARL", address: "Douala", niu: "M0" };
const page = (docType, language, over = {}, { entity = ENTITY, cfg = {} } = {}) => {
  const tpl = registry.get(docType);
  return tpl.build({ ...tpl.sampleData, ...over }, { ...kit.defaults(), language, ...cfg }, entity, null);
};

const FEE = { label: "File Opening", qty: 1, unit: 269262, amount: 269262, tax: 19.25, tax_rate: 19.25 };
const BILLED = { lines: [FEE], totals: { service_ht: 269262, disbursement_total: 0, vat_total: 51833, total_ttc: 321095 } };

describe("never the word for how we book a charge (E2E-49, COST-1)", () => {
  // A charge now named "(Client Account)", loose and under a family made up from its name.
  const passedOn = { ...FEE, label: "Customs Clearance (Client Account)", dictionary_label_en: "Customs Clearance (Client Account)", dictionary_label_fr: "Frais de Dédouanement (pour compte client)", is_disbursement: true, tax: null, tax_rate: null };
  const billed = (heading) => ({ lines: [{ ...passedOn, client_heading: heading }], totals: { service_ht: 0, disbursement_total: 269262, vat_total: 0, total_ttc: 269262 } });

  test.each(["FINAL_INVOICE", "CREDIT_NOTE"])("%s", (paper) => {
    for (const language of ["en", "fr"]) {
      for (const heading of [null, "Customs Clearance (Client Account)", "Frais de Dédouanement (pour compte client)"]) {
        expect(text(page(paper, language, billed(heading)))).not.toMatch(/client account|compte client/i);
      }
    }
    expect(text(page(paper, "en", billed("Customs Clearance (Client Account)")))).toContain("Customs Clearance");
  });
});

describe("who is billed, for what, and where to pay", () => {
  // An invoice issued before the Shipment block: its header says what it is for.
  const FACTS = {
    shipment: null,
    party: { name: "Baobab Trading SARL", lines: ["NIU P0123456789A", "RCCM RC/DLA/2020/B/0001"] },
    party_address: { address: "12 rue des Palmiers, Douala", country: { fr: "Cameroun", en: "Cameroon" }, po_box: "1234" },
    subject: { fr: "Fret maritime import, Shanghai vers Douala", en: "Sea Freight Import, Shanghai to Douala" },
    transport_ref: "EXLU1234567", transport_ref_label: { fr: "Connaissement (BL)", en: "Bill of Lading" },
  };

  test.each([
    ["en", "Bill To", "12 rue des Palmiers, Douala, Cameroon · PO Box 1234", ["Subject", "Sea Freight Import, Shanghai to Douala"], ["Bill of Lading", "EXLU1234567"]],
    ["fr", "Facturé à", "12 rue des Palmiers, Douala, Cameroun · BP 1234", ["Objet", "Fret maritime import, Shanghai vers Douala"], ["Connaissement (BL)", "EXLU1234567"]],
  ])("the client's name, address and numbers, and the shipment (%s)", (language, heading, address, subject, transport) => {
    const html = page("FINAL_INVOICE", language, FACTS);
    expect(boxes(html).find((b) => b.label === heading)).toEqual({ label: heading, value: "Baobab Trading SARL", sub: `${address} NIU P0123456789A · RCCM RC/DLA/2020/B/0001` });
    for (const [label, value] of [subject, transport]) expect(box(html, label)).toBe(value);
  });

  const ACCOUNT = { treasury_account_id: "a", is_primary: true, is_active: true, status: "ACTIVE", kind: "BANK", currency: "XAF", bank_name: "Example Bank", holder_name: "Tenant SARL", account_number: "10005 00001 00000000000 00" };
  const company = (accounts, row = {}) => ({ entity: { ...ENTITY, letterhead_row: row, letterhead_sources: { treasuryAccounts: accounts } } });

  test("the company's account, with the reference to quote", () => {
    const html = page("FINAL_INVOICE", "en", {}, company([ACCOUNT]));
    expect(box(html, "Bank")).toBe("Example Bank");
    expect(box(html, "Account Number")).toBe("10005 00001 00000000000 00");
    expect(box(html, "Payment Reference")).toBe("FCT-2026-0001");
    expect(box(page("FINAL_INVOICE", "fr", {}, company([ACCOUNT])), "Référence à rappeler")).toBe("FCT-2026-0001");
  });

  test("no account when the letterhead or this document's settings switch it off, or when none can be paid into", () => {
    for (const where of [
      company([ACCOUNT], { show_bank_block: false }),
      { ...company([ACCOUNT]), cfg: { show: { ...kit.defaults().show, bank: false } } },
      company([{ ...ACCOUNT, is_active: false }]),
      company([{ ...ACCOUNT, kind: "CASH", is_primary: false }]),
    ]) expect(box(page("FINAL_INVOICE", "en", {}, where), "Account Number")).toBeUndefined();
    // A bank's name alone tells a client nothing: no block until the account has a number.
    expect(box(page("FINAL_INVOICE", "en", {}, company([{ ...ACCOUNT, account_number: null }])), "Bank")).toBeUndefined();
    expect(box(page("FINAL_INVOICE", "en", {}, company([{ ...ACCOUNT, account_number: null, iban: "CM21 0000 0000 0000" }])), "Bank")).toBe("Example Bank");
    // A credit note is money we owe: nobody pays into our account for it.
    expect(box(page("CREDIT_NOTE", "en", {}, company([ACCOUNT])), "Account Number")).toBeUndefined();
  });

  /* The invoice named the main account whatever its currency, and a closed one too. The client portal never did. */
  const EURO = { ...ACCOUNT, treasury_account_id: "e", is_primary: false, currency: "EUR", bank_name: "Euro Bank", account_number: "EUR-1", iban: "FR76 0000" };
  const bankOn = (docType, over, accounts) => box(page(docType, "en", over, company(accounts)), "Bank");

  test.each(["FINAL_INVOICE", "DUNNING_LETTER"])("%s: an open account in its own currency, never a closed one", (docType) => {
    expect(bankOn(docType, { currency: "XAF" }, [ACCOUNT, EURO])).toBe("Example Bank");
    expect(bankOn(docType, { currency: "EUR" }, [ACCOUNT, EURO])).toBe("Euro Bank");
    const closed = { ...ACCOUNT, is_active: false };
    const other = { ...ACCOUNT, treasury_account_id: "b", is_primary: false, bank_name: "Second Bank" };
    expect(bankOn(docType, { currency: "XAF" }, [closed, other])).toBe("Second Bank");
    expect(bankOn(docType, { currency: "XAF" }, [closed])).toBeUndefined();
  });

  test("an invoice already issued keeps the account it printed", () => {
    const now = [{ ...ACCOUNT, is_active: false }, { ...ACCOUNT, treasury_account_id: "b", bank_name: "New Bank" }];
    // With the account it kept, whatever became of the company's accounts since; or with none.
    expect(bankOn("FINAL_INVOICE", { pay_to: { account: { bank_name: "Bank of That Day", account_number: "1" } } }, now)).toBe("Bank of That Day");
    expect(bankOn("FINAL_INVOICE", { pay_to: { account: null } }, now)).toBeUndefined();
    // Issued before invoices kept it: read as it always was, the main account, closed or not.
    expect(bankOn("FINAL_INVOICE", { currency: "EUR", pay_to: { before: true } }, [{ ...ACCOUNT, is_active: false }, EURO])).toBe("Example Bank");
  });
});

describe("a receipt", () => {
  test.each([
    ["en", ["Applied to Invoices", "Left on Account", "Amount Received (XAF)"], "Amount Paid"],
    ["fr", ["Imputé aux factures", "Reste à imputer", "Montant reçu (XAF)"], "Montant versé"],
  ])("says which invoices the money pays, and what is left of it (%s)", (language, words, paidIn) => {
    const html = page("PAYMENT_RECEIPT", language, {
      amount: 700000, allocations: [{ label: "INV-1", amount: 321095 }, { label: "INV-2", amount: 200000 }], paid: { amount: 1067.14, currency: "EUR" },
    }, { cfg: { currencies: { XAF: { decimals: 0 }, EUR: { decimals: 2 } } } });
    expect(summary(html)).toEqual([[words[0], "521 095"], [words[1], "178 905"], [words[2], "700 000"]]);
    expect(box(html, paidIn)).toBe(`1 067${language === "fr" ? "," : "."}14 EUR`);
    expect(text(html)).toContain("INV-2");
  });

  test("a payment its invoices use up says it once, and only money in the books reads as paid", () => {
    expect(summary(page("PAYMENT_RECEIPT", "en"))).toEqual([["Amount Received (XAF)", "1 607 900"]]);
    expect(page("PAYMENT_RECEIPT", "en")).toContain('<div class="wm"><span>PAID</span>');
    expect(page("PAYMENT_RECEIPT", "fr")).toContain('<div class="wm"><span>PAYÉ</span>');
    expect(page("PAYMENT_RECEIPT", "en", { draft: true })).not.toContain('class="wm"');
  });

  test.each([["en", "Advance Receipt", "Received From"], ["fr", "Reçu d'avance", "Reçu de"]])("an advance is a receipt for money already paid, never a proforma (%s)", (language, title, from) => {
    const html = page("PROFORMA_ADVANCE", language);
    expect(text(html)).toContain(title);
    expect(text(html)).not.toMatch(/pro ?forma/i);
    expect(box(html, from)).toBe(registry.get("PROFORMA_ADVANCE").sampleData.party.name);
    expect(summary(html)).toEqual([[language === "en" ? "Advance Received (XAF)" : "Avance reçue (XAF)", "500 000"]]);
    expect(priceRows(html)).toEqual([]);
  });
});

describe("an invoice after an advance", () => {
  test.each([
    ["en", ["Advance Received (XAF)", "-50 000"], ["Left to Pay (XAF)", "271 095"]],
    ["fr", ["Avance reçue (XAF)", "-50 000"], ["Reste à payer (XAF)", "271 095"]],
  ])("says what was deducted and what is left, under the total (%s)", (language, taken, left) => {
    const all = summary(page("FINAL_INVOICE", language, { ...BILLED, advance_received: 50000 }));
    expect(all.slice(-3)).toEqual([[language === "en" ? "Total (XAF)" : "Total TTC (XAF)", "321 095"], taken, left]);
  });

  test("an advance that covers it all leaves 0, and no advance leaves no such row", () => {
    expect(summary(page("FINAL_INVOICE", "en", { ...BILLED, advance_received: 321095 })).pop()).toEqual(["Left to Pay (XAF)", "0"]);
    for (const none of [0, null, undefined]) {
      expect(summary(page("FINAL_INVOICE", "en", { ...BILLED, advance_received: none })).pop()).toEqual(["Total (XAF)", "321 095"]);
    }
  });

  test("the email that carries it says so too, and says nothing of an advance there was not", () => {
    const { sampleData } = registry.get("FINAL_INVOICE");
    const body = (language, advance) => text(registry.emailCopy("FINAL_INVOICE", { ...sampleData, ...BILLED, advance_received: advance }, { language, entity: ENTITY }).body);
    expect(body("en", 50000)).toContain("for 321 095 XAF, due on 26/08/2026. Your advance of 50 000 XAF is deducted, which leaves 271 095 XAF to pay.");
    expect(body("fr", 50000)).toContain("Votre avance de 50 000 XAF est déduite : il reste 271 095 XAF à payer.");
    expect(body("en", 0)).not.toMatch(/advance|\{|\[/);
  });

  test("the signed record does not move", () => {
    const { sampleData } = registry.get("FINAL_INVOICE");
    const hash = (advance) => canonical.hash("FINAL_INVOICE", { ...sampleData, ...BILLED, advance_received: advance });
    expect(hash(50000)).toBe(hash(undefined));
  });
});

/** The invoice took the money off in one figure and named no deposit: the client could not tell which were counted (BIL-02). */
describe("each deposit an invoice takes off", () => {
  const TWO = [{ number: "PRO-2026-0007", received_on: "2026-07-01", amount: 30000, vat: 0 }, { number: "PRO-2026-0009", received_on: "2026-07-15", amount: 20000, vat: 0 }];
  const drawn = (language, deposits, over = {}) => page("FINAL_INVOICE", language, { ...BILLED, advance_received: 50000, deposits, ...over });
  /** The list, a row an entry, as it is read. */
  const listed = (html) => {
    const block = html.split("<table").find((t) => /Deposit Number|Payment Number|Numéro d'acompte|Numéro du paiement/.test(t.replace(/&#39;/g, "'")));
    return block ? [...block.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, r]) => [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((m) => text(m[1]))) : null;
  };

  test("is listed with its number, its day and its amount, then the balance", () => {
    expect(listed(drawn("en", TWO))).toEqual([
      ["Deposit Number", "Received On", "Amount (XAF)"], ["PRO-2026-0007", "01/07/2026", "30 000"], ["PRO-2026-0009", "15/07/2026", "20 000"]]);
    expect(listed(drawn("fr", TWO))[0]).toEqual(["Numéro d'acompte", "Reçu le", "Montant (XAF)"]);
    expect(summary(drawn("en", TWO)).slice(-3)).toEqual([["Total (XAF)", "321 095"], ["Deposits Received (XAF)", "-50 000"], ["Left to Pay (XAF)", "271 095"]]);
    expect(summary(drawn("fr", TWO)).slice(-2)).toEqual([["Acomptes reçus (XAF)", "-50 000"], ["Reste à payer (XAF)", "271 095"]]);
  });

  test("says the VAT already declared on each, and the list adds up to what is taken off", () => {
    const html = drawn("en", [{ ...TWO[0], vat: 0 }, { ...TWO[1], vat: 3229 }], { advance_vat: 3229 });
    expect(listed(html)).toEqual([
      ["Deposit Number", "Received On", "Before VAT (XAF)", "VAT Already Declared (XAF)", "Amount (XAF)"],
      ["PRO-2026-0007", "01/07/2026", "30 000", "0", "30 000"], ["PRO-2026-0009", "15/07/2026", "16 771", "3 229", "20 000"]]);
    expect(summary(html).slice(-3)).toEqual([["Deposits Received Before VAT (XAF)", "-46 771"], ["VAT Already Declared (XAF)", "-3 229"], ["Left to Pay (XAF)", "271 095"]]);
  });

  // Money the client had paid on an invoice credited since is not a deposit (INV-54).
  test("says payments once one of them is a receipt, and a signed list of deposits does not move", () => {
    const mixed = [TWO[0], { ...TWO[1], kind: "RECEIPT", number: "REC-2026-0004" }];
    expect(listed(drawn("en", mixed))).toEqual([
      ["Payment Number", "Received On", "Amount (XAF)"], ["PRO-2026-0007", "01/07/2026", "30 000"], ["REC-2026-0004", "15/07/2026", "20 000"]]);
    expect(summary(drawn("en", mixed)).slice(-2)).toEqual([["Payments Received (XAF)", "-50 000"], ["Left to Pay (XAF)", "271 095"]]);
    expect(listed(drawn("fr", mixed))[0]).toEqual(["Numéro du paiement", "Reçu le", "Montant (XAF)"]);
    expect(summary(drawn("fr", mixed)).slice(-2)).toEqual([["Paiements reçus (XAF)", "-50 000"], ["Reste à payer (XAF)", "271 095"]]);
    expect(summary(drawn("en", mixed, { advance_vat: 0 })).slice(-2)[0][0]).toBe("Payments Received (XAF)");
    expect(drawn("en", TWO.map((r) => ({ ...r, kind: null })))).toBe(drawn("en", TWO));
  });

  test("an invoice posted before keeps its one line, and a list that does not add up is not printed", () => {
    const before = drawn("en", undefined);
    expect(listed(before)).toBeNull();
    expect(summary(before).slice(-2)).toEqual([["Advance Received (XAF)", "-50 000"], ["Left to Pay (XAF)", "271 095"]]);
    expect(drawn("en", [TWO[0]])).toBe(before);
  });
});

describe("the operations file, and the total in words", () => {
  const said = { file_ref: "DEMO-2026-0044", amount_in_words: 321095 };

  test.each([
    ["FINAL_INVOICE", "en", "File", "THREE HUNDRED TWENTY-ONE THOUSAND NINETY-FIVE CFA FRANCS"],
    ["FINAL_INVOICE", "fr", "Dossier", "Arrêtée la présente facture à la somme de TROIS CENT VINGT ET UN MILLE QUATRE-VINGT-QUINZE FRANCS CFA"],
    ["CREDIT_NOTE", "en", "File", "THREE HUNDRED TWENTY-ONE THOUSAND NINETY-FIVE CFA FRANCS"],
    ["CREDIT_NOTE", "fr", "Dossier", "Arrêté le présent avoir à la somme de TROIS CENT VINGT ET UN MILLE QUATRE-VINGT-QUINZE FRANCS CFA"],
  ])("%s (%s)", (docType, language, file, words) => {
    const html = page(docType, language, { ...BILLED, ...said });
    expect(box(html, file)).toBe("DEMO-2026-0044");
    expect(boxes(html).filter((b) => b.words).map((b) => b.words)).toEqual([words]);
  });

  test("what is written out is what was billed, not what an advance leaves to pay", () => {
    const paper = text(page("FINAL_INVOICE", "en", { ...BILLED, ...said, advance_received: 50000 })).toUpperCase();
    expect(paper).toContain("THREE HUNDRED TWENTY-ONE THOUSAND NINETY-FIVE");
    expect(paper).not.toContain("TWO HUNDRED SEVENTY-ONE THOUSAND NINETY-FIVE");
  });

  test("a paper with neither says neither, and no signed record moves", () => {
    const html = page("FINAL_INVOICE", "en", { ...BILLED, file_ref: null, amount_in_words: null });
    expect(box(html, "File")).toBeUndefined();
    expect(boxes(html).some((b) => b.words)).toBe(false);
    expect(text(html)).not.toMatch(/null|undefined/);
    const { sampleData } = registry.get("FINAL_INVOICE");
    const hash = (over) => canonical.hash("FINAL_INVOICE", { ...sampleData, ...BILLED, ...over });
    expect(hash(said)).toBe(hash({ file_ref: null, amount_in_words: null }));
  });

  test("the side panel names the file too, and the email's subject the invoice alone (LAN-04)", () => {
    const { sampleData } = registry.get("FINAL_INVOICE");
    const { subject } = registry.emailCopy("FINAL_INVOICE", { ...sampleData, ...BILLED, ...said }, { language: "en", entity: ENTITY });
    expect(subject).toBe("Invoice // FCT-2026-0001");
    for (const docType of ["FINAL_INVOICE", "CREDIT_NOTE"]) {
      expect(facts(docType, { ...registry.get(docType).sampleData, ...said })).toContainEqual({ key: "file", value: "DEMO-2026-0044", kind: "text" });
    }
  });
});

describe("a supplier's bill", () => {
  const BILL = {
    lines: [{ label: "Lift off", qty: 1, unit: 150000, amount: 150000, vat_amount: 28875 }],
    totals: { service_ht: 150000, vat_total: 28875, wht_total: 3300, total_ttc: 178875, net_payable: 175575 },
  };

  test.each([
    ["en", [["Subtotal (XAF)", "150 000"], ["VAT (XAF)", "28 875"], ["Total (XAF)", "178 875"], ["Tax Withheld (XAF)", "-3 300"], ["Amount to Pay (XAF)", "175 575"]]],
    ["fr", [["Total HT (XAF)", "150 000"], ["TVA (XAF)", "28 875"], ["Total TTC (XAF)", "178 875"], ["Retenue à la source (XAF)", "-3 300"], ["Net à payer (XAF)", "175 575"]]],
  ])("reads in the order it is paid (%s)", (language, expected) => {
    expect(summary(page("SUPPLIER_INVOICE", language, BILL))).toEqual(expected);
  });

  test("with nothing withheld it ends at its total", () => {
    const totals = { ...BILL.totals, wht_total: 0, net_payable: 178875 };
    expect(summary(page("SUPPLIER_INVOICE", "en", { ...BILL, totals })).map(([w]) => w)).toEqual(["Subtotal (XAF)", "VAT (XAF)", "Total (XAF)"]);
    expect(facts("SUPPLIER_INVOICE", { ...BILL, totals }).map((f) => f.key)).not.toContain("net_payable");
    expect(facts("SUPPLIER_INVOICE", BILL)).toContainEqual({ key: "net_payable", value: 175575, kind: "money", currency: "XAF" });
  });

  test.each([["en", "Supplier", "Billed To"], ["fr", "Fournisseur", "Facturé à"]])("comes from the supplier, to us (%s)", (language, from, to) => {
    const said = boxes(page("SUPPLIER_INVOICE", language, { ...BILL, party: { name: "Example Haulage SARL", lines: ["Kribi"] } }));
    expect(said[0]).toEqual({ label: from, value: "Example Haulage SARL", sub: "Kribi" });
    expect(said.find((b) => b.label === to).value).toBe("Tenant SARL");
  });

  test("each line shows the VAT it was entered with, not one worked out from a rate", () => {
    const lines = [{ ...BILL.lines[0], vat_amount: 28875, tax_rate: 19.25 }, { label: "Stamp", qty: 1, unit: 1000, amount: 1000, vat_amount: 0 }];
    const html = page("SUPPLIER_INVOICE", "en", { lines, totals: { ...BILL.totals, service_ht: 151000, total_ttc: 179875 } });
    expect(priceRows(html).map((r) => [r.label, r.vat])).toEqual([["Lift off", 28875], ["Stamp", 0]]);
  });
});

test.each(["en", "fr"])("a credit note of a charge without VAT prints 0, never -0 (%s)", (language) => {
  const over = { lines: [{ label: "Stamp Duty", qty: 1, unit: 20000, amount: 20000, tax: 0, tax_rate: null, is_disbursement: true }], totals: { service_ht: 0, disbursement_total: 20000, vat_total: 0, total_ttc: 20000 } };
  const html = page("CREDIT_NOTE", language, over);
  expect([...summary(html).map(([, amount]) => amount), ...priceRows(html).flatMap((r) => [r.vat, r.amount]).map(String)].filter((v) => v.startsWith("-"))).toEqual([]);
  expect(summary(html).pop()[1]).toBe("20 000");
});
