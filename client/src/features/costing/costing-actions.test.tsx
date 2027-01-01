/**
 * The buttons of a costing (D8, meeting of 31/12/2026): one next step for whoever
 * reads it, View, one icon, and the three dots. Approve and Reject stand on the page
 * for whoever it waits for, on an approval chain too: it used to send them to Approvals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import i18n from "@/lib/i18n";

const h = vi.hoisted(() => ({ calls: [] as { path: string; body?: unknown }[], sheet: {} as object }));
vi.mock("@/lib/api-client", async (importOriginal) => {
  const read = (path: string) => {
    if (path.startsWith("/costings/c-1")) return h.sheet;
    return path.startsWith("/costing-requests/cr1") ? { costing_request_id: "cr1", status: "IN_PROGRESS", watchers: [], file: { facts: [], covers: [] }, documents: [] } : [];
  };
  return {
    ...(await importOriginal<object>()),
    tenantPaged: async (path: string) => ({ data: read(path), total: null, limit: null, offset: null, hasMore: false, meta: null }),
    tenant: async (path: string, init?: { method?: string; body?: unknown }) => {
      if (!init?.method || init.method === "GET") return read(path);
      h.calls.push({ path, body: init.body });
      return { completed: true, entityRef: "costing:c-1" };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/components/signing/use-signing-proof", () => ({ useSigningProof: () => [async () => ({ email_code: "123456" }), null] }));

import { CostingSheet360Page } from "./costing-sheet-360";

const SHEET = {
  costing_id: "c-1", doc_number: "CST-2026-0050", dossier_id: null, status: "DRAFT", currency: "XAF", exchange_rate_to_xaf: 1, correctable: true, returns: [],
  created_at: "2026-12-20T09:00:00Z",
  lines: [{ costing_line_id: "l-1", dictionary_item_id: "di-1", label: "Haulage", qty: 1, unit_cost: 150_000, is_disbursement: false, tax_code_id: null, line_no: 1, price_missing: false }],
  request: { quote_request_id: "q1", company_name: "Acme", service_type_id: "st-1", service_name_en: "Haulage" },
  costing_request: { costing_request_id: "cr1", status: "IN_PROGRESS" },
};
const WAITS = { status: "SUBMITTED_FOR_APPROVAL", correctable: false };
const APPROVED = { status: "APPROVED_LOCKED", correctable: false };
const UNLOCK = { status: "UNLOCK_REQUESTED", correctable: false, unlock_reason: "The carrier bill came late" };
const VERSION = { ...APPROVED, next_version: { costing_version_id: "v-1", reason: "The gate-out moved", requested_at: "2026-12-26T10:00:00Z", requested_by: "Marie", total_ttc: 1, currency: "XAF", total: { from: 1, to: 1 }, added: [], removed: [], changed: [], unchanged_count: 1, lines: [], dropped: [], totals: {} } };
/** A step of the approval chain, and an approval with no chain: the right alone decides that one. */
const STEP = { approval_task_id: "t-9", decision: "approve", waits_for: "CEO", may_decide: true, can_override: false };
const DIRECT = { ...STEP, on_record: true, waits_for: null, may_decide: false };

const EVERY = ["view", "create", "edit", "approve"];
function open(more: object = {}, actions: string[] = EVERY, modules = ["MOD-46", "MOD-27"]) {
  h.sheet = { ...SHEET, ...more };
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules, groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-46": actions, "MOD-27": ["view", "create"] } },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <CostingSheet360Page />
    </ShellContext.Provider>,
    { path: "/costing/costing/c-1", pattern: "/costing/costing/:costingId" },
  );
}
const NAMES = ["Save", "Submit for Approval", "Approve", "Reject", "Create Quotation", "View", "Request Unlock", "Costing actions"];
/** The header's buttons, in their order. */
async function offered() {
  await screen.findByRole("button", { name: "Costing actions" });
  return screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent || "").filter((n) => NAMES.includes(n));
}
async function menu() {
  await userEvent.click(await screen.findByRole("button", { name: "Costing actions" }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
}
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => { h.calls = []; });
afterEach(async () => { localStorage.clear(); await i18n.changeLanguage("en"); });

describe("one main button, for whoever reads the costing", () => {
  it("a draft is submitted, once what was typed is saved", async () => {
    open();
    expect(await offered()).toEqual(["Submit for Approval", "View", "Costing actions"]);
    await userEvent.type(await screen.findByLabelText("Remarks"), "Rechecked.");
    expect(await offered()).toEqual(["Save", "View", "Costing actions"]);
    expect(await menu()).toContain("Submit for Approval");
  });

  it("asks before it goes, and says what happens", async () => {
    open();
    await press("Submit for Approval");
    const ask = await screen.findByRole("dialog", { name: "Submit this costing for approval?" });
    expect(ask).toHaveTextContent("It goes to its approver and is locked while it waits.");
    expect(h.calls).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.calls).toEqual([{ path: "/costings/c-1/status", body: { to: "SUBMIT_APPROVAL" } }]));
  });

  it("an approved one is quoted from, and the padlock asks to change it", async () => {
    open(APPROVED);
    expect(await offered()).toEqual(["Create Quotation", "View", "Request Unlock", "Costing actions"]);
  });

  it("whoever has no quotation has no such button, and whoever only reads has none", async () => {
    const first = open(APPROVED, EVERY, ["MOD-46"]);
    expect(await offered()).toEqual(["View", "Request Unlock", "Costing actions"]);
    first.unmount();
    open({}, ["view"], ["MOD-46"]);
    expect(await offered()).toEqual(["View", "Costing actions"]);
  });
});

describe("a costing on an approval chain", () => {
  it("is approved and rejected on its page by whoever it waits for, and never sends them to Approvals", async () => {
    open({ ...WAITS, approval: STEP });
    expect(await offered()).toEqual(["Approve", "Reject", "View", "Costing actions"]);
    expect(screen.queryByText(/Approvals/)).toBeNull();
    await press("Approve");
    await waitFor(() => expect(h.calls).toEqual([{ path: "/approvals/t-9/act", body: { action: "approve", note: undefined } }]));
  });

  it("asks why before it is rejected, and answers the step that waits", async () => {
    open({ ...WAITS, approval: STEP });
    await press("Reject");
    const ask = await screen.findByRole("dialog");
    await userEvent.type(within(ask).getByRole("textbox"), "Add the toll.");
    await userEvent.click(within(ask).getByRole("button", { name: "Reject Request" }));
    await waitFor(() => expect(h.calls).toEqual([{ path: "/approvals/t-9/act", body: { action: "reject", note: "Add the toll." } }]));
  });

  it("says who it waits for to everybody else, who has no button to answer with", async () => {
    open({ ...WAITS, approval: { ...STEP, may_decide: false } });
    expect(await offered()).toEqual(["View", "Costing actions"]);
    expect(screen.getAllByText(/Waiting for: CEO|CEO/).length).toBeGreaterThan(0);
  });

  it("answers its new version the same way, and quotes meanwhile from the dots", async () => {
    open({ ...VERSION, approval: STEP });
    expect(await offered()).toEqual(["Approve", "Reject", "View", "Costing actions"]);
    expect(await menu()).toContain("Create Quotation");
  });
});

describe("a costing with no chain", () => {
  it("is approved on its page by whoever may approve costings, and by nobody else", async () => {
    const first = open({ ...WAITS, approval: DIRECT });
    expect(await offered()).toEqual(["Approve", "Reject", "View", "Costing actions"]);
    await press("Approve");
    await waitFor(() => expect(h.calls[0]).toMatchObject({ path: "/costings/c-1/status", body: { to: "APPROVE" } }));
    first.unmount();
    open({ ...WAITS, approval: DIRECT }, ["view", "create", "edit"]);
    expect(await offered()).toEqual(["View", "Costing actions"]);
  });

  it("is opened again, or kept, by its two answers, each asking first", async () => {
    open({ ...UNLOCK, approval: null });
    expect(await screen.findByText("Somebody asks to change it. Your answer is awaited.")).toBeVisible();
    expect(screen.getByText("The carrier bill came late")).toBeVisible();
    await press("Reject");
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Keep It Locked?" })).getByRole("button", { name: "Keep It Locked" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    await press("Approve");
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Unlock This Costing?" })).getByRole("button", { name: "Unlock the Costing" }));
    await waitFor(() => expect(h.calls).toHaveLength(2));
    expect(h.calls.map((c) => c.body)).toEqual([{ action: "DENY_UNLOCK" }, { action: "UNLOCK" }]);
  });
});

describe("behind the three dots", () => {
  it("holds the paper, the history and the request it answers, and nothing twice", async () => {
    open(APPROVED);
    const items = await menu();
    expect(items).toEqual(expect.arrayContaining(["Print", "Open the Costing Request"]));
    expect(items).not.toContain("Create Quotation");
    expect(new Set(items).size).toBe(items.length);
  });

  it("speaks French, and has no accessibility fault", async () => {
    await i18n.changeLanguage("fr");
    const { container } = open({ ...WAITS, approval: STEP });
    expect(await screen.findByRole("button", { name: "Approuver" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Actions du chiffrage" })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });
});
