/**
 * B-06 (meeting 03/12/2026): a row in My Space's Awaiting Me opens
 * `/approvals?focus=<id>`. The queue must then show THAT approval, highlighted and
 * scrolled to, and the item's name must open the record being approved.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});

import { ApprovalsPage } from "./approvals";

const ROWS = [
  { approval_task_id: "t1", entity_ref: "purchase_request:PR-1042", status: "PENDING", step_kind: "APPROVE", amount_xaf: 1000 },
  { approval_task_id: "t2", entity_ref: "purchase_request:PR-1043", status: "PENDING", step_kind: "APPROVE", amount_xaf: 2000 },
];

beforeEach(() => {
  tenant.mockReset();
  tenant.mockImplementation(async () => ROWS);
  Element.prototype.scrollIntoView = vi.fn();
});

function view(url: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter initialEntries={[url]}>
        <ApprovalsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Approvals: opened on one approval", () => {
  it("highlights the approval named in ?focus and no other", async () => {
    view("/approvals?focus=t2");
    const names = await screen.findAllByText(/PR-1043/);
    // The item's name opens the record being approved.
    expect(names[0].closest("a")?.getAttribute("href")).toBe("/procurement/purchase-requests");
    const focused = document.querySelector('[data-row-key="t2"]');
    expect(focused).toBeTruthy();
    expect(focused?.className).toMatch(/outline-primary/);
    const other = document.querySelector('[data-row-key="t1"]');
    expect(other?.className ?? "").not.toMatch(/outline-primary/);
  });
});
