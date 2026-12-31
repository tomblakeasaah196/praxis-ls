/**
 * The Account Opening Form B2B, staff side: `/client-applications/*` (15620).
 * One form per company (corporate entity), shared by link; what a company
 * fills in arrives here as an application, signed, waiting for its decision.
 */
import { tenant, download, tenantObjectUrl } from "@/lib/api-client";
import type { AccountOpeningForm, AccountOpeningLayout } from "@shared";

export type FormLanguage = "en" | "fr" | "de";
export const FORM_LANGUAGES: FormLanguage[] = ["en", "fr", "de"];

export type LangText = Partial<Record<FormLanguage, string>>;

export type FormSettings = {
  declaration_eu: LangText;
  declaration_other: LangText;
  payment_note: LangText;
  notify_emails: string[];
  notify_user_ids: string[];
  sepa_creditor_id: string | null;
  terms_doc_key: string | null;
};

export type CompanyForm = {
  entity_id: string;
  code: string | null;
  legal_name: string;
  trading_name: string | null;
  country_code: string | null;
  default_language: string | null;
  has_form: boolean;
  is_enabled: boolean | null;
  link_url: string | null;
  /** The company changed its form from the standard one. */
  customised: boolean;
  /** The colleagues told about its applications, by name. */
  notify_people: { user_id: string; name: string | null; job_title?: string | null; reachable: boolean }[];
  settings: FormSettings | null;
};

/** An entry of the company's document list for clients (Clients › gear). */
export type DocumentType = {
  document_type_id: string;
  code: string;
  name: string;
  is_required: boolean;
  required_for_activation: boolean;
  applies_to_countries: string[] | null;
  exempt_outside_country: string | null;
};

/** One company's form, to edit: only what it changed from the standard one. */
export type FormEditorData = {
  entity_id: string;
  company: { legal_name: string; trading_name: string | null; country_code: string | null } | null;
  layout: AccountOpeningLayout;
  version: number;
  sepa: boolean;
  updated_at: string | null;
  updated_by: string | null;
  document_types: DocumentType[];
};

export type ShareMail = {
  subject: string;
  html: string;
  text: string;
  language: FormLanguage;
  link_url: string;
  is_enabled: boolean;
};

export type ApplicationStatus = "AWAITING_SIGNATURE" | "SUBMITTED" | "RETURNED" | "APPROVED" | "REJECTED";

export type PossibleMatch = {
  id: string;
  name: string | null;
  ref: string | null;
  status: string | null;
  score: number;
  reasons: string[];
};

export type ApplicationRow = {
  client_application_id: string;
  ref: string;
  status: ApplicationStatus;
  language: FormLanguage;
  company_name: string;
  country_code: string;
  signatory_name: string | null;
  signatory_email: string | null;
  entity_id: string;
  entity_name: string;
  client_id: string | null;
  revision: number;
  possible_matches: PossibleMatch[] | null;
  signed_at: string | null;
  submitted_at: string | null;
  returned_at: string | null;
  decided_at: string | null;
  created_at: string;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

type Address = { line1: string; line2?: string; postal_code?: string; city: string; country_code: string };
type Contact = { name: string; email: string; phone?: string };
type Registration = { number?: string; authority?: string };

/** What a company answered. Only what its form asked is there (15750). */
export type ApplicationAnswers = {
  language: FormLanguage;
  company: {
    legal_name: string;
    trade_name?: string;
    legal_form?: string;
    country_code: string;
    registered_address: Address;
    register?: Registration;
    tax?: Registration;
    website?: string;
    phone?: string;
    email?: string;
    legal_representative?: { first_name: string; last_name: string; role: string };
  };
  billing?: { same_as_registered: boolean; address?: Address };
  delivery?: { same_as_registered: boolean; address?: Address };
  invoice_email?: string;
  contacts?: { accounting?: Contact; operations?: Contact };
  services?: string[];
  notes?: string;
  payment?: {
    method?: "TRANSFER" | "SEPA_DEBIT" | "PREPAYMENT" | "OTHER";
    method_other?: string;
    terms_days?: number;
    iban?: string;
    bic?: string;
    bank_name?: string;
  };
  signatory: { full_name: string; role: string; email: string; phone?: string; is_legal_representative: boolean };
  place?: string;
};

export type ApplicationDocument = {
  id: string;
  kind: string;
  doc_id: string | null;
  name: string;
  size: number | null;
  content_type: string | null;
};

export type Application = ApplicationRow & {
  answers: ApplicationAnswers;
  supplier_name: string | null;
  declaration_text: string | null;
  payment_note_text: string | null;
  returned_reason: string | null;
  decided_note: string | null;
  /** Why its emails did not leave, when they did not (POR-13). */
  mail_error?: string | null;
  /** Its emails should have left by now and have not, whether or not a reason was kept. */
  emails_owed?: boolean;
  documents: ApplicationDocument[];
  pending_task: { approval_task_id: string; on_chain: boolean; created_at: string } | null;
  labels: { register: string; register_authority: string | null; tax: string } | null;
  /** The form it was filled in on, and the answers to the company's own questions. */
  form?: AccountOpeningForm | null;
  extras?: { id: string; label: LangText; shown: LangText }[];
  /** Papers the document list wants before a client is active, that the form did not bring. */
  still_to_collect?: { document_type_id: string; name: string }[];
};

const B = "/client-applications";

export const listForms = () => tenant<CompanyForm[]>(`${B}/forms`);
export const createForm = (entityId: string) =>
  tenant<{ entity_id: string; is_enabled: boolean; link_url: string | null }>(`${B}/forms/${entityId}`, { method: "POST" });
export const saveForm = (entityId: string, body: Partial<FormSettings> & { is_enabled?: boolean }) =>
  tenant<{ entity_id: string; is_enabled: boolean; link_url: string | null }>(`${B}/forms/${entityId}`, { method: "PUT", body });
export const formEditor = (entityId: string) => tenant<FormEditorData>(`${B}/forms/${entityId}/editor`);
export const publishForm = (entityId: string, layout: AccountOpeningLayout, version: number) =>
  tenant<FormEditorData>(`${B}/forms/${entityId}/layout`, { method: "PUT", body: { layout, version } });
export const rotateLink = (entityId: string) =>
  tenant<{ entity_id: string; link_url: string | null }>(`${B}/forms/${entityId}/rotate`, { method: "POST" });
export const shareMail = (entityId: string, language: FormLanguage) =>
  tenant<ShareMail>(`${B}/forms/${entityId}/share?language=${language}`);
export const blankFormUrl = (entityId: string, language: FormLanguage) =>
  tenantObjectUrl(`${B}/forms/${entityId}/blank.pdf?lang=${language}`);

export const listApplications = (status: ApplicationStatus | "OPEN", sort?: string) =>
  tenant<ApplicationRow[]>(`${B}?status=${status}${sort ? `&sort=${encodeURIComponent(sort)}` : ""}`);
export const countApplications = () => tenant<{ open: number }>(`${B}/count`);
export const getApplication = (id: string) => tenant<Application>(`${B}/${id}`);
export const applicationPdfUrl = (id: string) => tenantObjectUrl(`${B}/${id}/pdf`);
export const downloadPaper = (id: string, doc: ApplicationDocument) =>
  download(`/tenant${B}/${id}/documents/${doc.id}`, doc.name);
export const approveApplication = (id: string, note?: string) =>
  tenant(`${B}/${id}/approve`, { method: "POST", body: { note: note || null } });
export const declineApplication = (id: string, note: string) =>
  tenant(`${B}/${id}/reject`, { method: "POST", body: { note } });
export const sendApplicationEmails = (id: string) => tenant(`${B}/${id}/emails`, { method: "POST" });
export const returnApplication = (id: string, reason: string) =>
  tenant(`${B}/${id}/return`, { method: "POST", body: { reason } });
