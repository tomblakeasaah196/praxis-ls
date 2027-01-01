"use strict";

/**
 * The pure halves of the Compliance Flags redesign: a flag in words, the
 * request email in the party's language, which document an attachment most
 * likely is, and what a waiver covers. The SQL halves run against a real
 * schema in tests/integration/compliance-flag-actions.test.js.
 */

const labels = require("../../src/modules/vault/compliance_flag/compliance_flag.labels");
const mail = require("../../src/modules/vault/compliance_flag/compliance_request.mail");
const rules = require("../../src/modules/master/compliance/compliance.rules");
const { compliance } = require("@praxis/shared");

describe("a flag in words", () => {
  test("a missing document is titled by the document, with the problem beside it", () => {
    expect(labels.present({ rule_key: "party.doc_missing", message: "Missing Taxpayer Card (NIU)" })).toEqual(
      expect.objectContaining({ title: "Taxpayer Card (NIU)", problem: "Missing", action: "document", tab: "Documents" }),
    );
  });

  test("the type's own name wins over the message when it is known", () => {
    expect(labels.present({ rule_key: "party.doc_expired", message: "Old name expired" }, { documentName: "RCCM" }).title).toBe("RCCM");
  });

  test("an expiring document says when", () => {
    expect(labels.present({ rule_key: "party.doc_expiring", message: "RCCM expires in 12d" }).problem).toBe("Expires in 12 days");
    expect(labels.present({ rule_key: "party.doc_expiring", message: "RCCM expires in 1d" }).problem).toBe("Expires tomorrow");
    expect(labels.present({ rule_key: "party.doc_expiring", message: "RCCM expires in 0d" }).problem).toBe("Expires today");
  });

  test("a record flag is titled by its problem and opens the record", () => {
    expect(labels.present({ rule_key: "procurement.unmatched", message: "Posted supplier invoice without a matched GRN" })).toEqual(
      expect.objectContaining({ title: "Invoice without goods receipt", action: "record", area: "finance" }),
    );
  });

  test("no rule key reaches a title, for every rule in the catalogue", () => {
    for (const key of Object.keys(labels.RULES)) {
      expect(labels.present({ rule_key: key, message: "Missing X" }).title).not.toMatch(/\./);
    }
  });

  test("an unknown rule still reads as something to review", () => {
    expect(labels.present({ rule_key: "x.y", message: "Something" }).title).toBe("Needs review");
  });

  test("the worst severity decides a card's order", () => {
    expect(labels.worst(["WARN", "ESCALATED", "INFO"])).toBe("ESCALATED");
    expect(labels.rank("RED")).toBeGreaterThan(labels.rank("ESCALATED"));
  });
});

describe("the request email", () => {
  const documents = ["Business Licence / RCCM", "Taxpayer Card (NIU)"];

  test("in French for a French-speaking party, listing exactly the documents picked", () => {
    const e = mail.requestEmail({ partyName: "Goum SARL", documents, language: "fr" });
    expect(e.subject).toBe("Documents requis : Goum SARL");
    expect(e.text).toContain("- Business Licence / RCCM\n- Taxpayer Card (NIU)");
    expect(e.text).toContain("répondre à cet e-mail");
    expect(e.html).toContain("<li>Taxpayer Card (NIU)</li>");
  });

  test("mentions the portal only when someone at the client uses it", () => {
    expect(mail.requestEmail({ partyName: "A", documents, language: "en", portal: true }).text).toContain("client portal");
    expect(mail.requestEmail({ partyName: "A", documents, language: "en" }).text).not.toContain("portal");
  });

  test("a typed intro replaces the default and is escaped", () => {
    const e = mail.requestEmail({ partyName: "A", documents, language: "en", intro: "Dear Awa,\n\nPlease <b>send</b>" });
    expect(e.html).toMatch(/<p[^>]*>Dear Awa,<\/p><p[^>]*>&nbsp;<\/p><p/);
    expect(e.html).toContain("&lt;b&gt;send&lt;/b&gt;");
    expect(e.text).not.toContain("we need the following");
  });

  test("a chase and a send-back answer in the same conversation", () => {
    expect(mail.chaseEmail({ subject: "Documents needed: A", documents, language: "en" }).subject).toBe("Re: Documents needed: A");
    expect(mail.chaseEmail({ subject: "Re: Documents needed: A", documents, language: "en" }).subject).toBe("Re: Documents needed: A");
    const back = mail.sendBackEmail({ subject: "Documents needed: A", filename: "scan.pdf", reason: "The page is cut off.", language: "en" });
    expect(back.text).toContain("scan.pdf");
    expect(back.text).toContain("The page is cut off.");
  });

  test("a chase holds the documents in the text a person edits, the closing words after them", () => {
    for (const l of ["en", "fr"]) {
      const w = mail.WORDS[l];
      const message = mail.defaultChase({ language: l, documents, portal: true });
      const places = [w.greeting, w.chaseIntro, `- ${documents[0]}`, `- ${documents[1]}`, w.reply, w.portal, w.thanks].map((t) => message.indexOf(t));
      expect(places.every((at, i) => at >= 0 && (i === 0 || at > places[i - 1]))).toBe(true);
      // Left as it is, or with a line typed at the end: what leaves is what was on the screen, once.
      expect(mail.chaseEmail({ subject: "S", documents, language: l, portal: true }).text).toBe(message);
      const typed = `${message}\n\nAma, 699`;
      const sent = mail.chaseEmail({ subject: "S", documents, language: l, message: typed });
      expect(sent.text).toBe(typed);
      expect(sent.html.trim().endsWith("Ama, 699</p>")).toBe(true);
    }
  });

  test("no email carries an em dash", () => {
    for (const l of ["en", "fr"]) {
      const all = [
        mail.requestEmail({ partyName: "A", documents, language: l, portal: true }).text,
        mail.chaseEmail({ subject: "s", documents, language: l, portal: true }).text,
        mail.sendBackEmail({ subject: "s", filename: "f", reason: "r", language: l }).text,
      ].join("\n");
      expect(all).not.toMatch(/—|--/);
    }
  });
});

describe("which document an attachment is", () => {
  const types = [
    { document_type_id: "rccm", code: "BUSINESS_LICENSE", name: "Business Licence / RCCM" },
    { document_type_id: "niu", code: "TAXPAYER_CARD", name: "Taxpayer Card (NIU)" },
    { document_type_id: "acf", code: "FISCAL_COMPLIANCE", name: "Attestation de conformité fiscale" },
  ];

  test("one document asked for needs no guessing", () => {
    expect(mail.suggestType("scan001.pdf", [types[0]])).toBe("rccm");
  });

  test("the filename's words pick the document, accents and separators aside", () => {
    expect(mail.suggestType("RCCM_Goum_2026.pdf", types)).toBe("rccm");
    expect(mail.suggestType("carte-NIU.jpg", types)).toBe("niu");
    expect(mail.suggestType("attestation conformite FISCALE.pdf", types)).toBe("acf");
  });

  test("no clear winner is no suggestion", () => {
    expect(mail.suggestType("scan001.pdf", types)).toBeNull();
    expect(mail.suggestType("rccm and niu.pdf", types)).toBeNull();
  });
});

describe("what a waiver covers", () => {
  test("its rule and document type, or the whole rule when it names no type", () => {
    const flag = { rule_key: "party.doc_missing", document_type_id: "niu" };
    expect(rules.isWaived(flag, [{ rule_key: "party.doc_missing", document_type_id: "niu" }])).toBe(true);
    expect(rules.isWaived(flag, [{ rule_key: "party.doc_missing", document_type_id: "rccm" }])).toBe(false);
    expect(rules.isWaived(flag, [{ rule_key: "party.doc_missing", document_type_id: null }])).toBe(true);
    expect(rules.isWaived(flag, [{ rule_key: "party.doc_expired", document_type_id: "niu" }])).toBe(false);
  });

  test("the engine leaves a waived document out of the flags and the rolled-up state", () => {
    const docTypes = [{ document_type_id: "niu", name: "Taxpayer Card (NIU)", applies_to: "CLIENT", is_active: true, is_required: true, default_severity: "WARN" }];
    const base = { appliesTo: "CLIENT", party: { legal_name: "A" }, documents: [], docTypes, today: "2026-12-09" };
    expect(rules.evaluate(base).flags.map((f) => f.rule_key)).toContain("party.doc_missing");
    const waived = rules.evaluate({ ...base, waivers: [{ rule_key: "party.doc_missing", document_type_id: "niu" }] });
    expect(waived.flags.map((f) => f.rule_key)).not.toContain("party.doc_missing");
  });
});

describe("the shared forms refuse what the API refuses", () => {
  const id = "00000000-0000-4000-8000-000000000000";
  test("a waiver needs a reason", () => {
    expect(compliance.waive.safeParse({ reason: " " }).success).toBe(false);
    expect(compliance.waive.safeParse({ reason: "Registered abroad" }).success).toBe(true);
  });
  test("a request needs a document, a mailbox and a real address, and takes one typed by hand", () => {
    expect(compliance.documentRequest.safeParse({ document_type_ids: [], connection_id: id, to: ["a@b.co"] }).success).toBe(false);
    expect(compliance.documentRequest.safeParse({ document_type_ids: [id], connection_id: id, to: ["not an address"] }).success).toBe(false);
    const ok = compliance.documentRequest.safeParse({ document_type_ids: [id], connection_id: id, to: ["New.Person@Client.cm"] });
    expect(ok.success).toBe(true);
    expect(ok.data).toEqual(expect.objectContaining({ to: ["new.person@client.cm"], cc: [], language: "en" }));
  });
});
