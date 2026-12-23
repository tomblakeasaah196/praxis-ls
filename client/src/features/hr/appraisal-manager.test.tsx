/**
 * The manager's half of a review, and the reward that follows it (22 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - Submitting asks first, and says so when a KPI has no rating at all.
 *   - A submitted review can go back to draft, and somebody can be taken out of
 *     a round, until the round is released: only for who may approve.
 *   - A disagreement is answered once, with the ratings it corrects.
 *   - The comment is kept when the box is left. It was lost on Close.
 *   - Draft with AI says when it wrote nothing, and never replaces typed words
 *     without asking.
 *   - A reward names the payroll that pays it, and can be withdrawn.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const grants = { approve: true, edit: true };
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (a: string) => (a === "approve" ? grants.approve : a === "edit" ? grants.edit : true), useCanUseModule: () => true };
});
const paged = vi.fn();
vi.mock("@/lib/api-client", async () => ({ ...(await apiClientMock()), tenantPaged: (p: string) => paged(p) }));
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const calls = vi.hoisted(() => ({
  submitReview: vi.fn(),
  sendReviewBack: vi.fn(),
  removeFromRound: vi.fn(),
  answerDispute: vi.fn(),
  saveReviewComment: vi.fn(),
  setReviewActual: vi.fn(),
  narrateReview: vi.fn(),
  recommendReward: vi.fn(),
  withdrawReward: vi.fn(),
}));
vi.mock("@/lib/hr-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api")),
  ...calls,
}));

import type { AppraisalReview } from "@/lib/hr-api";
import { makeQueryClient } from "@/lib/query-client";
import { AppraisalReviewModal } from "./appraisal-review";
import { AppraisalsPage } from "./appraisal";

const LINE = {
  appraisal_id: "a1",
  kpi_target_id: "k1",
  metric: "Punctuality",
  target_value: 95,
  target_unit: "percent" as const,
  weight: 60,
  scale_max: 5,
  rating: null,
  ai_rating: "3.50",
  ai_evidence: { source: "attendance_punctuality", present_days: 20, late_days: 6, on_time_days: 14 },
  auto_source: "attendance_punctuality",
  is_calibrated: false,
};
const REVIEW: AppraisalReview = {
  appraisal_review_id: "r1",
  appraisal_cycle_id: "c1",
  employee_id: "e1",
  employee_name: "Ada Mbarga",
  cycle_name: "H1 Review",
  cycle_status: "SCORING",
  starts_on: "2026-01-01",
  ends_on: "2026-06-30",
  status: "DRAFT",
  manager_comment: null,
  lines: [LINE],
  weights: { total: 100, target: 100, balanced: true },
};

const onClose = vi.fn();
const onSaved = vi.fn();

beforeEach(() => {
  grants.approve = true;
  grants.edit = true;
  Object.values(calls).forEach((f) => f.mockReset().mockResolvedValue({}));
  onClose.mockReset();
  onSaved.mockReset();
  paged.mockReset();
});

async function show(review: Partial<AppraisalReview> = {}) {
  renderScreen(<AppraisalReviewModal reviewId="r1" onClose={onClose} onSaved={onSaved} />, {
    routes: { "/appraisals/reviews/r1": { ...REVIEW, ...review } },
  });
  await screen.findByText("Punctuality");
  return userEvent.setup();
}
/** The question that is asked, above the review. */
const ask = async (title: string | RegExp) =>
  (await screen.findByText(title)).closest("[role=dialog],[role=alertdialog]") as HTMLElement;

describe("submitting", () => {
  it("asks first, then submits with the comment", async () => {
    const user = await show();
    fireEvent.change(screen.getByLabelText("Manager's Comments"), { target: { value: "A steady half." } });
    await user.click(screen.getByRole("button", { name: "Submit Review" }));
    const question = await ask("Submit this review?");
    expect(calls.submitReview).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Submit Review" }));
    await waitFor(() => expect(calls.submitReview).toHaveBeenCalledWith("r1", "A steady half."));
  });

  it("names the KPI that has no rating instead of asking", async () => {
    const user = await show({ lines: [LINE, { ...LINE, appraisal_id: "a2", metric: "Client care", ai_rating: null, ai_evidence: { reason: "manual" }, auto_source: null }] });
    await user.click(screen.getByRole("button", { name: "Submit Review" }));
    expect(await screen.findByText("Rate every KPI before submitting. Still without a rating: Client care")).toBeInTheDocument();
    expect(calls.submitReview).not.toHaveBeenCalled();
  });

  it("is not offered while people are still rating themselves", async () => {
    await show({ cycle_status: "OPEN" });
    expect(screen.queryByRole("button", { name: "Submit Review" })).not.toBeInTheDocument();
  });
});

describe("the figures behind a rating", () => {
  it("have names, and a submitted rating says where it came from", async () => {
    await show({ status: "SUBMITTED", overall_score: 3.5, band: "Exceeds expectations", lines: [{ ...LINE, rating: "3.50" }] });
    expect(screen.getByText("Days Worked 20 · Days on Time 14 · Days Late 6")).toBeInTheDocument();
    expect(screen.getByText("3.5 / 5")).toBeInTheDocument();
    expect(screen.getByText("From the evidence")).toBeInTheDocument();
  });

  it("lets the figure reached be typed on a KPI scored from its target", async () => {
    await show({ lines: [{ ...LINE, metric: "Punctuality", auto_source: "kpi_attainment", ai_rating: null, ai_evidence: { reason: "no_actual", actual: null, target: 95 } }] });
    expect(screen.getByText("No figure typed yet")).toBeInTheDocument();
    const box = screen.getByLabelText("Figure reached for Punctuality");
    fireEvent.change(box, { target: { value: "80" } });
    fireEvent.blur(box);
    await waitFor(() => expect(calls.setReviewActual).toHaveBeenCalledWith("r1", "a1", 80));
  });
});

describe("until the round is released", () => {
  it("sends a submitted review back to draft after a question", async () => {
    const user = await show({ status: "SUBMITTED" });
    await user.click(screen.getByRole("button", { name: "Send Back to Draft" }));
    await user.click(within(await ask("Send this review back to draft?")).getByRole("button", { name: "Send Back to Draft" }));
    await waitFor(() => expect(calls.sendReviewBack).toHaveBeenCalledWith("r1"));
  });

  it("takes somebody out of the round and closes", async () => {
    const user = await show();
    await user.click(screen.getByRole("button", { name: "Take Out of the Round" }));
    await user.click(within(await ask("Take Ada Mbarga out of this round?")).getByRole("button", { name: "Take Out of the Round" }));
    await waitFor(() => expect(calls.removeFromRound).toHaveBeenCalledWith("r1"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it.each([
    ["somebody who may not approve", false, "SCORING"],
    ["anybody once it is released", true, "RELEASED"],
  ])("offers neither to %s", async (_who, approve, cycle_status) => {
    grants.approve = approve;
    await show({ status: "SUBMITTED", cycle_status });
    expect(screen.queryByRole("button", { name: "Send Back to Draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take Out of the Round" })).not.toBeInTheDocument();
  });
});

describe("an employee who disagrees", () => {
  const DISPUTED = { status: "DISPUTED" as const, cycle_status: "RELEASED", employee_comment: "I covered for Paul", lines: [{ ...LINE, rating: "3.50" }] };

  it("is answered once, with the rating it corrects", async () => {
    const user = await show(DISPUTED);
    expect(screen.getByText("I covered for Paul")).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Answer and Finalise" });
    expect(send).toBeDisabled();
    const box = screen.getByLabelText("Your rating for Punctuality");
    fireEvent.change(box, { target: { value: "4.5" } });
    fireEvent.blur(box);
    expect(screen.getByText("1 rating corrected")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Your Answer/), { target: { value: "You are right about March." } });
    await user.click(send);
    await user.click(within(await ask("Send this answer?")).getByRole("button", { name: "Send the Answer" }));
    await waitFor(() =>
      expect(calls.answerDispute).toHaveBeenCalledWith("r1", {
        answer: "You are right about March.",
        ratings: [{ appraisal_id: "a1", rating: 4.5 }],
      }),
    );
  });

  it("shows both sides once answered, and offers no second answer", async () => {
    await show({ ...DISPUTED, status: "FINALISED", dispute_answer: "You are right about March." });
    expect(screen.getByText("You are right about March.")).toBeInTheDocument();
    expect(screen.getByText("The employee said: I covered for Paul")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Answer and Finalise" })).not.toBeInTheDocument();
  });
});

describe("the comment", () => {
  it("is read again when the window is opened again, not from the copy of a moment ago", async () => {
    const routes: Record<string, unknown> = { "/appraisals/reviews/r1": REVIEW };
    function Screen() {
      const [open, setOpen] = React.useState(true);
      return open ? (
        <AppraisalReviewModal reviewId="r1" onClose={() => setOpen(false)} onSaved={onSaved} />
      ) : (
        <button type="button" onClick={() => setOpen(true)}>Open it again</button>
      );
    }
    const user = userEvent.setup();
    // The app keeps an answer for 30 seconds. The harness keeps nothing.
    renderScreen(
      <QueryClientProvider client={makeQueryClient()}>
        <Screen />
      </QueryClientProvider>,
      { routes },
    );
    await user.type(await screen.findByRole("textbox", { name: "Manager's Comments" }), "Good half year");
    // The server answers with what was just saved from here on.
    routes["/appraisals/reviews/r1"] = { ...REVIEW, manager_comment: "Good half year" };
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    await user.click(await screen.findByRole("button", { name: "Open it again" }));
    expect(await screen.findByDisplayValue("Good half year")).toBeInTheDocument();
    calls.saveReviewComment.mockClear();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    await screen.findByRole("button", { name: "Open it again" });
    expect(calls.saveReviewComment).not.toHaveBeenCalled();
  });

  it("is kept when the box is left, once", async () => {
    await show();
    const box = screen.getByLabelText("Manager's Comments");
    fireEvent.change(box, { target: { value: "A steady half." } });
    fireEvent.blur(box);
    await waitFor(() => expect(calls.saveReviewComment).toHaveBeenCalledWith("r1", "A steady half."));
    fireEvent.blur(box);
    expect(calls.saveReviewComment).toHaveBeenCalledTimes(1);
  });

  it("asks before closing when it could not be kept", async () => {
    calls.saveReviewComment.mockRejectedValue(new Error("offline"));
    const user = await show();
    fireEvent.change(screen.getByLabelText("Manager's Comments"), { target: { value: "A steady half." } });
    await user.click(screen.getAllByRole("button", { name: "Close" }).pop() as HTMLElement);
    const question = await ask("Close without your comment?");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Close Anyway" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says when Praxis AI wrote nothing", async () => {
    calls.narrateReview.mockResolvedValue({ ...REVIEW, ai_summary: null });
    const user = await show();
    await user.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(await screen.findByText(/Praxis AI could not write a draft just now/)).toBeInTheDocument();
  });

  it("asks before a draft replaces what was typed", async () => {
    calls.narrateReview.mockResolvedValue({ ...REVIEW, ai_summary: "The draft." });
    const user = await show();
    const box = screen.getByLabelText("Manager's Comments") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Mine." } });
    await user.click(screen.getByRole("button", { name: "Draft with AI" }));
    let question = await ask("Replace what you wrote with the draft?");
    await user.click(within(question).getByRole("button", { name: "Keep Mine" }));
    await waitFor(() => expect(screen.queryByText("Replace what you wrote with the draft?")).not.toBeInTheDocument());
    expect(box.value).toBe("Mine.");
    await user.click(screen.getByRole("button", { name: "Draft with AI" }));
    question = await ask("Replace what you wrote with the draft?");
    await user.click(within(question).getByRole("button", { name: "Use the Draft" }));
    await waitFor(() => expect(box.value).toBe("The draft."));
  });
});

describe("a reward", () => {
  const RATING = { appraisal_id: "a1", employee_name: "Ada Mbarga", period_code: "H1-2026", metric: "Punctuality", rating: 8, scale_max: 10 };
  const page = (row: object) => {
    paged.mockResolvedValue({ data: [row], total: 1, limit: 25, offset: 0, hasMore: false, meta: null });
    renderScreen(<AppraisalsPage />, { routes: { "/appraisals/cycles": [] }, path: "/hr/appraisals" });
    return userEvent.setup();
  };

  it("reads on the KPI's own scale and names the payroll that pays it", async () => {
    calls.recommendReward.mockResolvedValue({ amount: 50000, period_code: "2027-01", pay_month: "2027-01" });
    const user = page(RATING);
    expect(await screen.findByText("8 / 10")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Recommend Reward" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reward Amount/), { target: { value: "50000" } });
    await user.click(within(dialog).getByRole("button", { name: "Recommend Reward" }));
    await waitFor(() => expect(calls.recommendReward).toHaveBeenCalledWith("a1", { amount: 50000, label: "Performance bonus H1-2026" }));
    expect(await screen.findByText(/will be paid to Ada Mbarga with the January 2027 payroll/)).toBeInTheDocument();
  });

  it("names the round, never its code, and the empty label prints what the box shows", async () => {
    calls.recommendReward.mockResolvedValue({ amount: 50000, period_code: "2027-01", pay_month: "2027-01" });
    const user = page({ ...RATING, period_code: "SECOND-HALF-REVIEW-2026", cycle_name: "Second Half Review 2026" });
    expect(await screen.findByText("Second Half Review 2026")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Recommend Reward" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByPlaceholderText("Performance bonus Second Half Review 2026")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Reward Amount/), { target: { value: "50000" } });
    await user.click(within(dialog).getByRole("button", { name: "Recommend Reward" }));
    await waitFor(() =>
      expect(calls.recommendReward).toHaveBeenLastCalledWith("a1", { amount: 50000, label: "Performance bonus Second Half Review 2026" }),
    );
    expect(screen.queryByText(/SECOND-HALF/)).not.toBeInTheDocument();
  });

  it("keeps the label it was given when only the amount changes", async () => {
    calls.recommendReward.mockResolvedValue({ amount: 60000, period_code: "2027-01", pay_month: "2027-01" });
    const user = page({ ...RATING, reward_status: "PENDING", reward_amount: 50000, reward_month: "2027-01", reward_label: "Safety prize" });
    await user.click(await screen.findByRole("button", { name: "Adjust Reward" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reward Amount/), { target: { value: "60000" } });
    await user.click(within(dialog).getByRole("button", { name: "Recommend Reward" }));
    await waitFor(() => expect(calls.recommendReward).toHaveBeenLastCalledWith("a1", { amount: 60000, label: "Safety prize" }));
  });

  it("can be withdrawn while it waits for its payroll", async () => {
    const user = page({ ...RATING, reward_status: "PENDING", reward_amount: 50000, reward_month: "2027-01" });
    expect(await screen.findByText(/^Reward .*January 2027 payroll$/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Adjust Reward" }));
    await user.click(await screen.findByRole("button", { name: "Withdraw Reward" }));
    await user.click(within(await ask("Withdraw this reward?")).getByRole("button", { name: "Withdraw Reward" }));
    await waitFor(() => expect(calls.withdrawReward).toHaveBeenCalledWith("a1"));
  });
});

describe("a line manager with no right on Appraisals (PAY-61)", () => {
  beforeEach(() => {
    grants.approve = false;
    grants.edit = false;
  });

  it("rates and submits their own person's review", async () => {
    await show({ may_rate: true });
    expect(await screen.findByRole("button", { name: "Submit Review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Draft with AI/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Back to Draft" })).toBeNull();
  });

  it("answers their disagreement", async () => {
    await show({ may_rate: true, status: "DISPUTED", cycle_status: "RELEASED", employee_comment: "The dates are wrong" } as Partial<AppraisalReview>);
    expect(await screen.findByRole("button", { name: "Answer and Finalise" })).toBeInTheDocument();
  });

  it("leaves the targets to HR while the round is open", async () => {
    await show({ may_rate: true, cycle_status: "OPEN" });
    expect(screen.queryByRole("button", { name: "Add KPI" })).toBeNull();
  });

  it("only reads any other review", async () => {
    await show({ may_rate: false });
    expect(screen.queryByRole("button", { name: "Submit Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Draft with AI/ })).toBeNull();
  });
});
