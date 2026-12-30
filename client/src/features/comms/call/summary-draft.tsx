/**
 * The caller's summary draft editor (decision row 3: nothing posts a summary
 * by itself; the caller reads, edits and sends).
 *
 * Embedded twice: pinned above the composer of the conversation (owner
 * decision O3, pinned-call-summary.tsx) and on the call's own page
 * (call-record.tsx). The caller edits the prose, the key points and the
 * follow-ups, switches EN/FR (which redrafts the whole draft), then sends or
 * discards. Key points are minutes in the draft language (CALL-06). Minutes
 * that could not be transcribed are named. The state machine lives in
 * summary-draft-state.ts.
 */
import * as React from "react";
// The same shared schema the send endpoint parses, so the button can say what
// is wrong before the caller meets a 422.
import { callSummary } from "@shared";
import { tr, trc, tv } from "@/lib/i18n";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { TrashIcon } from "@/components/ui/icons";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { cn } from "@/lib/cn";
import * as api from "@/lib/smartcomm-api";
import { EMPTY, isEditable, reasonOf, sendablePayload, summaryDraftReducer } from "./summary-draft-state";
import { provenanceLabel } from "./call-provenance";
import type { CallSpeaker, CallVoice } from "@/lib/smartcomm-api";
import { gapsSentence, speakerName, transcriptionReasonSentence } from "./call-labels";

/** Which of a group's people a point or a task is of, or nobody in particular. */
function WhoSelect({ label, people, value, onChange, className }: {
  label: string; people: CallVoice[]; value: CallSpeaker | null; onChange: (side: CallSpeaker | null) => void; className?: string;
}) {
  return (
    <Select
      className={cn("w-auto max-w-[calc(100%-3rem)] sm:max-w-[12rem]", className)}
      aria-label={label}
      value={value ?? ""}
      onChange={(e) => onChange(people.find((p) => p.side === e.target.value)?.side ?? null)}
    >
      <option value="">{tr("Nobody Named")}</option>
      {people.map((p) => <option key={p.side} value={p.side}>{speakerName(p.side, p.name)}</option>)}
    </Select>
  );
}

// @access:open the summary of the reader's OWN call: send, discard and regenerate (`/calls/:id/summary/…`) need only Calls view, and the remove buttons edit the unsent draft.
export function CallSummaryEditor({
  callId,
  onChanged,
  refreshKey,
}: {
  callId: string;
  /** After a send or a discard, so the page around it can refresh. */
  onChanged?: () => void;
  /** Bumped when the server redrafted the summary; re-read unless the caller
   *  has unsent edits, which a redraft must never overwrite. */
  refreshKey?: number;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [state, dispatch] = React.useReducer(summaryDraftReducer, EMPTY);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    try {
      const view = await api.getCallSummary(callId);
      dispatch({ type: "loaded", view });
    } catch (e) {
      // A draft still being written is a 200 with no summary, so an error
      // here is a real one: say it, rather than "Transcribing…" for ever (C6).
      dispatch({ type: "loadFailed", message: reasonOf(e, tr("The summary could not be loaded.")) });
    } finally {
      setLoading(false);
    }
  }, [callId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const dirty = React.useRef(false);
  dirty.current = state.dirty;

  // The rewrite is a job (audit C8): after the request, the draft is re-read
  // until it is in the language asked for, or has stopped being a draft.
  const rewriteTo = React.useRef<"en" | "fr" | null>(null);
  const checkRewrite = React.useCallback(async () => {
    const target = rewriteTo.current;
    if (!target) return;
    try {
      const view = await api.getCallSummary(callId);
      const s = view.summary;
      if (!s || s.language === target || s.draft_status !== "PENDING_REVIEW") {
        rewriteTo.current = null;
        dispatch({ type: "loaded", view });
      }
    } catch {
      /* @silent:parse — the next poll asks again; the timeout below says so. */
    }
  }, [callId]);

  React.useEffect(() => {
    if (!refreshKey) return;
    if (rewriteTo.current) void checkRewrite();
    else if (!dirty.current) void load();
  }, [refreshKey, load, checkRewrite]);

  React.useEffect(() => {
    if (!state.regenerating) return;
    const poll = setInterval(() => void checkRewrite(), 2000);
    const giveUp = setTimeout(() => {
      rewriteTo.current = null;
      dispatch({ type: "error", message: tr("Could not rewrite the summary. Try again.") });
    }, 90_000);
    return () => {
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [state.regenerating, checkRewrite]);

  // A draft that is still being written is worth waiting for.
  React.useEffect(() => {
    if (!loading && state.status !== "waiting") return;
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [loading, state.status, load]);

  const regenerate = async (language: "en" | "fr") => {
    if (!isEditable(state) || state.regenerating) return;
    // A rewrite replaces the prose. Unsent edits are the caller's own words,
    // so they are not thrown away without asking (audit C3).
    if (state.dirty) {
      const ok = await confirm({
        title: language === "fr" ? tr("Rewrite the summary in French?") : tr("Rewrite the summary in English?"),
        body: tr("Your changes to this draft are replaced."),
        confirmLabel: tr("Rewrite It"),
        cancelLabel: tr("Keep My Changes"),
        destructive: true,
      });
      if (!ok) return;
    }
    dispatch({ type: "regenerate", language });
    try {
      await api.regenerateCallSummary(callId, language);
      rewriteTo.current = language;
    } catch (e) {
      dispatch({ type: "error", message: reasonOf(e, tr("Could not rewrite the summary. Try again.")) });
    }
  };

  const payload = sendablePayload(state);
  const { people } = state;
  const validation = (people ? callSummary.schemaFor(people.map((p) => p.side)) : callSummary.schema).safeParse(payload);

  const send = async () => {
    if (!isEditable(state) || state.regenerating) return;
    dispatch({ type: "send" });
    try {
      const out = await api.sendCallSummary(callId, {
        summary_text: payload.summary,
        key_points: payload.key_points,
        follow_ups: payload.follow_ups,
      });
      dispatch({ type: "sent", isUpdate: out.is_update });
      toast.success(tr("Summary sent to the conversation"));
      onChanged?.();
    } catch (e) {
      dispatch({ type: "error", message: reasonOf(e, tr("Could not send the summary. Try again.")) });
    }
  };

  const discard = async () => {
    const ok = await confirm({
      title: tr("Discard this summary?"),
      body: tr("The draft is kept on the call but can no longer be sent."),
      confirmLabel: tr("Discard Summary"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    dispatch({ type: "discard" });
    try {
      await api.discardCallSummary(callId);
      dispatch({ type: "discarded" });
      onChanged?.();
    } catch (e) {
      dispatch({ type: "error", message: reasonOf(e, trc("Could not discard the draft. Try again.", "summary")) });
    }
  };

  const editing = state.status === "ready" || state.status === "sending" || state.status === "error";

  return (
    <div className="space-y-3">
      {state.hasDraft && (
        <p className="text-micro text-muted-foreground">{provenanceLabel(state.provenance)}</p>
      )}

      {state.status === "failed" && (
        <Callout tone="bad">
          <p>{state.error}</p>
          <Button
            className="mt-2"
            size="sm"
            variant="outline"
            icon={null}
            onClick={() => {
              setLoading(true);
              void load();
            }}
          >
            {tr("Try Again")}
          </Button>
        </Callout>
      )}

      {state.status === "waiting" && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {loading ? tr("Loading…") : tr("Transcribing the call…")}
        </p>
      )}
      {state.status === "sent" && (
        <p className="text-sm text-muted-foreground">
          {tr("This summary has been sent to the conversation.")}
        </p>
      )}
      {state.status === "discarded" && (
        <p className="text-sm text-muted-foreground">{tr("This draft was discarded.")}</p>
      )}

      {editing && (
        <>
          {transcriptionReasonSentence(state.reason, !!people) && (
            <Callout tone="warn">{transcriptionReasonSentence(state.reason, !!people)}</Callout>
          )}
          {state.gaps.length > 0 && (
            <Callout tone="warn">{gapsSentence(state.gaps, people)}</Callout>
          )}
          {state.updateAvailable && (
            <Callout tone="info">
              {tr("The certified transcript is ready: you can post an updated summary.")}
            </Callout>
          )}

          <Field label={tr("Summary")} htmlFor="call-summary-text">
            <Textarea
              id="call-summary-text"
              value={state.text}
              onChange={(e) => dispatch({ type: "edit", text: e.target.value })}
              rows={5}
              maxLength={callSummary.LIMITS.summaryMax}
            />
          </Field>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-micro text-muted-foreground">{tr("Rewrite in:")}</span>
            <Segmented<"en" | "fr">
              label={tr("Summary Language")}
              value={state.language}
              options={[
                { value: "en", label: tr("English"), disabled: state.regenerating },
                { value: "fr", label: tr("French"), disabled: state.regenerating },
              ]}
              onChange={(language) => void regenerate(language)}
            />
            {state.regenerating && (
              <span className="text-micro text-muted-foreground" aria-live="polite">{tr("Rewriting…")}</span>
            )}
          </div>

          {state.points.length > 0 && (
            <fieldset>
              {/* The ⓘ is a sibling of the legend, never inside it, or its name
                  joins the group's (FRONTEND_GUIDE §3.17); the float keeps the
                  two on one line. */}
              <legend className="float-left mr-1 text-xs font-medium text-muted-foreground">{tr("Key Points")}</legend>
              <InfoHint label={tr("About key points")}>
                {tr("What was decided or raised, in the summary's language. The exact words are in the transcript.")}
              </InfoHint>
              <div className="clear-left space-y-2 pt-2">
                {state.points.map((p, i) => (
                  <div key={i} className={cn("flex flex-wrap items-center gap-x-2 sm:flex-nowrap", people && "gap-y-2")}>
                    <Textarea
                      grow
                      // Among several people the name is a list to choose from: on a phone it
                      // goes under the words, which would keep room for one of them beside it.
                      className={cn("min-w-0 flex-1", people && "basis-full sm:basis-0")}
                      aria-label={tv("Key point {{n}}", { n: i + 1 })}
                      value={p.text}
                      maxLength={callSummary.LIMITS.textMax}
                      onChange={(e) => dispatch({
                        type: "edit",
                        points: state.points.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)),
                      })}
                    />
                    {people ? (
                      <WhoSelect
                        label={tv("Who raised key point {{n}}", { n: i + 1 })}
                        people={people}
                        value={p.raised_by}
                        onChange={(raised_by) => dispatch({
                          type: "edit",
                          points: state.points.map((x, j) => (j === i ? { ...x, raised_by } : x)),
                        })}
                      />
                    ) : (
                      <span className="order-first w-full shrink-0 text-micro text-muted-foreground sm:order-none sm:w-auto">
                        {p.raised_by === "caller" ? tr("you") : tr("them")}
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      icon={null}
                      aria-label={tv("Remove key point {{n}}", { n: i + 1 })}
                      onClick={() => dispatch({ type: "edit", points: state.points.filter((_, j) => j !== i) })}
                    >
                      <TrashIcon width={16} height={16} />
                    </Button>
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          {state.followUps.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-muted-foreground">{tr("Follow-Ups")}</legend>
              {state.followUps.map((f, i) => {
                const update = (patch: Partial<typeof f>) => dispatch({
                  type: "edit",
                  followUps: state.followUps.map((x, j) => (j === i ? { ...x, ...patch } : x)),
                });
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Textarea
                      grow
                      // On a phone the words have the whole width. Who does it stands under
                      // them, and the date beside the name where the whole name leaves room.
                      className="min-w-[12rem] flex-1 basis-full sm:basis-0"
                      aria-label={tv("Follow-up {{n}}", { n: i + 1 })}
                      value={f.text}
                      maxLength={callSummary.LIMITS.textMax}
                      onChange={(e) => update({ text: e.target.value })}
                    />
                    {people ? (
                      <WhoSelect
                        label={tv("Who does follow-up {{n}}", { n: i + 1 })}
                        people={people}
                        value={f.owner}
                        onChange={(owner) => update({ owner })}
                        className="flex-auto sm:flex-none"
                      />
                    ) : (
                      <Select
                        className="w-auto"
                        aria-label={tv("Who does follow-up {{n}}", { n: i + 1 })}
                        value={f.owner ?? "caller"}
                        onChange={(e) => update({ owner: e.target.value === "callee" ? "callee" : "caller" })}
                      >
                        <option value="caller">{tr("You")}</option>
                        <option value="callee">{tr("Them")}</option>
                      </Select>
                    )}
                    <div className="flex shrink-0 items-center gap-2">
                      <DateField
                        className="w-[8.5rem] sm:w-[9.5rem]"
                        aria-label={tv("Due date of follow-up {{n}}", { n: i + 1 })}
                        value={f.due || ""}
                        onChange={(iso) => update({ due: iso || null })}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={null}
                        aria-label={tv("Remove follow-up {{n}}", { n: i + 1 })}
                        onClick={() => dispatch({ type: "edit", followUps: state.followUps.filter((_, j) => j !== i) })}
                      >
                        <TrashIcon width={16} height={16} />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </fieldset>
          )}

          {state.error && <Callout tone="bad">{state.error}</Callout>}
          {!payload.summary.trim() && (
            <p className="text-xs text-muted-foreground">{tr("Write a summary to send it.")}</p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => void discard()}
              disabled={state.status === "sending"}
              icon={null}
            >
              {trc("Discard", "summary")}
            </Button>
            <Button
              onClick={() => void send()}
              disabled={state.status === "sending" || state.regenerating || !validation.success}
              loading={state.status === "sending"}
            >
              {state.updateAvailable ? tr("Post Updated Summary") : tr("Send to Conversation")}
            </Button>
          </div>
        </>
      )}
      {confirmDialog}
    </div>
  );
}
