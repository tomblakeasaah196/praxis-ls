/**
 * HR — standard operating procedures, and the onboarding checklists that run
 * against them.
 *
 * ── WHAT AN SOP IS NOW (0704 / 10708) ─────────────────────────────────────
 *
 * A procedure is a DOCUMENT, not a title row. The New Procedure form collects the
 * facts the company knows — scope, owning role, effective date, the purpose in
 * the company's own words, and the steps they already have — and the AI writes
 * the prose AROUND those facts: standard sections (Purpose, Scope,
 * Responsibilities, Procedure, Records, Compliance), plain professional
 * English, never a clause the company didn't state. This is what a lateness
 * deduction is justified against, so a rule a model invented is one the
 * company never agreed and the system would then charge people for.
 *
 * Clicking any procedure in the list opens the generated document itself.
 */
import { useNavigate } from "react-router-dom";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { HouseRulesView } from "./house-rules";
import { OnboardingView } from "./onboarding";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useResource } from "@/lib/use-resource";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { num } from "@/lib/format";
import { shell } from "./shared";
import { type TrainingView } from "./section-views";
import { TrainingViews } from "./section-view-switch";
import { SopForm } from "./procedure-forms";
import { procedurePath } from "./procedure-words";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";

export const READINESS: { value: string; label: string; tone: Tone }[] = [
  { value: "ready_now", label: "Ready now", tone: "ok" },
  { value: "1_2_years", label: "1 to 2 years", tone: "warn" },
  { value: "3_plus_years", label: "3+ years", tone: "mute" },
];
export const readinessMeta = (v?: string | null) =>
  READINESS.find((r) => r.value === v);

export const eyebrow = <HubCrumb area="People & HR" to="/hr" />;

/* Procedures: the register of the versioned documents, a row per procedure
 * whatever its versions. The row opens the document (APP-51). */
function ProceduresView() {
  /* A page at a time, searched and filtered on the server. A new procedure is
     POST /sops, `create` on MOD-16. */
  const can = useCan("MOD-16");
  const navigate = useNavigate();
  const [creating, setCreating] = React.useState(false);
  const find = useListFilters(["state", "category"]);
  const paged = useRegister<api.SopDocument>(
    "/sops",
    find.asked,
    { opensBy: "-created_at", pageSize: PAGE_SIZE, pageInAddress: true },
  );
  const summary = useResource(() => api.sopSummary(), []);
  const refresh = useRecordRefresh([]);
  const opened = (sop: api.SopDocument) => {
    refresh();
    navigate(procedurePath(sop.sop_document_id));
  };
  const categories = summary.data?.categories ?? [];
  const cols: Column<api.SopDocument>[] = [
    {
      key: "title",
      label: tr("Title"),
      sort: "name",
      sortAs: "name",
      render: (r) => (
        <span className="font-medium text-foreground">{r.title || ""}</span>
      ),
    },
    {
      key: "doc_number",
      label: tr("Number"),
      render: (r) => <span className="num text-muted-foreground">{r.doc_number || ""}</span>,
    },
    {
      key: "category",
      label: tr("Category"),
      render: (r) => (
        <span className="text-muted-foreground">{r.category || ""}</span>
      ),
    },
    {
      key: "version_no",
      label: tr("Version"),
      className: "num text-right",
      render: (r) => num(r.version_no),
    },
    {
      key: "document",
      label: tr("Document"),
      // The row says whether the professional document exists yet — the one
      // thing a title row could never tell you (10708).
      render: (r) =>
        r.body_md ? (
          <Pill tone={r.ai_generated ? "blue" : "mute"}>
            {r.ai_generated ? tr("Drafted by Praxis AI") : tr("Written")}
          </Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{tr("Not written yet")}</span>
        ),
    },
    {
      key: "is_active",
      label: tr("Status"),
      render: (r) =>
        r.is_active !== false ? <Pill tone="ok">{trc("Active", "feminine")}</Pill> : <Pill tone="mute">{trc("Archived", "entity")}</Pill>,
    },
  ];
  return (
    <>
      <StateTiles
        value={find.asked.state}
        onPick={(state) => find.set("state", state)}
        tiles={[
          { value: "", label: tr("Procedures"), count: paged.figure("all") },
          { value: "ACTIVE", label: trc("Active", "feminine"), count: paged.figure("active"), tone: "ok" },
          { value: "UNWRITTEN", label: tr("Not Written Yet"), count: paged.figure("unwritten"), tone: "warn" },
          { value: "ARCHIVED", label: trc("Archived", "entity"), count: paged.figure("archived") },
        ]}
      />
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <SearchField {...find.search} label={tr("Search procedures")} placeholder={tr("Search by title or category…")} className="sm:max-w-sm" />
        {can("create") && <Button onClick={() => setCreating(true)}>{tr("New Procedure")}</Button>}
      </div>
      {categories.length > 1 ? (
        <div className="chips mb-3" role="group" aria-label={tr("Category")}>
          {["", ...categories].map((c) => (
            <button key={c} type="button" onClick={() => find.set("category", c)} aria-pressed={find.asked.category === c} className={`chip ${find.asked.category === c ? "on" : ""}`}>
              {c || tr("All")}
            </button>
          ))}
        </div>
      ) : null}
      <DataList
        {...paged.table}
        columns={cols}
        rowKey={(r) => r.sop_document_id}
        onRowClick={(r) => navigate(procedurePath(r.sop_document_id))}
        empty={{
          title: find.narrowed ? tr("No procedure matches that") : tr("No procedures yet"),
          hint: find.narrowed ? tr("Try a word from the title or another category.") : tr("Add your first procedure."),
        }}
      />
      {creating && (
        // Straight from the form into the document the AI just wrote.
        <SopForm onClose={() => setCreating(false)} onSaved={opened} />
      )}
    </>
  );
}

/* Onboarding lives in ./onboarding (0703) — checklists gained templates,
 * due dates, owners and a completion guard, which is more than fits beside the
 * SOP documents it used to share a file with. */

/** The three SOP views of Training & SOPs. The view comes from the URL
 *  (`?view=`, section-views.tsx): until 4 Dec 2026 this page kept it in local
 *  state behind chips, so nothing on it could be linked to. The header names
 *  the tab, as the ribbon does (UX-01); the view switch under it names the
 *  view, so the title no longer repeats it. */
export function SopsPage({ view }: { view: Exclude<TrainingView, "trainings"> }) {
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={eyebrow}
        title={tr("Training & SOPs")}
        description={tr("Standard operating procedures, onboarding checklists for new hires, and the house rules the system enforces.")}
      />
      <HubTabs />{" "}
      <TrainingViews />
      {view === "procedures" ? (
        <ProceduresView />
      ) : view === "onboarding" ? (
        <OnboardingView />
      ) : (
        /* The clauses the system enforces. Beside the documents rather than in
           attendance settings, because a lateness deduction IS a clause; see
           house-rules.tsx. */
        <HouseRulesView />
      )}
    </section>
  );
}
