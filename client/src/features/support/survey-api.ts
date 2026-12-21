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

/** The reader's language for a questionnaire: French or English. */
export const surveyLang = (): "en" | "fr" => (currentLocale().startsWith("fr") ? "fr" : "en");

/** A questionnaire's own words, in the reader's language. */
export const titleOf = (s: Pick<SurveySummary, "title_en" | "title_fr">, lang = surveyLang()) =>
  lang === "fr" ? s.title_fr || s.title_en : s.title_en;
export const introOf = (s: Pick<SurveySummary, "intro_en" | "intro_fr">, lang = surveyLang()) =>
  lang === "fr" ? s.intro_fr || s.intro_en : s.intro_en;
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
export const forwardSurvey = (id: string, userIds: string[]) =>
  tenant<{ forwarded: number; told: number; already: number }>(`/support/surveys/${encodeURIComponent(id)}/forward`, {
    method: "POST",
    body: { user_ids: userIds },
  });

export { featureSurvey };
