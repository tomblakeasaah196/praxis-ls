/**
 * The document View page's two reads (`/document-templates/:docType/:id/...`).
 *
 *   view  what goes beside the document: status, facts, the file name, who
 *         has signed, and its history. Facts arrive as stable keys and raw
 *         values; the page labels and formats them (day-first dates).
 *   pdf   the document as it prints, the same render as Download, kept
 *         nowhere on the server.
 */
import { type RecordKind } from "@shared";
import { tenant, tenantBlob } from "@/lib/api-client";

export type DocLang = "fr" | "en";

export type DocFact = {
  key: string;
  value: unknown;
  kind: "text" | "date" | "money" | "percent" | "enum" | "km" | "range";
  currency?: string;
  /** What the record itself calls it, when that depends on the record: a file's
   *  own field is "Vessel" by sea and "Flight No" by air. */
  label?: { en?: string | null; fr?: string | null } | null;
};

export type DocHistoryItem = {
  at: string | null;
  /** `returned`: the mail server sent the email back, and this is the day it said so. */
  kind: "signed" | "sign_link" | "emailed" | "returned";
  who: string | null;
  side?: "person" | "company";
  /** Signed on paper and recorded by HR, not signed in Praxis. */
  paper?: boolean;
  /** An email: SENT, FAILED, or SUPPRESSED (TEST sends none). A signing link: where its signer stands. */
  status?: string;
  /** What became of the email that carried a signing link. */
  email_status?: string | null;
  subject?: string | null;
};

/** One side's signature: in Praxis, or on paper as HR recorded it (name and date may be missing). */
export type DocSide = { name: string | null; at: string | null; paper: boolean };

export type DocSigning = {
  company: DocSide | null;
  person: DocSide | null;
  email: string | null;
  /** Why Send for Signature cannot go yet; null when it can. */
  blocked: null | "NOT_ISSUED" | "COMPANY_FIRST" | "NO_EMAIL" | "SIGNED";
};

/**
 * OPEN      still under way: a trip, a repair, goods not checked yet.
 * WAITING   sent, and not decided yet.
 * UNSENT    made before this kind of paper was approved: nobody was ever asked.
 */
export type PaperApproval = {
  state: "OPEN" | "WAITING" | "REFUSED" | "APPROVED" | "UNSENT";
  by?: string | null;
  at?: string | null;
  note?: string | null;
  /** False: what it records has no effect until it is approved, and it is corrected and sent again where it is kept. */
  counts?: boolean;
  /** Refused for good: a new one is written instead. */
  final?: boolean;
  /** While it waits: whose turn it is, and whether the reader may answer it. */
  approval_task_id?: string;
  /** What a yes is called at this step. The server refuses the other word. */
  decision?: "validate" | "approve";
  on_record?: boolean;
  waits_for?: string | null;
  may_decide?: boolean;
  can_override?: boolean;
};

export type DocView = {
  doc_type: string;
  record_id: string;
  ref: string;
  /** The record it is the page of, for `<RecordDetails>`. Null when it has none of its own, a statement or a delivery summary. */
  record?: { kind: RecordKind; id: string } | null;
  title: { fr?: string; en?: string };
  number: string | null;
  status: string | null;
  /** Not issued yet: a payslip of a payroll nobody validated, a paper with no number. */
  draft?: boolean;
  /** Why it may not be emailed as it stands, in the server's own sentence. */
  unsendable?: string | null;
  language: string;
  /** The paper has a language of its own (a contract, a quotation, an account opening) and prints in it, whatever is picked. */
  language_fixed: boolean;
  party: string | null;
  facts: DocFact[];
  filename: string;
  signed_copy_id: string | null;
  /** Approved, and nobody has signed it for the company yet. */
  to_sign?: boolean;
  /** A signing request names the reader, and everybody before them has signed. */
  your_turn_to_sign?: boolean;
  /** The paper of something that has already happened: where its approval stands. Null when nobody has to approve it. */
  approval?: PaperApproval | null;
  module_key: string;
  /** The other modules whose people have this paper too, e.g. Sales with a deposit invoice. */
  also_module_keys?: string[];
  signing: DocSigning | null;
  history: DocHistoryItem[];
};

const q = (lang: DocLang | null) => (lang ? `?language=${lang}` : "");

export const getDocumentView = (docType: string, id: string, lang: DocLang | null) =>
  tenant<DocView>(`/document-templates/${encodeURIComponent(docType)}/${encodeURIComponent(id)}/view${q(lang)}`);

/** Sends a paper to its approver: one that was refused, or that nobody was ever asked about. */
export const askPaperApproval = (docType: string, id: string) =>
  tenant<PaperApproval>(`/document-templates/${encodeURIComponent(docType)}/${encodeURIComponent(id)}/ask-approval`, { method: "POST" });

export const fetchDocumentPdf = (docType: string, id: string, lang: DocLang | null, signal?: AbortSignal) =>
  tenantBlob(`/document-templates/${encodeURIComponent(docType)}/${encodeURIComponent(id)}/pdf${q(lang)}`, signal);
