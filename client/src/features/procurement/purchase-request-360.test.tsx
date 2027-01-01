/**
 * One purchase request on its own page, and the list it opens from (APP-51).
 *
 *   1. it names the request from the response alone, so a link from an alert or
 *      a chat card opens it with no list behind;
 *   2. it says where the request stands and whose turn it is;
 *   3. it is corrected, submitted, approved, refused, ordered and finished here,
 *      each only for whoever may (MOD-62: correcting, submitting and finishing are
 *      `edit`, deciding is `approve`; making the order is MOD-60 `create`);
 *   4. the list has no action button on a row, searches, and filters by its
 *      totals; a request just written opens.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({} as Record<string, unknown>));
  return { move: ok(), create: ok(), update: ok(), asked: [] as string[], decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) };
});
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (original) => ({ ...(await original<object>()), transitionPR: h.move, createPurchaseRequest: h.create, updatePurchaseRequest: h.update }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { PurchaseRequest360Page } from "./purchase-request-360";
import { requestTitle } from "./purchase-request-model";
import { PurchaseRequestsPage } from "./purchase-requests";

const ID = "eeeeeeee-5";
const DRAFT = {
  pr_id: ID, ref: null as string | null, status: "DRAFT", asked_by: "Paul Eko", department: "Transport", justification: "Straps for the new trucks",
  created_at: "2026-12-20T09:00:00Z", total: 130000, order_state: "NONE", orders: [] as object[], refusal: null as object | null, approval: null as object | null,
  lines: [
    { dictionary_item_id: "i-1", label: "Lashing Straps", qty: 10, unit_price: 5000, ordered: 0, to_order: 10 },
    { dictionary_item_id: "i-2", label: "Tarpaulins", qty: 2, unit_price: 40000, ordered: 0, to_order: 2 },
  ],
};
const waits = (over = {}) => ({ approval_task_id: "t-1", on_record: false, waits_for: "General Manager", may_decide: true, can_override: false, ...over });
const SENT = { ...DRAFT, ref: "PR-2026-0004", status: "SUBMITTED" };
const APPROVED = { ...SENT, status: "APPROVED" };
const PARTLY = {
  ...APPROVED, order_state: "PART", orders: [{ po_id: "po-9", ref: "PO-2026-0009", status: "APPROVED_LOCKED" }],
  lines: [{ ...DRAFT.lines[0], ordered: 4, to_order: 6 }, { ...DRAFT.lines[1], ordered: 2, to_order: 0 }],
};

type Grants = Record<string, string[]> | "ceo";
const shelled = (ui: React.ReactElement, grants: Grants, at: { path: string; pattern?: string }, routes: Record<string, RouteFixture>) =>
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: grants === "ceo" ? ["MOD-60", "MOD-62"] : Object.keys(grants), groups: [], byGroup: {}, isCeo: grants === "ceo", version: "v", ...(grants === "ceo" ? {} : { actions: grants }) } as unknown as NavAccess,
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { ...at, routes },
  );
const page = (pr: object, grants: Grants = "ceo") =>
  shelled(<PurchaseRequest360Page />, grants, { path: `/procurement/purchase-requests/${ID}`, pattern: "/procurement/purchase-requests/:requestId" }, { [`/purchase-requests/${ID}`]: pr });
const press = async (name: string) => userEvent.setup().click(await screen.findByRole("button", { name }));
const more = async (name: string) => {
  await press("Purchase request actions");
  await userEvent.setup().click(await screen.findByRole("menuitem", { name }));
};
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Purchase request: what its page says", () => {
  it("names the request, who asked, what for, and the orders made from it, from the response alone", async () => {
    page(PARTLY);
    expect(await screen.findByRole("heading", { level: 1, name: "PR-2026-0004" })).toBeInTheDocument();
    expect(screen.getByText("Partly Ordered")).toBeInTheDocument();
    expect(screen.getByText("Straps for the new trucks")).toBeInTheDocument();
    expect(screen.getAllByText("130,000 XAF").length).toBeGreaterThan(0);
    expect(screen.getByText("4 of 10 ordered, 6 still to order")).toBeInTheDocument();
    expect(screen.getByText("All of it is ordered")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /PO-2026-0009/ })).toHaveAttribute("href", "/procurement/purchase-orders/po-9");
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/APPROVED_LOCKED|eeeeeeee/);
  });

  it("until it is approved and has its number, is named by who asked and what for", async () => {
    page(DRAFT);
    expect(await screen.findByRole("heading", { level: 1, name: "Purchase Request by Paul Eko, Straps for the new trucks" })).toBeInTheDocument();
    expect(requestTitle({ asked_by: "Paul Eko", justification: "Paper and toner for the front office, until the end of the school holidays" }))
      .toBe("Purchase Request by Paul Eko, Paper and toner for the front office, until the end of the…");
    expect(requestTitle({ asked_by: null, justification: " " })).toBe("Purchase Request");
  });

  it("sent back, it is a draft to correct, and says why", async () => {
    const { container } = page({ ...DRAFT, refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "There are straps left" } });
    expect(await screen.findByText("It came back. Correct it, then send it for approval again.")).toBeInTheDocument();
    expect(screen.getByText("Sent Back")).toBeInTheDocument();
    expect(screen.getByText("There are straps left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("refused for good, before a refusal sent it back, offers nothing more", async () => {
    page({ ...SENT, status: "REJECTED", refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "There are straps left" } });
    expect(await screen.findByText("Refused: nothing is ordered from it.")).toBeInTheDocument();
    expect(screen.getByText("There are straps left")).toBeInTheDocument();
    expect(screen.getByText(/Grace Mbarga, 30/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit|Make|Approve|Edit/ })).toBeNull();
  });
});

describe("Purchase request: what can be done on its page", () => {
  it("is submitted by whoever may correct one, and asks first", async () => {
    page(DRAFT, { "MOD-62": ["edit"] });
    await press("Submit for Approval");
    expect(h.move).not.toHaveBeenCalled();
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.move).toHaveBeenCalledWith(ID, "SUBMITTED"));
    expect(await screen.findByText("Sent for approval")).toBeInTheDocument();
  });

  it("is written again while it is a draft, from what it says now", async () => {
    page({ ...DRAFT, scope_id: null, department: null }, { "MOD-62": ["edit"] });
    await press("Edit");
    const form = await dialog();
    expect(form.getByLabelText(/^Justification/)).toHaveValue("Straps for the new trucks");
    expect(form.getByLabelText("Quantity, line 2")).toHaveValue(2);
    await userEvent.setup().clear(form.getByLabelText("Quantity, line 1"));
    await userEvent.setup().type(form.getByLabelText("Quantity, line 1"), "4");
    await userEvent.setup().click(form.getByRole("button", { name: "Remove line 2" }));
    await userEvent.setup().click(form.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith(ID, {
      scope_id: null, department: "", justification: "Straps for the new trucks",
      lines: [{ dictionary_item_id: "i-1", label: "Lashing Straps", qty: 4, unit_price: 5000 }],
    }));
  });

  it("is not written again once it is sent, nor by a reader who may not", async () => {
    const sent = page({ ...SENT, approval: waits({ may_decide: false }) });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    sent.unmount();
    page(DRAFT, { "MOD-62": ["approve"] });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("on a chain, the answer goes to the step that waits", async () => {
    page({ ...SENT, approval: waits() }, { "MOD-62": [] });
    expect(await screen.findByText("It waits for your approval. Read it, then approve or reject it.")).toBeInTheDocument();
    await press("Reject");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "reject"));
    expect(h.move).not.toHaveBeenCalled();
  });

  it("says whose turn it is to everybody else, the holder of the approve right included", async () => {
    page({ ...SENT, approval: waits({ may_decide: false }) }, { "MOD-62": ["approve", "edit"] });
    expect(await screen.findByText(/Waiting for approval: General Manager/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("with no chain, whoever may approve decides it here, and a refusal says why", async () => {
    page({ ...SENT, approval: waits({ on_record: true, waits_for: null }) }, { "MOD-62": ["approve"] });
    await press("Approve");
    await waitFor(() => expect(h.move).toHaveBeenCalledWith(ID, "APPROVED", {}));
    await press("Reject");
    const box = await dialog();
    const reject = box.getByRole("button", { name: "Reject the Request" });
    expect(reject).toBeDisabled();
    await userEvent.setup().type(box.getByRole("textbox"), "There are straps left");
    h.move.mockRejectedValueOnce(new ApiError("BAD_STATE", "Somebody answered it already.", 422));
    await userEvent.setup().click(reject);
    // What was typed stays beside the refusal of the server.
    expect(await box.findByText("Somebody answered it already.")).toBeInTheDocument();
    expect(box.getByRole("textbox")).toHaveValue("There are straps left");
    await userEvent.setup().click(reject);
    await waitFor(() => expect(h.move).toHaveBeenLastCalledWith(ID, "DRAFT", { reason: "There are straps left" }));
  });

  it("offers no answer to a reader who may not give one", async () => {
    page({ ...SENT, approval: waits({ on_record: true, waits_for: null }) }, { "MOD-62": ["edit"] });
    expect(await screen.findByText(/^Waiting for approval\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("offers the order only to whoever makes them", async () => {
    const reader = page(APPROVED, { "MOD-62": ["edit", "approve"], "MOD-60": [] });
    expect(await screen.findByText("Approved. The purchase order can be made from it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Make Order" })).toBeNull();
    reader.unmount();
    page(APPROVED, { "MOD-62": [], "MOD-60": ["create"] });
    expect(await screen.findByRole("button", { name: "Make Order" })).toBeInTheDocument();
  });

  it("is finished once nobody will order the rest, and asks first", async () => {
    page(PARTLY, { "MOD-62": ["edit"] });
    await screen.findByRole("heading", { level: 1 });
    await more("Nothing More to Order");
    expect(h.move).not.toHaveBeenCalled();
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Nothing More to Order" }));
    await waitFor(() => expect(h.move).toHaveBeenCalledWith(ID, "ORDERED"));
  });

  it("nothing of it ordered yet, it is not finished by hand", async () => {
    page(APPROVED);
    await press("Purchase request actions");
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Print"]);
  });
});

describe("Purchase Requests: the list", () => {
  const rows = [
    { ...DRAFT, orders: [], sent_back: true },
    { ...PARTLY, pr_id: "pr-2" },
  ];
  const list = (grants: Grants = "ceo") =>
    shelled(<PurchaseRequestsPage />, grants, { path: "/procurement/purchase-requests" }, {
      [`/purchase-requests/${ID}`]: DRAFT,
      "/purchase-requests": (path: string) => {
        h.asked.push(path);
        return rows;
      },
    });
  beforeEach(() => {
    h.asked = [];
  });

  it("has no action on a row: the row opens the request", async () => {
    list();
    const row = (await screen.findAllByText("Paul Eko"))[0].closest("tr") as HTMLElement;
    // The one button is the row's own, for the keyboard.
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^(View|Submit|Make Order|Nothing More to Order)$/ })).toBeNull();
    expect(screen.getAllByRole("link", { name: "PO-2026-0009" })[0]).toHaveAttribute("href", "/procurement/purchase-orders/po-9");
  });

  it("says which drafts came back, and counts the refused ones only where there are any", async () => {
    list();
    expect(within((await screen.findAllByText("Paul Eko"))[0].closest("tr") as HTMLElement).getByText("Sent Back")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^To Approve/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Rejected/ })).toBeNull();
  });

  it("searches, and shows one stage when its total is pressed", async () => {
    list();
    await userEvent.setup().type(await screen.findByRole("searchbox", { name: "Search purchase requests" }), "straps");
    await waitFor(() => expect(h.asked.some((p) => p.includes("q=straps"))).toBe(true));
    await userEvent.setup().click(screen.getByRole("button", { name: /^To Approve/ }));
    await waitFor(() => expect(h.asked.some((p) => p.includes("status=SUBMITTED"))).toBe(true));
  });

  it("offers New Request only to whoever may write one", async () => {
    list({ "MOD-62": ["edit"] });
    await screen.findAllByText("Paul Eko");
    expect(screen.queryByRole("button", { name: "New Request" })).toBeNull();
  });
});
