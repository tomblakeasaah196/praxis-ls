/**
 * The three decisions HR takes on a settled attendance day, as dialogs the
 * History widget raises from its rows (owner decision, 4 Dec 2026):
 *
 *   Waive        keep the day as it was, but do not deduct its figure.
 *   Change       say what the day actually was, for ONE person ("he forgot to
 *                clock in but was here"). The nightly run keeps the change.
 *   Run again    settle a date again for everybody, after a late leave
 *                approval or a corrected punch.
 *
 * They used to live with the "Reconciled Days" view, which folded into
 * History. One file, so each decision has one wording wherever it is offered.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { money, dateFmt, dateTimeFmt, isoDayIn, timeFmt, zoneCity } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { dayStatusLabel, instantIn } from "./attendance-day";

const who = (day: api.AttendanceDay) =>
  `${day.employee_name || tr("This employee")} · ${dateFmt(day.work_date)}`;

/** Waiving moves money off a payslip, so it keeps its reason. */
export function WaiveModal({
  day,
  onClose,
  onSaved,
}: {
  day: api.AttendanceDay;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [why, setWhy] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.justifyDay(day.attendance_day_id, { justified: true, justification: why });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Waive This Day")} description={who(day)}>
      <form className="space-y-4" onSubmit={submit}>
        {/* The figure is kept, not erased, which is what makes the waiver
            reversible and its cost visible. Saying so stops "waive" reading
            as "delete". */}
        <Callout tone="info" title={tv("{{amount}} will not be deducted", { amount: money(day.deduction_amount) })}>
          {tr("The amount stays on the record so this can be reversed. Payroll ignores waived days.")}
        </Callout>
        <Field label={tr("Why")} required about={tr("The employee sees this on their own record.")}>
          <Input
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            placeholder={tr("Traffic on the Bonabéri bridge, confirmed by two colleagues")}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!why.trim() || busy}>
            {tr("Waive Day")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** What each correction means for pay, said at the moment of choosing. */
const CORRECTION_EFFECT: Record<api.CorrectableStatus, string> = {
  PRESENT: "Counted as worked. No deduction and no lateness.",
  ABSENT: "Counted as absent. If the absence rule is on, its deduction applies.",
  ON_LEAVE: "Counted as paid leave. No deduction.",
  OFF: "Not a working day for this person. No deduction.",
};

const CORRECTION_LABEL: Record<api.CorrectableStatus, string> = {
  PRESENT: "Present",
  ABSENT: "Absent",
  ON_LEAVE: "On Leave",
  OFF: "Day Off",
};

/**
 * Change ONE person's day. The status they pick is kept by every later run,
 * until somebody hands the day back with "Undo Change".
 */
export function CorrectDayModal({
  day,
  onClose,
  onSaved,
}: {
  day: api.AttendanceDay;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial: api.CorrectableStatus =
    day.corrected_status || (day.status === "ABSENT" ? "PRESENT" : "ABSENT");
  const [status, setStatus] = React.useState<api.CorrectableStatus>(initial);
  const [why, setWhy] = React.useState(day.correction_reason || "");
  const [busy, setBusy] = React.useState<"save" | "undo" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function send(next: api.CorrectableStatus | null) {
    setBusy(next ? "save" : "undo");
    setError(null);
    try {
      await api.correctDay(day.attendance_day_id, next ? { status: next, reason: why } : { status: null });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Change This Day")} description={who(day)}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(status);
        }}
      >
        <p className="text-sm text-muted-foreground">
          {tr("Settled as")} <span className="font-medium text-foreground">{dayStatusLabel(day.status)}</span>
        </p>
        <Field label={tr("Change To")} required htmlFor="att-correct-status">
          <Select
            id="att-correct-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as api.CorrectableStatus)}
          >
            {(Object.keys(CORRECTION_LABEL) as api.CorrectableStatus[]).map((k) => (
              <option key={k} value={k}>
                {tr(CORRECTION_LABEL[k])}
              </option>
            ))}
          </Select>
        </Field>
        <Callout tone="info" title={tr(CORRECTION_EFFECT[status])} />
        <Field label={tr("Why")} required about={tr("The employee sees this on their own record.")}>
          <Input
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            placeholder={tr("Forgot to clock in, seen at the yard all day")}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {day.corrected_status && (
            <Button
              type="button"
              variant="outline"
              loading={busy === "undo"}
              disabled={!!busy}
              onClick={() => void send(null)}
            >
              {tr("Undo Change")}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose} disabled={!!busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy === "save"} disabled={!why.trim() || !!busy}>
            {tr("Save Change")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Correct the end of ONE shift (TIM-05).
 *
 * Reopening used only to remove the clock-out. A shift the system had closed
 * was closed again a minute later, and a shift reopened the next morning ran
 * for twenty-four hours, because there was nowhere to say when it had ended. So
 * this asks for the time; leaving the shift running is offered only on the day
 * itself, to somebody still at work.
 *
 * Times are the workplace's, not the reader's device's.
 */
export function ReopenShiftModal({
  punch,
  onClose,
  onSaved,
}: {
  punch: api.AttendanceRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const zone = punch.timezone;
  const wall = (at: string | null | undefined) => (at ? `${isoDayIn(new Date(at), zone)}T${timeFmt(at, zone)}` : "");
  const sameDay = wall(punch.clock_in_at).slice(0, 10) === isoDayIn(new Date(), zone);
  const [ended, setEnded] = React.useState(wall(punch.clock_out_at));
  const [running, setRunning] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.reopenPunch(punch.attendance_id, running ? null : instantIn(ended, zone));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={punch.employee_name ? tv("Correct the shift of {{name}}", { name: punch.employee_name }) : tr("Correct This Shift")}
      description={tv("Clocked in {{when}}, {{city}} time.", { when: dateTimeFmt(punch.clock_in_at, zone), city: zoneCity(zone) })}
    >
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {punch.auto_closed_at && (
          <Callout tone="info">{tr("Praxis closed this shift by itself. Give the time they really left.")}</Callout>
        )}
        {!running && (
          <Field label={tr("Shift Ended At")} required>
            <DateTimeField required value={ended} onChange={setEnded} />
          </Field>
        )}
        {sameDay && (
          <Checkbox
            checked={running}
            onCheckedChange={(v) => setRunning(v === true)}
            label={tr("They are still at work: remove the clock-out")}
          />
        )}
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || (!running && !ended)}>
            {running ? tr("Reopen Shift") : tr("Save the Time")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Settle one date again, for everybody. Safe to repeat: waivers and changes
 * HR made are kept, and nobody is sent the same query twice.
 */
export function RerunDayModal({
  defaultDate,
  maxDate,
  onClose,
  onDone,
}: {
  defaultDate: string;
  maxDate: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [date, setDate] = React.useState(defaultDate);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.runReconcile(date);
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Run a Day Again")}
      description={tr("Days settle on their own every night. Run one again after a late leave approval or a corrected punch. Waivers and changes are kept.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Day")} required>
          <DateField value={date} onChange={setDate} max={maxDate} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!date || busy}>
            {tr("Run Day")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
