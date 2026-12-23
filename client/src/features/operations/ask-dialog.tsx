/**
 * One answer asked for before a step: why a paper is cancelled, the number of a
 * declaration. The dialog takes the step itself, so a refusal is read where the
 * answer was typed and nothing typed is lost.
 */
import * as React from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";

export function AskDialog({
  title,
  body,
  label,
  placeholder,
  confirmLabel,
  cancelLabel = tr("Cancel"),
  destructive,
  minLength = 1,
  act,
  onDone,
  onClose,
}: {
  title: string;
  /** What the step does, in a sentence: this is the moment to say it. */
  body: string;
  label: string;
  placeholder?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** The shortest answer the server takes. */
  minLength?: number;
  act: (answer: string) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [answer, setAnswer] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await act(answer.trim());
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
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
      confirmDisabled={answer.trim().length < minLength}
      onConfirm={() => void confirm()}
      body={
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{body}</p>
          <Field label={label} required>
            <Input value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={placeholder} />
          </Field>
          {error ? <ErrorState message={error} /> : null}
        </div>
      }
    />
  );
}
