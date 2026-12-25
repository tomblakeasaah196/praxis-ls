/**
 * My Notes (migration 15820). Server: src/modules/dashboard/notes.
 *
 * Every address here is the reader's own notebook: there is no way to name
 * another person, and it is the same notebook in LIVE and in TEST.
 */
import type { NoteDoc, NoteStarredLine } from "@shared";
import { tenant } from "@/lib/api-client";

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
  is_starred: boolean;
  rev: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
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
export const saveNote = (id: string, body: { title: string; doc: NoteDoc; base_rev: number }) =>
  tenant<NoteRow>(at(id), { method: "PUT", body });

export const starNote = (id: string, starred: boolean) => tenant<NoteRow>(`${at(id)}/star`, { method: "PUT", body: { starred } });
export const removeNote = (id: string) => tenant<NoteRow>(at(id), { method: "DELETE" });
export const restoreNote = (id: string) => tenant<NoteRow>(`${at(id)}/restore`, { method: "POST" });
export const eraseNote = (id: string) => tenant<null>(`${at(id)}/for-good`, { method: "DELETE" });
