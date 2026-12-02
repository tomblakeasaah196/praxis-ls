/**
 * The PATCH bodies the finance edit forms send.
 *
 * Each form turns a blank into "absent" (`x || undefined`), which is right for
 * a create and wrong for an edit: the API reads an absent key as "leave it
 * alone", so emptying the lender name or the notes and saving left the old
 * value in place, and it came back on the next open. On EDIT, a field the
 * operator emptied is sent as `null`, and only when the record held a value,
 * so a field the caller never saw is never wiped by a save.
 *
 * Only descriptive fields of records that are still editable live here (an
 * ACTIVE facility, a DRAFT expense). Amounts and accounts are never cleared.
 */
import type * as api from "@/lib/finance-api";
import { withClears } from "@/lib/clear-on-edit";

export type DebtDraft = {
  lender_name: string;
  interest_rate: string;
  started_on: string;
  due_on: string;
};

/** Edit Financing: the four terms the facility may still change. */
export function debtPatch(row: api.DebtEngagement, f: DebtDraft) {
  const payload = {
    lender_name: f.lender_name.trim() || undefined,
    interest_rate:
      f.interest_rate.trim() === "" ? undefined : Number(f.interest_rate),
    started_on: f.started_on || undefined,
    due_on: f.due_on || undefined,
  } as api.DebtPatch;
  return withClears(payload, row, [
    "lender_name",
    "interest_rate",
    "started_on",
    "due_on",
  ]);
}

/** Edit Expense on a DRAFT: only the notes are optional; the rest is required. */
export function officeExpenseNotesPatch(
  row: api.OfficeExpense | null,
  notes: string,
): { notes?: string | null } {
  const v = notes.trim() || undefined;
  if (!row) return { notes: v };
  return withClears({ notes: v } as { notes?: string | null }, row, ["notes"]);
}
