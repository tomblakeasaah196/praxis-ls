/**
 * Setup → Company Mail → Undo Window. One row: how long Send waits before a
 * message cannot be taken back.
 *
 * It was 20 seconds with no screen at all (`mail.limits.undo_send_seconds`,
 * read by outbox.service and written by nobody). The tenant's verdict on
 * 1 Dec 2026 was that 20 felt like sending had hung, so the default is now 5,
 * and an administrator can change it here for the whole company. What it does
 * is behind the ⓘ, not printed on the page.
 */
import * as React from "react";
import { Card } from "@/components/ui/card";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/mail-api";
import { errMsg, useResource } from "@/lib/use-resource";

const label = (n: number) => (n === 0 ? tr("Off") : tv("{{n}}s", { n }));

export function UndoWindowSection() {
  const toast = useToast();
  const { data, error, reload } = useResource(() => api.getUndoWindow(), []);
  const [busy, setBusy] = React.useState(false);

  async function choose(value: string) {
    const seconds = Number(value);
    if (!data || seconds === data.seconds) return;
    setBusy(true);
    try {
      await api.saveUndoWindow(seconds);
      toast.success(tr("Undo window updated"));
      reload();
    } catch (err) {
      // Said once (audit S16): it was this toast AND the shell's banner.
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-title font-semibold leading-tight tracking-tight">
            {tr("Undo Window")}
          </h2>
          <InfoHint label={tr("About the undo window")}>
            {tr(
              "How long Send waits before a message leaves, so Undo can still stop it. It applies to everyone's mail. Scheduled messages wait for their time instead.",
            )}
          </InfoHint>
        </div>
        {data && Array.isArray(data.choices) && (
          <Segmented
            label={tr("Undo window")}
            value={String(data.seconds)}
            onChange={(v) => !busy && void choose(v)}
            options={data.choices.map((n) => ({ value: String(n), label: label(n), disabled: busy }))}
          />
        )}
      </div>
      {error && <ErrorState message={error} />}
    </Card>
  );
}

export default UndoWindowSection;
