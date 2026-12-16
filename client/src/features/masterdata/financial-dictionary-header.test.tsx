/**
 * Financial Dictionary · a line's header says "Disbursement" once.
 *
 * Found filming the services video (16/12/2026): #D081 Ocean Freight read
 * "Disbursement · Active · Disbursement", the direction pill and then the
 * débours flag, which every #D line carries. The flag is still drawn on a line
 * of another direction, where it says something the direction does not.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { FinancialDictionaryPage } from "./financial-dictionary";

afterEach(cleanup);

const line = (direction: string, code: string) => ({
  dictionary_item_id: "di1",
  code,
  label_fr: "Fret Maritime",
  label_en: "Ocean Freight",
  direction,
  category: "disbursement",
  subcategory: null,
  applicability_mode: "SERVICE_SCOPED",
  is_active: true,
  is_disbursement: true,
  currency: "XAF",
  posting_rules: [],
  service_tiers: [],
});

function render(item: ReturnType<typeof line>) {
  return renderScreen(<FinancialDictionaryPage />, {
    path: "/master/financial-dictionary",
    routes: {
      "/financial-dictionary": [item],
      "/financial-dictionary/di1/360": {
        item,
        posting_rules: [],
        service_tiers: [],
        usage: {},
        compliance: { is_disbursement: true, receipt_requirement: "NOT_REQUIRED" },
        capabilities: { edit_rates: false },
      },
      "/financial-dictionary/refs": [],
    },
  });
}

async function headerPills() {
  const h = await screen.findByRole("heading", { level: 2, name: /ocean freight/i });
  return within(h.parentElement as HTMLElement).getAllByText("Disbursement");
}

describe("Financial Dictionary · the line's header", () => {
  it("a #D line says Disbursement once", async () => {
    render(line("DISBURSEMENT", "#D081"));
    expect(await headerPills()).toHaveLength(1);
  });

  it("an expense flagged as a débours still says so", async () => {
    render(line("EXPENSE", "#E081"));
    expect(await headerPills()).toHaveLength(1);
    expect(within((await screen.findByRole("heading", { level: 2, name: /ocean freight/i })).parentElement as HTMLElement).getByText("Expense")).toBeInTheDocument();
  });
});
