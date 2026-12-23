/**
 * The answers on a service type's form: what is still wrong with them, and which
 * of them to send. Pure.
 *
 * WHAT IT DOES NOT DECIDE. The server's `shipment_details` checks every value
 * against its definition and has the last word. This says the same sentences
 * earlier, beside the control, so nobody walks to the end of three steps to be
 * sent back to the second.
 */
import type { DetailFieldDef, DetailForm } from "@/lib/operations-api";
import { missingRequired, type DetailValues } from "./detail-fields";

const isNumber = (f: DetailFieldDef) => f.data_type === "NUMBER" || f.data_type === "INTEGER";

function numberProblem(f: DetailFieldDef, value: unknown): string | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return "Enter a number.";
  if (f.data_type === "INTEGER" && !Number.isInteger(n)) return "Enter a whole number.";
  const { min, max } = f.validation ?? {};
  if (min !== undefined && n < min) return min === 0 ? "Enter zero or more." : "This number is too low.";
  if (max !== undefined && n > max) return "This number is too high.";
  return null;
}

/** What to say beside each control, by field key. Empty when there is nothing. */
export function answerProblems(form: DetailForm | null, values: DetailValues): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!form) return out;
  for (const f of missingRequired(form, values)) out[f.key] = ["Fill this in."];
  for (const f of form.groups.flatMap((g) => g.fields)) {
    const wrong = isNumber(f) ? numberProblem(f, values[f.key]) : null;
    if (wrong) out[f.key] = [wrong];
  }
  return out;
}

/**
 * Only what this service asks for. Somebody who changes the service half way
 * keeps every answer both services ask for, and the rest stays behind: the
 * server refuses an answer to a question the service does not put. A choice the
 * new list does not have is asked again.
 */
export function answersFor(form: DetailForm | null, values: DetailValues): DetailValues {
  if (!form) return {};
  const out: DetailValues = {};
  for (const f of form.groups.flatMap((g) => g.fields)) {
    if (f.is_readonly || !(f.key in values)) continue;
    const v = values[f.key];
    if (f.data_type === "SELECT" && v && f.options?.length && !f.options.some((o) => o.value === v)) continue;
    out[f.key] = v;
  }
  return out;
}

/**
 * What the server refused, by the control it is about. `.fields` is the canonical
 * shape (API F-2); `.details` is the deprecated alias, still read so an older
 * server's reply is not dropped on the floor. Only questions this form asks: a
 * refusal about anything else has no control to stand beside.
 */
export function refusedFields(err: unknown, form: DetailForm | null): Record<string, string[]> {
  const e = err as { fields?: Record<string, string[]>; details?: Record<string, string[]> } | null;
  const said = e?.fields ?? e?.details;
  if (!said || typeof said !== "object") return {};
  const asked = new Set(form?.groups.flatMap((g) => g.fields.map((f) => f.key)));
  return Object.fromEntries(Object.entries(said).filter(([k, v]) => asked.has(k) && Array.isArray(v) && v.length));
}
