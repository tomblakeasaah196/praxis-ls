/**
 * Where this person stopped in a text, and its table of contents
 * and what they highlighted in it (src/modules/vault/reference/reference.reading.js). Theirs alone, and the
 * same on their phone and at their desk.
 */
import { findWords, reference as rules } from "@shared";
import { tenant, tenantBlob, tenantRange } from "@/lib/api-client";
import type { ReferenceFile, ReferenceScope } from "@/lib/reference-api";
import { readBlob } from "@/lib/pdf-print";
import type { PdfSource } from "@/lib/pdf-source";

export type Chapter = { title: string; page: number; depth: number };
export type FoundOn = { page: number; count: number };
/** A word read on a page of a scan, and its place in ten-thousandths of the page. */
export type ScanWord = { text: string; x: number; y: number; w: number; h: number; line: number };
/** `vault`: a PDF of the Library's Documents. */
export type ReadingItem = { shelf: ReferenceScope | "vault"; id: string };

/** Words this person marked: [page, left, top, width, height] of each line, in ten-thousandths of the page. */
export type Area = [page: number, x: number, y: number, w: number, h: number];
export type Colour = (typeof rules.COLOURS)[number];
export type Highlight = { highlight_id: string; page: number; colour: Colour; words: string; areas: Area[] };

/** A page Praxis AI found for a question. `sentence` is the text's own words, or null when the page is too hard to read to quote. */
export type FoundPage = {
  document_id: string;
  file_id: string;
  page: number;
  scope: ReferenceScope;
  title_en: string | null;
  title_fr: string | null;
  edition: string | null;
  language: "fr" | "en" | "both" | null;
  chapter: string | null;
  sentence: string | null;
  /** No sentence, because it holds figures read on a scan: they are checked on the page. */
  check_figures?: boolean;
  link: string;
  /** The same page, with the sentence looked for on it. */
  shown: string;
};

const at = ({ shelf, id }: ReadingItem) => `/reference/reading/${shelf}/${encodeURIComponent(id)}`;

export const readingApi = {
  open: (item: ReadingItem) => tenant<{ page: number | null; chapters: Chapter[] | null; highlights: Highlight[] }>(at(item)),
  stop: (item: ReadingItem, page: number) => tenant(at(item), { method: "PUT", body: { page } }),
  highlight: (item: ReadingItem, h: Highlight, replaces: string[]) => tenant(`${at(item)}/highlights`, { method: "POST", body: { ...h, replaces } }),
  recolour: (id: string, colour: Colour) => tenant(`/reference/reading/highlights/${id}`, { method: "PATCH", body: { colour } }),
  /** The pages of Learning that answer a question, best first. `within`: the text being read, asked first. */
  ask: async (question: string, within: string | null) =>
    (await tenant<{ pages: FoundPage[] }>("/reference/ask", { method: "POST", body: within ? { question, within } : { question } })).pages,
  unhighlight: (id: string) => tenant(`/reference/reading/highlights/${id}`, { method: "DELETE" }),
  find: async (scope: ReferenceScope, fileId: string, q: string, signal: AbortSignal) =>
    (await tenant<{ pages: FoundOn[] }>(`/reference/${scope}/files/${fileId}/find?q=${encodeURIComponent(q.slice(0, findWords.MAX_QUERY))}`, { signal })).pages,
  /** The words of the pages that are pictures, one page at a time, each asked for once. Null: the page has its own, or is not read yet. */
  scanWords: (scope: ReferenceScope, fileId: string) => {
    const known = new Map<number, readonly ScanWord[]>();
    return async (page: number) => {
      const had = known.get(page);
      if (had) return had;
      const { words } = await tenant<{ words: ScanWord[] | null }>(`/reference/${scope}/files/${fileId}/pages/${page}/words`);
      if (words) known.set(page, words);
      return words;
    };
  },
  /** A Learning file, read a few pages at a time. */
  pieces: (scope: ReferenceScope, f: Pick<ReferenceFile, "file_id" | "bytes">): PdfSource => ({
    kind: "pieces",
    bytes: f.bytes,
    read: (from, to, signal) => tenantRange(`/reference/${scope}/files/${f.file_id}`, from, to, signal),
    map: async (signal) => {
      const blob = await tenantBlob(`/reference/${scope}/files/${f.file_id}/map`, signal);
      return blob.size ? new Uint8Array(await readBlob(blob)) : null;
    },
  }),
};
