/**
 * Every place that keeps notes writes and reads them with the note box (owner,
 * 25/12/2026): a colleague can be named with an @ on a task, a lead, a meeting, a
 * training and a client's query, and the names read as names. One table, so a
 * place that goes back to an ordinary box is named here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mod = await apiClientMock();
  return { ...mod, tenant: vi.fn(mod.tenant), api: vi.fn(mod.api) };
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});
vi.mock("@/lib/route-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/route-access")>()),
  useCan: () => () => true,
  useCanUseModule: () => true,
  useCanOpenRoute: () => () => true,
}));

import { LeadRecordView } from "@/features/sales/lead-360";
import { MeetingDialog } from "@/features/sales/meeting-dialog";
import { LogActivityDialog, DoneDialog } from "@/features/sales/lead-dialogs";
import { QTickets } from "@/features/operations/q-tickets";
import { TrainingSessionPage } from "@/features/hr/training-session-page";
import { NotesSection } from "@/features/workspace/tasks/task-notes";
import type { LeadDossier, LeadRecord } from "@/lib/lead-api";
import type { Task } from "@/features/workspace/api";

const PEOPLE = [{ user_id: "u-aline", name: "Aline Mbarga", avatar_ref: null }];
const SAID = "Ask @Aline Mbarga about the rate";
const at = "2026-12-25T09:00:00Z";

const LEAD = { lead_id: "l1", company_name: "Cimencam", status: "OPEN", is_client: false, client_id: null } as LeadRecord;
const DOSSIER = {
  lead: LEAD,
  next_step: null,
  next_step_required: false,
  counts: { activity: 1, requests: 0, quotations: 0 },
  activity: [{ type: "activity", kind: "NOTE", at, body: SAID, author_name: "Bruno Nkolo", ref: { type: "lead_activity", id: "a1" } }],
  requests: [], quotations: [], kpis: { money_visible: true }, client: null,
} as unknown as LeadDossier;
const MEETING = {
  meeting_id: "m1", subject: "First Visit", scheduled_at: at, discovery: [],
  notes: [{ meeting_note_id: "n1", body: SAID, is_minutes: false, created_at: at, author_name: "Bruno Nkolo" }],
};
const TICKET = { q_ticket_id: "q1", dossier_id: "d1", subject: "Where is it?", status: "OPEN", created_at: at };
const TASK = { task_id: "t1", title: "Call them", is_personal: false, notes: [{ task_note_id: "n1", body: SAID, created_at: at, created_by_name: "Bruno Nkolo", auto: false }] } as unknown as Task;
const TRAINING = { training_id: "tr1", title: "Forklift Safety", status: "SCHEDULED", starts_at: at, attendees: [], notes: [{ training_note_id: "n1", body: SAID, is_minutes: true, created_at: at, author_name: "Bruno Nkolo" }] };

const routes = {
  "/notifications/note-people": PEOPLE,
  "/leads/l1/360": DOSSIER,
  "/meetings/m1": MEETING,
  "/meetings/m1/discovery": { sections: [] },
  "/q-tickets/q1": { ticket: TICKET, replies: [{ q_ticket_reply_id: "r1", body: SAID, is_from_client: false, is_internal: true, created_at: at }] },
  "/q-tickets": [TICKET],
  "/trainings/tr1": TRAINING,
};
const user = userEvent.setup();
const asked = () => [...new Set(vi.mocked(apiClient.tenant).mock.calls.map((c) => String(c[0])).filter((p) => p.includes("note-people")))];
const chips = () => [...document.querySelectorAll("[data-mention]")].map((n) => n.textContent);
const none = () => {};

beforeEach(() => {
  vi.mocked(apiClient.tenant).mockClear();
});

async function naming(box: HTMLElement) {
  await user.type(box, "@");
  expect(await screen.findByRole("option", { name: /Aline Mbarga/ })).toBeInTheDocument();
  await user.keyboard("{Enter}");
  expect(box).toHaveValue("@Aline Mbarga ");
}

describe("a colleague can be named in a note, and is read as a name", () => {
  it("on a task", async () => {
    renderScreen(<NotesSection task={TASK} />, { routes });
    await waitFor(() => expect(chips()).toEqual(["@Aline Mbarga"]));
    await naming(screen.getByLabelText("New note"));
    expect(asked()).toEqual(["/notifications/note-people?on=task"]);
  });

  it("never on a personal task, which nobody else can open", async () => {
    renderScreen(<NotesSection task={{ ...TASK, is_personal: true }} />, { routes });
    await user.type(screen.getByLabelText("New note"), "@");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(chips()).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it("on a lead", async () => {
    renderScreen(<LeadRecordView leadId="l1" />, { routes });
    await waitFor(() => expect(chips()).toEqual(["@Aline Mbarga"]));
    await naming(screen.getByRole("textbox", { name: "Add a note" }));
    expect(asked()).toEqual(["/notifications/note-people?on=lead"]);
  });

  it("in an activity logged on a lead, and in what happened when a step is done", async () => {
    const { unmount } = renderScreen(<LogActivityDialog open lead={LEAD} requests={[]} onClose={none} onSaved={none} />, { routes });
    await naming(await screen.findByRole("textbox", { name: /What Happened/ }));
    unmount();
    renderScreen(<DoneDialog open lead={LEAD} step={null} nextStepRequired={false} onClose={none} onSaved={none} onArchive={none} />, { routes });
    await naming(await screen.findByRole("textbox", { name: "What happened, in one line" }));
  });

  it("on a meeting, which says who wrote", async () => {
    renderScreen(<MeetingDialog meetingId="m1" onClose={none} />, { routes });
    await user.click(await screen.findByRole("tab", { name: /Notes/ }));
    await waitFor(() => expect(chips()).toEqual(["@Aline Mbarga"]));
    expect(screen.getByText(/^Bruno Nkolo · /)).toBeInTheDocument();
    await naming(screen.getByRole("textbox", { name: "Add Note" }));
    expect(asked()).toEqual(["/notifications/note-people?on=meeting"]);
  });

  it("on a training", async () => {
    renderScreen(<TrainingSessionPage />, { routes, path: "/hr/training/sessions/tr1", pattern: "/hr/training/sessions/:trainingId" });
    await waitFor(() => expect(chips()).toEqual(["@Aline Mbarga"]));
    await naming(screen.getByRole("textbox", { name: "Add a note" }));
    expect(asked()).toEqual(["/notifications/note-people?on=training"]);
  });

  it("in an internal note on a client's query, and never in an answer the client will read", async () => {
    renderScreen(<QTickets dossierId="d1" />, { routes });
    await user.click(await screen.findByRole("button", { name: /Where is it/ }));
    const reply = await screen.findByRole("textbox", { name: "Reply" });
    await user.type(reply, "@");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(reply);
    await user.click(screen.getByRole("checkbox", { name: /Internal note/ }));
    await naming(screen.getByRole("textbox", { name: "Internal Note" }));
    expect(asked()).toEqual(["/notifications/note-people?on=q_ticket"]);
  });
});

describe("the link in the alert about a meeting", () => {
  it("opens the meeting over its company, once", async () => {
    renderScreen(<LeadRecordView leadId="l1" />, { routes, path: "/sales/leads/l1?meeting=m1", pattern: "/sales/leads/:id" });
    const dialog = await screen.findByRole("dialog", { name: "First Visit" });
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
