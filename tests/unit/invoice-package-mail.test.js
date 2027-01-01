"use strict";

/** What the email of an invoice and its supporting bills says (BIL-05), in both languages. */

const mail = require("../../src/modules/finance/invoice_package/invoice_package.mail");

const invoice = { number: "FA-2026-0012", total: 728875, currency: "XAF", due_on: "2027-01-27", file_ref: "SLI-2026-0042" };
const flat = (v) => v.replace(/[\u00a0\u202f]/g, " ");
const said = (over) => {
  const m = mail.covering({ invoice, documents: 4, language: "en", ...over });
  return { ...m, text: flat([...m.lead, ...m.notes].join("\n")), of: Object.fromEntries(m.facts.map((f) => [f.label, flat(f.value)])) };
};

test("attached: says so, how to read it, and what lets the client recognise it", () => {
  const m = said();
  expect(m.heading).toBe("Invoice FA-2026-0012");
  expect(m.text).toContain("Please find attached our invoice and its supporting bills, in a single PDF file.");
  expect(m.text).toContain("one page shows for each charge we paid for you");
  expect(m.of).toEqual({ File: "SLI-2026-0042", "Invoice total": "728,875 XAF", "Due by": "27/01/2027", "Supporting bills": "4" });
  expect(m.action).toBeUndefined();
});

test("the same in French", () => {
  const m = said({ language: "fr" });
  expect(m.heading).toBe("Facture FA-2026-0012");
  expect(m.text).toContain("Veuillez trouver ci-joint notre facture, accompagnée de ses justificatifs, dans un seul fichier PDF.");
  expect(m.of).toMatchObject({ Dossier: "SLI-2026-0042", "Total de la facture": "728 875 XAF", "À régler avant le": "27/01/2027", Justificatifs: "4" });
});

test("an invoice with no bill speaks of none", () => {
  const m = said({ documents: 0 });
  expect(m.text).toContain("Please find attached our invoice.");
  expect(JSON.stringify(m)).not.toMatch(/supporting bill/i);
});

test("too heavy to attach: a button, the link in full, and until when it works", () => {
  const link = { url: "https://tenant.test/s/abc", until: "2027-02-26" };
  const m = said({ link, portal: "https://tenant.test/portal/billing" });
  expect(m.action).toEqual({ href: link.url, label: "Download the File" });
  expect(m.linkIntro).toBeTruthy();
  expect(m.text).toContain("to download with the button below");
  expect(m.text).toContain("in your client portal");
  expect(m.of["Link valid until"]).toBe("26/02/2027");
  // What the sender typed never leaves the button without its sentence.
  expect(said({ link, message: "Dear Awa,\n\nAs agreed." }).text).toContain("to download with the button below");
});

test("the sender's own words stand in place of ours, with one greeting", () => {
  const m = said({ message: "Dear Awa,\n\nHere is the invoice we spoke about." });
  expect(m.lead[0]).toBe("Dear Awa,\n\nHere is the invoice we spoke about.");
  expect(m.text).not.toContain("Dear Sir or Madam");
  expect(m.text).not.toContain("Please find attached");
});

test("no dash a client would read", () => {
  for (const language of ["en", "fr"]) expect(JSON.stringify(said({ language, link: { url: "https://t.test/s/a", until: null }, portal: "https://t.test/p" }))).not.toMatch(/—|–|--/);
});
