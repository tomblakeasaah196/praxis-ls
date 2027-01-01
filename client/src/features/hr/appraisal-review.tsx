/**
 * The appraisal review (0701) — the manager's half.
 *
 * ── WHY THE TWO NUMBERS SIT SIDE BY SIDE ──────────────────────────────────
 *
 * Each KPI shows what the evidence says AND what the manager decided, in
 * separate columns, permanently. The whole value of computing a score from
 * attendance and rule breaches is that a manager can DISAGREE with it — they
 * know the person was covering a colleague in March and the data does not. A
 * single column that silently becomes one or the other destroys exactly that,
 * so the screen never merges them and marks the rows a human has settled.
 *
 * A metric that could not be measured says so, in words, rather than showing a
 * zero. Zero reads as "failed", and nobody skimming twenty rows stops to ask
 * which kind of zero they are looking at.
 *
 * Desktop-first: the KPI table takes the height and scrolls inside itself, with
 * the roll-up and the narrative fixed beside it, so a manager comparing a line
 * against the summary does not lose one to reach the other.
 *
 * It is a page since 31/12/2026 (APP-51), and still a window over My HR, for the
 * line manager who rates a team with no right on Appraisals.
 */
import * as React from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { usePrompt } from "@/components/ui/use-prompt";
import { useConfirm } from "@/components/ui/use-confirm";
import { SkeletonTable } from "@/components/ui/skeleton";
import { WorksheetActions, WorksheetHeader } from "@/components/worksheet";
import { DisputeAnswer, DisputeRecord } from "./appraisal-dispute";
import { onScale, reasonOf, workingOf } from "./appraisal-evidence";
import { RewardBadge, RewardForm } from "./appraisal-reward";
import { APPRAISALS_LIST, blankLine, reviewStatusLabel, targetOf, toInput, type LineDraft } from "./appraisal-sources";
import { KpiLineRow } from "./appraisal-kpi-line";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { StepBar } from "@/components/ui/workflow";
import { RecordDetails } from "@/components/record-details";
import { useResource, errMsg } from "@/lib/use-resource";
import { num as figure, percentFmt } from "@/lib/format";
import { kpiName } from "./kpi-names";
import { periodText } from "./leave-model";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { pageShell } from "@/lib/layout";
import { useCan } from "@/lib/route-access";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useListAsLeft } from "@/lib/record-360";
import { BACK } from "@/lib/page-place";
import { useRecordRefresh } from "@/lib/use-record-refresh";

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  SUBMITTED: "warn",
  ACKNOWLEDGED: "ok",
  DISPUTED: "bad",
  FINALISED: "blue",
};

/** A review's state in words (appraisal-sources.ts). The pill printed the stored code ("DISPUTED"). */
const statusLabel = reviewStatusLabel;

const num = (v: unknown) => (v == null ? null : Number(v));

/** Asked before the shell around the review closes: is anything typed not saved? */
type MayClose = React.MutableRefObject<() => Promise<boolean>>;

function AppraisalReview({
  reviewId,
  variant = "page",
  onNamed,
  onChanged,
  onDone,
  mayClose,
}: {
  reviewId: string;
  variant?: "page" | "modal";
  onNamed?: OnNamed;
  onChanged?: () => void;
  /** It is submitted, or its person is out of the round: there is nothing left to do here. */
  onDone?: (why: "submitted" | "removed") => void;
  mayClose?: MayClose;
}) {
  // Read anew each time it opens, never from the 30-second copy. The
  // comment box is filled once, from the first answer: filled from the copy, a
  // review reopened just after Submit still read Draft, and leaving the box
  // wrote the old comment over the new one.
  const [opened] = React.useState(() => Date.now());
  const q = useResource(() => api.getReview(reviewId), [reviewId, opened]);
  // The targets are `edit` on appraisals (MOD-13), which is HR's. Rating,
  // commenting, submitting and answering are also the person's line manager's
  // (PAY-61): the server says so in `may_rate`. Anybody else sees it frozen.
  const can = useCan("MOD-13");
  const canEdit = can("edit");
  const canRate = canEdit || q.data?.may_rate === true;
  // Sending a review back and taking somebody out of a round are `approve`.
  const canApprove = can("approve");
  const refresh = useRecordRefresh([q.reload], onChanged);
  const { act, busy: acting, dialog } = useRecordAct(refresh);
  const [comment, setComment] = React.useState<string | null>(null);
  /** The comment as it is typed could not be kept. */
  const [unkept, setUnkept] = React.useState(false);
  const [busy, setBusy] = React.useState<"kpi" | "narrate" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Manual scoring (10708): the manager's own rating per KPI line, beside the
  // evidence-derived suggestion — never merged. `edits` holds what is typed
  // before it is committed on blur/Enter; `lineBusy` names the line being
  // written so the control can say so.
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const [lineBusy, setLineBusy] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  // The mini form that adds a KPI to this person while the round is open.
  const [adding, setAdding] = React.useState(false);
  const [kpi, setKpi] = React.useState<LineDraft>(blankLine());
  const [rewarding, setRewarding] = React.useState<api.ReviewLine | null>(null);
  const r = q.data;
  // Targets are set while the round is Open; ratings are given once scoring starts.
  const isOpen = r?.cycle_status === "OPEN";
  const running = isOpen || r?.cycle_status === "SCORING";
  // An employee who disagrees is answered once. Ratings typed meanwhile are
  // held here and go with the answer, never on their own.
  const answering = r?.status === "DISPUTED" && canRate;
  const corrected = answering
    ? (r?.lines || []).flatMap((l) => {
        const raw = (edits[l.appraisal_id] ?? "").trim();
        const n = Number(raw);
        if (raw === "" || !Number.isFinite(n)) return [];
        const rating = Math.min(Math.max(n, 0), Number(l.scale_max) || 5);
        return Math.abs((num(l.rating) ?? num(l.ai_rating) ?? -1) - rating) < 0.005
          ? []
          : [{ appraisal_id: l.appraisal_id, rating }];
      })
    : [];

  const locked = (!!r && r.status !== "DRAFT") || !canRate;
  const kept = React.useRef<string | null | undefined>(undefined);
  const [noDraft, setNoDraft] = React.useState(false);

  // Only seed once the review has loaded, and never clobber what the manager
  // has since typed.
  React.useEffect(() => {
    if (r && comment === null) setComment(r.manager_comment || "");
  }, [r, comment]);

  async function rate(l: api.ReviewLine, rating: number | null, overrideNote?: string) {
    setLineBusy(l.appraisal_id);
    setError(null);
    try {
      await api.rateAppraisalLine(reviewId, l.appraisal_id, { rating, override_note: overrideNote });
      // The edit that was committed is no longer an edit — the server's row is
      // the state. Dropping it before reload stops the control flashing the
      // old value while the round trip is in flight.
      setEdits((prev) => {
        const next = { ...prev };
        delete next[l.appraisal_id];
        return next;
      });
      await q.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLineBusy(null);
    }
  }

  async function commit(l: api.ReviewLine, raw: string) {
    if (answering) return;
    const trimmed = raw.trim();
    if (trimmed === "") {
      // Empty = follow the evidence suggestion. If the line was calibrated,
      // that is a deliberate clearing of the decision.
      if (num(l.rating) !== null) void rate(l, null);
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return;
    const scale = Number(l.scale_max) || 5;
    const clamped = Math.min(Math.max(n, 0), scale);
    if (num(l.rating) !== null && Math.abs(num(l.rating)! - clamped) < 0.005) return;
    // The manager decides and the evidence is a suggestion, so a rating that
    // differs from it carries a reason. HR reads it; the employee does not.
    const suggested = num(l.ai_rating);
    if (suggested !== null && Math.abs(suggested - clamped) >= 0.005) {
      const why = await prompt({
        title: tr("Why differ from the evidence?"),
        description: tv("{{metric}}: the evidence says {{suggested}}, you are giving {{given}}.", {
          metric: kpiName(l.metric) || tr("This KPI"),
          suggested,
          given: clamped,
        }),
        label: tr("Reason"),
        multiline: true,
        defaultValue: l.override_note || "",
        validate: (v) => (v.trim().length < 3 ? tr("Give a short reason.") : null),
        confirmLabel: tr("Save Rating"),
        cancelLabel: tr("Cancel"),
      });
      if (why === null) {
        // Cancelled: drop the typed number so the box shows what is saved.
        setEdits((prev) => {
          const next = { ...prev };
          delete next[l.appraisal_id];
          return next;
        });
        return;
      }
      void rate(l, clamped, why);
      return;
    }
    void rate(l, clamped);
  }

  async function addKpi(e: React.FormEvent) {
    e.preventDefault();
    if (!r) return;
    setBusy("kpi");
    setError(null);
    try {
      await api.addRoundTarget(r.appraisal_cycle_id, { employee_id: r.employee_id, ...toInput(kpi) });
      setKpi(blankLine());
      setAdding(false);
      await q.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function dropKpi(l: api.ReviewLine) {
    if (!l.kpi_target_id) return;
    setLineBusy(l.appraisal_id);
    setError(null);
    try {
      await api.removeRoundTarget(l.kpi_target_id);
      await q.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLineBusy(null);
    }
  }

  async function setWeight(l: api.ReviewLine, raw: string) {
    if (!l.kpi_target_id) return;
    const next = raw.trim() === "" ? null : Number(raw);
    if (next !== null && !Number.isFinite(next)) return;
    if ((next ?? null) === (num(l.weight) ?? null)) return;
    setLineBusy(l.appraisal_id);
    setError(null);
    try {
      await api.updateRoundTarget(l.kpi_target_id, { weight: next });
      await q.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLineBusy(null);
    }
  }

  /** The figure the person reached, on a KPI scored from its target (PAY-18). */
  async function setActual(l: api.ReviewLine, raw: string) {
    const next = raw.trim() === "" ? null : Number(raw);
    if (next !== null && !(Number.isFinite(next) && next >= 0)) return;
    if (next === num(l.actual_value)) return;
    setLineBusy(l.appraisal_id);
    setError(null);
    try {
      await api.setReviewActual(reviewId, l.appraisal_id, next);
      await q.reload();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLineBusy(null);
    }
  }

  /** The comment is kept as it is written: it was lost on Close (PAY-21). */
  async function keepComment(text = comment): Promise<boolean> {
    if (!r || locked || text === null) return true;
    const next = text.trim() || null;
    if (next === (kept.current ?? r.manager_comment ?? null)) return true;
    try {
      await api.saveReviewComment(reviewId, next);
      kept.current = next;
      setUnkept(false);
      return true;
    } catch (e) {
      setError(errMsg(e));
      setUnkept(true);
      return false;
    }
  }

  React.useEffect(() => {
    if (!mayClose) return;
    mayClose.current = async () =>
      (await keepComment()) ||
      (await confirm({
        title: tr("Close without your comment?"),
        body: tr("It could not be saved, so what you typed is lost."),
        confirmLabel: tr("Close Anyway"),
        destructive: true,
      }));
  });
  const guard = useLeaveGuard(unkept || corrected.length > 0, unkept ? tr("Your comment could not be saved, so what you typed is lost.") : undefined);

  async function narrate() {
    setBusy("narrate");
    setError(null);
    setNoDraft(false);
    try {
      const row = await api.narrateReview(reviewId);
      // The narrative is a SUGGESTION. It lands in the draft box for the
      // manager to edit and is never shown to the employee as it stands —
      // which is why `ai_summary` and `manager_comment` are different columns.
      if (!row.ai_summary) {
        setNoDraft(true);
        return;
      }
      if (comment?.trim()) {
        const replace = await confirm({
          title: tr("Replace what you wrote with the draft?"),
          body: row.ai_summary,
          confirmLabel: tr("Use the Draft"),
          cancelLabel: tr("Keep Mine"),
        });
        if (!replace) return;
      }
      setComment(row.ai_summary);
      await keepComment(row.ai_summary);
      await q.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function sendBack() {
    const ok = await act(() => api.sendReviewBack(reviewId), {
      ask: {
        title: tr("Send this review back to draft?"),
        body: tr("Its overall score is cleared, and its ratings can be changed again. It has to be submitted before the round is released."),
        confirmLabel: tr("Send Back to Draft"),
      },
      done: tr("The review is a draft again"),
    });
    if (ok) setEdits({});
  }

  async function takeOut() {
    const name = r?.employee_name || tr("this employee");
    const ok = await act(() => api.removeFromRound(reviewId), {
      ask: {
        title: tv("Take {{name}} out of this round?", { name }),
        body: tr("Their KPIs, their own ratings and this review are deleted, with any reward not paid yet. The rest of the round goes on without them."),
        confirmLabel: tr("Take Out of the Round"),
        destructive: true,
      },
      done: tv("{{name}} is out of the round", { name }),
    });
    if (ok) onDone?.("removed");
  }

  async function answer(text: string) {
    const ok = await act(() => api.answerDispute(reviewId, { answer: text, ...(corrected.length ? { ratings: corrected } : {}) }), {
      done: tr("Answered. The review is finalised."),
    });
    if (ok) setEdits({});
  }

  async function submit() {
    setError(null);
    const missing = (r?.lines || []).filter((l) => num(l.rating) === null && num(l.ai_rating) === null);
    if (missing.length) {
      setError(tv("Rate every KPI before submitting. Still without a rating: {{names}}", { names: missing.map((l) => kpiName(l.metric)).join(", ") }));
      return;
    }
    const ok = await act(() => api.submitReview(reviewId, comment || undefined), {
      ask: {
        title: tr("Submit this review?"),
        body: tr("Its ratings are fixed. Until the round is released, it can still be sent back to draft."),
        confirmLabel: tr("Submit Review"),
      },
      done: tr("Review submitted"),
    });
    if (ok) onDone?.("submitted");
  }

  const title = r ? r.employee_name || tr("Review") : null;
  const line = r ? [r.cycle_name || r.cycle_code, periodText(r.starts_on, r.ends_on)] : [];
  useRecordName({ variant, title, line, onNamed });

  if (!r) return q.error ? <ErrorState message={q.error} /> : <SkeletonTable rows={4} cols={5} />;

  /* What a rating pays is told by the server to whoever reads the Ratings list,
     and to nobody else: a line manager sees no such column. */
  const rewards = canApprove || (r.lines || []).some((l) => l.reward_status === "PENDING" || l.reward_status === "APPLIED");
  const modal = variant === "modal";

  return (
        <div className="flex flex-col gap-4">
          {promptDialog}
          {confirmDialog}
          {dialog}
          {guard}
          <WorksheetHeader
            variant={variant}
            title={title || ""}
            pills={
              <>
                <Pill tone={STATUS_TONE[r.status] || "mute"}>{statusLabel(r.status)}</Pill>
                {isOpen && <Pill tone="warn">{tr("Round open")}</Pill>}
              </>
            }
            meta={line}
            actions={
              <WorksheetActions
                menuLabel={tr("Review actions")}
                next={canRate && !locked && !isOpen ? { label: tr("Submit Review"), onSelect: () => void submit() } : null}
                more={[canApprove && running && r.status === "SUBMITTED" && { label: tr("Send Back to Draft"), onSelect: () => void sendBack() }]}
                destructive={[canApprove && running && { label: tr("Take Out of the Round"), onSelect: () => void takeOut() }]}
                busy={acting || !!busy}
                onChanged={refresh}
              />
            }
          />
          {/* The person agrees, and it is over; or disagrees, and is answered. */}
          <StepBar
            steps={["DRAFT", "SUBMITTED", ...(r.status === "DISPUTED" || r.status === "FINALISED" ? ["DISPUTED", "FINALISED"] : ["ACKNOWLEDGED"])].map((key) => ({ key, label: statusLabel(key) }))}
            current={r.status}
          />
          {error && <ErrorState message={error} />}
          <div className="flex flex-wrap items-center gap-3 empty:hidden">
            {r.overall_score != null && (
              <span className="text-sm text-muted-foreground">
                {trc("Overall", "rating")} <span className="num font-semibold text-foreground">{figure(r.overall_score)}</span>
                {r.band ? `, ${trc(r.band, "band")}` : ""}
              </span>
            )}
            {r.weights && !r.weights.balanced && (
              // Said while the targets are being built. Start Scoring is refused
              // until every person's weights add up.
              <span className="text-xs text-[rgb(var(--warn))]">
                {r.weights.unweighted
                  ? tr("A KPI has no weight, so it counts for nothing")
                  : tv("Weights total {{n}}%, not 100%", { n: figure(r.weights.total) })}
              </span>
            )}
          </div>

          {r.status === "DISPUTED" && (
            <Callout tone="bad" title={tr("The employee disputes this review")}>
              {r.employee_comment}
            </Callout>
          )}
          {answering && (
            <DisputeAnswer
              name={r.employee_name || tr("The employee")}
              changes={corrected.length}
              busy={acting}
              onSend={(text) => void answer(text)}
            />
          )}
          <DisputeRecord said={r.employee_comment} answer={r.dispute_answer} />
          {r.status === "ACKNOWLEDGED" && r.employee_comment && (
            <Callout tone="ok" title={tr("The employee acknowledged it")}>
              {r.employee_comment}
            </Callout>
          )}

          {r.training && r.training.metrics.length > 0 && (
            <Callout tone="warn" title={tr("Low scores: suggest training")}>
              {tv("Needs work: {{names}}.", { names: r.training.metrics.map(kpiName).join(", ") })}{" "}
              {r.training.sessions.length > 0
                ? tv("Sessions coming up: {{names}}.", { names: r.training.sessions.map((s) => s.title).join(", ") })
                : tr("No training session is scheduled yet.")}
            </Callout>
          )}

          {isOpen && canEdit && (
            <div className="rounded-lg border p-3">
              {adding ? (
                <form className="space-y-2" onSubmit={addKpi}>
                  <KpiLineRow line={kpi} index={0} onChange={(patch) => setKpi((k) => ({ ...k, ...patch }))} />
                  <div className="flex justify-end gap-2">
                    <Button type="submit" size="sm" loading={busy === "kpi"} disabled={kpi.metric.trim() === "" || !!busy}>
                      {tr("Add")}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setAdding(false)}>
                      {tr("Cancel")}
                    </Button>
                  </div>
                </form>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  {tr("Add KPI")}
                </Button>
              )}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
            {/* THE LINES — evidence and judgement, never merged. */}
            <div className="lux-card self-start overflow-hidden">
              <div className={cn("overflow-auto", modal && "max-h-[46vh]")}>
                <table className={cn("w-full text-sm", rewards ? "min-w-[44rem]" : "min-w-[34rem]")}>
                  <thead className="sticky top-0 z-10 bg-secondary">
                    <tr className="border-b text-left">
                      <th className="px-3 py-2 font-semibold uppercase text-muted-foreground">{tr("Metric")}</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Weight")}</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Self")}</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{trc("Evidence", "review")}</th>
                      {/* The human's number. Editable while DRAFT — the
                          evidence column beside it is the suggestion, this is
                          the decision, and the two are never merged. */}
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">
                        {trc("Rating", "score")}
                        {((!locked && !isOpen) || answering) && <span className="block text-[10px] font-normal">{tr("Yours, type to score")}</span>}
                      </th>
                      {rewards && <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Reward")}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {(r.lines || []).map((l) => (
                      <tr key={l.appraisal_id} className="border-b last:border-0 align-top">
                        <td className="px-3 py-1.5">
                          <span className="font-medium text-foreground">{kpiName(l.metric)}</span>
                          {isOpen && canEdit && l.kpi_target_id && (
                            <button
                              type="button"
                              className="ml-2 text-xs text-muted-foreground hover:text-foreground"
                              aria-label={tv("Remove {{metric}}", { metric: kpiName(l.metric) || tr("this KPI") })}
                              disabled={!!lineBusy}
                              onClick={() => void dropKpi(l)}
                            >
                              ✕
                            </button>
                          )}
                          {targetOf(l) && (
                            <span className="block text-[11px] text-muted-foreground">
                              {l.kind === "text" ? targetOf(l) : `${tr("Target")} ${targetOf(l)}`}
                            </span>
                          )}
                          {workingOf(l.ai_evidence) && (
                            <span className="block text-[11px] text-muted-foreground">{workingOf(l.ai_evidence)}</span>
                          )}
                          {l.auto_source === "kpi_attainment" && !locked && (
                            <span className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              {tr("Reached")}
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                aria-label={tv("Figure reached for {{metric}}", { metric: kpiName(l.metric) || tr("this KPI") })}
                                disabled={!!lineBusy}
                                className="h-7 w-24 rounded-md border bg-background px-1.5 text-right text-sm text-foreground"
                                defaultValue={num(l.actual_value) === null ? "" : String(num(l.actual_value))}
                                onBlur={(e) => void setActual(l, e.target.value)}
                              />
                            </span>
                          )}
                        </td>
                        <td className="num px-3 py-1.5 text-right text-muted-foreground">
                          {isOpen && canEdit && l.kpi_target_id ? (
                            <input
                              type="number"
                              min={0}
                              max={100}
                              aria-label={`${tr("Weight")} ${kpiName(l.metric)}`}
                              disabled={!!lineBusy}
                              className="h-7 w-14 rounded-md border bg-background px-1.5 text-right text-sm"
                              defaultValue={l.weight != null ? String(l.weight) : ""}
                              onBlur={(e) => void setWeight(l, e.target.value)}
                            />
                          ) : l.weight != null ? (
                            percentFmt(l.weight)
                          ) : null}
                        </td>
                        <td className="num px-3 py-1.5 text-right">
                          {num(l.self_rating) !== null ? (
                            <span className="text-foreground" title={l.self_note || undefined}>
                              {figure(l.self_rating)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">{tr("Not yet")}</span>
                          )}
                          {l.self_note && (
                            <span className="block max-w-[10rem] truncate text-[11px] text-muted-foreground" title={l.self_note}>
                              {l.self_note}
                            </span>
                          )}
                        </td>
                        <td className="num px-3 py-1.5 text-right">
                          {num(l.ai_rating) !== null ? (
                            <span className="text-muted-foreground">{figure(l.ai_rating)}</span>
                          ) : (
                            // In words. A zero here would read as failure.
                            <span className="text-[11px] text-muted-foreground">{reasonOf(l)}</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {locked && !answering ? (
                            <>
                              <span className={cn(num(l.rating) !== null ? "num font-semibold text-foreground" : "num text-muted-foreground")}>
                                {onScale(l.rating, l.scale_max)}
                              </span>
                              {/* Where the number came from: the person's judgement, or the
                                  evidence nobody changed before it was submitted (PAY-25). */}
                              {num(l.rating) !== null && (
                                <span className="block text-[11px] text-muted-foreground">
                                  {l.is_calibrated ? tr("Set by a person") : tr("From the evidence")}
                                </span>
                              )}
                            </>
                          ) : (
                            // Manual scoring (10708). Type the manager's
                            // number and press Enter (or leave the box) to
                            // commit; empty follows the evidence suggestion.
                            <span className="inline-flex items-center justify-end gap-1">
                              <input
                                type="number"
                                inputMode="decimal"
                                step={0.25}
                                min={0}
                                max={Number(l.scale_max) || 5}
                                disabled={!!lineBusy || !!busy || isOpen}
                                aria-label={tv("Your rating for {{metric}}", { metric: kpiName(l.metric) || tr("this KPI") })}
                                placeholder={num(l.ai_rating) !== null ? figure(l.ai_rating) : ""}
                                className={cn(
                                  "h-7 w-16 rounded-md border bg-background px-1.5 text-right text-sm",
                                  num(l.rating) !== null ? "border-transparent font-semibold text-foreground" : "text-muted-foreground",
                                  "focus:border-ring focus:outline-none",
                                )}
                                value={
                                  edits[l.appraisal_id] !== undefined
                                    ? edits[l.appraisal_id]
                                    : num(l.rating) !== null
                                      ? String(l.rating)
                                      : ""
                                }
                                onChange={(e) =>
                                  setEdits((prev) => ({ ...prev, [l.appraisal_id]: e.target.value }))
                                }
                                onBlur={(e) => commit(l, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                              />
                              {lineBusy === l.appraisal_id ? (
                                <span aria-hidden className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-transparent border-t-current" />
                              ) : l.is_calibrated && !answering ? (
                                <button
                                  type="button"
                                  title={tr("Clear your rating and follow the evidence suggestion again")}
                                  aria-label={tv("Clear your rating for {{metric}}", { metric: kpiName(l.metric) || tr("this KPI") })}
                                  className="text-xs text-muted-foreground hover:text-foreground"
                                  onClick={() => void rate(l, null)}
                                >
                                  ✕
                                </button>
                              ) : null}
                            </span>
                          )}
                        </td>
                        {rewards && (
                          <td className="px-3 py-1.5 text-right">
                            <span className="flex flex-col items-end gap-1">
                              <RewardBadge a={l} />
                              {/* A rating that is given can be rewarded, until a payroll has paid it. */}
                              {canApprove && num(l.rating) !== null && l.reward_status !== "APPLIED" && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label={tv("{{label}}: {{value}}", {
                                    label: l.reward_status === "PENDING" ? tr("Adjust Reward") : tr("Recommend Reward"),
                                    value: kpiName(l.metric),
                                  })}
                                  onClick={() => setRewarding(l)}
                                >
                                  {l.reward_status === "PENDING" ? tr("Adjust Reward") : tr("Recommend Reward")}
                                </Button>
                              )}
                            </span>
                          </td>
                        )}
                      </tr>
                    ))}
                    {!(r.lines || []).length && (
                      <tr>
                        <td colSpan={rewards ? 6 : 5} className="px-3 py-6 text-center text-sm text-muted-foreground">
                          {tr("No KPI targets for this employee in this round.")}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* THE NARRATIVE. */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <p className="micro">{tr("Manager's Comments")}</p>
                  {r.ai_summary && (
                    <InfoHint label={tr("About the AI draft")}>
                      {tv("A draft was written by {{model}}. It is a suggestion: the employee only sees what is in the box.", { model: r.ai_model || "Praxis AI" })}
                    </InfoHint>
                  )}
                </div>
                {canRate && (
                  <Button size="sm" variant="outline" loading={busy === "narrate"} disabled={locked} onClick={narrate}>
                    {tr("Draft with AI")}
                  </Button>
                )}
              </div>
              <label className="sr-only" htmlFor="review-comment">
                {tr("Manager's Comments")}
              </label>
              <textarea
                id="review-comment"
                className="h-[38vh] w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm leading-relaxed"
                value={comment ?? ""}
                disabled={locked}
                onChange={(e) => setComment(e.target.value)}
                onBlur={() => void keepComment()}
                placeholder={tr("What went well, what needs attention, and what to do next.")}
              />
              {noDraft && (
                <Callout tone="warn">
                  {tr("Praxis AI could not write a draft just now. Write your comment, or try again later.")}
                </Callout>
              )}
            </div>
          </div>

          <RecordDetails kind="appraisal_review" id={reviewId} readWith={r} />

          {rewarding && (
            <RewardForm
              appraisal={{ ...rewarding, employee_name: r.employee_name, cycle_name: r.cycle_name, period_code: r.cycle_code }}
              onClose={() => setRewarding(null)}
              onSaved={refresh}
            />
          )}
        </div>
  );
}

/** In a window over My HR, for a line manager who has no Appraisals screen to go to. */
export function AppraisalReviewModal({ reviewId, onClose, onSaved }: { reviewId: string; onClose: () => void; onSaved: () => void }) {
  const [named, setNamed] = React.useState<{ title: string; line: string } | null>(null);
  const onNamed = React.useCallback<OnNamed>((title, line) => setNamed({ title, line }), []);
  const mayClose = React.useRef(async () => true);
  const close = async () => {
    if (await mayClose.current()) onClose();
  };
  return (
    <Modal open size="wide" onClose={() => void close()} title={named?.title || tr("Review")} description={named?.line || ""}>
      {/* Each figure saves when it is left; `close` saves the comment, and asks when it cannot. The window itself has nothing to ask. */}
      <div data-not-typed>
        <AppraisalReview reviewId={reviewId} variant="modal" onNamed={onNamed} onChanged={onSaved} onDone={onClose} mayClose={mayClose} />
      </div>
    </Modal>
  );
}

/** `/hr/appraisals/:reviewId`, on a phone too: a table of ratings to type in wants the whole screen. */
export function AppraisalReviewPage() {
  const { reviewId = "" } = useParams();
  const navigate = useNavigate();
  const list = useListAsLeft(APPRAISALS_LIST);
  return (
    <section className={`${pageShell.wide} space-y-4 pb-10`}>
      <div className="micro">
        <Link to={list} state={BACK} className="text-muted-foreground hover:text-foreground">
          ← {tr("Appraisals")}
        </Link>
      </div>
      <AppraisalReview
        key={reviewId}
        reviewId={reviewId}
        onDone={(why) => {
          if (why === "removed") navigate(list, { replace: true, state: BACK });
        }}
      />
    </section>
  );
}

/** One KPI the employee rates themselves on. Saves when a box is left, so there
 *  is no Save button to forget, and says so. */
function SelfRow({ line, onSaved }: { line: api.MyReviewLine; onSaved: () => void }) {
  const scale = Number(line.scale_max) || 5;
  const [rating, setRating] = React.useState(line.self_rating == null ? "" : String(line.self_rating));
  const [note, setNote] = React.useState(line.self_note || "");
  const [state, setState] = React.useState<"idle" | "saving" | "saved" | { error: string }>("idle");

  async function save() {
    const raw = rating.trim();
    const n = raw === "" ? null : Math.min(Math.max(Number(raw), 0), scale);
    if (n !== null && !Number.isFinite(n)) return;
    const text = note.trim() || null;
    if ((n ?? null) === (num(line.self_rating) ?? null) && text === (line.self_note || null)) return;
    setState("saving");
    try {
      await api.selfRateLine(line.appraisal_id, { rating: n, note: text });
      if (n !== null) setRating(String(n));
      setState("saved");
      onSaved();
    } catch (e) {
      setState({ error: errMsg(e) });
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-end gap-2">
        <input
          type="number"
          inputMode="decimal"
          step={0.5}
          min={0}
          max={scale}
          aria-label={tv("Your rating for {{metric}}", { metric: kpiName(line.metric) || tr("this KPI") })}
          className="h-7 w-16 rounded-md border bg-background px-1.5 text-right text-sm focus:border-ring focus:outline-none"
          value={rating}
          onChange={(e) => setRating(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span className="w-12 text-left text-[11px] text-muted-foreground" aria-live="polite">
          {state === "saving" ? tr("Saving…") : state === "saved" ? tr("Saved") : `/ ${scale}`}
        </span>
      </div>
      <Input
        aria-label={tv("Note for {{metric}}", { metric: kpiName(line.metric) || tr("this KPI") })}
        className="h-7 text-xs"
        value={note}
        maxLength={200}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => void save()}
        placeholder={tr("One line, optional")}
      />
      {typeof state === "object" && <span className="text-[11px] text-[rgb(var(--bad))]">{state.error}</span>}
    </div>
  );
}

const MY_STAGE: Record<api.MyReview["cycle_status"], string> = {
  OPEN: "Open",
  SCORING: "Scoring",
  RELEASED: "Released",
  CLOSED: "Closed",
};

/**
 * The employee's half: rate yourself while the round is open, read the result
 * once it is released, and answer it.
 *
 * Before release the server sends targets and the person's own ratings and
 * nothing scored, so this card cannot show a manager's number early even by
 * mistake. A dispute demands words: "I disagree" with no reason is not a record
 * anybody can act on later.
 */
export function MyReviewCard({ review, onSaved }: { review: api.MyReview; onSaved: () => void }) {
  const [comment, setComment] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const open = review.cycle_status === "OPEN";
  const shown = review.scores_visible;
  const answered = review.status !== "SUBMITTED";

  async function respond(agree: boolean) {
    setBusy(agree ? "agree" : "dispute");
    setError(null);
    try {
      await api.respondToReview(review.appraisal_review_id, agree, comment || undefined);
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="lux-card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{review.cycle_name || review.cycle_code}</span>
          {shown && review.status !== "SUBMITTED" ? (
            <Pill tone={STATUS_TONE[review.status] || "mute"}>{statusLabel(review.status)}</Pill>
          ) : shown ? (
            <Pill tone="warn">{tr("Needs Your Answer")}</Pill>
          ) : (
            <Pill tone={open ? "warn" : "mute"}>{trc(MY_STAGE[review.cycle_status], "round")}</Pill>
          )}
        </div>
        {shown && review.overall_score != null && (
          <span className="text-sm">
            <span className="num font-semibold text-foreground">{figure(review.overall_score)}</span>
            {review.band ? <span className="text-muted-foreground">, {trc(review.band, "band")}</span> : null}
          </span>
        )}
      </div>

      {open && <Callout tone="info">{tr("Rate yourself on each KPI. Your manager rates you once scoring starts.")}</Callout>}
      {review.cycle_status === "SCORING" && (
        <Callout tone="info">{tr("Your manager is scoring. Your ratings are locked.")}</Callout>
      )}

      {review.lines.length > 0 && (
        // On a phone the five columns scroll sideways inside their own box, with
        // the metric frozen at the left (`table-frozen`, as `<Table
        // freezeFirstColumn>` does), so a number is never read without its KPI.
        <div className="table-frozen overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[32rem] text-sm">
            <thead className="bg-secondary">
              <tr className="border-b text-left">
                <th className="px-3 py-2 font-semibold uppercase text-muted-foreground">{tr("Metric")}</th>
                <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Weight")}</th>
                <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{trc("Yours", "rating")}</th>
                {shown && (
                  <>
                    <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{trc("Manager", "rating")}</th>
                    <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{trc("Evidence", "review")}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {review.lines.map((l) => (
                <tr key={l.appraisal_id} className="border-b align-top last:border-0">
                  <td className="px-3 py-1.5">
                    <span className="font-medium text-foreground">{kpiName(l.metric)}</span>
                    {targetOf(l) && (
                      <span className="block text-[11px] text-muted-foreground">
                        {l.kind === "text" ? targetOf(l) : `${tr("Target")} ${targetOf(l)}`}
                      </span>
                    )}
                    {shown && l.comments && <span className="block text-[11px] text-muted-foreground">{l.comments}</span>}
                  </td>
                  <td className="num px-3 py-1.5 text-right text-muted-foreground">{l.weight != null ? percentFmt(l.weight) : ""}</td>
                  <td className="px-3 py-1.5 text-right">
                    {open ? (
                      <SelfRow line={l} onSaved={onSaved} />
                    ) : (
                      <>
                        <span className="num text-foreground">{figure(l.self_rating)}</span>
                        {l.self_note && <span className="block text-[11px] text-muted-foreground">{l.self_note}</span>}
                      </>
                    )}
                  </td>
                  {shown && (
                    <>
                      <td className="num px-3 py-1.5 text-right font-semibold text-foreground">
                        {onScale(l.rating, l.scale_max)}
                      </td>
                      <td className="num px-3 py-1.5 text-right text-muted-foreground">
                        {num(l.evidence_rating) !== null ? figure(l.evidence_rating) : null}
                        {workingOf(l.evidence) && <span className="block text-[11px]">{workingOf(l.evidence)}</span>}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {shown && review.manager_comment && (
        <p className="whitespace-pre-line text-sm text-muted-foreground">{review.manager_comment}</p>
      )}

      {shown && review.training && review.training.metrics.length > 0 && (
        <Callout tone="info" title={tr("Training worth considering")}>
          {tv("Needs work: {{names}}.", { names: review.training.metrics.map(kpiName).join(", ") })}{" "}
          {review.training.sessions.length > 0
            ? tv("Sessions coming up: {{names}}.", { names: review.training.sessions.map((t) => t.title).join(", ") })
            : ""}
        </Callout>
      )}

      {shown && <DisputeRecord own answer={review.dispute_answer} />}
      {shown && review.status === "DISPUTED" && (
        <p className="text-xs text-muted-foreground">{tr("Your manager or HR will answer you here.")}</p>
      )}

      {shown &&
        (answered ? (
          review.employee_comment ? (
            <p className="text-xs text-muted-foreground">
              {tr("You said:")} <span className="text-foreground">{review.employee_comment}</span>
            </p>
          ) : null
        ) : (
          <div className="flex flex-col gap-2 border-t pt-3">
            <label className="text-xs text-muted-foreground" htmlFor={`resp-${review.appraisal_review_id}`}>
              {tr("Your comments, required if you disagree.")}
            </label>
            <Input
              id={`resp-${review.appraisal_review_id}`}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={tr("Anything you want on the record")}
            />
            {error && <ErrorState message={error} />}
            <div className="flex flex-wrap justify-end gap-2">
              {/* A dispute is a record somebody reads later, so it carries a
                  reason: the button waits for one rather than sending an empty
                  dispute and printing the server's refusal. */}
              <Button
                size="sm"
                variant="outline"
                loading={busy === "dispute"}
                disabled={!comment.trim() || !!busy}
                onClick={() => respond(false)}
              >
                {tr("I Disagree")}
              </Button>
              <Button size="sm" loading={busy === "agree"} disabled={!!busy} onClick={() => respond(true)}>
                {tr("I Acknowledge This")}
              </Button>
            </div>
          </div>
        ))}
    </div>
  );
}

export default AppraisalReviewModal;
