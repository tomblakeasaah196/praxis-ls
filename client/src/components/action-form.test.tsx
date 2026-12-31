/**
 * The confirm card's dates read day first (Praxis AI audit A29): the server marks a
 * date-time field `datetime`, and the card drew it as a plain box showing the ISO value.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { optionsOf, pickRow } from "@/test/choose";
import { ApiError, tenant } from "@/lib/api-client";
import { ActionForm } from "./action-form";
import { fetchActionOptions, type AiActionRun } from "@/lib/ai-api";

vi.mock("@/lib/api-client", async (load) => ({
  ...(await load<typeof import("@/lib/api-client")>()),
  tenant: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/ai-api", async (load) => ({
  ...(await load<typeof import("@/lib/ai-api")>()),
  fetchActionOptions: vi.fn().mockResolvedValue([]),
}));

const run: AiActionRun = {
  action_run_id: "run-1",
  action_key: "create_task",
  payload: {
    title: "Call the customer",
    due_at: "2026-12-11T10:00",
    start_on: "2026-12-03",
  },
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
    const lists = screen.getAllByRole("combobox");
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect(optionsOf(list)).not.toContain("—");
  });
});

/*
 * Checked as you go (10/12/2026): a field is checked when the person leaves it,
 * with the rules Confirm applies, the problem sits under the field, and a
 * refusal the server can name comes back to the same place.
 */
const event: AiActionRun = {
  action_run_id: "run-2",
  action_key: "create_calendar_event",
  payload: {
    title: "Board review",
    start_at: "2026-12-14T09:00",
    end_at: "2026-12-14T10:00",
    location: "Board room",
  },
  schema: {
    properties: {
      title: { type: "string", minLength: 1, maxLength: 20 },
      start_at: { type: "string" },
      end_at: { type: "string" },
      location: { type: "string" },
      event_type: { type: "string", enum: ["meeting", "call"] },
      recurrence_rule: { type: "string" },
      force: { type: "boolean" },
    },
    required: ["title", "start_at", "end_at"],
  },
  field_meta: {
    title: { label: "Title", required: true, widget: "text" },
    event_type: {
      label: "Event Type",
      widget: "select",
      options: [
        { value: "meeting", label: "Meeting" },
        { value: "call", label: "Call" },
      ],
    },
    recurrence_rule: { label: "Repeats", widget: "recurrence" },
  },
};

describe("ActionForm checks", () => {
  it("marks a value under its field when the person leaves it, and holds Confirm", () => {
    render(<ActionForm action={event} onConfirm={() => {}} />);
    const title = screen.getByLabelText("Title", { exact: false });
    fireEvent.change(title, {
      target: { value: "A title that is far too long" },
    });
    fireEvent.blur(title);
    expect(screen.getByText("At most 20 characters")).toBeInTheDocument();
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /confirm/i })).toBeDisabled();
    // Fixing it clears the note at once.
    fireEvent.change(title, { target: { value: "Board" } });
    expect(screen.queryByText("At most 20 characters")).toBeNull();
    expect(screen.getByRole("button", { name: /confirm/i })).toBeEnabled();
  });

  it("shows the problems of a draft the model got wrong straight away", () => {
    render(
      <ActionForm
        action={{
          ...event,
          payload: { ...event.payload, event_type: "rdv" },
          validation_errors: ["'event_type' must be one of: meeting, call"],
        }}
        onConfirm={() => {}}
      />,
    );
    expect(screen.getByText("Pick one of the options")).toBeInTheDocument();
  });

  it("offers the screens' repeat choices and reads a custom rule as words", () => {
    render(
      <ActionForm
        action={{
          ...event,
          payload: {
            ...event.payload,
            recurrence_rule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
          },
        }}
        onConfirm={() => {}}
      />,
    );
    const repeats = screen.getByLabelText("Repeats");
    expect(optionsOf(repeats)).toContain("Does Not Repeat");
    expect(repeats).toHaveAttribute("value", "custom");
    expect(repeats).not.toHaveTextContent(/FREQ/);
  });

  it("marks the fields a 422 names, under the field", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValue(
        new ApiError("VALIDATION_ERROR", "invalid", 422, {
          title: ["Required"],
        }),
      );
    render(<ActionForm action={event} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    expect(await screen.findByText("Required")).toBeInTheDocument();
  });

  it("offers Book it anyway on a clash, and books with force", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(
          "CLASH_DETECTED",
          "1 event is already booked at Board room during this time.",
          409,
          { clashes: [] as unknown as string[] },
        ),
      )
      .mockResolvedValueOnce(undefined);
    render(<ActionForm action={event} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    const book = await screen.findByRole("button", { name: /book it anyway/i });
    expect(screen.queryByText(/object Object/)).toBeNull();
    fireEvent.click(book);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    expect(onConfirm.mock.calls[1][0]).toMatchObject({
      force: true,
      title: "Board review",
    });
    expect(onConfirm.mock.calls[0][0]).not.toHaveProperty("force");
  });
});

/*
 * A vacancy's applicants, a tax place's codes, an order's lines: a list of one
 * record is asked for with that record, which the card says beside it. Asked
 * without, it never answered, and the card showed the applicant's code
 * (31/12/2026).
 */
describe("ActionForm choices of one record", () => {
  const move: AiActionRun = {
    action_run_id: "run-3",
    action_key: "set_applicant_status",
    payload: { vacancy_id: "v1", applicant_id: "a2", status: "SHORTLISTED" },
    field_meta: {
      vacancy_id: { label: "Vacancy", required: true, widget: "select", ref: "list_vacancies" },
      applicant_id: { label: "Applicant", required: true, widget: "select", ref: "list_applicants", of: ["vacancy_id"] },
    },
  };
  const lists: Record<string, { value: string; label: string }[]> = {
    "/ai/options?ref=list_vacancies": [{ value: "v1", label: "Driver" }, { value: "v2", label: "Declarant" }],
    "/ai/options?ref=list_applicants&vacancy_id=v1": [{ value: "a1", label: "Ama Ngono" }, { value: "a2", label: "Paul Etame" }],
    "/ai/options?ref=list_applicants&vacancy_id=v2": [{ value: "a3", label: "Lucie Fru" }],
  };
  const answer = (path: string) => Promise.resolve(lists[path] ?? []);
  beforeEach(() => {
    vi.mocked(fetchActionOptions).mockReset().mockImplementation(answer);
    vi.mocked(tenant).mockReset().mockImplementation((path: string) => answer(path.replace(/&(limit|offset|q)=[^&]*/g, "")));
  });

  it("asks for this vacancy's applicants, and shows the chosen one by name", async () => {
    render(<ActionForm action={move} onConfirm={() => {}} />);
    expect(await screen.findByRole("button", { name: "Applicant" })).toHaveTextContent("Paul Etame");
    expect(vi.mocked(fetchActionOptions).mock.calls.map(([path]) => path).sort()).toEqual([
      "/ai/options?ref=list_applicants&vacancy_id=v1",
      "/ai/options?ref=list_vacancies",
    ]);
  });

  it("waits for the vacancy, and says so", async () => {
    render(<ActionForm action={{ ...move, payload: { status: "SHORTLISTED" } }} onConfirm={() => {}} />);
    const applicant = await screen.findByRole("button", { name: "Applicant" });
    expect(applicant).toBeDisabled();
    expect(applicant).toHaveTextContent("Choose this first: Vacancy");
    expect(fetchActionOptions).toHaveBeenCalledTimes(1);
  });

  it("another vacancy takes the applicant off, and offers its own", async () => {
    const onConfirm = vi.fn();
    render(<ActionForm action={move} onConfirm={onConfirm} />);
    await pickRow(await screen.findByRole("button", { name: "Vacancy" }), "Declarant");
    // The field takes the focus back a frame later, which closes any list opened sooner.
    await waitFor(() => expect(screen.getByRole("button", { name: "Vacancy" })).toHaveFocus());
    const applicant = await screen.findByRole("button", { name: "Applicant" });
    expect(applicant).not.toHaveTextContent("Paul Etame");
    expect(screen.getByRole("button", { name: /confirm/i })).toBeDisabled();
    await pickRow(applicant, "Lucie Fru");
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    expect(onConfirm).toHaveBeenCalledWith({ vacancy_id: "v2", applicant_id: "a3", status: "SHORTLISTED" });
  });

  it("names a record picked past the first page, in a line as in a field", async () => {
    const line = { client_id: { label: "Client", required: true, widget: "select", ref: "list_clients" } } as const;
    lists["/ai/options?ref=list_clients"] = [];
    render(
      <ActionForm
        action={{ action_run_id: "run-4", action_key: "plan", payload: { stops: [{}] }, field_meta: { ...line, stops: { label: "Stops", widget: "array", item_fields: line } } }}
        onConfirm={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Client" })).toHaveLength(2));
    lists["/ai/options?ref=list_clients"] = [{ value: "c140", label: "Example Trading" }];
    await pickRow(screen.getAllByRole("button", { name: "Client" })[1], "Example Trading");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Client" })[1]).toHaveFocus());
    expect(screen.getAllByRole("button", { name: "Client" }).map((b) => b.textContent)).toEqual(["Search…▾", "Example Trading▾"]);
  });
});
