/**
 * A new password, saying what it still needs while it is typed, so Save is
 * never pressed on a password the server will refuse.
 */
import { Field } from "@/components/ui";
import { passwordNeeds } from "@/lib/password";

export function PasswordField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const needs = passwordNeeds(value);
  return (
    <div>
      <Field label={label}>
        <input type="password" value={value} autoComplete="new-password" onChange={(e) => onChange(e.target.value)} />
      </Field>
      <div role="status" className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
        {value && needs.length ? `Still needs ${needs.join(", ")}.` : value ? "Strong enough." : ""}
      </div>
    </div>
  );
}
