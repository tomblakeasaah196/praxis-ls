/**
 * Alerts on This Device: the switch that makes this browser (or the installed
 * app on a phone) receive the console's notifications as real alerts.
 *
 * Each state says what to do about it, because "it does not work" has four
 * different causes here and only one of them is fixed by pressing the switch.
 */
import { useEffect, useId, useState } from "react";
import { BellOff, BellRing } from "lucide-react";
import { pushState, turnAlertsOff, turnAlertsOn, type PushState } from "@/lib/pwa";
import { useToast } from "@/components/Toast";
import { Switch } from "@/components/ui/switch";

const WHY: Partial<Record<PushState, string>> = {
  unsupported: "This browser cannot show alerts.",
  "install-first": "On iPhone, add the console to your Home Screen first (Share, then Add to Home Screen), then switch alerts on from there.",
  blocked: "Alerts are blocked for this site. Allow notifications in the browser's site settings, then try again.",
  "not-configured": "Alerts are not set up on the server yet. Generate the push keys in Integrations.",
};

export function AlertsSwitch() {
  const { toast } = useToast();
  const labelId = useId();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void pushState().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);

  const on = state === "on";
  const usable = state === "on" || state === "off";

  const flip = async () => {
    setBusy(true);
    try {
      const next = on ? await turnAlertsOff() : await turnAlertsOn();
      setState(next);
      if (next === "on") toast("Alerts are on for this device");
      else if (next === "off" && on) toast("Alerts are off for this device");
      else if (WHY[next]) toast(WHY[next] as string, "bad");
    } catch (e) {
      toast((e as Error).message || "Alerts could not be switched", "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "4px 0" }}>
      {/* The <label> only widens the click target to the whole row; the switch
          is named by the text through aria-labelledby, so it reads as "Alerts
          on This Device" and nothing else. */}
      <label className={`switch-row${!usable || busy ? " is-inert" : ""}`}>
        <span className="row" style={{ gap: 10 }} id={labelId}>
          {on ? <BellRing size={17} strokeWidth={1.7} aria-hidden="true" /> : <BellOff size={17} strokeWidth={1.7} aria-hidden="true" />}
          Alerts on This Device
        </span>
        <Switch checked={on} busy={busy} disabled={!usable} onChange={() => void flip()} aria-labelledby={labelId} />
      </label>
      {state && WHY[state] && (
        <p className="muted" style={{ fontSize: 12.5, padding: "2px 12px 6px", lineHeight: 1.45 }}>
          {WHY[state]}
        </p>
      )}
    </div>
  );
}
