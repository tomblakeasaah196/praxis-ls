"use strict";
/**
 * The language a paper comes out in, once the admin console has had its say
 * (LAN-01).
 *
 *   · both allowed, or nothing set, or the table unreadable: exactly the order
 *     there was before;
 *   · one allowed: that one, whatever was asked for, saved, or set on the company;
 *   · a record written in its own language keeps it.
 */
const paperLanguage = require("../../src/services/documents/paper-language");
const template = require("../../src/modules/documents/template/template.service");
const validator = require("../../src/modules/platform/platform.validator");

/** A connection where the console chose `rules`; everything else is empty. */
const db = (rules = {}) => ({
  query: jest.fn(async (sql) => ({
    rows: /paper_language/.test(sql) ? Object.entries(rules).map(([family, languages]) => ({ family, languages })) : [],
  })),
});
const ENGLISH = { OFFICIAL: ["en"], STAFF: ["en"], BUSINESS: ["en"], INTERNAL: ["en"] };

describe("what is allowed", () => {
  test("nobody chose: both, for every type, and nothing is fixed", async () => {
    const { types, families } = await paperLanguage.byDocType(db());
    expect(Object.values(families)).toEqual(Array(4).fill(["en", "fr"]));
    expect(Object.values(types).every((l) => l.length === 2)).toBe(true);
    expect(await paperLanguage.fixed(db(), "QUOTATION")).toBeNull();
    expect(await paperLanguage.fixedInFamily(db(), "BUSINESS")).toBeNull();
  });

  test("the choice cannot be read: both, and the paper still prints", async () => {
    const broken = { query: jest.fn(async () => { throw new Error("no such table"); }) };
    expect(await paperLanguage.allowed(broken, "PAYSLIP")).toEqual(["en", "fr"]);
    expect(await paperLanguage.fixed(broken, "PAYSLIP")).toBeNull();
  });

  test("each family on its own", async () => {
    const c = db({ STAFF: ["fr"], BUSINESS: ["en"] });
    expect(await paperLanguage.fixed(c, "PAYSLIP")).toBe("fr");
    expect(await paperLanguage.fixed(c, "QUOTATION")).toBe("en");
    expect(await paperLanguage.fixed(c, "VAT_RETURN")).toBeNull();
    expect(await paperLanguage.fixedInFamily(c, "STAFF")).toBe("fr");
  });

  test("words somebody wrote stay in their language; a file brought in follows nothing", async () => {
    for (const t of ["my_note", "ai_report", "COMPANY_PROFILE", "CLIENT_DOCUMENT", "nothing_known"]) {
      expect(await paperLanguage.allowed(db(ENGLISH), t)).toEqual(["en", "fr"]);
    }
  });

  test("a record's own language is kept, and only read when it can matter", async () => {
    const own = jest.fn(async () => "FR");
    expect(await paperLanguage.fixed(db(ENGLISH), "QUOTATION", own)).toBe("fr");
    expect(await paperLanguage.fixed(db(), "QUOTATION", own)).toBeNull();
    expect(own).toHaveBeenCalledTimes(1);
    expect(await paperLanguage.fixed(db(ENGLISH), "QUOTATION", null)).toBe("en");
  });

  test("moving a record to a language its papers may not be in is refused, in words", async () => {
    await expect(paperLanguage.assertAllowed(db(ENGLISH), "QUOTATION", "FR")).rejects.toMatchObject({
      code: "LANGUAGE_NOT_ALLOWED", status: 422, message: "This kind of document is written in English only.",
    });
    await expect(paperLanguage.assertAllowed(db({ STAFF: ["fr"] }), "EMPLOYMENT_CONTRACT", "en")).rejects.toMatchObject({
      message: "This kind of document is written in French only.",
    });
    await expect(paperLanguage.assertAllowed(db(ENGLISH), "QUOTATION", "EN")).resolves.toBeUndefined();
    await expect(paperLanguage.assertAllowed(db(), "QUOTATION", "FR")).resolves.toBeUndefined();
  });

  test("a language already settled wins inside, and only inside", async () => {
    const c = db(ENGLISH);
    await paperLanguage.inLanguage("fr", async () => {
      expect(await paperLanguage.allowed(c, "PAYSLIP")).toEqual(["fr"]);
    });
    expect(await paperLanguage.allowed(c, "PAYSLIP")).toEqual(["en"]);
    await paperLanguage.inLanguage(null, async () => {
      expect(await paperLanguage.allowed(c, "PAYSLIP")).toEqual(["en"]);
    });
  });
});

describe("resolveDocLanguage", () => {
  const { resolveDocLanguage } = template;
  const ORDERS = [
    ["fr", null, "en", "INVOICE"], [null, { language: "fr" }, "en", "INVOICE"], [null, null, "fr", "INVOICE"],
    [null, null, null, "INVOICE"], [null, null, "fr", "COSTING"], [null, null, "en", "PAYSLIP", null, "fr"],
  ];
  test("both allowed answers what it answered without the rule", () => {
    for (const args of ORDERS) {
      const padded = [...args, ...Array(6 - args.length).fill(null)];
      expect(resolveDocLanguage(...padded, ["en", "fr"])).toBe(resolveDocLanguage(...args));
    }
  });
  test("one allowed is the answer whatever was asked for", () => {
    for (const args of ORDERS) {
      const padded = [...args, ...Array(6 - args.length).fill(null)];
      expect(resolveDocLanguage(...padded, ["en"])).toBe("en");
      expect(resolveDocLanguage(...padded, ["fr"])).toBe("fr");
    }
  });
  test("a contract or quotation written in French is still printed in French", () => {
    expect(resolveDocLanguage("en", null, "en", "QUOTATION", "fr", null, ["en"])).toBe("fr");
  });
  test("the renderer asks for the type it prints", async () => {
    expect((await template.resolveCfg(db({ BUSINESS: ["en"] }), "DELIVERY_NOTE", null, null, { language: "fr" })).cfg.language).toBe("en");
    expect((await template.resolveCfg(db({ STAFF: ["en"] }), "DELIVERY_NOTE", null, null, { language: "fr" })).cfg.language).toBe("fr");
    expect((await template.resolveCfg(db(), "DELIVERY_NOTE", null, null, { language: "fr" })).cfg.language).toBe("fr");
  });
});

describe("what the console may send", () => {
  const run = (body) => {
    const req = { body };
    const next = jest.fn();
    validator.validate("languages")(req, {}, next);
    return next.mock.calls[0][0] || null;
  };
  test("one family or several, each English, French or both", () => {
    expect(run({ papers: { BUSINESS: ["en"] } })).toBeNull();
    expect(run({ papers: { BUSINESS: ["en", "fr"], STAFF: ["fr"] } })).toBeNull();
  });
  test.each([
    ["no family", { papers: {} }], ["no language", { papers: { STAFF: [] } }], ["a language we do not print", { papers: { STAFF: ["de"] } }],
    ["a family that does not exist", { papers: { SALES: ["en"] } }], ["something else", { papers: { STAFF: ["en"] }, languages: ["en"] }], ["nothing", {}],
  ])("refused: %s", (_why, body) => { expect(run(body)).toBeTruthy(); });
});
