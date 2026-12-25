/**
 * SCHEDULED SEND (§9.3).
 *
 * Two shapes, and deliberately no third:
 *
 *   send_at                    an instant the operator chose.
 *   send_in_recipient_morning  09:00 on the recipient's clock.
 *
 * ── WHY THERE IS NO "BEST TIME TO SEND" ─────────────────────────────────────
 *
 * §9.3 MUST NOT offer one. Q32 removed the open-rate tracking that would be
 * needed to know it, so a "best time" button would be a number with nothing
 * behind it — the kind of feature that looks like intelligence and is a
 * hardcoded 10am. There is no third option to offer and no amount of
 * client-side wishing that can invent one.
 *
 * ── THE RECIPIENT'S MORNING NEEDS A RECIPIENT TIMEZONE ──────────────────────
 *
 * The server refuses with NO_RECIPIENT_TIMEZONE rather than guessing when the
 * party has none on file. Guessing means a message meant for a Douala morning
 * arriving at 3am, and the operator never finding out. This component says so
 * up front so the refusal is not a surprise at send.
 *
 * ── SCHEDULING AND UNDO ARE THE SAME MECHANISM ──────────────────────────────
 *
 * Both are a delay on the queue row, so exactly ONE of them decides the release
 * time. A scheduled message reports `undo_seconds: 0` — it has a whole schedule
 * to be cancelled within instead of a twenty-second countdown — and the
 * composer must not draw a toast for it.
 */
import * as React from "react";
import { dateTimeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { tr, tv } from "@/lib/i18n";
import { InfoHint } from "@/components/ui/info-hint";
import { useCan } from "@/lib/route-access";
// The choice type and the payload function live in `schedule-payload.ts` — a
// module exporting both a component and a plain function loses fast refresh for
// the component. See that file's header.
import type { ScheduleChoice } from "./schedule-payload";


/** Local `datetime-local` value → an ISO instant with the browser's offset. */
const toIso = (v: string) => (v ? new Date(v).toISOString() : "");

export function SchedulePicker({
  value,
  onChange,
  recipientTimezone,
  open: openProp,
  onOpenChange,
}: {
  value: ScheduleChoice;
  onChange: (v: ScheduleChoice) => void;
  /** From the bound party. `null` means the morning option cannot work. */
  recipientTimezone?: string | null;
  /**
   * Controlled mode, for a caller that opens the picker from its own control:
   * the composer's Send ▾ (27 Nov 2026). Controlled and closed with nothing
   * scheduled, the picker draws NOTHING, because its "Send later" button is
   * then the caller's menu item and two of them would be one too many.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = React.useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;
  const setOpen = (v: boolean) => (controlled ? onOpenChange?.(v) : setOpenState(v));
  const [at, setAt] = React.useState("");
  // When a message goes is part of sending it: POST /mail/send, `create` on
  // MOD-72. A role that cannot send is not asked when.
  const can = useCan("MOD-72");
  if (!can("create")) return null;

  if (!open) {
    if (controlled && value.kind === "NOW") return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        {value.kind !== "NOW" && (
          <span className="text-xs text-muted-foreground">
            {value.kind === "MORNING"
              ? recipientTimezone
                ? tv("Going out at 09:00 in {{zone}}", { zone: recipientTimezone })
                : tr("Going out at 09:00 in their timezone")
              : tv("Going out {{when}}", { when: dateTimeFmt(value.iso) })}
          </span>
        )}
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          {value.kind === "NOW" ? tr("Send Later") : tr("Change the Time")}
        </Button>
        {value.kind !== "NOW" && (
          <Button size="sm" variant="ghost" onClick={() => onChange({ kind: "NOW" })}>
            {tr("Send Now Instead")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card/40 px-3 py-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">
          {/* The visible name and the announced one are the same words (M14). */}
          <span className="block text-muted-foreground">{tr("Send At")}</span>
          <DateTimeField
            value={at}
            onChange={setAt}
            aria-label={tr("Send At")}
            className="mt-0.5 h-8 text-xs"
          />
        </label>
        <Button
          size="sm"
          disabled={!at}
          onClick={() => { onChange({ kind: "AT", iso: toIso(at) }); setOpen(false); }}
        >
          {tr("Schedule")}
        </Button>
      </div>

      <div className="flex items-center gap-1.5">
        {/* Offered whether or not we know the timezone yet, and NOT disabled:
            the composer often does not have the party's record loaded, and a
            greyed button would claim a fact we have not checked. The server
            resolves it at send and refuses with NO_RECIPIENT_TIMEZONE rather
            than guessing — a guess means a message meant for a Douala morning
            arriving at 3am and nobody finding out. */}
        <Button
          size="sm"
          variant="outline"
          onClick={() => { onChange({ kind: "MORNING" }); setOpen(false); }}
        >
          {tr("Their Morning (09:00)")}
        </Button>
        {/* Behind the ⓘ, a sibling of the button it explains (audit M16). */}
        <InfoHint label={tr("About their morning")}>
          {recipientTimezone
            ? tv("09:00 in {{zone}}, on their next working morning.", { zone: recipientTimezone })
            : tr("09:00 where they are. If we have no timezone on file for them, the send is refused and says so. We will not guess one.")}
        </InfoHint>
      </div>

      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        {tr("Cancel")}
      </Button>
    </div>
  );
}
