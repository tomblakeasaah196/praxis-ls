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
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Select } from "@/components/ui/modal";
import { usePrompt } from "@/components/ui/use-prompt";
import { SOURCE_LABEL, SOURCES } from "./appraisal-sources";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt, num as figure } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  SUBMITTED: "warn",
  ACKNOWLEDGED: "ok",
  DISPUTED: "bad",
  FINALISED: "blue",
};

/** A review's state in words. The pill printed the stored code ("DISPUTED"). */
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  ACKNOWLEDGED: "Acknowledged",
  DISPUTED: "Disputed",
  FINALISED: "Finalised",
};
const statusLabel = (s: string) => tr(STATUS_LABEL[s] || s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " "));

const num = (v: unknown) => (v == null ? null : Number(v));

/** Why a line has no evidence-derived rating — in words, never as a zero. */
const REASONS: Record<string, string> = {
  manual: "Scored by hand",
  no_attendance: "No attendance recorded",
  not_rostered: "Not rostered on any training",
  no_target: "No target set",
  unknown_source: "Source not understood",
};

function reasonOf(line: api.ReviewLine): string | null {
  const e = (line.ai_evidence || {}) as { reason?: string; source?: string };
  if (num(line.ai_rating) !== null) return null;
  if (e.reason && REASONS[e.reason]) return REASONS[e.reason];
  if (!line.auto_source) return REASONS.manual;
  return "Not measured";
}

/** The counts behind a rating — an employee disputing a score is entitled to
 *  the arithmetic, not the verdict. */
function workingOf(line: api.ReviewLine): string | null {
  const e = line.ai_evidence as Record<string, number | string> | null;
  if (!e) return null;
  const parts = Object.entries(e)
    .filter(([k]) => k !== "source" && k !== "reason")
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`);
  return parts.length ? parts.join(" · ") : null;
}

export function AppraisalReviewModal({
  reviewId,
  onClose,
  onSaved,
}: {
  reviewId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const q = useResource(() => api.getReview(reviewId), [reviewId]);
  // Every write on a review (targets, ratings, the narrative, Submit) is `edit`
  // on appraisals (MOD-13). A role that can only read sees the review, frozen.
  const can = useCan("MOD-13");
  const canEdit = can("edit");
  const [comment, setComment] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Manual scoring (10708): the manager's own rating per KPI line, beside the
  // evidence-derived suggestion — never merged. `edits` holds what is typed
  // before it is committed on blur/Enter; `lineBusy` names the line being
  // written so the control can say so.
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const [lineBusy, setLineBusy] = React.useState<string | null>(null);
  const [prompt, promptDialog] = usePrompt();
  // The mini form that adds a KPI to this person while the round is open.
  const [adding, setAdding] = React.useState(false);
  const [kpi, setKpi] = React.useState({ metric: "", target: "", weight: "", source: "" });
  const r = q.data;
  // Targets are set while the round is Open; ratings are given once scoring starts.
  const isOpen = r?.cycle_status === "OPEN";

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
          metric: l.metric || tr("This KPI"),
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
      await api.addRoundTarget(r.appraisal_cycle_id, {
        employee_id: r.employee_id,
        metric: kpi.metric.trim(),
        target_value: kpi.target === "" ? null : Number(kpi.target),
        weight: kpi.weight === "" ? null : Number(kpi.weight),
        auto_source: (kpi.source || null) as api.KpiSource | null,
      });
      setKpi({ metric: "", target: "", weight: "", source: "" });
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

  async function narrate() {
    setBusy("narrate");
    setError(null);
    try {
      const row = await api.narrateReview(reviewId);
      // The narrative is a SUGGESTION. It lands in the draft box for the
      // manager to edit and is never shown to the employee as it stands —
      // which is why `ai_summary` and `manager_comment` are different columns.
      if (row.ai_summary) setComment((c) => (c && c.trim() ? c : row.ai_summary || ""));
      q.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    setBusy("submit");
    setError(null);
    try {
      await api.submitReview(reviewId, comment || undefined);
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const locked = (!!r && r.status !== "DRAFT") || !canEdit;

  return (
    <Modal
      open
      onClose={onClose}
      title={r ? r.employee_name || "Review" : "Review"}
      description={r ? `${r.cycle_name || r.cycle_code} · ${dateFmt(r.starts_on)} to ${dateFmt(r.ends_on)}` : ""}
    >
      {promptDialog}
      {q.error ? (
        <ErrorState message={q.error} />
      ) : !r ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{tr("Loading…")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Pill tone={STATUS_TONE[r.status] || "mute"}>{statusLabel(r.status)}</Pill>
            {isOpen && <Pill tone="warn">{tr("Round open")}</Pill>}
            {r.overall_score != null && (
              <span className="text-sm text-muted-foreground">
                Overall <span className="num font-semibold text-foreground">{figure(r.overall_score)}</span>
                {r.band ? `, ${r.band}` : ""}
              </span>
            )}
            {r.weights && !r.weights.balanced && (
              // Reported, not enforced: a target set being built is legitimately
              // unbalanced. It matters here because the roll-up renormalises,
              // and the manager should know the denominator is not 100.
              <span className="text-xs text-[rgb(var(--warn))]">
                Weights total {r.weights.total}%, not 100%
              </span>
            )}
          </div>

          {r.status === "DISPUTED" && (
            <Callout tone="bad" title="The employee disputes this review">
              {r.employee_comment}
            </Callout>
          )}
          {r.status === "ACKNOWLEDGED" && r.employee_comment && (
            <Callout tone="ok" title="The employee acknowledged it">
              {r.employee_comment}
            </Callout>
          )}

          {r.training && r.training.metrics.length > 0 && (
            <Callout tone="warn" title={tr("Low scores: suggest training")}>
              {tr("Needs work")}: {r.training.metrics.join(", ")}.
              {r.training.sessions.length > 0
                ? ` ${tr("Coming up")}: ${r.training.sessions.map((s) => s.title).join(", ")}.`
                : ` ${tr("No training session is scheduled yet.")}`}
            </Callout>
          )}

          {isOpen && canEdit && (
            <div className="rounded-lg border p-3">
              {adding ? (
                <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_4.5rem_minmax(0,9rem)_auto]" onSubmit={addKpi}>
                  <Input
                    aria-label={tr("Metric")}
                    value={kpi.metric}
                    onChange={(e) => setKpi((k) => ({ ...k, metric: e.target.value }))}
                    placeholder={tr("Metric")}
                  />
                  <Input
                    aria-label={tr("Target")}
                    type="number"
                    className="num text-right"
                    value={kpi.target}
                    onChange={(e) => setKpi((k) => ({ ...k, target: e.target.value }))}
                    placeholder={tr("Target")}
                  />
                  <Input
                    aria-label={tr("Weight")}
                    type="number"
                    min="0"
                    max="100"
                    className="num text-right"
                    value={kpi.weight}
                    onChange={(e) => setKpi((k) => ({ ...k, weight: e.target.value }))}
                    placeholder="%"
                  />
                  <Select
                    aria-label={tr("Scored From")}
                    value={kpi.source}
                    onChange={(e) => setKpi((k) => ({ ...k, source: e.target.value }))}
                  >
                    <option value="">{tr("Set by hand")}</option>
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {tr(SOURCE_LABEL[s])}
                      </option>
                    ))}
                  </Select>
                  <div className="flex gap-2">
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
            <div className="lux-card overflow-hidden">
              <div className="max-h-[46vh] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-secondary">
                    <tr className="border-b text-left">
                      <th className="px-3 py-2 font-semibold uppercase text-muted-foreground">Metric</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Weight")}</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Self")}</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Evidence")}</th>
                      {/* The human's number. Editable while DRAFT — the
                          evidence column beside it is the suggestion, this is
                          the decision, and the two are never merged. */}
                      <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">
                        {tr("Rating")}
                        {!locked && !isOpen && <span className="block text-[10px] font-normal">Yours, type to score</span>}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.lines || []).map((l) => (
                      <tr key={l.appraisal_id} className="border-b last:border-0 align-top">
                        <td className="px-3 py-1.5">
                          <span className="font-medium text-foreground">{l.metric || "—"}</span>
                          {isOpen && canEdit && l.kpi_target_id && (
                            <button
                              type="button"
                              className="ml-2 text-xs text-muted-foreground hover:text-foreground"
                              aria-label={tv("Remove {{metric}}", { metric: l.metric || tr("this KPI") })}
                              disabled={!!lineBusy}
                              onClick={() => void dropKpi(l)}
                            >
                              ✕
                            </button>
                          )}
                          {workingOf(l) && (
                            <span className="block text-[11px] text-muted-foreground">{workingOf(l)}</span>
                          )}
                        </td>
                        <td className="num px-3 py-1.5 text-right text-muted-foreground">
                          {isOpen && canEdit && l.kpi_target_id ? (
                            <input
                              type="number"
                              min={0}
                              max={100}
                              aria-label={`${tr("Weight")} ${l.metric || ""}`}
                              disabled={!!lineBusy}
                              className="h-7 w-14 rounded-md border bg-background px-1.5 text-right text-sm"
                              defaultValue={l.weight != null ? String(l.weight) : ""}
                              onBlur={(e) => void setWeight(l, e.target.value)}
                            />
                          ) : l.weight != null ? (
                            `${figure(l.weight)}%`
                          ) : (
                            "—"
                          )}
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
                          {locked ? (
                            <>
                              <span className={cn(num(l.rating) !== null ? "num font-semibold text-foreground" : "num text-muted-foreground")}>
                                {figure(l.rating)}
                              </span>
                              {l.is_calibrated && (
                                <span className="ml-1 text-[10px] text-muted-foreground" title="Set by a person">
                                  ✓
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
                                aria-label={`Your rating for ${l.metric || "this KPI"}`}
                                placeholder={num(l.ai_rating) !== null ? `AI ${l.ai_rating}` : "—"}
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
                              ) : l.is_calibrated ? (
                                <button
                                  type="button"
                                  title="Clear your rating and follow the evidence suggestion again"
                                  aria-label={`Clear your rating for ${l.metric || "this KPI"}`}
                                  className="text-xs text-muted-foreground hover:text-foreground"
                                  onClick={() => void rate(l, null)}
                                >
                                  ✕
                                </button>
                              ) : null}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!(r.lines || []).length && (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-sm text-muted-foreground">
                          No KPI targets for this employee in this round.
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
                <p className="micro">Manager's comments</p>
                {canEdit && (
                  <Button size="sm" variant="outline" loading={busy === "narrate"} disabled={locked} onClick={narrate}>
                    Draft with AI
                  </Button>
                )}
              </div>
              <label className="sr-only" htmlFor="review-comment">
                Manager&apos;s comments
              </label>
              <textarea
                id="review-comment"
                className="h-[38vh] w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm leading-relaxed"
                value={comment ?? ""}
                disabled={locked}
                onChange={(e) => setComment(e.target.value)}
                placeholder="What went well, what needs attention, and what to do next."
              />
              {r.ai_summary && (
                <p className="text-[11px] text-muted-foreground">
                  A draft narrative was written by {r.ai_model}. It is a suggestion:
                  the employee only ever sees what is in the box above.
                </p>
              )}
            </div>
          </div>

          {error && <ErrorState message={error} />}
          <div className="flex justify-end gap-2 border-t pt-3">
            <Button variant="outline" onClick={onClose} disabled={!!busy}>
              Close
            </Button>
            {canEdit && !locked && (
              <Button loading={busy === "submit"} onClick={submit}>
                Submit review
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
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
          aria-label={tv("Your rating for {{metric}}", { metric: line.metric || tr("this KPI") })}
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
        aria-label={tv("Note for {{metric}}", { metric: line.metric || tr("this KPI") })}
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
            <Pill tone={open ? "warn" : "mute"}>{trc(MY_STAGE[review.cycle_status], "state")}</Pill>
          )}
        </div>
        {shown && review.overall_score != null && (
          <span className="text-sm">
            <span className="num font-semibold text-foreground">{figure(review.overall_score)}</span>
            {review.band ? <span className="text-muted-foreground">, {review.band}</span> : null}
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
                <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Yours")}</th>
                {shown && (
                  <>
                    <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Manager")}</th>
                    <th className="px-3 py-2 text-right font-semibold uppercase text-muted-foreground">{tr("Evidence")}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {review.lines.map((l) => (
                <tr key={l.appraisal_id} className="border-b align-top last:border-0">
                  <td className="px-3 py-1.5">
                    <span className="font-medium text-foreground">{l.metric || "—"}</span>
                    {l.target_value != null && (
                      <span className="block text-[11px] text-muted-foreground">
                        {tr("Target")} {figure(l.target_value)}
                      </span>
                    )}
                    {shown && l.comments && <span className="block text-[11px] text-muted-foreground">{l.comments}</span>}
                  </td>
                  <td className="num px-3 py-1.5 text-right text-muted-foreground">{l.weight != null ? `${figure(l.weight)}%` : "—"}</td>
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
                        {figure(l.rating)}
                      </td>
                      <td className="num px-3 py-1.5 text-right text-muted-foreground">
                        {num(l.evidence_rating) !== null ? figure(l.evidence_rating) : <span className="text-[11px]">—</span>}
                        {workingOf({ ai_evidence: l.evidence } as api.ReviewLine) && (
                          <span className="block text-[11px]">{workingOf({ ai_evidence: l.evidence } as api.ReviewLine)}</span>
                        )}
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
          {tr("Needs work")}: {review.training.metrics.join(", ")}.
          {review.training.sessions.length > 0
            ? ` ${tr("Coming up")}: ${review.training.sessions.map((t) => t.title).join(", ")}.`
            : ""}
        </Callout>
      )}

      {shown &&
        (answered ? (
          review.employee_comment ? (
            <p className="text-xs text-muted-foreground">
              You said: <span className="text-foreground">{review.employee_comment}</span>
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
              placeholder="Anything you want on the record"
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
