/**
 * The Learning library (doc/DOCUMENT_LIBRARY.md §12): official texts everyone
 * in the company reads. `included` are the same for every company and only
 * read here; `own` are the company's, added and changed by whoever may upload
 * to the Library. The rules (topics, regions, what Publish waits for) are
 * @praxis/shared's, and the server applies the same ones.
 */
import { reference as rules } from "@shared";
import { ApiError, isNetworkError, tenant, tenantBlob, tenantDownload, apiWithProgress } from "@/lib/api-client";
import { localName, screenLang, tr, tv } from "@/lib/i18n";
import { countryName } from "@/lib/names";
import type { ReferenceDocument, ReferenceEdition, ReferenceFile, ReferenceLanguage, ReferenceScope } from "@shared";

export type { ReferenceDocument, ReferenceEdition, ReferenceFile, ReferenceLanguage, ReferenceMissing, ReferenceScope } from "@shared";
export type RemovedReference = ReferenceDocument & { days_left: number };
export type ReferenceDetails = Pick<ReferenceDocument, "title_en" | "title_fr" | "topic" | "region">;
export type ReferenceShelf = {
  documents: ReferenceDocument[];
  /** The included ones could not be read just now; the company's own are here. */
  incomplete?: boolean;
  /** There is somebody this person may ask to read (Ask to Read). */
  may_ask?: boolean;
};

const at = "/reference";
const post = (path: string, body?: unknown) => tenant<ReferenceDocument>(`${at}${path}`, { method: "POST", body });
const patch = (path: string, body: unknown) => tenant<ReferenceDocument>(`${at}${path}`, { method: "PATCH", body });

const PIECE_TRIES = 3;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One piece, sent again when it was lost on the way: the server keeps the last copy of each. */
async function sendPiece(path: string, piece: Blob, signal: AbortSignal, onPercent: (n: number) => void) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await apiWithProgress(`/tenant${path}`, { method: "PUT", body: piece, signal }, onPercent);
    } catch (e) {
      const lost = isNetworkError(e) || (e instanceof ApiError && [502, 503, 504].includes(e.status));
      if (!lost || signal.aborted || attempt >= PIECE_TRIES) throw e;
      await pause(attempt * 1500);
    }
  }
}

export const referenceApi = {
  list: () => tenant<ReferenceShelf>(at),
  get: (scope: ReferenceScope, id: string) => tenant<ReferenceDocument>(`${at}/${scope}/${id}`),
  create: (body: ReferenceDetails) => post("/own", body),
  /** Copy a document of the Library here, as a draft to complete and publish. */
  fromDocument: (docId: string) => post("/own/from-document", { doc_id: docId }),
  change: (id: string, body: Partial<ReferenceDetails>) => patch(`/own/${id}`, body),
  newEdition: (id: string) => post(`/own/${id}/editions`),
  unpublish: (id: string) => post(`/own/${id}/unpublish`),
  changeEdition: (id: string, body: { label?: string | null; text_date?: string | null }) => patch(`/own/editions/${id}`, body),
  dropDraft: (id: string) => tenant<{ deleted?: boolean }>(`${at}/own/editions/${id}`, { method: "DELETE" }),
  /** `askAgainBy`: whoever had to read the edition it replaces is asked to read this one, by that day. */
  publish: (id: string, askAgainBy?: string | null) => post(`/own/editions/${id}/publish`, askAgainBy ? { ask_again_by: askAgainBy } : {}),
  changeFile: (id: string, body: { language?: ReferenceLanguage; source_name?: string | null; source_url?: string | null }) => patch(`/own/files/${id}`, body),
  removeFile: (id: string) => tenant<ReferenceDocument>(`${at}/own/files/${id}`, { method: "DELETE" }),
  readAgain: (id: string) => post(`/own/files/${id}/read`),
  /** Skip the reading of a scan, or have it made searchable after all. */
  setScan: (id: string, on: boolean) => post(`/own/files/${id}/scan`, { on }),
  /** To the Trash, for 30 days. */
  remove: (id: string) => tenant(`${at}/own/${id}`, { method: "DELETE" }),
  removed: () => tenant<RemovedReference[]>(`${at}/own/removed`),
  restore: (id: string) => post(`/own/${id}/restore`),
  deleteForGood: (id: string) => tenant(`${at}/own/${id}/forever`, { method: "DELETE" }),

  /** One PDF into an edition, in pieces, so a long file never rides on one request. */
  async upload(editionId: string, file: File, ctx: { onProgress: (percent: number) => void; signal: AbortSignal }) {
    const up = await tenant<{ upload_id: string; piece_bytes: number; piece_count: number }>(`${at}/own/editions/${editionId}/files`, {
      method: "POST",
      body: { name: file.name, bytes: file.size },
    });
    for (let n = 1; n <= up.piece_count; n += 1) {
      const from = (n - 1) * up.piece_bytes;
      const piece = file.slice(from, Math.min(file.size, from + up.piece_bytes));
      await sendPiece(`${at}/own/uploads/${up.upload_id}/pieces/${n}`, piece, ctx.signal, (p) =>
        ctx.onProgress(Math.min(99, ((from + (piece.size * p) / 100) / file.size) * 100)),
      );
    }
    return post(`/own/uploads/${up.upload_id}/finish`);
  },

  bytes: (scope: ReferenceScope, fileId: string, signal?: AbortSignal) => tenantBlob(`${at}/${scope}/files/${fileId}`, signal),
  download: (d: ReferenceDocument, e: ReferenceEdition, f: ReferenceFile) => tenantDownload(`${at}/${d.scope}/files/${f.file_id}?as=download`, fileName(d, e, f)),
};

/* ── how a document is named ── */

export const nameOf = (d: Pick<ReferenceDocument, "title_en" | "title_fr">): string => localName(d.title_en, d.title_fr) || d.title_en || d.title_fr || "";

/** A bare year is dressed as "2019 Edition"; anything else is the text's own word for itself. */
export const editionName = (e: Pick<ReferenceEdition, "label"> | null | undefined): string =>
  e?.label ? (/^\d{4}$/.test(e.label) ? tv("{{year}} Edition", { year: e.label }) : e.label) : "";

export const topicName = (key: string): string => rules.topicName(key, screenLang());
export const regionName = (code: string): string => rules.BLOCS.find((b) => b.code === code)?.[screenLang()] || countryName(code);

export function languagesWords(files: readonly ReferenceFile[] | undefined): string {
  const has = rules.languagesOf(files);
  if (has.length === 2) return tr("French, English");
  return has[0] === "fr" ? tr("French Only") : has[0] === "en" ? tr("English Only") : "";
}

/** The edition being worked on: the next one, else the one people read. */
export const working = (d: ReferenceDocument): ReferenceEdition | null => d.draft || d.edition;
/** Something waits for Publish: a draft, or a file added to what people read. */
export const waits = (d: ReferenceDocument): boolean => Boolean(d.draft || !d.edition || d.edition.files.some((f) => !f.live));

/** "Customs Code, 2019 (FR).pdf", in the file's own language, as the server names it. */
export function fileName(d: ReferenceDocument, e: ReferenceEdition, f: ReferenceFile): string {
  const title = (f.language === "en" ? d.title_en || d.title_fr : d.title_fr || d.title_en) || "Document";
  const lang = f.language && f.language !== "both" ? ` (${f.language.toUpperCase()})` : "";
  return `${[title, e.label].filter(Boolean).join(", ")}${lang}.pdf`;
}
