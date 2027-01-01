/**
 * A training session on its own page (owner, 4 Dec 2026: "Click each session
 * opens a page and gives us details about the session and all the
 * participants"), and the department and role pickers on it.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { TrainingSessionPage } from "./training-session-page";
import { jobTitlesOf } from "@/lib/job-titles";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const { add, remove, status } = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn(), status: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  addTrainingAttendee: add,
  removeTrainingAttendee: remove,
  setTrainingStatus: status,
}));

const SESSION = {
  training_id: "t1",
  title: "Forklift Safety",
  status: "SCHEDULED",
  starts_at: "2026-12-10T08:00:00Z",
  ends_at: "2026-12-10T10:00:00Z",
  planned_minutes: 120,
  mode: "IN_PERSON",
  location: "Douala depot",
  facilitator_name: "Jean Kamga",
  capacity: 4,
  capacity_state: { capacity: 4, booked: 2, is_full: false, is_over: false },
  training_requirement_id: "r1",
  requirement_title: "Forklift ticket",
  requirement_valid_months: 12,
  notes: [],
  attendees: [
    {
      training_attendance_id: "a1",
      training_id: "t1",
      employee_id: "e1",
      employee_name: "Ada Mbarga",
      department: "Warehouse",
      job_title: "Forklift Operator",
      attended: true,
      attendance_observed: true,
      joined_at: "2026-12-10T08:02:00Z",
      left_at: "2026-12-10T09:58:00Z",
      valid_until: "2027-12-10",
    },
    {
      training_attendance_id: "a2",
      training_id: "t1",
      employee_id: "e2",
      employee_name: "Ben Fotso",
      department: "Warehouse",
      job_title: "Picker",
      attended: false,
    },
  ],
};

const STAFF = [
  { employee_id: "e1", full_name: "Ada Mbarga", department: "Warehouse", job_title: "Forklift Operator" },
  { employee_id: "e2", full_name: "Ben Fotso", department: "Warehouse", job_title: "Picker" },
  { employee_id: "e3", full_name: "Carine Ewane", department: "Warehouse", job_title: "forklift operator " },
  { employee_id: "e4", full_name: "Didier Nkolo", department: "Warehouse", job_title: "Picker" },
  { employee_id: "e5", full_name: "Eric Tabi", department: "Warehouse", job_title: "Picker" },
  { employee_id: "e6", full_name: "Flore Abena", department: "Finance", job_title: "Accountant" },
  { employee_id: "e7", full_name: "Gone Person", department: "Warehouse", job_title: "Picker", is_active: false },
];

function renderSession(over: Record<string, unknown> = {}) {
  return renderScreen(<TrainingSessionPage />, {
    path: "/hr/training/sessions/t1",
    pattern: "/hr/training/sessions/:trainingId",
    routes: {
      "/trainings/t1": { ...SESSION, ...over },
      "/trainings/requirements": [],
      "/employees": STAFF,
      "/scopes/options": [
        { scope_id: "s-wh", code: "WAREHOUSE", name: "Warehouse" },
        { scope_id: "s-fi", code: "FINANCE", name: "Finance" },
      ],
    },
  });
}

beforeEach(() => {
  add.mockReset().mockResolvedValue({});
  remove.mockReset().mockResolvedValue({});
  status.mockReset().mockResolvedValue({});
});

describe("jobTitlesOf", () => {
  it("lists each role once, in the first spelling, for active staff in the department", () => {
    expect(jobTitlesOf(STAFF, "warehouse")).toEqual(["Forklift Operator", "Picker"]);
    expect(jobTitlesOf(STAFF)).toEqual(["Accountant", "Forklift Operator", "Picker"]);
  });
});

describe("TrainingSessionPage", () => {
  it.each([
    ["SCHEDULED", "Scheduled"],
    ["LIVE", "Live"],
    ["DONE", "Done"],
    ["CANCELLED", undefined],
  ])("%s: where it is on its road", async (status, step) => {
    renderSession({ status });
    await screen.findByRole("heading", { name: "Forklift Safety" });
    expect(document.querySelector('[aria-current="step"]')?.textContent).toBe(step);
  });

  it("shows what the session is and every participant", async () => {
    renderSession();
    expect(await screen.findByRole("heading", { name: "Forklift Safety" })).toBeInTheDocument();
    expect(screen.getByText("Douala depot")).toBeInTheDocument();
    expect(screen.getByText("Jean Kamga")).toBeInTheDocument();
    expect(screen.getByText(/Forklift ticket/)).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Ada Mbarga")).toBeInTheDocument();
    expect(within(table).getByText("Ben Fotso")).toBeInTheDocument();
    expect(within(table).getByText("Forklift Operator")).toBeInTheDocument();
    // Who came, and until when it is good, counted from the session's day.
    expect(within(table).getByText("Attended")).toBeInTheDocument();
    expect(within(table).getByText("10 Dec 2027")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Training & SOPs/ })).toHaveAttribute("href", "/hr/training");
  });

  it("books a whole department in one go, within the places left", async () => {
    renderSession();
    await screen.findByRole("heading", { name: "Forklift Safety" });
    choose(await screen.findByLabelText("Department", { selector: "#book-department" }), "s-wh");
    // Warehouse has e3, e4, e5 unbooked and active; two places are left.
    const book = await screen.findByRole("button", { name: "Book 2" });
    await userEvent.click(book);
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(within(dialog).getByText(/1 more do not fit/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Book 2" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls.map((c) => c[1])).toEqual(["e3", "e4"]);
  });

  it("narrows a booking to one role, matched however it was typed", async () => {
    renderSession({ capacity: null, capacity_state: { capacity: null, booked: 2, is_full: false, is_over: false } });
    await screen.findByRole("heading", { name: "Forklift Safety" });
    const department = screen.getByLabelText("Department", { selector: "#book-department" });
    await untilOffered(department, "Warehouse");
    choose(department, "s-wh");
    choose(await screen.findByLabelText("Role", { selector: "#book-role" }), "Forklift Operator");
    await userEvent.click(await screen.findByRole("button", { name: "Book 1" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Book 1" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0][1]).toBe("e3");
  });

  it("takes a booking off after asking, and never offers it for someone who attended", async () => {
    renderSession();
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    const ada = rows.find((r) => within(r).queryByText("Ada Mbarga"))!;
    const ben = rows.find((r) => within(r).queryByText("Ben Fotso"))!;
    expect(within(ada).queryByRole("button", { name: "Remove" })).toBeNull();
    await userEvent.click(within(ben).getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove from Session" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("t1", "a2"));
  });

  it("offers no booking or removal once the session is over", async () => {
    renderSession({ status: "DONE" });
    await screen.findByRole("heading", { name: "Forklift Safety" });
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByText("Book a Department or Role")).toBeNull();
  });

  // HIR-06: there is no Join button, so nothing can record who joins.
  it("asks the trainer to tick who came, and says nothing of joining", async () => {
    renderSession({ status: "LIVE", opened_at: "2026-12-10T08:00:00Z" });
    expect(await screen.findByText("Tick everybody who came")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Mark Attended" }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/who joins/)).not.toBeInTheDocument();
    expect(screen.queryByText("No evidence")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "End Session" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "End Session" }));
    await waitFor(() => expect(status).toHaveBeenCalledWith("t1", "DONE"));
  });

  it("offers no tick before the session has begun", async () => {
    renderSession({ starts_at: "2099-01-10T08:00:00Z", ends_at: "2099-01-10T10:00:00Z", attendees: [{ ...SESSION.attendees[1] }] });
    await screen.findByRole("heading", { name: "Forklift Safety" });
    expect(screen.queryByRole("button", { name: "Mark Attended" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Remove" }).length).toBeGreaterThan(0);
  });

  // HIR-48: ended without having been started, it wrote down this very minute.
  it.each([
    ["Start Session", { status: "SCHEDULED", opened_at: null, starts_at: "2099-01-10T08:00:00Z", ends_at: "2099-01-10T10:00:00Z" }, "Start this session?", "LIVE"],
    ["End Session", { status: "LIVE", opened_at: "2026-12-01T09:00:00Z" }, "End this session?", "DONE"],
  ])("%s asks first, and does nothing on Cancel", async (button, over, question, to) => {
    const user = userEvent.setup();
    renderSession(over);
    await user.click(await screen.findByRole("button", { name: button }));
    await user.click(within(await screen.findByRole("dialog", { name: question })).getByRole("button", { name: "Cancel" }));
    expect(status).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: button }));
    await user.click(within(await screen.findByRole("dialog", { name: question })).getByRole("button", { name: button }));
    await waitFor(() => expect(status).toHaveBeenCalledWith("t1", to));
  });

  it("has one main button: Start before its time, End once it is over, the other behind the dots", async () => {
    const user = userEvent.setup();
    const { unmount } = renderSession({ status: "SCHEDULED", opened_at: null, starts_at: "2099-01-10T08:00:00Z", ends_at: "2099-01-10T10:00:00Z" });
    expect(await screen.findByRole("button", { name: "Start Session" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End Session" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Session actions" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["End Session", "Cancel Session"]);
    unmount();
    renderSession({ status: "SCHEDULED", opened_at: null, starts_at: "2024-12-16T08:00:00Z", ends_at: "2024-12-16T10:00:00Z" });
    expect(await screen.findByRole("button", { name: "End Session" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start Session" })).toBeNull();
  });

  it("asks when it really ran if it was never started here", async () => {
    renderSession({ starts_at: "2024-12-16T08:00:00Z", ends_at: "2024-12-16T10:00:00Z", opened_at: null });
    await userEvent.click(await screen.findByRole("button", { name: "End Session" }));
    expect(await screen.findByText("When did it take place?")).toBeInTheDocument();
    expect(status).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "End Session" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(status).toHaveBeenCalledWith("t1", "DONE", { opened_at: "2024-12-16T08:00:00.000Z", closed_at: "2024-12-16T10:00:00.000Z" }),
    );
  });
});
