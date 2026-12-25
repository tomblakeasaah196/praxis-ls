/**
 * Stopping leave: a request that waits is withdrawn, approved leave that has
 * not begun is cancelled, and leave already under way ENDS (TIM-07).
 *
 * The days somebody has already taken stay taken. Cancelling on the last day
 * used to hand every day back, so a week of leave could be had for nothing.
 * The dialog therefore says what goes back before it is pressed, and only HR
 * can say the opposite, that the leave was never taken.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { daysText, isLeave, leavePhase } from "./leave-model";

type Stopping = Pick<
  api.LeaveRequest,
  "leave_request_id" | "status" | "kind" | "starts_on" | "ends_on" | "days" | "employee_name"
>;

/** The buttons and the question, for the state the request is in. */
function wording(r: Stopping, mine: boolean): { title: string; confirm: string; keep: string; reason?: string } {
  if (r.status === "REQUESTED") {
    return { title: tr("Withdraw this request?"), confirm: tr("Withdraw Request"), keep: tr("Keep Request"), reason: tr("Reason for Withdrawing") };
  }
  if (!isLeave(r)) return { title: tr("Cancel this mission?"), confirm: tr("Cancel Mission"), keep: tr("Keep Mission") };
  // Leave under way ends: "cancel" promised every day back (TIM-07).
  if (leavePhase(r) === "running") {
    return {
      title: mine || !r.employee_name ? tr("End this leave early?") : tv("End leave early for {{name}}?", { name: r.employee_name }),
      confirm: tr("End Early"),
      keep: tr("Keep Leave"),
      reason: tr("Reason for Ending It"),
    };
  }
  const title =
    mine || !r.employee_name ? tr("Cancel this leave?") : tv("Cancel leave for {{name}}?", { name: r.employee_name });
  return { title, confirm: tr("Cancel Leave"), keep: tr("Keep Leave") };
}

export function CancelLeaveDialog({
  request: r,
  mine = false,
  onClose,
  onDone,
}: {
  request: Stopping;
  /** The person's own leave, from My HR. HR's own dialog can give every day back. */
  mine?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const [never, setNever] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const waiting = r.status === "REQUESTED";
  const phase = leavePhase(r);
  const words = wording(r, mine);
  const counted = isLeave(r) && !waiting;
  const noteError = note.trim().length < 3 ? tr("Say why, in a few words.") : null;
  // Leave that is over can only be undone whole, and that has to be said.
  const mustSay = counted && !mine && phase === "over";

  const effect = (() => {
    if (waiting) return tr("HR is told you withdrew it.");
    if (!counted) return tr("The employee is told.");
    if (phase === "ahead") {
      return mine
        ? tv("Back on your balance: {{days}}. HR is told.", { days: daysText(r.days) })
        : tv("Back on the balance: {{days}}. The employee is told.", { days: daysText(r.days) });
    }
    if (phase === "over") {
      return tv("This leave ended on {{date}}. Cancel it only if it was never taken: every day goes back and Attendance is worked out again.", { date: dateFmt(r.ends_on) });
    }
    return never
      ? tr("Every day goes back to the balance and Attendance is worked out again for the days already past.")
      : tv("This leave started on {{date}}. The days already taken stay taken; only the days left go back, today included.", { date: dateFmt(r.starts_on) });
  })();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (noteError || (mustSay && !never)) return;
    setBusy(true);
    setError(null);
    try {
      if (mine) await api.cancelMyLeave(r.leave_request_id, note.trim());
      else await api.cancelLeave(r.leave_request_id, note.trim(), never ? "ALL" : "UNTAKEN");
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={words.title}>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        <Callout tone={phase === "over" && counted ? "warn" : "info"}>{effect}</Callout>
        <Field label={words.reason ?? tr("Reason for Cancelling")} required error={touched && noteError ? noteError : undefined}>
          <Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => setTouched(true)} />
        </Field>
        {counted && !mine && phase !== "ahead" && (
          <Checkbox
            checked={never}
            onCheckedChange={(v) => setNever(v === true)}
            label={tr("This leave was never taken: give every day back")}
          />
        )}
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {words.keep}
          </Button>
          <Button type="submit" variant="destructive" loading={busy} disabled={busy || Boolean(noteError) || (mustSay && !never)}>
            {words.confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
