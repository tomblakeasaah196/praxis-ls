/**
 * What a KPI line is, and how its target reads (15460).
 *
 * A KPI is a NUMBER (a target in a unit, perhaps scored from evidence) or WORDS
 * (what good looks like, rated by hand by the reviewer), each with a weight.
 * A numeric target reads with its unit: "1 hour", "80 %", "250,000 XAF".
 */
import type { KpiKind, KpiSource, KpiUnit } from "@/lib/hr-api";
import { tr, tv } from "@/lib/i18n";
import { num } from "@/lib/format";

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
  if (line.kind === "text") return line.target_text ? line.target_text : null;
  return withUnit(line.target_value, line.target_unit);
}

/** "Scored from" in words, for a line: a KPI in words is always rated by hand. */
export function scoredFrom(line: { kind?: string | null; auto_source?: string | null }): string {
  if (line.kind === "text" || !line.auto_source) return tr("Set by hand");
  return tr(SOURCE_LABEL[line.auto_source] || line.auto_source);
}
