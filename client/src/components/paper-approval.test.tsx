/** Where a paper's approval stands, beside it (SIG-08). Its buttons are tested with the page (document-view.test.tsx). */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { PaperApproval as Approval } from "@/lib/document-api";
import { PaperApproval } from "./paper-approval";

const show = (approval: Approval) => render(<PaperApproval approval={approval} />);

describe("the approval of a paper, on its page", () => {
  it("says whose turn it is, the reader's own included", () => {
    const { unmount } = show({ state: "WAITING", approval_task_id: "a-1", waits_for: "CEO", may_decide: true });
    expect(screen.getByText("It is your turn to approve it.")).toBeInTheDocument();
    unmount();
    show({ state: "WAITING", approval_task_id: "a-1", waits_for: "CEO", may_decide: false });
    expect(screen.getByText("Waiting for CEO.")).toBeInTheDocument();
  });

  it("says who refused it and why", () => {
    show({ state: "REFUSED", by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "Wrong vehicle" });
    expect(screen.getByText("Wrong vehicle")).toBeInTheDocument();
    expect(screen.getByText(/Refused by Jean Example on/)).toBeInTheDocument();
  });

  it("says a trip still under way goes for approval later, and nothing once it is approved", () => {
    const { unmount } = show({ state: "OPEN" });
    expect(screen.getByText("It goes for approval once it is finished.")).toBeInTheDocument();
    unmount();
    show({ state: "APPROVED", by: "Jean Example" });
    expect(screen.queryByText(/approv/i)).toBeNull();
  });
});

/** It has no effect until it is approved: refused, it is corrected and submitted where it is kept. */
describe("the approval of a credit note, on its page", () => {
  it("says it has no effect yet, and what to do once refused", () => {
    const { unmount } = show({ state: "WAITING", counts: false, approval_task_id: "a-1", may_decide: false });
    expect(screen.getByText("It has no effect until then.")).toBeInTheDocument();
    unmount();
    show({ state: "REFUSED", counts: false, by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "The wrong charge" });
    expect(screen.getByText("The wrong charge")).toBeInTheDocument();
    expect(screen.getByText("Correct it, then submit it again.")).toBeInTheDocument();
  });

  it("a letter refused is not corrected: a new one is written", () => {
    show({ state: "REFUSED", counts: false, final: true, by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "Wrong limit" });
    expect(screen.getByText("Wrong limit")).toBeInTheDocument();
    expect(screen.getByText("It stays refused. Write a new one instead.")).toBeInTheDocument();
    expect(screen.queryByText("Correct it, then submit it again.")).toBeNull();
  });
});
