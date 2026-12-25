/**
 * Role picker: the job titles this company already uses.
 *
 * The companion of `<DepartmentSelect>`. A training requirement, an SOP owner
 * and a session booking all say WHO by department and role, and until 4 Dec
 * 2026 the role was a free-text box. A requirement for "Forklift Operator"
 * never matched the staff recorded as "Forklift operator " and nobody was told
 * (the owner's ask: "a department picker ... or a role picker as well").
 *
 * The list is the distinct `job_title` values on active employee records,
 * narrowed to one department when the form already names one, because that is
 * the text every matching rule compares against (training.rules.js,
 * `requirementApplies`, case-insensitive and trimmed). Picking from it means
 * the rule and the roster can no longer disagree about spelling.
 *
 * A role nobody holds yet (the SOP for a post still being hired) is typed on
 * purpose, behind "Type another role", the same escape hatch DepartmentSelect
 * has for a department nobody drew.
 */
import * as React from "react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { useResource } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { jobTitlesOf, normTitle as norm } from "@/lib/job-titles";

export function JobTitleSelect({
  value,
  onChange,
  department,
  emptyLabel = "Every role",
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Narrow the list to one department's roles (its display name). */
  department?: string | null;
  /** What the blank choice means on this form ("Every role", "Nobody yet"). */
  emptyLabel?: string;
  id?: string;
}) {
  const staff = useResource(() => api.listAllEmployees(), []);
  const titles = React.useMemo(
    () => jobTitlesOf(staff.data || [], department),
    [staff.data, department],
  );
  const known = !value || titles.some((t) => norm(t) === norm(value));
  // A stored role that is not on today's list (typed earlier, or the last
  // person in it left) opens in the text box rather than reading as blank.
  const [typing, setTyping] = React.useState(false);
  const showInput = typing || (!staff.loading && !known);

  if (showInput) {
    return (
      <>
        <Input
          id={id}
          value={value}
          aria-label={tr("Role")}
          placeholder={tr("Warehouse Supervisor")}
          onChange={(e) => onChange(e.target.value)}
        />
        {titles.length > 0 && (
          <p className="micro mt-1">
            <button
              type="button"
              className="text-primary-ink underline underline-offset-2"
              onClick={() => {
                setTyping(false);
                onChange("");
              }}
            >
              {tr("Pick from the list instead")}
            </button>
          </p>
        )}
      </>
    );
  }

  return (
    <>
      <Select
        id={id}
        value={value ? titles.find((t) => norm(t) === norm(value)) || value : ""}
        aria-label={tr("Role")}
        onChange={(e) => {
          if (e.target.value === "__type") {
            setTyping(true);
            onChange("");
          } else onChange(e.target.value);
        }}
      >
        <option value="">{staff.loading ? tr("Loading roles…") : tr(emptyLabel)}</option>
        {titles.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
        <option value="__type">{tr("Type another role…")}</option>
      </Select>
      {staff.error && (
        <p className="micro mt-1 text-[rgb(var(--bad))]">
          {tr("Couldn't load the roles:")} {staff.error}
        </p>
      )}
    </>
  );
}
