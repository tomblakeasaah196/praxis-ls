import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { paperBoxes } from "@praxis/shared";

/**
 * Settings › Numbering & Signatures (SIG-08, owner decisions of 29/12/2026):
 * every paper on one list with a tick per signature box, the same ticks under a
 * document's own numbering, and a padlock on the papers that cannot be changed.
 */

let canEdit = true;
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => (action === "edit" ? canEdit : true) };
});
vi.mock("@/components/tabbed-hub", () => ({ HubCrumb: () => null, HubTabs: () => null }));

const row = (p: paperBoxes.Paper, over = {}) => ({
  doc_type: p.type, ours: p.boxes.includes("ours") ? true : null, theirs: p.boxes.includes("theirs") ? true : null,
  locked: p.locked === true, off_for: [] as string[], ...over,
});
let rows = paperBoxes.PAPERS.map((p) => row(p));
const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...args: unknown[]) => tenant(...args) };
});

import { NumberingPage } from "./numbering";

beforeEach(() => {
  canEdit = true;
  rows = paperBoxes.PAPERS.map((p) => row(p));
  tenant.mockReset();
  tenant.mockImplementation(async (path: string, init?: { method?: string; body?: object }) => {
    if (path === "/signature-boxes") return rows;
    if (path.startsWith("/signature-boxes/")) {
      const type = path.split("/")[2];
      rows = rows.map((r) => (r.doc_type === type ? { ...r, ...init?.body, off_for: [] } : r));
      return rows.find((r) => r.doc_type === type);
    }
    return { module_key: "MOD-46", scheme: { code: "CST", padding: 4, reset: "yearly", separator: "-" }, default_code: "CST", entities: [] };
  });
});

const open = (tab = "") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/settings/numbering${tab}`]}><NumberingPage /></MemoryRouter>
  </QueryClientProvider>,
);
/** The tick as it is announced: which box, then whose paper. */
const named = (side: string, paper: string) => new RegExp(`^${side}\\s*, ${paper}$`);
const box = (side: string, paper: string) => screen.findByRole("checkbox", { name: named(side, paper) });
const puts = () => tenant.mock.calls.filter(([, init]) => (init as { method?: string })?.method === "PUT");

describe("Numbering & Signatures", () => {
  it("lists every paper with one tick per box it has", async () => {
    open("?tab=signatures");
    await box("Our Signature", "Invoice");
    const names = screen.getAllByRole("checkbox").length;
    expect(names).toBe(paperBoxes.PAPERS.reduce((n, p) => n + p.boxes.length, 0));
    // A paper only we sign has no second tick.
    expect(await box("Our Signature", "Purchase Request")).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: named("Others Who Sign", "Purchase Request") })).toBeNull();
  });

  it("takes one box off and keeps the other, saved at once", async () => {
    open("?tab=signatures");
    await userEvent.click(await box("Others Who Sign", "Invoice"));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(puts()).toEqual([["/signature-boxes/FINAL_INVOICE", { method: "PUT", body: { theirs: false } }]]);
    expect(await box("Others Who Sign", "Invoice")).not.toBeChecked();
    expect(await box("Our Signature", "Invoice")).toBeChecked();
  });

  it("locks the papers that mean nothing without a signature, and says why", async () => {
    open("?tab=signatures");
    expect(await box("Our Signature", "Delivery Note")).toBeDisabled();
    expect(await box("Others Who Sign", "Employment Contract")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Why Delivery Note always prints its boxes" })).toBeInTheDocument();
  });

  it("shows the ticks of a series under its numbering, and none where no paper is printed", async () => {
    open();
    // Costing comes first: its own box, and nobody else's paper.
    expect(await box("Our Signature", "Costing")).toBeChecked();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("names the company whose papers still leave the boxes out, and one tick settles it", async () => {
    rows = rows.map((r) => (r.doc_type === "PAYMENT_RECEIPT" ? { ...r, off_for: ["Example Transit"] } : r));
    open("?tab=signatures");
    const tick = await box("Our Signature", "Payment Receipt");
    expect(tick).toHaveAttribute("aria-checked", "mixed");
    const line = tick.closest("li") as HTMLElement;
    expect(within(line).getByText(/Left out for Example Transit/)).toBeInTheDocument();
    await userEvent.click(tick);
    expect(puts()).toEqual([["/signature-boxes/PAYMENT_RECEIPT", { method: "PUT", body: { ours: true } }]]);
    expect(await box("Our Signature", "Payment Receipt")).toBeChecked();
  });

  it("is read only for a role that may not change settings", async () => {
    canEdit = false;
    open("?tab=signatures");
    expect(await box("Our Signature", "Invoice")).toBeDisabled();
  });
});
