"use strict";
/**
 * The deposit invoice as a client reads it (BIL-01, D10): what is asked, what it
 * pays for in the order the money covers it, where to pay, and once it is paid,
 * the payments received and nothing left to ask. It never names a VAT amount
 * before the money: an unpaid deposit owes none.
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { facts, fileName } = require("../../src/services/documents/templates/document-facts");
const { text, box, summary } = require("../helpers/printed-paper");

const ACCOUNT = { treasury_account_id: "a", is_primary: true, is_active: true, status: "ACTIVE", kind: "BANK", currency: "XAF", bank_name: "Example Bank", holder_name: "Tenant SARL", account_number: "10005" };
const ENTITY = { legal_name: "Tenant SARL", address: "Douala", niu: "M0", letterhead_row: {}, letterhead_sources: { treasuryAccounts: [ACCOUNT] } };
const tpl = registry.get("DEPOSIT_INVOICE");
const page = (language, over = {}) => tpl.build({ ...tpl.sampleData, ...over }, { ...kit.defaults(), language }, ENTITY, null);

const paid = (amount, over = {}) => ({ number: "PRO-1", received_on: "2026-07-10", amount, vat: 0, disbursement: 0, service: 0, ...over });
const covers = (over) => ({ covers: { disbursement: 320000, service: 180000, beyond: 0, counted: false, ...over } });

test.each([
  ["en", ["Disbursements (XAF)", "Services, VAT Included (XAF)", "Deposit Amount (XAF)"], "Bill To", "Payment Reference"],
  ["fr", ["Débours (XAF)", "Prestations, TVA comprise (XAF)", "Montant de l'acompte (XAF)"], "Facturé à", "Référence à rappeler"],
])("asked: the amount, what it pays for, and where to pay it (%s)", (language, words, to, reference) => {
  const html = page(language);
  expect(summary(html)).toEqual([[words[0], "320 000"], [words[1], "180 000"], [words[2], "500 000"]]);
  expect(box(html, to)).toBe(tpl.sampleData.party.name);
  expect(box(html, reference)).toBe("DI-2026-0007");
  expect(html).not.toContain('class="wm"');
});

test("in words: what is covered first, and when the VAT on the services is declared", () => {
  const said = (over) => text(page("en", over));
  const first = "The deposit covers the disbursements first, without VAT, then our services.";
  expect(said(covers())).toContain(`${first} The VAT on our services is on the final invoice.`);
  expect(said(covers({ counted: true }))).toContain(`${first} The VAT on our services is declared when the payment is received.`);
  const only = said({ covers: { disbursement: 500000, service: 0, beyond: 0, counted: true } });
  expect(only).toContain("The deposit covers disbursements, without VAT.");
  expect(only).not.toMatch(/declared|Services, VAT/);
  // Nobody could say what it covers: it says only what becomes of it.
  const bare = page("en", { covers: undefined });
  expect(summary(bare)).toEqual([["Deposit Amount (XAF)", "500 000"]]);
  expect(text(bare)).toContain("The deposit is deducted from the final invoice of the file.");
  expect(text(bare)).not.toMatch(/VAT/);
});

test("partly paid: what came, and what is left to pay into the same account", () => {
  const html = page("en", { payments: [paid(200000)] });
  expect(summary(html).slice(-2)).toEqual([["Received So Far (XAF)", "200 000"], ["Left to Pay (XAF)", "300 000"]]);
  expect(text(html)).toContain("PRO-1");
  expect(box(html, "Bank")).toBe("Example Bank");
  expect(html).not.toContain('class="wm"');
});

test.each([["en", "PAID"], ["fr", "PAYÉE"]])("paid: marked, with the VAT that was declared, and no account to pay into (%s)", (language, mark) => {
  const html = page(language, { ...covers({ counted: true }), payments: [paid(500000, { vat: 29057 })] });
  expect(html).toContain(`<div class="wm"><span>${mark}</span>`);
  expect(text(html)).toMatch(/29 057/);
  expect(text(html)).toMatch(/470 943/);
  expect(box(html, language === "en" ? "Bank" : "Banque")).toBeUndefined();
});

test("cancelled: marked, and nobody is asked to pay it", () => {
  const html = page("en", { cancelled: true });
  expect(html).toContain("<span>CANCELLED</span>");
  expect(box(html, "Bank")).toBeUndefined();
  expect(facts("DEPOSIT_INVOICE", { ...tpl.sampleData, cancelled: true }).map((f) => f.key)).not.toContain("owed");
});

test("its file name, its facts, and an email that asks for what is left or thanks for what came", () => {
  const data = { ...tpl.sampleData, party: { name: "Client SA" } };
  expect(fileName("DEPOSIT_INVOICE", data, "fr")).toBe("Facture d'acompte DI-2026-0007, Client SA.pdf");
  const said = (over) => Object.fromEntries(facts("DEPOSIT_INVOICE", { ...data, ...over }).map((f) => [f.key, f.value]));
  expect(said()).toMatchObject({ client: "Client SA", amount: 500000, owed: 500000 });
  expect(said({ payments: [paid(500000)] })).toMatchObject({ amount: 500000, paid: 500000 });
  const mail = (over) => registry.emailCopy("DEPOSIT_INVOICE", { ...data, ...over }, { language: "en", entity: ENTITY }).body.replace(/[\u00a0\u202f]/g, " ");
  expect(mail()).toMatch(/The amount to pay is 500 000/);
  expect(mail()).not.toMatch(/Thank you/);
  expect(mail({ payments: [paid(500000)] })).toMatch(/Thank you for your payment of 500 000/);
  expect(mail({ payments: [paid(500000)] })).not.toMatch(/amount to pay/);
});
