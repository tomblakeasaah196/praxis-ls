/**
 * The two small decisions HR takes on a query, besides sanctioning it: accept
 * the explanation and close it, or write down an answer that came on paper.
 */
import * as React from "react";
import { hrDiscipline } from "@praxis/shared";
import { tr, tv } from "@/lib/i18n";
import { money, todayISO } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { ErrorState } from "@/components/ui/states";
import { Field, Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";

/** The buttons and the sending, the same on both. */
function DecisionDialog({
  title,
  confirm,
  cancel,
  blocked = false,
  send,
  onClose,
  onDone,
  children,
}: {
  title: string;
  confirm: string;
  cancel: string;
  blocked?: boolean;
  send: () => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await send();
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {children}
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {cancel}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || blocked}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Close with no sanction. Where the days it is about were charged, accepting
 * the explanation asks about the money too, with Yes already chosen: closing
 * the query used to leave the deduction coming off the payslip (TIM-09).
 */
export function CloseQueryDialog({
  queryId,
  deduction,
  onClose,
  onDone,
}: {
  queryId: string;
  deduction?: { days: number; amount: number } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = React.useState("");
  const [waive, setWaive] = React.useState(true);
  const charged = Number(deduction?.days) > 0;
  return (
    <DecisionDialog
      title={tr("Close this query with no sanction?")}
      confirm={tr("Close Query")}
      cancel={tr("Keep It Open")}
      send={() =>
        tenant(`/hr/queries/${queryId}/close`, {
          method: "POST",
          body: { note: note.trim() || null, ...(charged ? { waive_deduction: waive } : {}) },
        })
      }
      onClose={onClose}
      onDone={onDone}
    >
      <p className="text-sm text-muted-foreground">
        {tr("The case ends here. The query and the employee's answer stay on their file.")}
      </p>
      {charged && (
        <Checkbox
          checked={waive}
          onCheckedChange={(v) => setWaive(v === true)}
          label={tv("Waive the deduction as well: {{amount}}", { amount: money(deduction?.amount) })}
        />
      )}
      <Field label={tr("Note")}>
        <Textarea rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </DecisionDialog>
  );
}

/** Somebody with no sign-in could never answer, and counted as unanswered (TIM-45). */
export function RecordAnswerDialog({
  queryId,
  raisedOn,
  onClose,
  onDone,
}: {
  queryId: string;
  raisedOn?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = React.useState({ response: "", answered_on: todayISO() });
  const parsed = hrDiscipline.queryAnswer.safeParse({ response: f.response, answered_on: f.answered_on || null });
  return (
    <DecisionDialog
      title={tr("Record Their Answer")}
      confirm={tr("Save Answer")}
      cancel={tr("Cancel")}
      blocked={!parsed.success}
      send={() => tenant(`/hr/queries/${queryId}/answer`, { method: "POST", body: parsed.data })}
      onClose={onClose}
      onDone={onDone}
    >
      <p className="text-sm text-muted-foreground">
        {tr("For an answer given on paper or in person. Their file shows that you wrote it down.")}
      </p>
      <Field label={tr("What They Said")} required>
        <Textarea rows={5} maxLength={5000} value={f.response} onChange={(e) => setF((s) => ({ ...s, response: e.target.value }))} />
      </Field>
      <Field label={tr("Answered On")} required>
        <DateField
          required
          value={f.answered_on}
          min={raisedOn ? String(raisedOn).slice(0, 10) : undefined}
          max={todayISO()}
          onChange={(v) => setF((s) => ({ ...s, answered_on: v }))}
        />
      </Field>
    </DecisionDialog>
  );
}
