/**
 * The days agreed with the shipping line for one file's empty container (owner,
 * 26/12/2026). They count from the day it leaves the port. Nobody has to fill this
 * in: without it the stage has no deadline, and nothing waits for it.
 */
import * as React from "react";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useCloseGuard } from "@/lib/use-close-guard";
import * as api from "@/lib/operations-api";
import { plusDays } from "./milestone-words";

const MOST = 365;

export function FreeDaysDialog({ milestone: m, onClose, onDone }: { milestone: api.MilestoneInstance; onClose: () => void; onDone: () => void }) {
  const known = m.way_back;
  const was = { days: known?.days == null ? "" : String(known.days), left: known?.left_on || "" };
  const [days, setDays] = React.useState(was.days);
  const [left, setLeft] = React.useState(was.left);
  const [busy, setBusy] = React.useState(false);
  const [tried, setTried] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const [close, closeDialog] = useCloseGuard(days !== was.days || left !== was.left, onClose);

  const wrong = days !== "" && (!/^\d+$/.test(days) || Number(days) > MOST);
  const last = days !== "" && !wrong && left ? plusDays(left, Number(days)) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (wrong) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.saveFreeDays(m.milestone_instance_id, {
        days: days === "" ? null : Number(days),
        // Left as it was, the file goes on saying it by itself.
        ...(left === was.left ? {} : { left_on: left || null }),
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={close} title={tr("Empty Container")}>
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <Field
          label={tr("Days Agreed with the Shipping Line")}
          about={tr("They count from the day the container leaves the port. After the last one, the shipping line charges for each day. Leave it empty and there is no deadline.")}
          error={tried && wrong ? tv("Enter a whole number, {{most}} at most.", { most: MOST }) : undefined}
        >
          <Input inputMode="numeric" className="num" value={days} onChange={(e) => setDays(e.target.value.trim())} placeholder="10" />
        </Field>
        <Field
          label={tr("Day It Left the Port")}
          about={tr("Taken from the file's containers, or from the day its terminal exit was completed. Enter it here when the file does not say it.")}
        >
          <DateField value={left} onChange={setLeft} />
        </Field>
        {last && <p className="text-sm text-foreground">{tv("Last free day {{date}}", { date: dateFmt(last) })}</p>}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Save Days")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}
