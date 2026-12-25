/**
 * Remind Me: ring about this note at a time. It rings in the bell and on the
 * phone, with the name of the note; an email says only that there is a reminder.
 *
 * "Tomorrow at 8:00" goes up as a date and a time and nothing else, and the
 * server reads it on the company's clock (workspace.time.js), as it does a
 * task's: somebody travelling is reminded at the office's eight o'clock.
 */
import * as React from "react";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { remind, type NoteSession } from "./note-sessions";
import { choices, ringsAt } from "./remind-times";

export default function RemindDialog({ session, onClose }: { session: NoteSession; onClose: () => void }) {
  const [at, setAt] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const rings = ringsAt(session.remindAt);

  const set = async (when: string | null) => {
    setBusy(true);
    setError(null);
    try {
      // The note shows its reminder under the title: no message over the tools.
      await remind(session.key, when);
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Remind Me")}
      footer={
        <>
          {rings && (
            // @access:open the reminder on a person's own note
            <Button variant="ghost" icon={null} disabled={busy} onClick={() => void set(null)} className="mr-auto">
              {tr("Remove Reminder")}
            </Button>
          )}
          <Button disabled={!at || busy} onClick={() => void set(at)}>
            {tr("Set Reminder")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {rings && <p className="text-sm text-foreground">{tv("Set for {{when}}.", { when: dateTimeFmt(rings) })}</p>}
        <div className="flex flex-wrap gap-2">
          {choices().map((c) => (
            <Button key={c.label} size="sm" variant="outline" disabled={busy} onClick={() => void set(c.at)}>
              {c.label}
            </Button>
          ))}
        </div>
        <Field label={tr("Another Time")} error={error ?? undefined}>
          <DateTimeField value={at} onChange={setAt} />
        </Field>
      </div>
    </Dialog>
  );
}
