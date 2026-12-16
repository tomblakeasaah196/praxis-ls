/**
 * Empower › Leave › the settings button: Leave Settings (15430, owner
 * decisions of 16 Dec 2026).
 *
 * Two things on one page, and nothing else:
 *
 *   LEAVE TYPES. Every type's company default, editable: annual leave earns
 *   days a month, sick, maternity and the rest grant days a year on 1 January,
 *   unpaid leave has no set number. A changed yearly allowance reaches this
 *   year's balances at once; a changed monthly rate applies from the next month
 *   credited, never to a month already earned.
 *
 *   PERSONAL ALLOWANCES. One person's own figure for one type, from a date,
 *   with the reason. This is where the Labour Code's extra days go (seniority,
 *   mothers, under 18, art. 90): Praxis adds none by itself. A date in the past
 *   tops up the months credited since then this year; removing it takes them
 *   back. The person's HR record shows it.
 *
 * Reading is MOD-15 `view`, like the Leave screen. Every change is `edit`,
 * the grant `PATCH /leave/types/:id` and `PUT /leave/overrides` take.
 */
import * as React from "react";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { dateFmt } from "@/lib/format";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Modal, Field, Select } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { EmployeeChoice, type PickedEmployee } from "./payroll-deductions";

/* ── how a type grants its days ──────────────────────────────────────────── */

type Grant = "monthly" | "yearly" | "none";

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** The server's rule (leave.rules.grantKind), for the labels. */
function grantOf(t: { accrual_days_per_month?: unknown; max_days_per_year?: unknown }): Grant {
  if ((num(t.accrual_days_per_month) ?? 0) > 0) return "monthly";
  if (num(t.max_days_per_year) !== null) return "yearly";
  return "none";
}

/** "1 day", "1.5 days": no trailing ".0". */
const dayWord = (n: number) => `${Math.round(n * 1000) / 1000} ${n === 1 ? tr("day") : tr("days")}`;

/** "1.5 days a month", "30 days a year". */
function allowanceLabel(days: number, grant: Grant): string {
  if (grant === "monthly") return tv("{{days}} a month", { days: dayWord(days) });
  return tv("{{days}} a year", { days: dayWord(days) });
}

function typeAllowance(t: api.LeaveType): string {
  const g = grantOf(t);
  if (g === "monthly") return allowanceLabel(Number(t.accrual_days_per_month), g);
  if (g === "yearly") return allowanceLabel(Number(t.max_days_per_year), g);
  return tr("No set number");
}

/* ── the page ────────────────────────────────────────────────────────────── */

export function LeaveSettingsPage() {
  const can = useCan("MOD-15");
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const types = useResource(() => api.leaveTypes(), [], { fresh: true });
  const overrides = useResource(() => api.leaveOverrides(), [], { fresh: true });
  const [editingType, setEditingType] = React.useState<api.LeaveType | null>(null);
  const [allowance, setAllowance] = React.useState<api.LeaveOverride | "new" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const canEdit = can("edit");

  async function remove(o: api.LeaveOverride) {
    const ok = await confirm({
      title: tv("Remove {{name}}'s allowance?", { name: o.employee_name || tr("this person") }),
      body: tv("{{type}} goes back to the company default. Days added since {{date}} this year are taken back.", {
        type: o.leave_type_name || tr("This leave"),
        date: dateFmt(o.effective_from),
      }),
      confirmLabel: tr("Remove Allowance"),
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await api.removeLeaveOverride(o.override_id);
      toast.success(tr("Allowance removed. The balance is updated."));
      overrides.reload();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const typeCols: Column<api.LeaveType>[] = [
    {
      key: "name",
      label: tr("Leave Type"),
      render: (t) => (
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          {tr(t.name)}
          {t.code === "ANNUAL" && (
            <InfoHint label={tr("About annual leave")}>
              {tr(
                "Earned from the first month, taken from the first anniversary of service (Labour Code art. 92). Unused days lapse on 31 December unless a carry-over is set.",
              )}
            </InfoHint>
          )}
        </span>
      ),
    },
    { key: "days", label: tr("Company Default"), render: (t) => <span className="num">{typeAllowance(t)}</span> },
    {
      key: "carry",
      label: tr("Carry-over"),
      render: (t) =>
        grantOf(t) !== "monthly" ? (
          <span className="text-muted-foreground">-</span>
        ) : (num(t.max_carryover_days) ?? 0) > 0 ? (
          <span className="num">{tv("Up to {{days}}", { days: dayWord(Number(t.max_carryover_days)) })}</span>
        ) : (
          <span className="text-muted-foreground">{tr("None")}</span>
        ),
    },
    { key: "paid", label: tr("Pay"), render: (t) => (t.is_paid ? tr("Paid") : tr("Unpaid")) },
    {
      key: "doc",
      label: tr("Document"),
      render: (t) => (t.requires_document ? tr("Required") : <span className="text-muted-foreground">-</span>),
    },
    ...(canEdit
      ? [
          {
            key: "_a",
            label: "",
            className: "text-right",
            render: (t: api.LeaveType) => (
              <Button size="sm" variant="outline" onClick={() => setEditingType(t)}>
                {tr("Edit")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const overrideCols: Column<api.LeaveOverride>[] = [
    { key: "who", label: tr("Employee"), render: (o) => <span className="font-medium text-foreground">{o.employee_name}</span> },
    { key: "type", label: tr("Leave Type"), render: (o) => tr(o.leave_type_name || "") },
    {
      key: "days",
      label: tr("Allowance"),
      render: (o) => (
        <span className="num">
          {allowanceLabel(Number(o.days), grantOf({ accrual_days_per_month: o.type_accrual_days_per_month, max_days_per_year: o.type_max_days_per_year }))}
        </span>
      ),
    },
    { key: "from", label: tr("From"), render: (o) => <span className="num">{dateFmt(o.effective_from)}</span> },
    {
      key: "why",
      label: tr("Reason"),
      render: (o) => (
        // @prose:keep the reason HR gave is the record, not help text
        <span className="block max-w-[22rem] truncate text-muted-foreground" title={o.reason}>
          {o.reason}
        </span>
      ),
    },
    ...(canEdit
      ? [
          {
            key: "_a",
            label: "",
            className: "text-right",
            render: (o: api.LeaveOverride) => (
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setAllowance(o)}>
                  {tr("Change")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => void remove(o)}>
                  {tr("Remove")}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader eyebrow={<HubCrumb area="Human Capital" to="/hr" />} title={tr("Leave Settings")} />
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}

      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="text-base font-semibold">{tr("Leave Types")}</h2>
        <InfoHint label={tr("About leave types")}>
          {tr(
            "Everyone gets the company default unless they have a personal allowance. Annual leave is earned each month; the other types give their days a year on 1 January, or on the start date in the first year. Unpaid leave has no set number of days.",
          )}
        </InfoHint>
      </div>
      <DataList
        columns={typeCols}
        rows={types.data}
        error={types.error}
        loading={types.loading}
        rowKey={(t) => t.leave_type_id}
        empty={{ title: tr("No leave types"), hint: "" }}
      />

      <div className="mb-2 mt-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="text-base font-semibold">{tr("Personal Allowances")}</h2>
          <InfoHint label={tr("About personal allowances")}>
            {tr(
              "One person's own number of days for one leave type, from a date, with the reason. Use it for the Labour Code's extra days (seniority, mothers, under 18), which Praxis does not add by itself. A past date tops up the months already credited this year.",
            )}
          </InfoHint>
        </div>
        {canEdit && <Button onClick={() => setAllowance("new")}>{tr("Add Allowance")}</Button>}
      </div>
      <DataList
        columns={overrideCols}
        rows={overrides.data}
        error={overrides.error}
        loading={overrides.loading}
        rowKey={(o) => o.override_id}
        empty={{ title: tr("No personal allowances"), hint: tr("Everyone gets the company default.") }}
      />

      {editingType && (
        <LeaveTypeDialog
          type={editingType}
          onClose={() => setEditingType(null)}
          onSaved={() => {
            types.reload();
            overrides.reload();
          }}
        />
      )}
      {allowance && types.data && (
        <AllowanceDialog
          existing={allowance === "new" ? null : allowance}
          types={types.data.filter((t) => grantOf(t) !== "none")}
          onClose={() => setAllowance(null)}
          onSaved={() => overrides.reload()}
        />
      )}
      {confirmDialog}
    </section>
  );
}

export default LeaveSettingsPage;

/* ── a type's company default ────────────────────────────────────────────── */

function LeaveTypeDialog({
  type,
  onClose,
  onSaved,
}: {
  type: api.LeaveType;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const grant = grantOf(type);
  const [name, setName] = React.useState(type.name);
  const [days, setDays] = React.useState(
    String(grant === "monthly" ? num(type.accrual_days_per_month) ?? "" : num(type.max_days_per_year) ?? ""),
  );
  const [carry, setCarry] = React.useState(String(num(type.max_carryover_days) ?? 0));
  const [paid, setPaid] = React.useState(type.is_paid);
  const [doc, setDoc] = React.useState(type.requires_document);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const daysNum = days.trim() === "" ? null : Number(days);
  const daysBad =
    (grant === "monthly" && !(daysNum !== null && daysNum > 0 && daysNum <= 31)) ||
    (daysNum !== null && (!Number.isFinite(daysNum) || daysNum < 0 || daysNum > 366));
  const carryNum = Number(carry);
  const carryBad = grant === "monthly" && (!Number.isFinite(carryNum) || carryNum < 0 || carryNum > 366);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.updateLeaveType(type.leave_type_id, {
        name: name.trim(),
        is_paid: paid,
        requires_document: doc,
        ...(grant === "monthly"
          ? { accrual_days_per_month: daysNum, max_carryover_days: carryNum }
          : { max_days_per_year: daysNum }),
      });
      toast.success(tr("Leave type saved."));
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tv("Edit {{name}}", { name: tr(type.name) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!name.trim() || daysBad || carryBad}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Name")} htmlFor="lt-name" required>
          <Input id="lt-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <Field
          label={grant === "monthly" ? tr("Days a Month") : tr("Days a Year")}
          htmlFor="lt-days"
          required={grant === "monthly"}
          error={daysBad ? tr("Enter a number of days.") : undefined}
          about={
            grant === "monthly"
              ? tr("Applies from the next month credited. Months already earned keep their rate.")
              : tr("Leave it empty for no set number. A change reaches this year's balances at once.")
          }
        >
          <Input id="lt-days" inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        {grant === "monthly" && (
          <Field
            label={tr("Carry-over Days")}
            htmlFor="lt-carry"
            error={carryBad ? tr("Enter a number of days.") : undefined}
            about={tr("Unused days that move into the new year. 0 means use it or lose it: what is left on 31 December lapses.")}
          >
            <Input id="lt-carry" inputMode="decimal" value={carry} onChange={(e) => setCarry(e.target.value)} />
          </Field>
        )}
        <Checkbox checked={paid} onCheckedChange={(v) => setPaid(v === true)} label={tr("Paid")} />
        <Checkbox checked={doc} onCheckedChange={(v) => setDoc(v === true)} label={tr("Document Required")} />
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}

/* ── one person's own allowance ──────────────────────────────────────────── */

function AllowanceDialog({
  existing,
  types,
  onClose,
  onSaved,
}: {
  existing: api.LeaveOverride | null;
  types: api.LeaveType[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [who, setWho] = React.useState<PickedEmployee | null>(
    existing ? ({ employee_id: existing.employee_id, full_name: existing.employee_name || "" } as PickedEmployee) : null,
  );
  const annual = types.find((t) => t.code === "ANNUAL") || types[0];
  const [typeId, setTypeId] = React.useState(existing?.leave_type_id || annual?.leave_type_id || "");
  const type = types.find((t) => t.leave_type_id === typeId) || null;
  const grant = type ? grantOf(type) : "monthly";
  const [days, setDays] = React.useState(existing ? String(Number(existing.days)) : "");
  const [from, setFrom] = React.useState(existing ? String(existing.effective_from).slice(0, 10) : new Date().toISOString().slice(0, 10));
  const [reason, setReason] = React.useState(existing?.reason || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const daysNum = Number(days);
  const daysBad = days.trim() === "" || !Number.isFinite(daysNum) || daysNum < 0 || daysNum > (grant === "monthly" ? 31 : 366);
  const reasonBad = reason.trim().length < 3;
  const fallback = type ? typeAllowance(type) : "";

  async function save() {
    if (!who || !type) return;
    setBusy(true);
    setError(null);
    try {
      await api.setLeaveOverride({
        employee_id: who.employee_id,
        leave_type_id: type.leave_type_id,
        days: daysNum,
        effective_from: from,
        reason: reason.trim(),
      });
      toast.success(tr("Allowance saved. The balance is updated."));
      onSaved();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={existing ? tr("Change Allowance") : tr("Add Allowance")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!who || !type || daysBad || reasonBad || !from}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {existing ? (
          <Field label={tr("Employee")} htmlFor="ov-who">
            <Input id="ov-who" value={existing.employee_name || ""} disabled />
          </Field>
        ) : (
          <EmployeeChoice value={who} onChange={setWho} id="ov-who" />
        )}
        <Field label={tr("Leave Type")} htmlFor="ov-type" required>
          <Select id="ov-type" value={typeId} onChange={(e) => setTypeId(e.target.value)} disabled={!!existing}>
            {types.map((t) => (
              <option key={t.leave_type_id} value={t.leave_type_id}>
                {tr(t.name)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={grant === "monthly" ? tr("Days a Month") : tr("Days a Year")}
          htmlFor="ov-days"
          required
          error={days.trim() !== "" && daysBad ? tr("Enter a number of days.") : undefined}
          about={tv("Company default: {{days}}.", { days: fallback })}
        >
          <Input id="ov-days" inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field
          label={tr("From")}
          htmlFor="ov-from"
          required
          about={tr("A past date tops up the months already credited since then, this year. Months before it keep the company default.")}
        >
          <DateField id="ov-from" value={from} onChange={setFrom} />
        </Field>
        <Field label={tr("Reason")} htmlFor="ov-reason" required error={reason && reasonBad ? tr("Say why, in a few words.") : undefined}>
          <Textarea id="ov-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
        </Field>
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}

/* ── on the HR record ────────────────────────────────────────────────────── */

/**
 * The person's own allowances, on their HR record's Leave tab: what they get
 * instead of the company default, from when, and why. Nothing at all when they
 * have none.
 */
export function PersonalAllowances({ employeeId }: { employeeId: string }) {
  const res = useResource(() => api.leaveOverrides(employeeId), [employeeId]);
  const rows = res.data || [];
  if (!rows.length) return null;
  return (
    <ul className="mb-3 space-y-1.5 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      {rows.map((o) => (
        <li key={o.override_id}>
          <span className="font-medium text-foreground">
            {tv("Own allowance: {{type}}, {{days}} from {{date}}", {
              type: tr(o.leave_type_name || ""),
              days: allowanceLabel(
                Number(o.days),
                grantOf({ accrual_days_per_month: o.type_accrual_days_per_month, max_days_per_year: o.type_max_days_per_year }),
              ),
              date: dateFmt(o.effective_from),
            })}
          </span>
          {/* @prose:keep the reason HR gave is the record, not help text */}
          <span className="block text-muted-foreground">{o.reason}</span>
        </li>
      ))}
    </ul>
  );
}
