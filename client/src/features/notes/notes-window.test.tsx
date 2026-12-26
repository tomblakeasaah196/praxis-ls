/** The My Notes window: opened from anywhere, over anything, and out of the way of the rest. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@/lib/i18n";
import { Dialog } from "@/components/ui/dialog";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { __resetConnectionForTests, reportUnreachable } from "@/lib/connection";
import { queryClient } from "@/lib/query-client";

const row = (id: string, label: string, more = {}) => ({ note_id: id, label, snippet: "", is_starred: false, starred_count: 0, todo_total: 0, todo_done: 0, rev: 1, created_at: "", updated_at: "2026-12-24T08:00:00Z", deleted_at: null, ...more });
const api = vi.hoisted(() => ({ listMyNotes: vi.fn(), starredLines: vi.fn(), getNote: vi.fn(), saveNote: vi.fn(), starNote: vi.fn(), removeNote: vi.fn(), restoreNote: vi.fn(), eraseNote: vi.fn(), around: vi.fn(async () => ({ record: null, meeting: null })) }));
vi.mock("@/lib/notes-api", () => api);
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ user: { user_id: "me" } }) }));

import { MeetingMode } from "@/features/dashboard/components/meeting-mode";
import { NotesHost } from "./notes-host";
import { getNotesState, resetNotes } from "./notes-store";

function show(path = "/operations", children?: React.ReactNode) {
  window.history.replaceState(null, "", path);
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <TooltipProvider>
          <MemoryRouter initialEntries={[path]}>
            {children}
            <NotesHost />
          </MemoryRouter>
        </TooltipProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const altN = () => act(async () => { fireEvent.keyDown(document.activeElement || document.body, { code: "KeyN", key: "n", altKey: true }); });
const notes = () => screen.findByRole("dialog", { name: "My Notes" });

// The window is loaded on first use. Loaded here, so no test waits on the
// machine to compile the editor.
beforeAll(async () => { await import("./notes-window"); }, 60_000);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  api.listMyNotes.mockResolvedValue({ notes: [row("n1", "Port visit", { todo_total: 5, todo_done: 2 })], starred: [], next: null });
  api.starredLines.mockResolvedValue([{ note_id: "n1", label: "Port visit", updated_at: "", starred_lines: [{ n: 1, text: "Gate 4 closes at 16:00" }] }]);
  api.getNote.mockImplementation(async (id: string) => ({ note_id: id, title: "Port visit", doc: { type: "doc", content: [{ type: "paragraph" }] }, is_starred: false, rev: 1, created_at: "", updated_at: "", deleted_at: null }));
  api.saveNote.mockImplementation(async (id: string, b: { title: string; base_rev: number }) => row(id, b.title, { rev: b.base_rev + 1 }));
  api.removeNote.mockResolvedValue(row("n1", "Port visit"));
  api.restoreNote.mockResolvedValue(row("n1", "Port visit"));
});
afterEach(() => {
  resetNotes();
  vi.clearAllMocks();
});

describe("My Notes on a phone with no connection", () => {
  it("leaves room for the offline pill, which covered its bar", async () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: /max-width/.test(q), media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList);
    show();
    await altN();
    expect((await notes()).className).not.toContain("mt-11");
    act(() => reportUnreachable());
    expect((await notes()).className).toContain("mt-11");
    act(() => __resetConnectionForTests());
    media.mockRestore();
  });
});

describe("My Notes", () => {
  it("opens with Alt+N, says it is private, and closes with the same keys", async () => {
    show();
    expect(screen.queryByRole("dialog")).toBeNull();
    await altN();
    const win = await notes();
    expect(within(win).getByText("Only you can see these")).toBeInTheDocument();
    expect(win).toHaveAttribute("data-above-windows");
    await altN();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens over a form without closing it", async () => {
    const onClose = vi.fn();
    show("/operations", <Dialog open onClose={onClose} title="New File"><input aria-label="Reference" /></Dialog>);
    await altN();
    const win = await notes();
    await userEvent.click(await within(win).findByRole("button", { name: /Port visit/ }));
    expect(await within(win).findByDisplayValue("Port visit")).toBeInTheDocument();
    await userEvent.click(within(win).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(getNotesState().open).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("opens over the Meeting View, and Esc closes the notes and not the meeting (PPL-10)", async () => {
    const onClose = vi.fn();
    show(
      "/dashboard",
      <MeetingMode
        open onClose={onClose} onRefresh={() => {}} stats={[]} activityCount={0} unresolvedCount={0} filterSummary=""
        counts={{} as never} stroke={{} as never}
      >
        <p>The map</p>
      </MeetingMode>,
    );
    const meeting = screen.getByRole("dialog", { name: "Operations meeting view" });
    await altN();
    const win = await notes();
    const level = (el: HTMLElement) => Number(/(?:^|\s)z-\[?(\d+)/.exec(el.className)?.[1]);
    expect(level(win)).toBeGreaterThan(level(meeting));
    // It takes the keyboard, over the meeting's own.
    await waitFor(() => expect(within(win).getByRole("textbox", { name: "Note" })).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(getNotesState().open).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
    // With the notes put away, Esc leaves the meeting as it did.
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the meeting on screen when Esc only clears a search in the notes (PPL-10)", async () => {
    const onClose = vi.fn();
    show("/dashboard", <MeetingMode open onClose={onClose} onRefresh={() => {}} stats={[]} activityCount={0} unresolvedCount={0} filterSummary="" counts={{} as never} stroke={{} as never}>{null}</MeetingMode>);
    await altN();
    const search = await within(await notes()).findByRole("searchbox");
    await userEvent.type(search, "port");
    await userEvent.keyboard("{Escape}");
    expect(getNotesState().open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is drawn by the page on its own page, not over it", async () => {
    show("/workspace/notes");
    await altN();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves with the arrow keys, and is where it was left the next time", async () => {
    show();
    await altN();
    const win = await notes();
    // The note takes the keyboard a moment after the window opens; the bar can only be given it after that.
    await waitFor(() => expect(within(win).getByRole("textbox", { name: "Note" })).toHaveFocus());
    const from = parseFloat(win.style.left);
    act(() => within(win).getByRole("heading", { name: "My Notes" }).focus());
    await userEvent.keyboard("{ArrowLeft}");
    expect(parseFloat(win.style.left)).toBe(from - 24);
    await altN();
    await altN();
    expect(parseFloat((await notes()).style.left)).toBe(from - 24);
  });

  it("shows how far a list of to-dos has got, and gathers the starred lines", async () => {
    show();
    await altN();
    const win = await notes();
    expect(await within(win).findByText("2 of 5 done")).toBeInTheDocument();
    await userEvent.click(within(win).getByRole("radio", { name: "Starred Lines" }));
    await userEvent.click(await within(win).findByRole("button", { name: /Gate 4 closes/ }));
    expect(await within(win).findByDisplayValue("Port visit")).toBeInTheDocument();
  });

  it("deletes without asking, and Undo brings it back", async () => {
    show();
    await altN();
    const win = await notes();
    await userEvent.click(await within(win).findByRole("button", { name: /Port visit/ }));
    await userEvent.click(await within(win).findByRole("button", { name: "Note Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete Note" }));
    await waitFor(() => expect(api.removeNote).toHaveBeenCalledWith("n1"));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.restoreNote).toHaveBeenCalledWith("n1"));
    expect(await within(win).findByDisplayValue("Port visit")).toBeInTheDocument();
  });
});
