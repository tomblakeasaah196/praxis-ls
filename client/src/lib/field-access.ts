/**
 * "May this person see margins?" and the other Field Visibility questions.
 *
 * Field Visibility (Settings) hides single figures per role: a salary, a
 * supplier's rate, a file's margin. Nulling one figure on a screen is the
 * server's job and needs nothing here. This is for a view that exists ONLY to
 * show the hidden thing, such as a margin report: it should not be offered to
 * someone who would open it on a refusal.
 *
 * It decides what is drawn, never what is sent. The server refuses on its own.
 */
import { useAuth } from "@/app/auth/auth-context";

/** The keys, as `src/shared/rbac/field-mask.js` names them. */
export type FieldKey = "dossier.margin" | "employee.salary" | "supplier.cost_rate" | "gl.account";

/** True unless one of the person's roles hides this field. */
export function useSeesField(key: FieldKey): boolean {
  const { user } = useAuth();
  return !(user?.hidden_fields ?? []).includes(key);
}
