/**
 * The company-wide switch for lateness and absence charges.
 *
 * It sits on the Attendance screen, above the way into House Rules, because it
 * is the first question about money on this page: does being late or absent
 * cost anyone anything yet? It ships OFF. Off, a day still reads Late or Absent
 * with its minutes, and nothing is charged; past charges and the House Rules
 * themselves are kept. On, the House Rules decide the calculation.
 *
 * Turning it on is the only direction that can cost someone money, so that is
 * the one that asks first. Turning it off needs no question.
 */
import * as React from "react";
import { Switch } from "@/components/ui/switch";
import { InfoHint } from "@/components/ui/info-hint";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { useLiveOnly } from "./attendance-live";
import { reportActionError } from "@/lib/action-error";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";

export function AttendanceCharges() {
  const state = useResource(() => api.attendanceCharges(), []);
  // The server guards the switch with `approve` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const labelId = React.useId();

  // Nothing to show until the server has answered, and nothing at all for a
  // reader who may not see attendance settings (the call is refused).
  if (state.loading || state.error || !state.data) return null;
  const on = state.data.enabled;

  async function change(next: boolean) {
    if (next) {
      const ok = await confirm({
        title: tr("Start charging for lateness and absence?"),
        body: tr(
          "The House Rules will decide what a late or absent day costs. Charges already made stay as they are.",
        ),
        confirmLabel: tr("Start Charging"),
        cancelLabel: tr("Not Yet"),
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api.setAttendanceCharges(next);
      state.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 items-center gap-2">
        <span id={labelId} className="text-sm font-medium text-foreground">
          {tr("Charge for Lateness and Absence")}
        </span>
        <InfoHint label={tr("About charging for lateness and absence")}>
          {tr(
            "Off: days still read Late or Absent, with the minutes, but nothing is charged. Past charges and the House Rules are kept. On: the House Rules set the calculation.",
          )}
        </InfoHint>
      </div>
      <div className="flex items-center gap-3">
        <AccessLink to="/hr/training?view=rules" className="text-sm text-primary-ink underline">
          {tr("House Rules")}
        </AccessLink>
        <Switch
          checked={on}
          onChange={change}
          disabled={!can("approve")}
          busy={busy}
          aria-labelledby={labelId}
        />
      </div>
      {confirmDialog}
    </div>
  );
}
