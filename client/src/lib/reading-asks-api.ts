/**
 * Ask to Read (doc/DOCUMENT_LIBRARY.md §12): a manager asks people to read a text
 * of Learning, or some of its pages, by a date; each marks it as read, and the
 * manager sees who has. Who may ask whom is the server's.
 */
import { tenant } from "@/lib/api-client";
import { todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { ReferenceScope } from "@/lib/reference-api";

type Pages = { file_id: string | null; page_from: number | null; page_to: number | null };
/** Something this person was asked to read and has not marked as read. */
export type ToRead = Pages & {
  request_id: string;
  scope: ReferenceScope;
  document_id: string;
  due_on: string;
  note: string | null;
  /** A new edition replaced the one they had to read. */
  again: boolean;
  asked_by_name: string | null;
};
/** An ask as whoever made it sees it. */
export type Asked = ToRead & {
  title_en: string | null;
  title_fr: string | null;
  created_at: string;
  /** Asked again since, for a new edition. */
  replaced_at: string | null;
  /** Those still to read it first. */
  people: { user_id: string; name: string; read_at: string | null }[];
};
/** One ask, for whoever followed a link to it. */
export type OneAsk = Pages & Pick<ToRead, "request_id" | "scope" | "document_id"> & { asked: boolean; read_at: string | null; over: boolean; manages: boolean };
export type Askable = {
  /** Anybody in the company, rather than their own team. */
  all: boolean;
  people: { user_id: string; name: string; job_title: string | null; department: string | null }[];
  departments: { scope_id: string; name: string; user_ids: string[]; no_login: number }[];
  /** People with no login: nobody can ask them. */
  no_login: number;
};
export type AskWish = {
  scope: ReferenceScope;
  document_id: string;
  user_ids: string[];
  due_on: string;
  note?: string;
  file_id?: string;
  page_from?: number;
  page_to?: number;
};

const at = "/reference/asks";

export const readingAsksApi = {
  people: () => tenant<Askable>(`${at}/people`),
  toRead: () => tenant<ToRead[]>(`${at}/to-read`),
  asked: (about?: { scope: ReferenceScope; document_id: string }) => tenant<Asked[]>(about ? `${at}?scope=${about.scope}&document_id=${about.document_id}` : at),
  ask: (wish: AskWish) => tenant<{ request_id: string; asked: number; already: number }>(at, { method: "POST", body: wish }),
  open: (id: string) => tenant<OneAsk>(`${at}/${encodeURIComponent(id)}`),
  read: (id: string) => tenant(`${at}/${encodeURIComponent(id)}/read`, { method: "POST" }),
  stop: (id: string) => tenant(`${at}/${encodeURIComponent(id)}/stop`, { method: "POST" }),
  /** How many people had to read one of the company's own. */
  count: (documentId: string) => tenant<{ people: number }>(`/reference/own/${documentId}/asked`),
};

/** "Page 12", "Pages 12 to 15"; nothing for the whole text. */
export function pagesWords({ page_from: from, page_to: to }: Pick<Pages, "page_from" | "page_to">): string {
  if (!from) return "";
  return to && to !== from ? tv("Pages {{from}} to {{to}}", { from, to }) : tv("Page {{n}}", { n: from });
}

/** A week to read it, unless they say otherwise. */
export function nextWeek(): string {
  const d = new Date(`${todayISO()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}

export const wholeText = () => tr("The Whole Text");
