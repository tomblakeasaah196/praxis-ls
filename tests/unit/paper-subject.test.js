"use strict";
/**
 * One builder writes the subject of every email about a paper, in the style the
 * company picked (LAN-04, decision D8).
 */
const fs = require("fs");
const path = require("path");
const { paperSubjects, branding } = require("@praxis/shared");

const { ASKS, SUBJECT_STYLES, paperSubject, everySubject, numberedSubject, subjectStyle } = paperSubjects;
const ORDER = { paper: "Transit order", number: "ABC-TRO-2027-0001", ask: "SIGN", language: "en" };
const ORDRE = { ...ORDER, paper: "Ordre de transit", language: "fr" };

describe("the three styles, as the owner decided them", () => {
  test.each([
    ["SLASHES", ORDER, "Transit order // ABC-TRO-2027-0001 // Signature required"],
    ["SENTENCE", ORDER, "Transit order ABC-TRO-2027-0001: signature required"],
    ["ACTION_FIRST", ORDER, "[Signature required] Transit order ABC-TRO-2027-0001"],
    ["SLASHES", ORDRE, "Ordre de transit // ABC-TRO-2027-0001 // Signature requise"],
    ["SENTENCE", ORDRE, "Ordre de transit ABC-TRO-2027-0001 : signature requise"],
    ["ACTION_FIRST", ORDRE, "[Signature requise] Ordre de transit ABC-TRO-2027-0001"],
  ])("%s", (style, about, subject) => { expect(paperSubject({ ...about, style })).toBe(subject); });

  test("a company that has not picked, or holds something unknown, has slashes", () => {
    for (const style of [undefined, null, "", "slashes", "OTHER"]) {
      expect(subjectStyle(style)).toBe("SLASHES");
      expect(paperSubject({ ...ORDER, style })).toBe("Transit order // ABC-TRO-2027-0001 // Signature required");
    }
  });
});

describe("what is not known is left out", () => {
  test.each([
    [{ ask: null }, ["Transit order // ABC-TRO-2027-0001", "Transit order ABC-TRO-2027-0001", "Transit order ABC-TRO-2027-0001"]],
    [{ number: null }, ["Transit order // Signature required", "Transit order: signature required", "[Signature required] Transit order"]],
    [{ number: null, ask: null }, ["Transit order", "Transit order", "Transit order"]],
    [{ ask: "NOT_ONE" }, ["Transit order // ABC-TRO-2027-0001", "Transit order ABC-TRO-2027-0001", "Transit order ABC-TRO-2027-0001"]],
  ])("%j", (less, subjects) => { expect(everySubject({ ...ORDER, ...less })).toEqual(subjects); });

  test("a typed title that carries the number does not say it twice, and stays on one line", () => {
    expect(paperSubject({ ...ORDER, paper: "Transit order\r\nABC-TRO-2027-0001" })).toBe("Transit order ABC-TRO-2027-0001 // Signature required");
  });
});

test("everything a paper can ask is said in both languages, with no dash", () => {
  for (const ask of Object.keys(ASKS)) {
    expect(ASKS[ask].en).not.toBe(ASKS[ask].fr);
    for (const language of ["en", "fr"]) {
      for (const s of everySubject({ ...ORDER, ask, language })) expect(s).not.toMatch(/[–—]|--/);
    }
  }
});

describe("the number the send gives a draft", () => {
  const NAMES = ["Transit order", "Ordre de transit"];
  test.each(SUBJECT_STYLES)("takes the place it would have had: %s", (style) => {
    for (const about of [ORDER, ORDRE]) {
      expect(numberedSubject(paperSubject({ ...about, number: null, style }), about.number, NAMES)).toBe(paperSubject({ ...about, style }));
    }
  });

  test("a subject somebody wrote keeps its words and closes on the number, once", () => {
    expect(numberedSubject("Papers for Monday", "TRO-1", NAMES)).toBe("Papers for Monday (TRO-1)");
    expect(numberedSubject("[Urgent] Papers", "TRO-1", NAMES)).toBe("[Urgent] Papers (TRO-1)");
    expect(numberedSubject("Papers TRO-1", "TRO-1", NAMES)).toBe("Papers TRO-1");
    expect(numberedSubject("Papers", null, NAMES)).toBe("Papers");
  });
});

test("only the three styles can be saved", () => {
  for (const emailSubjectStyle of [...SUBJECT_STYLES, null]) expect(branding.appearance.safeParse({ emailSubjectStyle }).success).toBe(true);
  expect(branding.appearance.safeParse({ emailSubjectStyle: "OTHER" }).success).toBe(false);
});

/* ── nothing else writes one ──────────────────────────────────────────────── */

const SRC = path.join(__dirname, "../../src/modules");
/** The emails that carry a paper or ask for its signature. */
const WRITERS = [
  "operations/_shared/paper-mail.js", "vault/signature_request/signature_request.mail.js", "commercial/quotation/quotation.mail.js",
  "hr/payroll/payslip.mail.js", "hr/hr_contract/hr_contract.sign.js",
];
test.each(WRITERS)("%s takes its subject from the builder", (file) => {
  const code = fs.readFileSync(path.join(SRC, file), "utf8");
  expect(code).toMatch(/paperSubject\(/);
  const written = [...code.matchAll(/\bsubject\s*[:=]\s*(.*)/g)].map((m) => m[1])
    // A sentence written here, rather than asked of the builder. The code that
    // protects a person's own signature is about no paper.
    .filter((s) => /["`]/.test(s) && !/^(paperSubject|subjectOf)\(/.test(s) && !/Your code to change your signature/.test(s));
  expect(written).toEqual([]);
});
