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
 * Both screens draw it through `AssigneePicker`, so they cannot drift apart
 * again: one path, one row shape, one control.
 */
import * as React from "react";
import { Field } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import type { Row } from "@/components/ui/search-select";
import { tr } from "@/lib/i18n";

/** The lookup's path. `?q=` narrows by name and `&limit=` caps the page. */
export const ASSIGNEES_PATH = "/workspace/tasks/assignees";

/** One person a task can be handed to. Nothing else of them is sent. */
export type Assignee = { user_id: string; full_name: string | null };

/** A row of the lookup as the picker hands it back. */
export function toAssignee(row: Row): Assignee {
  return {
    user_id: String(row.user_id),
    full_name: typeof row.full_name === "string" && row.full_name ? row.full_name : null,
  };
}

/** The name a person is shown by, or a sentence when the login has none. */
export function assigneeLabel(a: Pick<Assignee, "full_name">): string {
  return a.full_name || tr("Unnamed user");
}

const keyOf = (row: Row) => String(row.user_id);
const labelOf = (row: Row) => assigneeLabel(toAssignee(row));

/**
 * A labelled search over the assignee lookup. It holds no selection of its
 * own: the caller shows who was picked (with a way to clear it) and draws
 * this again when nobody is.
 */
export function AssigneePicker({
  id,
  label,
  placeholder,
  onPick,
  disabled,
}: {
  id: string;
  label: string;
  placeholder?: string;
  onPick: (assignee: Assignee) => void;
  disabled?: boolean;
}) {
  const pick = React.useCallback((row: Row) => onPick(toAssignee(row)), [onPick]);
  return (
    <Field label={label} htmlFor={id}>
      <SearchSelect
        id={id}
        path={ASSIGNEES_PATH}
        label={label}
        placeholder={placeholder}
        disabled={disabled}
        getKey={keyOf}
        getLabel={labelOf}
        onSelect={pick}
      />
    </Field>
  );
}
