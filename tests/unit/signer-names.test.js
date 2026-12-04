/**
 * How a signer prints under a signature (owner, 4 Dec 2026): given names
 * capitalised, the surname in capitals; the job title in sentence case.
 */
"use strict";

const { formatSignerName, formatSignerRole } = require("../../src/services/signatures/names");

describe("formatSignerName", () => {
  test.each([
    ["timothee massomba", "Timothee MASSOMBA"],
    ["Timothee Massomba", "Timothee MASSOMBA"],
    ["aïssatou njoya", "Aïssatou NJOYA"],
    ["jean-baptiste mbarga", "Jean-Baptiste MBARGA"],
  ])("the last word is the surname when none is typed in capitals: %s", (input, out) => {
    expect(formatSignerName(input)).toBe(out);
  });

  test.each([
    ["Joel EFALA", "Joel EFALA"],
    ["ESSAMA EFALA Joel Raphael", "ESSAMA EFALA Joel Raphael"],
    ["NJOYA aïssatou", "NJOYA Aïssatou"],
  ])("a word typed in capitals is the surname and keeps its place: %s", (input, out) => {
    expect(formatSignerName(input)).toBe(out);
  });

  test("a single word is capitalised, not shouted", () => {
    expect(formatSignerName("joel")).toBe("Joel");
    expect(formatSignerName("SMART")).toBe("SMART");
  });

  test("nothing prints nothing", () => {
    expect(formatSignerName(null)).toBe("");
    expect(formatSignerName("   ")).toBe("");
  });
});

describe("formatSignerRole", () => {
  test.each([
    ["Operations Manager", "Operations manager"],
    ["Chef De Quai", "Chef de quai"],
    ["head of HR", "Head of HR"],
    ["Directeur Général Adjoint", "Directeur général adjoint"],
    ["Agent N2", "Agent N2"],
  ])("%s → %s", (input, out) => {
    expect(formatSignerRole(input)).toBe(out);
  });

  test("no role prints nothing", () => {
    expect(formatSignerRole(undefined)).toBe("");
  });
});
