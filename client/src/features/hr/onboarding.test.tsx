/**
 * A checklist belongs to somebody and can be called off (Empower QA HIR-31).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { OnboardingView } from "./onboarding";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const m = vi.hoisted(() => ({ create: vi.fn(), cancel: vi.fn(), remove: vi.fn(), addItem: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  createChecklist: m.create,
  cancelChecklist: m.cancel,
  deleteChecklist: m.remove,
  addChecklistItem: m.addItem,
}));

const ROW = { onboarding_checklist_id: "c1", employee_id: "e1", employee_name: "Ada Mbarga", status: "IN_PROGRESS", total_items: 1, done_items: 0, overdue_items: 0 };
const detail = (over: Record<string, unknown> = {}) => ({
  ...ROW,
  items: [{ onboarding_item_id: "i1", onboarding_checklist_id: "c1", label: "CNPS registration", is_done: false, state: "PENDING" }],
  progress: { total: 1, done: 0, outstanding: 1, overdue: 0, due_soon: 0, undated: 0, percent: 0 },
  blockers: [],
  ...over,
});
function open(rows: unknown[] = [ROW], one: unknown = detail(), templates: unknown[] = []) {
  return renderScreen(<OnboardingView />, { routes: { "/onboarding": rows, "/onboarding/c1": one, "/onboarding/templates": templates, "/employees": [] } });
}

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset().mockResolvedValue({}));
});

describe("onboarding checklists", () => {
  it("cannot be made for nobody", async () => {
    open([]);
    await userEvent.click(await screen.findByRole("button", { name: "New Checklist" }));
    expect(await screen.findByRole("button", { name: "Create" })).toBeDisabled();
    expect(screen.getByText("Choose the employee first.")).toBeInTheDocument();
  });

  it("is called off with a reason", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Ada Mbarga/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel Checklist" }));
    const reason = await screen.findByPlaceholderText("They are not joining after all");
    await userEvent.type(reason, "Took another job");
    const buttons = screen.getAllByRole("button", { name: "Cancel Checklist" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(m.cancel).toHaveBeenCalledWith("c1", "Took another job"));
  });

  it("is deleted only while nothing on it is done", async () => {
    const first = open();
    await userEvent.click(await screen.findByRole("button", { name: /Ada Mbarga/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete Checklist" }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("c1"));
    first.unmount();

    open([ROW], detail({ progress: { total: 1, done: 1, outstanding: 0, overdue: 0, due_soon: 0, undated: 0, percent: 100 } }));
    await userEvent.click(await screen.findByRole("button", { name: /Ada Mbarga/ }));
    expect(await screen.findByRole("button", { name: "Cancel Checklist" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("counts a cancelled one as neither open nor finished, and offers no work on it", async () => {
    open([{ ...ROW, status: "CANCELLED", overdue_items: 3 }], detail({ status: "CANCELLED", cancel_reason: "Took another job" }));
    const card = await screen.findByRole("button", { name: /Ada Mbarga/ });
    expect(card).toHaveTextContent("Cancelled");
    expect(card).not.toHaveTextContent("overdue");
    await userEvent.click(card);
    expect(await screen.findByText("Took another job")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark Complete" })).not.toBeInTheDocument();
  });

  it("says a template must be active before it promises an automatic checklist", async () => {
    open([], detail(), [{ onboarding_template_id: "t1", name: "New starter", is_active: false }]);
    expect(await screen.findByText(/Activate a template and every hire/)).toBeInTheDocument();
    expect(screen.queryByText(/makes one automatically/)).not.toBeInTheDocument();
  });
});
