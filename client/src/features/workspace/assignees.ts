/**
 * Who a task can be handed to: the assignee lookup (audit item 44).
 *
 * The Tasks dialog's assignee picker and the Analytics employee filter both
 * searched `/employees`, the employee master. That read needs HR's grant
 * (MOD-02), so for Operations, the people who hand work out, the box answered
 * 403 and offered nobody. It also returned a whole HR record to pick a name.
 *
 * `GET /workspace/tasks/assignees` is the narrow read: gated on My Workspace
 * `view`, which everyone using these screens holds, and answering only the
 * id and display name of ACTIVE logins. A task is assigned to a login
 * (`assigned_to` is a user id), so a login is what is picked.
 *
 * Both screens draw it through `AssigneePicker` (assignee-picker.tsx), so they
 * cannot drift apart again: one path, one row shape, one control.
 */
import { tr } from "@/lib/i18n";

/** The lookup's path. `?q=` narrows by name and `&limit=` caps the page. */
export const ASSIGNEES_PATH = "/workspace/tasks/assignees";

/** One person a task can be handed to. Nothing else of them is sent. */
export type Assignee = { user_id: string; full_name: string | null };

/** A row of the lookup as the picker hands it back. */
export function toAssignee(row: Record<string, unknown>): Assignee {
  return {
    user_id: String(row.user_id),
    full_name: typeof row.full_name === "string" && row.full_name ? row.full_name : null,
  };
}

/** The name a person is shown by, or a sentence when the login has none. */
export function assigneeLabel(a: Pick<Assignee, "full_name">): string {
  return a.full_name || tr("Unnamed user");
}
