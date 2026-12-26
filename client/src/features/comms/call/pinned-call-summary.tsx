/**
 * The caller's call-summary draft, pinned above the composer of the
 * conversation the call was in (owner decision O3). A complete summary posts
 * itself (PPL-12), so what is pinned is one that could not, or every one where
 * the company chose to have them checked first. Collapsed, it says what is
 * waiting: "Later" puts the card away in one click (the draft stays in Calls),
 * "Discard" drops the draft after asking, and "Review & send" opens the same
 * editor as the call's page, so the caller edits, switches language, sends or
 * discards without leaving the chat.
 * The summary notification opens the conversation with it expanded
 * (`?summary=<call id>`). Only the caller has drafts to pin; the callee sees
 * the summary once it is sent, as a message.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { tn, tr, trc } from "@/lib/i18n";
import { dateTimeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { PhoneIcon } from "@/components/ui/icons";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { discardCallSummary, putCallSummaryAway, type PendingCallSummary } from "@/lib/smartcomm-api";
import { CallSummaryEditor } from "./summary-draft";
import { callDuration } from "./call-labels";
import { provenanceLabel } from "./call-provenance";

export function PinnedCallSummary({
  drafts,
  openCallId,
  onOpenChange,
  onChanged,
  refreshKey,
}: {
  /** The caller's pending drafts in this conversation, newest first. */
  drafts: PendingCallSummary[];
  /** The draft to show expanded (from `?summary=`), or null. */
  openCallId: string | null;
  onOpenChange: (callId: string | null) => void;
  /** After a send or a discard: the card goes once the thread re-reads. */
  onChanged: () => void;
  /** Bumped when the server redrafted a summary. */
  refreshKey?: number;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);

  // Put away is put away, until its caller opens it again from Calls.
  const waiting = drafts.filter((d) => !d.put_away_at || d.call_id === openCallId);
  if (!waiting.length) return null;
  const draft = waiting.find((d) => d.call_id === openCallId) || waiting[0];
  const open = openCallId === draft.call_id;
  const others = waiting.length - 1;
  const regionId = `pinned-call-summary-${draft.call_id}`;
  const meta = [dateTimeFmt(draft.started_at), callDuration(draft.duration_seconds)].filter(Boolean).join(" · ");

  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await run();
      toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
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
    if (ok) await act(() => discardCallSummary(draft.call_id), tr("Summary discarded"));
  };

  return (
    <section
      aria-label={tr("Call Summary: Review & Send")}
      className="flex min-h-0 flex-col border-t border-border bg-card px-3 py-2"
    >
      {/* The section may shrink (min-h-0) so on a short screen the editor
          scrolls inside the space left and the composer stays in view. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <PhoneIcon width={16} height={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        {/* Wide enough to read: on a phone the buttons take a line of their own. */}
        <div className="min-w-[13rem] flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{tr("Call Summary: Review & Send")}</p>
          <p className="text-micro text-muted-foreground">
            {meta}
            {draft.provenance ? ` · ${provenanceLabel(draft.provenance)}` : ""}
            {others > 0 ? ` · ${tn(others, "1 more waiting", "{{n}} more waiting")}` : ""}
          </p>
          {/* N4: a draft made from an incomplete transcript says so here too. */}
          {draft.transcription_state === "TRANSCRIPTION_FAILED" && (
            <p className="text-micro text-warn">{tr("Part of this call could not be transcribed.")}</p>
          )}
        </div>
        {others > 0 && (
          <AccessLink to="/comms/calls" className="shrink-0 text-micro text-primary-ink hover:underline">
            {tr("All Calls")}
          </AccessLink>
        )}
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {/* The open editor has its own Discard. */}
          {!open && (
            <Button size="sm" variant="ghost" icon={null} disabled={busy} onClick={() => void discard()}>
              {trc("Discard", "summary")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            icon={null}
            disabled={busy}
            onClick={() => void act(() => putCallSummaryAway(draft.call_id), tr("Put away. The summary is waiting for you in Calls."))}
          >
            {tr("Later")}
          </Button>
          <Button
            size="sm"
            variant={open ? "outline" : "default"}
            icon={null}
            aria-expanded={open}
            aria-controls={regionId}
            onClick={() => onOpenChange(open ? null : draft.call_id)}
          >
            {open ? tr("Hide") : tr("Review & Send")}
          </Button>
        </div>
      </div>
      {open && (
        <div
          id={regionId}
          className="mt-2 max-h-[55vh] min-h-0 overflow-y-auto overscroll-contain rounded-[10px] border border-border bg-background p-3"
        >
          <CallSummaryEditor callId={draft.call_id} onChanged={onChanged} refreshKey={refreshKey} />
          <p className="mt-3 text-micro">
            <AccessLink to={`/comms/calls/${draft.call_id}`} className="text-primary-ink hover:underline">
              {tr("Open the Call Record")}
            </AccessLink>
          </p>
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
