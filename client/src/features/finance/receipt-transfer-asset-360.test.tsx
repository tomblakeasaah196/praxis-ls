/**
 * A payment received, a transfer between two accounts and a fixed asset, each on
 * its own page, and the lists they open from (APP-51).
 *
 * Every action of the windows they had is on the page, asks first, and follows
 * the grant its route asks. The row only opens the record.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { rowOffers } from "@/test/register-row";
import { pageOf, renderScreen, type RouteFixture } from "@/test/screen-harness";

const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({} as Record<string, unknown>));
  return {
    ask: ok(), pay: ok(), post: ok(), use: ok(),
    submit: ok(), approve: ok(), reject: ok(), reopen: ok(), send: ok(), both: ok(), receive: ok(), cancel: ok(), draft: ok(),
    depreciate: ok(), dispose: ok(), update: ok(),
    decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)),
    asked: [] as string[],
  };
});
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock({ user_id: "me" }));
vi.mock("@/lib/document-api", async (original) => ({ ...(await original<object>()), askPaperApproval: h.ask }));
vi.mock("@/lib/costing-api", async (original) => ({ ...(await original<object>()), requestPayment: h.pay }));
vi.mock("@/lib/finance-api", async (original) => ({
  ...(await original<object>()), postReceipt: h.post, allocateReceipt: h.use, depreciateAsset: h.depreciate, disposeAsset: h.dispose, updateAsset: h.update,
}));
vi.mock("@/lib/treasury-transfers-api", async (original) => ({
  ...(await original<object>()), submitTransfer: h.submit, approveTransfer: h.approve, rejectTransfer: h.reject, reopenTransfer: h.reopen,
  sendTransfer: h.send, sendAndReceiveTransfer: h.both, receiveTransfer: h.receive, cancelTransfer: h.cancel, createTransfer: h.draft,
}));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { todayISO } from "@/lib/format";
import { Asset360Page } from "./asset-360";
import { AssetsPage } from "./assets";
import { Receipt360Page } from "./receipt-360";
import { ReceivablesPage } from "./receivables";
import { Transfer360Page } from "./transfer-360";
import { TreasuryTransfersPage } from "./treasury-transfers";

type Role = string[] | "ceo";
const Here = () => <output aria-label="Here">{useLocation().pathname + useLocation().search}</output>;
const at = () => screen.getByLabelText("Here").textContent;
function show(module: string, ui: React.ReactElement, role: Role, options: Parameters<typeof renderScreen>[1]) {
  const ceo = role === "ceo";
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: [module], groups: [], byGroup: {}, isCeo: ceo, version: "v", ...(ceo ? {} : { actions: { [module]: role } }) } as unknown as NavAccess,
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
      <Here />
    </ShellContext.Provider>,
    options,
  );
}
const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const menu = async (name: string) => {
  await press(name);
  return (await screen.findAllByRole("menuitem")).map((m) => m.textContent);
};
const pick = async (name: string) => userEvent.click(await screen.findByRole("menuitem", { name }));
const dialog = async () => within(await screen.findByRole("dialog"));
const answer = async (name: string) => userEvent.click((await dialog()).getByRole("button", { name }));
const WAITS = { approval_task_id: "t-1", on_record: false, waits_for: "General Manager", may_decide: true, can_override: false };

beforeEach(() => {
  vi.clearAllMocks();
  h.asked = [];
  h.pay.mockResolvedValue({ doc_number: "PAY-2026-0009" });
});

/* ── Receipts ──────────────────────────────────────────────────────────────── */

const RECEIPT_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const INVOICE = "dddddddd-1111-4111-8111-111111111111";
const RECEIPT = {
  receipt_id: RECEIPT_ID, doc_number: "REC-2026-0004" as string | null, status: "POSTED_LOCKED", client_id: "c-1", client_name: "Example Imports", entity_name: "Demo Freight SARL",
  method: "BANK", amount: 500000, received_on: "2026-12-29", left_to_use: 120000, account_label: "Main Bank", treasury_account_id: "ta-1", entry_id: "je-1",
  allocations: [{ allocation_id: "al-1", invoice_id: INVOICE, doc_number: "INV-2026-0012", amount: 380000 }],
  open_invoices: [{ invoice_id: INVOICE, doc_number: "INV-2026-0013", balance_due: 90000, invoice_date: "2026-12-20" }], paper: null as object | null, approval: null as object | null,
};
const receipt = (over: object = {}, role: Role = "ceo") =>
  show("MOD-52", <Receipt360Page />, role, {
    path: `/billing/receipts/${RECEIPT_ID}`, pattern: "/billing/receipts/:receiptId", routes: { [`/receivables/${RECEIPT_ID}`]: { ...RECEIPT, ...over } },
  });

describe("A payment received: its page", () => {
  it("says where the money is, which invoices it paid and what is left of it", async () => {
    const { container } = receipt();
    expect(await screen.findByRole("heading", { level: 1, name: "REC-2026-0004" })).toBeInTheDocument();
    expect(screen.getByText("In the books. 120,000 XAF of it pays no invoice yet: it stays in the client's favour until you use it on one.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "INV-2026-0012" })).toHaveAttribute("href", `/billing/invoices/${INVOICE}`);
    expect(screen.getByRole("link", { name: /Ageing/ })).toHaveAttribute("href", "/billing/invoices?view=ageing");
    expect(document.body).not.toHaveTextContent(/POSTED_LOCKED/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("a draft is named by who paid, and is posted after the question", async () => {
    receipt({ status: "DRAFT", doc_number: null, left_to_use: 0, allocations: [], entry_id: null }, ["approve"]);
    expect(await screen.findByRole("heading", { level: 1, name: "Receipt from Example Imports" })).toBeInTheDocument();
    await press("Post Receipt");
    expect(h.post).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("offers posting and using it only to whoever approves receipts", async () => {
    for (const over of [{}, { status: "DRAFT", left_to_use: 0 }]) {
      const { unmount } = receipt(over, ["edit"]);
      expect(await screen.findByRole("button", { name: "View" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^(Post Receipt|Use on an Invoice)$/ })).toBeNull();
      unmount();
    }
  });

  it("puts what is left on an invoice", async () => {
    receipt({}, ["approve"]);
    await press("Use on an Invoice");
    expect((await dialog()).getByText(/120,000 XAF left on this receipt/)).toBeInTheDocument();
  });

  it("its paper is answered here, and the money goes on moving meanwhile", async () => {
    receipt({ paper: { state: "WAITING" }, approval: WAITS }, ["approve"]);
    await press("Approve");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve"));
    expect(await menu("Receipt actions")).toEqual(["Use on an Invoice", "Print"]);
  });

  it("a refused paper says why, and is sent again", async () => {
    receipt({ left_to_use: 0, paper: { state: "REFUSED", by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "Wrong account" } }, ["edit"]);
    expect(await screen.findByText("Wrong account")).toBeInTheDocument();
    await press("Send for Approval");
    await answer("Send for Approval");
    await waitFor(() => expect(h.ask).toHaveBeenCalledWith("PAYMENT_RECEIPT", RECEIPT_ID));
  });

  it("whoever records receipts attaches the slip that did not upload", async () => {
    receipt({ left_to_use: 0 }, ["create"]);
    await screen.findByRole("heading", { level: 1 });
    expect(await menu("Receipt actions")).toEqual(["Attach the Bank Slip", "Print"]);
  });

  it("one that was reversed offers nothing but its paper", async () => {
    receipt({ status: "REVERSED", left_to_use: 0 });
    expect(await screen.findByText("This Receipt Was Reversed")).toBeInTheDocument();
    expect(screen.queryByText("Invoices Paid")).toBeNull();
    expect(await menu("Receipt actions")).toEqual(["Print"]);
  });
});

describe("Ageing: the payments received", () => {
  const list = (path = "/billing/invoices?view=ageing") =>
    show("MOD-52", <ReceivablesPage />, "ceo", {
      path,
      routes: {
        "/receivables": (path: string) => {
          h.asked.push(path);
          return pageOf([RECEIPT, { ...RECEIPT, receipt_id: "r-2", doc_number: null, status: "DRAFT", client_name: "Other Trading" }], { all: 7, draft: 2, posted_locked: 4, reversed: 1 });
        },
        "/receivables/ageing": { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
      } as Record<string, RouteFixture>,
    });

  it("has no button on a row: the row opens the receipt", async () => {
    list();
    const { open, buttons } = await rowOffers("REC-2026-0004");
    expect(buttons).toEqual([]);
    await userEvent.click(open);
    await waitFor(() => expect(at()).toBe(`/billing/receipts/${RECEIPT_ID}`));
  });

  it("a link of before its page existed opens the receipt there", async () => {
    list(`/billing/invoices?view=ageing&focus=${RECEIPT_ID}`);
    await waitFor(() => expect(at()).toBe(`/billing/receipts/${RECEIPT_ID}`));
  });

  it("counts every page, and a total shows only its own without leaving the view", async () => {
    list();
    await press("To Post: 2");
    await waitFor(() => expect(h.asked.at(-1)).toContain("status=DRAFT"));
    expect(at()).toContain("view=ageing");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search receipts" }), "other");
    await waitFor(() => expect(h.asked.at(-1)).toContain("q=other"));
  });
});

/* ── Transfers ─────────────────────────────────────────────────────────────── */

const TRANSFER_ID = "bbbbbbbb-1111-4111-8111-111111111111";
const TRANSFER = {
  treasury_transfer_id: TRANSFER_ID, doc_number: null as string | null, status: "DRAFT", created_by: "me", submitted_by: null, source_account_id: "ta-1", target_account_id: "ta-2",
  source_label: "Main Bank", source_kind: "BANK", target_label: "Head Office Cash", target_kind: "CASH", target_custodian_name: null, amount: 250000, currency: "XAF", target_amount: 250000, target_currency: "XAF",
  fee_amount: 0, purpose: "Petty cash for January", planned_on: "2026-12-30", slip_vault_ids: [], fee_request_id: null, shortfall_request_id: null, send_entry_id: null, receive_entry_id: null,
  counted_amount: null, warnings: [], created_at: "2026-12-29T10:00:00Z", approval: null as object | null,
};
const transfer = (over: object = {}, role: Role = "ceo") =>
  show("MOD-82", <Transfer360Page />, role, {
    path: `/treasury/transfers/${TRANSFER_ID}`, pattern: "/treasury/transfers/:transferId", routes: { [`/treasury-transfers/${TRANSFER_ID}`]: { ...TRANSFER, ...over } },
  });

describe("A transfer: its page", () => {
  it("is named by its two accounts until it has a number, and says them once", async () => {
    const { container, unmount } = transfer({ status: "SUBMITTED", created_by: "other" });
    expect(await screen.findByRole("heading", { level: 1, name: "Transfer from Main Bank to Head Office Cash" })).toBeInTheDocument();
    expect(screen.queryByText(/Main Bank → Head Office Cash/)).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
    unmount();
    transfer({ status: "APPROVED", doc_number: "TRF-2027-0003" });
    expect(await screen.findByRole("heading", { level: 1, name: "TRF-2027-0003" })).toBeInTheDocument();
    expect(screen.getByText(/Main Bank → Head Office Cash/)).toBeInTheDocument();
  });

  it("says what a draft is for, in words", async () => {
    const { container } = transfer();
    expect(await screen.findByRole("heading", { level: 1, name: "Transfer from Main Bank to Head Office Cash" })).toBeInTheDocument();
    expect(screen.getByText("A draft: it can still be corrected. No money moves before somebody else approves it.")).toBeInTheDocument();
    expect(screen.getByText("Petty cash for January")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/DRAFT/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("a draft is sent for approval after the question, edited, or cancelled", async () => {
    transfer({}, ["edit"]);
    await press("Submit for Approval");
    expect(h.submit).not.toHaveBeenCalled();
    expect((await dialog()).getByText(/It takes its number once it is approved/)).toBeInTheDocument();
    await answer("Submit for Approval");
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(TRANSFER_ID));
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(await menu("Transfer actions")).toEqual(["Cancel Transfer"]);
    await pick("Cancel Transfer");
    await answer("Cancel Transfer");
    await waitFor(() => expect(h.cancel).toHaveBeenCalledWith(TRANSFER_ID, undefined));
  });

  it("whoever raised it never approves it, and reads why no button is there", async () => {
    transfer({ status: "SUBMITTED" });
    expect(await screen.findByText("You raised this transfer, so someone else approves it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Approve|Reject)$/ })).toBeNull();
  });

  it("with no chain, whoever may approve transfers decides it here, and is asked first", async () => {
    transfer({ status: "SUBMITTED", created_by: "other" }, ["approve"]);
    await press("Approve");
    expect(h.approve).not.toHaveBeenCalled();
    await answer("Approve");
    await waitFor(() => expect(h.approve).toHaveBeenCalledWith(TRANSFER_ID));
    await press("Reject");
    const box = await dialog();
    expect(box.getByRole("button", { name: "Reject" })).toBeDisabled();
    await userEvent.type(box.getByLabelText(/^Reason for Rejection/), "Not this month");
    await answer("Reject");
    await waitFor(() => expect(h.reject).toHaveBeenCalledWith(TRANSFER_ID, "Not this month"));
    expect(h.decide).not.toHaveBeenCalled();
  });

  it("on a chain, the answer goes to its step", async () => {
    transfer({ status: "SUBMITTED", created_by: "other", approval: WAITS }, ["view"]);
    await press("Approve");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve"));
    expect(h.approve).not.toHaveBeenCalled();
  });

  it("a refused one says why and is reopened", async () => {
    transfer({ status: "REJECTED", rejected_by_name: "Grace Mbarga", rejected_at: "2026-12-30T10:00:00Z", rejection_reason: "Wrong box" }, ["edit"]);
    expect(await screen.findByText("Wrong box")).toBeInTheDocument();
    await press("Reopen as Draft");
    expect((await dialog()).queryByText(/number/)).toBeNull();
    await answer("Reopen as Draft");
    await waitFor(() => expect(h.reopen).toHaveBeenCalledWith(TRANSFER_ID));
  });

  it("the money is sent on a day, with what the fee becomes", async () => {
    transfer({ status: "APPROVED", doc_number: "TRF-2026-0003", fee_amount: 2500 }, ["disburse"]);
    await press("Send the Money");
    expect((await dialog()).getByText(/The bank's fee becomes a payment request/)).toBeInTheDocument();
    await answer("Send the Money");
    await waitFor(() => expect(h.send).toHaveBeenCalledWith(TRANSFER_ID, todayISO()));
  });

  it("between two banks it is sent and received in one step", async () => {
    transfer({ status: "APPROVED", target_kind: "BANK" }, ["disburse"]);
    await screen.findByRole("button", { name: "Send the Money" });
    expect(await menu("Transfer actions")).toEqual(["Send and Receive"]);
    await pick("Send and Receive");
    await answer("Send and Receive");
    await waitFor(() => expect(h.both).toHaveBeenCalledWith(TRANSFER_ID));
  });

  it("in transit, its arrival is confirmed by whoever moves money", async () => {
    const { unmount } = transfer({ status: "IN_TRANSIT" }, ["edit", "approve"]);
    await screen.findByText(/It is in transit until somebody confirms/);
    expect(screen.queryByRole("button", { name: "Confirm Receipt" })).toBeNull();
    unmount();
    transfer({ status: "IN_TRANSIT" }, ["disburse"]);
    await press("Confirm Receipt");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("links the payment requests its losses became", async () => {
    transfer({ status: "RECEIVED", fee_request_id: "cr-1", fee_request_number: "PAY-2026-0003", fee_request_status: "APPROVED" });
    expect(await screen.findByRole("link", { name: /PAY-2026-0003/ })).toHaveAttribute("href", "/payments/requests/cr-1");
  });
});

describe("Transfers: the list", () => {
  const list = (role: Role = "ceo", path = "/treasury/transfers") =>
    show("MOD-82", <TreasuryTransfersPage />, role, {
      path,
      routes: {
        "/treasury-transfers": (asked: string) => {
          h.asked.push(asked);
          return pageOf([{ ...TRANSFER, doc_number: "TRF-2026-0003", status: "APPROVED" }], { all: 9, draft: 1, submitted: 2, approved: 3, in_transit: 1 });
        },
        "/treasury-transfers/kpis": { to_approve: 2, to_send: 3, in_transit: 1, in_transit_value: 400000, received_this_month: 5 },
      } as Record<string, RouteFixture>,
    });

  it("has no button on a row: the row opens the transfer", async () => {
    list();
    const { open, buttons } = await rowOffers("TRF-2026-0003");
    expect(buttons).toEqual([]);
    await userEvent.click(open);
    await waitFor(() => expect(at()).toBe(`/treasury/transfers/${TRANSFER_ID}`));
  });

  it("each stage is a total that shows only its own, and a link to one opens it", async () => {
    list("ceo", "/treasury/transfers?view=to-approve");
    expect(await screen.findByRole("button", { name: "To Approve: 2" })).toHaveAttribute("aria-pressed", "true");
    expect(h.asked.at(-1)).toContain("view=to-approve");
    await press("In Transit: 1");
    await waitFor(() => expect(h.asked.at(-1)).toContain("view=in-transit"));
    expect(screen.getByText("400,000 XAF")).toBeInTheDocument();
  });

  it("offers a new one only to whoever may create it", async () => {
    list(["edit"]);
    await rowOffers("TRF-2026-0003");
    expect(screen.queryByRole("button", { name: "New Transfer" })).toBeNull();
  });
});

/* ── Assets ────────────────────────────────────────────────────────────────── */

const ASSET_ID = "cccccccc-1111-4111-8111-111111111111";
const ASSET = {
  asset_id: ASSET_ID, label: "Delivery Truck", tag: "VEH-001", company_name: "Demo Freight SARL", acquisition_cost: 24000000, residual_value: 0, method: "LINEAR", useful_life_months: 48, acquired_on: "2026-11-02",
  status: "ACTIVE", coa_asset_code: "2451", coa_depr_code: null, accumulated_depreciation: 500000, net_book_value: 23500000, payment_requests: [] as object[], left_to_request: 24000000,
  schedule: [
    { depreciation_id: "d-1", period_code: "2026-11", amount: 500000, posted: true, entry_id: "je-9" },
    { depreciation_id: "d-2", period_code: "2026-12", amount: 500000, posted: false },
    { depreciation_id: "d-3", period_code: "2027-01", amount: 500000, posted: false },
  ],
};
const asset = (over: object = {}, role: Role = "ceo") =>
  show("MOD-54", <Asset360Page />, role, { path: `/accounting/assets/${ASSET_ID}`, pattern: "/accounting/assets/:assetId", routes: { [`/assets/${ASSET_ID}`]: { ...ASSET, ...over } } });

describe("An asset: its page", () => {
  it("says what it is worth and its depreciation month by month", async () => {
    const { container } = asset();
    expect(await screen.findByRole("heading", { level: 1, name: "Delivery Truck" })).toBeInTheDocument();
    expect(screen.getByText("In use. The next month to post is December 2026.")).toBeInTheDocument();
    expect(screen.getByText("23,500,000 XAF")).toBeInTheDocument();
    const { buttons } = await rowOffers("December 2026");
    expect(buttons).toEqual([]);
    expect(document.body).not.toHaveTextContent(/ACTIVE|LINEAR/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("posts the next month, after the question", async () => {
    asset({}, ["edit"]);
    await press("Post Depreciation");
    expect((await dialog()).getByRole("combobox", { name: /^Month/ })).toHaveTextContent("December 2026");
    expect(h.depreciate).not.toHaveBeenCalled();
    await answer("Post Depreciation");
    await waitFor(() => expect(h.depreciate).toHaveBeenCalledWith(ASSET_ID, "2026-12"));
  });

  it("asks for its payment until the whole cost is asked for, and shows each request", async () => {
    const whole = { cash_request_id: "cr-1", doc_number: "PAY-2026-0009", status: "SUBMITTED", amount: 24000000 };
    const short = { ...whole, status: "CLOSED_SHORT", disbursed_amount: 9000000 };
    const first = asset({}, ["edit"]);
    await screen.findByRole("heading", { level: 1 });
    expect(await menu("Asset actions")).toEqual(["Request Payment"]);
    await pick("Request Payment");
    await answer("Request Payment");
    await waitFor(() => expect(h.pay).toHaveBeenCalledWith({ source_kind: "ASSET_PURCHASE", source_id: ASSET_ID }));
    first.unmount();
    const asked = asset({ payment_requests: [whole], left_to_request: 0 }, ["edit"]);
    expect(await screen.findByText("PAY-2026-0009")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Asset actions" })).toBeNull();
    asked.unmount();
    // The supplier took 9,000,000 and the request was closed there: the rest may still be asked for.
    asset({ payment_requests: [short], left_to_request: 15000000 }, ["edit"]);
    await screen.findByText("PAY-2026-0009");
    await menu("Asset actions");
    await pick("Request Payment");
    expect((await dialog()).getByText(/^Finance is asked to pay 15,000,000 XAF for Delivery Truck\./)).toBeInTheDocument();
  });

  it("is disposed of by whoever approves, who reads the loss before saying yes", async () => {
    asset({}, ["approve"]);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Post Depreciation" })).toBeNull();
    expect(await menu("Asset actions")).toEqual(["Dispose"]);
    await pick("Dispose");
    await userEvent.type((await dialog()).getByLabelText(/^Sold For/), "20000000");
    expect((await dialog()).getByText(/Loss: 3,500,000 XAF/)).toBeInTheDocument();
    await answer("Dispose");
    await waitFor(() => expect(h.dispose).toHaveBeenCalledWith(ASSET_ID, { disposed_on: todayISO(), proceeds: 20000000 }));
  });

  it("its account is given on its page, so that it can be paid for", async () => {
    asset({ coa_asset_code: null }, ["edit"]);
    await press("Edit");
    const form = await dialog();
    expect(form.getByText(/^Asset Account/)).toBeInTheDocument();
    await userEvent.type(form.getByDisplayValue("Delivery Truck"), " 2");
    await answer("Save");
    await waitFor(() => expect(h.update).toHaveBeenCalledWith(ASSET_ID, { label: "Delivery Truck 2", tag: "VEH-001", coa_asset_code: undefined, coa_depr_code: undefined }));
  });

  it("once it has left the register, only its name still changes", async () => {
    asset({ status: "DISPOSED", disposed_on: "2026-12-31" });
    expect(await screen.findByText("It left the register on 31 Dec 2026, and is depreciated no more.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Post Depreciation|Asset actions)$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});

describe("Assets: the register", () => {
  const list = (role: Role = "ceo") =>
    show("MOD-54", <AssetsPage />, role, {
      path: "/accounting/assets",
      routes: {
        "/assets": (path: string) => {
          h.asked.push(path);
          return pageOf([ASSET], { all: 4, active: 3, disposed: 1, cost: 31000000 });
        },
      } as Record<string, RouteFixture>,
    });

  it("has no button on a row: the row opens the asset", async () => {
    list();
    const { open, buttons } = await rowOffers("Delivery Truck");
    expect(buttons).toEqual([]);
    await userEvent.click(open);
    await waitFor(() => expect(at()).toBe(`/accounting/assets/${ASSET_ID}`));
  });

  it("counts what is in use and what is gone, and the cost narrows nothing", async () => {
    list();
    await press("Disposed: 1");
    await waitFor(() => expect(h.asked.at(-1)).toContain("status=DISPOSED"));
    expect(screen.getByText("31,000,000 XAF").closest("button")).toBeNull();
  });
});
