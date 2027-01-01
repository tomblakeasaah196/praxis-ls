/**
 * What a KPI line is, and how its target reads (15470).
 *
 * A KPI is a NUMBER (a target in a unit, perhaps scored from evidence) or WORDS
 * (what good looks like, rated by hand by the reviewer), each with a weight.
 * A numeric target reads with its unit: "1 hour", "80 %", "250,000 XAF".
 */
import type { KpiKind, KpiLineInput, KpiSource, KpiUnit } from "@/lib/hr-api";
import { tr, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import { kpiName } from "./kpi-names";
import { ApiError } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";

export const APPRAISALS_LIST = "/hr/appraisals";
export const reviewPath = (id: string): string => `${APPRAISALS_LIST}/${encodeURIComponent(id)}`;

/** A review's state in words, for every screen that shows one (never the
 *  stored code "DISPUTED"). */
export const REVIEW_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  ACKNOWLEDGED: "Acknowledged",
  DISPUTED: "Disputed",
  FINALISED: "Finalised",
};
export const reviewStatusLabel = (s: string) =>
  tr(REVIEW_STATUS_LABEL[s] || s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " "));

/** Why a round cannot move on, in the reader's language: the server names the
 *  people whose weights do not add up, and counts the drafts still to submit. */
export function roundErrMsg(e: unknown): string {
  if (e instanceof ApiError) {
    const people = (e.fields as { people?: { name: string }[] } | null | undefined)?.people;
    if (e.code === "WEIGHTS_NOT_100" && Array.isArray(people) && people.length) {
      return tv("The weights must add up to 100% before scoring starts. Correct them for {{names}}.", { names: people.map((p) => p.name).join(", ") });
    }
    const drafts = e.code === "REVIEWS_INCOMPLETE" && /^(\d+) reviews/.exec(e.message);
    if (drafts) return tv("{{n}} reviews are still drafts. Submit them, then release the round.", { n: drafts[1] });
  }
  return tr(errMsg(e));
}

/** What a numeric KPI line is scored from. `null` is "the reviewer rates it". */
export const SOURCE_LABEL: Record<string, string> = {
  attendance_punctuality: "Punctuality",
  attendance_absence: "Absence",
  rule_breaches: "Rule Breaches",
  training_completion: "Training Completion",
  kpi_attainment: "Target Attainment",
  crm_prospects_gained: "Prospects Gained",
  crm_prospects_converted: "Prospects Turned into Clients",
};
export const SOURCES = Object.keys(SOURCE_LABEL) as KpiSource[];

export const KIND_LABEL: Record<KpiKind, string> = {
  numeric: "Number",
  text: "Words",
};

/** The units a target may be in, as the picker names them. */
export const UNIT_LABEL: Record<KpiUnit, string> = {
  percent: "%",
  minutes: "Minutes",
  hours: "Hours",
  days: "Days",
  count: "Count",
  XAF: "XAF",
  EUR: "EUR",
};
export const UNITS = Object.keys(UNIT_LABEL) as KpiUnit[];

const SINGULAR: Partial<Record<KpiUnit, string>> = {
  minutes: "{{n}} minute",
  hours: "{{n}} hour",
  days: "{{n}} day",
};
const PLURAL: Partial<Record<KpiUnit, string>> = {
  minutes: "{{n}} minutes",
  hours: "{{n}} hours",
  days: "{{n}} days",
};

/** A figure with its unit: "1 hour", "3 days", "80 %", "250,000 XAF", "12". */
export function withUnit(value: number | string | null | undefined, unit?: string | null): string | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const shown = num(n);
  const u = unit as KpiUnit | null | undefined;
  if (u === "percent") return `${shown} %`;
  if (u === "XAF" || u === "EUR") return `${shown} ${u}`;
  if (u && SINGULAR[u]) return tv(n === 1 ? SINGULAR[u]! : PLURAL[u]!, { n: shown });
  return shown;
}

/** A line's target as a reader sees it: the figure with its unit, or the words. */
export function targetOf(line: {
  kind?: string | null;
  target_value?: number | string | null;
  target_unit?: string | null;
  target_text?: string | null;
}): string | null {
  if (line.kind === "text") return kpiName(line.target_text) || null;
  return withUnit(line.target_value, line.target_unit);
}

/** "Scored from" in words, for a line: a KPI in words is always rated by hand. */
export function scoredFrom(line: { kind?: string | null; auto_source?: string | null }): string {
  if (line.kind === "text" || !line.auto_source) return tr("Set by hand");
  return tr(SOURCE_LABEL[line.auto_source] || line.auto_source);
}

/* ── One line, as the editor holds it ─────────────────────────────────── */

export type LineDraft = {
  kind: KpiKind;
  metric: string;
  target: string;
  unit: string;
  text: string;
  weight: string;
  source: string;
  scale?: number;
};

export const blankLine = (): LineDraft => ({
  kind: "numeric",
  metric: "",
  target: "",
  unit: "",
  text: "",
  weight: "",
  source: "",
});

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** A saved or proposed line, as the editor holds it. */
export function toDraft(l: KpiLineInput): LineDraft {
  return {
    kind: l.kind === "text" ? "text" : "numeric",
    metric: l.metric || "",
    target: str(l.target_value),
    unit: l.target_unit || "",
    text: l.target_text || "",
    weight: str(l.weight),
    source: l.auto_source || "",
    scale: l.scale_max == null ? undefined : Number(l.scale_max),
  };
}

/** What the editor sends: only what the line's kind uses. */
export function toInput(d: LineDraft): KpiLineInput {
  const weight = d.weight.trim() === "" ? null : Number(d.weight);
  const base = {
    metric: d.metric.trim(),
    kind: d.kind,
    weight: Number.isFinite(weight) ? weight : null,
    ...(d.scale ? { scale_max: d.scale } : {}),
  };
  if (d.kind === "text") {
    return { ...base, target_value: null, target_unit: null, target_text: d.text.trim() || null, auto_source: null };
  }
  const target = d.target.trim() === "" ? null : Number(d.target);
  return {
    ...base,
    target_value: Number.isFinite(target) ? target : null,
    target_unit: (d.unit || null) as KpiUnit | null,
    target_text: null,
    auto_source: (d.source || null) as KpiSource | null,
  };
}

/** The weights of the lines that have a metric, added up. */
export function weightTotal(lines: LineDraft[]): number {
  const sum = lines.filter((l) => l.metric.trim()).reduce((n, l) => n + (Number(l.weight) || 0), 0);
  return Math.round(sum * 100) / 100;
}
