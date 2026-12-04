/** People & HR — one hub, deep-linkable tabs (the old /hr/<screen> paths resolve
 *  as sections). Mirrors FleetHub / WarehouseHub.
 *
 *  Nine tabs since the lean round of 4 Dec 2026, down from twelve: Organisation
 *  (the company chart, with every employee) arrived after Employees. Contracts
 *  is a view of Employees, Talent Pool a view of Recruitment, and SOPs and
 *  Trainings one tab; see section-views.tsx. The old paths redirect (app.tsx). */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { EmployeesPage } from "./employee-360";
import { DisciplinePage } from "./discipline";
import { OrganisationPage } from "./organisation";
import { PayrollPage } from "./payroll";
import { VacanciesPage } from "./vacancy";
import { ContractsPage } from "./contracts";
import { AppraisalsPage } from "./appraisal";
import { AttendancePage } from "./attendance";
import { LeavePage } from "./leave";
import { TrainingsPage } from "./trainings";
import { SopsPage } from "./sops";
import { usePeopleView, useTrainingView } from "./section-views";

/** Employees: the staff list, or the contracts register beside it. */
function PeopleTab() {
  const [view] = usePeopleView();
  return view === "contracts" ? <ContractsPage /> : <EmployeesPage />;
}

/** Training & SOPs: sessions, or the procedures, onboarding and house rules. */
function TrainingTab() {
  const [view] = useTrainingView();
  return view === "trainings" ? <TrainingsPage /> : <SopsPage view={view} />;
}

export function HrHub() {
  return (
    <TabbedHub
      eyebrow="People & HR"
      basePath="/hr"
      tabs={hubTabs("/hr", {
        employees: PeopleTab,
        organisation: OrganisationPage,
        payroll: PayrollPage,
        recruitment: VacanciesPage,
        appraisals: AppraisalsPage,
        discipline: DisciplinePage,
        attendance: AttendancePage,
        leave: LeavePage,
        training: TrainingTab,
      })}
    />
  );
}
