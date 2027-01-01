/**
 * B-06 (meeting 03/12/2026): a row in My Space's Awaiting Me opens
 * `/approvals?focus=<id>`. The queue must then show THAT approval, highlighted and
 * scrolled to, and the item's name must open the record being approved.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});

vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { email: "a@b.test" } }) }));

import { ToastProvider } from "@/components/ui/toast";
import * as openInApp from "@/lib/open-in-app";
import { ApprovalsPage } from "./approvals";

const ROWS = [
  { approval_task_id: "t1", entity_ref: "purchase_request:PR-1042", status: "PENDING", step_kind: "APPROVE", amount_xaf: 1000 },
  { approval_task_id: "t2", entity_ref: "purchase_request:PR-1043", status: "PENDING", step_kind: "APPROVE", amount_xaf: 2000 },
];

beforeEach(() => {
  tenant.mockReset();
  tenant.mockImplementation(async () => ROWS);
  Element.prototype.scrollIntoView = vi.fn();
});

function view(url: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={[url]}>
          <ApprovalsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("Approvals: opened on one approval", () => {
  it("highlights the approval named in ?focus and no other", async () => {
    view("/approvals?focus=t2");
    const names = await screen.findAllByText(/PR-1043/);
    // The item's name opens the record being approved.
    expect(names[0].closest("a")?.getAttribute("href")).toBe("/procurement/purchase-requests/PR-1043");
    const focused = document.querySelector('[data-row-key="t2"]');
    expect(focused).toBeTruthy();
    expect(focused?.className).toMatch(/outline-primary/);
    const other = document.querySelector('[data-row-key="t1"]');
    expect(other?.className ?? "").not.toMatch(/outline-primary/);
  });
});

/**
 * INV-05: an invoice has no number until it is approved, so its row said
 * "Invoice" and nothing else. It now says whose it is, how much and of what day.
 */
describe("Approvals: a money record names itself", () => {
  const invoice = {
    approval_task_id: "t3", entity_ref: "invoice:3fa85f64-5717-4562-b3fc-2c963f66afa6", status: "PENDING", step_kind: "APPROVE",
    raised_by_name: "Awa Ndiaye", amount_xaf: "1250000.00",
    // Its own total is written when it is posted: only the row says the amount while it waits.
    entity_facts: { kind: "FINAL", who: "Probe SARL", currency: "XAF", on: "2026-12-24" },
  };

  it("shows the client and the day, and the amount once", async () => {
    tenant.mockImplementation(async () => [invoice]);
    view("/approvals");
    expect((await screen.findAllByText("Invoice · Probe SARL")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("24 Dec 2026 · Raised by Awa Ndiaye").length).toBeGreaterThan(0);
    const row = document.querySelector('[data-row-key="t3"]')?.textContent;
    expect(row?.match(/1,250,000/g)).toHaveLength(1);
    // The heading of the column names the currency, once.
    expect(row).not.toContain("XAF");
    expect(screen.getAllByText("Amount · XAF").length).toBeGreaterThan(0);
  });

  it("says the operations file a waiting invoice is for, after the client (E2E-102)", async () => {
    tenant.mockImplementation(async () => [{ ...invoice, entity_facts: { ...invoice.entity_facts, file: "SLAS-OPS-2026-0001" } }]);
    view("/approvals");
    expect((await screen.findAllByText("Invoice · Probe SARL, SLAS-OPS-2026-0001")).length).toBeGreaterThan(0);
  });

  it("says who a costing is for, and the request it prices while there is no file (E2E-112)", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "costing:3fa85f64-5717-4562-b3fc-2c963f66afa6", entity_label: "SLAS-CST-2026-0009",
      entity_facts: { number: "SLAS-CST-2026-0009", who: "Probe SARL", file: "SLAS-SQ-2026-0014", amount: "1905.61", currency: "EUR" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("Costing SLAS-CST-2026-0009 · Probe SARL, SLAS-SQ-2026-0014")).length).toBeGreaterThan(0);
    // What waits is in francs in its own column; the sheet's own currency is said beside the name.
    expect(screen.getAllByText("1,905.61 EUR · Raised by Awa Ndiaye").length).toBeGreaterThan(0);
  });

  it("says who the next version of a costing is for, under the name it already has (E2E-112)", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "costing:3fa85f64-5717-4562-b3fc-2c963f66afa6", subject: "SLAS-CST-2026-0009 · New version",
      entity_facts: { number: "SLAS-CST-2026-0009", who: "Probe SARL", file: "SLAS-OPS-2026-0001", amount: "1250000", currency: "XAF" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("SLAS-CST-2026-0009 · New version")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Probe SARL, SLAS-OPS-2026-0001 · Raised by Awa Ndiaye").length).toBeGreaterThan(0);
  });

  it("says a supplier's bill by the name the server gave it, with its file, and its amount once", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "supplier_invoice:3fa85f64-5717-4562-b3fc-2c963f66afa6", entity_label: "Draft supplier invoice from Garage SARL, B-12",
      entity_facts: { number: "B-12", who: "Garage SARL", file: "SLAS-OPS-2026-0001", amount: "1250000", currency: "XAF", on: "2026-12-20" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("Draft supplier invoice from Garage SARL, B-12, SLAS-OPS-2026-0001")).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-row-key="t3"]')?.textContent?.match(/1,250,000/g)).toHaveLength(1);
  });

  it("shows a supplier's bill with its amount when the row has none of its own", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "supplier_invoice:3fa85f64-5717-4562-b3fc-2c963f66afa6", amount_xaf: null,
      entity_facts: { number: "F-88", who: "Port Autonome", amount: "900", currency: "EUR", on: "2026-12-20" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("Supplier invoice F-88 · Port Autonome")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("900.00 EUR · 20 Dec 2026 · Raised by Awa Ndiaye").length).toBeGreaterThan(0);
  });
});

/**
 * A rejection always says why (owner, 10/12/2026), and the CEO deciding an item
 * they raised is asked once, then the decision is sent as a CEO override (APR-01).
 */
describe("Approvals: deciding", () => {
  it("will not send a rejection without a reason", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    view("/approvals");
    const reject = await screen.findAllByRole("button", { name: "Reject" });
    await user.click(reject[0]);
    // The button cannot be pressed until there is a reason.
    expect(await screen.findByRole("button", { name: "Reject Request" })).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for Rejection/), "no");
    expect(screen.getByRole("button", { name: "Reject Request" })).toBeDisabled();
    await user.clear(screen.getByLabelText(/Reason for Rejection/));
    expect(tenant).not.toHaveBeenCalledWith(expect.stringMatching(/\/act$/), expect.anything());
    await user.type(screen.getByLabelText(/Reason for Rejection/), "Wrong supplier on the request");
    await user.click(screen.getByRole("button", { name: "Reject Request" }));
    await vi.waitFor(() =>
      expect(tenant).toHaveBeenCalledWith(
        "/approvals/t1/act",
        expect.objectContaining({ method: "POST", body: { action: "reject", note: "Wrong supplier on the request" } }),
      ),
    );
  });

  it("asks the CEO once, then sends the approval as a CEO decision", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const { ApiError } = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
    const user = userEvent.setup();
    let asked = 0;
    tenant.mockImplementation(async (path: string, opts?: { body?: { ceo_override?: boolean } }) => {
      if (path.endsWith("/act")) {
        if (!opts?.body?.ceo_override) {
          asked += 1;
          throw new ApiError("CEO_OVERRIDE_CONFIRM", "You raised this item.", 409);
        }
        return { approved: true, ceo_override: true };
      }
      return ROWS;
    });
    view("/approvals");
    const approve = await screen.findAllByRole("button", { name: "Approve" });
    await user.click(approve[0]);
    expect(await screen.findByText("You raised this. Approve it as CEO?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve as CEO" }));
    await vi.waitFor(() =>
      expect(tenant).toHaveBeenCalledWith(
        "/approvals/t1/act",
        expect.objectContaining({ body: expect.objectContaining({ action: "approve", ceo_override: true }) }),
      ),
    );
    expect(asked).toBe(1);
  });

  /**
   * Approving a transit order signs it (owner, 26/12/2026): the server says so,
   * the approver confirms it is them, and the same decision goes again.
   */
  it("asks who is signing when the approval signs the paper, and sends it once confirmed", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const { ApiError } = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
    const user = userEvent.setup();
    const sent: unknown[] = [];
    tenant.mockImplementation(async (path: string, opts?: { body?: { proof?: unknown } }) => {
      if (path.endsWith("/act")) {
        sent.push(opts?.body);
        if (!opts?.body?.proof) {
          throw new ApiError("SIGNING_PROOF_REQUIRED", "Confirm", 428, { doc_type: "TRANSIT_ORDER", entity_ref: "transit_order:o1" } as never);
        }
        return { completed: true, approved: true, dispatch: { result: { signed: true } } };
      }
      return path.startsWith("/signatures/proof") ? { open: false } : ROWS;
    });
    view("/approvals");
    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    expect(await screen.findByRole("dialog", { name: "Confirm With Your Password" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "s3cret{Enter}");
    expect(await screen.findByText("Approved and signed.")).toBeInTheDocument();
    expect(sent).toEqual([{ action: "approve", note: undefined }, { action: "approve", note: undefined, proof: { password: "s3cret" } }]);
  });

  // Seen while filming Leave: the record still reads as waiting after a first
  // answer, and nothing said that the answer had counted.
  it("says the answer counted when somebody else decides next, and only then", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const user = userEvent.setup();
    let result: object = { completed: true, approved: true };
    tenant.mockImplementation(async (path: string) => (path.endsWith("/act") ? result : ROWS));
    view("/approvals");
    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    await vi.waitFor(() => expect(tenant).toHaveBeenCalledWith("/approvals/t1/act", expect.anything()));
    expect(screen.queryByText(/The next person in the chain decides now/)).not.toBeInTheDocument();
    result = { advanced: true, step_seq: 2 };
    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    expect(await screen.findByText("Your answer is recorded. The next person in the chain decides now.")).toBeInTheDocument();
  });

  // DEL-04: its own page kept the copy from before the decision for half a minute.
  it("has the record that was decided read again, wherever it is on screen", async () => {
    const { default: userEvent } = await import("@testing-library/user-event");
    const again = vi.spyOn(openInApp, "invalidateMatching");
    tenant.mockImplementation(async (path: string) => (path.endsWith("/act") ? { completed: true, approved: true, entityRef: "transit_order:to-1" } : ROWS));
    view("/approvals");
    await userEvent.setup().click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    await vi.waitFor(() => expect(again).toHaveBeenCalledWith(expect.anything(), ["to-1"]));
  });
});

/** Control audit A-08 (15/12/2026): a leave's dates read as words, day first. */
describe("Approvals: a leave request's dates", () => {
  it("reads from one day to the other, with no dash", async () => {
    tenant.mockImplementation(async () => [
      {
        approval_task_id: "t9",
        entity_ref: "leave_allowance:l9",
        status: "PENDING",
        step_kind: "APPROVE",
        leave_employee: "Brice Ekwalla",
        leave_kind: "leave",
        leave_starts: "2027-01-04",
        leave_ends: "2027-01-08",
      },
    ]);
    view("/approvals");
    expect((await screen.findAllByText(/^04 Jan 2027 to 08 Jan 2027$/)).length).toBeGreaterThan(0);
  });
});

/** TIM-18 (22/12/2026): whoever decides a leave sees what they are deciding. */
describe("Approvals: a leave request", () => {
  const ROW = {
    approval_task_id: "t9", entity_ref: "leave_allowance:l9", status: "PENDING", step_kind: "APPROVE",
    leave_employee: "Brice Ekwalla", leave_kind: "leave", leave_type: "Sick leave", leave_days: 3,
    leave_starts: "2027-01-04", leave_ends: "2027-01-06",
  };

  it("names the type and the days, and opens the request itself", async () => {
    tenant.mockImplementation(async (path: string) =>
      path.startsWith("/leave/approval/t9")
        ? {
            leave_request_id: "l9", employee_id: "e1", employee_name: "Brice Ekwalla", kind: "leave",
            leave_type_name: "Sick leave", starts_on: "2027-01-04", ends_on: "2027-01-06", days: 3,
            status: "REQUESTED", reason: "Flu", document_vault_id: "v1",
            approval: { approval_task_id: "t9", on_chain: true, can_act: true, action: "approve" },
          }
        : [ROW],
    );
    const { default: userEvent } = await import("@testing-library/user-event");
    view("/approvals");
    expect((await screen.findAllByText("04 Jan 2027 to 06 Jan 2027, 3 days")).length).toBeGreaterThan(0);
    await userEvent.click((await screen.findAllByRole("button", { name: "Sick leave · Brice Ekwalla" }))[0]);
    expect(await screen.findByText("Flu")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the Document" })).toBeInTheDocument();
  });
});
