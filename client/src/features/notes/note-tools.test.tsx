/** What a note does with its words: links, a task, a reminder, sending it, Tidy Up, asking about it. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import "@/lib/i18n";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api-client";
import { queryClient } from "@/lib/query-client";
import type { Around } from "@/lib/notes-api";
import { many, registerOf } from "@/test/screen-harness";

const FILE = "0f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e11";
const EVENT = "1f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e22";
const TASK = "2f8c1c9e-5a44-4d1c-9f0e-2b8a7c3d1e33";
const p = (text: string, attrs = {}) => ({ type: "paragraph", attrs, content: text ? [{ type: "text", text }] : [] });
const DOC = { type: "doc", content: [p("cal the transporter"), p("Pay the port", { starred: true })] };
const row = (id: string, label: string, more = {}) => ({ note_id: id, label, snippet: "", is_starred: false, starred_count: 0, todo_total: 0, todo_done: 0, remind_at: null, rev: 1, created_at: "", updated_at: "2026-12-24T08:00:00Z", deleted_at: null, ...more });
const note = (id: string, more = {}) => ({ note_id: id, title: "Port visit", doc: DOC, links: [], is_starred: false, remind_at: null, tidy: null, rev: 1, created_at: "", updated_at: "", deleted_at: null, ...more });

const api = vi.hoisted(() => ({
  listMyNotes: vi.fn(), starredLines: vi.fn(), getNote: vi.fn(), saveNote: vi.fn(), starNote: vi.fn(), removeNote: vi.fn(), restoreNote: vi.fn(), eraseNote: vi.fn(),
  around: vi.fn(), noteTasks: vi.fn(), remindMe: vi.fn(), notePdf: vi.fn(), tidyNote: vi.fn(), keepTidied: vi.fn(), undoTidy: vi.fn(), transcribe: vi.fn(),
}));
const comms = vi.hoisted(() => ({ postMessage: vi.fn() }));
/** The conversations the reader is in, answered page by page like the server. */
const chats = vi.hoisted(() => ({ answer: (_: string): unknown => [] }));
const mayI = vi.hoisted(() => ({ tasks: true, ai: true, no: "", open: (_: string) => true as boolean }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notes-api", () => api);
vi.mock("@/lib/smartcomm-api", async (real) => ({ ...(await real<object>()), ...comms }));
vi.mock("@/lib/api-client", async (real) => {
  const mod = await real<typeof import("@/lib/api-client")>();
  return { ...mod, tenant: async (path: string, ...rest: []) => (path.startsWith("/smartcomm/channels") ? chats.answer(path) : mod.tenant(path, ...rest)) };
});
vi.mock("@/lib/save-blob", async (real) => ({ ...(await real<object>()), saveBlob }));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { user_id: "me" } }) }));
vi.mock("@/components/ai-actions", async (real) => ({ ...(await real<object>()), useAiEnabled: () => mayI.ai }));
vi.mock("@/lib/route-access", async (real) => ({ ...(await real<object>()), useCanOpenRoute: () => mayI.open, useCan: (module: string) => () => mayI.tasks && module !== mayI.no }));
vi.mock("@/features/comms/inbox/composer/new-message", () => ({
  NewMessageDialog: ({ subject, bodyText }: { subject: string; bodyText: string }) => <div data-testid="email">{subject}|{bodyText}</div>,
}));
vi.mock("@/features/workspace/tasks/task-dialog", () => ({
  TaskDialog: ({ initial, onSaved }: { initial: { title: string; dossier_id: string | null }; onSaved: (id: string) => void }) => (
    <button onClick={() => onSaved(TASK)}>{`task form: ${initial.title} / ${initial.dossier_id}`}</button>
  ),
}));

import { NotesHost } from "./notes-host";
import { openNote, resetNotes } from "./notes-store";

let at = "";
const Where = () => { at = useLocation().pathname; return null; };
async function show(path = "/operations", id?: string) {
  window.history.replaceState(null, "", path);
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <TooltipProvider>
          <MemoryRouter initialEntries={[path]}>
            <Where />
            <NotesHost />
          </MemoryRouter>
        </TooltipProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  await act(async () => { fireEvent.keyDown(document.body, { code: "KeyN", key: "n", altKey: true }); });
  if (id) act(() => openNote(id));
  const win = within(await screen.findByRole("dialog", { name: "My Notes" }));
  if (id) await win.findByDisplayValue("Port visit");
  return win;
}
const lastSave = () => api.saveNote.mock.lastCall?.[1];
const menu = async (win: ReturnType<typeof within>, item: string) => {
  await userEvent.click(await win.findByRole("button", { name: "Note Actions" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
};

beforeAll(async () => { await import("./notes-window"); }, 60_000);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  Object.assign(mayI, { tasks: true, ai: true, no: "", open: () => true });
  api.listMyNotes.mockResolvedValue({ notes: [], starred: [], next: null });
  api.starredLines.mockResolvedValue([]);
  api.getNote.mockImplementation(async (id: string) => note(id));
  api.saveNote.mockImplementation(async (id: string, b: { title: string; base_rev: number }) => row(id, b.title, { rev: b.base_rev + 1 }));
  api.around.mockResolvedValue({ record: null, meeting: null } satisfies Around);
  api.noteTasks.mockResolvedValue([]);
});
afterEach(() => {
  resetNotes();
  vi.clearAllMocks();
});

describe("what a note is about", () => {
  const meeting = { ref: `calendar_event:${EVENT}`, label: "Weekly operations meeting", start_at: "2026-12-25T14:00:00Z", end_at: "2026-12-25T15:00:00Z", location: "Douala office", people: ["Brice Mbarga", "Carine Fokou"], notes: [] };

  it("starts the notes of the meeting the person is in, already filled in", async () => {
    api.around.mockResolvedValue({ record: null, meeting });
    const win = await show();
    await userEvent.click(await win.findByRole("button", { name: "Notes for Weekly operations meeting" }));
    expect(win.getByDisplayValue("Weekly operations meeting")).toBeInTheDocument();
    expect(win.getByText("With Brice Mbarga, Carine Fokou")).toBeInTheDocument();
    expect(win.getByText(/Douala office/)).toBeInTheDocument();
    await waitFor(() => expect(lastSave()).toMatchObject({ title: meeting.label, links: [{ ref: meeting.ref, label: meeting.label }] }), { timeout: 3000 });
  });

  it("links the file on the screen behind, and shows the notes there already are about it", async () => {
    api.around.mockResolvedValue({ meeting: null, record: { ref: `dossier:${FILE}`, label: "SL-2026-0014", notes: [row("n9", "Customs hold")] } });
    const win = await show(`/operations/files/${FILE}`);
    await waitFor(() => expect(api.around).toHaveBeenCalledWith(`dossier:${FILE}`));
    expect(await win.findByRole("button", { name: /Customs hold/ })).toBeInTheDocument();
    await userEvent.click(await win.findByRole("button", { name: "Link to SL-2026-0014" }));
    expect(win.getByRole("link", { name: "SL-2026-0014" })).toHaveAttribute("href", `/operations/files/${FILE}`);
    // The next thing is to write: the cursor is in the note again.
    await waitFor(() => expect(document.activeElement).toHaveAttribute("contenteditable", "true"));
    await userEvent.click(win.getByRole("button", { name: "Remove the link to SL-2026-0014" }));
    expect(win.queryByRole("link", { name: "SL-2026-0014" })).toBeNull();
  });
});

describe("a line made into a task", () => {
  it("is offered with its words and its file, and the line then says how the task is", async () => {
    api.getNote.mockResolvedValue(note("n1", { links: [{ ref: `dossier:${FILE}`, label: "SL-2026-0014" }] }));
    api.noteTasks.mockResolvedValue([{ task_id: TASK, title: "Call", status: "IN_PROGRESS", due_at: null, assignee_name: "Brice Mbarga" }]);
    const win = await show("/operations", "n1");
    await userEvent.click(await win.findByRole("button", { name: "Make a Task" }));
    await userEvent.click(await screen.findByRole("button", { name: `task form: Pay the port / ${FILE}` }));
    const chip = await win.findByRole("button", { name: /Open the task “Call”: In Progress, Brice Mbarga/ });
    await waitFor(() => expect(JSON.stringify(lastSave()?.doc)).toContain(TASK), { timeout: 3000 });
    await userEvent.click(chip);
    await waitFor(() => expect(at).toBe("/workspace/tasks"));
  });

  it("is not offered to who may not add a task", async () => {
    mayI.tasks = false;
    const win = await show("/operations", "n1");
    expect(win.queryByRole("button", { name: "Make a Task" })).toBeNull();
  });
});

describe("a reminder", () => {
  it("is set in one press, and says when it will ring", async () => {
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    api.remindMe.mockImplementation(async (id: string) => row(id, "Port visit", { remind_at: soon }));
    const win = await show("/operations", "n1");
    await menu(win, "Remind Me…");
    await userEvent.click(await screen.findByRole("button", { name: "In 1 Hour" }));
    await waitFor(() => expect(api.remindMe).toHaveBeenCalledWith("n1", expect.stringMatching(/Z$/)));
    expect(await win.findByRole("button", { name: /^Reminder: / })).toBeInTheDocument();
  });

  it("stays open with the reason when it cannot be set", async () => {
    api.remindMe.mockRejectedValue(new ApiError("BAD_REMINDER", "Choose a time that is still to come.", 422));
    const win = await show("/operations", "n1");
    await menu(win, "Remind Me…");
    await userEvent.click(await screen.findByRole("button", { name: "Tomorrow at 8:00" }));
    expect(api.remindMe).toHaveBeenCalledWith("n1", expect.stringMatching(/^\d{4}-\d\d-\d\dT08:00$/));
    expect(await screen.findByText("Choose a time that is still to come.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Remind Me" })).toBeInTheDocument();
  });
});

describe("sending a note", () => {
  it("sends the starred lines alone, as they were changed, to one conversation", async () => {
    chats.answer = registerOf([{ group_id: "g1", name: "Kribi Imports", kind: "GROUP" }]);
    comms.postMessage.mockResolvedValue({});
    const win = await show("/operations", "n1");
    await menu(win, "Send Note…");
    const box = await screen.findByLabelText("What They Will Read");
    expect(box).toHaveValue("Port visit\n\ncal the transporter\nPay the port");
    await userEvent.click(screen.getByRole("radio", { name: "Only Starred Lines" }));
    expect(box).toHaveValue("Port visit\n\nPay the port");
    await userEvent.type(box, " today");
    await userEvent.click(screen.getByRole("button", { name: "Send in Chat" }));
    await userEvent.click(await screen.findByRole("button", { name: "Send to Kribi Imports" }));
    await waitFor(() => expect(comms.postMessage).toHaveBeenCalledWith("g1", "Port visit\n\nPay the port today"));
    // The note itself is as it was.
    expect(api.saveNote).not.toHaveBeenCalled();
  });

  it("reaches every conversation, fifty at a time or by its name (30/12/2026)", async () => {
    const asked: string[] = [];
    chats.answer = registerOf(many(60, (n) => ({ group_id: `g-${n}`, name: `Group ${n}`, kind: "GROUP" })), asked);
    const win = await show("/operations", "n1");
    await menu(win, "Send Note…");
    await userEvent.click(await screen.findByRole("button", { name: "Send in Chat" }));
    await screen.findByRole("button", { name: "Send to Group 050" });
    expect(screen.queryByRole("button", { name: "Send to Group 051" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Load More" }));
    expect(await screen.findByRole("button", { name: "Send to Group 060" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search conversations" }), "058");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Send to Group/ })).toHaveLength(1), { timeout: 2000 });
    expect(asked.at(-1)).toBe("/smartcomm/channels?q=058&limit=51");
  });

  it("starts an email with the title and the words, for who has mail", async () => {
    mayI.open = (path) => path !== "/comms";
    const win = await show("/operations", "n1");
    await menu(win, "Send Note…");
    expect(screen.queryByRole("button", { name: "Send in Chat" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Write an Email" }));
    expect(await screen.findByTestId("email")).toHaveTextContent("Port visit|Port visit cal the transporter Pay the port");
  });

  it("is not offered in the chat to who may only read it", async () => {
    mayI.no = "MOD-64T";
    const win = await show("/operations", "n1");
    await menu(win, "Send Note…");
    expect(await screen.findByRole("button", { name: "Write an Email" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send in Chat" })).toBeNull();
  });

  it("downloads the note as a PDF named after it", async () => {
    const blob = new Blob(["%PDF"]);
    api.notePdf.mockResolvedValue(blob);
    const win = await show("/operations", "n1");
    await menu(win, "Download as PDF");
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(blob, "Port visit.pdf"));
    expect(api.notePdf).toHaveBeenCalledWith("n1", "en");
  });
});

describe("Praxis AI", () => {
  it("tidies in place, and what was typed can be put back", async () => {
    let answer: (v: unknown) => void = () => undefined;
    api.tidyNote.mockReturnValue(new Promise((r) => { answer = r; }));
    api.undoTidy.mockResolvedValue({ copy_id: null, note: note("n1", { rev: 3 }) });
    const win = await show("/operations", "n1");
    await userEvent.click(await win.findByRole("button", { name: "Tidy Up" }));
    expect(await win.findByText("Praxis AI is putting your note in order…")).toBeInTheDocument();
    await act(async () => answer({ changed: true, note: note("n1", { rev: 2, doc: { type: "doc", content: [p("Call the transporter")] }, tidy: { at: "2026-12-25T08:00:00Z", kept: false } }) }));
    expect(await win.findByText("Call the transporter")).toBeInTheDocument();
    await userEvent.click(win.getByRole("button", { name: "Put Mine Back" }));
    expect(await win.findByText("cal the transporter")).toBeInTheDocument();
    expect(win.queryByText("Tidied by Praxis AI")).toBeNull();
  });

  it("is asked about the notes with the question begun", async () => {
    const asked = vi.fn();
    window.addEventListener("praxis:open-copilot", asked);
    const win = await show();
    await userEvent.type(await win.findByRole("searchbox"), "Kribi");
    await waitFor(() => expect(api.listMyNotes).toHaveBeenCalledWith(expect.objectContaining({ q: "Kribi" })));
    await userEvent.click(win.getByRole("button", { name: "Ask Praxis AI About My Notes" }));
    expect((asked.mock.calls[0][0] as CustomEvent).detail).toEqual({ draft: "In my notes: Kribi" });
    window.removeEventListener("praxis:open-copilot", asked);
  });

  it("is not offered where the company has not switched it on", async () => {
    mayI.ai = false;
    const win = await show("/operations", "n1");
    for (const name of ["Tidy Up", "Speak", "Ask Praxis AI About My Notes"]) expect(win.queryByRole("button", { name })).toBeNull();
  });
});
