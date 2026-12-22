/**
 * The employee's side of an appraisal round (owner, 5 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - While the round is Open the person rates themselves on each KPI, and the
 *     rating is saved when the box is left. Nothing scored is on screen.
 *   - Once scoring starts the ratings are locked.
 *   - Only after release does the person see the manager's rating, the
 *     evidence, the overall figure and the training worth considering, and
 *     only then can they acknowledge or dispute.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const selfRateLine = vi.fn();
const respondToReview = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    selfRateLine: (...a: unknown[]) => selfRateLine(...a),
    respondToReview: (...a: unknown[]) => respondToReview(...a),
  };
});

import { ApiError } from "@/lib/api-client";
import { MyReviewCard } from "./appraisal-review";
import type { MyReview } from "@/lib/hr-api";

const LINE = {
  appraisal_id: "a1",
  metric: "Punctuality",
  target_value: 95,
  weight: 60,
  scale_max: 5,
  self_rating: null,
  self_note: null,
};

const OPEN: MyReview = {
  appraisal_review_id: "r1",
  appraisal_cycle_id: "c1",
  status: "DRAFT",
  cycle_name: "H1 Review",
  cycle_status: "OPEN",
  scores_visible: false,
  action: "self_assess",
  lines: [LINE, { ...LINE, appraisal_id: "a2", metric: "Deliveries", weight: 40 }],
};

const RELEASED: MyReview = {
  ...OPEN,
  status: "SUBMITTED",
  cycle_status: "RELEASED",
  scores_visible: true,
  action: "respond",
  overall_score: 3.6,
  band: "Meets",
  manager_comment: "A steady half.",
  lines: [{ ...LINE, self_rating: 4, rating: 3.5, evidence_rating: 2.5, evidence: { late_days: 4 } }],
  training: { metrics: ["Punctuality"], sessions: [{ training_id: "t1", title: "Time management" }] },
};

const onSaved = vi.fn();

beforeEach(() => {
  selfRateLine.mockReset().mockResolvedValue({});
  respondToReview.mockReset().mockResolvedValue({});
  onSaved.mockReset();
});

function show(review: MyReview) {
  renderScreen(<MyReviewCard review={review} onSaved={onSaved} />, {});
  return userEvent.setup();
}

describe("while the round is open", () => {
  it("offers a rating box and a note for each KPI, and nothing scored", () => {
    show(OPEN);
    expect(screen.getByLabelText("Your rating for Punctuality")).toBeInTheDocument();
    expect(screen.getByLabelText("Your rating for Deliveries")).toBeInTheDocument();
    expect(screen.getByLabelText("Note for Punctuality")).toBeInTheDocument();
    expect(screen.queryByText("Manager")).not.toBeInTheDocument();
    expect(screen.queryByText("Evidence")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I Disagree" })).not.toBeInTheDocument();
  });

  it("saves a rating when the box is left, with the note", async () => {
    const user = show(OPEN);
    await user.type(screen.getByLabelText("Note for Punctuality"), "Mostly on time");
    await user.type(screen.getByLabelText("Your rating for Punctuality"), "4");
    await user.tab();
    await vi.waitFor(() => expect(selfRateLine).toHaveBeenCalled());
    expect(selfRateLine).toHaveBeenLastCalledWith("a1", { rating: 4, note: "Mostly on time" });
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("does not call the server when nothing changed", async () => {
    const user = show(OPEN);
    await user.click(screen.getByLabelText("Your rating for Punctuality"));
    await user.tab();
    expect(selfRateLine).not.toHaveBeenCalled();
  });

  it("holds a rating to the scale of the KPI", async () => {
    const user = show(OPEN);
    await user.type(screen.getByLabelText("Your rating for Punctuality"), "9");
    await user.tab();
    await vi.waitFor(() => expect(selfRateLine).toHaveBeenCalledWith("a1", { rating: 5, note: null }));
  });

  it("shows the server's refusal beside the line", async () => {
    selfRateLine.mockRejectedValue(new ApiError("INVALID_TRANSITION", "Self-assessment is closed for this round", 422));
    const user = show(OPEN);
    await user.type(screen.getByLabelText("Your rating for Punctuality"), "3");
    await user.tab();
    expect(await screen.findByText("Self-assessment is closed for this round")).toBeInTheDocument();
  });
});

describe("once scoring has started", () => {
  const SCORING: MyReview = {
    ...OPEN,
    cycle_status: "SCORING",
    action: null,
    lines: [{ ...LINE, self_rating: 4, self_note: "Mostly on time" }],
  };

  it("locks the ratings and says so, still showing what the person gave", () => {
    show(SCORING);
    expect(screen.getByText("Your manager is scoring. Your ratings are locked.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Your rating for Punctuality")).not.toBeInTheDocument();
    expect(screen.getByText("Mostly on time")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.queryByText("Manager")).not.toBeInTheDocument();
  });
});

describe("once released", () => {
  it("shows the manager's rating, the evidence and the overall figure", () => {
    show(RELEASED);
    expect(screen.getByText("Manager")).toBeInTheDocument();
    expect(screen.getByText("Evidence")).toBeInTheDocument();
    expect(screen.getByText("3.5 / 5")).toBeInTheDocument();
    expect(screen.getByText("2.5")).toBeInTheDocument();
    // The count behind it has a name, not the one the code uses for it.
    expect(screen.getByText("Days Late 4")).toBeInTheDocument();
    expect(screen.getByText("3.6")).toBeInTheDocument();
    expect(screen.getByText(/Meets/)).toBeInTheDocument();
    expect(screen.getByText("A steady half.")).toBeInTheDocument();
    expect(screen.getByText("Needs Your Answer")).toBeInTheDocument();
  });

  it("names the training worth considering", () => {
    show(RELEASED);
    const note = screen.getByText("Training worth considering").parentElement as HTMLElement;
    expect(within(note).getByText(/Punctuality/)).toBeInTheDocument();
    expect(within(note).getByText(/Time management/)).toBeInTheDocument();
  });

  it("acknowledges, or disputes with the reason typed", async () => {
    let user = show(RELEASED);
    await user.click(screen.getByRole("button", { name: "I Acknowledge This" }));
    await vi.waitFor(() => expect(respondToReview).toHaveBeenCalledWith("r1", true, undefined));

    respondToReview.mockClear();
    document.body.innerHTML = "";
    user = show(RELEASED);
    await user.type(screen.getByLabelText(/Your comments/), "I covered for Paul in March");
    await user.click(screen.getByRole("button", { name: "I Disagree" }));
    await vi.waitFor(() => expect(respondToReview).toHaveBeenCalledWith("r1", false, "I covered for Paul in March"));
  });

  it("asks for nothing once the person has answered, and shows what they said", () => {
    show({ ...RELEASED, status: "ACKNOWLEDGED", action: null, employee_comment: "Fair." });
    expect(screen.queryByRole("button", { name: "I Disagree" })).not.toBeInTheDocument();
    expect(screen.getByText("Fair.")).toBeInTheDocument();
  });

  it("shows the answer to a disagreement, and says one is coming until then", () => {
    show({ ...RELEASED, status: "DISPUTED", action: null, employee_comment: "I covered for Paul" });
    expect(screen.getByText("Your manager or HR will answer you here.")).toBeInTheDocument();
    document.body.innerHTML = "";
    show({ ...RELEASED, status: "FINALISED", action: null, employee_comment: "I covered for Paul", dispute_answer: "You are right: 4 of the 6 days were his." });
    expect(screen.getByText("The answer to your disagreement")).toBeInTheDocument();
    expect(screen.getByText("You are right: 4 of the 6 days were his.")).toBeInTheDocument();
    expect(screen.getByText("I covered for Paul")).toBeInTheDocument();
    expect(screen.queryByText("Your manager or HR will answer you here.")).not.toBeInTheDocument();
  });

  it("will not send a dispute until there is a reason", async () => {
    const user = show(RELEASED);
    const disagree = screen.getByRole("button", { name: "I Disagree" });
    expect(disagree).toBeDisabled();
    await user.type(screen.getByLabelText(/Your comments/), "   ");
    expect(disagree).toBeDisabled();
    await user.type(screen.getByLabelText(/Your comments/), "Not my shift");
    expect(disagree).toBeEnabled();
    // The label is one sentence with no dash in it.
    expect(screen.getByText("Your comments, required if you disagree.")).toBeInTheDocument();
  });

  // Found filming My Workspace part 2: Postgres hands numerics back as strings at
  // their column's scale, and the card printed them as stored, "Target 98.0000",
  // "30.00%", a manager rating of "4.00".
  it("prints the figures as numbers, not at the database's scale", () => {
    show({
      ...RELEASED,
      overall_score: "3.8500",
      lines: [
        {
          ...LINE,
          target_value: "98.0000",
          weight: "30.00",
          self_rating: "3.00",
          rating: "4.00",
          evidence_rating: "3.50",
        },
      ],
    } as unknown as MyReview);
    expect(screen.getByText("Target 98")).toBeInTheDocument();
    expect(screen.getByText("30%")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("4 / 5")).toBeInTheDocument();
    expect(screen.getByText("3.5")).toBeInTheDocument();
    expect(screen.getByText("3.85")).toBeInTheDocument();
    expect(screen.queryByText(/\.0{2}/)).not.toBeInTheDocument();
  });

  // PRF-03 and PRF-05 (16 Dec 2026): a target reads with its unit, and a KPI in
  // words shows what good looks like instead of a figure.
  it("reads each target with its unit, and a KPI in words by what good looks like", () => {
    show({
      ...OPEN,
      lines: [
        { ...LINE, metric: "First response", target_value: "1.0000", target_unit: "hours" },
        { ...LINE, appraisal_id: "a2", metric: "On time", target_value: "80.0000", target_unit: "percent" },
        { ...LINE, appraisal_id: "a3", metric: "Client care", kind: "text", target_value: null, target_text: "Keeps clients informed" },
      ],
    } as unknown as MyReview);
    expect(screen.getByText("Target 1 hour")).toBeInTheDocument();
    expect(screen.getByText("Target 80 %")).toBeInTheDocument();
    expect(screen.getByText("Keeps clients informed")).toBeInTheDocument();
  });

  it("names the review's state in words, never the stored code", () => {
    show({ ...RELEASED, status: "DISPUTED", action: null, employee_comment: "No." });
    expect(screen.getByText("Disputed")).toBeInTheDocument();
    expect(screen.queryByText("DISPUTED")).not.toBeInTheDocument();
  });

  it("keeps the metric in view when the KPI table scrolls sideways on a phone", () => {
    show(RELEASED);
    expect(screen.getByRole("table").parentElement).toHaveClass("table-frozen", "overflow-x-auto");
  });
});
