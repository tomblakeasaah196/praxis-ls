/**
 * Appraisals: rounds, self-assessments and manager ratings, and the succession
 * plans (a second sub-tab since 5 Dec 2026).
 *
 * A round runs in three stages: Open (targets set, everyone rates themselves),
 * Scoring (managers rate) and Released (everyone sees their result and
 * answers it). Each KPI rating a manager recommends a reward for becomes a
 * PENDING payroll earning (added to gross next run, then locked once paid): the
 * appraisal to pay link.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Facts } from "@/components/ui/facts";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { SearchField } from "@/components/ui/search-field";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { NewRoundDialog, TemplatesDialog } from "./appraisal-round";
import { RewardBadge, RewardForm } from "./appraisal-reward";
import { SubTabs } from "./my-hr-paged";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { useListPaged, useResource, errMsg } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import { usePageParam } from "@/lib/use-page-of";
import { useUrlTab } from "@/lib/use-url-tab";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { num } from "@/lib/format";
import { kpiName } from "./kpi-names";
import { periodText } from "./leave-model";
import * as api from "@/lib/hr-api";
import { SuccessionPanel } from "./succession";
import { reviewPath, reviewStatusLabel, roundErrMsg } from "./appraisal-sources";
import { onScale } from "./appraisal-evidence";

/** The sub-tabs. A tab's LABEL is chrome; its VALUE is a URL. */
export const APPRAISAL_TABS = ["appraisals", "succession"] as const;
type AppraisalView = (typeof APPRAISAL_TABS)[number];
const APPRAISAL_VIEW_LABEL: Record<AppraisalView, string> = {
  appraisals: "Appraisals",
  succession: "Succession Plans",
};
/** A name, not a literal at the call, so the search gate does not read "view"
 *  as a tab value of this file. */
const VIEW_PARAM = "view";

const shell = pageShell.wide;

const STAGE_LABEL: Record<api.AppraisalCycle["status"], string> = {
  OPEN: "Open",
  SCORING: "Scoring",
  RELEASED: "Released",
  CLOSED: "Closed",
};

/** What each stage moves to, and what the confirmation says it does. */
const NEXT_STAGE: Partial<
  Record<api.AppraisalCycle["status"], { to: api.AppraisalCycle["status"]; label: string; title: string; body: string }>
> = {
  OPEN: {
    to: "SCORING",
    label: "Start Scoring",
    title: "Start scoring this round?",
    body: "Self-assessments close. Managers rate from now on. Every person's KPI weights must add up to 100%.",
  },
  SCORING: {
    to: "RELEASED",
    label: "Release",
    title: "Release this round?",
    body: "Everyone in it sees their result today and is told. Every review must be submitted first.",
  },
  RELEASED: {
    to: "CLOSED",
    label: "Close Round",
    title: "Close this round?",
    body: "Ratings are final. Anyone who has not answered still can.",
  },
};

/** Rounds shown before "Show All": the older ones could not be opened at all. */
const RECENT = 6;

/** The round whose reviews are open, in the address: a review is a page of its
 *  own, and Back has to find the round it was opened from. */
const ROUND_PARAM = "round";
function useOpenRound(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const open = (id: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set(ROUND_PARAM, id);
        else next.delete(ROUND_PARAM);
        return next;
      },
      { replace: true },
    );
  return [params.get(ROUND_PARAM), open];
}

/**
 * The round, as opposed to the rows.
 *
 * `period_code` was a string on each KPI row, so nothing knew a review round
 * was open, scoring or finished, and "who has not been appraised for H1?" was
 * unanswerable. A round makes that a fact, and `Score from evidence` fills the
 * grid from what the system already knows instead of leaving a manager to
 * remember twelve people.
 */
function RoundsPanel({
  cycles,
  canEdit,
  canApprove,
}: {
  cycles: ReturnType<typeof useResource<api.AppraisalCycle[]>>;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const [openId, setOpenId] = useOpenRound();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const reviews = useResource(
    () => (openId ? api.listReviews({ cycle_id: openId }) : Promise.resolve([])),
    [openId],
  );

  async function score(id: string) {
    setBusy(id + "score");
    setError(null);
    setNote(null);
    try {
      const out = await api.scoreCycle(id);
      // "Skipped" is not a failure: those are the rows a human has decided,
      // which the scorer will never overwrite, and the reviews already
      // submitted. Saying so is what makes the button safe to press twice.
      setNote(
        [
          out.scored === 1 ? tr("1 KPI scored from evidence.") : tv("{{n}} KPIs scored from evidence.", { n: out.scored }),
          out.skipped ? tv("{{n}} left alone, already rated by a person.", { n: out.skipped }) : "",
          out.submitted ? tv("{{n}} submitted reviews not touched.", { n: out.submitted }) : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      reviews.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function move(c: api.AppraisalCycle) {
    const next = NEXT_STAGE[c.status];
    if (!next) return;
    const ok = await confirm({
      title: tr(next.title),
      body: tr(next.body),
      confirmLabel: tr(next.label),
    });
    if (!ok) return;
    setBusy(c.appraisal_cycle_id + next.to);
    setError(null);
    try {
      await api.setCycleStatus(c.appraisal_cycle_id, next.to);
      cycles.reload();
    } catch (e) {
      setError(roundErrMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const rows = cycles.data || [];
  if (cycles.error) return <ErrorState message={cycles.error} />;
  if (!rows.length && !cycles.loading) {
    return <EmptyState title={tr("No appraisal rounds yet")} />;
  }

  return (
    <div className="mb-4 flex flex-col gap-2">
      {confirmDialog}
      {error && <ErrorState message={error} />}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {rows.filter((c, i) => all || i < RECENT || c.appraisal_cycle_id === openId).map((c) => {
        const next = NEXT_STAGE[c.status];
        return (
          <div key={c.appraisal_cycle_id} className="lux-card flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{c.name}</span>
                <Pill tone={c.status === "RELEASED" ? "ok" : c.status === "CLOSED" ? "mute" : "warn"}>
                  {trc(STAGE_LABEL[c.status], "round")}
                </Pill>
                <span className="text-xs text-muted-foreground">
                  {periodText(c.starts_on, c.ends_on)}
                  {c.review_count
                    ? c.status === "OPEN"
                      ? ` · ${c.self_count ?? 0}/${c.review_count} ${tr("self-assessed")}`
                      : ` · ${c.settled_count}/${c.review_count} ${tr("settled")}`
                    : ""}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setOpenId(openId === c.appraisal_cycle_id ? null : c.appraisal_cycle_id)}
                >
                  {openId === c.appraisal_cycle_id ? tr("Hide Reviews") : tr("Reviews")}
                </Button>
                {canEdit && (c.status === "OPEN" || c.status === "SCORING") && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busy === c.appraisal_cycle_id + "score"}
                    onClick={() => score(c.appraisal_cycle_id)}
                  >
                    {tr("Score From Evidence")}
                  </Button>
                )}
                {canApprove && next && (
                  <Button
                    size="sm"
                    variant={c.status === "SCORING" ? "default" : "outline"}
                    loading={busy === c.appraisal_cycle_id + next.to}
                    onClick={() => void move(c)}
                  >
                    {tr(next.label)}
                  </Button>
                )}
              </div>
            </div>

            {openId === c.appraisal_cycle_id && (
              <div className="flex flex-col gap-1 border-t pt-2">
                {(reviews.data || []).map((r) => (
                  <Link
                    key={r.appraisal_review_id}
                    to={reviewPath(r.appraisal_review_id)}
                    className="flex items-center justify-between rounded-md px-2 py-1 text-sm hover:bg-accent"
                  >
                    <span className="text-foreground">{r.employee_name || ""}</span>
                    <span className="flex items-center gap-2">
                      {r.overall_score != null && <span className="num text-muted-foreground">{num(r.overall_score)}</span>}
                      <Pill tone={r.status === "DISPUTED" ? "bad" : ["ACKNOWLEDGED", "FINALISED"].includes(r.status) ? "ok" : "mute"}>
                        {reviewStatusLabel(r.status)}
                      </Pill>
                    </span>
                  </Link>
                ))}
                {!(reviews.data || []).length && !reviews.loading && (
                  <p className="px-2 py-1 text-xs text-muted-foreground">{tr("No reviews in this round yet.")}</p>
                )}
              </div>
            )}
          </div>
        );
      })}
      {rows.length > RECENT && (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll((v) => !v)}>
          {all ? tr("Show Recent Rounds Only") : tv("Show All {{n}} Rounds", { n: rows.length })}
        </Button>
      )}
    </div>
  );
}

/** A rating made outside any round: it is on no review, so it opens here, with
 *  its reward for whoever may give one. */
function LooseRating({ rating: a, canReward, onClose, onSaved }: { rating: api.Appraisal; canReward: boolean; onClose: () => void; onSaved: () => void }) {
  const [rewarding, setRewarding] = React.useState(false);
  if (rewarding) return <RewardForm appraisal={a} onClose={onClose} onSaved={onSaved} />;
  return (
    <Modal open onClose={onClose} title={a.employee_name || tr("Employee")} description={kpiName(a.metric)}>
      <Facts
        rows={[
          [tr("Period"), a.period_code],
          [trc("Rating", "score"), onScale(a.rating, a.scale_max)],
          [tr("Comments"), a.comments],
          [tr("Reward"), a.reward_status === "PENDING" || a.reward_status === "APPLIED" ? <RewardBadge a={a} /> : null],
        ]}
      />
      {canReward && a.reward_status !== "APPLIED" && (
        <div className="flex justify-end pt-4">
          <Button onClick={() => setRewarding(true)}>{a.reward_status === "PENDING" ? tr("Adjust Reward") : tr("Recommend Reward")}</Button>
        </div>
      )}
    </Modal>
  );
}

/** The KPI ratings that exist, a page at a time. The row opens the review it is
 *  on, where its reward is. */
function RatingsList({ canReward }: { canReward: boolean }) {
  const navigate = useNavigate();
  const find = useListFilters(["reward"]);
  const [page, onPageChange] = usePageParam();
  const list = useListPaged<api.Appraisal>("/appraisals", { ...find.asked, rated: "1", page, pageSize: PAGE_SIZE });
  const [loose, setLoose] = React.useState<api.Appraisal | null>(null);
  const cols: Column<api.Appraisal>[] = [
    { key: "employee_name", label: tr("Employee"), render: (a) => <span className="font-medium text-foreground">{a.employee_name || ""}</span> },
    { key: "metric", label: tr("KPI"), render: (a) => kpiName(a.metric) },
    { key: "cycle_name", label: tr("Round"), render: (a) => <span className="text-muted-foreground">{a.cycle_name || a.period_code}</span> },
    { key: "rating", label: trc("Rating", "score"), className: "num text-right", render: (a) => onScale(a.rating, a.scale_max) },
    {
      key: "weighted_score",
      label: tr("Weighted Score"),
      className: "num text-right",
      render: (a) => (a.weighted_score != null ? <span className="text-muted-foreground">{num(a.weighted_score)}</span> : ""),
    },
    { key: "reward_status", label: tr("Reward"), render: (a) => <RewardBadge a={a} /> },
  ];
  const count = (figure: string) => Number(list.figures?.[figure]) || 0;
  return (
    <>
      <StateTiles
        value={find.asked.reward}
        onPick={(reward) => find.set("reward", reward)}
        tiles={[
          { value: "", label: tr("Ratings"), count: count("all") },
          { value: "NONE", label: tr("No Reward"), count: count("none") },
          { value: "PENDING", label: tr("Reward to Be Paid"), count: count("pending"), tone: "warn" },
          { value: "APPLIED", label: tr("Reward Paid"), count: count("applied"), tone: "ok" },
        ]}
      />
      <SearchField {...find.search} label={tr("Search ratings")} placeholder={tr("Search by name, KPI or period…")} className="mb-3 sm:max-w-sm" />
      <DataList
        rows={list.rows}
        error={list.error}
        loading={list.loading}
        columns={cols}
        rowKey={(a) => a.appraisal_id}
        pagination={{ page, pageSize: PAGE_SIZE, total: list.total, onPageChange }}
        onRowClick={(a) => (a.appraisal_review_id ? navigate(reviewPath(a.appraisal_review_id)) : setLoose(a))}
        empty={{ title: find.narrowed ? tr("No rating matches that.") : tr("No ratings yet") }}
      />
      {loose && <LooseRating rating={loose} canReward={canReward} onClose={() => setLoose(null)} onSaved={list.reload} />}
    </>
  );
}

export function AppraisalsPage() {
  const can = useCan("MOD-13");
  const canSuccession = useCanUseModule("MOD-19");
  const cycles = useResource(() => api.appraisalCycles(), []);
  const [tab, setTab] = useUrlTab(APPRAISAL_TABS, "appraisals", VIEW_PARAM);
  // Without the succession grant the only sub-tab is Appraisals, and a link to
  // `?view=succession` lands there rather than on an empty page.
  const view: AppraisalView = canSuccession ? tab : "appraisals";
  const views: readonly AppraisalView[] = canSuccession ? APPRAISAL_TABS : ["appraisals"];

  const [starting, setStarting] = React.useState(false);
  const [templating, setTemplating] = React.useState(false);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Appraisals")}
        description={tr("Rounds, self-assessments and manager ratings. A recommended reward is added to the employee's next payroll run.")}
        action={
          view === "appraisals" && (can("approve") || can("edit")) ? (
            <div className="flex flex-wrap gap-2">
              {can("edit") && (
                <Button variant="outline" onClick={() => setTemplating(true)}>
                  {tr("Templates")}
                </Button>
              )}
              {can("approve") && <Button onClick={() => setStarting(true)}>{tr("New Round")}</Button>}
            </div>
          ) : undefined
        }
      />
      <HubTabs />{" "}
      {canSuccession && (
        <SubTabs
          label={tr("Appraisal Views")}
          views={views}
          value={view}
          onChange={setTab}
          names={APPRAISAL_VIEW_LABEL}
        />
      )}
      {view === "appraisals" ? (
        <>
          <div className="sec">
            <h2>{tr("Rounds")}</h2>
            <span className="ln" />
          </div>
          <RoundsPanel
            cycles={cycles}
            canEdit={can("edit")}
            canApprove={can("approve")}
          />
          <div className="sec">
            <h2>{tr("Ratings")}</h2>
            <span className="ln" />
          </div>
          <RatingsList canReward={can("approve")} />
        </>
      ) : (
        <SuccessionPanel />
      )}
      {starting && <NewRoundDialog onClose={() => setStarting(false)} onStarted={cycles.reload} />}
      {templating && <TemplatesDialog onClose={() => setTemplating(false)} />}
    </section>
  );
}

export default AppraisalsPage;
