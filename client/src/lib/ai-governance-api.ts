/**
 * AI Control API: this month's AI spend against the organisation's monthly
 * budget, the budget itself, and the tenant's AI switches. Gated server-side by
 * MOD-70 (Settings) view/edit. See doc/AI_ARCHITECTURE.md §6.
 *
 * Who may use Praxis AI is not here: it is the Praxis AI line (MOD-78) in role
 * permissions. The per-person grants, the vendor keys and the health signals
 * this file used to carry were removed with the screens that showed them
 * (3 Dec 2026).
 */
import { tenant } from "./api-client";

export type FeatureFlag = {
  feature_key: string;
  description?: string | null;
  is_enabled: boolean;
  last_changed_at?: string | null;
};
export const listFeatures = () =>
  tenant<FeatureFlag[]>("/ai/governance/features");
export const setFeature = (
  key: string,
  patch: Partial<Pick<FeatureFlag, "is_enabled">>,
) =>
  tenant<FeatureFlag>(`/ai/governance/features/${key}`, {
    method: "PATCH",
    body: patch,
  });

/**
 * This month's spend against the monthly budget. `cap_xaf` null means no
 * budget is set (no limit). `state` is OK, WARN (past 80%, administrators were
 * told) or BLOCK (the budget is used up and Praxis AI has stopped).
 */
export type BudgetStatus = {
  month_start: string;
  month_end: string;
  spent_xaf: number;
  cap_xaf: number | null;
  warn_at_xaf: number | null;
  pct_used: number | null;
  state: "OK" | "WARN" | "BLOCK";
};
export const getBudget = () => tenant<BudgetStatus>("/ai/governance/budget");
/** The organisation's monthly AI budget in CFA; null removes it. */
export const setMonthlyCap = (monthlyCapXaf: number | null) =>
  tenant<BudgetStatus>("/ai/governance/budget", {
    method: "POST",
    body: { monthly_cap_xaf: monthlyCapXaf },
  });

export type OverviewPerson = {
  user_id: string | null;
  name: string | null;
  questions: number;
  spent_xaf: number;
};
/** One question: everything a single ask cost, summed. */
export type OverviewQuestion = {
  key: string;
  asked_at: string;
  user_id: string | null;
  name: string | null;
  /** The question as typed. Null for AI use with no question behind it. */
  question: string | null;
  feature_key: string | null;
  cost_xaf: number;
};
export type Overview = {
  budget: BudgetStatus;
  questions: number;
  avg_cost_per_question_xaf: number | null;
  people: OverviewPerson[];
  recent: OverviewQuestion[];
};
export const getOverview = () => tenant<Overview>("/ai/governance/overview");
