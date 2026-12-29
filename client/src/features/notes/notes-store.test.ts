/** What My Notes opens on: the note being written, or a blank one (owner, 25/12/2026). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteDoc } from "@shared";

vi.mock("@/lib/notes-api", () => ({
  saveNote: vi.fn(async (id: string, b: { base_rev: number }) => ({ note_id: id, rev: b.base_rev + 1, is_starred: false, updated_at: "" })),
  getNote: vi.fn(async (id: string) => ({ note_id: id, rev: 1, title: "", doc: doc("Left earlier"), is_starred: false, deleted_at: null })),
  removeNote: vi.fn(async () => null),
}));

import * as N from "./notes-store";
import { isBlankNote, sessionOf, startNotes, write } from "./note-sessions";

function doc(text: string): NoteDoc {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] } as NoteDoc;
}
const now = () => sessionOf(N.getNotesState().key)!;
function type(text: string) {
  write(N.getNotesState().key!, { doc: doc(text) });
  N.markWriting();
}
const MIN = 60_000;

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T09:00:00Z") });
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/operations");
  stop = startNotes("me");
});
afterEach(() => {
  stop();
  N.resetNotes();
  vi.useRealTimers();
});

describe("ready to write", () => {
  it("opens on a blank note with the cursor asked into it", () => {
    N.openNotes();
    expect(N.getNotesState()).toMatchObject({ open: true, pane: "note", focus: 1 });
    expect(isBlankNote(N.getNotesState().key)).toBe(true);
  });

  it.each([
    [29, true],
    [31, false],
  ])("%i minutes after leaving a note, back on it: %s", async (minutes, same) => {
    N.openNotes();
    type("In the meeting");
    const { id } = now();
    N.closeNotes();
    await vi.advanceTimersByTimeAsync(minutes * MIN);
    N.openNotes();
    expect(now().id === id).toBe(same);
    expect(isBlankNote(now().key)).toBe(!same);
  });

  it("finds it again after the tab is reloaded", async () => {
    N.openNotes();
    type("Before the reload");
    const { id } = now();
    await vi.advanceTimersByTimeAsync(1000);
    // What is left of the page after a reload: the storage.
    const open = sessionStorage.getItem("praxis.notes.open");
    stop();
    N.resetNotes();
    sessionStorage.setItem("praxis.notes.open", open!);
    stop = startNotes("me");
    N.restoreNotes();
    await vi.advanceTimersByTimeAsync(10);
    expect(N.getNotesState().open).toBe(true);
    expect(now()).toMatchObject({ id, load: "ready" });
  });
});

describe("moving about", () => {
  it("makes one blank note, however often New Note is pressed", () => {
    N.openNotes();
    const { key } = N.getNotesState();
    N.newNote();
    N.newNote();
    expect(N.getNotesState().key).toBe(key);
  });

  it("puts the window away with the button that opened it, and starts a note on the full page", () => {
    N.toggleNotes();
    expect(N.getNotesState().open).toBe(true);
    N.toggleNotes();
    expect(N.getNotesState().open).toBe(false);
    type("Something");
    window.history.replaceState(null, "", "/workspace/notes");
    N.toggleNotes();
    expect(N.getNotesState().open).toBe(false);
    expect(isBlankNote(N.getNotesState().key)).toBe(true);
  });

  it("holds nothing after signing out", () => {
    N.openNotes();
    N.resetNotes();
    expect(N.getNotesState()).toMatchObject({ open: false, key: null });
    expect(sessionStorage.getItem("praxis.notes.open")).toBeNull();
  });
});

describe("a sentence from the document being read", () => {
  const quote = { text: "The sentence", from: { name: "Customs Code", page: 46 } };

  it("goes in the note being written, and is waiting there when My Notes is opened", async () => {
    N.openNotes();
    type("First point");
    const { id } = now();
    N.closeNotes();
    expect(await N.noteDown(quote, { show: false })).toBe(true);
    expect(N.getNotesState().open).toBe(false);
    N.openNotes();
    expect(now().id).toBe(id);
    expect(JSON.stringify(now().doc)).toMatch(/First point.*The sentence/);
  });

  it("opens My Notes on it where there is room, and starts its own note when the last one was deleted", async () => {
    const { getNote } = await import("@/lib/notes-api");
    const { ApiError } = await import("@/lib/api-client");
    vi.mocked(getNote).mockRejectedValueOnce(new ApiError("NOTE_NOT_FOUND", "", 404));
    N.openNote("gone");
    await N.noteDown(quote, { show: true });
    expect(N.getNotesState().open).toBe(true);
    expect(now()).toMatchObject({ load: "ready", title: "Customs Code" });
  });

  it("turns the page of the text on screen, and only of that one", () => {
    const stopTurning = N.turnsPages((to) => to === "/here");
    expect([N.turnTo("/here"), N.turnTo("/there")]).toEqual([true, false]);
    stopTurning();
    expect(N.turnTo("/here")).toBe(false);
  });
});
