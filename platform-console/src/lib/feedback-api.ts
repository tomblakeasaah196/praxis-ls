/**
 * Feature Feedback (platform migration 0149): the console's calls to
 * /api/platform/feedback/*. The shapes mirror
 * src/services/platform/feature-feedback.service.js; the question and answer
 * rules are @praxis/shared's featureSurvey, which this console does not build
 * against, so the few limits the editor needs are repeated in QUESTION_LIMITS
 * and the server has the last word.
 */
import { api } from "./api";

export type QuestionType = "rating" | "yes_no" | "choice" | "text";

export const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: "rating", label: "Rating 1 to 5" },
  { value: "yes_no", label: "Yes or No" },
  { value: "choice", label: "One Choice" },
  { value: "text", label: "Written Answer" },
];

/** The shared schema's limits (packages/shared/schemas/feature-survey.js). */
export const QUESTION_LIMITS = {
  questions: 5,
  options: 6,
  question: 240,
  option: 80,
  title: 120,
  intro: 400,
  focus: 600,
} as const;

export type Bilingual = { en: string; fr: string };

export type Question = {
  id: string;
  type: QuestionType;
  en: string;
  fr: string;
  options: Bilingual[];
  required: boolean;
};

export type Feature = {
  route: string;
  title: string;
  title_fr: string;
  purpose: string;
  area: string | null;
  module_key: string | null;
};

export type SurveyState = "DRAFT" | "OPEN" | "CLOSED";

export type SurveyDraft = {
  feature_route: string;
  focus: string;
  title_en: string;
  title_fr: string;
  intro_en: string;
  intro_fr: string;
  questions: Question[];
  closes_on: string | null;
  drafted_by_ai: boolean;
};

export type DraftResult = SurveyDraft & {
  feature_title: string;
  feature_title_fr: string;
  /** False when no AI answered and these are the starter questions. */
  ai: boolean;
  provider: string | null;
};

export type SurveyRow = {
  survey_id: string;
  feature_route: string;
  feature_title: string;
  feature_title_fr: string;
  title_en: string;
  title_fr: string;
  status: SurveyState;
  state: SurveyState;
  closes_on: string | null;
  created_at: string;
  sent_at: string | null;
  closed_at: string | null;
  created_by_label: string | null;
  question_count: number;
  organisations: number;
  people: number;
  responses: number;
};

export type SurveyOrganisation = {
  tenant_id: string;
  slug: string;
  name: string;
  added_at: string;
  link: string | null;
  people: number;
  answered: number;
};

/** The language a person is asked in. Null: named before one was picked, so their organisation's default. */
export type Language = "en" | "fr";

export type SurveyRecipient = {
  tenant_id: string;
  tenant_slug: string;
  email: string;
  full_name: string | null;
  language: Language | null;
  invited_by: string;
  emailed: boolean;
  invited_at: string;
  reminded_at: string | null;
  reminders: number;
  answered: boolean;
};

export type SurveyResponse = {
  response_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_name: string;
  email: string;
  full_name: string | null;
  lang: "en" | "fr";
  answers: Record<string, number | boolean | string>;
  submitted_at: string;
  updated_at: string;
};

export type Tally =
  | { id: string; type: "rating"; answered: number; average: number | null; spread: number[] }
  | { id: string; type: "yes_no"; answered: number; yes: number; no: number }
  | { id: string; type: "choice"; answered: number; counts: number[] }
  | {
      id: string;
      type: "text";
      answered: number;
      texts: { text: string; name: string; email: string; organisation: string; lang: "en" | "fr" }[];
    };

export type Survey = Omit<SurveyRow, "organisations" | "people" | "responses" | "question_count"> & {
  focus: string;
  intro_en: string;
  intro_fr: string;
  questions: Question[];
  drafted_by_ai: boolean;
  summary: string | null;
  summary_at: string | null;
  summary_count: number | null;
  organisations: SurveyOrganisation[];
  recipients: SurveyRecipient[];
  responses: SurveyResponse[];
  tally: Tally[];
};

export type Person = { user_id: string; full_name: string | null; email: string; is_admin: boolean };

export type SendResult = {
  survey: Survey;
  sent: { slug: string; name: string; link: string | null; invited: number; told: number; not_found: number }[];
};

const id = (s: string) => encodeURIComponent(s);

export const feedbackApi = {
  features: () => api<Feature[]>("/feedback/features"),
  draft: (body: { feature_route: string; focus: string }) =>
    api<DraftResult>("/feedback/drafts", { method: "POST", body }),
  list: () => api<SurveyRow[]>("/feedback/surveys"),
  get: (surveyId: string) => api<Survey>(`/feedback/surveys/${id(surveyId)}`),
  create: (body: SurveyDraft) => api<Survey>("/feedback/surveys", { method: "POST", body }),
  update: (surveyId: string, body: Partial<SurveyDraft> & { status?: "OPEN" | "CLOSED" }) =>
    api<Survey>(`/feedback/surveys/${id(surveyId)}`, { method: "PATCH", body }),
  remove: (surveyId: string) => api<{ deleted: boolean }>(`/feedback/surveys/${id(surveyId)}`, { method: "DELETE" }),
  copy: (surveyId: string) => api<Survey>(`/feedback/surveys/${id(surveyId)}/copy`, { method: "POST" }),
  send: (
    surveyId: string,
    body: { organisations: { slug: string; people: { user_id: string; language: Language }[] }[]; email: boolean },
  ) => api<SendResult>(`/feedback/surveys/${id(surveyId)}/send`, { method: "POST", body }),
  setLanguage: (surveyId: string, body: { organisation: string; email: string; language: Language }) =>
    api<Survey>(`/feedback/surveys/${id(surveyId)}/recipients`, { method: "PATCH", body }),
  remind: (surveyId: string) =>
    api<{ reminded: number; waiting: number }>(`/feedback/surveys/${id(surveyId)}/remind`, { method: "POST" }),
  summarise: (surveyId: string) =>
    api<{ summary: string; summary_at: string; summary_count: number }>(`/feedback/surveys/${id(surveyId)}/summary`, {
      method: "POST",
    }),
  people: (slug: string) => api<Person[]>(`/feedback/organisations/${id(slug)}/people`),
};

/** An organisation's link, opening the questionnaire in one language for whoever follows it. */
export const linkIn = (link: string, language: Language) =>
  `${link}${link.includes("?") ? "&" : "?"}lang=${language}`;

export const LANGUAGE_LABEL: Record<Language, string> = { en: "English", fr: "Français" };

export const STATE_LABEL: Record<SurveyState, string> = { DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" };
export const STATE_TONE: Record<SurveyState, "mute" | "ok" | "info"> = { DRAFT: "mute", OPEN: "ok", CLOSED: "info" };
