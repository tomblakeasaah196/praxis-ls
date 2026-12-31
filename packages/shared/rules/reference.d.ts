/** The Learning library: official texts, ours and each company's own. See reference.js. */
export type ReferenceLanguage = "fr" | "en" | "both";
export type ReferenceRight = "official" | "permission";
export type ReferenceScope = "included" | "own";
/** `scan`: the pages are pictures, with no words until they are read (see `ReferenceScan`). */
export type ReferenceWords = "reading" | "ready" | "scan" | "locked" | "failed";
/** The reading of the pages that are pictures, in the background, so they can be searched. */
export type ReferenceScan = {
  state: "reading" | "ready" | "skipped" | "failed";
  total: number;
  done: number;
  /** Pages where a search may miss words. */
  hard: number;
  /** From the pages left and what one takes now; null until the first is done. */
  left_ms: number | null;
};
export type ReferenceMissing =
  | "label" | "text_date" | "file" | "reading" | "locked" | "language" | "source" | "right" | "permission" | "both_alone" | "twice";

export type ReferenceFile = {
  file_id: string;
  live: boolean;
  file_name: string;
  bytes: number;
  pages: number | null;
  language: ReferenceLanguage | null;
  language_found: ReferenceLanguage | null;
  source_name: string | null;
  source_url: string | null;
  right_to_share: ReferenceRight | null;
  permission_note: string | null;
  words_state: ReferenceWords;
  /** Null when no page of it is a picture. */
  scan: ReferenceScan | null;
};
export type ReferenceEdition = {
  edition_id: string;
  label: string | null;
  text_date: string | null;
  state: "draft" | "published" | "replaced";
  published_at: string | null;
  replaced_at: string | null;
  files: ReferenceFile[];
};
export type ReferenceDocument = {
  document_id: string;
  scope: ReferenceScope;
  title_en: string | null;
  title_fr: string | null;
  topic: string;
  region: string;
  /** The edition readers see, or null when none is published. */
  edition: ReferenceEdition | null;
  /** Being prepared. Only for whoever may add documents. */
  draft: ReferenceEdition | null;
  earlier: ReferenceEdition[];
  /** The Library document it was started from, until it is published. Editors only. */
  moved_from_doc_id?: string;
  removed_at?: string | null;
  removed_by_name?: string | null;
  /** Whether this reader may change, replace or remove it: the company's own only. */
  can_change?: boolean;
};

type Words = { en: string; fr: string };
export const TOPICS: readonly ({ key: string } & Words)[];
export const BLOCS: readonly ({ code: string } & Words)[];
export const LANGUAGES: readonly ReferenceLanguage[];
export const RIGHTS: readonly ReferenceRight[];
export const MAX_BYTES: number;
/** The colours of a highlight, and the most words and lines one may have. */
export const COLOURS: readonly ["yellow", "green", "blue", "pink"];
export const HIGHLIGHT_WORDS: number;
export const HIGHLIGHT_AREAS: number;
export function topicName(key: string, lang: string): string;
export function regionName(code: string, lang: string): string;

export function isRegion(code: string): boolean;
export function missing(edition: Pick<ReferenceEdition, "label" | "text_date" | "files">, options?: { ours?: boolean }): ReferenceMissing[];
export function languagesOf(files: readonly ReferenceFile[] | null | undefined): ("fr" | "en")[];
export function fileFor(files: readonly ReferenceFile[] | null | undefined, lang: string): ReferenceFile | null;
export function pageLink(at: { document_id: string; file_id: string; page: number; words?: string | null }): string;
export function mayMove(row: {
  content_type?: string | null; category?: string | null; remove_kind?: string | null; doc_type?: string | null; status?: string | null;
  ref_id?: string | null; dossier_id?: string | null; client_ref?: string | null; supplier_ref?: string | null; subject_employee?: string | null;
  corporate_entity_id?: string | null; signed?: boolean; legal_record?: string | null; replaced?: boolean; trashed_at?: string | null;
}): boolean;
