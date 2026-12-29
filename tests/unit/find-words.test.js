/** Finding typed words in a page (packages/shared/rules/find-words.js). */
"use strict";
const { findWords } = require("@praxis/shared");

const found = (text, q) => findWords.occurrences(text, q).map(({ from, to }) => text.slice(from, to));

describe("findWords", () => {
  it.each([
    ["accents and capitals", "La DÉCLARATION est déposée. Une declaration.", "déclaration", ["DÉCLARATION", "declaration"]],
    ["a line break between two words", "the detailed\ndeclaration", "detailed declaration", ["detailed\ndeclaration"]],
    ["a word cut at the end of a line", "la décla-\nration en détail", "declaration", ["décla-\nration"]],
    ["a compound word, however it is typed", "un sous-traitant, des sous-\ntraitants", "soustraitant", ["sous-traitant", "sous-\ntraitant"]],
    ["curly quotes", "l’article 5", "l'article", ["l’article"]],
    ["joined letters", "le cœur, l'ofﬁce", "coeur", ["cœur"]],
  ])("sees past %s", (_what, text, q, expected) => expect(found(text, q)).toEqual(expected));

  it("finds nothing for nothing", () => {
    expect(found("a b", "")).toEqual([]);
    expect(found("a b", " - ")).toEqual([]);
    expect(found(null, "a")).toEqual([]);
  });

  it("counts page by page, and leaves out the pages without it", () => {
    const pages = [{ page: 1, words: "duty and duty" }, { page: 2, words: "none" }, { page: 3, words: "Duty" }];
    expect(findWords.inPages(pages, "duty")).toEqual([{ page: 1, count: 2 }, { page: 3, count: 1 }]);
  });
});
