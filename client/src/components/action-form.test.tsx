/**
 * The confirm card's dates read day first (Praxis AI audit A29): the server marks a
 * date-time field `datetime`, and the card drew it as a plain box showing the ISO value.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActionForm } from "./action-form";
import type { AiActionRun } from "@/lib/ai-api";

vi.mock("@/lib/ai-api", () => ({ fetchActionOptions: vi.fn().mockResolvedValue([]) }));

const run: AiActionRun = {
  action_run_id: "run-1",
  action_key: "create_task",
  payload: { title: "Call the customer", due_at: "2026-12-11T10:00", start_on: "2026-12-03" },
  field_meta: {
    title: { label: "Title", required: true, widget: "text" },
    due_at: { label: "Due At", widget: "datetime" },
    start_on: { label: "Start On", widget: "date" },
    is_personal: { label: "Is Personal", widget: "boolean" },
  },
};

describe("ActionForm dates", () => {
  it("shows a date-time and a date day first, never as ISO", () => {
    render(<ActionForm action={run} onConfirm={() => {}} />);
    expect(screen.getByLabelText("Due At")).toHaveValue("11/12/2026 10:00");
    expect(screen.getByLabelText("Start On")).toHaveValue("03/12/2026");
  });

  it("offers no dash as an empty choice", () => {
    render(<ActionForm action={run} onConfirm={() => {}} />);
    expect(screen.queryByRole("option", { name: "—" })).toBeNull();
  });
});
