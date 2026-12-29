/**
 * The Learning page's own words (doc/DOCUMENT_LIBRARY.md §12). What a
 * document still needs is worked out by the server; here is how it is said.
 */
import type { ReferenceDocument, ReferenceEdition, ReferenceFile, ReferenceLanguage, ReferenceMissing } from "@/lib/api";
import type { Tone } from "@/components/ui";

export const LANGUAGE_LABEL: Record<ReferenceLanguage, string> = { fr: "French", en: "English", both: "Both in This File" };

export const NEEDS: Record<ReferenceMissing, string> = {
  label: "Its edition",
  text_date: "The date of the text",
  file: "A PDF file",
  reading: "The words of a file, which are still being read",
  locked: "A copy of the file that opens without a password",
  language: "The language of each file",
  source: "Where each file comes from",
  right: "Our right to share each file",
  permission: "Who gave the written permission",
  both_alone: "One file only, as the first one holds both languages",
  twice: "A different language for each file",
};

export const WORDS: Record<ReferenceFile["words_state"], { label: string; tone: Tone }> = {
  reading: { label: "Reading Its Words", tone: "info" },
  ready: { label: "Words Read", tone: "ok" },
  scan: { label: "Scan", tone: "warn" },
  locked: { label: "Needs a Password", tone: "bad" },
  failed: { label: "Words Not Read", tone: "bad" },
};
/** A scan while its pages are read. */
export const MAKING_SEARCHABLE: { label: string; tone: Tone } = { label: "Making It Searchable", tone: "info" };

export type ReferenceState = "published" | "changes" | "draft";
export const STATES: Record<ReferenceState, { label: string; tone: Tone }> = {
  published: { label: "Published", tone: "ok" },
  changes: { label: "Changes Not Published", tone: "warn" },
  draft: { label: "Draft", tone: "info" },
};

export const nameOf = (d: Pick<ReferenceDocument, "title_en" | "title_fr">) => d.title_en || d.title_fr || "";

/** A bare year reads as "2019 Edition"; anything else is written as it was typed. */
export const editionName = (e: Pick<ReferenceEdition, "label"> | null) => (e?.label ? (/^\d{4}$/.test(e.label) ? `${e.label} Edition` : e.label) : "");

/** The edition being worked on: the next one, else the one people read. */
export const working = (d: ReferenceDocument) => d.draft || d.edition;

export const stateOf = (d: ReferenceDocument): ReferenceState => {
  if (!d.edition) return "draft";
  return d.draft || d.edition.files.some((f) => !f.live) ? "changes" : "published";
};

/** Publish has something to do: a draft, or a file that waits. */
export const publishable = (d: ReferenceDocument) => stateOf(d) !== "published";

export function languagesOf(files: Pick<ReferenceFile, "language">[]): string {
  const has = (l: ReferenceLanguage) => files.some((f) => f.language === l || f.language === "both");
  if (has("fr") && has("en")) return "French, English";
  return has("fr") ? "French Only" : has("en") ? "English Only" : "";
}

export function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
