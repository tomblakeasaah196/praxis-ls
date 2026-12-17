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
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { AppraisalReviewModal } from "./appraisal-review";
import { NewRoundDialog, TemplatesDialog } from "./appraisal-round";
import { PagedView, SubTabs } from "./my-hr-paged";
import { useRefreshPaths } from "./my-hr-paged-state";
import { useResource, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { money, num, dateFmt } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { SuccessionPanel } from "./talent-pool";
import { reviewStatusLabel } from "./appraisal-sources";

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
const rate = (v: string | number | null | undefined) =>
  v == null ? "" : `${num(v)} / 5`;

function RewardBadge({ a }: { a: api.Appraisal }) {
  if (a.reward_status === "APPLIED")
    return <Pill tone="ok">Paid · {money(a.reward_amount)}</Pill>;
  if (a.reward_status === "PENDING")
    return <Pill tone="warn">Reward · {money(a.reward_amount)}</Pill>;
  return null;
}

function RewardForm({
  appraisal,
  onClose,
  onSaved,
}: {
  appraisal: api.Appraisal;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = React.useState(
    appraisal.reward_amount != null ? String(appraisal.reward_amount) : "",
  );
  const [label, setLabel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.recommendReward(appraisal.appraisal_id, {
        amount: Number(amount),
        label: label.trim() || undefined,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Recommend Reward")}
      description={`${appraisal.employee_name || tr("Employee")} · ${appraisal.period_code}`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Reward Amount (XAF)")}
          required
          about={tr("Added to gross pay at the next payroll run and taxed, then locked once paid.")}
          aboutLabel={tr("About the reward")}
        >
          <Input
            type="number"
            min="0"
            className="num text-right"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={tr("Label")} about={tr("Optional. Printed on the payslip beside the amount.")}>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={`Performance bonus ${appraisal.period_code}`}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={amount === "" || busy}>
            {tr("Recommend Reward")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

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
    body: "Self-assessments close. Managers rate from now on.",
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
    body: "Nothing moves after this.",
  },
};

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
  onOpenReview,
  canEdit,
  canApprove,
}: {
  cycles: ReturnType<typeof useResource<api.AppraisalCycle[]>>;
  onOpenReview: (id: string) => void;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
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
      // which the scorer will never overwrite. Saying so is what makes the
      // button safe to press twice.
      setNote(
        `Scored ${out.scored} rating(s) across ${out.employees} employee(s).` +
          (out.skipped ? ` ${out.skipped} left alone, already set by a person.` : ""),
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
      setError(errMsg(e));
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
      {rows.slice(0, 6).map((c) => {
        const next = NEXT_STAGE[c.status];
        return (
          <div key={c.appraisal_cycle_id} className="lux-card flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{c.name}</span>
                <Pill tone={c.status === "RELEASED" ? "ok" : c.status === "CLOSED" ? "mute" : "warn"}>
                  {trc(STAGE_LABEL[c.status], "state")}
                </Pill>
                <span className="text-xs text-muted-foreground">
                  {dateFmt(c.starts_on)} {tr("to")} {dateFmt(c.ends_on)}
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
                  <button
                    key={r.appraisal_review_id}
                    type="button"
                    onClick={() => onOpenReview(r.appraisal_review_id)}
                    className="flex items-center justify-between rounded-md px-2 py-1 text-sm hover:bg-accent"
                  >
                    <span className="text-foreground">{r.employee_name || ""}</span>
                    <span className="flex items-center gap-2">
                      {r.overall_score != null && <span className="num text-muted-foreground">{r.overall_score}</span>}
                      <Pill tone={r.status === "DISPUTED" ? "bad" : r.status === "ACKNOWLEDGED" ? "ok" : "mute"}>
                        {reviewStatusLabel(r.status)}
                      </Pill>
                    </span>
                  </button>
                ))}
                {!(reviews.data || []).length && !reviews.loading && (
                  <p className="px-2 py-1 text-xs text-muted-foreground">{tr("No reviews in this round yet.")}</p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The KPI ratings that exist, a page at a time, with the reward link. */
function RatingsList({ canReward, onReward }: { canReward: boolean; onReward: (a: api.Appraisal) => void }) {
  return (
    <PagedView<api.Appraisal>
      path="/appraisals"
      searchLabel={tr("Search ratings")}
      extra={{ rated: "1" }}
      empty={tr("No ratings yet")}
      emptyFiltered={tr("No rating matches that.")}
    >
      {(rows) =>
        rows.map((a) => (
          <div key={a.appraisal_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">
                  {a.employee_name || ""}
                </span>
                <span className="num text-xs text-muted-foreground">{a.period_code}</span>
              </div>
              <div className="text-xs text-muted-foreground">{a.metric || ""}</div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="num text-sm">{rate(a.rating)}</span>
              {a.weighted_score != null && (
                <span className="num text-xs text-muted-foreground">{num(a.weighted_score)}</span>
              )}
              <RewardBadge a={a} />
              {canReward &&
                (a.reward_status === "APPLIED" ? (
                  <span className="micro">{tr("Locked")}</span>
                ) : (
                  <Button
                    size="sm"
                    variant={a.reward_status === "PENDING" ? "outline" : "default"}
                    onClick={() => onReward(a)}
                  >
                    {a.reward_status === "PENDING" ? tr("Adjust Reward") : tr("Recommend Reward")}
                  </Button>
                ))}
            </div>
          </div>
        ))
      }
    </PagedView>
  );
}

export function AppraisalsPage() {
  const can = useCan("MOD-13");
  const canSuccession = useCanUseModule("MOD-19");
  const refresh = useRefreshPaths();
  const cycles = useResource(() => api.appraisalCycles(), []);
  const [tab, setTab] = useUrlTab(APPRAISAL_TABS, "appraisals", VIEW_PARAM);
  // Without the succession grant the only sub-tab is Appraisals, and a link to
  // `?view=succession` lands there rather than on an empty page.
  const view: AppraisalView = canSuccession ? tab : "appraisals";
  const views: readonly AppraisalView[] = canSuccession ? APPRAISAL_TABS : ["appraisals"];

  const [reward, setReward] = React.useState<api.Appraisal | null>(null);
  const [reviewId, setReviewId] = React.useState<string | null>(null);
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
            onOpenReview={setReviewId}
            canEdit={can("edit")}
            canApprove={can("approve")}
          />
          <div className="sec">
            <h2>{tr("Ratings")}</h2>
            <span className="ln" />
          </div>
          <RatingsList canReward={can("approve")} onReward={setReward} />
        </>
      ) : (
        <SuccessionPanel />
      )}
      {reviewId && (
        <AppraisalReviewModal
          reviewId={reviewId}
          onClose={() => setReviewId(null)}
          onSaved={() => {
            cycles.reload();
            refresh("/appraisals");
          }}
        />
      )}
      {reward && (
        <RewardForm
          appraisal={reward}
          onClose={() => setReward(null)}
          onSaved={() => refresh("/appraisals")}
        />
      )}
      {starting && <NewRoundDialog onClose={() => setStarting(false)} onStarted={cycles.reload} />}
      {templating && <TemplatesDialog onClose={() => setTemplating(false)} />}
    </section>
  );
}

export default AppraisalsPage;
