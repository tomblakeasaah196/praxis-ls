/**
 * The assignee search, shared by the Tasks dialog and the Analytics employee
 * filter (audit item 44). The lookup it reads, and why it is not
 * `/employees`, are in assignees.ts.
 */
import * as React from "react";
import { Field } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import type { Row } from "@/components/ui/search-select";
import { ASSIGNEES_PATH, assigneeLabel, toAssignee } from "./assignees";
import type { Assignee } from "./assignees";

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
