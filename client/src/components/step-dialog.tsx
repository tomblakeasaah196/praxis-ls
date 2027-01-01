/**
 * The question before a step that moves money or a stage (APP-50): what it does,
 * in a sentence, and why when a reason is kept.
 *
 * The dialog takes the step itself, so a refusal of the server is read where the
 * answer was typed, and nothing typed is lost.
 */
import * as React from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

export type StepReason = {
  label?: string;
  placeholder?: string;
  about?: string;
  /** The longest reason the server keeps. */
  max?: number;
  optional?: boolean;
};

export function StepDialog({
  title,
  body,
  reason,
  children,
  confirmLabel,
  cancelLabel = tr("Cancel"),
  destructive,
  ready = true,
  act,
  refusal = errMsg,
  onDone,
  onClose,
}: {
  title: string;
  /** What the step does: this is the moment to say it. */
  body?: React.ReactNode;
  /** It is kept with a reason. */
  reason?: StepReason;
  /** Anything else it asks: a company, a day. */
  children?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Whether what `children` ask is answered. */
  ready?: boolean;
  /** Takes the step. Answering `false` is backing out: the question stays open. */
  act: (reason: string) => Promise<unknown>;
  /** Why it was refused, when the record says it better than the server's own sentence, or has the way out to offer with it. */
  refusal?: (e: unknown) => React.ReactNode;
  onDone: () => void;
  onClose: () => void;
}) {
  const [why, setWhy] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<React.ReactNode>(null);
  const said = why.trim();
  const tooLong = reason?.max && said.length > reason.max ? tv("At most {{n}} characters.", { n: reason.max }) : undefined;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      if ((await act(said)) !== false) {
        onDone();
        onClose();
        return;
      }
    } catch (e) {
      setError(refusal(e));
    }
    setBusy(false);
  }

  return (
    <ConfirmDialog
      open
      busy={busy}
      destructive={destructive}
      onClose={onClose}
      title={title}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      confirmDisabled={!ready || Boolean(tooLong) || Boolean(reason && !reason.optional && !said)}
      onConfirm={() => void confirm()}
      body={
        <div className="space-y-3">
          {body ? <p className="text-sm text-muted-foreground">{body}</p> : null}
          {children}
          {reason ? (
            <Field label={reason.label ?? tr("Reason")} about={reason.about} required={!reason.optional} error={tooLong}>
              <Textarea rows={3} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={reason.placeholder} />
            </Field>
          ) : null}
          {typeof error === "string" ? <ErrorState message={error} /> : error}
        </div>
      }
    />
  );
}
