/**
 * Control > Approvals, the list. Its row has one button, Review, and nothing is
 * decided from it (owner decision D10, 31/12/2026). What is behind Review, the
 * answer included, is in `approval-review.test.tsx`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});

vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { email: "a@b.test" } }) }));

import { ToastProvider } from "@/components/ui/toast";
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

/** What the server answers: the list, and one of its rows opened. */
const answers = (rows: object[], one: object = {}) => async (path: string) => {
  const id = /^\/approvals\/([^/]+)\/review$/.exec(path)?.[1];
  if (!id) return path.startsWith("/approvals") ? rows : null;
  return {
    ...rows.find((r) => (r as { approval_task_id: string }).approval_task_id === id),
    paper: null, paper_hidden: false, may_decide: true, changes: null, refused: null, signature: null, ...one,
  };
};
const row = (id: string) => within(document.querySelector(`tr[data-row-key="${id}"]`) as HTMLElement);

describe("Approvals: a row opens its Review window", () => {
  beforeEach(() => {
    tenant.mockImplementation(answers(ROWS));
  });

  it("has Review and no other button to press", async () => {
    view("/approvals");
    await screen.findAllByText(/PR-1043/);
    const names = row("t1").getAllByRole("button").map((b) => b.textContent);
    expect(names).toEqual([expect.stringContaining("PR-1042"), "Review"]);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });

  it("from the button, and from anywhere on the row", async () => {
    const user = userEvent.setup();
    view("/approvals");
    await screen.findAllByText(/PR-1043/);
    await user.click(row("t1").getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("dialog", { name: /PR-1042/ })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(row("t2").getByText("2,000"));
    expect(await screen.findByRole("dialog", { name: /PR-1043/ })).toBeInTheDocument();
  });

  it("arrives open from an alert or an email, on the approval it names (B-06)", async () => {
    view("/approvals?focus=t2");
    expect(await screen.findByRole("dialog", { name: /PR-1043/ })).toBeInTheDocument();
    expect(tenant).toHaveBeenCalledWith("/approvals/t2/review");
    expect(document.querySelector('[data-row-key="t2"]')?.className).toMatch(/outline-primary/);
    expect(document.querySelector('[data-row-key="t1"]')?.className ?? "").not.toMatch(/outline-primary/);
  });
});

describe("Approvals: finding one", () => {
  const MIXED = [...ROWS, { approval_task_id: "t3", entity_ref: "costing:CST-7", status: "PENDING", step_kind: "VALIDATE", raised_by_name: "Awa Ndiaye" }];
  beforeEach(() => {
    tenant.mockImplementation(answers(MIXED));
  });
  const listed = () => [...document.querySelectorAll("tr[data-row-key]")].map((r) => r.getAttribute("data-row-key"));

  it("each total shows its own, and a second press shows everything again", async () => {
    const user = userEvent.setup();
    view("/approvals");
    const validate = await screen.findByRole("button", { name: "To Validate: 1" });
    await user.click(validate);
    expect(listed()).toEqual(["t3"]);
    await user.click(validate);
    expect(listed()).toEqual(["t1", "t2", "t3"]);
  });

  it("searches what the row says, and offers the whole list back when nothing matches", async () => {
    const user = userEvent.setup();
    view("/approvals");
    await screen.findAllByText(/PR-1043/);
    const box = screen.getByRole("searchbox", { name: "Search approvals" });
    await user.type(box, "awa");
    await waitFor(() => expect(listed()).toEqual(["t3"]));
    await user.clear(box);
    await user.type(box, "nothing like it");
    await user.click(await screen.findByRole("button", { name: "Clear Filters" }));
    await waitFor(() => expect(listed()).toEqual(["t1", "t2", "t3"]));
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
    expect(screen.getAllByText("24 Dec 2026").length).toBeGreaterThan(0);
    const row = document.querySelector('[data-row-key="t3"]')?.textContent;
    expect(row?.match(/1,250,000/g)).toHaveLength(1);
    // Who asked has its own column, so the line under the name does not say it again.
    expect(row?.match(/Awa Ndiaye/g)).toHaveLength(1);
    // The heading of the column names the currency, once.
    expect(row).not.toContain("XAF");
    expect(screen.getAllByText("Amount · XAF").length).toBeGreaterThan(0);
  });

  it("says the operations file a waiting invoice is for, after the client (E2E-102)", async () => {
    tenant.mockImplementation(async () => [{ ...invoice, entity_facts: { ...invoice.entity_facts, file: "SLAS-OPS-2026-0001" } }]);
    view("/approvals");
    expect((await screen.findAllByText("Invoice · Probe SARL, SLAS-OPS-2026-0001")).length).toBeGreaterThan(0);
  });

  // It stood on the invoice's own page alone (BIL-17).
  it("says why an invoice differs from the quotation, when its author had to say", async () => {
    tenant.mockImplementation(async () => [{ ...invoice, entity_facts: { ...invoice.entity_facts, off_quotation: "Two more days of storage, agreed by phone" } }]);
    view("/approvals");
    expect((await screen.findAllByText("Differs from the quotation: Two more days of storage, agreed by phone")).length).toBeGreaterThan(0);
  });

  it("says who a costing is for, and the request it prices while there is no file (E2E-112)", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "costing:3fa85f64-5717-4562-b3fc-2c963f66afa6", entity_label: "SLAS-CST-2026-0009",
      entity_facts: { number: "SLAS-CST-2026-0009", who: "Probe SARL", file: "SLAS-SQ-2026-0014", amount: "1905.61", currency: "EUR" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("Costing SLAS-CST-2026-0009 · Probe SARL, SLAS-SQ-2026-0014")).length).toBeGreaterThan(0);
    // What waits is in francs in its own column; the sheet's own currency is said beside the name.
    expect(screen.getAllByText("1,905.61 EUR").length).toBeGreaterThan(0);
  });

  it("says who the next version of a costing is for, under the name it already has (E2E-112)", async () => {
    tenant.mockImplementation(async () => [{
      ...invoice, entity_ref: "costing:3fa85f64-5717-4562-b3fc-2c963f66afa6", subject: "SLAS-CST-2026-0009 · New version",
      entity_facts: { number: "SLAS-CST-2026-0009", who: "Probe SARL", file: "SLAS-OPS-2026-0001", amount: "1250000", currency: "XAF" },
    }]);
    view("/approvals");
    expect((await screen.findAllByText("SLAS-CST-2026-0009 · New version")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Probe SARL, SLAS-OPS-2026-0001").length).toBeGreaterThan(0);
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
    expect(screen.getAllByText("900.00 EUR · 20 Dec 2026").length).toBeGreaterThan(0);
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
