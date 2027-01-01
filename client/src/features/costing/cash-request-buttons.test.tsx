/**
 * One payment request, four people, and each is offered their own next step.
 *
 * Whoever asks submits it and says what was spent (`edit`), step 1 validates
 * (`validate`), step 2 approves (`approve`) and somebody else pays (`disburse`).
 * They were split into four rights so that they are four people, and the page
 * shows one main button: the next step of the one who reads it (31/12/2026).
 */
import { describe, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";
import * as api from "@/lib/costing-api";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { CashRequestButtons } from "./cash-request-buttons";
import { useRequestMoves } from "./use-request-moves";

type Who = string[] | "ceo" | "unknown" | Record<string, string[]>;
type Request = Partial<api.CashRequestDetail>;

const LINES = { count: 1, unsaved: false, overBudget: false, total: 50000, save: async () => true, saving: false, askMethod: async () => true, load: () => {} };

/** The address the page is at. */
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

function Page({ request, lines }: { request: api.CashRequestDetail; lines?: Partial<typeof LINES> }) {
  const may = useRequestMoves(request, false);
  return (
    <>
      <CashRequestButtons request={request} may={may} lines={{ ...LINES, ...lines }} port={api.FINANCE_REQUESTS} onChanged={() => {}} />
      <p data-testid="turn">{may.turn}</p>
      <Where />
    </>
  );
}

function open(request: Request, who: Who, lines?: Partial<typeof LINES>, routes: Record<string, unknown> = {}) {
  const actions = Array.isArray(who) ? { "MOD-49": who } : typeof who === "object" ? who : undefined;
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: actions ? Object.keys(actions) : ["MOD-49"], groups: [], byGroup: {}, isCeo: who === "ceo", version: "v", ...(actions ? { actions } : {}) },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {/* Asked for by the reader of these tests, unless one says otherwise. */}
      <Page request={{ cash_request_id: "cr-1", currency: "XAF", amount: 50000, requested_by: "u-test", disbursement_method: "CASH", ...request } as api.CashRequestDetail} lines={lines} />
    </ShellContext.Provider>,
    { path: "/payments/requests/cr-1", routes },
  );
}

/** The buttons on the page, left to right, without View and the three dots. */
const main = () =>
  screen.queryAllByRole("button").map((b) => b.textContent?.trim() || "").filter((n) => n && n !== "View");
const turn = () => screen.getByTestId("turn").textContent;
async function dots() {
  const button = screen.queryByRole("button", { name: "Payment request actions" });
  if (!button) return [];
  await userEvent.click(button);
  const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent?.trim());
  await userEvent.keyboard("{Escape}");
  return items.filter((i) => i !== "Print");
}
function buttons(request: Request, who: Who, lines?: Partial<typeof LINES>) {
  const { unmount } = open(request, who, lines);
  const names = main();
  unmount();
  return names;
}

describe("the one main button is the reader's own next step", () => {
  it("the requester submits, and justifies what was paid to them; they decide nothing", () => {
    expect(buttons({ status: "DRAFT" }, ["edit"])).toEqual(["Submit"]);
    expect(buttons({ status: "DISBURSED" }, ["edit"])).toEqual(["Justify"]);
    expect(buttons({ status: "REJECTED" }, ["edit"])).toEqual(["Reopen and Correct"]);
    for (const status of ["SUBMITTED", "VALIDATED", "APPROVED"]) expect(buttons({ status }, ["edit"])).toEqual([]);
  });

  it("step 1 validates, step 2 approves or rejects, and neither pays", () => {
    expect(buttons({ status: "SUBMITTED" }, ["validate"])).toEqual(["Validate"]);
    expect(buttons({ status: "SUBMITTED" }, ["validate", "approve"])).toEqual(["Validate", "Reject"]);
    expect(buttons({ status: "VALIDATED" }, ["approve"])).toEqual(["Approve", "Reject"]);
    expect(buttons({ status: "VALIDATED" }, ["validate"])).toEqual([]);
    expect(buttons({ status: "APPROVED" }, ["validate", "approve"])).toEqual([]);
  });

  it("whoever may only reject finds it behind the dots, not as the main button", async () => {
    open({ status: "SUBMITTED" }, ["approve"]);
    expect(main()).toEqual([]);
    expect(await dots()).toEqual(["Reject"]);
  });

  it("whoever pays finds Disburse on the page, and decides nothing", () => {
    expect(buttons({ status: "APPROVED" }, ["disburse"])).toEqual(["Disburse"]);
    expect(buttons({ status: "PARTIALLY_DISBURSED" }, ["disburse"])).toEqual(["Pay Instalment"]);
    for (const status of ["SUBMITTED", "VALIDATED"]) expect(buttons({ status }, ["disburse"])).toEqual([]);
  });

  it("settling short is an approver's, behind the dots", async () => {
    open({ status: "PARTIALLY_DISBURSED" }, ["approve"]);
    expect(main()).toEqual([]);
    expect(await dots()).toEqual(["Settle at What Was Paid"]);
  });

  it("what was typed is saved first, and Submit waits behind the dots", async () => {
    open({ status: "DRAFT", costing_id: "c-1" }, ["edit"], { unsaved: true });
    expect(main()).toEqual(["Save"]);
    expect(await dots()).toEqual(["Submit", "Load From Budget"]);
  });

  it("loading the budget changes the request: `edit`, and not `create`", async () => {
    open({ status: "DRAFT", costing_id: "c-1" }, ["view", "create"]);
    expect(main()).toEqual([]);
    expect(await dots()).toEqual([]);
  });

  it("a role that can only read is offered nothing at any step, and can still print", () => {
    for (const status of ["DRAFT", "SUBMITTED", "VALIDATED", "APPROVED", "PARTIALLY_DISBURSED", "DISBURSED"]) expect(buttons({ status }, ["view"])).toEqual([]);
    open({ status: "APPROVED" }, ["view"]);
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
  });

  it("the CEO, and an answer with no `actions`, are offered every step", () => {
    for (const who of ["ceo", "unknown"] as const) {
      expect(buttons({ status: "DRAFT", requested_by: "u-other" }, who)).toEqual(["Submit"]);
      expect(buttons({ status: "SUBMITTED" }, who)).toEqual(["Validate", "Reject"]);
      expect(buttons({ status: "VALIDATED" }, who)).toEqual(["Approve", "Reject"]);
      expect(buttons({ status: "APPROVED" }, who)).toEqual(["Disburse"]);
      expect(buttons({ status: "DISBURSED" }, who)).toEqual(["Justify"]);
    }
  });
});

describe("somebody else's turn: no button, and the page says whose", () => {
  it("whoever approved it last does not pay it", () => {
    open({ status: "APPROVED", barred: "PAY" }, ["disburse"]);
    expect(main()).toEqual([]);
    expect(turn()).toBe("You approved it, so someone else pays it.");
  });

  it("whoever asked for the money does not approve it", () => {
    open({ status: "VALIDATED", barred: "APPROVE" }, ["approve"]);
    expect(main()).not.toContain("Approve");
    expect(turn()).toBe("You asked for this money, so someone else approves it.");
  });

  it("the right to pay without the Signing Authority: said in the words of Settings, not refused after the press", () => {
    open({ status: "APPROVED", may_pay: false }, ["disburse"]);
    expect(main()).toEqual([]);
    expect(turn()).toContain("You need the Signing Authority to pay it.");
  });

  it("the right to approve without it: neither answer is offered", async () => {
    open({ status: "VALIDATED", may_sign: false }, ["approve"]);
    expect(main()).toEqual([]);
    expect(await dots()).toEqual([]);
    expect(turn()).toContain("You need the Signing Authority to approve it.");
  });

  it("whoever only pays is not offered somebody else's draft, nor to justify what somebody else spent", () => {
    const pays = ["view", "create", "edit", "disburse"];
    expect(buttons({ status: "DRAFT", costing_id: "c-1", requested_by: "u-other" }, pays)).toEqual([]);
    expect(buttons({ status: "DISBURSED", requested_by: "u-other" }, pays)).toEqual([]);
    // Their own, or one nobody signed for, as before.
    expect(buttons({ status: "DISBURSED" }, pays)).toEqual(["Justify"]);
    expect(buttons({ status: "DRAFT", requested_by: null }, pays)).toEqual(["Submit"]);
    // Whoever checks requests may finish one for somebody.
    expect(buttons({ status: "DRAFT", requested_by: "u-other" }, ["edit", "validate"])).toEqual(["Submit"]);
  });

  it("the accounts are read only once somebody who may pay presses Disburse", async () => {
    const read = vi.spyOn(apiClient, "tenant");
    const asked = () => read.mock.calls.filter(([p]) => String(p).includes("paying-accounts")).length;
    open({ status: "APPROVED" }, ["disburse"]);
    expect(asked()).toBe(0);
    await userEvent.click(screen.getByRole("button", { name: "Disburse" }));
    await waitFor(() => expect(asked()).toBeGreaterThan(0));
    read.mockRestore();
  });
});

/** Justify opened a window on an operations file's request, and the server then refused it. */
describe("the cash of an operations file is accounted for on the file", () => {
  const paid = { status: "DISBURSED", dossier_id: "d-1" };
  it("leads to the file's reconciliation, for whoever can write there", () => {
    expect(buttons(paid, { "MOD-49": ["edit"], "MOD-76": ["edit"] })).toEqual(["Reconcile the File"]);
  });

  it("offers nothing to somebody who cannot, and says where it is done", () => {
    expect(buttons(paid, { "MOD-49": ["edit", "disburse"], "MOD-76": [] })).toEqual([]);
    open(paid, { "MOD-49": ["edit", "disburse"] });
    expect(main()).toEqual([]);
    expect(turn()).toContain("the file's reconciliation");
  });
});

describe("a step asks first, and a refusal keeps what was typed", () => {
  it("Submit says how much is asked for before it goes", async () => {
    const send = vi.spyOn(apiClient, "tenant");
    open({ status: "DRAFT" }, ["edit"]);
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/50,000/);
    const sent = () => send.mock.calls.filter(([, o]) => (o as { method?: string })?.method === "POST");
    expect(sent()).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(sent()[0]?.[1]).toMatchObject({ body: { to: "SUBMITTED" } }));
    send.mockRestore();
  });

  it("asks how it is paid first when the draft does not say, and sends nothing for whoever goes back", async () => {
    const askMethod = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const first = open({ status: "DRAFT", disbursement_method: null }, ["edit"], { askMethod });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(askMethod).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(/50,000/);
    first.unmount();

    // One its source raised: the method is chosen by whoever pays it.
    const raised = vi.fn();
    open({ status: "DRAFT", disbursement_method: null, source_kind: "SUPPLIER_INVOICE" }, ["edit"], { askMethod: raised });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByRole("dialog");
    expect(raised).not.toHaveBeenCalled();
  });

  it("offers the supplier's invoice when it refuses a line already on it", async () => {
    const send = vi.spyOn(apiClient, "tenant").mockRejectedValue(
      new apiClient.ApiError("LINE_ALREADY_BILLED", "\"Haulage\" is already on supplier invoice SIN-2027-0001 in Payables.", 409, { supplier_invoice_id: "si-1" } as never));
    open({ status: "DRAFT" }, { "MOD-49": ["edit"], "MOD-61": ["view"] });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit" }));
    expect(await within(dialog).findByText(/already on supplier invoice SIN-2027-0001/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Open the Invoice" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/payments/payables/si-1");
    send.mockRestore();
  });

  it("over its budget it asks why, and the reason stays when the server refuses", async () => {
    const send = vi.spyOn(apiClient, "tenant").mockRejectedValue(new apiClient.ApiError("LINE_ALREADY_BILLED", "This line is already invoiced.", 409));
    open({ status: "DRAFT" }, ["edit"], { overBudget: true });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox"), "The port raised its price");
    await userEvent.click(within(dialog).getByRole("button", { name: "Submit Anyway" }));
    expect(await within(dialog).findByText("This line is already invoiced.")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox")).toHaveValue("The port raised its price");
    send.mockRestore();
  });
});
