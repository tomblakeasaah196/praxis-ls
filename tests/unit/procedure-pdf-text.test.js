"use strict";

/**
 * A procedure prints what it looks like on screen (Empower QA HIR-49).
 *
 * The PDF escaped the stored text and printed it, so a word made bold in the
 * editor came out with asterisks round it and a list came out as a run of
 * lines. And "Applies to" printed the code of the column.
 */
const registry = require("../../src/services/documents/templates/registry");
const md = require("../../src/modules/hr/hr_contract/library/markdown");
const { contractArticles } = require("../../src/modules/documents/template/template.service");

const BODY = "## Procedure\nThe clerk does this:\n1. Receive the manifest.\n2. **Weigh** the <container>.\n\n## Records\nKept for a year.";
const sections = () => contractArticles(BODY).map((a) => ({ ...a, html: md.toHtml(md.spaced(a.body)) }));
const print = (data, language = "en") => registry.get("SOP_DOCUMENT").build(
  { number: "SOP-1", title: "Receiving", version: 1, scope: "COMPANY", sections: sections(), ...data },
  { language, show: {}, logo: {} }, {}, null,
);

describe("the procedure PDF", () => {
  test("prints bold as bold and a list as a list", () => {
    const html = print({});
    expect(html).toContain("<strong>Weigh</strong>");
    expect(html).not.toContain("**Weigh**");
    expect(html).toMatch(/<ol[^>]*><li>Receive the manifest\.<\/li>/);
  });

  test("still escapes what a person typed", () => {
    expect(print({})).toContain("&lt;container&gt;");
    expect(print({})).not.toContain("<container>");
  });

  test("says who it applies to in words, in the language of the document", () => {
    expect(print({})).toContain("All staff");
    expect(print({}, "fr")).toContain("Tout le personnel");
    expect(print({ scope: "DEPARTMENT", department: "Warehouse" })).toContain("Warehouse");
    expect(print({})).not.toContain("COMPANY");
  });

  test("a text with no headings still prints", () => {
    const [only] = contractArticles("One line.\n- a\n- b");
    expect(md.toHtml(md.spaced(only.body))).toBe("<p>One line.</p><ul><li>a</li><li>b</li></ul>");
  });
});
