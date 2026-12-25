/**
 * The role picker: one chip per role, pressed when the person holds it.
 *
 * ONE PICKER, ONE SAVE. Roles are chosen in three places (New User, Edit User
 * and the person's Access page, USR-01 of 10/12/2026), and all three draw this
 * component and save through the same `PATCH /users/:id { role_ids }`. That
 * route carries every rule about roles on the server: nobody changes their own
 * roles, only a CEO gives the CEO role (D3 of the Control audit, 15/12/2026),
 * and the last CEO keeps it (app_user.service `assertMayChangeRoles`). The CEO
 * chip is not offered to anyone else, so the refusal is never met. A second save path would be a
 * second copy of those rules, and the one that drifts is the one nobody tests.
 */
import type { Role } from "./shared";
import { useShell } from "@/app/layout/shell-context";
import { roleName } from "@/lib/names";

export function RoleChips({
  roles,
  value,
  onChange,
  disabled,
  ...group
}: {
  roles: Role[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  /** What `<Field>` lends its single child, so the label names the group. */
  id?: string;
  "aria-labelledby"?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  const { access } = useShell();
  // Only a CEO gives the CEO role. Someone who already holds it keeps the chip
  // in view (pressed, and locked by the caller), so nothing they hold vanishes.
  const offered = roles.filter((r) => r.code !== "CEO" || access.isCeo || value.includes(r.role_id));
  const toggle = (roleId: string) =>
    onChange(value.includes(roleId) ? value.filter((x) => x !== roleId) : [...value, roleId]);
  return (
    <div {...group} role="group" className="flex flex-wrap gap-1.5 rounded-lg border p-2">
      {offered.map((r) => {
        const on = value.includes(r.role_id);
        return (
          <button
            key={r.role_id}
            type="button"
            aria-pressed={on}
            disabled={disabled || (r.code === "CEO" && !access.isCeo)}
            onClick={() => toggle(r.role_id)}
            className={`chip ${on ? "on" : ""}`}
          >
            {roleName(r.name)}
          </button>
        );
      })}
    </div>
  );
}

/** Same roles, any order. */
export function sameRoles(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((v, i) => v === y[i]);
}
