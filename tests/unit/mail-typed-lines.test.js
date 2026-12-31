"use strict";

/**
 * What a person types in a Send window arrives as they typed it (MAI-39): an
 * empty line stays an empty line. It became a small gap, because every email
 * cut the words at the empty lines and drew the pieces as close paragraphs.
 *
 * And the box is not empty any more (DEL-14): it opens on the words the server
 * was going to write unseen, in the client's language.
 */

const { systemMailHtml, systemMailText, typedHtml, typedText } = require("../../src/services/mail-layout");
const quotation = require("../../src/modules/commercial/quotation/quotation.mail");
const paper = require("../../src/modules/operations/_shared/paper-mail");
const invoice = require("../../src/modules/finance/invoice_package/invoice_package.mail");
const request = require("../../src/modules/vault/compliance_flag/compliance_request.mail");

const TYPED = "Dear Peter,\r\n\r\nThe goods left Kribi.  \nThey arrive on Friday.\n\n\nRegards";
const CLEAN = "Dear Peter,\n\nThe goods left Kribi.\nThey arrive on Friday.\n\n\nRegards";
/** The email as lines a reader sees: an empty paragraph is an empty line. */
const seen = (html) => [...html.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].flatMap(([, p]) => p.split("<br>")).map((l) => (l === "&nbsp;" ? "" : l));

describe("an empty line typed stays an empty line", () => {
  test("in the words themselves: ends trimmed, everything between kept", () => {
    expect(typedText(`\n \n${TYPED}\n\n`)).toBe(CLEAN);
    expect(typedText(null)).toBe("");
    expect(seen(typedHtml(TYPED))).toEqual(CLEAN.split("\n"));
    expect(typedHtml("a\n\nb")).toBe('<p style="margin:0 0 0px">a</p><p style="margin:0 0 0px">&nbsp;</p><p style="margin:0 0 0px">b</p>');
  });

  test("and nobody's words become markup", () => {
    expect(typedHtml("<b>one</b>\n\n<script>")).not.toMatch(/<b>|<script>/);
  });

  test.each([
    ["the quotation", quotation.covering({ message: TYPED, url: "https://q.example.test", language: "EN" })],
    ["the delivery note", paper.covering({ docType: "DELIVERY_NOTE", data: { status: "ISSUED" }, language: "EN", message: TYPED })],
    ["the invoice", invoice.covering({ invoice: { number: "INV-1", total: 1, currency: "XAF" }, documents: 0, language: "EN", message: TYPED })],
  ])("in %s", (_what, mail) => {
    const lines = seen(systemMailHtml({ ...mail, brand: "Acme" }));
    const at = lines.indexOf("Dear Peter,");
    expect(lines.slice(at, at + 7)).toEqual(CLEAN.split("\n"));
    expect(systemMailText(mail)).toContain(CLEAN);
  });

  test("in the request for documents, and in its plain half", () => {
    const mail = request.requestEmail({ partyName: "A client", documents: ["Trade register"], language: "en", intro: TYPED });
    expect(seen(mail.html).slice(0, 7)).toEqual(CLEAN.split("\n"));
    expect(mail.text.startsWith(`${CLEAN}\n\n- Trade register`)).toBe(true);
  });
});

describe("the box opens on the words of the email", () => {
  test("the delivery note's, by what is left to do and in the client's language", () => {
    expect(paper.openingFor({ docType: "DELIVERY_NOTE", data: { status: "ISSUED" }, language: "EN" }))
      .toBe("Dear Sir or Madam,\n\nYour goods are on their way to you. Please find attached their delivery note.");
    expect(paper.openingFor({ docType: "DELIVERY_NOTE", data: { status: "DELIVERED", proof: "SIGNED" }, language: "FR" }))
      .toMatch(/^Madame, Monsieur,\n\nVos marchandises ont été livrées\./);
    expect(paper.openingFor({ docType: "TRANSIT_ORDER", data: { status: "DRAFT" }, language: "EN" })).toMatch(/It authorises us to declare your goods/);
  });

  test("the invoice's, with its bills when it has some", () => {
    expect(invoice.openingFor({ documents: 0, language: "EN" })).toBe("Dear Sir or Madam,\n\nPlease find attached our invoice.");
    expect(invoice.openingFor({ documents: 2, language: "FR" })).toMatch(/^Madame, Monsieur,\n\nVeuillez trouver ci-joint notre facture, accompagnée de ses justificatifs/);
  });

  test("sent as it opened, it is the email the server writes by itself", () => {
    const at = { docType: "DELIVERY_NOTE", data: { status: "ISSUED" }, language: "EN" };
    const flat = (lead) => lead.join("\n\n");
    expect(flat(paper.covering({ ...at, message: paper.openingFor(at) }).lead)).toBe(flat(paper.covering(at).lead));
  });
});
