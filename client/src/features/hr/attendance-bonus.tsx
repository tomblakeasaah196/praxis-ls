/**
 * The attendance bonus (PPL-04, owner decision D14 of the year-end review).
 *
 * Three pieces of one thing:
 *   - `AttendanceBonusRule`   the company's rule, under the charges switch: two
 *                             marks, one amount, off until somebody turns it on.
 *   - `AttendanceBonusMonth`  who reached both marks in a month. HR ticks each
 *                             name, then confirms: only a ticked name is paid.
 *                             There is no "select all" on purpose, the owner
 *                             asked for each name to be looked at.
 *   - `BonusReminder`         on a payroll that is not validated yet: names
 *                             nobody confirmed are not in it.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { AmountInput } from "@/components/amount-input";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { Chips } from "@/components/ui/chips";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { MonthSelect } from "@/components/ui/month-select";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { DataList, type Column } from "@/components/data-list";
import { reportActionError } from "@/lib/action-error";
import { num, percentFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { addMonths } from "@/lib/months";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { useLiveOnly } from "./attendance-live";
import { francs, periodLabel, thisMonth } from "./payroll-shared";

const isMark = (v: string) => Number(v) >= 1 && Number(v) <= 100;

/* ── The rule ─────────────────────────────────────────────────────────────── */

function RuleForm({ rule, turnOn, onClose, onSaved }: { rule: api.BonusRule; turnOn: boolean; onClose: () => void; onSaved: (r: api.BonusRule) => void }) {
  const [attended, setAttended] = React.useState(rule.attendance_pct === null ? "" : String(rule.attendance_pct));
  const [onTime, setOnTime] = React.useState(rule.punctuality_pct === null ? "" : String(rule.punctuality_pct));
  const [amount, setAmount] = React.useState(rule.amount === null ? "" : String(rule.amount));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ready = isMark(attended) && isMark(onTime) && Math.round(Number(amount)) > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api.setBonusRule({
          attendance_pct: Number(attended),
          punctuality_pct: Number(onTime),
          amount: Math.round(Number(amount)),
          ...(turnOn ? { enabled: true } : {}),
        }),
      );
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
      title={tr("Attendance Bonus")}
      description={tr("Whoever reaches both marks in the month gets the amount, the same for everybody. Whoever misses one gets nothing.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Working Days Attended (%)")}
            required
            about={tr("Of the days they were expected. Approved leave, missions and public holidays count neither way.")}
          >
            <Input type="number" inputMode="decimal" min={1} max={100} step="any" value={attended} onChange={(e) => setAttended(e.target.value)} />
          </Field>
          <Field label={tr("Days on Time (%)")} required about={tr("Of the days they came, those not marked Late.")}>
            <Input type="number" inputMode="decimal" min={1} max={100} step="any" value={onTime} onChange={(e) => setOnTime(e.target.value)} />
          </Field>
          <Field
            label={tr("Amount for Each Person (XAF)")}
            required
            className="sm:col-span-2"
            about={tr("Before tax. It is added to gross pay on the next payroll. Names already confirmed keep the amount they were confirmed with.")}
          >
            <AmountInput value={amount} onChange={setAmount} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!ready || busy}>
            {turnOn ? tr("Turn On the Bonus") : tr("Save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** "95% attended · 90% on time · 20,000 XAF each", or nothing set yet. */
const ruleLine = (r: api.BonusRule) =>
  r.attendance_pct && r.punctuality_pct && r.amount
    ? tv("{{a}} attended · {{b}} on time · {{amount}} each", { a: percentFmt(r.attendance_pct), b: percentFmt(r.punctuality_pct), amount: francs(r.amount) })
    : tr("Not set yet");

export function AttendanceBonusRule({ rule, onChanged }: { rule: api.BonusRule; onChanged: () => void }) {
  // The server guards the rule with `approve` on attendance (MOD-14).
  const can = useLiveOnly(useCan("MOD-14"));
  const [confirm, confirmDialog] = useConfirm();
  const [form, setForm] = React.useState<{ turnOn: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const labelId = React.useId();
  const set = Boolean(rule.attendance_pct && rule.punctuality_pct && rule.amount);

  async function change(next: boolean) {
    // Turning it on needs the marks and the amount, so it is the form that does it.
    if (next) return setForm({ turnOn: true });
    const ok = await confirm({
      title: tr("Turn the attendance bonus off?"),
      body: tr("Nobody new can be confirmed. Names already confirmed are still paid with the next payroll: take them back first if they should not be."),
      confirmLabel: tr("Turn Off the Bonus"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.setBonusRule({ enabled: false });
      onChanged();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-2">
          <span id={labelId} className="text-sm font-medium text-foreground">
            {tr("Attendance Bonus")}
          </span>
          <InfoHint label={tr("About the attendance bonus")}>
            {tr("Whoever reaches both marks in the month is listed under Bonus. Nobody is paid until HR ticks their name there and confirms it.")}
          </InfoHint>
        </span>
        <span className="num text-sm text-muted-foreground">{ruleLine(rule)}</span>
      </div>
      <div className="flex items-center gap-3">
        {set && can("approve") && (
          <Button size="sm" variant="ghost" onClick={() => setForm({ turnOn: false })}>
            {tr("Change")}
          </Button>
        )}
        <Switch checked={rule.enabled} onChange={(next) => void change(next)} disabled={!can("approve")} busy={busy} aria-labelledby={labelId} />
      </div>
      {form && <RuleForm rule={rule} turnOn={form.turnOn} onClose={() => setForm(null)} onSaved={onChanged} />}
      {confirmDialog}
    </div>
  );
}

/* ── The month ────────────────────────────────────────────────────────────── */

const BLOCKED: Record<NonNullable<api.BonusPerson["blocked"]>, string> = {
  NO_COMPANY: "No company on their employee record, so no payroll would pay it.",
  ABROAD: "Their company is outside Cameroon, where Praxis prepares no payroll.",
  LEFT: "They left before the next payroll.",
  OWN: "Your own name: a colleague confirms it.",
};

export function AttendanceBonusMonth({ initialMonth }: { initialMonth?: string | null }) {
  const now = thisMonth();
  // The month that has just finished: the one there is a full answer for.
  const [month, setMonth] = React.useState(initialMonth && initialMonth <= now ? initialMonth : addMonths(now, -1));
  const [shown, setShown] = React.useState("reached");
  const [ticked, setTicked] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const can = useLiveOnly(useCan("MOD-14"));
  const toast = useToast();
  const [ask, askDialog] = useConfirm();
  const state = useResource(() => api.bonusMonth(month), [month]);
  const data = state.data;

  const people = React.useMemo(() => data?.people || [], [data]);
  // Somebody confirmed who no longer reaches both marks stays in sight here:
  // that is the one a person has to decide about.
  const mine = people.filter((p) => p.reached || p.bonus);
  const others = people.filter((p) => !p.reached && !p.bonus);
  const tickable = (p: api.BonusPerson) => p.reached && !p.bonus && !p.blocked && can("approve");
  const chosen = mine.filter((p) => tickable(p) && ticked.has(p.employee_id));

  function pickMonth(m: string) {
    setMonth(m);
    setTicked(new Set());
    setError(null);
  }
  const tick = (id: string, on: boolean) =>
    setTicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function confirmNames() {
    setBusy(true);
    setError(null);
    try {
      await api.confirmBonus(month, chosen.map((p) => p.employee_id));
      const months = [...new Set(chosen.map((p) => p.pay_month).filter((m): m is string => !!m))];
      toast.success(
        tv("Confirmed: {{n}}. Paid with the {{month}} payroll. If it is already computed, compute it again.", {
          n: chosen.length,
          month: months.map(periodLabel).join(", "),
        }),
      );
      setTicked(new Set());
      state.reload();
    } catch (e) {
      setError(errMsg(e));
      state.reload();
    } finally {
      setBusy(false);
    }
  }

  async function takeBack(p: api.BonusPerson) {
    const ok = await ask({
      title: tv("Take back the bonus of {{name}}?", { name: p.employee_name || "" }),
      body: tr("The next payroll will not pay it. You can confirm it again while the month is not paid."),
      confirmLabel: tr("Take It Back"),
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await api.withdrawBonus(month, p.employee_id);
      state.reload();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const share = (part: number, whole: number, pct: number | null, mark: number | null) => (
    <span className="whitespace-nowrap">
      <span className={pct !== null && mark !== null && pct < mark ? "num font-medium text-[rgb(var(--warn))]" : "num font-medium"}>
        {pct === null ? "—" : percentFmt(pct)}
      </span>{" "}
      <span className="num text-muted-foreground">{tv("{{n}} of {{total}}", { n: num(part), total: num(whole) })}</span>
    </span>
  );

  const columns: Column<api.BonusPerson>[] = [
    {
      key: "employee_name",
      label: tr("Name"),
      render: (p) =>
        tickable(p) ? (
          <Checkbox checked={ticked.has(p.employee_id)} onCheckedChange={(on) => tick(p.employee_id, on)} label={p.employee_name || "—"} />
        ) : (
          <span className="font-medium text-foreground">{p.employee_name || "—"}</span>
        ),
    },
    { key: "department", label: tr("Department"), render: (p) => p.department || "—" },
    {
      key: "attendance_pct",
      label: tr("Days Attended"),
      render: (p) => share(p.days_attended, p.days_expected, p.attendance_pct, data?.rule.attendance_pct ?? null),
    },
    {
      key: "punctuality_pct",
      label: tr("Days on Time"),
      render: (p) => share(p.days_on_time, p.days_worked, p.punctuality_pct, data?.rule.punctuality_pct ?? null),
    },
    {
      key: "bonus",
      label: tr("Bonus"),
      render: (p) => {
        if (p.bonus) {
          const facts = { amount: francs(p.bonus.amount), month: periodLabel(p.bonus.pay_month) };
          return (
            <span className="flex flex-wrap items-center gap-2">
              <Pill tone={p.bonus.status === "PAID" ? "ok" : "blue"}>{p.bonus.status === "PAID" ? tr("Paid") : tr("Confirmed")}</Pill>
              <span className="text-muted-foreground">{tv("{{amount}}, {{month}} payroll", facts)}</span>
              {p.bonus.status === "CONFIRMED" && !p.reached && <Pill tone="warn">{tr("No Longer Reached")}</Pill>}
              {p.bonus.status === "CONFIRMED" && can("approve") && (
                <Button size="sm" variant="ghost" onClick={() => void takeBack(p)}>
                  {tr("Take Back")}
                </Button>
              )}
            </span>
          );
        }
        if (!p.reached) return <span className="text-muted-foreground">{tr("Not reached")}</span>;
        if (p.blocked) return <span className="text-muted-foreground">{tr(BLOCKED[p.blocked])}</span>;
        return <Pill tone="mute">{tr("To Confirm")}</Pill>;
      },
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label={tr("Month")} className="w-56">
          <MonthSelect value={month} onChange={pickMonth} from={addMonths(now, -12)} to={now} />
        </Field>
        {can("approve") && (
          <Button loading={busy} disabled={!chosen.length || busy} onClick={() => void confirmNames()}>
            {tv("Confirm Ticked Names ({{n}})", { n: chosen.length })}
          </Button>
        )}
      </div>
      {data && !data.finished && (
        <Callout tone="info">{tr("This month is not finished: the figures can still change until its last day is settled.")}</Callout>
      )}
      {error && <ErrorState message={error} />}
      <Chips
        label={tr("Who to show")}
        value={shown}
        onChange={setShown}
        options={[
          { value: "reached", label: tr("Reached Both Marks"), count: mine.length },
          { value: "others", label: tr("Did Not"), count: others.length },
        ]}
      />
      <DataList
        columns={columns}
        rows={data ? (shown === "reached" ? mine : others) : null}
        loading={state.loading}
        error={state.error}
        rowKey={(p) => p.employee_id}
        empty={
          shown === "reached"
            ? { title: tr("Nobody reached both marks"), hint: tr("Their figures are under Did Not. A month with no settled attendance has none.") }
            : { title: tr("Everybody reached both marks") }
        }
      />
      {askDialog}
    </div>
  );
}

/* ── On the payroll ───────────────────────────────────────────────────────── */

/** Only for whoever may confirm names, in LIVE, where attendance and its pay lines are. */
export function BonusReminder({ month }: { month: string }) {
  const can = useLiveOnly(useCan("MOD-14"));
  return can("approve") ? <Reminder month={month} /> : null;
}

function Reminder({ month }: { month: string }) {
  const rule = useResource(() => api.bonusRule(), []);
  if (!rule.data?.enabled) return null;
  return (
    <Callout
      tone="info"
      title={tr("Attendance Bonus")}
      action={
        <AccessLink to={`/hr/attendance?view=bonus&month=${month}`} className="text-sm text-primary-ink underline-offset-2 hover:underline">
          {tr("Open the Bonus")}
        </AccessLink>
      }
    >
      {tr("Only the names HR has confirmed are paid it. Confirm them before you compute this payroll.")}
    </Callout>
  );
}
