/** What an approval is about, in the reader's words: the queue's own rows, and the Control Tower's. */
import { daysText, leaveKindLabel, periodText } from "@/features/hr/leave-model";
import { humanizeRef } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { recordKind, recordLabel, recordLine, whoseRecord, type RecordFacts } from "@/lib/record-label";
import { subjectOf } from "@/lib/server-words";

export type ApprovalRecord = {
  entity_ref?: string | null;
  leave_kind?: string | null;
  leave_employee?: string | null;
  leave_starts?: string | null;
  leave_ends?: string | null;
  leave_type?: string | null;
  leave_days?: number | string | null;
  subject?: string | null;
  subject_fr?: string | null;
  entity_label?: string | null;
  raised_by_name?: string | null;
  /** Whose money record it is, how much and of what day (INV-05). */
  entity_facts?: RecordFacts | null;
  amount_xaf?: number | string | null;
};

/** Human title + subtitle for an approval row's entity (leave summary, else humanised ref). `why`: what its author wrote for the approver (BIL-17). */
export function approvalRecord(r: ApprovalRecord): { title: string; sub?: string; why?: string } {
  if (r.leave_employee) {
    // The type and the number of days, not only the word Leave (TIM-18).
    const kind = (r.leave_kind || "leave") === "leave" && r.leave_type ? tr(r.leave_type) : leaveKindLabel(r.leave_kind);
    // "from 03/07/2026 to 05/07/2026": words, never a dash (Control audit A-08).
    const dates = periodText(r.leave_starts, r.leave_ends);
    const days = Number(r.leave_days) > 0 ? daysText(r.leave_days) : "";
    return { title: `${kind} · ${r.leave_employee}`, sub: [dates, days].filter(Boolean).join(", ") || undefined };
  }
  const raised = r.raised_by_name ? tv("Raised by {{name}}", { name: r.raised_by_name }) : undefined;
  // A master-data change names the record and the change (audit A-05). The next
  // version of a costing names itself too, and has a client besides (E2E-112).
  if (r.subject) return { title: subjectOf(r), sub: [whoseRecord(r.entity_facts), raised].filter(Boolean).join(" · ") || undefined };
  if (r.entity_facts) {
    const { title, amount, day } = recordLine(r.entity_ref, r.entity_facts, r.amount_xaf, r.entity_label);
    const reason = r.entity_facts.off_quotation;
    return {
      title,
      sub: [amount, day, raised].filter(Boolean).join(" · ") || undefined,
      why: reason && tv("Differs from the quotation: {{reason}}", { reason }),
    };
  }
  if (r.entity_label) return { title: recordLabel(r.entity_label), sub: raised };
  return { title: refTitle(r.entity_ref), sub: raised };
}

/**
 * The same on one line, for a list with no column of its own for the amount (the
 * Control Tower's window). An invoice has no total of its own until it is posted:
 * what was sent for approval says it. A record that keeps its amount to itself
 * (a payroll, a salary advance) names no currency, and nothing is said for it.
 */
export function approvalLine(r: ApprovalRecord): string {
  if (r.leave_employee || !r.entity_facts) return approvalRecord(r).title;
  if (r.subject) return [subjectOf(r), whoseRecord(r.entity_facts)].filter(Boolean).join(" · ");
  const own = r.entity_facts;
  const asked = own.amount === undefined && own.currency === "XAF" && Number(r.amount_xaf) ? { ...own, amount: r.amount_xaf ?? undefined } : own;
  const { title, amount, day } = recordLine(r.entity_ref, asked, null, r.entity_label);
  return [title, amount, day].filter(Boolean).join(" · ");
}

/**
 * A record's type and its own reference, never a piece of its id (E2E-24):
 * "Costing b9ed1e9e" told nobody which costing. A reference that is a
 * number or code ("dossier:SLAS-OPS-2026-0001") is kept; an id is not, and the
 * row's link opens the record itself.
 */
export function refTitle(ref?: string | null): string {
  if (!ref) return "";
  const i = ref.indexOf(":");
  const id = i === -1 ? "" : ref.slice(i + 1);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)) return humanizeRef(ref);
  return recordKind(ref);
}
