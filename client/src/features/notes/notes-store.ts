/**
 * Which note is open and where: the window's and the full page's one state.
 *
 * READY TO WRITE (owner, 25/12/2026). Opening My Notes brings back the note
 * that was being written when it was left within the last 30 minutes, and a
 * blank one with the cursor in it otherwise. So a second point in the same
 * meeting goes under the first, and a new thought tomorrow starts its own note.
 *
 * Which note was left, and when, is kept in localStorage, so it holds when a
 * phone closes the app between two calls; whether the window is open is kept in
 * sessionStorage, so it survives a reload of the tab and not the next sign-in.
 */
import * as React from "react";
import type { NoteFrom } from "@shared";
import type { Around } from "@/lib/notes-api";
import { addQuote, isBlankNote, leave, openSession, sessionOf, startNote } from "./note-sessions";

export const NOTES_ROUTE = "/workspace/notes";
/** How long the note that was left is still the one being written. */
export const STILL_WRITING_MS = 30 * 60_000;

export type NotesView = "notes" | "starred" | "trash";
export type NotesState = {
  open: boolean;
  /** The note session on screen (note-sessions.ts). */
  key: string | null;
  view: NotesView;
  /** Where there is room for one: the list, or the note. */
  pane: "list" | "note";
  /** Moves when the cursor should go into the note. */
  focus: number;
  /** Shown beside the page being read (notes-beside.tsx): the window stands aside. */
  beside: boolean;
  /** Moves when the window has to be laid over something opened after it. */
  layer: number;
};

const OPEN_KEY = "praxis.notes.open";
const LAST_KEY = "praxis.notes.last";
const CLOSED: NotesState = { open: false, key: null, view: "notes", pane: "note", focus: 0, beside: false, layer: 0 };

let state: NotesState = CLOSED;
const subs = new Set<() => void>();

function set(change: Partial<NotesState>): void {
  const was = state.open;
  state = { ...state, ...change };
  if (was !== state.open) {
    try {
      if (state.open) sessionStorage.setItem(OPEN_KEY, "1");
      else sessionStorage.removeItem(OPEN_KEY);
    } catch {
      /* @silent:storage — it opens closed after a reload. */
    }
  }
  subs.forEach((fn) => fn());
}

/** The note on screen is the one being written, as of now. */
export function markWriting(): void {
  const s = sessionOf(state.key);
  if (!s || isBlankNote(s.key)) return;
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ id: s.id, at: Date.now() }));
  } catch {
    /* @silent:storage — the next opening starts a blank note. */
  }
}
function lastWritten(): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) || "null") as { id?: unknown; at?: unknown } | null;
    const age = Date.now() - Number(v?.at);
    return typeof v?.id === "string" && age >= 0 && age < STILL_WRITING_MS ? v.id : null;
  } catch {
    /* @silent:parse — a damaged entry is no note. */
    return null;
  }
}

/** Put a note on screen, leaving the one that was there. */
function show(key: string, change: Partial<NotesState> = {}): void {
  const was = state.key;
  set({ key, pane: "note", ...change });
  if (was && was !== key) leave(was);
}

/** The note to write in: the one that was left a moment ago, or a blank one. */
export function readyToWrite(): void {
  const last = lastWritten();
  if (last) {
    if (sessionOf(state.key)?.id !== last) show(openSession(last, { orNew: true }));
  } else if (!isBlankNote(state.key)) show(startNote());
}

export function openNotes(): void {
  if (!state.open) readyToWrite();
  set({ open: true, view: state.open ? state.view : "notes", pane: "note", focus: state.focus + 1 });
}
export function closeNotes(): void {
  if (!state.open) return;
  markWriting();
  const key = state.key;
  set({ open: false });
  leave(key);
}
export function newNote(): void {
  // One blank note is enough, however often New Note is pressed.
  if (!isBlankNote(state.key)) show(startNote(), { view: "notes" });
  set({ view: "notes", pane: "note", focus: state.focus + 1 });
}
export const isNotesPage = (pathname: string) => pathname.replace(/\/+$/, "") === NOTES_ROUTE;
/** The rail, the floating button and Alt+N: open it, or put it away. On its own page, a new note. */
export function toggleNotes(): void {
  if (isNotesPage(window.location.pathname)) newNote();
  else if (state.open) closeNotes();
  else openNotes();
}
export function openNote(id: string): void {
  show(openSession(id));
}
/** One pane at a time: back to the list, with the note saved behind it. */
export function showList(): void {
  const s = sessionOf(state.key);
  set({ pane: "list" });
  if (!s || !isBlankNote(s.key)) leave(state.key);
  // Emptied of everything: it goes, and a blank one takes its place.
  else if (s.rev > 0) show(startNote(), { pane: "list" });
}
/** Over whatever was opened since. */
export const raiseNotes = () => set({ layer: state.layer + 1 });

/* ── a sentence from the document being read ─────────────────────────────── */

/** The reader has room for My Notes beside its page, or has left. */
export function besideThePage(beside: boolean): void {
  if (state.beside !== beside) set({ beside });
}

/**
 * Put a sentence in the note being written. `show`: open My Notes on it, the
 * cursor under the sentence. False when that note is being put in order.
 */
export async function noteDown(quote: { text: string; from: NoteFrom }, { show: open }: { show: boolean }): Promise<boolean> {
  if (!state.open) readyToWrite();
  const was = sessionOf(state.key);
  if (was?.tidying) return false;
  // The note that was left cannot be opened just now, or was deleted: the sentence starts its own.
  if (!was || !(await addQuote(was.key, quote))) {
    show(startNote());
    await addQuote(state.key as string, quote);
  }
  markWriting();
  if (open || state.open) set({ open: true, view: "notes", pane: "note", focus: state.focus + 1 });
  return true;
}

type OnScreen = { turn: (to: string) => boolean; text: () => string | null };
let onScreen: OnScreen | null = null;
/**
 * The text on screen turns to its own pages: a line of a note that leads to one
 * of them does not open it again. `text`: its file in Learning, which a question
 * in a note is asked of first; null for any other PDF.
 */
export function turnsPages(turn: OnScreen["turn"], text: OnScreen["text"] = () => null): () => void {
  const mine = { turn, text };
  onScreen = mine;
  return () => {
    if (onScreen === mine) onScreen = null;
  };
}
export const turnTo = (to: string): boolean => onScreen?.turn(to) ?? false;
export const textBeingRead = (): string | null => onScreen?.text() ?? null;

export const showView = (view: NotesView) => set({ view });
/** The note on screen was deleted: the list, and a blank note beside it. */
export function noteGone(): void {
  try {
    localStorage.removeItem(LAST_KEY);
  } catch {
    /* @silent:storage — opening it again finds it gone and starts a blank one. */
  }
  set({ key: startNote(), pane: "list" });
}

/** After a reload of the tab: the window as it was. */
export function restoreNotes(): void {
  try {
    if (sessionStorage.getItem(OPEN_KEY)) openNotes();
  } catch {
    /* @silent:storage — it stays closed. */
  }
}
/** Signed out: nothing is held. */
export function resetNotes(): void {
  set({ open: false });
  state = { ...CLOSED, beside: state.beside };
  nearby = null;
  subs.forEach((fn) => fn());
}

export const getNotesState = (): NotesState => state;
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
export function useNotes(): NotesState {
  return React.useSyncExternalStore(subscribe, getNotesState, getNotesState);
}

/* What is around the person (on-screen.ts). The shell asks once, and the rail,
   the floating button and the window read the one answer. */
let nearby: Around | null = null;
export function setNearby(a: Around | null): void {
  if (a === nearby) return;
  nearby = a;
  subs.forEach((fn) => fn());
}
const getNearby = () => nearby;
export const useNearby = (): Around | null => React.useSyncExternalStore(subscribe, getNearby, getNearby);
