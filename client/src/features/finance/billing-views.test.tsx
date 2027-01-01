/**
 * Another view is another list (lead's review, 01/01/2027): on page 2 of
 * Invoices, Ageing opened on ITS page 2, so the newest receipts were missing,
 * and a search for an invoice emptied it.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showAs, where } from "@/test/record-page";
import { pageOf } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { BillingHub } from "./billing-hub";

const ALL = ["view", "create", "edit", "approve"];
const asked: string[] = [];
const list = (rows: object[]) => (path: string) => {
  asked.push(path);
  return pageOf(rows, {}, 60);
};
const open = (path: string) =>
  showAs(
    { actions: Object.fromEntries(["MOD-27", "MOD-50", "MOD-51", "MOD-52"].map((m) => [m, ALL])) },
    path,
    {
      "/final-invoices": list([{ invoice_id: "i-1", type: "FINAL", status: "DRAFT", doc_number: null, client_name: "Example Imports", dossier_ref: "FILE-2026-0001", currency: "XAF", total_ttc: 0 }]),
      "/receivables": list([{ receipt_id: "r-1", doc_number: "REC-2026-0004", status: "POSTED_LOCKED", client_name: "Example Imports", method: "BANK", amount: 500000, received_on: "2026-12-29", left_to_use: 0 }]),
      "/receivables/ageing": { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
      "/deposit-invoices": list([]),
      "/deposit-invoices/totals": { unpaid_count: 0, unpaid_amount: 0, held_amount: 0, kept_amount: 0 },
      "/quotations/pro-formas": list([]),
    },
    { "/billing/:section": <BillingHub /> },
  );
const first = (api: string) => asked.find((p) => p.split("?")[0] === api);

beforeEach(() => {
  asked.length = 0;
});

describe("Changing the view of a billing list", () => {
  it.each([
    ["Invoices to Ageing", "/billing/invoices?q=demo&state=draft&list_page=2", "Ageing", "/billing/invoices?view=ageing", "/receivables"],
    ["Ageing to Invoices", "/billing/invoices?view=ageing&q=demo&status=DRAFT&list_page=2", "All Invoices", "/billing/invoices", "/final-invoices"],
    ["Deposits to Pro Formas", "/billing/proformas?q=demo&status=UNPAID&list_page=2", "Pro Formas", "/billing/proformas?view=pro-formas", "/quotations/pro-formas"],
  ])("%s starts on its first page, searched for nothing", async (_name, from, tab, to, api) => {
    open(from);
    await userEvent.click(await screen.findByRole("radio", { name: tab }));
    await waitFor(() => {
      expect(first(api)).toBeDefined();
      expect(where()).toBe(to);
    });
    const question = new URLSearchParams(first(api)!.split("?")[1]);
    expect([question.get("q"), question.get("status"), question.get("state")].filter(Boolean)).toEqual([]);
    expect(Number(question.get("offset") || 0)).toBe(0);
  });
});
