/**
 * One purchase order on its own page (APP-51).
 *
 *   1. it names the order from the response alone, so a link from an alert or a
 *      chat card opens it with no list behind;
 *   2. it says where the order stands and whose turn it is;
 *   3. whoever decides, decides here: through the chain when there is one, and
 *      with a reason when they refuse;
 *   4. a step that moves the order or money asks first;
 *   5. a desktop gets the page and a phone the sheet, and a new order opens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, fixtures, pageOf, renderScreen } from "@/test/screen-harness";
import { choose } from "@/test/choose";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({} as Record<string, unknown>));
  return { create: ok(), move: ok(), unlock: ok(), pay: ok(), decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) };
});
vi.mock("@/lib/procurement-api", async (original) => ({ ...(await original<object>()), createPurchaseOrder: h.create, transitionPO: h.move, unlockPurchaseOrder: h.unlock }));
vi.mock("@/lib/costing-api", async (original) => ({ ...(await original<object>()), requestPayment: h.pay }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { PurchaseOrder360Page } from "./purchase-order-360";
import { PurchaseOrdersPage } from "./purchase-orders";

const ID = "po-1";
const DRAFT = {
  po_id: ID, ref: null as string | null, status: "DRAFT", supplier_id: "s-1", supplier: { supplier_id: "s-1", name: "Supplier One" }, currency: "XAF",
  total_ht: 50000, total_vat: 9625, total_ttc: 59625, items: [{ dictionary_item_id: "i-1", label: "Lashing Straps", qty: 10, unit_price: 5000 }],
  dossier_id: "d-1", dossier_ref: "FILE-2026-0001", issues_for: { entity_id: "ent-2", name: "Second Company" },
  allowed_transitions: ["ISSUED_LOCKED", "CANCELLED"], allowed_unlock: [],
};
const ISSUED = { ...DRAFT, ref: "PO-2026-0007", status: "ISSUED_LOCKED", allowed_transitions: ["APPROVED_LOCKED", "DRAFT", "CANCELLED"] };
const waiting = (over = {}) => ({ approval_task_id: "t-1", on_record: false, waits_for: "Finance Manager", may_decide: true, can_override: false, ...over });

const page = (po: object = DRAFT, routes = {}) =>
  renderScreen(<PurchaseOrder360Page />, {
    path: `/procurement/purchase-orders/${ID}`,
    pattern: "/procurement/purchase-orders/:poId",
    routes: { [`/purchase-orders/${ID}`]: po, "/entities": [{ entity_id: "ent-1", code: "E1", legal_name: "First Company" }, { entity_id: "ent-2", code: "E2", legal_name: "Second Company" }], ...routes },
  });
const press = async (name: string) => userEvent.setup().click(await screen.findByRole("button", { name }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  fixtures.current = {};
  vi.unstubAllGlobals();
});

describe("Purchase order: what its page says", () => {
  it("names the order, what was ordered and what it is linked to, from the response alone", async () => {
    page(ISSUED);
    expect(await screen.findByRole("heading", { level: 1, name: "PO-2026-0007" })).toBeInTheDocument();
    expect(screen.getByText("Lashing Straps")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Supplier One/ })).toHaveAttribute("href", "/master/suppliers?focus=s-1");
    expect(screen.getByRole("link", { name: /FILE-2026-0001/ })).toHaveAttribute("href", "/operations/files/d-1");
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
  });

  it("goes by its supplier until it is approved and has a number (D1)", async () => {
    page({ ...ISSUED, ref: null });
    expect(await screen.findByRole("heading", { level: 1, name: "Purchase Order for Supplier One" })).toBeInTheDocument();
  });

  it("reads well with a screen reader, a refused draft and an open order alike", async () => {
    const refused = page({ ...DRAFT, refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "Wrong price" } });
    await screen.findByRole("heading", { level: 1 });
    expect(await axe(refused.container)).toHaveNoViolations();
    refused.unmount();
    const approved = page({
      ...ISSUED, status: "APPROVED_LOCKED", receipt: { state: "PART", items: [{ dictionary_item_id: "i-1", label: "Lashing Straps", ordered: 10, received: 4, to_come: 6 }] },
      money: { requested: 100, paid: 50, left: 59575, to_request: 59525 }, payments: [{ payment_id: "p-1", amount: 50, paid_on: "2026-12-29" }],
    });
    expect(await screen.findByText("4 of 10 arrived, 6 still to come")).toBeInTheDocument();
    expect(await axe(approved.container)).toHaveNoViolations();
  });

  it("says whose turn it is, and offers no strong button when it is somebody else's", async () => {
    page({ ...ISSUED, allowed_transitions: ["CANCELLED"], approval: waiting({ may_decide: false }) });
    expect(await screen.findByText("Waiting for approval: Finance Manager. It is locked while they decide.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("says why one came back, on the draft that is to be corrected", async () => {
    page({ ...DRAFT, ref: "PO-2026-0007", refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "The price is last year's." } });
    expect(await screen.findByText("Its approval was refused.")).toBeInTheDocument();
    expect(screen.getByText("The price is last year's.")).toBeInTheDocument();
    expect(screen.getByText(/Grace Mbarga, 30/)).toBeInTheDocument();
  });
});

describe("Purchase order: deciding it on its page", () => {
  it("answers the step of the chain that waits for this reader", async () => {
    page({ ...ISSUED, allowed_transitions: ["CANCELLED"], approval: waiting() });
    expect(await screen.findByText("It waits for your approval. Read it, then approve or reject it.")).toBeInTheDocument();
    await press("Approve");
    expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve");
    await press("Reject");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "reject"));
    expect(h.move).not.toHaveBeenCalled();
  });

  it("a step that checks it is answered with Validate: the server refuses the other word", async () => {
    page({ ...ISSUED, allowed_transitions: ["CANCELLED"], approval: waiting({ decision: "validate" }) });
    await press("Validate");
    expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "validate");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("once goods came, a request to unlock it can only be turned down", async () => {
    const user = userEvent.setup();
    page({ ...ISSUED, status: "UNLOCK_REQUESTED", allowed_transitions: [], allowed_unlock: ["DENY_UNLOCK"], approval: waiting({ on_record: true }) });
    await press("Keep It Locked");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Keep It Locked" }));
    await waitFor(() => expect(h.unlock).toHaveBeenCalledWith(ID, { action: "DENY_UNLOCK" }));
  });

  it("with no chain it is approved on the order, and refused with a reason", async () => {
    const user = userEvent.setup();
    page({ ...ISSUED, approval: waiting({ on_record: true }) });
    await press("Approve");
    await waitFor(() => expect(h.move).toHaveBeenCalledWith(ID, "APPROVED_LOCKED", {}));
    await press("Reject");
    const box = await screen.findByRole("dialog", { name: "Reject PO-2026-0007?" });
    expect(within(box).getByRole("button", { name: "Reject the Order" })).toBeDisabled();
    await user.type(within(box).getByRole("textbox"), "The price is last year's.");
    await user.click(within(box).getByRole("button", { name: "Reject the Order" }));
    await waitFor(() => expect(h.move).toHaveBeenLastCalledWith(ID, "DRAFT", { reason: "The price is last year's." }));
    expect(h.decide).not.toHaveBeenCalled();
  });

  it("answers a request to unlock it, and asks before it opens it", async () => {
    const user = userEvent.setup();
    page({ ...ISSUED, status: "UNLOCK_REQUESTED", unlock_reason: "Two more straps are needed", allowed_transitions: [], allowed_unlock: ["UNLOCK", "DENY_UNLOCK"] });
    expect(await screen.findByText("Two more straps are needed")).toBeInTheDocument();
    await press("Approve");
    expect(h.unlock).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Unlock the Order" }));
    await waitFor(() => expect(h.unlock).toHaveBeenCalledWith(ID, { action: "UNLOCK" }));
  });
});

describe("Purchase order: its next step", () => {
  it("issues it for the company of its file, once the reader agrees", async () => {
    const user = userEvent.setup();
    page();
    await press("Issue the Order");
    const box = await screen.findByRole("dialog", { name: "Issue This Purchase Order?" });
    expect(await within(box).findByRole("combobox", { name: /Company/ })).toHaveTextContent("Second Company");
    expect(h.move).not.toHaveBeenCalled();
    await choose(within(box).getByRole("combobox", { name: /Company/ }), "ent-1");
    await user.click(within(box).getByRole("button", { name: "Issue the Order" }));
    await waitFor(() => expect(h.move).toHaveBeenCalledWith(ID, "ISSUED_LOCKED", expect.objectContaining({ entity_id: "ent-1" })));
  });

  it("does not ask for the company of one that has its number", async () => {
    const user = userEvent.setup();
    page({ ...DRAFT, ref: "PO-2026-0007" });
    await press("Issue the Order");
    const box = await screen.findByRole("dialog", { name: "Issue PO-2026-0007 Again?" });
    expect(within(box).queryByRole("combobox")).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Issue the Order" }));
    await waitFor(() => expect(h.move).toHaveBeenCalled());
    expect(h.move.mock.calls[0][2]).not.toHaveProperty("entity_id");
  });

  it("asks for the supplier first when it has none", async () => {
    page({ ...DRAFT, supplier_id: null, supplier: null });
    await press("Choose the Supplier");
    expect(await screen.findByRole("dialog", { name: "Edit Purchase Order" })).toBeInTheDocument();
  });

  it("asks for its payment with what is left to ask, beside receiving it", async () => {
    const user = userEvent.setup();
    page({
      ...ISSUED, status: "APPROVED_LOCKED", allowed_transitions: ["CLOSED", "CANCELLED"], allowed_unlock: ["REQUEST_UNLOCK"],
      receipt: { state: "NONE", items: [] }, money: { requested: 0, paid: 0, left: 59625, to_request: 59625 },
    });
    expect(await screen.findByRole("button", { name: "Receive Goods" })).toBeInTheDocument();
    await press("Purchase order actions");
    const items = (await screen.findAllByRole("menuitem")).map((m) => m.textContent);
    // What cannot be undone is last.
    expect(items).toEqual(["Request Payment", "Close Order", "Print", "Cancel the Order"]);
    await user.click(screen.getByRole("menuitem", { name: "Request Payment" }));
    const box = await screen.findByRole("dialog", { name: "Request Payment" });
    expect(within(box).getByRole("spinbutton")).toHaveValue(59625);
    await user.click(within(box).getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledWith({ source_kind: "PURCHASE_ORDER", source_id: ID, amount: 59625 }));
  });

  it("asks to unlock an approved one with a reason, from the padlock", async () => {
    const user = userEvent.setup();
    page({ ...ISSUED, status: "APPROVED_LOCKED", allowed_transitions: ["CLOSED", "CANCELLED"], allowed_unlock: ["REQUEST_UNLOCK"], receipt: { state: "NONE", items: [] } });
    await press("Request Unlock");
    const box = await screen.findByRole("dialog");
    await user.type(within(box).getByRole("textbox"), "Two more straps");
    await user.click(within(box).getByRole("button", { name: "Request Unlock" }));
    await waitFor(() => expect(h.unlock).toHaveBeenCalledWith(ID, { action: "REQUEST_UNLOCK", reason: "Two more straps" }));
  });
});

describe("Purchase orders: the list", () => {
  const Probe = () => {
    const at = useLocation();
    return <output data-testid="at">{at.pathname + at.search}</output>;
  };
  const list = (routes = {}) =>
    renderScreen(
      <>
        <PurchaseOrdersPage />
        <Probe />
      </>,
      { path: "/procurement/purchase-orders", routes: { [`/purchase-orders/${ID}`]: ISSUED, "/purchase-orders": [{ ...ISSUED, supplier_name: "Supplier One" }], ...routes } },
    );
  const at = () => screen.getByTestId("at").textContent;

  it("a row opens the order's page", async () => {
    list();
    await userEvent.setup().click((await screen.findAllByRole("button", { name: "PO-2026-0007" }))[0]);
    expect(at()).toBe(`/procurement/purchase-orders/${ID}`);
  });

  it("an old link with ?focus= ends on the page too", async () => {
    renderScreen(
      <>
        <PurchaseOrdersPage />
        <Probe />
      </>,
      { path: `/procurement/purchase-orders?focus=${ID}`, routes: { "/purchase-orders": [ISSUED] } },
    );
    await waitFor(() => expect(at()).toBe(`/procurement/purchase-orders/${ID}`));
  });

  it("a phone opens it over the list", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
    list();
    await userEvent.setup().click((await screen.findAllByRole("button", { name: "PO-2026-0007" }))[0]);
    expect(await screen.findByRole("dialog", { name: "PO-2026-0007" })).toBeInTheDocument();
    expect(at()).toBe(`/procurement/purchase-orders?focus=${ID}`);
  });

  it("a tile shows only what it counts, asks the server for it, and keeps the other counts", async () => {
    const asked: string[] = [];
    list({
      "/purchase-orders": (path: string) => {
        asked.push(path);
        return pageOf([ISSUED], { all: 15, draft: 4, issued_locked: 3, approved_locked: 7, unlock_requested: 1, spend: 100 }, path.includes("status=") ? 3 : 15);
      },
    });
    await userEvent.setup().click(await screen.findByRole("button", { name: /^To Approve/ }));
    await waitFor(() => expect(asked.some((p) => p.includes("status=ISSUED_LOCKED"))).toBe(true));
    expect(screen.getByRole("button", { name: /^To Approve/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Drafts: 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All Orders: 15" })).toBeInTheDocument();
  });

  it("searches on the server, over every order", async () => {
    const asked: string[] = [];
    list({
      "/purchase-orders": (path: string) => {
        asked.push(path);
        return [ISSUED];
      },
    });
    await userEvent.setup().type(await screen.findByRole("searchbox", { name: "Search purchase orders" }), "straps");
    await waitFor(() => expect(asked.some((p) => p.includes("q=straps"))).toBe(true));
  });
});
