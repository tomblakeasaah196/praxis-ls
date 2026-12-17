/**
 * Old Finance, Costing and Procurement addresses keep their id and query
 * (Transact restructure §3.3, TRX-28).
 */
import { describe, it, expect } from "vitest";
import { movedTarget } from "./moved-target";

describe("movedTarget", () => {
  it("leaves a list address alone when nothing follows it", () => {
    expect(movedTarget("/billing/invoices", undefined, "focus")).toBe("/billing/invoices");
    expect(movedTarget("/billing/invoices?view=ageing", "", "focus")).toBe("/billing/invoices?view=ageing");
  });

  it("keeps a record id as a path segment where the new address has a record page", () => {
    expect(movedTarget("/payments/requests", "8f2c", "path")).toBe("/payments/requests/8f2c");
  });

  it("turns a record id into ?focus= on a list, beside the target's own query", () => {
    expect(movedTarget("/payments/payables", "a1b2", "focus")).toBe("/payments/payables?focus=a1b2");
    expect(movedTarget("/billing/invoices?view=ageing", "r9/", "focus")).toBe(
      "/billing/invoices?view=ageing&focus=r9",
    );
  });
});
