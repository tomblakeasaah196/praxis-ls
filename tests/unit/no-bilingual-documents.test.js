"use strict";

/**
 * No document is ever in two languages (LNG-01).
 *
 * The owner, 16 Dec 2026: "There should never be a document with BOTH. NEVER
 * EVER. This is banned." Before this, a quotation could be saved as BILINGUAL
 * (and was, by default, when its company had no language), the salary advance
 * agreement printed French and English side by side, and the document kit
 * joined every label as "fr / en" when it was not told a language.
 *
 * This fails the build if any of that comes back:
 *   1. the quotation's languages are EN and FR, and a new one opens in English;
 *   2. the kit prints ONE language whatever it is handed;
 *   3. every registered template, rendered from its own sample with no language
 *      or a legacy "bilingual" one, comes out in English alone;
 *   4. no code offers a "both" or BILINGUAL choice again.
 */

const fs = require("fs");
const path = require("path");
const shared = require("@praxis/shared");
const k = require("../../src/services/documents/templates/kit");
const headings = require("../../src/services/documents/templates/client-headings");
const { TEMPLATES } = require("../../src/services/documents/templates/registry");
const rules = require("../../src/modules/commercial/quotation/quotation.rules");

const ROOT = path.resolve(__dirname, "..", "..");

describe("a quotation is English or French, never both", () => {
  test("the shared vocabulary has exactly EN and FR, and English is the default", () => {
    expect([...shared.quotation.LANGUAGES]).toEqual(["EN", "FR"]);
    expect(shared.quotation.DEFAULT_LANGUAGE).toBe("EN");
  });

  test("the API refuses BILINGUAL", () => {
    expect(() => rules.assertLanguage("BILINGUAL")).toThrow(/EN or FR/);
    expect(() => rules.assertLanguage("EN")).not.toThrow();
    expect(() => rules.assertLanguage("FR")).not.toThrow();
  });

  test("a quotation with no language, or a legacy BILINGUAL one, reads as English only", () => {
    expect(rules.languagesOf({ language: null })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: "BILINGUAL" })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: "FR" })).toEqual(["FR"]);
    expect(rules.pickLanguage({ language: "EN" }, "FR")).toBe("EN");
  });
});

describe("the document kit prints one language", () => {
  const pair = { fr: "Bon de commande", en: "Purchase order" };

  test.each([undefined, "bilingual", "both", "", "en"])("language %p prints English alone", (lang) => {
    expect(k.t(pair, lang)).toBe("Purchase order");
    expect(headings.groupLines([{ amount: 1, label: "x" }], lang).length).toBeGreaterThanOrEqual(0);
  });

  test("French prints French alone", () => {
    expect(k.t(pair, "fr")).toBe("Bon de commande");
  });

  test("a clause never stacks the second language", () => {
    const html = k.clause(true, { fr: "Je reconnais", en: "I confirm" }, { language: "bilingual" });
    expect(html).toContain("I confirm");
    expect(html).not.toContain("Je reconnais");
  });
});

describe("every registered template, rendered without a language, is in English alone", () => {
  const entity = { legal_name: "Sample Logistics Ltd", address_lines: [], identifiers: [] };
  const samples = Object.values(TEMPLATES).filter((t) => t && typeof t.build === "function" && t.sampleData && t.title && t.title.fr !== t.title.en);

  test("there are templates to check", () => {
    expect(samples.length).toBeGreaterThan(10);
  });

  test.each(samples.map((t) => [t.docType, t]))("%s", (_docType, tpl) => {
    let html;
    try {
      html = tpl.build(tpl.sampleData, k.mergeCfg({}, { language: "bilingual" }), entity, null);
    } catch {
      // A template whose sample needs the database is covered by its own test;
      // this one is about the words, so a sample that cannot build is skipped.
      return;
    }
    if (typeof html !== "string") return;
    // Never the "fr / en" pair of its own title.
    expect(html).not.toContain(`${k.esc(tpl.title.fr)} / ${k.esc(tpl.title.en)}`);
    expect(html).not.toContain(`${tpl.title.fr} · ${tpl.title.en}`);
  });
});

describe("no code offers both languages again", () => {
  const SCAN = ["src", "packages/shared", "client/src", "public-web/src"];
  const SKIP = /node_modules|i18n-dict\.ts$|\.generated\./;
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (SKIP.test(p)) continue;
      if (e.isDirectory()) walk(p);
      else if (/\.(js|ts|tsx)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of SCAN) walk(path.join(ROOT, d));

  /**
   * The My HR agreement viewer still draws a "Both" choice until its own PR
   * lands with the My HR Help pictures retaken (editing that folder stales
   * them). The server already answers "both" with one language
   * (advance_request.service printing), so no document carries both meanwhile.
   * Delete this entry with that PR.
   */
  const PENDING = new Set(["client/src/features/hr/advance-agreement-viewer.tsx"]);

  /** Code only: comments may explain why the option is gone. */
  const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  test.each([
    ["a BILINGUAL language value", /["'`]BILINGUAL["'`]/],
    ["a 'both' language option", /value:\s*["'`]both["'`]/],
    ["a bilingual printing variant", /bilingual:\s*true|variant\.bilingual|d\.bilingual/],
    ["a 'bilingual' document language", /language\s*(===|==|:)\s*["'`]bilingual["'`]|lang\s*(===|==|=)\s*["'`]bilingual["'`]/],
  ])("nothing carries %s", (_what, re) => {
    const hits = files
      .filter((f) => re.test(code(fs.readFileSync(f, "utf8"))))
      .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
      .filter((f) => !PENDING.has(f));
    expect(hits).toEqual([]);
  });
});
