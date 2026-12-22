/**
 * Feature Feedback (platform migration 0149): the questionnaires Praxis sends
 * about one feature, answered here, on Support & Feedback, in the language the
 * app is set to. The rules of a question and of an answer sheet are
 * @praxis/shared's featureSurvey: the same ones the API applies.
 */
import { featureSurvey } from "@shared";
import type { FeatureSurveyAnswers, FeatureSurveyQuestion } from "@shared";
import { tenant } from "@/lib/api-client";
import { currentLocale } from "@/lib/i18n";

export type SurveyState = "OPEN" | "CLOSED";
export type SurveyLanguage = "en" | "fr";

export type SurveySummary = {
  survey_id: string;
  feature_route: string;
  feature_title: string;
  feature_title_fr: string;
  title_en: string;
  title_fr: string;
  intro_en: string;
  intro_fr: string;
  closes_on: string | null;
  sent_at: string | null;
  question_count: number;
  state: SurveyState;
  /** When the reader answered, or null. */
  answered_at: string | null;
  answer_updated_at: string | null;
  /** Praxis or a colleague named the reader. */
  invited: boolean;
  invited_by: string | null;
  /**
   * The language the reader was asked in, when they were named: it follows
   * them everywhere, the questionnaire included. Null for someone who opened
   * the organisation's link without being named, or was named before a
   * language was picked for each person.
   */
  language: SurveyLanguage | null;
};

export type Survey = SurveySummary & {
  questions: FeatureSurveyQuestion[];
  /** The reader's own answers; never a colleague's. */
  answers: FeatureSurveyAnswers | null;
  lang: "en" | "fr" | null;
  /** A tenant admin, on an open questionnaire. */
  can_forward: boolean;
};

export type Colleague = {
  user_id: string;
  full_name: string | null;
  email: string;
  invited: boolean;
  answered: boolean;
};

/** The app's language, as a questionnaire's: French or English. */
export const surveyLang = (): SurveyLanguage => (currentLocale().startsWith("fr") ? "fr" : "en");

/** A link's `?lang=`, when it names one of the two. */
export const linkLanguage = (value: string | null | undefined): SurveyLanguage | null =>
  value === "fr" || value === "en" ? value : null;

/**
 * The language one questionnaire reads in for this reader: the one they were
 * asked in, else the one the link they followed names, else their app's.
 */
export const questionnaireLang = (
  s: Pick<SurveySummary, "language"> | null | undefined,
  fromLink: SurveyLanguage | null = null,
): SurveyLanguage => (s && s.language) || fromLink || surveyLang();

/** A questionnaire's own words, in the reader's language. */
export const titleOf = (s: Pick<SurveySummary, "title_en" | "title_fr">, lang = surveyLang()) =>
  lang === "fr" ? s.title_fr || s.title_en : s.title_en;
/** No fallback to the other language: the questionnaire reads in one language or says nothing. */
export const introOf = (s: Pick<SurveySummary, "intro_en" | "intro_fr">, lang = surveyLang()) =>
  lang === "fr" ? s.intro_fr : s.intro_en;
export const featureOf = (s: Pick<SurveySummary, "feature_title" | "feature_title_fr">, lang = surveyLang()) =>
  lang === "fr" ? s.feature_title_fr || s.feature_title : s.feature_title;

export const listSurveys = () => tenant<SurveySummary[]>("/support/surveys");
export const getSurvey = (id: string) => tenant<Survey>(`/support/surveys/${encodeURIComponent(id)}`);
export const answerSurvey = (id: string, body: { lang: "en" | "fr"; answers: FeatureSurveyAnswers }) =>
  tenant<{ survey_id: string; answered_at: string; answers: FeatureSurveyAnswers }>(
    `/support/surveys/${encodeURIComponent(id)}/responses`,
    { method: "POST", body },
  );
export const listColleagues = (id: string, q = "") =>
  tenant<Colleague[]>(`/support/surveys/${encodeURIComponent(id)}/colleagues${q ? `?q=${encodeURIComponent(q)}` : ""}`);
export const forwardSurvey = (id: string, people: { user_id: string; language: SurveyLanguage }[]) =>
  tenant<{ forwarded: number; told: number; already: number }>(`/support/surveys/${encodeURIComponent(id)}/forward`, {
    method: "POST",
    body: { people },
  });

export { featureSurvey };
