/**
 * Answering an employee who disagrees with their review (PAY-22).
 *
 * HR and the manager were told, and then nobody could do anything: the review
 * stayed Disputed for good. Whoever may rate now answers once, in writing, and
 * may correct ratings in the table first. The employee reads the answer and the
 * review is Finalised, with both sides on the record.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/use-confirm";

export function DisputeAnswer({
  name,
  changes,
  busy,
  onSend,
}: {
  name: string;
  /** How many ratings were corrected in the table and go with the answer. */
  changes: number;
  busy: boolean;
  onSend: (answer: string) => void;
}) {
  const [answer, setAnswer] = React.useState("");
  const [confirm, confirmDialog] = useConfirm();
  const text = answer.trim();

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const ok = await confirm({
      title: tr("Send this answer?"),
      body: tv("{{name}} reads it, and the review becomes Finalised. It is answered once.", { name }),
      confirmLabel: tr("Send the Answer"),
    });
    if (ok) onSend(text);
  }

  return (
    <form className="space-y-2 rounded-lg border p-3" onSubmit={(e) => void send(e)}>
      {confirmDialog}
      <Field
        label={tr("Your Answer")}
        required
        about={tr("You answer once. Where the employee is right, correct the rating in the table first: it goes with your answer, and the overall score follows.")}
        aboutLabel={tr("About answering a disagreement")}
      >
        <Textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} maxLength={2000} />
      </Field>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {changes > 0 && (
          <span className="text-xs text-muted-foreground">
            {changes === 1 ? tr("1 rating corrected") : tv("{{n}} ratings corrected", { n: changes })}
          </span>
        )}
        <Button type="submit" size="sm" loading={busy} disabled={text.length < 3 || busy}>
          {tr("Answer and Finalise")}
        </Button>
      </div>
    </form>
  );
}

/** Both sides of a disagreement that was answered. */
export function DisputeRecord({ said, answer, own }: { said?: string | null; answer?: string | null; own?: boolean }) {
  if (!answer) return null;
  return (
    <Callout tone="info" title={own ? tr("The answer to your disagreement") : trc("Answered", "dispute")}>
      {!own && said ? <span className="block">{tv("The employee said: {{said}}", { said })}</span> : null}
      <span className="block whitespace-pre-line">{answer}</span>
    </Callout>
  );
}
