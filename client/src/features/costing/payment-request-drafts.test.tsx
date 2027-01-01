/**
 * Nothing typed on a payment request is lost (CST-20).
 *
 * The new request and its lines keep a copy in the browser, closing asks first,
 * and a page that reads itself again leaves the typed lines where they are.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as apiClient from "@/lib/api-client";
import { behindDots } from "@/test/behind-dots";
import { choose } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";
import * as api from "@/lib/costing-api";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { CashRequestForm, CostingGatePanel } from "./cash-request-form";
import { CashRequest360, CashRequest360Modal } from "./cash-request-360";

const FILE = { dossier_id: "d-7", ref: "OPS-2027-0007", client_name: "Acme", title: "Import of cement", commodity: "Cement", bl_mawb: "MAEU123456", status: "OPEN" };
const LINE = { cash_request_line_id: "l-1", costing_line_id: "cl-1", label: "Terminal charges", amount: 50000, vat_amount: 0, requires_proof: true };
const DRAFT = {
  cash_request_id: "cr-1", doc_number: null, status: "DRAFT", currency: "XAF", amount: 50000, dossier_id: "d-7", costing_id: "c-1",
  category: "OPS", disbursement_method: "CASH", lines: [LINE], payments: [],
};
const BUDGET = { costing_id: "c-1", currency: "XAF", lines: [{ costing_line_id: "cl-1", label: "Terminal charges", budget: 80000, committed: 0, remaining: 80000 }] };
const routes = {
  "/payment-requests/mine/files": [FILE],
  "/payment-requests/mine/costing-gate": { costing: null },
  "/payment-requests/mine/cr-1": DRAFT,
  "/cash-requests/cr-1": DRAFT,
  "/costings/c-1/budget": BUDGET,
  "/cash-requests/budget": BUDGET,
};
const form = (onClose = vi.fn()) => {
  const shown = renderScreen(<CashRequestForm onClose={onClose} onCreated={vi.fn()} port={api.MY_REQUESTS} />, { path: "/workspace/requests", routes });
  return { onClose, ...shown };
};
const amount = async () => (await screen.findAllByLabelText(/^unit cost/i))[0] as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe("a new payment request", () => {
  it("picks its file from the rich list, with its goods and its client", async () => {
    const user = userEvent.setup();
    form();
    await user.click(screen.getByLabelText(/^operations file/i));
    const row = await screen.findByRole("option", { name: /OPS-2027-0007/ });
    expect(row).toHaveTextContent("Cement");
    expect(row).toHaveTextContent("Acme");
    expect(row).toHaveTextContent("MAEU123456");
    await user.click(row);
    expect(await screen.findByText("OPS-2027-0007")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("asks before it closes, and offers what was typed the next time", async () => {
    const user = userEvent.setup();
    const first = form();
    await user.type(screen.getByLabelText(/^remarks/i), "Pay the terminal before noon");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
    expect(first.onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^remarks/i)).toHaveValue("Pay the terminal before noon");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(first.onClose).toHaveBeenCalled());
    first.unmount();

    form();
    await user.click(await screen.findByRole("button", { name: "Restore Them" }));
    expect(screen.getByLabelText(/^remarks/i)).toHaveValue("Pay the terminal before noon");
  });

  it("closes without a word when nothing was typed, and keeps no account number", async () => {
    const user = userEvent.setup();
    const empty = form();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(empty.onClose).toHaveBeenCalled());
    empty.unmount();

    form();
    await user.type(screen.getByLabelText(/^remarks/i), "By transfer");
    choose(screen.getByLabelText(/^disbursement method/i), "BANK");
    await user.type(screen.getByLabelText(/^bank name/i), "First Bank");
    await user.type(screen.getByLabelText(/^account number/i), "10005000012345678901234");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    const stored = JSON.stringify({ ...localStorage });
    expect(stored).toContain("First Bank");
    expect(stored).not.toContain("10005000012345678901234");
  });
});

describe("what the window says of the file's costing", () => {
  const draft = (sent_back_at: string | null): api.CostingGate => ({
    dossier_id: "d-7", can_fund: false,
    costing: { costing_id: "c-1", doc_number: null, status: "DRAFT", sent_back_at, status_words: { fr: "Brouillon", en: "Draft" }, total_ttc: 80000, currency: "XAF" },
  });
  const panel = (gate: api.CostingGate) => renderScreen(<CostingGatePanel dossierId="d-7" gate={gate} busy={false} onChanged={vi.fn()} />, { path: "/payments/requests", routes });

  it("calls a costing an approver sent back by its name, and opens it to be corrected", () => {
    panel(draft("2027-01-01T09:00:00Z"));
    expect(screen.getByText("The costing was sent back for correction")).toBeInTheDocument();
    expect(screen.queryByText("The costing is still a draft")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Costing" })).toHaveAttribute("href", "/costing/costing/c-1");
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeEnabled();
  });

  it("still calls one nobody has submitted a draft", () => {
    panel(draft(null));
    expect(screen.getByText("The costing is still a draft")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the Costing" })).not.toBeInTheDocument();
  });
});

describe("the lines of a payment request", () => {
  const page = () => renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, { path: "/workspace/requests/cr-1", routes });

  it("offers the lines typed and not saved when the request is opened again", async () => {
    const user = userEvent.setup();
    const first = page();
    const box = await amount();
    await user.clear(box);
    await user.type(box, "61000");
    await user.tab();
    await waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain("61000"), { timeout: 3000 });
    first.unmount();

    page();
    await user.click(await screen.findByRole("button", { name: "Restore Them" }));
    expect((await amount()).value.replace(/\D/g, "")).toBe("61000");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("keeps what is typed when the page reads itself again", async () => {
    const user = userEvent.setup();
    page();
    const box = await amount();
    await user.clear(box);
    await user.type(box, "61000");
    const spy = vi.spyOn(apiClient, "tenant");
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 50));
    expect((await amount()).value.replace(/\D/g, "")).toBe("61000");
    spy.mockRestore();
  });

  it("gives a draft its payment method on its own page, with what the method needs", async () => {
    const user = userEvent.setup();
    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, { path: "/workspace/requests/cr-1", routes: { ...routes, "/payment-requests/mine/cr-1": { ...DRAFT, disbursement_method: null } } });
    await amount();
    const spy = vi.spyOn(apiClient, "tenant");
    await user.click(screen.getByRole("button", { name: "Choose How It Is Paid" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Cheque" }));
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Cheque Number/), "0042");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(spy.mock.calls.find(([, o]) => (o as { method?: string })?.method === "PATCH")?.[1]).toMatchObject({
      body: { disbursement_method: "CHEQUE", disbursement_details: { cheque_number: "0042" }, lines: [expect.objectContaining({ label: "Terminal charges" })] },
    }));
    spy.mockRestore();
  });

  it("leaves out of what is available what the supplier already invoiced, and names that invoice", async () => {
    const control = {
      costing_id: "c-1", costing_doc_number: "CST-2027-0001", costing_status: "APPROVED_LOCKED", can_fund: true, currency: "XAF", budget_total: 80000, committed_elsewhere: 0,
      invoiced: [{ costing_line_id: "cl-1", label: "Terminal charges", bill: "SIN-2027-0001", supplier_invoice_id: "si-1", amount: 70000 }],
      remaining_before: 10000, claimed_here: 50000, remaining_after: -40000, unbudgeted_line_count: 0, breaches: [], is_over_budget: false,
    };
    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, { path: "/workspace/requests/cr-1", routes: { "/payment-requests/mine/cr-1/budget": BUDGET, ...routes, "/payment-requests/mine/cr-1": { ...DRAFT, budget_control: control } } });
    expect((await screen.findByText("SIN-2027-0001")).closest("li")!.textContent!.replace(/\s/g, " ")).toBe("Terminal charges: 70,000 XAF on supplier invoice SIN-2027-0001");
    const row = (await amount()).closest("tr")!;
    await waitFor(() => expect(row.textContent!.replace(/\s/g, " ")).toContain("10,000 XAF"));
  });

  it("asks before its window closes with lines not saved", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderScreen(<CashRequest360Modal id="cr-1" onClose={onClose} port={api.MY_REQUESTS} />, { path: "/workspace/requests", routes });
    const box = await amount();
    await user.clear(box);
    await user.type(box, "61000");
    await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: /^close/i })[0]);
    expect(await screen.findByText("Leave without saving?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before the budget replaces lines, and offers it once on an empty request", async () => {
    const user = userEvent.setup();
    const full = page();
    await behindDots(user, "Payment request actions", "Load From Budget");
    expect(await screen.findByText("Load the budget again?")).toBeInTheDocument();
    full.unmount();

    renderScreen(<CashRequest360 id="cr-1" port={api.MY_REQUESTS} />, {
      path: "/workspace/requests/cr-1",
      routes: { ...routes, "/payment-requests/mine/cr-1": { ...DRAFT, lines: [] } },
    });
    expect(await screen.findByText("No lines yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Load From Budget" })).toHaveLength(1);
  });
});
