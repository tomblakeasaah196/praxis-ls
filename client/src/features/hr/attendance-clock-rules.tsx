/**
 * What an unusual clock-in does, for the whole company.
 *
 * The clock has always read two settings: what a clock-in away from every
 * worksite does, and what one from a device nobody has approved does. No screen
 * could write either, while the Help Center told people their company "can have
 * clock-ins held". Here they are, above the worksites and the devices they are
 * about.
 *
 * Holding is the one choice that can keep a day from being paid until somebody
 * decides, so it is the one that asks first.
 */
import * as React from "react";
import { Field, Select } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/use-confirm";
import { useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { useLiveOnly } from "./attendance-live";
import { reportActionError } from "@/lib/action-error";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";

const CHOICES: { value: api.ClockRule; label: string }[] = [
  { value: "off", label: "Count It" },
  { value: "warn", label: "Count It and Flag It" },
  { value: "block", label: "Hold It for Approval" },
];

const RULES: { key: keyof api.ClockRules; label: string; about: string; ask: string; hold: string }[] = [
  {
    key: "away",
    label: "Clock-In Away From Every Worksite",
    about: "Flagged, it counts and the log says it was off-site. Held, it waits in Held for Approval and counts once a manager approves it.",
    ask: "Hold clock-ins made away from a worksite?",
    hold: "From now on they do not count until a manager approves them. Somebody who works outside your worksites waits for approval every day.",
  },
  {
    key: "device",
    label: "Clock-In From a New Device",
    about: "A new device is one nobody has approved in Registered Devices. A clock-in from a device you blocked is held whatever you choose here.",
    ask: "Hold clock-ins from devices nobody has approved?",
    hold: "From now on they do not count until a manager approves them. Approve the devices you know in Registered Devices first.",
  },
];

export function AttendanceClockRules() {
  const state = useResource(() => api.clockRules(), []);
  // The server guards the change with `approve` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);

  if (state.loading || state.error || !state.data) return null;
  const rules = state.data;

  async function change(rule: (typeof RULES)[number], next: api.ClockRule) {
    if (next === rules[rule.key]) return;
    if (next === "block") {
      const ok = await confirm({
        title: tr(rule.ask),
        body: tr(rule.hold),
        confirmLabel: tr("Hold Them"),
        cancelLabel: tr("Not Yet"),
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await api.setClockRules({ [rule.key]: next });
      state.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{tr("Clock-In Rules")}</h2>
      <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2">
        {RULES.map((rule) => (
          <Field key={rule.key} label={tr(rule.label)} about={tr(rule.about)}>
            <Select
              value={rules[rule.key]}
              disabled={busy || !can("approve")}
              onChange={(e) => void change(rule, e.target.value as api.ClockRule)}
            >
              {CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {tr(c.label)}
                </option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
      {confirmDialog}
    </div>
  );
}
