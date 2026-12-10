import { describe, it, expect } from "vitest";
import { fuzzyMatches, similarity } from "./fuzzy-match";

describe("similarity", () => {
  it("is 1 for the same word and drops one fifth per edit on a five-letter word", () => {
    expect(similarity("chat", "chat")).toBe(1);
    expect(similarity("leads", "leeds")).toBeCloseTo(0.8);
  });
});

describe("fuzzyMatches", () => {
  const comms = ["Smart Comms: Client Inbox", "Monitor"];

  it("matches everything on an empty query", () => {
    expect(fuzzyMatches("  ", comms)).toBe(true);
  });

  it("finds by prefix and substring, ignoring case and accents", () => {
    expect(fuzzyMatches("comm", comms)).toBe(true);
    expect(fuzzyMatches("INBOX", comms)).toBe(true);
    expect(fuzzyMatches("box", comms)).toBe(true);
    expect(fuzzyMatches("securite", ["Gouvernance et sécurité"])).toBe(true);
  });

  it("forgives a typo at 80% alike, whole word or the part typed so far", () => {
    expect(fuzzyMatches("inbx", comms)).toBe(true); // one letter missing from five: 80%
    expect(fuzzyMatches("ibx", comms)).toBe(false); // two of five: 60%
    expect(fuzzyMatches("clinet", comms)).toBe(true); // a swap is one edit: 83%
    expect(fuzzyMatches("invoces", ["Sales: Invoices"])).toBe(true);
    expect(fuzzyMatches("custmer", ["Customer Accounts"])).toBe(true);
    expect(fuzzyMatches("custmo", ["Customer Accounts"])).toBe(true); // a swap in the part typed so far
    expect(fuzzyMatches("cxstmo", ["Customer Accounts"])).toBe(false);
    expect(fuzzyMatches("custo", ["Customer Accounts"])).toBe(true);
    expect(fuzzyMatches("warehuose", ["Warehouse"])).toBe(true);
  });

  it("needs every typed word, across any of the texts", () => {
    expect(fuzzyMatches("comms monitor", comms)).toBe(true);
    expect(fuzzyMatches("comms payroll", comms)).toBe(false);
  });

  it("does not match unrelated words", () => {
    expect(fuzzyMatches("payroll", comms)).toBe(false);
  });
});
