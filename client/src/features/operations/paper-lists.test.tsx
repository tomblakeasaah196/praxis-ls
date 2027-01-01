/**
 * The two lists of papers. The tiles, the search and the pages are all asked of
 * the server: a list that filtered the page it had loaded read "3 lodged" on a
 * company with four hundred orders.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const h = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenantPaged: async (path: string) => {
      h.asked.push(path);
      return { ...(await mock.tenantPaged(path)), total: 60 };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DeliveryNotesPage } from "./delivery-notes";
import { TransitOrdersPage } from "./transit-orders";

const LISTS = [
  {
    name: "transit orders",
    page: <TransitOrdersPage />,
    path: "/transit-orders",
    summary: { total: 60, draft: 3, issued: 40, signed: 9, lodged: 8 },
    rows: [{ transit_order_id: "to-1", ref: null, status: "DRAFT", approval_state: "PENDING", dossier_ref: "F-1", client_name: "Acme" }],
    called: "Transit order for F-1, Acme",
    tile: /Awaiting Signature/,
    search: /number, file, client or declaration/,
  },
  {
    name: "delivery notes",
    page: <DeliveryNotesPage />,
    path: "/delivery-notes",
    summary: { total: 60, draft: 3, issued: 40, delivered: 17, cancelled: 0 },
    rows: [{ delivery_note_id: "dn-1", ref: null, status: "DRAFT", approval_state: "PENDING", dossier_ref: "F-1", consignee: "Acme", container_count: 2 }],
    called: "Delivery note for F-1, 2 containers",
    tile: /Out for Delivery/,
    search: /number, file, client or receiver/,
  },
];

beforeEach(() => {
  h.asked.length = 0;
});

describe.each(LISTS)("$name", ({ page, path, summary, rows, called, tile, search }) => {
  const show = () => renderScreen(page, { routes: { [path]: rows, [`${path}/summary`]: summary } });
  const last = () => new URL(h.asked[h.asked.length - 1], "http://x").searchParams;

  it("names by its file one that has no number yet, and says it is waiting for approval", async () => {
    show();
    expect((await screen.findAllByText(called)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Awaiting Approval").length).toBeGreaterThan(0);
  });

  it("has no button on its rows: the row opens the paper, and its page has View", async () => {
    show();
    const row = await screen.findByRole("row", { name: /F-1/ });
    // The one left is the row itself, for whoever has no mouse.
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(within(row).queryByRole("button", { name: "View" })).toBeNull();
  });

  it("narrows by a tile on the server, and widens again on a second press", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText(called);
    await user.click(screen.getByRole("button", { name: tile }));
    await waitFor(() => expect(last().get("status")).toBe("ISSUED"));
    await user.click(screen.getByRole("button", { name: tile }));
    await waitFor(() => expect(last().get("status") || "").toBe(""));
  });

  it("opens as its address says it was left", async () => {
    renderScreen(page, { path: `${path}?q=acme&status=ISSUED`, routes: { [path]: rows, [`${path}/summary`]: summary } });
    await waitFor(() => expect([last().get("q"), last().get("status")]).toEqual(["acme", "ISSUED"]));
    expect(screen.getByPlaceholderText(search)).toHaveValue("acme");
    expect(screen.getByRole("button", { name: tile })).toHaveAttribute("aria-pressed", "true");
  });

  it("searches on the server", async () => {
    const user = userEvent.setup();
    show();
    await screen.findAllByText(called);
    await user.type(screen.getByPlaceholderText(search), "acme");
    await waitFor(() => expect(last().get("q")).toBe("acme"));
  });
});

// The list rule (31/12/2026): the row opens the order, and View is on its page.
it("a transit order's row carries no button but the one that opens it", async () => {
  const { path, summary, rows, page, called } = LISTS[0];
  renderScreen(page, { routes: { [path]: rows, [`${path}/summary`]: summary } });
  await screen.findAllByText(called);
  const row = within(screen.getByRole("table")).getAllByRole("row")[1];
  expect(within(row).getAllByRole("button").map((b) => b.textContent)).toEqual([called]);
});
