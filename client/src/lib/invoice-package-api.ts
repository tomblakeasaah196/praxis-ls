/**
 * The supporting bills of a final invoice, and the package the client is sent
 * (BIL-05, src/modules/finance/invoice_package). `id` is the invoice's.
 */
import type { InvoiceBillChange, InvoiceBillInput, InvoiceBillReasonInput, InvoicePackageSendInput } from "@shared";
import { tenant, tenantBlob, uploadFile } from "@/lib/api-client";
import type { Refusal } from "@/components/refusal-callout";
import type { PendingApproval } from "@/lib/approval-state";
import type { PaperMail, PaperSendDefaults } from "@/lib/operations-api";

/** Where the package stands (invoice_package.rules.js `stageOf`). */
export type PackageStage = "DRAFT" | "WITH_INVOICE" | "TO_APPROVE" | "PENDING" | "REJECTED" | "APPROVED" | "CLOSED";
/** Where a charge stands. Only the first three stop the invoice. */
export type ChargeState = "MISMATCH" | "AMOUNT_MISSING" | "NO_BILL" | "MATCHED" | "EXPLAINED" | "NOT_NEEDED";
/** What opening a document found. */
export type BillFileState = "OK" | "MISSING" | "UNREADABLE" | "PROTECTED" | "UNSUPPORTED";

export type InvoiceBill = {
  doc_id: string;
  dictionary_item_id: string | null;
  file_name: string | null;
  content_type: string | null;
  uploaded_at: string | null;
  uploaded_by_name: string | null;
  source: "SHEET" | "COST" | "FILE" | "UPLOAD";
  /** What Operations wrote beside it on the reconciliation sheet. Never printed by itself. */
  sheet_note: string | null;
  state: "ON_FILE" | "MISSING" | "REMOVED" | "OURS";
  amount: number | null;
  note: string | null;
  included: boolean;
  used_elsewhere: number;
  removable: boolean;
  uploaded_here: boolean;
  charge: { label: string | null; label_en: string | null; label_fr: string | null };
};

export type InvoiceCharge = {
  dictionary_item_id: string;
  label: string | null;
  label_en: string | null;
  label_fr: string | null;
  family: { en: string; fr: string };
  /** The client pays it back: it needs its bills. */
  repaid: boolean;
  line_nos: number[];
  billed: number;
  covered: number | null;
  bills: InvoiceBill[];
  reason: string | null;
  reason_by_name: string | null;
  reason_at: string | null;
  state: ChargeState;
};

export type PackageBlocker =
  | { code: "MISMATCH" | "AMOUNT_MISSING" | "NO_BILL"; dictionary_item_id: string; label: string | null; label_en: string | null; label_fr: string | null; billed: number; covered: number | null }
  | { code: `FILE_${string}`; doc_id: string; file_name: string | null };

export type PackageSend = {
  send_id: string;
  sent_at: string;
  sent_by_name: string | null;
  to: string | null;
  cc: string[];
  language: string | null;
  carried_by: "ATTACHED" | "LINK" | null;
  on_portal: boolean;
  withheld: string | null;
  documents: unknown[] | null;
  has_file: boolean;
};

export type InvoicePackage = {
  invoice: {
    invoice_id: string;
    doc_number: string | null;
    status: string;
    issued: boolean;
    currency: string | null;
    total_ttc: number;
    client_id: string | null;
    client_name: string | null;
    dossier_id: string | null;
    dossier_ref: string | null;
  };
  sheet_status: string | null;
  stage: PackageStage;
  editable: boolean;
  /** Issued before its bills were checked: a difference may be explained in writing. */
  may_explain_difference: boolean;
  approval_note: string | null;
  /** Who sent the bills back, when and why, while they are not sent again. */
  refusal?: Refusal | null;
  /** What the bills wait for on their own. Said by the read alone, not by the answer to a change. */
  approval?: PendingApproval | null;
  submitted_at: string | null;
  charges: InvoiceCharge[];
  /** Documents behind costs this invoice does not bill. */
  others: InvoiceBill[];
  blockers: PackageBlocker[];
  totals: { billed: number; covered: number; documents: number };
  sends: PackageSend[];
  portal: { published_at: string; published_by_name: string | null; items: { doc_id: string }[] } | null;
};

export type PackageCheck = { files: { doc_id: string; state: BillFileState; pages: number | null }[]; blockers: PackageBlocker[] };

/** A document of the file that could be put on a charge. */
export type FileDocument = {
  doc_id: string;
  file_name: string | null;
  kind_en: string | null;
  kind_fr: string | null;
  uploaded_at: string | null;
  uploaded_by_name: string | null;
  content_type: string | null;
};

export type PackageSendDefaults = Omit<PaperSendDefaults, "sign_online"> & {
  stage: PackageStage;
  may_send: boolean;
  why_not: string | null;
  documents: number;
  /** The client reads it on their portal as well. */
  on_portal: boolean;
};

export type PackageMail = Omit<PaperMail, "signing" | "sign_before"> & {
  /** Too heavy to attach: the email carries a private link instead. */
  link: boolean;
  on_portal: boolean;
  portal_failed: boolean;
  documents: number;
  pages: number;
};

const at = (id: string, rest = "") => `/invoice-packages/${id}${rest}`;

export const getInvoicePackage = (id: string) => tenant<InvoicePackage>(at(id));
/** Opens every ticked file. Its own request: twenty scans take a moment. */
export const checkInvoicePackage = (id: string) => tenant<PackageCheck>(at(id, "/check"));
export const listInvoiceFileDocuments = (id: string) => tenant<FileDocument[]>(at(id, "/documents"));
export const fetchInvoicePackagePdf = (id: string, lang: "en" | "fr" | null, signal?: AbortSignal) =>
  tenantBlob(at(id, `/pdf${lang ? `?lang=${lang}` : ""}`), signal);
export const fetchSentInvoicePackage = (id: string, sendId: string) => tenantBlob(at(id, `/sent/${sendId}`));

export const addInvoiceBill = (id: string, body: InvoiceBillInput) => tenant<InvoicePackage>(at(id, "/bills"), { method: "POST", body });
export const uploadInvoiceBill = (
  id: string,
  file: File,
  fields: { dictionary_item_id: string; amount: string; note: string },
  ctx: { onProgress?: (p: number) => void; signal?: AbortSignal } = {},
) => uploadFile<InvoicePackage>(`/tenant${at(id, "/bills/upload")}`, file, { fields, ...ctx });
export const changeInvoiceBill = (id: string, docId: string, body: InvoiceBillChange) =>
  tenant<InvoicePackage>(at(id, `/bills/${docId}`), { method: "PATCH", body });
export const removeInvoiceBill = (id: string, docId: string, itemId: string) =>
  tenant<InvoicePackage>(at(id, `/bills/${docId}?dictionary_item_id=${itemId}`), { method: "DELETE" });
export const giveInvoiceReason = (id: string, body: InvoiceBillReasonInput) => tenant<InvoicePackage>(at(id, "/reasons"), { method: "PUT", body });

export const submitInvoicePackage = (id: string) => tenant<InvoicePackage>(at(id, "/submit"), { method: "POST", body: {} });
export const withdrawInvoicePackage = (id: string) => tenant<InvoicePackage>(at(id, "/withdraw"), { method: "POST", body: {} });
export const getPackageSendDefaults = (id: string) => tenant<PackageSendDefaults>(at(id, "/send"));
export const sendInvoicePackage = (id: string, body: InvoicePackageSendInput) =>
  tenant<{ package: InvoicePackage; mail: PackageMail }>(at(id, "/send"), { method: "POST", body });
/** Where the conversations its email can join are read. */
export const packageConversations = (id: string) => at(id, "/conversations");

/** Takes the shared documents off the client's portal. */
export const stopSharingInvoice = (id: string) => tenant(`/portal/invoice-bundles/${id}/withdraw`, { method: "POST", body: {} });
