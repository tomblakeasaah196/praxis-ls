/**
 * The assignee search, shared by the Tasks dialog, the Analytics employee
 * filter and the event dialog's Invite (audit item 44). The lookup it reads,
 * and why it is not `/employees`, are in assignees.ts.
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
  about,
  placeholder,
  onPick,
  disabled,
  exclude,
}: {
  id: string;
  label: string;
  /** Behind the label's ⓘ. */
  about?: string;
  placeholder?: string;
  onPick: (assignee: Assignee) => void;
  disabled?: boolean;
  /** User ids already chosen (an event's guests), left out of the results
   *  rather than offered for the server to refuse as a duplicate. */
  exclude?: ReadonlySet<string>;
}) {
  const pick = React.useCallback((row: Row) => onPick(toAssignee(row)), [onPick]);
  // Keyed on the ids, not the Set: a caller that builds a new Set each render
  // would otherwise hand the search a new filter, and a new fetch, every time.
  const excludeKey = exclude ? [...exclude].sort().join(",") : "";
  const filter = React.useMemo(() => {
    if (!excludeKey) return undefined;
    const ids = new Set(excludeKey.split(","));
    return (row: Row) => !ids.has(String(row.user_id));
  }, [excludeKey]);
  return (
    <Field label={label} htmlFor={id} about={about}>
      <SearchSelect
        id={id}
        path={ASSIGNEES_PATH}
        label={label}
        placeholder={placeholder}
        disabled={disabled}
        getKey={keyOf}
        getLabel={labelOf}
        filter={filter}
        onSelect={pick}
      />
    </Field>
  );
}
