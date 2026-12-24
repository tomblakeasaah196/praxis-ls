/**
 * RepeatField — the one control that turns "remind the accountant on the 14th of
 * every month" into a rule, shared by the task and event dialogs so the two can
 * not drift.
 *
 * It holds the picker STATE (not the RRULE) and emits a rule through `onChange`,
 * mirroring how the reminder preset works: an empty choice means "does not
 * repeat" and is sent as `null`, which the server reads as a one-off.
 *
 * The extra inputs appear only for the kinds that use them — a weekday picker on
 * a monthly rule would be a control that does nothing, and FRONTEND_GUIDE §3 is
 * explicit that a control which appears to work but does not is worse than
 * absent.
 */
import * as React from "react";
import { Field } from "@/components/ui/modal";
import { NativeSelect } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import {
  REPEAT_KINDS,
  WEEKDAY_OPTIONS,
  buildRule,
  intervalUnit,
  parseRule,
  repeatStateFromDue,
  type RepeatState,
} from "./repeat";
import { tr, trc } from "@/lib/i18n";

export function RepeatField({
  idPrefix,
  value,
  dueIso,
  onChange,
}: {
  idPrefix: string;
  /** The stored rule (create = null). */
  value: string | null;
  /** The anchor date, so "monthly" defaults to the task's own day. */
  dueIso: string | null;
  onChange: (rule: string | null) => void;
}) {
  const [state, setState] = React.useState<RepeatState>(() => parseRule(value, dueIso));

  // Re-read when the dialog opens with a different row.
  React.useEffect(() => {
    setState(parseRule(value, dueIso));
  }, [value, dueIso]);

  function update(patch: Partial<RepeatState>) {
    const next = { ...state, ...patch };
    setState(next);
    onChange(buildRule(next));
  }

  // The two number boxes keep what is TYPED, so the box can be empty while a
  // person replaces "1" with "12" (it used to snap back to 1 on the first
  // backspace). The value is checked and committed on blur; a typed number in
  // range is committed at once so the rule never lags the box.
  const [intervalText, setIntervalText] = React.useState(String(state.interval));
  const [monthDayText, setMonthDayText] = React.useState(String(state.monthDay ?? 1));
  React.useEffect(() => setIntervalText(String(state.interval)), [state.interval]);
  React.useEffect(() => setMonthDayText(String(state.monthDay ?? 1)), [state.monthDay]);
  const inRange = (text: string, max: number) => {
    const n = Number(text);
    return text.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= max ? n : null;
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Repeats")} htmlFor={`${idPrefix}-repeat-kind`}>
          <NativeSelect
            id={`${idPrefix}-repeat-kind`}
            value={state.kind}
            onChange={(e) => update({ kind: e.target.value as RepeatState["kind"] })}
          >
            {REPEAT_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {tr(k.label)}
              </option>
            ))}
          </NativeSelect>
        </Field>

        {state.kind !== "none" && (
          // The unit sits BESIDE the Field, not inside it: Field lends its id
          // to its single child, so a wrapper there would carry the input's id.
          <div className="flex items-end gap-2">
            <Field label={tr("Every")} htmlFor={`${idPrefix}-repeat-interval`} className="min-w-0 flex-1">
              <Input
                id={`${idPrefix}-repeat-interval`}
                type="number"
                min={1}
                max={366}
                value={intervalText}
                onChange={(e) => {
                  setIntervalText(e.target.value);
                  const n = inRange(e.target.value, 366);
                  if (n !== null) update({ interval: n });
                }}
                onBlur={() => {
                  const n = inRange(intervalText, 366);
                  if (n === null) setIntervalText(String(state.interval));
                }}
              />
            </Field>
            {/* The unit, so "Every 2" reads as "Every 2 weeks". */}
            <span className="shrink-0 pb-2 text-sm text-muted-foreground">
              {intervalUnit(state.kind, inRange(intervalText, 366) ?? state.interval)}
            </span>
          </div>
        )}
      </div>

      {state.kind === "weekly" && (
        <Field label={trc("On", "day")} htmlFor={`${idPrefix}-repeat-weekday`}>
          <NativeSelect
            id={`${idPrefix}-repeat-weekday`}
            value={String(state.weekday ?? 1)}
            onChange={(e) => update({ weekday: Number(e.target.value) })}
          >
            {WEEKDAY_OPTIONS.map((w) => (
              <option key={w.value} value={w.value}>
                {tr(w.label)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}

      {state.kind === "monthly" && (
        <Field label={tr("On Day")} htmlFor={`${idPrefix}-repeat-monthday`} about={tr("Months without that day are skipped.")}>
          <Input
            id={`${idPrefix}-repeat-monthday`}
            type="number"
            min={1}
            max={31}
            value={monthDayText}
            onChange={(e) => {
              setMonthDayText(e.target.value);
              const n = inRange(e.target.value, 31);
              if (n !== null) update({ monthDay: n });
            }}
            onBlur={() => {
              if (inRange(monthDayText, 31) === null) setMonthDayText(String(state.monthDay ?? 1));
            }}
          />
        </Field>
      )}

      {state.kind !== "none" && (
        <Field
          label={tr("Until")}
          htmlFor={`${idPrefix}-repeat-until`}
          about={tr("Leave empty to keep repeating until you stop it.")}
        >
          <DateField
            id={`${idPrefix}-repeat-until`}
            value={state.until ?? ""}
            onChange={(iso) => update({ until: iso || null })}
          />
        </Field>
      )}
    </div>
  );
}

/** A default state so callers can seed the picker from a due date. */
export { repeatStateFromDue };
