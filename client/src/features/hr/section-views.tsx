/**
 * Views INSIDE one Empower tab, bound to `?view=`.
 *
 * The lean round of 4 Dec 2026 took Empower from twelve tabs to eight. The
 * owner's words: "Can Talent Pool be a tab under Vacancies ... Then SOPs and
 * Trainings together. We try to make everything lean please." What used to be
 * a tab of its own is now a view of the tab it belongs with:
 *
 *   Employees        Staff · Contracts
 *   Training & SOPs  Trainings · Procedures · Onboarding · House Rules
 *
 * (Recruitment keeps its own switch in vacancy.tsx: Board · Candidates ·
 * Talent Pool.) The old addresses redirect here, in app.tsx.
 *
 * A view is offered only to someone who holds its module, the same rule the
 * hub applies to its tabs: contracts are MOD-12, trainings MOD-18, procedures,
 * onboarding and house rules MOD-16. A view nobody may open is never the one
 * shown; the first one they may open is.
 */
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { useUrlTab } from "@/lib/use-url-tab";
import { useCanUseModule } from "@/lib/route-access";

/** The query parameter, named once. The hub's own tabs are the path. */
export const VIEW_PARAM = "view";

export const PEOPLE_VIEW_TABS = ["staff", "contracts"] as const;
export type PeopleView = (typeof PEOPLE_VIEW_TABS)[number];

export const TRAINING_VIEW_TABS = ["trainings", "procedures", "onboarding", "rules"] as const;
export type TrainingView = (typeof TRAINING_VIEW_TABS)[number];

type Option<T extends string> = { value: T; label: string; allowed: boolean };

/**
 * The URL view, narrowed to the ones this person may open. Returns the view to
 * render, the setter, and the options to draw (empty when there is only one,
 * because a switch with one position is clutter).
 */
function useViews<T extends string>(
  tabs: readonly T[],
  fallback: T,
  options: Option<T>[],
): [T, (v: T) => void, { value: T; label: string }[]] {
  const [raw, setView] = useUrlTab<T>(tabs, fallback, VIEW_PARAM);
  const open = options.filter((o) => o.allowed);
  const view = open.some((o) => o.value === raw) ? raw : open[0]?.value ?? raw;
  const shown = open.length > 1 ? open.map(({ value, label }) => ({ value, label })) : [];
  return [view, setView, shown];
}

export function usePeopleView() {
  const staff = useCanUseModule("MOD-02");
  const contracts = useCanUseModule("MOD-12");
  return useViews<PeopleView>(PEOPLE_VIEW_TABS, "staff", [
    { value: "staff", label: tr("Staff"), allowed: staff },
    { value: "contracts", label: tr("Contracts"), allowed: contracts },
  ]);
}

export function useTrainingView() {
  const trainings = useCanUseModule("MOD-18");
  const sops = useCanUseModule("MOD-16");
  return useViews<TrainingView>(TRAINING_VIEW_TABS, "trainings", [
    { value: "trainings", label: tr("Trainings"), allowed: trainings },
    { value: "procedures", label: tr("Procedures"), allowed: sops },
    { value: "onboarding", label: tr("Onboarding"), allowed: sops },
    { value: "rules", label: tr("House Rules"), allowed: sops },
  ]);
}

/** The switch itself, drawn under the hub's tab bar. Nothing when one view. */
function ViewSwitch<T extends string>({
  label,
  state,
}: {
  label: string;
  state: [T, (v: T) => void, { value: T; label: string }[]];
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
