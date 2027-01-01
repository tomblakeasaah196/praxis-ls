/**
 * The Review window (owner decision D10, 31/12/2026; APP-52, SIG-26): the paper,
 * its facts, what changed, and the answer under them. The list it opens from is in
 * `approvals.test.tsx`, Today's in `today.test.tsx`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { email: "a@b.test" } }) }));
const pdf = vi.fn();
const view = vi.fn();
vi.mock("@/lib/document-api", () => ({
  fetchDocumentPdf: (...a: unknown[]) => pdf(...a),
  getDocumentView: (...a: unknown[]) => view(...a),
}));
// jsdom draws no canvas: what matters here is which paper is asked for.
vi.mock("@/components/document-preview", async () => {
  const { useEffect } = await import("react");
  return {
    DocumentPreview: ({ title, load }: { title: string; load: (s: AbortSignal) => Promise<Blob> }) => {
      useEffect(() => void load(new AbortController().signal), [load]);
      return <div role="img" aria-label={`Paper of ${title}`} />;
    },
  };
});

import * as openInApp from "@/lib/open-in-app";
import { ApiError } from "@/lib/api-client";
import { ToastProvider } from "@/components/ui/toast";
import { ApprovalReview, type ReviewedApproval } from "./approval-review";
import * as React from "react";

const task = (id: string, over: Partial<ReviewedApproval> = {}): ReviewedApproval => ({
  approval_task_id: id,
  entity_ref: `transit_order:order-${id}`,
  entity_label: `OT-${id}`,
  status: "PENDING",
  step_kind: "APPROVE",
  step_seq: 1,
  workflow_name: "Transit order approval",
  raised_by_name: "Awa Ndiaye",
  created_at: "2026-12-29T09:00:00Z",
  paper: { doc_type: "TRANSIT_ORDER", id: `order-${id}` },
  paper_hidden: false,
  may_decide: true,
  changes: null,
  refused: null,
  signature: null,
  ...over,
});

let tasks: Record<string, ReviewedApproval>;
let act: (id: string, body: Record<string, unknown>) => unknown;
let applyOptions: { has_signature: boolean } | null;
const sent = () => tenant.mock.calls.filter(([p]) => String(p).endsWith("/act")).map(([p, o]) => [p, o.body]);

beforeEach(() => {
  tasks = { t1: task("t1"), t2: task("t2"), t3: task("t3") };
  act = () => ({ completed: true, approved: true });
  applyOptions = null;
  tenant.mockReset();
  tenant.mockImplementation(async (path: string, opts?: { body?: Record<string, unknown> }) => {
    const [, id, what] = /^\/approvals\/([^/]+)\/(review|act)$/.exec(path) || [];
    if (what === "review") {
      if (!tasks[id]) throw new ApiError("NOT_FOUND", "This approval is not waiting for you.", 404);
      return tasks[id];
    }
    if (what === "act") return act(id, opts?.body || {});
    if (path.startsWith("/signatures/proof")) return { open: false };
    if (path.startsWith("/my-signature/apply-options")) return applyOptions;
    return null;
  });
  pdf.mockReset().mockResolvedValue(new Blob(["%PDF"]));
  view.mockReset().mockResolvedValue({
    facts: [
      { key: "client", kind: "text", value: "Probe SARL" },
      { key: "file", kind: "text", value: "OPS-2026-0001" },
    ],
  });
});

const closed = vi.fn();
const decided = vi.fn();
function open(id: string, queue = ["t1", "t2", "t3"]) {
  closed.mockReset();
  decided.mockReset();
  function Harness() {
    const [at, setAt] = React.useState<string | null>(id);
    return at ? (
      <ApprovalReview id={at} queue={queue} onGo={setAt} onDecided={decided} onClose={() => { closed(); setAt(null); }} />
    ) : null;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <ToastProvider>
        <MemoryRouter>
          <Harness />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await screen.findByRole("button", { name }));

describe("Review: what is shown", () => {
  it("shows the paper of the View button, its facts, who asked and since when", async () => {
    open("t1");
    const win = await screen.findByRole("dialog", { name: /OT-t1/ });
    expect(await within(win).findByText("Probe SARL")).toBeInTheDocument();
    expect(within(win).getByText("OPS-2026-0001")).toBeInTheDocument();
    expect(within(win).getByRole("img", { name: /Paper of .*OT-t1/ })).toBeInTheDocument();
    expect(pdf).toHaveBeenCalledWith("TRANSIT_ORDER", "order-t1", null, expect.anything());
    expect(within(win).getByText("Awa Ndiaye")).toBeInTheDocument();
    expect(within(win).getByText("29 Dec 2026")).toBeInTheDocument();
    expect((await axe(win)).violations).toEqual([]);
  });

  it("offers Validate where it is validated and Approve where it is approved, never both", async () => {
    tasks.t1 = task("t1", { step_kind: "VALIDATE" });
    const user = open("t1");
    expect(await screen.findByRole("button", { name: "Validate" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next Approval" }));
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Validate" })).not.toBeInTheDocument();
  });

  it("says what changed since the version before, and which one the paper shows", async () => {
    tasks.t1 = task("t1", {
      changes: {
        version: 2, reason: "The carrier raised its rate", by: "Awa Ndiaye", at: "2026-12-30", shown: "IN_FORCE",
        amount: { from: 152000, to: 182000, currency: "XAF" },
        lines: [
          { what: "CHANGED", label: "Port dues", from: 100000, to: 120000 },
          { what: "ADDED", label: "Escort", from: null, to: 30000 },
        ],
        more: 0, unchanged: 3,
      },
    });
    open("t1");
    expect(await screen.findByText("Changed in Version 2")).toBeInTheDocument();
    expect(screen.getByText("The carrier raised its rate")).toBeInTheDocument();
    expect(screen.getByText(/The paper shows the version approved before/)).toBeInTheDocument();
    expect(screen.getByText(/182[, ]000/)).toBeInTheDocument();
    expect(within(screen.getByText("Escort").closest("li")!).getByText("Added")).toBeInTheDocument();
    expect(screen.getByText("3 other lines did not change.")).toBeInTheDocument();
  });

  it("says what the next version of a costing changes, with its planned cost before and now (CST-39)", async () => {
    const line = { key: "k", label: "Haulage", qty: 1, unit_cost: 350000, is_disbursement: false, amount: 350000, was_amount: 350000, delta: 0 };
    const figures = { qty: 1, unit_cost: 350000, amount: 350000, supplier_vat: 0, is_disbursement: true };
    tasks.t1 = task("t1", {
      entity_ref: "costing:c1", paper: { doc_type: "COSTING", id: "c1" },
      changes: {
        reason: "The supplier charges VAT", by: "Awa Ndiaye", at: "2026-12-30", shown: "IN_FORCE",
        costing: {
          currency: "XAF", total: { from: 350000, to: 417375 }, added: [], removed: [], unchanged_count: 1,
          changed: [{ ...line, was: figures, is: { ...figures, supplier_vat: 67375 } }],
        },
      },
    });
    open("t1");
    const box = (await screen.findByText("What Changed")).closest("section")!;
    expect(box).toHaveTextContent(/The supplier charges VAT.*Planned Cost350,000 XAF → 417,375 XAF\+67,375 XAF \(\+19\.25%\)/);
    expect(within(box).getByRole("listitem")).toHaveTextContent("ChangedHaulage350,000 XAFSupplier's VAT was 0");
    expect(box).toHaveTextContent("1 line unchanged");
    expect(screen.queryByText("Total Before")).not.toBeInTheDocument();
  });

  it("says why it was refused the last time", async () => {
    tasks.t1 = task("t1", { refused: { by: "Brice Ekwalla", at: "2026-12-28", note: "Wrong regime" } });
    open("t1");
    expect(await screen.findByText("Refused by Brice Ekwalla on 28 Dec 2026.")).toBeInTheDocument();
    expect(screen.getByText("Wrong regime")).toBeInTheDocument();
  });

  it("says what was corrected in a costing sent again, under why it was refused (CST-39)", async () => {
    const refused = { by: "Brice Ekwalla", at: "2026-12-28", note: "Last year's rate" };
    const line = { key: "k", label: "Haulage", qty: 1, unit_cost: 350000, is_disbursement: false, amount: 350000, was_amount: 500000, delta: -150000 };
    const figures = { qty: 1, unit_cost: 350000, amount: 350000, supplier_vat: 0, is_disbursement: false };
    const corrected = {
      by_name: "Brice Ekwalla", at: "2026-12-28", reason: "Last year's rate", has_changes: true, currency: "XAF", was_currency: null, rate: null, remarks: false,
      total: { from: 500000, to: 350000 }, added: [], removed: [], unchanged_count: 2,
      changed: [{ ...line, was: { ...figures, unit_cost: 500000, amount: 500000 }, is: figures }],
    };
    tasks.t1 = task("t1", { entity_ref: "costing:c1", paper: { doc_type: "COSTING", id: "c1" }, refused, corrected });
    open("t1");
    const title = await screen.findByText("Changed Since It Was Refused");
    expect(screen.getByText("Last year's rate").compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const box = title.closest("section")!;
    expect(box).toHaveTextContent(/Planned Cost500,000 XAF → 350,000 XAF/);
    expect(within(box).getByRole("listitem")).toHaveTextContent("ChangedHaulage500,000 XAF → 350,000 XAF-150,000 XAF");
    expect(box).toHaveTextContent("2 lines unchanged");
  });

  it("does not ask for a paper the reader may not open, and says so", async () => {
    tasks.t1 = task("t1", { paper: null, paper_hidden: true, entity_facts: { who: "Probe SARL", amount: 5000, currency: "XAF" } });
    open("t1");
    expect(await screen.findByText("The Paper Is Not Shown")).toBeInTheDocument();
    expect(screen.getByText("Probe SARL")).toBeInTheDocument();
    expect(pdf).not.toHaveBeenCalled();
    expect(view).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says why an invoice differs from the quotation, to an approver who may not open it too (BIL-17)", async () => {
    tasks.t1 = task("t1", { entity_ref: "invoice:i1", paper: null, paper_hidden: true, entity_facts: { kind: "FINAL", who: "Probe SARL", currency: "XAF", off_quotation: "Two more days of storage, agreed by phone" } });
    open("t1");
    expect(await screen.findByText("Why It Differs from the Quotation")).toBeInTheDocument();
    expect(screen.getByText("Two more days of storage, agreed by phone")).toBeInTheDocument();
  });

  it("shows a record with no printed paper by its facts", async () => {
    tasks.t1 = task("t1", {
      entity_ref: "payroll_run:p1", entity_label: null, paper: null,
      entity_facts: { who: "Probe SARL", from: "2026-12", amount: 9000000, currency: "XAF" },
    });
    open("t1");
    expect(await screen.findByText(/9[, ]000[, ]000/)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  /** TIM-18 (22/12/2026): whoever decides a leave sees what they are deciding. */
  it("shows a leave request as its own window does, with its document", async () => {
    tasks.t1 = task("t1", {
      entity_ref: "leave_allowance:l9", entity_label: null, paper: null,
      leave_employee: "Brice Ekwalla", leave_kind: "leave", leave_type: "Sick leave", leave_days: 3,
      leave_starts: "2027-01-04", leave_ends: "2027-01-06",
    });
    const before = tenant.getMockImplementation()!;
    tenant.mockImplementation(async (path: string, opts?: object) =>
      path.startsWith("/leave/approval/t1")
        ? {
            leave_request_id: "l9", employee_id: "e1", employee_name: "Brice Ekwalla", kind: "leave",
            leave_type_name: "Sick leave", starts_on: "2027-01-04", ends_on: "2027-01-06", days: 3,
            status: "REQUESTED", reason: "Flu", document_vault_id: "v1",
            approval: { approval_task_id: "t1", on_chain: true, can_act: true, action: "approve" },
          }
        : before(path, opts),
    );
    open("t1");
    expect(await screen.findByText("Flu")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Sick leave · Brice Ekwalla" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the Document" })).toBeInTheDocument();
  });
});

describe("Review: who answers", () => {
  it("tells an approver with no signature image before they approve, with the way to add it (SIG-26)", async () => {
    tasks.t1 = task("t1", { signature: { missing: true } });
    open("t1");
    expect(await screen.findByText("You Have No Signature Image")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add My Signature" })).toHaveAttribute("href", "/workspace/my-signature");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says nothing of it to one who has theirs", async () => {
    tasks.t1 = task("t1", { signature: { missing: false } });
    open("t1");
    await screen.findByRole("button", { name: "Approve" });
    expect(screen.queryByText("You Have No Signature Image")).not.toBeInTheDocument();
  });

  it("offers no answer on the reader's own request, and says somebody else gives it", async () => {
    tasks.t1 = task("t1", { raised_by_me: true, may_decide: false });
    open("t1");
    expect(await screen.findByText("You asked for this, so somebody else answers it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });

  it("offers none to a role that may only read the queue, and says who answers", async () => {
    tasks.t1 = task("t1", { may_decide: false });
    open("t1");
    expect(await screen.findByText("Your role may read this request. Another role answers it.")).toBeInTheDocument();
    for (const name of ["Validate", "Approve", "Reject"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("sends one that is decided on its own page there", async () => {
    tasks.t1 = task("t1", { entity_ref: "salary_advance_request:s1", paper: null, decided_on_record: true, may_decide: false, open_url: "/hr/loans?focus=s1" });
    open("t1");
    expect(await screen.findByRole("link", { name: "Open to Answer" })).toHaveAttribute("href", "/hr/loans?focus=s1");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("says it was answered already, for a link from an old email", async () => {
    tasks.t1 = task("t1", { status: "APPROVED", acted_at: "2026-12-30T10:00:00Z", may_decide: false });
    open("t1", ["t2"]);
    expect(await screen.findByText("Already answered on 30 Dec 2026: Approved.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("says so when it is not the reader's", async () => {
    open("t9");
    expect(await screen.findByText(/This approval is not waiting for you/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});

describe("Review: one after the other", () => {
  it("opens the next one waiting after an answer, and counts what there was at the start", async () => {
    const user = open("t2");
    expect(await screen.findByText("2 of 3")).toBeInTheDocument();
    await press(user, "Approve");
    expect(await screen.findByRole("dialog", { name: /OT-t3/ })).toBeInTheDocument();
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    expect(decided).toHaveBeenCalledTimes(1);
    // The one before it was passed over, so it comes after the last.
    await press(user, "Approve");
    expect(await screen.findByRole("dialog", { name: /OT-t1/ })).toBeInTheDocument();
    await press(user, "Approve");
    expect(await screen.findByText("Nothing else is waiting for you.")).toBeInTheDocument();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(sent().map(([p]) => p)).toEqual(["/approvals/t2/act", "/approvals/t3/act", "/approvals/t1/act"]);
  });

  it("does not answer the next one by a key still held down from the one before", async () => {
    let load: (() => void) | undefined;
    const before = tenant.getMockImplementation()!;
    tenant.mockImplementation(async (path: string, opts?: object) => {
      if (path === "/approvals/t2/review") await new Promise<void>((r) => { load = r; });
      return before(path, opts);
    });
    const user = open("t1");
    (await screen.findByRole("button", { name: "Approve" })).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("2 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    load!();
    expect(await screen.findByRole("button", { name: "Approve" })).not.toHaveFocus();
    await user.keyboard("{Enter}");
    expect(sent()).toHaveLength(1);
  });

  it("stays on one that was refused by the server, and says why", async () => {
    act = () => { throw new ApiError("NOT_ELIGIBLE", "Another role approves this step.", 403); };
    const user = open("t1");
    await press(user, "Approve");
    expect(await screen.findByText(/Another role approves this step/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /OT-t1/ })).toBeInTheDocument();
    expect(decided).not.toHaveBeenCalled();
  });
});

/**
 * A rejection always says why (owner, 10/12/2026), and the CEO deciding an item
 * they raised is asked once, then the decision is sent as a CEO override (APR-01).
 */
describe("Review: deciding", () => {
  it("will not send a rejection without a reason", async () => {
    const user = open("t1");
    await press(user, "Reject");
    // The button cannot be pressed until there is a reason.
    expect(await screen.findByRole("button", { name: "Reject Request" })).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for Rejection/), "no");
    expect(screen.getByRole("button", { name: "Reject Request" })).toBeDisabled();
    await user.clear(screen.getByLabelText(/Reason for Rejection/));
    expect(sent()).toEqual([]);
    await user.type(screen.getByLabelText(/Reason for Rejection/), "Wrong supplier on the request");
    await user.click(screen.getByRole("button", { name: "Reject Request" }));
    await waitFor(() => expect(sent()).toEqual([["/approvals/t1/act", { action: "reject", note: "Wrong supplier on the request" }]]));
  });

  it("keeps the window open when the rejection is given up", async () => {
    const user = open("t1");
    await press(user, "Reject");
    await screen.findByRole("button", { name: "Reject Request" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reject Request" })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog", { name: /OT-t1/ })).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
  });

  it("asks the CEO once, then sends the approval as a CEO decision", async () => {
    let asked = 0;
    act = (_id, body) => {
      if (!body.ceo_override) {
        asked += 1;
        throw new ApiError("CEO_OVERRIDE_CONFIRM", "You raised this item.", 409);
      }
      return { approved: true, ceo_override: true };
    };
    const user = open("t1");
    await press(user, "Approve");
    expect(await screen.findByText("You raised this. Approve it as CEO?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve as CEO" }));
    await waitFor(() => expect(sent().at(-1)).toEqual(["/approvals/t1/act", expect.objectContaining({ action: "approve", ceo_override: true })]));
    expect(asked).toBe(1);
  });

  /**
   * Approving a transit order signs it (owner, 26/12/2026): the server says so,
   * the approver confirms it is them, and the same decision goes again.
   */
  it("asks who is signing when the approval signs the paper, and sends it once confirmed", async () => {
    act = (_id, body) => {
      if (!body.proof) throw new ApiError("SIGNING_PROOF_REQUIRED", "Confirm", 428, { doc_type: "TRANSIT_ORDER", entity_ref: "transit_order:o1" } as never);
      return { completed: true, approved: true, dispatch: { result: { signed: true } } };
    };
    const user = open("t1");
    await press(user, "Approve");
    expect(await screen.findByRole("dialog", { name: "Confirm With Your Password" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Password"), "s3cret{Enter}");
    expect(await screen.findByText("Approved and signed.")).toBeInTheDocument();
    expect(sent().map(([, body]) => body)).toEqual([{ action: "approve", note: undefined }, { action: "approve", note: undefined, proof: { password: "s3cret" } }]);
  });

  // The page's own Approve said nothing of it (SIG-26): the paper went out with a name and no signature.
  it("says once it is signed that only the name is on it, to somebody with no signature image", async () => {
    act = (_id, body) => {
      if (!body.proof) throw new ApiError("SIGNING_PROOF_REQUIRED", "Confirm", 428, { doc_type: "TRANSIT_ORDER", entity_ref: "transit_order:o1" } as never);
      return { completed: true, approved: true, dispatch: { result: { signed: true } } };
    };
    applyOptions = { has_signature: false };
    const user = open("t1");
    await press(user, "Approve");
    await user.type(await screen.findByLabelText("Password"), "s3cret{Enter}");
    expect(await screen.findByText("You have no signature image: only your name is printed on this paper.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add My Signature" })).toBeInTheDocument();
  });

  // Seen while filming Leave: the record still reads as waiting after a first
  // answer, and nothing said that the answer had counted.
  it("says the answer counted when somebody else decides next, and only then", async () => {
    const user = open("t1");
    await press(user, "Approve");
    await screen.findByRole("dialog", { name: /OT-t2/ });
    expect(screen.queryByText(/The next person in the chain decides now/)).not.toBeInTheDocument();
    act = () => ({ advanced: true, step_seq: 2 });
    await press(user, "Approve");
    expect(await screen.findByText("Your answer is recorded. The next person in the chain decides now.")).toBeInTheDocument();
  });

  // Click tests of 01/01/2027: whoever decides both steps pressed Approve and was
  // shown Approve again, as if nothing had happened.
  it.each([
    ["approved, and the next step is theirs", "approve", { advanced: true, step: { n: 1, of: 2, next: 2 }, next: { yours: true, waits_for: null } }, "Step 1 of 2 approved. Step 2 is yours too."],
    ["validated, and the next step is theirs", "validate", { advanced: true, step: { n: 1, of: 2, next: 2 }, next: { yours: true, waits_for: null } }, "Step 1 of 2 validated. Step 2 is yours too."],
    ["somebody else's, by name", "approve", { advanced: true, step: { n: 1, of: 3, next: 2 }, next: { yours: false, waits_for: "Accountant" } }, "Step 1 of 3 approved. It now waits for: Accountant."],
    ["somebody else's, by name, after a check", "validate", { advanced: true, step: { n: 1, of: 3, next: 2 }, next: { yours: false, waits_for: "Accountant" } }, "Step 1 of 3 validated. It now waits for: Accountant."],
    ["a second chain, theirs too", "validate", { completed: true, approved: true, next: { yours: true, waits_for: null } }, "Your answer is recorded. The next step is yours too."],
    ["a second chain, somebody else's", "approve", { completed: true, approved: true, next: { yours: false, waits_for: "Accountant" } }, "Your answer is recorded. It now waits for: Accountant."],
    ["a decision after the chain, and nobody named", "approve", { completed: true, approved: true, next: { yours: false, waits_for: null } }, "Your answer is recorded. The next step is somebody else's."],
    ["nobody named", "approve", { advanced: true, step: { n: 1, of: 2, next: 2 }, next: { yours: false, waits_for: null } }, "Your answer is recorded. The next person in the chain decides now."],
  ])("says what was done and whose turn it is: %s", async (_case, action, answer, said) => {
    if (action === "validate") tasks.t1 = task("t1", { step_kind: "VALIDATE" });
    act = () => answer;
    const user = open("t1");
    await press(user, action === "validate" ? "Validate" : "Approve");
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("says nothing more when that was the last answer", async () => {
    act = () => ({ completed: true, approved: true, next: null });
    const user = open("t1");
    await press(user, "Approve");
    await screen.findByRole("dialog", { name: /OT-t2/ });
    expect(screen.queryByText(/Your answer is recorded|Step 1/)).not.toBeInTheDocument();
  });

  // DEL-04: its own page kept the copy from before the decision for half a minute.
  it("has the record that was decided read again, wherever it is on screen", async () => {
    const again = vi.spyOn(openInApp, "invalidateMatching");
    act = () => ({ completed: true, approved: true, entityRef: "transit_order:to-1" });
    const user = open("t1");
    await press(user, "Approve");
    await waitFor(() => expect(again).toHaveBeenCalledWith(expect.anything(), ["to-1"]));
  });
});
