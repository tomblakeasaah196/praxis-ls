/**
 * The candidate page and the all-candidates list (14760).
 *
 * One file for the module's whole surface, the way `hr-api.ts` holds the
 * vacancy board: a screen imports the functions it calls and the types it
 * renders, and the server's route file is the other half of this list.
 */
import { readBody, send, tenant, tenantWithProgress } from "./api-client";
import { tokenStore } from "./token-store";
import { tr } from "./i18n";
import type { AiBreakdown } from "./hr-api";

export const STAGES = [
  "APPLIED",
  "SHORTLISTED",
  "INTERVIEWED",
  "HIRED",
  "REJECTED",
  "TALENT_POOL",
] as const;
export type Stage = (typeof STAGES)[number];

export type CandidateRow = {
  applicant_id: string;
  vacancy_id: string | null;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  status: Stage;
  address?: string | null;
  skills?: string[] | null;
  experience_years?: number | string | null;
  expected_salary?: number | string | null;
  source?: string | null;
  applied_at?: string | null;
  created_at?: string | null;
  ai_score?: number | null;
  ai_provisional?: boolean | null;
  rating?: number | string | null;
  cv_vault_id?: string | null;
  portfolio_url?: string | null;
  vacancy_title?: string | null;
  vacancy_status?: string | null;
  vacancy_currency?: string | null;
  vacancy_department?: string | null;
  /** The same person (email or phone) on other rows. */
  other_applications: number;
  next_interview_at?: string | null;
  document_count: number;
  note_count: number;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

export type OtherApplication = {
  applicant_id: string;
  vacancy_id: string | null;
  status: Stage;
  applied_at?: string | null;
  ai_score?: number | null;
  ai_provisional?: boolean | null;
  vacancy_title?: string | null;
  vacancy_status?: string | null;
};

export type Candidate = CandidateRow & {
  cover_note?: string | null;
  ai_breakdown?: AiBreakdown | null;
  ai_summary?: string | null;
  ai_scored_at?: string | null;
  ai_model?: string | null;
  /** The language they applied in: an email to them opens on it. */
  applied_language?: string | null;
  vacancy_closes_on?: string | null;
  other_applications_list: OtherApplication[];
  /** `grant`: opened through a colleague's @mention, read-only. */
  access: "module" | "grant";
  granted_until?: string | null;
};

export type Person = {
  user_id: string;
  full_name: string;
  email?: string | null;
  /** Holds the recruitment grant. Mentioning someone who does not opens this
   *  one candidate to them, read-only, for fourteen days. */
  has_access: boolean;
};

export type Note = {
  candidate_note_id: string;
  applicant_id: string;
  body_html: string;
  body_text: string;
  pinned: boolean;
  mentions: string[];
  author_user_id?: string | null;
  author_name?: string | null;
  created_at: string;
  updated_at: string;
  /** The colleagues it names. */
  reached?: { user_id: string; full_name: string | null; granted_until: string | null }[];
  /** How many people were told of it: them, and everybody with recruitment access. */
  told?: number;
};

export type ViewGrant = {
  candidate_view_grant_id: string;
  user_id: string;
  granted_by_name?: string | null;
  granted_at: string;
  expires_at: string;
};

export type InterviewFormat = "IN_PERSON" | "PHONE" | "VIDEO";
export type Verdict = "HIRE" | "NO_HIRE" | "UNSURE";
export type Feedback = {
  candidate_interview_feedback_id: string;
  candidate_interview_id: string;
  user_id: string;
  user_name?: string | null;
  rating?: number | string | null;
  verdict?: Verdict | null;
  remarks_html?: string | null;
  remarks_text?: string | null;
  updated_at: string;
};
export type Interview = {
  candidate_interview_id: string;
  applicant_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  format: InterviewFormat;
  location?: string | null;
  meeting_url?: string | null;
  panel_user_ids: string[];
  panel_names: string[];
  status: "SCHEDULED" | "DONE" | "CANCELLED";
  calendar_event_id?: string | null;
  invite_sent: boolean;
  created_by_name?: string | null;
  feedback: Feedback[];
};

export type CandidateDocument = {
  candidate_document_id: string;
  applicant_id: string;
  label: string;
  filename?: string | null;
  content_type?: string | null;
  source: "STAFF" | "CANDIDATE";
  uploaded_by_name?: string | null;
  created_at: string;
};
export type RequestItem = {
  candidate_document_request_item_id: string;
  label: string;
  position: number;
  candidate_document_id?: string | null;
  received_at?: string | null;
};
export type DocumentRequest = {
  candidate_document_request_id: string;
  message?: string | null;
  language: "en" | "fr";
  due_on?: string | null;
  expires_at: string;
  status: "OPEN" | "COMPLETE" | "CANCELLED";
  created_by_name?: string | null;
  created_at: string;
  completed_at?: string | null;
  items: RequestItem[];
};

export type Activity = {
  candidate_activity_id: string;
  kind: string;
  summary: string;
  detail?: Record<string, unknown>;
  actor_name?: string | null;
  at: string;
};

export type Followup = {
  task_id: string;
  title: string;
  description?: string | null;
  status: string;
  due_at?: string | null;
};

export type FilledEmail = {
  to: string | null;
  subject: string;
  body_html: string;
  language: "en" | "fr";
  /** The booked interview an Interview Invitation describes; null otherwise. */
  interview_id?: string | null;
};

export type TemplateBody = {
  subject: string;
  body_html: string;
  customised: boolean;
  updated_by_name?: string | null;
  updated_at?: string | null;
};
export type MailTemplate = {
  key: string;
  label: { en: string; fr: string };
  en: TemplateBody;
  fr: TemplateBody;
};
export type TemplateField = { key: string; en: string; fr: string };

export type Preview =
  | { kind: "html"; html: string; content_type: string }
  | { kind: "download"; content_type: string; reason?: string }
  | { kind: "native"; content_type: string };

const q = (o: Record<string, string | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};
const c = (id: string) => `/candidates/${encodeURIComponent(id)}`;

/* ── list + one ── */
export const listCandidates = (f: { vacancy_id?: string; status?: string; q?: string } = {}) =>
  tenant<CandidateRow[]>(`/candidates${q(f)}`);
/** How many candidates are at each stage, for one role (or "none"), or for all. */
export const candidateStageCounts = (vacancyId?: string) =>
  tenant<Partial<Record<Stage, number>>>(`/candidates/stage-counts${q({ vacancy_id: vacancyId })}`);
export const getCandidate = (id: string) => tenant<Candidate>(c(id));
export const listPeople = () => tenant<Person[]>("/candidates/people");
/** What a move into Hired needs, asked by the Hire dialog. */
export type HireFields = {
  starts_on: string;
  entity_id?: string | null;
  job_title?: string | null;
  employment_type?: string | null;
};
/** What a hire says back: which record, whether it is one they already had, and
 *  the checklist (null when no onboarding template is active). */
export type HireResult = {
  provisioned_employee_id: string;
  employee_staff_no: string | null;
  employee_status: string | null;
  employee_reused: boolean;
  onboarding_checklist_id: string | null;
};
export const setCandidateStatus = (id: string, status: Stage, hire?: HireFields) =>
  tenant<CandidateRow & Partial<HireResult>>(`${c(id)}/status`, { method: "POST", body: { status, ...hire } });
/** Correct how to reach them: a name, an email, a phone, an address. */
export const updateCandidateDetails = (
  id: string,
  body: { full_name?: string; email?: string | null; phone?: string | null; address?: string | null },
) => tenant<CandidateRow>(c(id), { method: "PATCH", body });
export const bulkStatus = (ids: string[], status: Stage) =>
  tenant<{ moved: number; hired: number; failed: string[] }>("/candidates/bulk-status", {
    method: "POST",
    body: { applicant_ids: ids, status },
  });

/* ── files ── */
/**
 * Fetch a stored file as a Blob. A plain `<a href>` cannot carry the bearer
 * token, so every file on the page is fetched and shown from a blob URL, the
 * same shape `openApplicantCv` uses.
 */
export async function fetchFile(path: string): Promise<Blob> {
  const token = tokenStore.getAccess();
  const res = await send(`/api/tenant${path}`, {
    headers: {
      "X-Praxis-Env": tokenStore.getEnv(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? tr("The file is no longer there.")
        : res.status === 409
          ? tr("The file is still being stored. Try again in a moment.")
          : tr("Couldn't open the file."),
    );
  }
  return readBody(() => res.blob());
}
export const cvPath = (id: string) => `${c(id)}/cv`;
export const cvPreview = (id: string) => tenant<Preview>(`${c(id)}/cv/preview`);
export const documentPath = (id: string, docId: string) =>
  `${c(id)}/documents/${encodeURIComponent(docId)}/file`;
export const documentPreview = (id: string, docId: string) =>
  tenant<Preview>(`${c(id)}/documents/${encodeURIComponent(docId)}/preview`);

/* ── notes ── */
export const listCandidateNotes = (id: string) => tenant<Note[]>(`${c(id)}/notes`);
export const addNote = (id: string, body: { body_html: string; pinned?: boolean; mention_user_ids?: string[] }) =>
  tenant<Note>(`${c(id)}/notes`, { method: "POST", body });
export const updateNote = (id: string, noteId: string, body: { body_html?: string; pinned?: boolean }) =>
  tenant<Note>(`${c(id)}/notes/${encodeURIComponent(noteId)}`, { method: "PATCH", body });
export const deleteNote = (id: string, noteId: string) =>
  tenant<{ deleted: boolean }>(`${c(id)}/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" });
export const listGrants = (id: string) => tenant<ViewGrant[]>(`${c(id)}/access`);
export const revokeGrant = (id: string, grantId: string) =>
  tenant(`${c(id)}/access/${encodeURIComponent(grantId)}`, { method: "DELETE" });

/* ── interviews ── */
export const listInterviews = (id: string) => tenant<Interview[]>(`${c(id)}/interviews`);
export const scheduleInterview = (
  id: string,
  body: {
    starts_at: string;
    duration_minutes: number;
    format: InterviewFormat;
    location?: string | null;
    meeting_url?: string | null;
    panel_user_ids: string[];
  },
) => tenant<Interview>(`${c(id)}/interviews`, { method: "POST", body });
export const updateInterview = (
  id: string,
  interviewId: string,
  body: {
    status?: Interview["status"];
    invite_sent?: boolean;
    /** Any of these reschedules it: calendar, reminder and panel follow. */
    starts_at?: string;
    duration_minutes?: number;
    format?: InterviewFormat;
    location?: string | null;
    meeting_url?: string | null;
  },
) => tenant<Interview>(`${c(id)}/interviews/${encodeURIComponent(interviewId)}`, { method: "PATCH", body });
export const saveFeedback = (
  id: string,
  interviewId: string,
  body: { rating?: number | null; verdict?: Verdict | null; remarks_html?: string | null },
) =>
  tenant<Feedback>(`${c(id)}/interviews/${encodeURIComponent(interviewId)}/feedback`, { method: "PUT", body });

/* ── documents and requests ── */
export const listDocuments = (id: string) =>
  tenant<{ documents: CandidateDocument[]; requests: DocumentRequest[] }>(`${c(id)}/documents`);
export const addDocument = (
  id: string,
  body: { label: string; data_url: string; filename?: string },
  onProgress: (percent: number) => void,
) => tenantWithProgress<CandidateDocument>(`${c(id)}/documents`, body, onProgress);
export const removeDocument = (id: string, docId: string) =>
  tenant(`${c(id)}/documents/${encodeURIComponent(docId)}`, { method: "DELETE" });
export const requestDocuments = (
  id: string,
  body: { items: string[]; due_on?: string | null; message?: string | null; language?: "en" | "fr" },
) =>
  tenant<{ request: DocumentRequest & { upload_url: string | null }; email: FilledEmail }>(
    `${c(id)}/document-requests`,
    { method: "POST", body },
  );
export const cancelRequest = (id: string, requestId: string) =>
  tenant(`${c(id)}/document-requests/${encodeURIComponent(requestId)}`, { method: "DELETE" });

/* ── timeline and follow-ups ── */
export const timeline = (id: string) => tenant<Activity[]>(`${c(id)}/timeline`);
export const listCandidateFollowups = (id: string) => tenant<Followup[]>(`${c(id)}/followups`);
export const addFollowup = (id: string, body: { due_on: string; note: string }) =>
  tenant<Followup>(`${c(id)}/followups`, { method: "POST", body });
export const completeFollowup = (id: string, taskId: string) =>
  tenant(`${c(id)}/followups/${encodeURIComponent(taskId)}/done`, { method: "POST" });

/* ── email ── */
export const fillEmail = (id: string, body: { key: string; language?: "en" | "fr"; interview_id?: string | null }) =>
  tenant<FilledEmail>(`${c(id)}/email`, { method: "POST", body });
export const listTemplates = () =>
  tenant<{ fields: TemplateField[]; templates: MailTemplate[] }>("/candidates/templates");
export const saveTemplate = (key: string, language: "en" | "fr", body: { subject: string; body_html: string }) =>
  tenant<TemplateBody>(`/candidates/templates/${encodeURIComponent(key)}/${language}`, { method: "PUT", body });
export const resetTemplate = (key: string, language: "en" | "fr") =>
  tenant<TemplateBody>(`/candidates/templates/${encodeURIComponent(key)}/${language}`, { method: "DELETE" });

/* ── the vacancy itself ── */
export const deleteVacancyPermanently = (vacancyId: string) =>
  tenant<{ deleted: boolean; applicants_removed: number }>(
    `/vacancies/${encodeURIComponent(vacancyId)}/permanent`,
    { method: "DELETE" },
  );
