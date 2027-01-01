/**
 * Approval Chains (tracker WF-01 to WF-09): the chain window edits the whole
 * list and saves it in one request, in the order on screen.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, optionsOf } from "@/test/choose";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => true };
});

import { ApprovalChainsPage } from "./approval-chains";

const CHAINS = [
  {
    event_type_id: "e1",
    event_type_key: "disbursal.requested",
    event_name: "Cash request raised",
    approval_needed: true,
    workflow_id: "w1",
    name: "Cash request",
    is_active: true,
    steps: [
      { workflow_step_id: "s1", step_seq: 1, step_kind: "APPROVE", approver_kind: "LINE_MANAGER", role_id: null },
      { workflow_step_id: "s2", step_seq: 2, step_kind: "APPROVE", approver_kind: "ROLE", role_id: "r-ceo" },
    ],
    step_count: 2,
    version_no: 2,
    pending_count: 0,
    decider_role_ids: ["r-ceo"],
    capabilities_held: [],
  },
  {
    event_type_id: "e2",
    event_type_key: "pr.submitted",
    event_name: "Purchase request submitted",
    approval_needed: null,
    workflow_id: null,
    name: null,
    is_active: null,
    steps: [],
    step_count: 0,
    version_no: null,
    pending_count: 0,
  },
  {
    event_type_id: "e3",
    event_type_key: "regie.write_off",
    event_name: "Advance written off",
    approval_needed: false,
    workflow_id: null,
    name: null,
    is_active: null,
    steps: [],
    step_count: 0,
    version_no: null,
    pending_count: 0,
  },
];
const ROLES = [
  { role_id: "r-ceo", code: "CEO", name: "CEO" },
  { role_id: "r-fin", code: "FIN", name: "Finance Manager" },
];
const VERSIONS = [
  {
    workflow_version_id: "v2",
    workflow_id: "w1",
    version_no: 2,
    snapshot: { name: "Cash request", is_active: true, steps: CHAINS[0].steps },
    change_note: "Line manager first, then the CEO",
    changed_by_name: "Ada Admin",
    created_at: "2026-12-10T09:00:00Z",
  },
  {
    workflow_version_id: "v1",
    workflow_id: "w1",
    version_no: 1,
    snapshot: { name: "Cash request", is_active: true, steps: [CHAINS[0].steps[1]] },
    change_note: "Created.",
    changed_by_name: "Ada Admin",
    created_at: "2026-12-01T09:00:00Z",
  },
];

beforeEach(() => {
  tenant.mockReset();
  tenant.mockImplementation(async (path: string, opts?: { method?: string }) => {
    if (opts?.method === "PUT") return { ...CHAINS[0], steps: [], version: { version_no: 3 } };
    if (path === "/approval-chains") return CHAINS;
    if (path === "/roles") return ROLES;
    if (path === "/scopes/tree") return [];
    if (path === "/workflows/w1/versions") return VERSIONS;
    return [];
  });
});

function view() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <ToastProvider>
        <MemoryRouter>
          <ApprovalChainsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** Owner, 31/12/2026: the totals did nothing on a click, and there was no search. */
describe("finding one of them", () => {
  const listed = () => ["Starts when: Cash request raised", "Starts when: Purchase request submitted", "Advance written off"].map((t) => screen.queryAllByText(t).length > 0);

  it("a total shows its own events, and pressed again shows them all", async () => {
    const user = userEvent.setup();
    view();
    await screen.findAllByText("Payment request");
    expect(listed()).toEqual([true, true, true]);
    await user.click(screen.getByRole("button", { name: "Chains On: 1" }));
    expect(listed()).toEqual([true, false, false]);
    await user.click(screen.getByRole("button", { name: "Need No Approval: 1" }));
    expect(listed()).toEqual([false, false, true]);
    // No empty list above the one that has them.
    expect(screen.queryByText("No Matching Approval Chains")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Need No Approval: 1" }));
    expect(listed()).toEqual([true, true, true]);
  });

  it("the search reads the chain, its event and who answers it, and the totals stay whole", async () => {
    const user = userEvent.setup();
    view();
    await screen.findAllByText("Payment request");
    const box = screen.getByRole("searchbox", { name: "Search approval chains" });
    await user.type(box, "ceo");
    await waitFor(() => expect(listed()).toEqual([true, false, false]));
    await user.clear(box);
    await user.type(box, "purchase");
    await waitFor(() => expect(listed()).toEqual([false, true, false]));
    expect(screen.getByRole("button", { name: "All Events: 3" })).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "zebra");
    await user.click(await screen.findByRole("button", { name: "Clear Filters" }));
    await waitFor(() => expect(listed()).toEqual([true, true, true]));
  });
});

describe("Approval Chains", () => {
  it("lists every approvable event: a chain, one with no chain yet, and one that needs no approval", async () => {
    view();
    expect((await screen.findAllByText("Payment request")).length).toBeGreaterThan(0);
    // Nothing opens by itself: an event with no chain has no workflow id either.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByText("Starts when: Cash request raised").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No Chain Yet").length).toBeGreaterThan(0);
    expect(screen.getByText("No Approval Needed")).toBeInTheDocument();
    expect(screen.getAllByText("Advance written off").length).toBeGreaterThan(0);
    // The chain reads left to right, line manager first.
    const trail = screen.getAllByRole("list", { name: "Steps in order" })[0];
    expect(within(trail).getByText("Line Manager")).toBeInTheDocument();
    expect(within(trail).getByText("CEO")).toBeInTheDocument();
  });

  it("saves the whole list in the order on screen, after a reorder", async () => {
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("button", { name: "Move step 2 up" });
    await user.click(within(dialog).getByRole("button", { name: "Move step 2 up" }));
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/workflows/w1/steps", expect.objectContaining({ method: "PUT" })));
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT")!;
    const steps = (put[1] as { body: { steps: { workflow_step_id?: string; approver_kind: string }[] } }).body.steps;
    expect(steps.map((s) => s.workflow_step_id)).toEqual(["s2", "s1"]);
    expect(steps[1].approver_kind).toBe("LINE_MANAGER");
  });

  it("asks before removing a step, and the steps after it close the gap", async () => {
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Remove step 1" }));
    expect(await screen.findByText("Remove step 1?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Step" }));
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: "Remove step 2" })).not.toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/workflows/w1/steps", expect.objectContaining({ method: "PUT" })));
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT")!;
    expect((put[1] as { body: { steps: unknown[] } }).body.steps).toHaveLength(1);
  });

  it("offers the requester's line manager as who decides a step", async () => {
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Add Step" }));
    const pickers = within(dialog).getAllByLabelText(/Who Decides/);
    const last = pickers[pickers.length - 1];
    expect(optionsOf(last)).toContain("The requester's line manager");
    // A new step with nobody chosen cannot be saved.
    expect(within(dialog).getByRole("button", { name: "Save Changes" })).toBeDisabled();
    choose(last, "Finance Manager");
    expect(within(dialog).getByRole("button", { name: "Save Changes" })).toBeEnabled();
  });

  it("shows the chain's history of versions, newest first", async () => {
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("radio", { name: /History/ }));
    expect(await within(dialog).findByText("Version 2")).toBeInTheDocument();
    expect(within(dialog).getByText("Line manager first, then the CEO")).toBeInTheDocument();
    expect(within(dialog).getByText("Version 1")).toBeInTheDocument();
    expect(within(dialog).getByText("Current")).toBeInTheDocument();
  });

  // Owner decision D4 (15/12/2026): whoever edits chains keeps the last word,
  // but the screen says, in words, when a step names someone who cannot decide.
  it("warns on a step whose role cannot decide, and asks before saving it", async () => {
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "Add Step" }));
    const pickers = within(dialog).getAllByLabelText(/Who Decides/);
    choose(pickers[pickers.length - 1] as HTMLButtonElement, "Finance Manager");
    expect(
      within(dialog).getByText(/Finance Manager cannot decide this step: the role has no Approve on this register/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Save a chain only the CEO can finish?")).toBeInTheDocument();
    expect(tenant).not.toHaveBeenCalledWith("/workflows/w1/steps", expect.objectContaining({ method: "PUT" }));
    await user.click(screen.getByRole("button", { name: "Save Anyway" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/workflows/w1/steps", expect.objectContaining({ method: "PUT" })));
  });

  it("shows a step's required authority, warns when nobody holds it, and clears it", async () => {
    const withAuthority = CHAINS.map((c, i) =>
      i === 0
        ? { ...c, steps: [{ ...c.steps[1], capability_code: "APPROVER" }] }
        : c,
    );
    tenant.mockImplementation(async (path: string, opts?: { method?: string }) => {
      if (opts?.method === "PUT") return { ...CHAINS[0], steps: [], version: { version_no: 3 } };
      if (path === "/approval-chains") return withAuthority;
      if (path === "/roles") return ROLES;
      if (path === "/scopes/tree") return [];
      if (path === "/workflows/w1/versions") return VERSIONS;
      return [];
    });
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Nobody holds the Signing Authority this step requires/)).toBeInTheDocument();
    const authority = within(dialog).getByRole("combobox", { name: "Authority Required" }) as HTMLButtonElement;
    expect(authority.value).toBe("APPROVER");
    choose(authority, "");
    expect(within(dialog).queryByText(/Nobody holds the Signing Authority/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/workflows/w1/steps", expect.objectContaining({ method: "PUT" })));
    const put = tenant.mock.calls.find((c) => c[1]?.method === "PUT")!;
    expect((put[1] as { body: { steps: { capability_code: string | null }[] } }).body.steps[0].capability_code).toBeNull();
  });

  /** Each event as it is, with what the server says becomes of its records. */
  const afterwards = (not_needed: string) =>
    tenant.mockImplementation(async (path: string) => {
      if (path === "/approval-chains") return CHAINS.map((c) => ({ ...c, without_chain: { no_chain: not_needed, not_needed } }));
      return path === "/roles" ? ROLES : [];
    });

  it.each([
    ["ASKED", "Whoever may approve the record in its register is asked instead."],
    ["GENERAL", "The record follows the chain of all payment requests at this step."],
    ["POSTER", "Whoever may approve the record posts it."],
  ])("never says a record goes unchecked when somebody is still asked: %s", async (outcome, sentence) => {
    afterwards(outcome);
    const user = userEvent.setup();
    view();
    await screen.findAllByText("Payment request");
    // The one already switched off says it where it stands.
    expect(screen.getAllByText(sentence).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole("button", { name: "Needs No Approval" })[0]);
    const asks = within(await screen.findByRole("dialog"));
    expect(asks.getByText("Use no chain for Payment request?")).toBeInTheDocument();
    expect(asks.getByText(new RegExp(sentence))).toBeInTheDocument();
    expect(asks.queryByText(/nobody checking it|nothing new waits/)).not.toBeInTheDocument();
    await user.click(asks.getByRole("button", { name: "Use No Chain" }));
    expect(await screen.findByText("Payment request now uses no chain.")).toBeInTheDocument();
  });

  it("says that an event switched to Needs No Approval goes through unchecked, before it does", async () => {
    afterwards("PASSES");
    const user = userEvent.setup();
    view();
    await screen.findAllByText("Payment request");
    await user.click(screen.getAllByRole("button", { name: "Needs No Approval" })[0]);
    expect(
      await screen.findByText(/From now on, Cash request raised goes through with nobody checking it/),
    ).toBeInTheDocument();
  });

  it("asks the same when the chain is switched off in its own window, and keeps it on when the answer is no", async () => {
    afterwards("ASKED");
    const user = userEvent.setup();
    view();
    await user.click((await screen.findAllByText("Payment request"))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("switch", { name: "Chain On" }));
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    const asked = (await screen.findByText("Use no chain for Payment request?")).closest<HTMLElement>("[role=dialog]")!;
    expect(within(asked).getByText(/Whoever may approve the record in its register is asked instead/)).toBeInTheDocument();
    await user.click(within(asked).getByRole("button", { name: "Keep It" }));
    expect(tenant).not.toHaveBeenCalledWith("/workflows/w1", expect.anything());

    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await user.click(await screen.findByRole("button", { name: "Use No Chain" }));
    await waitFor(() => expect(tenant).toHaveBeenCalledWith("/workflows/w1", expect.objectContaining({ body: { is_active: false } })));
  });
});

/** A role Praxis ships, and one this company gave the same name: only one of them has the people. */
describe("two roles with one name", () => {
  const TWO = [
    { role_id: "r-ceo", code: "CEO", name: "CEO" },
    { role_id: "r-a", code: "ACCOUNTANT", name: "Accountant", is_system: true },
    { role_id: "r-b", code: "ACC_2", name: "Accountant", is_system: false },
  ];
  const step = (role_id: string) => ({ workflow_step_id: `s-${role_id}`, step_seq: 1, step_kind: "APPROVE", approver_kind: "ROLE", role_id });
  const served = (roles: unknown[]) =>
    tenant.mockImplementation(async (path: string) => {
      if (path === "/approval-chains") return [{ ...CHAINS[0], steps: [step("r-a"), step("r-b")] }];
      if (path === "/roles") return roles;
      return [];
    });

  it("are told apart in the list and where one is chosen", async () => {
    const user = userEvent.setup();
    served(TWO);
    view();
    expect((await screen.findAllByText("Accountant (starter role)")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Accountant (your company's own)").length).toBeGreaterThan(0);
    await user.click(screen.getAllByText("Payment request")[0]);
    const dialog = await screen.findByRole("dialog");
    const options = optionsOf((await within(dialog).findAllByLabelText(/Who Decides/))[0]);
    expect(options).toEqual(expect.arrayContaining(["CEO", "Accountant (starter role)", "Accountant (your company's own)"]));
    expect(options).not.toContain("Accountant");
  });

  it("are told apart by their code when the company made both", async () => {
    served(TWO.map((r) => ({ ...r, is_system: false })));
    view();
    expect((await screen.findAllByText("Accountant (ACCOUNTANT)")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Accountant (ACC_2)").length).toBeGreaterThan(0);
  });
});
