"use strict";

/**
 * The signature boxes a company ticks are the ones its papers draw (SIG-08).
 *
 * Every paper that prints a box is on the list, each box is drawn on its own
 * tick, and the papers that mean nothing unsigned always draw theirs. A new
 * template with a signature box and no line in the list fails here.
 */

const { paperBoxes } = require("@praxis/shared");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { isConfigurable } = require("../../src/services/documents/numbering.service");

const ENTITY = { legal_name: "Example Logistics", letterhead_sources: {}, address_lines: [], identifiers: [] };
const ALL = { ours: true, theirs: true };

/** How many boxes a paper draws, with these ticks. */
function drawn(type, boxes) {
  const cfg = { ...kit.defaults({}), language: "en", boxes, time_zone: "Africa/Douala", currencies: {}, base_currency: "XAF" };
  cfg.show = { ...cfg.show, signature: boxes.ours || boxes.theirs };
  const html = registry.get(type).build(registry.get(type).sampleData, cfg, ENTITY, null);
  return (html.replace(/<style[^]*?<\/style>/g, "").match(/<div class="sb"/g) || []).length;
}

const types = registry.list().map((t) => t.docType);
// Not papers of a record: a report of the signatures, drawings and mock-ups.
const signing = types.filter((type) => { try { return drawn(type, ALL) > 0; } catch { return false; } });

test("every paper that prints a signature box is on the list, once", () => {
  const listed = paperBoxes.PAPERS.map((p) => p.type);
  expect(signing.filter((t) => !listed.includes(t))).toEqual([]);
  expect(listed.filter((t) => !types.includes(t))).toEqual([]);
  expect(new Set(listed).size).toBe(listed.length);
  expect(paperBoxes.PAPERS.filter((p) => !paperBoxes.GROUPS.includes(p.group))).toEqual([]);
});

test("a series that numbers a paper is one a company can set", () => {
  expect(paperBoxes.PAPERS.filter((p) => p.series && !isConfigurable(p.series))).toEqual([]);
});

describe.each(paperBoxes.PAPERS.filter((p) => !p.locked).map((p) => [p.type, p]))("%s", (type, paper) => {
  const all = drawn(type, ALL);
  test("draws no box with both off, and all of them with both on", () => {
    expect(all).toBeGreaterThan(0);
    expect(drawn(type, { ours: false, theirs: false })).toBe(0);
  });
  test("each tick is for its own boxes", () => {
    const ours = drawn(type, { ours: true, theirs: false });
    const theirs = drawn(type, { ours: false, theirs: true });
    expect(ours + theirs).toBe(all);
    expect(ours > 0).toBe(paper.boxes.includes("ours"));
    // The supplier's box on an order is there once they have signed it.
    expect(theirs > 0).toBe(paper.boxes.includes("theirs") && !paper.onceSigned);
  });
});

test("the locked ones print whatever was saved", () => {
  const off = { ours: false, theirs: false };
  for (const paper of paperBoxes.PAPERS.filter((p) => p.locked)) expect(paperBoxes.shown(paper.type, off)).toEqual(ALL);
  expect(paperBoxes.shown("QUOTATION", { theirs: false })).toEqual({ ours: true, theirs: false });
  // A paper off the list keeps what it prints today.
  expect(paperBoxes.shown("DELIVERY_SUMMARY", null)).toEqual(ALL);
});

test("a payslip without our box still prints the code, at its foot", () => {
  const cfg = { ...kit.defaults({}), language: "en", time_zone: "Africa/Douala", currencies: {}, base_currency: "XAF" };
  const verify = { code: "ABCD-EFGH-JKLM", url: "https://example.test/v/ABCD-EFGH-JKLM", qrSvg: "<svg></svg>" };
  const { build, sampleData } = registry.get("PAYSLIP");
  expect(build(sampleData, { ...cfg, boxes: ALL }, ENTITY, verify)).not.toContain("ABCD-EFGH-JKLM");
  expect(build(sampleData, { ...cfg, boxes: { ours: false, theirs: true } }, ENTITY, verify)).toContain("ABCD-EFGH-JKLM");
});
