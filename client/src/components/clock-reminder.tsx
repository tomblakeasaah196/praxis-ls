/**
 * The clock reminder window and the notification tap (TIM-01, TIM-02).
 *
 * ── WHAT IT IS ─────────────────────────────────────────────────────────────
 *
 * At a person's own start time the page behind them blurs and one window asks
 * for one thing: Clock In. At their end time the same window asks for Clock
 * Out, with "Still Working" for 30 minutes or an hour. Nobody who is already
 * clocked in, on leave or off duty ever sees it: the SERVER decides who is due
 * (`/attendance/me` carries `reminder`, by the same rule the push uses), and
 * this only draws the answer.
 *
 * ── WHY IT CANNOT BE WAVED AWAY ────────────────────────────────────────────
 *
 * The owner's decision (10 Dec 2026): no close button, no Escape, no click on
 * the backdrop. The way out is the button, or Still Working, which is also an
 * answer. It is a Radix dialog and not the shell's `Dialog` for exactly that
 * reason: `Dialog` always carries a close button.
 *
 * It steps aside, never away. While the clock's own dialogs are open (the
 * location question, the device name, the clock-out confirmation) this one is
 * not drawn, so the two never stack; when they close and the person has still
 * not clocked, it is back.
 *
 * ── THE TAP ON THE PHONE ───────────────────────────────────────────────────
 *
 * The push opens the app at `/?clock=in` or `/?clock=out`. `ClockDeepLink`
 * reads that once the clock knows who the person is: `in` starts the same
 * clock-in the button does (location question and all), `out` opens the
 * clock-out confirmation. Then it removes the parameter, so a refresh does not
 * punch twice. Nothing here ever punches without the clock's own flow.
 */
import * as React from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useOnTop } from "@/components/ui/on-top";
import { ClockIcon } from "@/components/ui/icons";
import { timeFmt } from "@/lib/format";
import i18n from "@/lib/i18n";
import type { ClockReminder } from "@/lib/hr-api";

/** The slice of the clock this needs, so the file does not import the clock that renders it. */
export type ReminderClock = {
  phase: "loading" | "unlinked" | "in" | "on" | "done";
  busy: boolean;
  /** The clock-in dialog is open (location, device or a failure). */
  clockInOpen: boolean;
  /** The clock-out confirmation is open. */
  confirming: boolean;
  reminder: ClockReminder | null;
  clockIn: () => Promise<void>;
  askClockOut: () => void;
  snooze: (minutes: 30 | 60) => Promise<void>;
};

/** Which window, if any, this clock owes the person right now. */
export function windowFor(clock: ReminderClock): ClockReminder["kind"] | null {
  const r = clock.reminder;
  if (!r) return null;
  // The reminder is the server's view; the phase is what this device knows.
  // A punch just made here, or queued offline, wins over a reminder that has
  // not been refreshed yet.
  if (r.kind === "CLOCK_IN" && clock.phase === "in") return "CLOCK_IN";
  if (r.kind === "CLOCK_OUT" && clock.phase === "on") return "CLOCK_OUT";
  return null;
}

export function ClockReminderWindow({ clock }: { clock: ReminderClock }) {
  const toast = useToast();
  const onTop = useOnTop();
  const kind = windowFor(clock);
  const [snoozing, setSnoozing] = React.useState<30 | 60 | null>(null);
  // Stepping aside: the clock's own questions come first.
  const open = !!kind && !clock.clockInOpen && !clock.confirming;
  if (!kind) return null;
  const due = timeFmt(clock.reminder?.due_at ?? null, clock.reminder?.timezone ?? null);
  const isIn = kind === "CLOCK_IN";

  async function snooze(minutes: 30 | 60) {
    setSnoozing(minutes);
    try {
      await clock.snooze(minutes);
      toast.info(i18n.t("hr.snoozed", { label: i18n.t(minutes === 30 ? "hr.snooze30" : "hr.snooze60") }));
    } catch {
      toast.error(i18n.t("hr.snoozeFailed"));
    } finally {
      setSnoozing(null);
    }
  }

  return (
    <RadixDialog.Root open={open}>
      <RadixDialog.Portal container={onTop}>
        <RadixDialog.Overlay className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-md motion-safe:animate-fade-in" />
        <RadixDialog.Content
          // No close button, Escape or backdrop click: see the header.
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          aria-modal="true"
          className="fixed left-1/2 top-1/2 z-[61] w-[min(92vw,22rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-background p-6 text-center shadow-[var(--shadow-l)] motion-safe:animate-fade-in"
        >
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary-ink">
            <ClockIcon width={24} height={24} aria-hidden />
          </div>
          <RadixDialog.Title className="text-h2 tracking-tight">
            {i18n.t(isIn ? "hr.clockInReminderTitle" : "hr.clockOutReminderTitle")}
          </RadixDialog.Title>
          <RadixDialog.Description className="mt-1 text-sm text-muted-foreground">
            {i18n.t(isIn ? "hr.clockInReminderBody" : "hr.clockOutReminderBody", { time: due })}
          </RadixDialog.Description>
          <Button
            className="mt-5 w-full"
            size="lg"
            loading={clock.busy}
            onClick={() => (isIn ? void clock.clockIn() : clock.askClockOut())}
          >
            {i18n.t(isIn ? "hr.clockInButton" : "hr.clockOutButton")}
          </Button>
          {!isIn && (
            <div className="mt-4 border-t pt-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">{i18n.t("hr.stillWorking")}</p>
              <div className="grid grid-cols-2 gap-2">
                {([30, 60] as const).map((m) => (
                  <Button
                    key={m}
                    variant="outline"
                    size="sm"
                    loading={snoozing === m}
                    disabled={snoozing !== null && snoozing !== m}
                    onClick={() => void snooze(m)}
                  >
                    {i18n.t(m === 30 ? "hr.snooze30" : "hr.snooze60")}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * The tap on the push. Acts once the clock has answered who the person is, and
 * removes `?clock=` straight away so a refresh or a back button cannot repeat
 * it. A parameter that does not match the clock's state (clock-in when they are
 * already on the clock, say) is dropped without doing anything.
 */
export function ClockDeepLink({ clock }: { clock: ReminderClock }) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const want = new URLSearchParams(search).get("clock");
  const handled = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (want !== "in" && want !== "out") return;
    // Wait for the clock to know who this is.
    if (clock.phase === "loading") return;
    const key = `${want}:${search}`;
    if (handled.current === key) return;
    handled.current = key;
    if (want === "in" && clock.phase === "in") void clock.clockIn();
    if (want === "out" && clock.phase === "on") clock.askClockOut();
    const next = new URLSearchParams(search);
    next.delete("clock");
    const rest = next.toString();
    navigate(`${pathname}${rest ? `?${rest}` : ""}${hash}`, { replace: true });
  }, [want, search, pathname, hash, clock, navigate]);

  return null;
}
