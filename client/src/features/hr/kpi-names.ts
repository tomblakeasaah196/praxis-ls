/**
 * A KPI's name, and the sentence that says what good looks like, in the
 * reader's language when Praxis wrote them (packages/shared/rules/kpi-roles.js:
 * the company default and the ready-made roles). One a company typed, or edited,
 * stays as typed. "kpi" is the meaning a word has here: Attendance is a menu
 * elsewhere, and what a person is rated on in a review.
 */
import { kpiRoles } from "@shared";
import { trc } from "@/lib/i18n";

export const kpiName = (text?: string | null): string => (text && kpiRoles.isShipped(text) ? trc(text, "kpi") : text || "");
