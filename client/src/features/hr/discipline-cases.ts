/**
 * A discipline case as its list and its page read it: a query with the sanction
 * that followed it, or a sanction alone, its stage and where it opens.
 */
import type { hrDiscipline } from "@praxis/shared";
import type { Tone } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";
import type { LateWeek } from "./discipline-model";

export type Stage = hrDiscipline.CaseStage;

export const STAGE_LABEL: Record<Stage, string> = {
  TO_DECIDE: "To Decide",
  OVERDUE: "Overdue",
  AWAITING_APPROVAL: "Awaiting Approval",
  AWAITING_ANSWER: "Awaiting Answer",
  SANCTIONED: "Sanctioned",
  LIFTED: "Lifted",
  CLOSED: "Closed",
  REJECTED: "Declined",
};
export const STAGE_TONE: Record<Stage, Tone> = {
  TO_DECIDE: "warn",
  OVERDUE: "bad",
  AWAITING_APPROVAL: "orange",
  AWAITING_ANSWER: "blue",
  SANCTIONED: "bad",
  LIFTED: "mute",
  CLOSED: "mute",
  REJECTED: "mute",
};
export const SEVERITY_LABEL: Record<string, string> = {
  INFO: "Info",
  WARNING: "Warning",
  SERIOUS: "Serious",
};
export const sevTone = (s?: string | null): Tone =>
  s === "SERIOUS" ? "bad" : s === "WARNING" ? "warn" : "blue";
export const label = (map: Record<string, string>, v?: string | null) =>
  v ? tr(map[v] || v) : "";

export type CaseRow = {
  kind: "QUERY" | "SANCTION";
  case_id: string;
  hr_query_id: string | null;
  hr_sanction_id: string | null;
  employee_id: string;
  employee_name?: string | null;
  title: string;
  severity?: string | null;
  due_at?: string | null;
  sanction_type?: string | null;
  sanction_status?: string | null;
  stage: Stage;
  created_at?: string | null;
};

export type SanctionLite = {
  hr_sanction_id: string;
  type: string;
  status: string;
  reason: string;
  effective_date?: string | null;
  end_date?: string | null;
  query_unanswered?: boolean;
  /** Why it was decided while the employee could still answer. */
  early_reason?: string | null;
  decision_note?: string | null;
  approved_at?: string | null;
  created_at?: string | null;
};

export type QueryDetail = {
  hr_query_id: string;
  employee_id: string;
  employee_name?: string | null;
  /** Their employment has ended. */
  employee_left?: boolean | null;
  subject: string;
  body: string;
  severity: string;
  status: "OPEN" | "RESPONDED" | "CLOSED";
  response?: string | null;
  responded_at?: string | null;
  due_at?: string | null;
  created_at?: string | null;
  issued_by_name?: string | null;
  closed_at?: string | null;
  closed_by_name?: string | null;
  close_note?: string | null;
  answer_recorded_by_name?: string | null;
  details?: LateWeek | null;
  /** What the days it is about still cost, where charges are on. */
  deduction?: { days: number; amount: number } | null;
  sanctions: SanctionLite[];
};

/** One of the lateness queries behind a warning Praxis prepared. */
export type BasisQuery = {
  hr_query_id: string;
  subject: string;
  status: string;
  response?: string | null;
  due_at?: string | null;
  details?: LateWeek | null;
};

export type SanctionDetail = SanctionLite & {
  employee_id: string;
  employee_name?: string | null;
  employee_left?: boolean | null;
  hr_query_id?: string | null;
  issued_by_name?: string | null;
  approved_by_name?: string | null;
  query_subject?: string | null;
  query_body?: string | null;
  query_response?: string | null;
  query_responded_at?: string | null;
  basis?: BasisQuery[];
};

export type Summary = Record<Stage, number>;

/* ── where it opens ───────────────────────────────────────────────────────── */

export const DISCIPLINE_LIST = "/hr/discipline";
export type CaseKind = "query" | "sanction";
/** One address for both records: "query-<id>" or "sanction-<id>" (entity-route.js builds the same). */
export const caseRef = (kind: CaseKind, id: string): string => `${kind}-${id}`;
export const casePath = (kind: CaseKind, id: string): string => `${DISCIPLINE_LIST}/${caseRef(kind, id)}`;
export function readCaseRef(ref: string): { kind: CaseKind; id: string } | null {
  const at = /^(query|sanction)-(.+)$/.exec(ref);
  return at ? { kind: at[1] as CaseKind, id: at[2] } : null;
}
