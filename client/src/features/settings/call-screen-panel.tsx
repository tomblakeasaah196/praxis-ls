/**
 * Settings → Calls → Call Screen: which of the two designs a voice call uses,
 * for everyone in the company (owner, 26/12/2026). An administrator chooses;
 * everyone else sees which one is in use.
 *
 * Each option is the call screen's own picture (call-stage.tsx), so what is
 * chosen here is what rings, and a change to the design changes this with it.
 * They stand still until pointed at: two phones ringing on a settings page
 * would be decoration (index.css, `.call-still`).
 *
 * Like the company switches below it, it is saved for real calls whichever of
 * LIVE and TEST is on the screen: a call never belongs to a mode.
 */
import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { errMsg } from "@/lib/use-resource";
import { saveCallScreen, type CallScreen } from "@/lib/smartcomm-api";
import { useAuth } from "@/app/auth/auth-context";
import { Panel } from "@/components/ui/panel";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { callGround } from "@/features/comms/call/call-ground";
import { CallStage } from "@/features/comms/call/call-stage";

export function CallScreenPanel({ design, locked, onSaved }: {
  /** Null while it is not known: neither option is then shown as the one in use. */
  design: CallScreen | null;
  locked: boolean;
  onSaved: (design: CallScreen) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const name = React.useId();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const me = { name: user?.display_name || user?.email || tr("You"), photo: user?.avatar_url };

  const choose = async (next: CallScreen) => {
    if (next === design) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveCallScreen(next);
      onSaved(saved.design);
      toast.success(tr("Saved"));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const options: { value: CallScreen; label: string; says: string }[] = [
    { value: "route", label: trc("Route", "call"), says: tr("Both people, joined by a line. A dot travels along it while the call rings.") },
    { value: "portrait", label: tr("Portrait"), says: tr("The other person's photo, large. Rings spread from it while the call rings.") },
  ];

  return (
    <Panel
      title={tr("Call Screen")}
      about={tr("How a voice call looks for everyone in your company, on real calls. Each person sees a change the next time they open Praxis.")}
      className="mb-4"
    >
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}
      <div role="radiogroup" aria-label={tr("Call Screen")} className="grid gap-4 sm:grid-cols-2">
        {options.map((o) => {
          const on = design === o.value;
          return (
            <div
              key={o.value}
              className={cn(
                "call-still relative flex flex-col overflow-hidden rounded-xl border has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                on ? "border-primary ring-1 ring-primary" : "border-border",
              )}
            >
              <div aria-hidden className={cn("flex min-h-52 flex-1 flex-col justify-center overflow-hidden px-5 pb-5 text-foreground", callGround(o.value))}>
                <div className="mx-auto w-full max-w-xs">
                  <CallStage design={o.value} me={me} peer={{ name: tr("Colleague") }} state="ringing">
                    <p className={o.value === "route" ? "text-title font-semibold" : "text-base text-muted-foreground"}>{tr("Calling…")}</p>
                  </CallStage>
                </div>
              </div>
              {/* The label covers the whole card, so the picture is pressable too. */}
              <label
                className={cn(
                  "flex items-center gap-2.5 border-t border-border bg-card px-4 py-3 text-sm font-medium before:content-none after:absolute after:inset-0",
                  locked || busy ? "cursor-default" : "cursor-pointer",
                )}
              >
                <input
                  type="radio"
                  name={name}
                  value={o.value}
                  checked={on}
                  disabled={locked || busy}
                  aria-describedby={`${name}-${o.value}`}
                  onChange={() => void choose(o.value)}
                  className="sr-only"
                />
                {/* The circle every radio in the app draws (ui/checkbox.tsx); the input above keeps the keyboard. */}
                <span
                  aria-hidden
                  className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full border bg-background", on ? "border-primary" : "border-input")}
                >
                  {on ? <span className="block h-2 w-2 rounded-full bg-primary" /> : null}
                </span>
                {o.label}
              </label>
              <span id={`${name}-${o.value}`} className="sr-only">{o.says}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
