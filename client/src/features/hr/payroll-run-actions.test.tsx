/**
 * The buttons of a payroll (APP-50): one next step for whoever reads it, and the
 * rest behind the three dots. Approve and Reject stand on the page for whoever it
 * waits for. With no approval chain nobody could answer a submitted payroll: the
 * page sent them to Approvals, and Approvals sent them back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import i18n from "@/lib/i18n";

const h = vi.hoisted(() => ({ calls: [] as { path: string; body?: unknown }[], run: {} as object }));
vi.mock("@/lib/api-client", async (importOriginal) => {
  const read = (path: string) => {
    if (path.startsWith("/payroll/run-1/pay-list")) return { period_code: "2027-01", currency: "XAF", total: 0, others: [], rows: [] };
    return path.startsWith("/payroll/run-1") ? h.run : [];
  };
  return {
    ...(await importOriginal<object>()),
    tenantPaged: async (path: string) => ({ data: read(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (!init?.method || init.method === "GET") return read(path);
      h.calls.push({ path, body: init.body });
      return { completed: true, item_count: 1, entityRef: "payroll_run:run-1" };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { PayrollRunPage } from "./payroll-run";

const ada = {
  payroll_run_item_id: "i-1", employee_id: "e-1", employee_name: "Ada Mbarga", staff_no: "S-001", gross: "475000.00", net_pay: "390000.00", previous_net: null,
  breakdown: { base: 450000, gross: 475000, net_pay: 390000, cash_lines: [], benefits_in_kind: [], employee: {}, employer: {}, total_employee_deductions: 85000, total_post_tax_deductions: 0, employer_cost: 500000, employment: { days: 30, period_days: 30 }, post_tax_deductions: [], warnings: [] },
};
const RUN = {
  payroll_run_id: "run-1", entity_id: "ent-1", entity_name: "Acme Logistics SA", period_code: "2027-01", status: "COMPUTED", items: [ada], books_start: "2027-01-01", entry_id: null,
  summary: {
    totals: { headcount: 1, gross: 475000, net: 390000, employer_cost: 500000 },
    remittance: { cnps: { lines: [], total: 0 }, tax: { lines: [], total: 0 }, net_pay: 390000, retained: 0, cash_out: 500000, balances: true }, change: null, checks: [], warnings: [],
  },
};
/** A step of the approval chain, and an approval with no chain. */
const STEP = { approval_task_id: "t-9", decision: "approve", waits_for: "CEO", may_decide: true, can_override: false };
const DIRECT = { ...STEP, on_record: true, waits_for: null };
const VALIDATED = { status: "VALIDATED", entry_id: "je-1" };
const LEFT = { total: 390000, asked: 200000, paid: 0, left: 190000, requests: [] };
const ASKED = { ...LEFT, asked: 390000, left: 0 };

const EVERY = ["view", "create", "edit", "approve"];
const CLERK = ["view", "create", "edit"];
function open(more: object = {}, actions: string[] = EVERY) {
  h.run = { ...RUN, ...more };
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-17"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-17": actions } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <PayrollRunPage />
    </ShellContext.Provider>,
    { path: "/hr/payroll/runs/run-1", pattern: "/hr/payroll/runs/:runId" },
  );
}
const NAMES = [
  "Compute Payslips", "Recompute", "Submit for Approval", "Approve", "Validate", "Reject", "Validate and Post", "Post to the Ledger", "Request Payment", "Pay List", "Start January 2027 Again",
  "Payroll actions",
];
/** The header's buttons, in their order. */
async function offered() {
  await screen.findByRole("heading", { name: "January 2027 Payroll" });
  return screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent || "").filter((n) => NAMES.includes(n));
}
async function menu() {
  await userEvent.click(await screen.findByRole("button", { name: "Payroll actions" }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => { h.calls = []; });
afterEach(async () => { localStorage.clear(); await i18n.changeLanguage("en"); });

describe("a payroll that waits for an answer", () => {
  it("with no approval chain, is approved here by whoever may approve payroll", async () => {
    open({ status: "SUBMITTED", approval: DIRECT });
    expect(await offered()).toEqual(["Approve", "Reject"]);
    expect(screen.getByText("It waits for your approval. Read it, then approve or reject it.")).toBeInTheDocument();
    await press("Approve");
    await waitFor(() => expect(h.calls).toEqual([{ path: "/payroll/run-1/status", body: expect.objectContaining({ status: "APPROVED" }) }]));
  });

  it("with no approval chain, is rejected here, after a question", async () => {
    open({ status: "SUBMITTED", approval: DIRECT });
    await press("Reject");
    const ask = await screen.findByRole("dialog", { name: "Reject the January 2027 payroll?" });
    expect(h.calls).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Reject Run" }));
    await waitFor(() => expect(h.calls[0]).toMatchObject({ path: "/payroll/run-1/status", body: { status: "REJECTED" } }));
  });

  it("on a chain, is answered here by whoever the step waits for", async () => {
    open({ status: "SUBMITTED", approval: STEP }, CLERK);
    expect(await offered()).toEqual(["Approve", "Reject"]);
    await press("Approve");
    await waitFor(() => expect(h.calls).toEqual([{ path: "/approvals/t-9/act", body: expect.objectContaining({ action: "approve" }) }]));
  });

  it("says whose turn it is to everybody else, with no strong button and nowhere to go", async () => {
    open({ status: "SUBMITTED", approval: { ...STEP, may_decide: false } });
    expect(await offered()).toEqual([]);
    expect(screen.getByText("Waiting for approval: CEO. It is locked while they decide.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Approvals" })).not.toBeInTheDocument();
  });

  it("with no approval chain, is not approved by whoever submitted it, whatever they may do", async () => {
    open({ status: "SUBMITTED", approval: { ...DIRECT, may_decide: false } });
    expect(await offered()).toEqual([]);
    expect(screen.getByText("Waiting for approval. It is locked while the approver decides.")).toBeInTheDocument();
  });

  it("submitted before its approvals were listed, is answered by whoever may approve payroll", async () => {
    const first = open({ status: "SUBMITTED", approval: null });
    expect(await offered()).toEqual(["Approve", "Reject"]);
    first.unmount();
    open({ status: "SUBMITTED", approval: null }, CLERK);
    expect(await offered()).toEqual([]);
  });
});

describe("one main button, for whoever reads the payroll", () => {
  it("is computed, then submitted; computing it again is behind the dots", async () => {
    const first = open({ status: "OPEN", items: [] });
    expect(await offered()).toEqual(["Compute Payslips", "Payroll actions"]);
    first.unmount();
    open();
    expect(await offered()).toEqual(["Submit for Approval", "Payroll actions"]);
    expect(await menu()).toEqual(["Recompute", "Discard Payroll"]);
  });

  it("is computed again first when somebody's pay has moved", async () => {
    open({ changed: [{ employee_id: "e-1", employee_name: "Ada Mbarga" }] });
    expect(await offered()).toEqual(["Recompute", "Payroll actions"]);
    expect(await menu()).toEqual(["Discard Payroll"]);
  });

  it("once approved is validated, and rejecting it is last, in the dots", async () => {
    open({ status: "APPROVED" });
    expect(await offered()).toEqual(["Validate and Post", "Payroll actions"]);
    expect(await menu()).toEqual(["Reject"]);
  });

  it("once validated asks for what nobody asked for yet, and says how much first", async () => {
    open({ ...VALIDATED, payment: LEFT });
    expect(await offered()).toEqual(["Request Payment", "Payroll actions"]);
    await press("Request Payment");
    const ask = await screen.findByRole("dialog", { name: "Ask for the payment of this payroll?" });
    expect(ask).toHaveTextContent("Finance is asked to pay 190,000 XAF for January 2027. Nothing leaves until they approve and pay it.");
    expect(h.calls).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(h.calls[0]).toMatchObject({ path: "/cash-requests/from-source", body: { source_kind: "PAYROLL", source_id: "run-1" } }));
  });

  it("asks for nothing once it is all asked: who to pay is in the dots, cancelling it last", async () => {
    open({ ...VALIDATED, payment: ASKED });
    expect(await offered()).toEqual(["Payroll actions"]);
    expect(await menu()).toEqual(["Pay List", "Cancel This Payroll"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Pay List" }));
    expect(await screen.findByRole("dialog", { name: "Pay List, January 2027" })).toBeInTheDocument();
  });

  it("posts the entry it lacks before it asks for the money", async () => {
    open({ ...VALIDATED, entry_id: null, payment: LEFT });
    expect(await offered()).toEqual(["Post to the Ledger", "Payroll actions"]);
    expect(await menu()).toEqual(["Request Payment", "Pay List", "Cancel This Payroll"]);
  });

  it("starts a rejected month again", async () => {
    open({ status: "REJECTED" });
    expect(await offered()).toEqual(["Start January 2027 Again"]);
  });

  it("offers a reader without rights nothing at all", async () => {
    for (const status of ["OPEN", "COMPUTED", "APPROVED", "VALIDATED", "REJECTED"]) {
      const at = open({ status, payment: LEFT }, ["view"]);
      expect(await offered()).toEqual([]);
      at.unmount();
    }
  });
});

it("has no accessibility fault, and reads in French", async () => {
  await i18n.changeLanguage("fr");
  const { container } = open({ status: "SUBMITTED", approval: DIRECT });
  expect(await screen.findByRole("button", { name: "Approuver" })).toBeInTheDocument();
  expect(screen.queryByText(/It waits for your approval/)).not.toBeInTheDocument();
  expect(await axe(container)).toHaveNoViolations();
});
