/**
 * AN ORDER'S PAGE OFFERS ONLY THE MOVES THIS ROLE MAY MAKE, and its list offers none.
 *
 * A purchase order's status route asks for a different grant per target state:
 * issuing is `edit`, approving and refusing are `approve`, asking for its payment
 * is `edit` (BIL-08: paying is the payment request's own decision), and asking
 * for an unlock is `edit` while granting one is `approve`. The list drew every
 * button for every role, so a clerk was shown Approve and a read-only role was
 * shown Edit (access audit, 17 Nov 2026).
 *
 * Since 31/12/2026 (APP-51) a row has no button at all: it opens the order, and
 * these are the buttons of its page. The map they read is the one the route
 * mounts (`@praxis/shared`, pinned by tests/unit/transition-actions.test.js).
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

// Hoisted above every import below, which is why the screens are imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PurchaseOrder360Page } from "./purchase-order-360";
import { PurchaseOrdersPage } from "./purchase-orders";

/** What the server says each allows, beside where it stands (purchase_order.rules movesOf). */
const ORDERS = {
  draft: { po_id: "po-draft", ref: "PO-DRAFT", supplier_id: "s-1", status: "DRAFT", total_ttc: 100, currency: "XAF", allowed_transitions: ["ISSUED_LOCKED", "CANCELLED"] },
  issued: { po_id: "po-issued", ref: "PO-ISSUED", status: "ISSUED_LOCKED", total_ttc: 100, currency: "XAF", allowed_transitions: ["APPROVED_LOCKED", "DRAFT", "CANCELLED"] },
  approved: {
    po_id: "po-approved", ref: "PO-APPROVED", status: "APPROVED_LOCKED", total_ttc: 100, currency: "XAF",
    money: { requested: 40, paid: 25, left: 75, to_request: 60 }, allowed_transitions: ["CLOSED", "CANCELLED"], allowed_unlock: ["REQUEST_UNLOCK"],
  },
  // Its bill asks for the rest, so the order has nothing to ask for.
  billed: { po_id: "po-billed", ref: "PO-BILLED", status: "PARTIAL", total_ttc: 100, currency: "XAF", money: { requested: 100, paid: 25, left: 75, to_request: 0 }, allowed_transitions: ["CLOSED"] },
  asked: { po_id: "po-asked", ref: "PO-ASKED", status: "UNLOCK_REQUESTED", unlock_reason: "Wrong quantity", total_ttc: 100, currency: "XAF", allowed_transitions: [], allowed_unlock: ["UNLOCK", "DENY_UNLOCK"] },
};
type Role = string[] | "ceo" | "unknown";

function open(role: Role, ui: React.ReactElement, more: Parameters<typeof renderScreen>[1]) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-60"],
          groups: [],
          byGroup: {},
          isCeo: role === "ceo",
          version: "v",
          ...(Array.isArray(role) ? { actions: { "MOD-60": role } } : {}),
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    more,
  );
}

const WATCHED = ["Issue the Order", "Approve", "Reject", "Request Payment", "Receive Goods", "Close Order", "Cancel the Order", "Keep It Locked", "Edit", "Request Unlock"];

/** Everything an order's page offers this role, the three dots included. */
async function offered(role: Role, which: keyof typeof ORDERS) {
  const po = ORDERS[which];
  const view = open(role, <PurchaseOrder360Page />, {
    path: `/procurement/purchase-orders/${po.po_id}`,
    pattern: "/procurement/purchase-orders/:poId",
    routes: { [`/purchase-orders/${po.po_id}`]: po },
  });
  await screen.findByRole("heading", { level: 1, name: po.ref });
  const names = screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent?.trim() || "");
  if (names.includes("Purchase order actions")) {
    await userEvent.setup().click(screen.getByRole("button", { name: "Purchase order actions" }));
    names.push(...(await screen.findAllByRole("menuitem")).map((m) => m.textContent?.trim() || ""));
  }
  view.unmount();
  return names.filter((n) => WATCHED.includes(n)).sort();
}

describe("Purchase orders: the page follows the grant each move needs", () => {
  it("a role that can only read sees no move at all", async () => {
    for (const which of Object.keys(ORDERS) as (keyof typeof ORDERS)[]) expect([which, await offered([], which)]).toEqual([which, []]);
  });

  it("A CLERK WITH `edit` MAY ISSUE AND ASK, AND IS NOT SHOWN THE DECISIONS", async () => {
    expect(await offered(["edit"], "draft")).toEqual(["Cancel the Order", "Edit", "Issue the Order"]);
    expect(await offered(["edit"], "issued")).toEqual(["Cancel the Order"]);
    expect(await offered(["edit"], "approved")).toEqual(["Cancel the Order", "Close Order", "Request Payment", "Request Unlock"]);
    expect(await offered(["edit"], "billed")).toEqual(["Close Order"]);
    expect(await offered(["edit"], "asked")).toEqual([]);
  });

  it("an approver without `edit` decides, and is not shown the clerk's moves", async () => {
    expect(await offered(["approve"], "issued")).toEqual(["Approve", "Reject"]);
    expect(await offered(["approve"], "asked")).toEqual(["Approve", "Reject"]);
    expect(await offered(["approve"], "draft")).toEqual([]);
    expect(await offered(["approve"], "approved")).toEqual([]);
  });

  it.each(["ceo", "unknown"] as const)("everything is offered to %s: the CEO, or while the server did not say", async (role) => {
    expect(await offered(role, "draft")).toEqual(["Cancel the Order", "Edit", "Issue the Order"]);
    expect(await offered(role, "issued")).toEqual(["Approve", "Cancel the Order", "Reject"]);
    expect(await offered(role, "approved")).toEqual(expect.arrayContaining(["Request Payment", "Receive Goods", "Request Unlock", "Close Order"]));
    expect(await offered(role, "asked")).toEqual(["Approve", "Reject"]);
  });
});

it("a row of the list only opens its order, whoever reads it", async () => {
  open("ceo", <PurchaseOrdersPage />, { path: "/procurement/purchase-orders", routes: { "/purchase-orders": Object.values(ORDERS) } });
  for (const { ref } of Object.values(ORDERS)) {
    const cell = (await screen.findAllByText(ref))[0];
    const row = cell.closest("tr") ?? cell.closest("li") ?? cell.closest("[role=row]");
    if (!row) throw new Error(`no row for ${ref}`);
    // The one that is there is the row itself: its number opens the order.
    expect(within(row as HTMLElement).queryAllByRole("button").map((b) => b.textContent)).toEqual([ref]);
    expect(within(row as HTMLElement).queryAllByRole("link")).toEqual([]);
  }
});
