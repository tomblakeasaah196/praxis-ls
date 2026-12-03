/**
 * The contract editor's state, as the server wants it back (14830). Plain
 * functions, kept out of the component files so fast refresh keeps working
 * and the mapping can be tested on its own.
 */
import type { ContractClause, ContractClauseState, ContractDraftState, ContractFieldDef } from "@/lib/hr-api";

/** What the server stores for a clause: the editable parts, nothing derived. */
export const storedClauses = (list: ContractClauseState[]): ContractClause[] =>
  list.map((c) => ({
    key: c.key,
    title: c.title,
    body: c.body,
    enabled: c.enabled !== false,
    ...(c.custom && c.term && c.term !== "any" ? { term: c.term } : {}),
  }));

/** A probation, as the editor holds it. */
export type Probation = { amount: number | null; unit: "days" | "months" };

/** The contract columns a field can stand for, besides `fields`. */
type ColumnPatch = Pick<
  ContractDraftState,
  | "job_title"
  | "place_of_work"
  | "professional_category"
  | "effective_on"
  | "end_on"
  | "gross_salary"
  | "notice_days"
  | "probation_months"
  | "probation_days"
>;

export const blank = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && !v.trim()) || (typeof v === "number" && Number.isNaN(v));

export const toNum = (v: unknown): number | null => {
  if (blank(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * The typed values, split into what goes in `fields` and what goes in a
 * column. A blank typed value is dropped from `fields` (the value falls back
 * to the file) and sent as null to a column (cleared rather than kept).
 */
export function toPayload(
  typed: Record<string, unknown>,
  catalog: ContractFieldDef[],
): { fields: Record<string, string | number | boolean | null>; columns: ColumnPatch } {
  const byKey = new Map(catalog.map((f) => [f.key, f]));
  const fields: Record<string, string | number | boolean | null> = {};
  const columns: ColumnPatch = {};
  for (const [key, value] of Object.entries(typed)) {
    const def = byKey.get(key);
    if (!def || def.computed) continue;
    if (!def.column) {
      if (blank(value)) continue;
      fields[key] = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : String(value);
      continue;
    }
    switch (def.column) {
      case "probation": {
        const p = (value || null) as Probation | null;
        const amount = p ? toNum(p.amount) : null;
        columns.probation_months = p && p.unit === "months" ? amount : null;
        columns.probation_days = p && p.unit === "days" ? amount : null;
        break;
      }
      case "notice_days":
        columns.notice_days = toNum(value);
        break;
      case "gross_salary":
        columns.gross_salary = toNum(value);
        break;
      case "effective_on":
      case "end_on":
        columns[def.column] = blank(value) ? null : String(value);
        break;
      case "job_title":
      case "place_of_work":
      case "professional_category":
        columns[def.column] = blank(value) ? null : String(value);
        break;
      default:
        break;
    }
  }
  return { fields, columns };
}

/**
 * What the contract holds as typed, for the editor to start from: its own
 * `fields`, and its columns where they are set.
 */
export function typedFrom(
  contract: Record<string, unknown>,
  catalog: ContractFieldDef[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const own = contract.fields && typeof contract.fields === "object" ? (contract.fields as Record<string, unknown>) : {};
  for (const def of catalog) {
    if (def.computed) continue;
    if (!def.column) {
      if (!blank(own[def.key])) out[def.key] = own[def.key];
      continue;
    }
    if (def.column === "probation") {
      const days = toNum(contract.probation_days);
      const months = toNum(contract.probation_months);
      if (days) out[def.key] = { amount: days, unit: "days" } satisfies Probation;
      else if (months) out[def.key] = { amount: months, unit: "months" } satisfies Probation;
      continue;
    }
    const v = contract[def.column];
    if (!blank(v)) out[def.key] = typeof v === "string" && def.type === "date" ? v.slice(0, 10) : v;
  }
  return out;
}
