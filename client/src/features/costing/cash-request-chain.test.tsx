/**
 * A payment request in an approval chain is answered where it is read (INV-42).
 *
 * Approve asked for the approver's password on the request itself, then said
 * that the request is decided from Approvals. The list and the page now answer
 * the step of the chain that waits, or say who it waits for.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// The list draws each row twice, in its table and as a phone card: the first is taken.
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
  renderScreen(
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

describe.each(["list", "page"] as const)("a payment request in an approval chain, on the %s", (where) => {
  it("Approve answers the step that waits, and never the request itself", async () => {
    open(where, { approval: STEP });
    await userEvent.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    await waitFor(() => expect(api.calls).toEqual([{ path: "/approvals/task-1/act", body: { action: "approve", note: undefined } }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Reject asks why, and answers the same step", async () => {
    open(where, { status: "SUBMITTED", approval: STEP });
    await userEvent.click((await screen.findAllByRole("button", { name: "Reject" }))[0]);
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "Not this month.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject Request" }));
    await waitFor(() => expect(api.calls).toEqual([{ path: "/approvals/task-1/act", body: { action: "reject", note: "Not this month." } }]));
  });

  it("somebody else's turn: it says whose, and offers nothing to press", async () => {
    open(where, { approval: { ...STEP, may_decide: false } });
    expect((await screen.findAllByText("Waiting for approval: CEO."))[0]).toBeInTheDocument();
    for (const name of ["Approve", "Validate", "Reject"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("a step for the reader is offered whatever their grants on requests", async () => {
    open(where, { status: "SUBMITTED", approval: STEP }, ["view"]);
    expect((await screen.findAllByRole("button", { name: "Approve" }))[0]).toBeInTheDocument();
  });

  it("with no chain it is validated on the request itself, as before", async () => {
    open(where, { status: "SUBMITTED", approval: null });
    await userEvent.click((await screen.findAllByRole("button", { name: "Validate" }))[0]);
    await waitFor(() => expect(api.calls[0]?.path).toBe("/cash-requests/cr-1/transition"));
  });
});
