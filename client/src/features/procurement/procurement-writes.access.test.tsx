/**
 * PAYABLES AND RECEIPTS OFFER A WRITE ONLY TO A ROLE THAT HOLDS ITS GRANT.
 *
 * Both screens are MOD-61. A supplier invoice's Post and Reverse are
 * `POST /supplier-invoices/:id/{post,reverse}`, guarded with `approve`; its
 * Request Payment (15530, TRX-33) is `POST /cash-requests/from-source`, which
 * asks the invoice's own `edit`; a goods receipt's Send to warehouse is
 * `POST /goods-received/:id/send-to-warehouse`, guarded with `edit`. The rows
 * drew every one of them for a role that could only read the list (access
 * sweep, 08/12/2026).
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

// Hoisted above every import below, which is why the screens are imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SupplierInvoicesPage } from "./supplier-invoices";
import { GoodsReceivedPage } from "./goods-received";

const INVOICES = [
  { supplier_invoice_id: "si-draft-0001", ref: "SI-DRAFT", status: "DRAFT", amount_ttc: 100, approval: { waiting: false, by_chain: false, refused_because: null } },
  { supplier_invoice_id: "si-posted-001", ref: "SI-POSTED", status: "POSTED_LOCKED", amount_ttc: 100 },
];
const RECEIPTS = [{ grn_id: "grn-00000001", ref: "GRN-1", po_id: null, wms_inbound_id: null }];

function open(ui: React.ReactElement, actions: string[] | "ceo" | "unknown", path: string, routes: Record<string, unknown>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-61"],
          groups: [],
          byGroup: {},
          isCeo: actions === "ceo",
          version: "v",
          ...(Array.isArray(actions) ? { actions: { "MOD-61": actions } } : {}),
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
    { path, routes },
  );
}

/** The buttons drawn on one row, by name. */
async function buttonsOn(ref: string) {
  const cell = (await screen.findAllByText(ref))[0];
  const row = cell.closest("tr") ?? cell.closest("li") ?? cell.closest("[role=row]");
  if (!row) throw new Error(`no row for ${ref}`);
  return within(row as HTMLElement)
    .queryAllByRole("button")
    .map((b) => b.textContent?.trim() || "");
}

const invoices = (actions: string[] | "ceo" | "unknown") =>
  open(<SupplierInvoicesPage />, actions, "/payments/payables", { "/supplier-invoices": INVOICES });
const receipts = (actions: string[] | "ceo" | "unknown") =>
  open(<GoodsReceivedPage />, actions, "/procurement/goods-received", { "/goods-received": RECEIPTS });

describe("Supplier invoices: Post and Reverse follow MOD-61 approve, Request Payment follows edit", () => {
  it("draws them for a role that may approve", async () => {
    invoices(["approve"]);
    expect(await buttonsOn("SI-DRAFT")).toEqual(expect.arrayContaining(["Post"]));
    const posted = await buttonsOn("SI-POSTED");
    expect(posted).toEqual(expect.arrayContaining(["Reverse"]));
    // Nothing on this screen pays the invoice itself any more.
    expect(posted).not.toEqual(expect.arrayContaining(["Record payment"]));
  });

  it("draws Request Payment for a role that may edit the invoice", async () => {
    invoices(["edit"]);
    expect(await buttonsOn("SI-POSTED")).toEqual(expect.arrayContaining(["Request Payment"]));
  });

  it("DRAWS NONE OF THEM for a role that can only read, and keeps View", async () => {
    invoices([]);
    const draft = await buttonsOn("SI-DRAFT");
    const posted = await buttonsOn("SI-POSTED");
    expect(draft).not.toEqual(expect.arrayContaining(["Post"]));
    expect(posted).not.toEqual(expect.arrayContaining(["Request Payment"]));
    expect(posted).not.toEqual(expect.arrayContaining(["Reverse"]));
    expect(draft).toEqual(expect.arrayContaining(["View"]));
  });

  it("is not satisfied by `edit`", async () => {
    invoices(["edit", "create"]);
    expect(await buttonsOn("SI-DRAFT")).not.toEqual(expect.arrayContaining(["Post"]));
    expect(await buttonsOn("SI-POSTED")).not.toEqual(expect.arrayContaining(["Reverse"]));
  });

  it("the CEO, and an answer with no `actions`, are offered every step", async () => {
    for (const who of ["ceo", "unknown"] as const) {
      const { unmount } = invoices(who);
      expect(await buttonsOn("SI-POSTED")).toEqual(expect.arrayContaining(["Request Payment", "Reverse"]));
      unmount();
    }
  });
});

describe("Goods received: Send to warehouse follows MOD-61 edit", () => {
  it("draws it for a role that may edit", async () => {
    receipts(["edit"]);
    expect(await buttonsOn("GRN-1")).toEqual(expect.arrayContaining(["Send to warehouse"]));
  });

  it("DOES NOT DRAW IT for a role that can only read", async () => {
    receipts([]);
    const row = await buttonsOn("GRN-1");
    expect(row).not.toEqual(expect.arrayContaining(["Send to warehouse"]));
    expect(row).toEqual(expect.arrayContaining(["View"]));
  });

  it("is not satisfied by `approve`", async () => {
    receipts(["approve"]);
    expect(await buttonsOn("GRN-1")).not.toEqual(expect.arrayContaining(["Send to warehouse"]));
  });
});
