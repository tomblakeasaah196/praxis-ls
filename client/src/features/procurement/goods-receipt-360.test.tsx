/**
 * One goods receipt on its own page, and the list it opens from (APP-51).
 *
 *   1. it names the receipt from the response alone, so a link from an alert or a
 *      chat card opens it with no list behind;
 *   2. it says where the goods went and where the approval of its paper stands:
 *      the goods count whatever is answered, so the approval holds nothing back;
 *   3. sending to the warehouse, the delivery note and Send for Approval ask
 *      first and follow MOD-61 `edit`, which `approve` does not stand for;
 *   4. the list has no action button on a row.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({} as Record<string, unknown>));
  return { send: ok(), ask: ok(), link: ok(), asked: [] as string[], decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) };
});
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (original) => ({ ...(await original<object>()), sendGrnToWarehouse: h.send, linkReceiptDeliveryNote: h.link }));
vi.mock("@/lib/document-api", async (original) => ({ ...(await original<object>()), askPaperApproval: h.ask }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { GoodsReceipt360Page } from "./goods-receipt-360";
import { GoodsReceivedPage } from "./goods-received";

const ID = "ffffffff-6";
const NOTE = { delivery_note_id: "dn-1", ref: "DN-2026-0007", status: "DELIVERED", received_at: "2026-12-28T10:00:00Z", proof: "SIGNED", accepted: true };
const RECEIPT = {
  grn_id: ID, ref: "GRN-2026-0003", po_id: "po-1", order_ref: "PO-2026-0009", supplier_id: "sup-1", supplier_name: "Example Supplies", company_name: "Demo Freight SARL",
  received_by_name: "Paul Eko", received_on: "2026-12-29", supplier_invoice_ref: "FT-10", note: "Left at the gate", wms_inbound_id: null as string | null, line_count: 1,
  lines: [{ label: "Lashing Straps", ordered: 10, received: 4, condition: "Two wet" }], delivery_note: null as object | null, wms_inbound: null as object | null, paper: null as object | null, approval: null as object | null,
};
const WAITS = { approval_task_id: "t-1", on_record: false, waits_for: "General Manager", may_decide: true, can_override: false };

type Role = string[] | "ceo";
const shelled = (ui: React.ReactElement, role: Role, at: { path: string; pattern?: string }, routes: Record<string, RouteFixture>) =>
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-61"], groups: [], byGroup: {}, isCeo: role === "ceo", version: "v", ...(role === "ceo" ? {} : { actions: { "MOD-61": role } }) } as unknown as NavAccess,
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { ...at, routes },
  );
const page = (grn: object = RECEIPT, role: Role = "ceo") =>
  shelled(<GoodsReceipt360Page />, role, { path: `/procurement/goods-received/${ID}`, pattern: "/procurement/goods-received/:receiptId" }, { [`/goods-received/${ID}`]: grn });
const press = async (name: string) => userEvent.setup().click(await screen.findByRole("button", { name }));
const menu = async () => {
  await press("Goods receipt actions");
  return (await screen.findAllByRole("menuitem")).map((m) => m.textContent);
};
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Goods receipt: what its page says", () => {
  it("names the receipt, what arrived and what it is linked to, from the response alone", async () => {
    const { container } = page({ ...RECEIPT, wms_inbound_id: "in-1", wms_inbound: { grn_inbound_id: "in-1", doc_number: "WR-2026-0001", qa_status: "HOLD", putaway_location: null } });
    expect(await screen.findByRole("heading", { level: 1, name: "GRN-2026-0003" })).toBeInTheDocument();
    expect(screen.getByText("Lashing Straps")).toBeInTheDocument();
    expect(screen.getAllByText("Two wet").length).toBeGreaterThan(0);
    expect(screen.getByText("Paul Eko")).toBeInTheDocument();
    expect(screen.getByText("Left at the gate")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /PO-2026-0009/ })).toHaveAttribute("href", "/procurement/purchase-orders/po-1");
    expect(screen.getByRole("link", { name: /WR-2026-0001/ })).toHaveAttribute("href", "/documents/GRN/in-1");
    expect(screen.getByText("These goods were sent to the warehouse, which checks them and puts them away.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/ffffffff|HOLD/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is never named by a raw id", async () => {
    page({ ...RECEIPT, ref: null });
    expect(await screen.findByRole("heading", { level: 1, name: "Goods Received Note" })).toBeInTheDocument();
  });

  it("says why its paper was refused, and by whom", async () => {
    page({ ...RECEIPT, paper: { state: "REFUSED", by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "The count is wrong" } });
    expect(await screen.findByText("The count is wrong")).toBeInTheDocument();
    expect(screen.getByText(/Grace Mbarga, 30/)).toBeInTheDocument();
  });
});

describe("Goods receipt: what can be done on its page", () => {
  it("is sent to the warehouse once, and asks first", async () => {
    page(RECEIPT, ["edit"]);
    await press("Send to the Warehouse");
    expect(h.send).not.toHaveBeenCalled();
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Send to the Warehouse" }));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith(ID));
    expect(await screen.findByText("Sent to the warehouse.")).toBeInTheDocument();
  });

  it("offers a reader without `edit` the paper alone, and `approve` does not stand for it", async () => {
    for (const role of [[], ["approve"]]) {
      const { unmount } = page({ ...RECEIPT, paper: { state: "UNSENT" } }, role);
      expect(await screen.findByRole("button", { name: "View" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
      expect(await menu()).toEqual(["Print"]);
      unmount();
    }
  });

  it("its paper is answered here, and the goods go on moving meanwhile", async () => {
    page({ ...RECEIPT, paper: { state: "WAITING" }, approval: WAITS }, ["edit"]);
    await press("Approve");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve"));
    expect(await menu()).toEqual(["Send to the Warehouse", "Add Delivery Note", "Print"]);
  });

  it("says who its paper waits for", async () => {
    page({ ...RECEIPT, paper: { state: "WAITING" }, approval: { ...WAITS, may_decide: false } });
    expect(await screen.findByText("Its paper waits for approval: General Manager.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("a refused paper is sent again, behind the goods' own step", async () => {
    page({ ...RECEIPT, paper: { state: "REFUSED", by: null, at: null, note: "The count is wrong" } }, ["edit"]);
    await screen.findByRole("button", { name: "Send to the Warehouse" });
    expect(await menu()).toEqual(["Send for Approval", "Add Delivery Note", "Print"]);
    await userEvent.setup().click(screen.getByRole("menuitem", { name: "Send for Approval" }));
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(h.ask).toHaveBeenCalledWith("GOODS_RECEIVED", ID));
  });

  it("made before papers were approved, and gone to the client: the paper is what is left to send", async () => {
    page({ ...RECEIPT, delivery_note: NOTE, paper: { state: "UNSENT" } }, ["edit"]);
    expect(await screen.findByRole("button", { name: "Send for Approval" })).toBeInTheDocument();
    expect(await menu()).toEqual(["Change the Delivery Note", "Print"]);
  });
});

describe("Goods Received: the list", () => {
  const list = (role: Role = "ceo") => {
    h.asked = [];
    return shelled(<GoodsReceivedPage />, role, { path: "/procurement/goods-received" }, {
      "/goods-received": (path: string) => {
        h.asked.push(path);
        return [RECEIPT, { ...RECEIPT, grn_id: "grn-2", ref: "GRN-2026-0002", delivery_note: NOTE }];
      },
    });
  };

  it("has no action on a row: the row opens the receipt", async () => {
    list();
    const row = (await screen.findAllByText("GRN-2026-0003"))[0].closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^(View|Add Delivery Note|Change|Send to warehouse)$/ })).toBeNull();
    expect(within(row).getByText("Not Sent to the Warehouse")).toBeInTheDocument();
  });

  it("searches, and shows where the goods went when a total is pressed", async () => {
    list();
    await userEvent.setup().type(await screen.findByRole("searchbox", { name: "Search goods received" }), "straps");
    await waitFor(() => expect(h.asked.some((p) => p.includes("q=straps"))).toBe(true));
    await userEvent.setup().click(screen.getByRole("button", { name: /^Delivered to the Client/ }));
    await waitFor(() => expect(h.asked.some((p) => p.includes("state=DELIVERED"))).toBe(true));
  });

  it("offers to record goods only to whoever may", async () => {
    list(["edit"]);
    await screen.findAllByText("GRN-2026-0003");
    expect(screen.queryByRole("button", { name: "Record Goods Received" })).toBeNull();
  });
});
