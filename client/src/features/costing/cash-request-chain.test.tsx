/**
 * A payment request in an approval chain is answered where it is read (INV-42).
 *
 * Approve asked for the approver's password on the request itself, then said
 * that the request is decided from Approvals. The page answers the step of the
 * chain that waits, or says who it waits for. A row of the list has no button: it
 * opens the page (31/12/2026).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const api = vi.hoisted(() => ({ calls: [] as { path: string; body?: unknown }[], row: {} as Record<string, unknown> }));
vi.mock("@/lib/api-client", async (importOriginal) => {
  const read = (path: string) => {
    if (path.startsWith("/cash-requests/kpis")) return {};
    if (path.startsWith("/cash-requests/cr-1")) return api.row;
    return path.startsWith("/cash-requests") ? [api.row] : [];
  };
  return {
    ...(await importOriginal<object>()),
    tenantPaged: async (path: string) => ({ data: read(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (!init?.method || init.method === "GET") return read(path);
      api.calls.push({ path, body: init.body });
      return { completed: true, entityRef: "cash_request:cr-1" };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { CashRequestsPage } from "./pages";
import { CashRequest360 } from "./cash-request-360";

const STEP = { approval_task_id: "task-1", decision: "approve", waits_for: "CEO", may_decide: true, can_override: false };
const request = (more: object) => ({
  cash_request_id: "cr-1", ref: "CR-1", doc_number: "CR-1", status: "VALIDATED", amount: 20000, currency: "XAF", lines: [], ...more,
});

function open(where: "list" | "page", row: object, actions: string[] = ["view", "validate", "approve"]) {
  api.row = request(row);
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-49"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-49": actions } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {where === "list" ? <CashRequestsPage /> : <CashRequest360 id="cr-1" />}
    </ShellContext.Provider>,
    { path: "/payments/requests" },
  );
}

beforeEach(() => {
  api.calls = [];
});

describe("a payment request in an approval chain, on its page", () => {
  it("Approve answers the step that waits, and never the request itself", async () => {
    open("page", { approval: STEP });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.calls).toEqual([{ path: "/approvals/task-1/act", body: { action: "approve", note: undefined } }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Reject asks why, and answers the same step", async () => {
    open("page", { status: "SUBMITTED", approval: STEP });
    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "Not this month.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject Request" }));
    await waitFor(() => expect(api.calls).toEqual([{ path: "/approvals/task-1/act", body: { action: "reject", note: "Not this month." } }]));
  });

  it("somebody else's turn: it says whose, and offers nothing to press", async () => {
    open("page", { approval: { ...STEP, may_decide: false } });
    expect(await screen.findByText("Waiting for approval: CEO. It is locked while they decide.")).toBeInTheDocument();
    for (const name of ["Approve", "Validate", "Reject"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("a step for the reader is offered whatever their grants on requests", async () => {
    open("page", { status: "SUBMITTED", approval: STEP }, ["view"]);
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("a step that validates says so, in the word of its button", async () => {
    open("page", { status: "SUBMITTED", approval: { ...STEP, decision: "validate" } });
    expect(await screen.findByText("It waits for you to validate it. Read it, then validate or reject it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Validate" })).toBeInTheDocument();
  });

  it("with no chain it is validated on the request itself, as before", async () => {
    open("page", { status: "SUBMITTED", approval: null });
    await userEvent.click(await screen.findByRole("button", { name: "Validate" }));
    await waitFor(() => expect(api.calls[0]?.path).toBe("/cash-requests/cr-1/transition"));
  });
});

/** The receipt names whoever acknowledges the cash, and carries their seal: the payer pressed it in the place of the person who got it. */
describe("the cash of a payment is acknowledged by whoever got it", () => {
  const paid = (receiver: string | null, name: string | null) => ({
    status: "DISBURSED", disbursed_amount: 20000,
    payments: [{ cash_request_payment_id: "pay-1", amount: 20000, paid_on: "2027-01-01", receiver_user_id: receiver, receiver_name: name }],
  });
  const button = () => screen.queryByRole("button", { name: "Acknowledge Receipt" });

  it("they are offered the button", async () => {
    open("page", paid("u-test", "Test Operator"), ["view", "edit"]);
    await userEvent.click(await screen.findByRole("button", { name: "Acknowledge Receipt" }));
    await waitFor(() => expect(api.calls).toEqual([{ path: "/cash-requests/cr-1/payments/pay-1/receipt", body: {} }]));
  });

  it("anybody else reads who is waited for, whatever they may do on requests", async () => {
    open("page", paid("u-2", "Awa Njoya"), ["view", "create", "edit", "validate", "approve", "disburse"]);
    expect(await screen.findByText("Waiting for Awa Njoya to acknowledge the cash")).toBeInTheDocument();
    expect(button()).toBeNull();
  });

  it("where nothing says who got it, nobody is offered it", async () => {
    open("page", paid(null, null), ["view", "edit"]);
    expect(await screen.findByText("Not acknowledged")).toBeInTheDocument();
    expect(button()).toBeNull();
  });
});

describe("a row of the list", () => {
  it("has one button, which opens it, whatever its stage and its reader", async () => {
    for (const status of ["DRAFT", "SUBMITTED", "VALIDATED", "APPROVED", "DISBURSED"]) {
      const { unmount } = open("list", { status, approval: STEP }, ["view", "create", "edit", "validate", "approve", "disburse"]);
      const row = (await screen.findAllByText("CR-1"))[0].closest("tr") as HTMLElement;
      expect(within(row).queryAllByRole("button").map((b) => b.textContent)).toEqual(["CR-1"]);
      unmount();
    }
  });
});
