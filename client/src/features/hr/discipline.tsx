/**
 * HR Discipline (MOD-71, tracker I-07): ONE tab for the whole case.
 *
 *   raise a query  →  the employee answers in My HR  →  sanction or close
 *
 * The SmartLS CEO asked (meeting 03/12/2026) for Queries and Sanctions to be
 * one flow, so HR never switches screens between reading an answer and
 * deciding. Before this, the answer was not shown to HR at all, and a sanction
 * was a second form on a second tab that could not cite the query.
 *
 * The list is `GET /hr/discipline`: a query with the sanction that followed
 * it, or a sanction alone, each at its stage, server-paged (attendance raises
 * queries on its own, so this runs into the thousands). A row opens the case on
 * its own page (`discipline-case.tsx`, APP-51); `?query=` / `?sanction=`, which
 * alerts and bookmarks carried until 01/2027, still lead to it.
 *
 * The owner's rules (4 Dec 2026), from @praxis/shared hrDiscipline: Warning,
 * Reprimand, Suspension, Demotion or Dismissal (no fines: deductions belong to
 * payroll); a Suspension or Dismissal waits for the CEO unless the issuer may
 * approve; an answer deadline per query, 48 hours by default, after which HR
 * may act without an answer. Before it, a sanction says why it cannot wait.
 *
 * Since 22 Dec 2026 a sanction can also start from Praxis: the third lateness
 * query in three months prepares a formal warning, which waits here for HR to
 * issue it, change it or drop it. The employee hears of it only once issued.
 *
 * Employees see and answer their own cases in My HR (/workspace/my-hr?tab=discipline).
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { hrDiscipline } from "@praxis/shared";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordSheet } from "@/components/record-sheet";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { tenant } from "@/lib/api-client";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { DisciplineCase } from "./discipline-case";
import {
  DISCIPLINE_LIST,
  STAGE_LABEL,
  STAGE_TONE,
  caseRef,
  label,
  type CaseKind,
  type CaseRow,
  type Stage,
  type Summary,
} from "./discipline-cases";
import { NewQueryDialog, SanctionDialog } from "./discipline-forms";
import { endEmploymentPath, sanctionStatusLabel, sanctionTypeLabel } from "./discipline-model";

type CaseView = hrDiscipline.CaseView;

const VIEWS: { value: CaseView; label: string }[] = [
  { value: "open", label: "Open_state" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

/** The totals: what is open, and what each part of it waits for. */
const WAITING: { stage: Stage; tone: "warn" | "bad" | "info" }[] = [
  { stage: "TO_DECIDE", tone: "warn" },
  { stage: "OVERDUE", tone: "bad" },
  { stage: "AWAITING_APPROVAL", tone: "warn" },
  { stage: "AWAITING_ANSWER", tone: "info" },
];

const rowRef = (r: CaseRow): string => caseRef(r.kind === "QUERY" ? "query" : "sanction", r.case_id);

export function DisciplinePage() {
  const can = useCan("MOD-71");
  const canEmployees = useCan("MOD-02");
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  // One filter for the totals and the switch: what is open, everything, or one stage of it.
  const find = useListFilters(["show"], { show: "open" });
  const { show } = find.asked;
  const view = VIEWS.find((v) => v.value === show)?.value;
  /** Pressed again, it goes back to the open cases. */
  const showOnly = (picked: string) => {
    const next = picked === show ? "open" : picked;
    if (next !== show) find.set("show", next);
  };

  // What is open comes by stage, what needs HR first (STAGE_ORDER on the server).
  const byStage = view === "open";
  const cases = useRegister<CaseRow>(
    "/hr/discipline",
    { view: view ?? "all", stage: view ? undefined : show, q: find.asked.q },
    { opensBy: byStage ? "" : "-created_at", opensAs: byStage ? tr("By Stage") : undefined, pageSize: 25, bringForward: false, pageInAddress: true },
  );
  // `fresh`: an employee's answer arrives from My HR, so a cached count would
  // still say "Awaiting Answer" when HR comes back to the tab.
  const { q } = find.asked;
  const summary = useResource<Summary>(() => tenant(`/hr/discipline/summary${q ? `?q=${encodeURIComponent(q)}` : ""}`), [q], { fresh: true });
  const waiting = (stage: Stage) => summary.data?.[stage] || 0;

  const { sheetId, sheetRecord, openRecord, closeSheet } = useRecordOpener(DISCIPLINE_LIST, cases.rows, rowRef);
  const [creating, setCreating] = React.useState(false);
  const [sanctioning, setSanctioning] = React.useState(false);

  /** A case by its address, for one that is not a row of this page. On a phone it opens over the list. */
  const openCase = (kind: CaseKind, id: string, replace = false) =>
    navigate(`${DISCIPLINE_LIST}?focus=${encodeURIComponent(caseRef(kind, id))}`, { replace });

  // The addresses of before 01/2027, in alerts already sent and in bookmarks.
  const oldQuery = params.get("query");
  const oldSanction = params.get("sanction");
  const old = oldQuery ? caseRef("query", oldQuery) : oldSanction ? caseRef("sanction", oldSanction) : null;
  React.useEffect(() => {
    if (old) navigate(`${DISCIPLINE_LIST}?focus=${encodeURIComponent(old)}`, { replace: true });
  }, [old, navigate]);

  const refresh = () => {
    cases.reload();
    summary.reload();
  };

  const columns: Column<CaseRow>[] = [
    {
      key: "employee_name",
      label: tr("Employee"),
      render: (r) => <span className="font-medium">{r.employee_name || tr("Unknown")}</span>,
    },
    {
      key: "title",
      label: tr("Case"),
      render: (r) => (
        <span className="block max-w-md">
          <span className="block truncate">{r.title}</span>
          <span className="micro">
            {r.kind === "QUERY" ? tr("Query") : tr("Sanction")}
            {r.sanction_type ? `: ${sanctionTypeLabel(r.sanction_type)}` : ""}
            {r.sanction_status === "PROPOSED" || r.sanction_status === "DROPPED" ? `, ${sanctionStatusLabel(r.sanction_status).toLowerCase()}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "stage",
      label: tr("Stage"),
      render: (r) => <Pill tone={STAGE_TONE[r.stage]}>{label(STAGE_LABEL, r.stage)}</Pill>,
    },
    {
      key: "due_at",
      label: tr("Answer By"),
      sort: "due_at",
      sortAs: "due",
      render: (r) => <span className="num">{r.due_at && r.kind === "QUERY" ? dateTimeFmt(r.due_at) : ""}</span>,
    },
    {
      key: "created_at",
      label: tr("Raised"),
      sort: "created_at",
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Discipline")}
        description={tr("Raise a query, read the employee's answer, then sanction or close it, in one place. Suspensions and dismissals wait for the CEO's approval.")}
        action={
          can("create") && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setSanctioning(true)}>
                {tr("Record Sanction")}
              </Button>
              <Button onClick={() => setCreating(true)}>{tr("New Query")}</Button>
            </div>
          )
        }
      />
      <HubTabs />
      <StateTiles
        value={show}
        onPick={showOnly}
        tiles={[
          { value: "open", label: tr("Open Cases"), count: WAITING.reduce((sum, { stage }) => sum + waiting(stage), 0) },
          ...WAITING.map(({ stage, tone }) => ({ value: stage, label: tr(STAGE_LABEL[stage]), count: waiting(stage), tone })),
        ]}
      />
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <SearchField {...find.search} label={tr("Search employee or subject")} placeholder={tr("Search by employee or subject…")} className="sm:max-w-sm" />
        <Segmented
          label={tr("Show")}
          value={view ?? "all"}
          options={VIEWS.map((v) => ({ value: v.value, label: tr(v.label) }))}
          onChange={showOnly}
        />
      </div>
      <DataList
        {...cases.table}
        columns={columns}
        rowKey={rowRef}
        onRowClick={openRecord}
        empty={{ title: !find.narrowed ? tr("Nothing open") : tr("No cases match") }}
      />

      {creating && (
        <NewQueryDialog
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            toast.success(tr("Query sent"));
            refresh();
            openCase("query", id);
          }}
        />
      )}
      {sanctioning && (
        <SanctionDialog
          from={null}
          onClose={() => setSanctioning(false)}
          onSaved={(row) => {
            setSanctioning(false);
            toast.success(tr("Sanction recorded"));
            refresh();
            // A dismissal is only half done here: the last day, the login and
            // the contract are End Employment, on the person's page (TIM-16).
            if (row.type === "DISMISSAL" && row.status === "ACTIVE" && canEmployees("edit")) navigate(endEmploymentPath(row.employee_id));
            else openCase("sanction", row.hr_sanction_id);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord?.employee_name || tr("Case")} onClose={closeSheet}>
          {(named) => <DisciplineCase caseId={sheetId} variant="modal" onNamed={named} onChanged={refresh} />}
        </RecordSheet>
      ) : null}
    </section>
  );
}
