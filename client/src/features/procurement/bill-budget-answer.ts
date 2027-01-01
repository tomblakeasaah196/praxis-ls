/** Which budget line of its file a supplier's invoice line is for (INV-61): what the form reads, holds and saves. */
import { useResource } from "@/lib/use-resource";
import * as api from "@/lib/procurement-api";

/** What a line answers when no budget line is for it. */
export const NOT_BUDGETED = "none";

/** The budget lines of the chosen file. Null while they are read, empty when it has no approved costing. */
export function useBudgetLines(dossierId: string, exceptBill?: string) {
  const { data, error } = useResource<api.BillBudgetLine[]>(
    () => (dossierId ? api.billBudgetLines(dossierId, exceptBill) : Promise.resolve([])),
    [dossierId, exceptBill],
  );
  return { budget: dossierId ? data ?? null : [], error };
}

/** What a stored line answered, as the form holds it. */
export const budgetAsStored = (l: api.StoredBillLine) => l.costing_line_id ?? (l.not_budgeted ? NOT_BUDGETED : "");

/** What somebody chose, else the only budget line of the same charge. Empty: nobody can tell, so it is asked. */
export function budgetLineOf(line: { charge: string; budget: string }, budget: api.BillBudgetLine[] | null): string {
  if (!budget?.length) return "";
  if (line.budget === NOT_BUDGETED || budget.some((b) => b.costing_line_id === line.budget)) return line.budget;
  const same = line.charge ? budget.filter((b) => b.dictionary_item_id === line.charge) : [];
  return same.length === 1 ? same[0].costing_line_id : "";
}

/** As it is saved. Nothing is said of a file with no approved costing. */
export const budgetToSave = (answer: string) =>
  !answer ? {} : answer === NOT_BUDGETED ? { not_budgeted: true } : { costing_line_id: answer };
