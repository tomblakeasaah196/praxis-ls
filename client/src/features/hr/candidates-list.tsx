/**
 * Everyone who applied, across every role (owner request, 1 Dec 2026).
 *
 * The board answers "where is each person on THIS role"; this answers "who
 * has applied, and who should I look at next", which is a question across
 * roles. Same data, the Vacancies page's List view.
 *
 * Loaded once and filtered in the browser: a tenant's whole applicant list is
 * hundreds of rows, not hundreds of thousands, and filtering locally makes the
 * role, stage and search filters instant and their counts honest. The server
 * caps the read (candidate.repo LIST, 2000) so that stays true.
 *
 * A table on a desktop with a column chooser, a sort and bulk moves; cards on
 * a phone. A row opens the candidate's page.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { DataList, type Column } from "@/components/data-list";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { BulkBar, ColumnsMenu } from "@/components/ui/table-controls";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useRowSelection } from "@/lib/use-row-selection";
import { useColumnVisibility } from "@/lib/use-column-visibility";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/candidate-api";
import type { Vacancy } from "@/lib/hr-api";
import { STAGE_LABEL, STAGE_TONE, salaryText } from "./candidate/stages";

type Row = api.CandidateRow;
type Sort = "recent" | "score" | "rating" | "name";

const SORTS: { value: Sort; label: string }[] = [
  { value: "recent", label: "Newest First" },
  { value: "score", label: "AI Match" },
  { value: "rating", label: "Scorecard" },
  { value: "name", label: "Name" },
];

function sortRows(rows: Row[], sort: Sort): Row[] {
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? -1 : Number(v));
  const out = [...rows];
  if (sort === "score") out.sort((a, b) => num(b.ai_score) - num(a.ai_score));
  else if (sort === "rating") out.sort((a, b) => num(b.rating) - num(a.rating));
  else if (sort === "name") out.sort((a, b) => a.full_name.localeCompare(b.full_name));
  else out.sort((a, b) => String(b.applied_at || b.created_at || "").localeCompare(String(a.applied_at || a.created_at || "")));
  return out;
}

function Score({ row }: { row: Row }) {
  if (typeof row.ai_score !== "number") return <span className="text-muted-foreground">{tr("Not scored")}</span>;
  // The tilde and the muted tone say "estimate, CV not read", as on the board.
  return (
    <Pill tone={row.ai_provisional === false ? "ok" : "mute"}>
      {row.ai_provisional === false ? "" : "~"}
      {row.ai_score}%
    </Pill>
  );
}

export function CandidatesList({
  vacancies,
  roleFilter,
  onRoleFilter,
}: {
  vacancies: Vacancy[];
  /** "" for every role, "none" for open applications, or a vacancy id. */
  roleFilter: string;
  onRoleFilter: (v: string) => void;
}) {
  const navigate = useNavigate();
  const can = useCan("MOD-11");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const data = useResource(() => api.listCandidates(), []);
  const [stage, setStage] = React.useState<string>("");
  const [q, setQ] = React.useState("");
  const [sort, setSort] = React.useState<Sort>("recent");
  const [busy, setBusy] = React.useState(false);

  const all = React.useMemo(() => data.data || [], [data.data]);
  const byRole = React.useMemo(
    () =>
      all.filter((r) =>
        !roleFilter ? true : roleFilter === "none" ? !r.vacancy_id : r.vacancy_id === roleFilter,
      ),
    [all, roleFilter],
  );
  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const hit = (r: Row) =>
      !needle ||
      [r.full_name, r.email, r.phone, r.vacancy_title, r.source, ...(r.skills || [])]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    return sortRows(byRole.filter((r) => (!stage || r.status === stage) && hit(r)), sort);
  }, [byRole, stage, q, sort]);

  const stageCount = (s: string) => byRole.filter((r) => r.status === s).length;
  const rowKey = React.useCallback((r: Row) => r.applicant_id, []);
  const selection = useRowSelection<Row>(rows, rowKey);

  const columns: Column<Row>[] = [
    {
      key: "full_name",
      label: tr("Candidate"),
      render: (r) => (
        <span className="block min-w-0">
          <span className="block truncate font-medium text-foreground">{r.full_name}</span>
          {r.other_applications > 0 && (
            <span className="micro normal-case">{tv("{{n}} other applications", { n: String(r.other_applications) })}</span>
          )}
        </span>
      ),
    },
    { key: "vacancy_title", label: tr("Role"), render: (r) => r.vacancy_title || <span className="text-muted-foreground">{tr("Open application")}</span> },
    { key: "status", label: tr("Stage"), render: (r) => <Pill tone={STAGE_TONE[r.status]}>{tr(STAGE_LABEL[r.status])}</Pill> },
    { key: "ai_score", label: tr("AI Match"), className: "num", render: (r) => <Score row={r} /> },
    { key: "rating", label: tr("Scorecard"), className: "num", render: (r) => (r.rating != null ? `${Number(r.rating).toFixed(1)}/5` : "") },
    { key: "applied_at", label: tr("Applied"), className: "num", render: (r) => (r.applied_at ? dateFmt(r.applied_at) : "") },
    { key: "source", label: tr("Source"), render: (r) => r.source || "" },
    { key: "email", label: tr("Email"), render: (r) => r.email || "" },
    { key: "phone", label: tr("Phone"), className: "num", render: (r) => r.phone || "" },
    {
      key: "experience_years",
      label: tr("Experience"),
      className: "num",
      render: (r) => (r.experience_years != null && r.experience_years !== "" ? tv("{{n}} yrs", { n: String(r.experience_years) }) : ""),
    },
    { key: "expected_salary", label: tr("Expected Salary"), className: "num", render: (r) => salaryText(r.expected_salary, r.vacancy_currency) || "" },
    { key: "next_interview_at", label: tr("Next Interview"), className: "num", render: (r) => (r.next_interview_at ? dateFmt(r.next_interview_at) : "") },
    { key: "document_count", label: tr("Documents"), className: "num", render: (r) => (r.cv_vault_id ? 1 : 0) + (r.document_count || 0) || "" },
  ];
  const cols = useColumnVisibility<Row>("hr.candidates.list", columns);

  async function bulk(status: api.Stage) {
    const ids = selection.selectedRows.map((r) => r.applicant_id);
    if (!ids.length) return;
    if (status === "REJECTED") {
      const ok = await confirm({
        title: tv("Reject {{n}} candidates?", { n: String(ids.length) }),
        body: tr("They move to Rejected on their roles. Nobody is emailed: write to them from each candidate's page if you want to."),
        confirmLabel: tr("Reject Them"),
        cancelLabel: tr("Keep Them"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await api.bulkStatus(ids, status);
      toast.success(
        r.failed.length
          ? tv("{{moved}} moved, {{failed}} could not be moved.", { moved: String(r.moved), failed: String(r.failed.length) })
          : tv("{{moved}} moved to {{stage}}.", { moved: String(r.moved), stage: tr(STAGE_LABEL[status]) }),
      );
      selection.clear();
      data.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const open = (r: Row) => navigate(`/hr/candidates/${encodeURIComponent(r.applicant_id)}`);
  const filtered = Boolean(stage || q.trim() || roleFilter);

  return (
    <div className="space-y-3">
      {confirmDialog}
      <div className="flex flex-wrap items-end gap-2">
        <Select
          aria-label={tr("Role")}
          value={roleFilter}
          onChange={(e) => onRoleFilter(e.target.value)}
          className="w-full sm:w-64"
        >
          <option value="">{tv("All roles ({{n}})", { n: String(all.length) })}</option>
          <option value="none">{tr("Open applications")}</option>
          {vacancies.map((v) => (
            <option key={v.vacancy_id} value={v.vacancy_id}>
              {v.title || v.vacancy_id.slice(0, 8)}
            </option>
          ))}
        </Select>
        <Select aria-label={tr("Stage")} value={stage} onChange={(e) => setStage(e.target.value)} className="w-full sm:w-48">
          <option value="">{tv("Every stage ({{n}})", { n: String(byRole.length) })}</option>
          {api.STAGES.map((s) => (
            <option key={s} value={s}>
              {tr(STAGE_LABEL[s])} ({stageCount(s)})
            </option>
          ))}
        </Select>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Search name, email, phone, skill…")}
          aria-label={tr("Search candidates")}
          className="w-full sm:w-72"
        />
        <Select aria-label={tr("Sort")} value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="w-full sm:w-44">
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {tr(s.label)}
            </option>
          ))}
        </Select>
        <ColumnsMenu state={cols} className="ml-auto" />
      </div>

      {data.error && <ErrorState message={data.error} />}
      {data.loading && !data.data && <LoadingRow />}

      {!data.loading && !data.error && (
        <ResponsiveList
          items={rows}
          empty={
            <EmptyState
              title={filtered ? tr("Nobody matches") : tr("No applicants yet")}
              action={
                filtered ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setStage("");
                      setQ("");
                      onRoleFilter("");
                    }}
                  >
                    {tr("Clear Filters")}
                  </Button>
                ) : undefined
              }
            />
          }
          renderItem={(r) => (
            <button type="button" className="block w-full text-left" onClick={() => open(r)}>
              <RecordCard
                title={r.full_name}
                subtitle={r.vacancy_title || tr("Open application")}
                pills={
                  <>
                    <Pill tone={STAGE_TONE[r.status]}>{tr(STAGE_LABEL[r.status])}</Pill>
                    <Score row={r} />
                  </>
                }
                meta={[
                  [tr("Applied"), r.applied_at ? dateFmt(r.applied_at) : ""],
                  [tr("Phone"), r.phone || ""],
                  [tr("Email"), r.email || ""],
                  ...(r.next_interview_at ? [[tr("Interview"), dateFmt(r.next_interview_at)] as [string, React.ReactNode]] : []),
                ]}
              />
            </button>
          )}
        >
          <DataList<Row>
            columns={cols.columns}
            rows={rows}
            error={null}
            loading={false}
            rowKey={rowKey}
            onRowClick={open}
            selection={can("edit") ? selection : undefined}
            selectionLabel={(r) => r.full_name}
            sticky
            freezeFirstColumn
            empty={{
              title: filtered ? tr("Nobody matches") : tr("No applicants yet"),
              action: filtered ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setStage("");
                    setQ("");
                    onRoleFilter("");
                  }}
                >
                  {tr("Clear Filters")}
                </Button>
              ) : undefined,
            }}
          />
        </ResponsiveList>
      )}

      {can("edit") && (
        <BulkBar
          count={selection.count}
          noun={tr("candidate")}
          nounPlural={tr("candidates")}
          onClear={selection.clear}
          actions={
            <>
              <Button size="sm" disabled={busy} onClick={() => void bulk("SHORTLISTED")}>
                {tr("Shortlist")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void bulk("INTERVIEWED")}>
                {tr("Mark Interviewed")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void bulk("TALENT_POOL")}>
                {tr("Talent Pool")}
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void bulk("REJECTED")}>
                {tr("Reject")}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
