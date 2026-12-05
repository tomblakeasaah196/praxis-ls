/** What a KPI line is scored from. `null` is "a person types the figure". */
import type { KpiSource } from "@/lib/hr-api";

export const SOURCE_LABEL: Record<string, string> = {
  attendance_punctuality: "Punctuality",
  attendance_absence: "Absence",
  rule_breaches: "Rule Breaches",
  training_completion: "Training Completion",
  kpi_attainment: "Target Attainment",
};
export const SOURCES = Object.keys(SOURCE_LABEL) as KpiSource[];
