/**
 * The view switch drawn under the Empower tab bar (Employees, Training & SOPs).
 * The views, their modules and the URL binding are in section-views.ts.
 */
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { usePeopleView, useTrainingView, type ViewState } from "./section-views";

/** The switch itself, drawn under the hub's tab bar. Nothing when one view. */
function ViewSwitch<T extends string>({
  label,
  state,
}: {
  label: string;
  state: ViewState<T>;
}) {
  const [value, onChange, options] = state;
  if (options.length < 2) return null;
  return (
    <div className="mb-3">
      <Segmented label={label} value={value} onChange={onChange} options={options} />
    </div>
  );
}

export function PeopleViews() {
  return <ViewSwitch label={tr("Employees view")} state={usePeopleView()} />;
}

export function TrainingViews() {
  return <ViewSwitch label={tr("Training & SOPs view")} state={useTrainingView()} />;
}
