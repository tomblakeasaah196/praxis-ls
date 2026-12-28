"use strict";

/**
 * Every email this product sends wears the one letterhead (owner, 23/12/2026:
 * "let us design these mails to be a masterpiece").
 *
 * Alerts are drawn in one place already (alert-mail-words.test.js). The others
 * are written by the module that sends them, and that is how a payslip, a job
 * alert and a signing code each came to look like a different company, or like
 * no company at all. So this reads the source: a file that hands words to the
 * mailer draws them with services/mail-layout.js, or says here why not. A new
 * email arrives in the letterhead, or this test names it.
 */

const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "../../src");

/** Senders that do not draw a letterhead themselves, and why that is right. */
const NOT_THE_LETTERHEAD = {
  "modules/sales/inbound_intake/inbound_intake.service.js": "a reply a colleague typed: it reads as their letter, under their own signature",
};
/** Senders whose words are drawn by a sibling that is checked instead. */
const DRAWN_BY = {
  "modules/commercial/quotation/quotation.send.js": "modules/commercial/quotation/quotation.mail.js",
  "modules/commercial/quotation_public/client-mail.js": "modules/commercial/quotation/quotation.mail.js",
  "modules/finance/invoice_package/invoice_package.send.js": "modules/operations/_shared/paper-mail.js",
  "modules/notification/notification.service.js": "modules/notification/notification.mail.js",
  "modules/operations/_shared/paper-send.js": "modules/operations/_shared/paper-mail.js",
  "modules/vault/document_signature/signing-proof.service.js": "modules/vault/signature_request/signature_request.mail.js",
};

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
  const p = path.join(dir, f.name);
  return f.isDirectory() ? files(p) : p.endsWith(".js") ? [p] : [];
});
/** Source without its comments, which quote the old markup to explain it. */
const code = (file) => fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const rel = (file) => path.relative(SRC, file).replace(/\\/g, "/");

const senders = files(SRC)
  // Cheap first: stripping the comments of every data file takes minutes.
  .filter((f) => /email\.service"|signature_request\.mail"/.test(fs.readFileSync(f, "utf8")))
  .filter((f) => !rel(f).startsWith("modules/mail/") && !/services\/(?:email|platform\/)/.test(rel(f)))
  .filter((f) => /require\([^)]*(?:services\/email\.service|signature_request\.mail)"\)/.test(code(f)))
  .filter((f) => /\b(?:html|text)\b/.test(code(f)) && /\.send(?:Mail)?\(/.test(code(f)));

describe("every email wears the letterhead", () => {
  test("the sweep finds the senders", () => {
    // A guard on the guard: a changed import style must not make this pass empty.
    expect(senders.length).toBeGreaterThanOrEqual(15);
  });

  test.each(senders.map((f) => [rel(f), f]))("%s", (name, file) => {
    if (NOT_THE_LETTERHEAD[name]) return;
    const drawn = DRAWN_BY[name] ? path.join(SRC, DRAWN_BY[name]) : file;
    const hands = /signature_request\.mail"/.test(code(file)) && !/services\/email\.service"/.test(code(file));
    expect(hands || code(drawn).includes("systemMailHtml(")).toBe(true);
    // Both halves: a reader whose app shows plain text gets the same email.
    expect(hands || code(drawn).includes("systemMailText(") || /\btext\b/.test(code(drawn))).toBe(true);
    // And nothing dressed by hand beside it.
    expect(code(file)).not.toMatch(/<p style=|<\/body>|font-size:/);
  });

  test("every exception still names a file that exists", () => {
    for (const name of [...Object.keys(NOT_THE_LETTERHEAD), ...Object.keys(DRAWN_BY), ...Object.values(DRAWN_BY)]) {
      expect(fs.existsSync(path.join(SRC, name))).toBe(true);
    }
  });
});

describe("the words of the ones nobody else tests", () => {
  const { otpEmail } = require("../../src/modules/vault/signature_request/signature_request.mail");
  const dashless = (mail) => `${mail.subject}\n${mail.text}\n${mail.html.replace(/<!--[\s\S]*?-->/g, "")}`;

  test("the code that changes a signature says that, and never claims to sign a document", () => {
    const party = { full_name: "Ama" };
    const request = { doc_type: "SIGNATURE_MARK" };
    const en = otpEmail({ party, request, code: "123456", language: "en", markChange: true });
    expect(en.subject).toBe("Your code to change your signature");
    expect(en.text).toContain("Hello Ama,");
    expect(en.text).toContain("123456");
    expect(en.text).not.toMatch(/signs|signature mark/i);
    const fr = otpEmail({ party, request, code: "123456", language: "fr", markChange: true });
    expect(fr.text).toContain("Bonjour Ama,");
    for (const mail of [en, fr]) expect(dashless(mail)).not.toMatch(/\u2014|\u2013|--/);
  });

  test("a colleague's signing code names the document it signs", () => {
    const mail = otpEmail({ party: { full_name: "Ama" }, request: { doc_type: "INVOICE" }, code: "123456", language: "en", docNumber: "INV-2026-0042", company: "Acme" });
    expect(mail.text).toContain("INV-2026-0042” for Acme");
  });
});
