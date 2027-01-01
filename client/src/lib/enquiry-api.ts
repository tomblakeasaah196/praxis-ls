/** Messages from the website's contact form (MOD-25, F9): what the desk reads and does. */
import type { EmailChoice } from "@shared";
import { tenant, tenantDownload, uploadFile } from "@/lib/api-client";

export type EnquiryStatus = "NEW" | "READ" | "RESPONDED" | "CLOSED";

export type Enquiry = {
  contact_enquiry_id: string;
  status: EnquiryStatus;
  enquiry_type: string;
  /** The reference the visitor was given. None on one written down by us. */
  public_ref?: string | null;
  name?: string | null;
  company_name?: string | null;
  email?: string | null;
  phone?: string | null;
  subject?: string | null;
  message?: string | null;
  source?: string | null;
  created_at: string;
  changed_at?: string | null;
  responded_at?: string | null;
  lead_id?: string | null;
};

export type EnquiryReply = {
  contact_enquiry_response_id: string;
  /** PENDING: the send started and nobody knows how it ended. */
  send_status: "PENDING" | "SENT" | "FAILED";
  to_address?: string | null;
  body: string;
  error?: string | null;
  sent_at?: string | null;
  created_at: string;
};

export type EnquiryRecord = Enquiry & {
  internal_notes?: string | null;
  /** The page of the website it was written on. */
  origin_page?: string | null;
  inbox_notified_at?: string | null;
  mail_error?: string | null;
  responses?: EnquiryReply[];
  attachments?: { doc_id: string; original_name?: string | null }[];
};

const at = (id: string, step = "") => `/intake/enquiries/${id}${step}`;
const post = <T>(path: string, body: object = {}) => tenant<T>(path, { method: "POST", body });

export const getEnquiry = (id: string) => tenant<EnquiryRecord>(at(id));
export const markEnquiryRead = (id: string) => post<Enquiry>(at(id, "/read"));
export const updateEnquiry = (id: string, patch: { enquiry_type: string; internal_notes: string }) => tenant<Enquiry>(at(id), { method: "PATCH", body: patch });
export const moveEnquiry = (id: string, to: EnquiryStatus) => post<Enquiry>(at(id, "/transition"), { to });
export const raiseLead = (id: string) => post<Enquiry>(at(id, "/triage"), { to_lead: true });
export const replyToEnquiry = (id: string, reply: { body: string; mail?: EmailChoice; attachment_doc_ids?: string[] }) =>
  // `suppressed`: a company that is trying the app does not write to real people.
  post<{ suppressed?: boolean }>(at(id, "/respond"), reply);
export const stageReplyFile = (id: string, file: File, ctx: { onProgress?: (percent: number) => void; signal?: AbortSignal }) =>
  uploadFile<{ doc_id: string }>(`/tenant${at(id, "/reply-attachments")}`, file, ctx);
export const downloadEnquiryFile = (id: string, file: { doc_id: string; original_name?: string | null }) =>
  tenantDownload(at(id, `/attachments/${file.doc_id}`), file.original_name || "attachment");
