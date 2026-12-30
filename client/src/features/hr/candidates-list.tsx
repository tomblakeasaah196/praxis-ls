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
import { DataList, sortsOf, type Column } from "@/components/data-list";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { ResponsiveList, RecordCard } from "@/components/ui/responsive-list";
import { BulkBar, ColumnsMenu } from "@/components/ui/table-controls";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useRowSelection } from "@/lib/use-row-selection";
import { useColumnVisibility } from "@/lib/use-column-visibility";
import { useListOrder } from "@/lib/list-order";
import { useResource, useListPaged, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { Pagination } from "@/components/ui/pagination";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { useCan } from "@/lib/route-access";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/candidate-api";
import type { Vacancy } from "@/lib/hr-api";
import { STAGE_LABEL, STAGE_TONE, salaryText, sourceLabel, yearsText } from "./candidate/stages";

type Row = api.CandidateRow;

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
  /*
   * READ A PAGE AT A TIME. The list used to fetch up to five hundred applicants
   * and filter, search and sort them in the browser, so the five hundred and
   * first was never there and nothing said so. Role, stage, search and sort are
   * the server's now; the stage counts beside the filter come from their own
   * call, because a page of twenty-five cannot count the rest.
   */
  const [stage, setStage] = React.useState<string>("");
  const [term, setTerm] = React.useState("");
  const [page, setPage] = React.useState(0);
  const { sort, ...order } = useListOrder("/candidates", "-applied_at", { restart: () => setPage(0) });
  const [busy, setBusy] = React.useState(false);
  const q = useDebounced(term.trim(), 300);
  React.useEffect(() => setPage(0), [q, stage, roleFilter]);
  const data = useListPaged<Row>("/candidates", {
    page,
    pageSize: PAGE_SIZE,
    vacancy_id: roleFilter || undefined,
    status: stage || undefined,
    q,
    sort,
  });
  const counts = useResource(() => api.candidateStageCounts(roleFilter || undefined), [roleFilter]);
  const rows = React.useMemo(() => data.rows || [], [data.rows]);
  const stageCount = (s: string) => counts.data?.[s as api.Stage] ?? 0;
  const inRole = Object.values(counts.data || {}).reduce((a, n) => a + (n || 0), 0);
  const rowKey = React.useCallback((r: Row) => r.applicant_id, []);
  const selection = useRowSelection<Row>(rows, rowKey);

  const columns: Column<Row>[] = [
    {
      key: "full_name",
      label: tr("Candidate"),
      sort: "name",
      sortAs: "name",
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
    { key: "ai_score", label: tr("AI Match"), sort: "ai_score", sortAs: "figure", className: "num", render: (r) => <Score row={r} /> },
    { key: "rating", label: tr("Scorecard"), sort: "rating", sortAs: "figure", className: "num", render: (r) => (r.rating != null ? `${Number(r.rating).toFixed(1)}/5` : "") },
    { key: "applied_at", label: tr("Applied"), sort: "applied_at", className: "num", render: (r) => (r.applied_at ? dateFmt(r.applied_at) : "") },
    { key: "source", label: tr("Source"), render: (r) => (r.source ? tr(sourceLabel(r.source)) : "") },
    { key: "email", label: tr("Email"), render: (r) => r.email || "" },
    { key: "phone", label: tr("Phone"), className: "num whitespace-nowrap", render: (r) => r.phone || "" },
    {
      key: "experience_years",
      label: tr("Experience"),
      className: "num",
      render: (r) => (yearsText(r.experience_years) ? tv("{{n}} yrs", { n: yearsText(r.experience_years) as string }) : ""),
    },
    { key: "expected_salary", label: tr("Expected Salary"), className: "num text-right", render: (r) => salaryText(r.expected_salary, r.vacancy_currency) || "" },
    { key: "next_interview_at", label: tr("Next Interview"), sort: "next_interview_at", sortAs: "due", className: "num", render: (r) => (r.next_interview_at ? dateFmt(r.next_interview_at) : "") },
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
      // Hired people are left where they are, because an employee record stands
      // behind the stage. They come back among the failed, so they are told
      // apart: nothing went wrong with them.
      const notMoved = r.failed.length - (r.hired || 0);
      if (r.hired) toast.info(tv("{{n}} already hired, left as they are.", { n: String(r.hired) }));
      if (r.moved || notMoved) toast.success(
        notMoved
          ? tv("{{moved}} moved, {{failed}} could not be moved.", { moved: String(r.moved), failed: String(notMoved) })
          : tv("{{moved}} moved to {{stage}}.", { moved: String(r.moved), stage: tr(STAGE_LABEL[status]) }),
      );
      selection.clear();
      data.reload();
      counts.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const open = (r: Row) => navigate(`/hr/candidates/${encodeURIComponent(r.applicant_id)}`);
  const filtered = Boolean(stage || q || roleFilter);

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
          <option value="">{tr("All Roles")}</option>
          <option value="none">{tr("Open Applications")}</option>
          {vacancies.map((v) => (
            <option key={v.vacancy_id} value={v.vacancy_id}>
              {v.title || v.vacancy_id.slice(0, 8)}
            </option>
          ))}
        </Select>
        <Select aria-label={tr("Stage")} value={stage} onChange={(e) => setStage(e.target.value)} className="w-full sm:w-48">
          <option value="">{tv("Every Stage ({{n}})", { n: String(inRole) })}</option>
          {api.STAGES.map((s) => (
            <option key={s} value={s}>
              {tr(STAGE_LABEL[s])} ({stageCount(s)})
            </option>
          ))}
        </Select>
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search name, email, phone, skill…")}
          aria-label={tr("Search candidates")}
          className="w-full sm:w-72"
        />
        {/* Every column that sorts, hidden ones too: the menu is how a phone sorts. */}
        <SortControl order={order} columns={sortsOf(columns)} className="w-full sm:w-auto" />
        <ColumnsMenu state={cols} className="ml-auto" />
      </div>

      {data.error && <ErrorState message={data.error} />}
      {data.loading && !data.rows && <LoadingRow />}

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
                      setTerm("");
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
                subtitle={
                  <>
                    {r.vacancy_title || tr("Open application")}
                    <UpdatedOn at={r.changed_at} />
                  </>
                }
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
            order={order}
            orderMenu={false}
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
                    setTerm("");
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
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} />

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
