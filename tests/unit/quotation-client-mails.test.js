/**
 * The emails a client reads: the quotation, the acknowledgement of a website
 * request, and the confirmation of an acceptance (E2E-16, E2E-25, E2E-47).
 *
 * The quotation used to leave as three bare lines and a link. A client now
 * reads who it is from, what it is for, the total and until when it holds, and
 * one button, in one language, and the plain-text half says the same.
 */
"use strict";

jest.mock("../../src/services/mail-brand", () => ({
  mailBrand: jest.fn(async () => ({ name: "Workspace", primary: "#0a7d55", onPrimary: "#ffffff", logo: "https://acme.test/logo.png" })),
  PRODUCT: { name: "Praxis LS" },
}));

const words = require("../../src/modules/commercial/quotation/quotation.mail");
const { systemMailHtml, systemMailText } = require("../../src/services/mail-layout");
const { moneyText } = require("../../src/shared/text/figures");

const NBSP = "\u00a0";
const QUOTE = {
  url: "https://acme.test/public/q/tok", number: "QUO-2026-0184",
  title: "Air freight import, Paris to Douala", total: 4284973, vat: 91273, currency: "XAF", validUntil: "2027-01-21",
};
const say = (mail) => systemMailText(mail);
const plain = (s) => s.replace(/\u00a0/g, " ");

describe("the acknowledgement of a website request", () => {
  const send = jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "m" });
  const db = (allowed) => ({
    query: async (sql) => {
      if (/live\.site_switches/.test(sql)) return { rows: [{ allowed_languages: allowed }] };
      if (/FROM quote_request WHERE/.test(sql) && /requester_language/.test(sql)) {
        return { rows: [{ quote_request_id: "r-1", public_ref: "QR-1", requester_email: "client@example.test", requester_language: "EN", intake_channel: "WEBSITE", entity_id: null }] };
      }
      return { rows: [] };
    },
  });
  beforeEach(() => send.mockClear());

  test("is in the language the page was read in, or in the only one the website is allowed (LAN-03)", async () => {
    const { acknowledgeRequest } = require("../../src/modules/commercial/quotation_public/client-mail");
    await acknowledgeRequest(db(["en", "fr"]), { quoteRequestId: "r-1" });
    await acknowledgeRequest(db(["fr"]), { quoteRequestId: "r-1" });
    expect(send.mock.calls.map(([, m]) => m.language)).toEqual(["en", "fr"]);
    expect(send.mock.calls[0][1].text).toContain("Dear Sir or Madam,");
    expect(send.mock.calls[1][1].text).toContain("Madame, Monsieur,");
  });
});

describe("an amount in a sentence", () => {
  test("reads as the reader's language writes it, with the currency's own decimals", () => {
    expect(plain(moneyText(4284973, "XAF", "en"))).toBe("4,284,973 XAF");
    expect(plain(moneyText(4284973, "XAF", "fr"))).toBe("4 284 973 XAF");
    expect(plain(moneyText(6500.5, "EUR", "en"))).toBe("6,500.50 EUR");
    expect(plain(moneyText("6500.5", "EUR", "FR"))).toBe("6 500,50 EUR");
    expect(moneyText(4284973, "XAF", "fr")).not.toMatch(/\u202f/);
  });

  test("no amount is no words, never a zero", () => {
    for (const none of [null, undefined, "", "abc"]) expect(moneyText(none)).toBe("");
    expect(plain(moneyText(0, "XAF"))).toBe("0 XAF");
  });
});

describe("the quotation's own email", () => {
  test("greets formally and says what it is for, the total, the validity and where to answer", () => {
    const mail = plain(say(words.covering({ ...QUOTE, language: "EN" })));
    for (const said of [
      "Quotation QUO-2026-0184", "Dear Sir or Madam,", "Please find below the quotation we have prepared for you.",
      "Subject: Air freight import, Paris to Douala", "Total: 4,284,973 XAF, VAT included", "Valid until: 21/01/2027",
      "View and Answer: https://acme.test/public/q/tok", "attached to this email as a PDF", "simply reply to this email",
    ]) expect(mail).toContain(said);
  });

  test("the same in French, and only French", () => {
    const mail = plain(say(words.covering({ ...QUOTE, language: "FR" })));
    for (const said of ["Devis QUO-2026-0184", "Madame, Monsieur,", "Veuillez trouver ci-dessous le devis que nous avons établi pour vous.", "Total : 4 284 973 XAF TTC", "Valable jusqu'au : 21/01/2027", "Consulter et répondre"]) expect(mail).toContain(said);
    expect(mail).not.toMatch(/Dear|Quotation|Valid until|reply/);
  });

  test("the window opens on the very words the email would say, and sent as they are they change nothing", () => {
    for (const language of ["EN", "FR"]) {
      const written = words.introduction(language);
      expect(words.covering({ ...QUOTE, language, message: written })).toEqual(words.covering({ ...QUOTE, language }));
    }
    expect(words.introduction("EN")).toBe("Dear Sir or Madam,\n\nPlease find below the quotation we have prepared for you.");
    expect(words.introduction("FR")).toBe("Madame, Monsieur,\n\nVeuillez trouver ci-dessous le devis que nous avons établi pour vous.");
  });

  test("the sender's own words replace ours, and a greeting is never said twice", () => {
    const typed = words.covering({ ...QUOTE, language: "EN", message: "Please find our offer.\nThe rate holds until Friday." });
    expect(typed.lead).toEqual(["Dear Sir or Madam,", "Please find our offer.\nThe rate holds until Friday."]);
    expect(words.covering({ ...QUOTE, language: "FR", message: "Bonjour Marie,\n\nVoici notre offre." }).lead).toEqual(["Bonjour Marie,", "Voici notre offre."]);
    expect(words.covering({ ...QUOTE, language: "EN", message: "Dear Ms Nguema, our offer is attached." }).lead).toHaveLength(1);
    // "Highlights" is not "Hi".
    expect(words.covering({ ...QUOTE, language: "EN", message: "Highlights of our offer below." }).lead).toHaveLength(2);
  });

  test("what is typed stays text, its line breaks included", () => {
    const html = systemMailHtml({ ...words.covering({ ...QUOTE, language: "EN", message: "Hello <b>Awa</b>\nsecond line" }), brand: "Acme" });
    expect(html).toContain("Hello &lt;b&gt;Awa&lt;/b&gt;<br>second line");
    expect(html).toContain('href="https://acme.test/public/q/tok"');
  });

  test("what is not known is left out: no subject, no VAT, no PDF", () => {
    const mail = say(words.covering({ ...QUOTE, language: "EN", title: "", vat: 0, validUntil: null, attached: false }));
    expect(plain(mail)).toContain("Total: 4,284,973 XAF\n");
    expect(mail).not.toMatch(/Subject|Valid until|PDF|null|undefined|VAT/);
  });

  test("without a subject, the request's service and route say what it is for", () => {
    expect(say(words.covering({ ...QUOTE, title: null, service: "Fret Aérien Import", from: "Paris", to: "Douala", language: "FR" }))).toContain("Fret Aérien Import, Paris → Douala");
  });
});

describe("the acknowledgement and the confirmation", () => {
  const ASKED = { reference: "SQ-2026-0042", company: "Acme Logistics", service: "Sea Freight Import", from: "Shanghai", to: "Douala", goods: "Spare parts", incoterm: "FOB", delivery: null };

  test("a website request is answered with what was asked, under its reference", () => {
    const en = words.acknowledged({ ...ASKED, language: "EN" });
    const fr = words.acknowledged({ ...ASKED, language: "FR" });
    expect(en.subject).toBe("Quotation request // SQ-2026-0042 // Received, thank you");
    expect(fr.subject).toBe("Demande de devis // SQ-2026-0042 // Bien reçue, merci");
    expect(say(en)).toMatch(/Reference: SQ-2026-0042[\s\S]*Route: Shanghai → Douala[\s\S]*Goods: Spare parts/);
    expect(say(en)).not.toMatch(/Delivery|Bonjour|Merci/);
    expect(say(fr)).not.toMatch(/Dear|Thank you/);
    expect(say(en)).toContain("We are reviewing it and will send you a quotation by email. If anything needs clarifying, we will contact you.");
    expect(say(fr)).toContain("Nous l'étudions et vous enverrons un devis par e-mail. Si nous avons besoin d'une précision, nous vous contacterons.");
  });

  test("an acceptance is confirmed with who signed, when, for how much, and what comes next", () => {
    const signed = { ...QUOTE, signedBy: "Marie Nguema", signedOn: "2026-12-22T15:00:00Z" };
    const en = words.accepted({ ...signed, language: "EN" });
    expect(en.subject).toBe("Quotation // QUO-2026-0184 // Accepted, thank you");
    expect(plain(say(en))).toMatch(/We have received your signed acceptance of quotation QUO-2026-0184\. The signed quotation is attached\.[\s\S]*Total: 4,284,973 XAF, VAT included\nSigned by: Marie Nguema, 22\/12\/2026[\s\S]*What happens next\n1\. /);
    // The PDF could not be made: the email still goes, and does not promise it.
    expect(say(words.accepted({ ...signed, language: "FR", attached: false }))).not.toMatch(/pièce jointe/);
  });

  test("no dash a client reads, in any of them", () => {
    for (const language of ["EN", "FR"]) {
      for (const m of [words.covering({ ...QUOTE, language }), words.acknowledged({ ...ASKED, language }), words.accepted({ ...QUOTE, language })]) {
        expect(`${m.subject || ""}\n${m.preheader}\n${say(m)}`).not.toMatch(/[\u2013\u2014]|--/);
      }
    }
  });
});

describe("whose mail it is", () => {
  test("the company on the document, in the tenant's colour and under its logo", async () => {
    const out = await words.dressed({}, words.covering({ ...QUOTE, language: "EN" }), { company: "Acme Cameroon SARL" });
    expect(out.html).toContain('alt="Acme Cameroon SARL"');
    expect(out.html).toContain('bgcolor="#0a7d55"');
    expect(out.html).not.toContain("Workspace");
    expect(out.text).toContain("Dear Sir or Madam,");
  });
});

test("French punctuation keeps its space, and the space never breaks a line", () => {
  expect(say(words.covering({ ...QUOTE, language: "FR" }))).toContain(`Total${NBSP}: `);
});
