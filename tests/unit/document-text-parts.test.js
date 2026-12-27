/**
 * Words measured and parted before anything is rendered: how many lines a
 * paragraph takes with its bold words in it (text-width.js), and where a page
 * may stop inside a text already made into HTML (list-text.js). A line counted
 * short is a second page; a part cut in the wrong place is a clause lost.
 */
"use strict";

const { lines, htmlLines, widthMm } = require("../../src/services/documents/templates/text-width");
const { htmlParts } = require("../../src/services/documents/templates/list-text");

const PT = 9;
const box = (mm) => ({ mm, pt: PT });

describe("a paragraph with markup takes as many lines as it prints on", () => {
  const words = "The Company hires the Employee as Quay Supervisor for an indefinite period, from the day this agreement is signed.";

  test("plain words count as they do without markup, at any width", () => {
    for (let mm = 20; mm <= 180; mm += 5) expect(htmlLines(words, box(mm))).toBe(lines(words, box(mm)));
  });

  test("a bold word is as wide as bold type is, not a tag's letters wide", () => {
    const wide = widthMm(words, { pt: PT }) * 1.03;
    expect(htmlLines(words, box(wide))).toBe(1);
    expect(htmlLines(`<strong>${words}</strong>`, box(wide))).toBe(2);
    expect(htmlLines(`<strong>${words}</strong>`, box(widthMm(words, { pt: PT, bold: true }) * 1.03))).toBe(1);
    // A tag with no weight of its own takes no room at all.
    expect(htmlLines(`<em>${words}</em>`, box(wide))).toBe(1);
  });

  test("a break is a new line, and an escaped sign is the one it stands for", () => {
    expect(htmlLines("One<br>Two<br/>Three", box(100))).toBe(3);
    const many = "R&amp;D ".repeat(20).trim();
    expect(htmlLines(many, box(widthMm("R&D ".repeat(20).trim(), { pt: PT }) * 1.03))).toBe(1);
  });

  test("a rule left to write on takes the room it is drawn with", () => {
    const line = 'born on <span class="blank"></span> in <span class="blank"></span>';
    const bare = widthMm("born on  in ", { pt: PT });
    expect(htmlLines(line, box(bare + 2 * 34 + 4))).toBe(1);
    expect(htmlLines(line, box(bare + 34 + 4))).toBe(2);
  });
});

describe("where a page may stop inside a text", () => {
  test("between paragraphs, and between the items of a list, each under its own number", () => {
    expect(htmlParts("<p>One</p><ol><li>first</li><li>second</li></ol><ul><li>dot</li><li>dash</li></ul>")).toEqual([
      "One",
      '<ol class="q-p"><li>first</li></ol>',
      '<ol class="q-p" start="2"><li>second</li></ol>',
      '<ul class="q-p"><li>dot</li></ul>',
      '<ul class="q-p"><li>dash</li></ul>',
    ]);
  });

  test("a list the contract editor can click keeps its mark on every item", () => {
    const parts = htmlParts('<div class="val block" data-field="duties"><ul><li>Load</li><li>Count</li></ul></div>');
    expect(parts).toHaveLength(2);
    for (const part of parts) expect(part).toMatch(/^<div class="val block" data-field="duties"><ul class="q-p"><li>/);
  });

  test("anything else is one part as it stands, and nothing is no part", () => {
    expect(htmlParts("A <strong>word</strong>")).toEqual(["A <strong>word</strong>"]);
    expect(htmlParts("  ")).toEqual([]);
    expect(htmlParts(null)).toEqual([]);
  });
});
