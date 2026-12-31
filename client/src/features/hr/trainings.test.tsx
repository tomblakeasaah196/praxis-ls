/**
 * Scheduling, requirements and the recorder (Empower QA HIR-23, 26, 36), and a
 * person's own sessions in My HR (HIR-24).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";
import { MeetingRecorder, ScheduleForm, TrainingsPage } from "./trainings";
import { MyTrainingsTab } from "./my-trainings";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const m = vi.hoisted(() => ({ create: vi.fn(), updateReq: vi.fn() }));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  createTraining: m.create,
  updateTrainingRequirement: m.updateReq,
}));

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset().mockResolvedValue({}));
});

describe("scheduling a session", () => {
  const TRAINING = {
    training_id: "t1", title: "Forklift Safety", mode: "IN_PERSON" as const, location: "Quay 3", status: "SCHEDULED" as const,
    starts_at: "2027-01-10T09:00:00Z", ends_at: "2027-01-10T08:00:00Z",
  };

  it("says under the box that the end must come after the start, and sends nothing", async () => {
    renderScreen(<ScheduleForm training={TRAINING} requirements={[]} onClose={() => undefined} onSaved={() => undefined} />, {});
    expect(await screen.findByText("The end must be after the start.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("asks for a start when only the end is given", async () => {
    renderScreen(
      <ScheduleForm training={{ ...TRAINING, starts_at: null }} requirements={[]} onClose={() => undefined} onSaved={() => undefined} />,
      {},
    );
    expect(await screen.findByText("Give the start as well.")).toBeInTheDocument();
  });
});

describe("the list of sessions", () => {
  const SESSION = { training_id: "t1", title: "Forklift safety", status: "SCHEDULED", mode: "IN_PERSON", location: "Quay 3" };
  const TOTALS = { all: 3, scheduled: 1, live: 1, done: 1, cancelled: 0 };
  function Where() {
    return <output aria-label="where">{useLocation().pathname}</output>;
  }
  const open = (asked: string[] = []) =>
    renderScreen(<><TrainingsPage /><Where /></>, {
      routes: {
        "/trainings/requirements": [],
        "/trainings": (path: string) => {
          asked.push(path);
          return pageOf([SESSION], TOTALS, 3);
        },
      },
    });

  it("opens the session when its row is pressed, and has no button of its own", async () => {
    open();
    const { open: opener, buttons } = await rowOffers("Forklift safety");
    expect(buttons).toEqual([]);
    await userEvent.click(opener);
    expect(screen.getByLabelText("where")).toHaveTextContent("/hr/training/sessions/t1");
  });

  it("narrows to a total when it is pressed, and back when it is pressed again", async () => {
    const asked: string[] = [];
    open(asked);
    const live = await screen.findByRole("button", { name: "Live: 1" });
    expect(live).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(live);
    await waitFor(() => expect(asked.at(-1)).toMatch(/status=LIVE/));
    expect(screen.getByRole("button", { name: "Live: 1" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Live: 1" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sessions: 3" })).toHaveAttribute("aria-pressed", "true"));
  });

  it("opens the session that was just scheduled", async () => {
    m.create.mockResolvedValue({ ...SESSION, training_id: "t9" });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Schedule Training" }));
    await userEvent.type(screen.getByRole("textbox", { name: /Title/ }), "First Aid");
    await userEvent.type(screen.getByRole("textbox", { name: /Location/ }), "Quay 3");
    await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(screen.getByLabelText("where")).toHaveTextContent("/hr/training/sessions/t9"));
  });
});

describe("a training requirement", () => {
  const REQ = { training_requirement_id: "r1", title: "Forklift ticket", valid_months: 12, warn_days: 30, is_active: true };
  const open = async (req: Record<string, unknown> = REQ) => {
    renderScreen(<TrainingsPage />, {
      routes: {
        "/trainings": [],
        "/trainings/requirements": [req],
        "/trainings/requirements/r1/compliance": { requirement: req, counts: { CURRENT: 0, EXPIRING: 0, EXPIRED: 0, NEVER: 0 }, people: [] },
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Who Is Current" }));
  };

  it("can be corrected", async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const months = await screen.findByRole("spinbutton", { name: /Valid for/ });
    await userEvent.clear(months);
    await userEvent.type(months, "24");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.updateReq).toHaveBeenCalledWith("r1", expect.objectContaining({ title: "Forklift ticket", valid_months: 24 })));
  });

  it("is turned off after asking, and can be turned on again", async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Turn Off" }));
    expect(m.updateReq).not.toHaveBeenCalled();
    const buttons = await screen.findAllByRole("button", { name: "Turn Off" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(m.updateReq).toHaveBeenCalledWith("r1", { is_active: false }));
  });

  it("stays in the list once off, with the way back", async () => {
    await open({ ...REQ, is_active: false });
    expect(await screen.findByText("This requirement is off")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn On" }));
    await waitFor(() => expect(m.updateReq).toHaveBeenCalledWith("r1", { is_active: true }));
  });
});

describe("the meeting recorder", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lets go of the microphone when it is stopped, after the last slice", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] };
    class FakeRecorder {
      static isTypeSupported = () => true;
      stream = stream;
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        expect(track.stop).not.toHaveBeenCalled();
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: async () => stream } }));
    renderScreen(<MeetingRecorder trainingId="t1" canRecord onChunk={() => undefined} />, {});
    await userEvent.click(await screen.findByRole("button", { name: "Record Meeting" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop Recording" }));
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
});

describe("My HR, Trainings", () => {
  const mine = (over: Record<string, unknown>) => ({
    training_attendance_id: "a1", training_id: "t1", title: "Forklift Safety", mode: "ONLINE", status: "SCHEDULED",
    starts_at: "2027-01-10T08:00:00Z", ends_at: "2027-01-10T10:00:00Z", is_upcoming: true, attended: false, ...over,
  });

  it("shows what is coming with its link, and what was passed with its date", async () => {
    renderScreen(<MyTrainingsTab />, {
      routes: {
        "/trainings/mine": [
          mine({ join_url: "https://meet.example.com/x" }),
          mine({
            training_attendance_id: "a2", title: "Fire Drill", status: "DONE", is_upcoming: false, attended: true,
            requirement_title: "Fire warden", validity: "CURRENT", valid_until: "2027-12-10",
          }),
        ],
      },
    });
    expect(await screen.findByRole("link", { name: "Open the session link" })).toHaveAttribute("href", "https://meet.example.com/x");
    expect(screen.getByText(/Fire warden, valid until 10 Dec 2027/)).toBeInTheDocument();
    expect(screen.getByText("Past Sessions")).toBeInTheDocument();
  });

  it("says plainly when there is nothing", async () => {
    renderScreen(<MyTrainingsTab />, { routes: { "/trainings/mine": [] } });
    expect(await screen.findByText("No trainings yet")).toBeInTheDocument();
  });
});
