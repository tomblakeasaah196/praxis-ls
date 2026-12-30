/**
 * The Documents library (Library · Documents, doc/DOCUMENT_LIBRARY.md).
 *
 * The server lists only what the reader may open and names each row from its
 * record; this module is its client: the tiles, the type list, a file's
 * versions, and the guided upload, which files a document through the record
 * it belongs to when it has one.
 *
 * A file that belongs to a corporate entity, a client, a supplier or an
 * employee goes on that record's own register (entity_document,
 * client_document, supplier_document, employee_document), with that register's
 * type, number and expiry, so the renewal reminders that already read those
 * registers read it too. The bytes go to the vault through the upload engine
 * and the register row points at them. Anything else is filed on the library
 * itself, with a title, an area, tags and an expiry of its own.
 */
import { tenant, uploadFile } from "@/lib/api-client";
import { localName, trc } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import * as md from "@/lib/masterdata-api";
import * as hr from "@/lib/hr-api";

export const AREAS = ["finance", "sales", "operations", "procurement", "hr", "company"] as const;
export type Area = (typeof AREAS)[number];

/** One row of the library, as `GET /documents` answers it. */
export type LibraryRow = {
  doc_id: string;
  name: string;
  type_label: string | null;
  /** The French of a type from the company's own Document Type list. */
  type_label_fr?: string | null;
  number: string | null;
  party: string | null;
  belongs_to: string | null;
  /** In the Library Trash (DOC-15): when, by whom, from which kind of record, and the whole days left. */
  trashed_at?: string | null;
  trashed_by_name?: string | null;
  trash_kind?: RemoveKind | null;
  /** Which record holds this file, for Remove (document_vault.trash.js KINDS). */
  remove_kind?: RemoveKind | null;
  /** Whether this reader may remove it (and so restore it): the server's own
   *  answer, so Remove is offered only where it will work (Library audit X-03). */
  removable?: boolean;
  /** A record the law asks to keep: the Remove confirm says so (10/12/2026). */
  legal_record?: "accounting" | "payroll" | "employment" | "signed" | null;
  trash_days_left?: number | null;
  area: Area | null;
  area_label: string | null;
  area_label_fr: string | null;
  category: "business" | "mail";
  status: string;
  version_no: number | null;
  created_at: string;
  uploaded_by_name: string | null;
  file_name: string | null;
  original_name: string | null;
  mail_subject: string | null;
  extension: string;
  content_type: string;
  download_name: string;
  /** The heavy PDF this lighter copy was made from is kept until then; null once it is gone, or never was. */
  original_until?: string | null;
  original_bytes?: string | number | null;
  record_url: string | null;
  title: string | null;
  tags: string[] | null;
  expires_on: string | null;
  /** The expiry the library shows: the file's own, or its register's. */
  expires: string | null;
  uploaded_by: string | null;
  signed: boolean;
  /** `<prefix>:<record id>`: the record this file is about. */
  entity_ref: string | null;
  doc_type: string | null;
  doc_type_ref_id: string | null;
  dossier_id: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

export type LibraryTiles = {
  all: number;
  this_month: number;
  pending: number;
  signed: number;
  expiring: number;
  expired: number;
};

/** One line of the activity log, as `/documents/activity` answers it. */
export type ActivityAction = "OPENED" | "DOWNLOADED" | "UPLOADED" | "NEW_VERSION" | "ARCHIVED";
export type ActivityRow = {
  activity_id: string;
  doc_id: string;
  user_id: string | null;
  user_name: string | null;
  action: ActivityAction;
  created_at: string;
  doc_name?: string | null;
  /** What the document's name is made of (rowName). */
  doc?: Pick<LibraryRow, "name" | "category" | "type_label" | "type_label_fr" | "doc_type" | "doc_type_ref_id" | "number" | "party"> | null;
};
/** A document's status, in the word its filter uses: one waiting is "to check" in French, not "waiting". */
export const statusWord = (status: string): string =>
  status.toUpperCase() === "PENDING" ? trc("Pending", "document") : status;

export const ACTIVITY_LABEL: Record<ActivityAction, string> = {
  OPENED: "Opened",
  DOWNLOADED: "Downloaded",
  UPLOADED: "Uploaded",
  NEW_VERSION: "New Version",
  ARCHIVED: "Archived",
};

/** Within this many days of its expiry a file is Expiring Soon (the server's own). */
export const EXPIRING_DAYS = 60;

/** Where a file's expiry stands today: expired, expiring soon, or neither. */
export function expiryState(expires: string | null | undefined, today = new Date()): "expired" | "soon" | null {
  if (!expires) return null;
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const on = String(expires).slice(0, 10);
  if (on < day) return "expired";
  const limit = new Date(today);
  limit.setDate(limit.getDate() + EXPIRING_DAYS);
  const last = `${limit.getFullYear()}-${String(limit.getMonth() + 1).padStart(2, "0")}-${String(limit.getDate()).padStart(2, "0")}`;
  return on <= last ? "soon" : null;
}
export type LibraryType = { code: string; label: string; label_fr: string | null };
export type LibraryVersion = {
  doc_id: string;
  version_no: number;
  created_at: string;
  original_name: string | null;
  status: string;
  uploaded_by_name: string | null;
};

export const libraryTiles = (tab: "documents" | "mail") =>
  tenant<LibraryTiles>(`/documents/tiles?tab=${tab}`);
export const libraryTypes = () => tenant<LibraryType[]>("/documents/types");
export const documentVersions = (id: string) =>
  tenant<LibraryVersion[]>(`/documents/${encodeURIComponent(id)}/versions`);
/** What a Remove answered: which documents went to the Trash and which did not, with why. */
/** What a removed document was: a paper on a record, or a file of the Library alone. */
export type RemoveKind = "client" | "supplier" | "entity" | "employee" | "library";

/** The modules whose `delete` removes their own papers, then the vault's for any file (areas.ts SECTION_NEEDS). */
export const REMOVE_MODULES = ["MOD-03", "MOD-04", "MOD-01", "MOD-12", "MOD-64"] as const;

/** Whether to offer Remove on a row: the server's answer, else whether the reader may remove anything. */
export const removableRow = (r: Pick<LibraryRow, "removable">, canRemoveAny: boolean): boolean =>
  typeof r.removable === "boolean" ? r.removable : canRemoveAny;

export type RemoveResult = {
  removed: { id: string; kind: RemoveKind }[];
  refused: { id: string; code: string; message: string }[];
};
/** Send one or several documents to the Library Trash, each on its own (10/12/2026). */
export const removeDocuments = (ids: string[]) =>
  tenant<RemoveResult>("/documents/remove", { method: "POST", body: { ids } });
/** Put a document in the Trash back: on its client or supplier, or in the Library (DOC-15). */
export const restoreDocument = (id: string) =>
  tenant(`/documents/${encodeURIComponent(id)}/restore`, { method: "POST" });
/** Delete a document in the Trash for good: its file and its row (DOC-15, Full on the vault). */
export const deleteDocumentForGood = (id: string) =>
  tenant(`/documents/${encodeURIComponent(id)}/forever`, { method: "DELETE" });

/** What a document belongs to, when it is filed through a record. */
export type BelongsKind = "none" | "entity" | "client" | "supplier" | "employee" | "dossier";

/** The grant each register's write asks for, so the form offers only what saves. */
export const BELONGS_MODULE: Record<Exclude<BelongsKind, "none">, string> = {
  entity: "MOD-01",
  client: "MOD-03",
  supplier: "MOD-04",
  employee: "MOD-12",
  dossier: "MOD-29",
};

export type UploadFiling = {
  belongs: BelongsKind;
  /** The record's id: entity, client, supplier, employee or operations file. */
  belongsId: string | null;
  /** A register's own type (party, entity or staff document type), or the
   *  library's Document Type (dictionary) for a file with no register. */
  typeId: string | null;
  title: string;
  number: string;
  expiresOn: string;
  area: Area | "";
  tags: string;
  /** Upload New Version: the file this one replaces. */
  replacesId: string | null;
};

type Ctx = { onProgress: (percent: number) => void; signal: AbortSignal };
type Uploaded = { doc_id: string };

const vaultUpload = (file: File, fields: Record<string, unknown>, ctx: Ctx) =>
  uploadFile<Uploaded>("/tenant/documents", file, { fields, onProgress: ctx.onProgress, signal: ctx.signal });

const orNull = (v: string) => (v.trim() ? v.trim() : null);

/**
 * File one document. Returns the vault id of the stored file.
 *
 * A register row is created first and the file names it (`<table>:<id>`), as
 * every register screen does; if linking the file then fails, the vault's
 * attachment outbox still knows which row the file was for and links it.
 */
export async function fileDocument(file: File, f: UploadFiling, ctx: Ctx): Promise<Uploaded> {
  const name = file.name;
  if (f.replacesId) {
    return vaultUpload(file, { replaces_doc_id: f.replacesId, original_name: name, title: orNull(f.title) }, ctx);
  }
  const register = {
    document_type_id: f.typeId || undefined,
    document_number: orNull(f.number),
    expires_on: orNull(f.expiresOn),
  };
  switch (f.belongs) {
    case "entity": {
      const row = await md.addEntityChild<md.EntityDocument>(f.belongsId as string, "documents", {
        ...register,
        title: orNull(f.title),
      });
      const up = await vaultUpload(file, { doc_type: "ENTITY_DOCUMENT", entity_ref: `entity_document:${row.document_id}`, original_name: name }, ctx);
      await md.updateEntityChild(f.belongsId as string, "documents", row.document_id, { vault_id: up.doc_id });
      return up;
    }
    case "client":
    case "supplier": {
      const kind = f.belongs;
      const row = await md.documents.create(kind, f.belongsId as string, register);
      const table = kind === "client" ? "client_document" : "supplier_document";
      const up = await vaultUpload(
        file,
        { doc_type: kind === "client" ? "CLIENT_DOCUMENT" : "SUPPLIER_DOCUMENT", entity_ref: `${table}:${row.document_id}`, original_name: name },
        ctx,
      );
      await md.documents.update(kind, f.belongsId as string, row.document_id, { vault_id: up.doc_id });
      return up;
    }
    case "employee": {
      // The staff file names its scans after the person (`employee:<id>`), so
      // the file goes first and the register row carries its id.
      const up = await vaultUpload(file, { doc_type: "EMPLOYEE_DOCUMENT", entity_ref: `employee:${f.belongsId}`, original_name: name }, ctx);
      await hr.addEmployeeDocument(f.belongsId as string, { ...register, title: orNull(f.title), vault_id: up.doc_id });
      return up;
    }
    default:
      return vaultUpload(
        file,
        {
          original_name: name,
          title: orNull(f.title),
          area: f.area || undefined,
          tags: orNull(f.tags),
          expires_on: orNull(f.expiresOn),
          doc_type_ref_id: f.typeId || undefined,
          dossier_id: f.belongs === "dossier" ? f.belongsId : undefined,
          entity_ref: f.belongs === "dossier" ? `dossier:${f.belongsId}` : undefined,
        },
        ctx,
      );
  }
}

type Typed = Pick<LibraryRow, "type_label"> & Partial<Pick<LibraryRow, "type_label_fr" | "doc_type" | "doc_type_ref_id">>;

/** A paper of a client, a supplier, an entity or an employee: its type is from a list the company can add to. */
const REGISTER_PAPER = /^((CLIENT|SUPPLIER|ENTITY|EMPLOYEE)_DOCUMENT$|EMP_)/;

/**
 * What kind of document it is, in the reader's language. A type the company
 * named keeps the name it was given, or the French it was given with it.
 */
export function typeName(r: Typed): string {
  const label = r.type_label || "";
  if (r.type_label_fr) return localName(label, r.type_label_fr);
  const paper = documentTypeName(label);
  if (paper !== label || REGISTER_PAPER.test(r.doc_type || "")) return paper;
  return label && trc(label, "document");
}

/**
 * What a row is called on screen: its name, else its file's. The server starts
 * the name of a document with its type ("Bill of Lading SBX-2026-0001").
 */
export function rowName(
  r: Pick<LibraryRow, "name"> & Partial<Typed & Pick<LibraryRow, "original_name" | "file_name" | "category" | "number" | "party">>,
  fallback: string,
): string {
  const type = r.type_label;
  if (r.name && type && r.category !== "mail" && (r.number || r.party) && r.name.startsWith(type))
    return typeName({ ...r, type_label: type }) + r.name.slice(type.length);
  return r.name || r.original_name || r.file_name || fallback;
}
