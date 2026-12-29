/** Where a paper's approval stands, on its page (SIG-08): what each reader is offered, and what it says. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PaperApproval as Approval } from "@/lib/document-api";

const grants = vi.hoisted(() => ({ edit: true }));
const ask = vi.hoisted(() => vi.fn(async () => ({ state: "WAITING" })));
const decide = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/route-access", async (real) => ({ ...(await real<object>()), useCan: () => () => grants.edit }));
vi.mock("@/lib/document-api", async (real) => ({ ...(await real<object>()), askPaperApproval: ask }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [decide, null] }));

import { ToastProvider } from "@/components/ui/toast";
import { PaperApproval } from "./paper-approval";

const changed = vi.fn();
const show = (approval: Approval) => render(
  <QueryClientProvider client={new QueryClient()}>
    <ToastProvider>
      <PaperApproval docType="TRIP_SHEET" id="t-1" approval={approval} moduleKey="MOD-42" onChanged={changed} />
    </ToastProvider>
  </QueryClientProvider>,
);
const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  grants.edit = true;
  vi.clearAllMocks();
});

describe("the approval of a paper, on its page", () => {
  it("offers Approve and Reject to whoever's turn it is, and reads the page again", async () => {
    const approval: Approval = { state: "WAITING", approval_task_id: "a-1", waits_for: "CEO", may_decide: true };
    show(approval);
    expect(screen.getByText("It is your turn to approve it.")).toBeInTheDocument();
    fireEvent.click(button("Approve")!);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(decide).toHaveBeenCalledWith(approval, "approve");
    expect(button("Send for Approval")).toBeNull();
  });

  it("says whose turn it is to everybody else", () => {
    show({ state: "WAITING", approval_task_id: "a-1", waits_for: "CEO", may_decide: false });
    expect(screen.getByText("Waiting for CEO.")).toBeInTheDocument();
    expect([button("Approve"), button("Reject"), button("Send for Approval")]).toEqual([null, null, null]);
  });

  it("says who refused it and why, and sends it again", async () => {
    show({ state: "REFUSED", by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "Wrong vehicle" });
    expect(screen.getByText("Wrong vehicle")).toBeInTheDocument();
    expect(screen.getByText(/Refused by Jean Example on/)).toBeInTheDocument();
    fireEvent.click(button("Send for Approval")!);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(ask).toHaveBeenCalledWith("TRIP_SHEET", "t-1");
  });

  it("offers to send one nobody was ever asked about, to whoever may change it", () => {
    const { unmount } = show({ state: "UNSENT" });
    expect(button("Send for Approval")).toBeInTheDocument();
    unmount();
    grants.edit = false;
    show({ state: "UNSENT" });
    expect(button("Send for Approval")).toBeNull();
  });

  it("asks nothing while the trip is still under way, nor once it is approved", () => {
    const { unmount } = show({ state: "OPEN" });
    expect(screen.getByText("It goes for approval once it is finished.")).toBeInTheDocument();
    expect(button("Send for Approval")).toBeNull();
    unmount();
    show({ state: "APPROVED", by: "Jean Example" });
    expect(screen.queryByText(/approv/i)).toBeNull();
  });
});

/** It has no effect until it is approved: refused, it is corrected and submitted where it is kept. */
describe("the approval of a credit note, on its page", () => {
  it("says it has no effect yet, and offers no Send for Approval once refused", () => {
    const { unmount } = show({ state: "WAITING", counts: false, approval_task_id: "a-1", may_decide: false });
    expect(screen.getByText("It has no effect until then.")).toBeInTheDocument();
    unmount();
    show({ state: "REFUSED", counts: false, by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "The wrong charge" });
    expect(screen.getByText("The wrong charge")).toBeInTheDocument();
    expect(screen.getByText("Correct it, then submit it again.")).toBeInTheDocument();
    expect(button("Send for Approval")).toBeNull();
  });

  it("a letter refused is not corrected: a new one is written", () => {
    show({ state: "REFUSED", counts: false, final: true, by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "Wrong limit" });
    expect(screen.getByText("Wrong limit")).toBeInTheDocument();
    expect(screen.getByText("It stays refused. Write a new one instead.")).toBeInTheDocument();
    expect([button("Send for Approval"), screen.queryByText("Correct it, then submit it again.")]).toEqual([null, null]);
  });
});
