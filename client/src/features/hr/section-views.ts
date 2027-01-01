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
import { tr } from "@/lib/i18n";
import { useSearchParams } from "react-router-dom";
import { tabStep } from "@/lib/pressed-tab";
import { useListAsLeft } from "@/lib/record-360";
import { useUrlTab } from "@/lib/use-url-tab";
import { useCanUseModule } from "@/lib/route-access";
import { PROCEDURES_LIST } from "./procedure-words";

/** The query parameter, named once. The hub's own tabs are the path. */
export const VIEW_PARAM = "view";

export const PEOPLE_VIEW_TABS = ["staff", "contracts"] as const;
export type PeopleView = (typeof PEOPLE_VIEW_TABS)[number];

export const TRAINING_VIEW_TABS = ["trainings", "procedures", "onboarding", "rules"] as const;
export type TrainingView = (typeof TRAINING_VIEW_TABS)[number];

export type ViewState<T extends string> = [T, (v: T) => void, { value: T; label: string }[]];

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
): ViewState<T> {
  const [raw] = useUrlTab<T>(tabs, fallback, VIEW_PARAM);
  const [, setParams] = useSearchParams();
  // Each view is a list of its own: the search, the filters and the page of the one left stay behind.
  const setView = (next: T) => {
    if (next !== raw) setParams(next === fallback ? {} : { [VIEW_PARAM]: next }, tabStep());
  };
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

/**
 * The address a view was left at, for the link back of its records. Each view
 * is a list of its own, so the search of the one beside it never comes along.
 * `landsOn` is what the bare address shows this reader.
 */
const useViewAsLeft = (list: string, view: string, landsOn: string) =>
  useListAsLeft(list, (query) => (query.get(VIEW_PARAM) ?? landsOn) === view);

export const useContractsAsLeft = () =>
  useViewAsLeft("/hr/employees?view=contracts", "contracts", useCanUseModule("MOD-02") ? "staff" : "contracts");
export const useTrainingsAsLeft = () => useViewAsLeft("/hr/training", "trainings", "trainings");
export const useProceduresAsLeft = () =>
  useViewAsLeft(PROCEDURES_LIST, "procedures", useCanUseModule("MOD-18") ? "trainings" : "procedures");
