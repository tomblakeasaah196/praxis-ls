/**
 * The notes open on this device, and their saving.
 *
 * NOBODY PRESSES SAVE. A note is saved 0.7 seconds after the last key, and at
 * once when it is left. Until the server has it, the words are also kept on
 * this device, under this person, so a dropped connection, a closed tab or a
 * locked session loses nothing: they go up when they can, and the copy here is
 * removed the moment they have.
 *
 * TWO DEVICES. A save names the version it was written on. When the note has
 * moved on elsewhere, the server refuses, and what was written here carries on
 * as a second note, in the same editor with the cursor where it was. Neither
 * version overwrites the other.
 *
 * A session has a `key` of its own, which never changes, beside the note's id,
 * which that can change: the editor is bound to the key, so it is never rebuilt
 * under somebody typing.
 *
 * Module state, as the Chat drawer's is: the window, the full page and the
 * shell share no parent below the shell.
 */
import * as React from "react";
import type { InfiniteData } from "@tanstack/react-query";
import { myNote, type NoteDoc, type NoteFrom, type NoteLink } from "@shared";
import { ApiError } from "@/lib/api-client";
import { onReconnect } from "@/lib/connection";
import { reportFailure } from "@/lib/fault-capture";
import { tr } from "@/lib/i18n";
import { TENANT_KEY, queryClient } from "@/lib/query-client";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/notes-api";
import type { Note, NoteRow, NotesPage } from "@/lib/notes-api";

export const NOTES_KEY = [TENANT_KEY, "my-notes"] as const;
export const LIST_KEY = [...NOTES_KEY, "list"] as const;
export const LINES_KEY = [...NOTES_KEY, "starred-lines"] as const;
export const AROUND_KEY = [...NOTES_KEY, "around"] as const;

export type SaveState =
  /** Nothing written since it was opened. */
  | "idle"
  | "saving"
  | "saved"
  /** The server could not be reached: kept here, tried again by itself. */
  | "waiting"
  /** The server said no, and why is in `problem`. */
  | "refused";

export type NoteSession = {
  key: string;
  id: string;
  /** 0 until the server has it. */
  rev: number;
  title: string;
  doc: NoteDoc;
  /** What it is about: records, and the meeting it was taken in. */
  links: NoteLink[];
  starred: boolean;
  remindAt: string | null;
  tidy: Note["tidy"];
  /** Praxis AI has it: nothing can be typed until it answers. */
  tidying: boolean;
  load: "loading" | "ready" | "missing" | "failed";
  save: SaveState;
  problem?: string;
  /** Moves when the words were replaced from outside the editor, which then reloads them. */
  epoch: number;
};

/** What a session is doing, which nothing draws. */
type Work = {
  dirty: boolean;
  timer?: number;
  keepTimer?: number;
  /** The first unsaved change: somebody who never pauses is saved all the same. */
  since: number;
  running: Promise<void> | null;
  /** What it is about changed: what the app says around a record is out of date. */
  relinked?: boolean;
  /** Save again at once when the one in flight lands, without the pause. */
  hurry: boolean;
  failures: number;
};

const PAUSE_MS = 700;
const MAX_WAIT_MS = 5_000;
const KEEP_MS = 300;
const RETRY_MS = [3_000, 10_000, 30_000, 60_000];
const EMPTY_DOC: NoteDoc = { type: "doc", content: [{ type: "paragraph" }] };

let userId: string | null = null;
let sessions = new Map<string, NoteSession>();
const works = new Map<string, Work>();
const subs = new Set<() => void>();
const listeners = new Set<(e: NoteEvent) => void>();

/** What the person is told about, whatever is on screen. */
export type NoteEvent =
  | { type: "split" }
  /** Something begun in a note that may be closed by now. `again` tries it once more. */
  | { type: "problem"; words: string; again?: () => void }
  | { type: "notice"; words: string };
export const tell = (e: NoteEvent) => listeners.forEach((fn) => fn(e));

const emit = () => subs.forEach((fn) => fn());
function patch(key: string, change: Partial<NoteSession>): void {
  const s = sessions.get(key);
  if (!s) return;
  sessions = new Map(sessions).set(key, { ...s, ...change });
  emit();
}
const workOf = (key: string): Work => {
  let w = works.get(key);
  if (!w) {
    w = { dirty: false, since: 0, running: null, hurry: false, failures: 0 };
    works.set(key, w);
  }
  return w;
};

/** A version 4 uuid. `randomUUID` does not exist on a page served without https. */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ── the copy kept on this device ──────────────────────────────────────── */

type Kept = { title: string; doc: NoteDoc; links?: NoteLink[]; base_rev: number };
const KEPT = "praxis.notes.unsaved.";

function readKept(): Record<string, Kept> {
  if (!userId) return {};
  try {
    const v = JSON.parse(localStorage.getItem(KEPT + userId) || "{}");
    return v && typeof v === "object" ? (v as Record<string, Kept>) : {};
  } catch {
    /* @silent:storage — no storage, or a damaged entry: nothing was kept. */
    return {};
  }
}
function writeKept(change: (all: Record<string, Kept>) => void): void {
  if (!userId) return;
  const all = readKept();
  change(all);
  try {
    if (Object.keys(all).length) localStorage.setItem(KEPT + userId, JSON.stringify(all));
    else localStorage.removeItem(KEPT + userId);
  } catch {
    /* @silent:storage — full or refused. The words are still in the editor and
       still on their way to the server; only the spare copy is missing. */
  }
}
function keep(key: string): void {
  const s = sessions.get(key);
  if (s && workOf(key).dirty && !myNote.isBlank(s)) {
    writeKept((all) => { all[s.id] = { title: s.title, doc: s.doc, links: s.links, base_rev: s.rev }; });
  }
}
const unkeep = (id: string) => writeKept((all) => { delete all[id]; });

/* ── the list on screen follows a save without asking for it again ─────── */

type Pages = InfiniteData<NotesPage>;

/** `row` as saved: at the top when its words changed, in place when only its star did. */
function showRow(row: NoteRow, moved: boolean): void {
  // Only the plain list. A search is a question the server answers.
  queryClient.setQueryData<Pages>([...LIST_KEY, "notes", ""], (old) => {
    if (!old?.pages.length) return old;
    const swap = (rows: NoteRow[]) => (moved ? rows.filter((n) => n.note_id !== row.note_id) : rows.map((n) => (n.note_id === row.note_id ? row : n)));
    const pages = old.pages.map((p) => ({ ...p, notes: swap(p.notes), starred: p.starred.filter((n) => n.note_id !== row.note_id) }));
    const first = pages[0];
    const starred = row.is_starred ? [...first.starred, row].sort((a, b) => b.updated_at.localeCompare(a.updated_at)) : first.starred;
    pages[0] = { ...first, notes: moved ? [row, ...first.notes] : first.notes, starred };
    return { ...old, pages };
  });
  void queryClient.invalidateQueries({ queryKey: LINES_KEY });
}
export const refreshLists = () => queryClient.invalidateQueries({ queryKey: NOTES_KEY });

/* ── saving ────────────────────────────────────────────────────────────── */

/** Refusals no retry can change. A locked session, a busy server and a dropped line are not among them. */
const isFinal = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 403, 408, 423, 424, 425, 429].includes(e.status);

function schedule(key: string, ms: number): void {
  const w = workOf(key);
  window.clearTimeout(w.timer);
  w.timer = window.setTimeout(() => void save(key), ms);
}

/** Save now, and answer when it is done or cannot be. */
export function save(key: string): Promise<void> {
  const w = workOf(key);
  window.clearTimeout(w.timer);
  if (w.running) {
    w.hurry = true;
    return w.running;
  }
  w.running = run(key, w).finally(() => { w.running = null; });
  return w.running;
}

async function run(key: string, w: Work): Promise<void> {
  for (;;) {
    const s = sessions.get(key);
    if (!s || !w.dirty || s.load !== "ready" || myNote.isBlank(s)) return;
    keep(key);
    w.dirty = false;
    w.hurry = false;
    patch(key, { save: "saving", problem: undefined });
    try {
      const { relinked } = w;
      const row = await api.saveNote(s.id, { title: s.title, doc: s.doc, links: s.links, base_rev: s.rev });
      w.failures = 0;
      patch(key, { rev: row.rev, save: w.dirty ? "saving" : "saved" });
      showRow(row, true);
      if (relinked) {
        w.relinked = false;
        void queryClient.invalidateQueries({ queryKey: AROUND_KEY });
      }
      if (!w.dirty) {
        unkeep(s.id);
        return;
      }
      keep(key);
      if (!w.hurry) return schedule(key, PAUSE_MS);
    } catch (e) {
      w.dirty = true;
      if (e instanceof ApiError && e.code === "NOTE_CHANGED") {
        // Carry on as a second note, from its first version.
        unkeep(s.id);
        patch(key, { id: newId(), rev: 0, starred: false, remindAt: null, tidy: null });
        keep(key);
        void refreshLists();
        tell({ type: "split" });
        continue;
      }
      if (isFinal(e)) return patch(key, { save: "refused", problem: errMsg(e) });
      reportFailure(e, { where: "my-notes save" });
      patch(key, { save: "waiting" });
      schedule(key, RETRY_MS[Math.min(w.failures, RETRY_MS.length - 1)]);
      w.failures += 1;
      return;
    }
  }
}

const unsaved = () => [...sessions.values()].filter((s) => workOf(s.key).dirty && !myNote.isBlank(s));

/** Before signing out: save what is waiting, for at most `ms`. How many notes are still not saved. */
export async function saveEverything(ms = 4_000): Promise<number> {
  const all = unsaved().concat([...sessions.values()].filter((s) => workOf(s.key).running));
  if (all.length) await Promise.race([Promise.all(all.map((s) => save(s.key))), new Promise((r) => { window.setTimeout(r, ms); })]);
  return unsaved().length + [...sessions.values()].filter((s) => workOf(s.key).running).length;
}

/* ── opening, writing, leaving ─────────────────────────────────────────── */

function add(s: Partial<NoteSession>): NoteSession {
  const full: NoteSession = { key: newId(), id: newId(), rev: 0, title: "", doc: EMPTY_DOC, links: [], starred: false, remindAt: null, tidy: null, tidying: false, load: "ready", save: "idle", epoch: 0, ...s };
  sessions = new Map(sessions).set(full.key, full);
  emit();
  return full;
}
const drop = (key: string) => {
  window.clearTimeout(workOf(key).timer);
  window.clearTimeout(workOf(key).keepTimer);
  works.delete(key);
  sessions = new Map(sessions);
  sessions.delete(key);
  emit();
};

export const startNote = (): string => add({}).key;
export const sessionOf = (key: string | null): NoteSession | null => (key && sessions.get(key)) || null;
export const isBlankNote = (key: string | null): boolean => {
  const s = sessionOf(key);
  return !!s && s.load === "ready" && myNote.isBlank(s);
};

/**
 * Open a note that exists. `orNew`: when it has gone since, a blank one instead,
 * for a note the app opens by itself and nobody asked for by name.
 */
export function openSession(id: string, { orNew = false } = {}): string {
  const held = [...sessions.values()].find((s) => s.id === id);
  if (held) {
    void refresh(held.key);
    return held.key;
  }
  const kept = readKept()[id];
  if (kept) {
    const s = add({ id, title: kept.title, doc: kept.doc, links: kept.links || [], rev: kept.base_rev });
    workOf(s.key).dirty = true;
    void save(s.key);
    return s.key;
  }
  const s = add({ id, load: "loading" });
  void fetchInto(s.key, orNew);
  return s.key;
}

/** The note as the server has it, words and all. The editor reloads them. */
function take(key: string, n: Note, save_: SaveState): void {
  const now = sessions.get(key);
  if (now) {
    patch(key, {
      title: n.title, doc: n.doc, links: n.links ?? [], rev: n.rev, starred: n.is_starred, remindAt: n.remind_at ?? null, tidy: n.tidy ?? null,
      load: "ready", save: save_, epoch: now.epoch + 1,
    });
  }
}

async function fetchInto(key: string, orNew = false): Promise<void> {
  const s = sessions.get(key);
  if (!s) return;
  try {
    const n = await api.getNote(s.id);
    if (n.deleted_at) throw new ApiError("NOTE_NOT_FOUND", "", 404);
    // Written in while the answer was on its way: what is on screen is newer.
    if (workOf(key).dirty) return;
    const now = sessions.get(key);
    if (!now || now.id !== s.id) return;
    // Nothing newer than what is here, which may have been saved meanwhile.
    if (now.load === "ready" && n.rev <= now.rev) {
      if (n.rev === now.rev) patch(key, { starred: n.is_starred, remindAt: n.remind_at ?? null, tidy: n.tidy ?? null });
      return;
    }
    take(key, n, "idle");
  } catch (e) {
    const gone = e instanceof ApiError && e.status === 404;
    if (gone && orNew) patch(key, { id: newId(), rev: 0, title: "", doc: EMPTY_DOC, load: "ready", epoch: s.epoch + 1 });
    else if (s.load !== "ready" || (gone && !workOf(key).dirty)) patch(key, { load: gone ? "missing" : "failed" });
  }
}

/** Has another device moved this note on? Only for a note with nothing unsaved here. */
export async function refresh(key: string): Promise<void> {
  const s = sessions.get(key);
  const w = workOf(key);
  if (!s || w.dirty || w.running || (s.rev === 0 && s.load === "ready")) return;
  if (s.load === "failed") patch(key, { load: "loading" });
  await fetchInto(key);
}

/** The person changed the note. */
export function write(key: string, words: Partial<Pick<NoteSession, "title" | "doc" | "links">>): void {
  const s = sessions.get(key);
  // Held while Tidy Up works: its answer takes the place of the whole note.
  if (!s || s.tidying) return;
  const w = workOf(key);
  if (words.links) w.relinked = true;
  if (!w.dirty) w.since = Date.now();
  w.dirty = true;
  patch(key, words);
  if (!w.keepTimer) {
    w.keepTimer = window.setTimeout(() => {
      w.keepTimer = undefined;
      keep(key);
    }, KEEP_MS);
  }
  if (!w.running) schedule(key, Math.min(PAUSE_MS, Math.max(0, w.since + MAX_WAIT_MS - Date.now())));
}

/** Words put in from outside the editor, which reloads them. */
export function put(key: string, words: Partial<Pick<NoteSession, "title" | "doc" | "links">>): void {
  const s = sessions.get(key);
  if (!s) return;
  write(key, words);
  patch(key, { epoch: s.epoch + 1 });
}

/** Under everything else, for words that arrive when the note is no longer on screen. */
export function addLines(key: string, lines: string[]): void {
  const s = sessions.get(key);
  if (!s || s.load !== "ready") return;
  const before = myNote.linesOf(s.doc).length ? (s.doc.content ?? []) : [];
  put(key, { doc: { type: "doc", content: [...before, ...lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] }))] } });
}

/** Once the note is here to be written in. False when it could not be opened. */
function whenReady(key: string): Promise<boolean> {
  return new Promise((done) => {
    const look = () => {
      const s = sessions.get(key);
      if (s?.load === "loading") return;
      subs.delete(look);
      done(s?.load === "ready");
    };
    subs.add(look);
    look();
  });
}

/**
 * A sentence taken from a document, under everything else, with an empty line
 * after it for what the person makes of it. A note begun with one is named after
 * the document. False when the note cannot be written in.
 */
export async function addQuote(key: string, { text, from }: { text: string; from: NoteFrom }): Promise<boolean> {
  if (!(await whenReady(key))) return false;
  const s = sessions.get(key);
  if (!s || s.tidying) return false;
  const lines = [...(s.doc.content ?? [])] as { type?: string; content?: unknown[] }[];
  while (lines.length && lines[lines.length - 1].type === "paragraph" && !lines[lines.length - 1].content?.length) lines.pop();
  const doc = { type: "doc" as const, content: [...lines, { type: "paragraph", attrs: { from }, content: [{ type: "text", text }] }, { type: "paragraph" }] };
  put(key, myNote.isBlank(s) ? { title: from.name, doc } : { doc });
  return true;
}

/** About one more thing, or one less. */
export const link = (key: string, to: NoteLink): void => {
  const s = sessions.get(key);
  if (s && !s.links.some((l) => l.ref === to.ref)) write(key, { links: [...s.links, to].slice(-myNote.MAX_LINKS) });
};
export const unlink = (key: string, ref: string): void => {
  const s = sessions.get(key);
  if (s) write(key, { links: s.links.filter((l) => l.ref !== ref) });
};

/**
 * The person moved to another note, or closed the window. A note emptied of
 * everything goes to Recently Deleted as it was last saved; a blank one that
 * was never saved was never a note.
 */
export function leave(key: string | null): void {
  const s = sessionOf(key);
  if (!s || s.load !== "ready") return;
  if (!myNote.isBlank(s)) {
    void save(s.key);
    return;
  }
  unkeep(s.id);
  if (s.rev > 0) void remove(s.key).catch((e) => reportFailure(e, { where: "my-notes leave" }));
  else drop(s.key);
}

/** The note, once the server has every word of it: what is asked of it next is asked of those. */
export async function settled(key: string): Promise<NoteSession> {
  await save(key);
  const s = sessions.get(key);
  if (!s || s.rev === 0 || workOf(key).dirty) throw new ApiError("NOTE_NOT_SAVED", tr("This note is not saved yet. Try again in a moment."), 0);
  return s;
}

export async function star(key: string, starred: boolean): Promise<void> {
  patch(key, { starred });
  try {
    const s = await settled(key);
    showRow(await api.starNote(s.id, starred), false);
  } catch (e) {
    patch(key, { starred: !starred });
    throw e;
  }
}

export async function remind(key: string, when: string | null): Promise<string | null> {
  const s = await settled(key);
  const row = await api.remindMe(s.id, when);
  patch(key, { remindAt: row.remind_at });
  showRow(row, false);
  return row.remind_at;
}

/* ── Tidy Up ───────────────────────────────────────────────────────────── */

/**
 * Corrected and put in order by Praxis AI, in place. False when there was
 * nothing to put right. The note cannot be typed in meanwhile: words written
 * under a rewrite would have nowhere to go.
 */
export async function tidyUp(key: string): Promise<boolean> {
  const s = await settled(key);
  patch(key, { tidying: true });
  try {
    const { changed, note } = await api.tidyNote(s.id, s.rev);
    if (changed) {
      take(key, note, "saved");
      void refreshLists();
    }
    return changed;
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "NOTE_CHANGED")) throw e;
    // Written in on another device meanwhile: show that, and nothing is lost.
    await fetchInto(key);
    throw new ApiError("NOTE_CHANGED", tr("This note was changed on another device meanwhile. Here is the latest version."), 409);
  } finally {
    patch(key, { tidying: false });
  }
}

export async function keepTidied(key: string): Promise<void> {
  const s = sessions.get(key);
  if (!s?.tidy) return;
  const was = s.tidy;
  patch(key, { tidy: { ...was, kept: true } });
  try {
    await api.keepTidied(s.id);
  } catch (e) {
    patch(key, { tidy: was });
    throw e;
  }
}

/** What was typed comes back. True when what was written since is kept as a second note. */
export async function putMineBack(key: string): Promise<boolean> {
  const s = await settled(key);
  const { copy_id: copy, note } = await api.undoTidy(s.id);
  take(key, note, "saved");
  void refreshLists();
  return !!copy;
}

/** What was typed before Tidy Up, back in place. Says where what was written since has gone. */
export async function putBack(key: string, say: (words: string) => void): Promise<void> {
  if (await putMineBack(key)) say(tr("Your words are back. What you wrote since is kept as a second note."));
}

/** Into Recently Deleted. Answers the note's id, or null for one the server never had. */
export async function remove(key: string): Promise<string | null> {
  const s = sessions.get(key);
  if (!s) return null;
  const w = workOf(key);
  // What was typed last goes with it, so bringing it back brings all of it.
  if (!myNote.isBlank(s)) await save(key);
  else if (w.running) await w.running;
  const now = sessions.get(key) || s;
  if (now.rev > 0) await api.removeNote(now.id);
  unkeep(now.id);
  drop(key);
  void refreshLists();
  return now.rev > 0 ? now.id : null;
}

/* ── for the shell ─────────────────────────────────────────────────────── */

/**
 * Whose notes these are. Sends up what an earlier visit could not, and saves on
 * the way out. Returns the way to forget everything, for when they sign out.
 */
export function startNotes(user: string): () => void {
  userId = user;
  for (const id of Object.keys(readKept())) openSession(id);
  const retry = () => unsaved().forEach((s) => void save(s.key));
  const away = () => {
    for (const s of unsaved()) {
      keep(s.key);
      void save(s.key);
    }
  };
  const hidden = () => {
    if (document.visibilityState === "hidden") away();
  };
  const stop = onReconnect(retry);
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", away);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", away);
    for (const key of works.keys()) {
      window.clearTimeout(works.get(key)?.timer);
      window.clearTimeout(works.get(key)?.keepTimer);
    }
    works.clear();
    sessions = new Map();
    userId = null;
    emit();
  };
}

export function onNoteEvent(fn: (e: NoteEvent) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
export function useNoteSession(key: string | null): NoteSession | null {
  const read = () => sessionOf(key);
  return React.useSyncExternalStore(subscribe, read, read);
}
