/**
 * Where this person stopped in a text, and its table of contents
 * (src/modules/vault/reference/reference.reading.js). Theirs alone, and the
 * same on their phone and at their desk.
 */
import { findWords } from "@shared";
import { tenant, tenantBlob, tenantRange } from "@/lib/api-client";
import type { ReferenceFile, ReferenceScope } from "@/lib/reference-api";
import { readBlob } from "@/lib/pdf-print";
import type { PdfSource } from "@/lib/pdf-source";

export type Chapter = { title: string; page: number; depth: number };
export type FoundOn = { page: number; count: number };
/** `vault`: a PDF of the Library's Documents. */
export type ReadingItem = { shelf: ReferenceScope | "vault"; id: string };

const at = ({ shelf, id }: ReadingItem) => `/reference/reading/${shelf}/${encodeURIComponent(id)}`;

export const readingApi = {
  open: (item: ReadingItem) => tenant<{ page: number | null; chapters: Chapter[] | null }>(at(item)),
  stop: (item: ReadingItem, page: number) => tenant(at(item), { method: "PUT", body: { page } }),
  find: async (scope: ReferenceScope, fileId: string, q: string, signal: AbortSignal) =>
    (await tenant<{ pages: FoundOn[] }>(`/reference/${scope}/files/${fileId}/find?q=${encodeURIComponent(q.slice(0, findWords.MAX_QUERY))}`, { signal })).pages,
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
