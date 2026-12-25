/**
 * My Notes (migrations 15820 and 15830). Server: src/modules/dashboard/notes.
 *
 * Every address here is the reader's own notebook: there is no way to name
 * another person, and it is the same notebook in LIVE and in TEST.
 */
import type { NoteDoc, NoteLink, NoteStarredLine, workspaceTask } from "@shared";
import { tenant, tenantBlob } from "@/lib/api-client";

/** A row of the list. */
export type NoteRow = {
  note_id: string;
  /** The title, or the first line when it has none. */
  label: string;
  snippet: string;
  is_starred: boolean;
  starred_count: number;
  todo_total: number;
  todo_done: number;
  /** When it rings, or when it last rang. */
  remind_at: string | null;
  rev: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type NotesPage = { notes: NoteRow[]; starred: NoteRow[]; next: string | null };

export type Note = {
  note_id: string;
  title: string;
  doc: NoteDoc;
  links: NoteLink[];
  is_starred: boolean;
  remind_at: string | null;
  /** What was typed before Tidy Up is still kept; `kept` once the person said they keep the tidied words. */
  tidy: { at: string; kept: boolean } | null;
  rev: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/** What the person has around them: the record on screen, the meeting they are in, and what they wrote about each. */
export type Around = {
  record: (NoteLink & { notes: NoteRow[] }) | null;
  meeting: (NoteLink & { start_at: string; end_at: string; location: string | null; people: string[]; notes: NoteRow[] }) | null;
};
export type NoteTask = {
  task_id: string;
  title: string;
  status: (typeof workspaceTask.STATUSES)[number];
  due_at: string | null;
  assignee_name: string | null;
};

export type StarredNote = { note_id: string; label: string; updated_at: string; starred_lines: NoteStarredLine[] };

const at = (id: string) => `/my-notes/${encodeURIComponent(id)}`;

export function listMyNotes(p: { q?: string; view?: "notes" | "trash"; before?: string | null }): Promise<NotesPage> {
  const qs = new URLSearchParams();
  if (p.q) qs.set("q", p.q);
  if (p.view === "trash") qs.set("view", "trash");
  if (p.before) qs.set("before", p.before);
  const s = qs.toString();
  return tenant<NotesPage>(`/my-notes${s ? `?${s}` : ""}`);
}

export const starredLines = () => tenant<StarredNote[]>("/my-notes/starred-lines");
export const getNote = (id: string) => tenant<Note>(at(id));

/**
 * Not through the outbox: a queued write keeps a copy of its body, and the
 * server would keep its answer for two days to recognise the replay. The id is
 * made on this device and the save names the version it was written on, so
 * asking twice is safe without either.
 */
export const saveNote = (id: string, body: { title: string; doc: NoteDoc; links: NoteLink[]; base_rev: number }) =>
  tenant<NoteRow>(at(id), { method: "PUT", body });

export const starNote = (id: string, starred: boolean) => tenant<NoteRow>(`${at(id)}/star`, { method: "PUT", body: { starred } });
export const removeNote = (id: string) => tenant<NoteRow>(at(id), { method: "DELETE" });
export const restoreNote = (id: string) => tenant<NoteRow>(`${at(id)}/restore`, { method: "POST" });
export const eraseNote = (id: string) => tenant<null>(`${at(id)}/for-good`, { method: "DELETE" });

export const around = (ref: string | null) => tenant<Around>(`/my-notes/around${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`);
export const noteTasks = (id: string) => tenant<NoteTask[]>(`${at(id)}/tasks`);
/** `when`: a moment, or a date and time on the company's clock ("2026-12-28T08:00"). Null takes it off. */
export const remindMe = (id: string, when: string | null) => tenant<NoteRow>(`${at(id)}/reminder`, { method: "PUT", body: { remind_at: when } });
export const notePdf = (id: string, lang: "en" | "fr") => tenantBlob(`${at(id)}/pdf?lang=${lang}`);
export const tidyNote = (id: string, rev: number) => tenant<{ changed: boolean; note: Note }>(`${at(id)}/tidy`, { method: "POST", body: { base_rev: rev } });
export const keepTidied = (id: string) => tenant<null>(`${at(id)}/tidy/keep`, { method: "POST" });
/** `copy_id`: what was written after the tidy, kept as a second note. */
export const undoTidy = (id: string) => tenant<{ copy_id: string | null; note: Note }>(`${at(id)}/tidy/undo`, { method: "POST" });
export const transcribe = (audio: string) => tenant<{ text: string }>("/my-notes/transcribe", { method: "POST", body: { audio_data_url: audio } });
