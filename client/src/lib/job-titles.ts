/**
 * The roles (job titles) a company uses, read from its staff records. Shared by
 * `<JobTitleSelect>` and the session roster's "book by role", so both list the
 * same spellings the training rules match against.
 */
import type * as api from "@/lib/hr-api";

export const normTitle = (v: string | null | undefined) => (v || "").trim().toLowerCase();

/** The distinct job titles, first spelling wins, sorted for reading. */
export function jobTitlesOf(
  employees: Pick<api.Employee, "job_title" | "department" | "is_active">[],
  department?: string | null,
): string[] {
  const seen = new Map<string, string>();
  for (const e of employees) {
    if (e.is_active === false) continue;
    if (department && normTitle(e.department) !== normTitle(department)) continue;
    const t = (e.job_title || "").trim();
    if (t && !seen.has(normTitle(t))) seen.set(normTitle(t), t);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
