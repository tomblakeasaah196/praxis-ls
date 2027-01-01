/**
 * The two forms of Discipline: a new query, and a sanction, on its own, after a
 * query or from a warning Praxis prepared.
 */
import * as React from "react";
import { hrDiscipline } from "@praxis/shared";
import { EmployeeSelect } from "@/components/employee-select";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/use-confirm";
import { tenant } from "@/lib/api-client";
import { useEmployeeSearch } from "@/lib/employee-search";
import { dateTimeFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { serverWords } from "@/lib/server-words";
import { useResource, errMsg } from "@/lib/use-resource";
import { SEVERITY_LABEL, label } from "./discipline-cases";
import { sanctionTypeLabel } from "./discipline-model";

type SanctionType = hrDiscipline.SanctionType;

/** Local `YYYY-MM-DDTHH:mm` for a DateTimeField, from an instant. */
function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const today = () => localInput(new Date()).slice(0, 10);

/** The first message a shared schema gives, for a form's error line. */
function firstIssue(issues: ReadonlyArray<{ message: string }>): string {
  return serverWords(issues[0]?.message) || tr("Check the form");
}

type Who = { id: string; name: string };

/** Who the query or the sanction is for: labelled, and its error goes as soon
 *  as somebody is chosen (TIM-44). */
function WhoField({
  id,
  staff,
  employee,
  missing,
  onChange,
}: {
  id: string;
  staff: ReturnType<typeof useEmployeeSearch>;
  employee: Who | null;
  missing: boolean;
  onChange: (e: Who | null) => void;
}) {
  return (
    <Field label={tr("Employee")} htmlFor={id} required error={missing ? tr("Choose the employee") : undefined}>
      <EmployeeSelect
        {...staff}
        id={id}
        value={employee?.id || ""}
        label={tr("Employee")}
        emptyLabel={tr("Choose an employee")}
        selectedLabel={employee?.name}
        onChange={(e) => onChange(e ? { id: e.employee_id, name: e.full_name || "" } : null)}
      />
    </Field>
  );
}

/* ── New Query ────────────────────────────────────────────────────────────── */

export function NewQueryDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const staff = useEmployeeSearch();
  const [employee, setEmployee] = React.useState<{ id: string; name: string } | null>(null);
  const [f, setF] = React.useState({
    subject: "",
    body: "",
    severity: "WARNING",
  });
  // The date the server proposes for this person: it knows their week and the
  // holidays. Until it answers, or if it cannot, the shared rule's own.
  const proposed = useResource(
    () => tenant<{ due_at: string }>(`/hr/queries/deadline${employee ? `?employee_id=${encodeURIComponent(employee.id)}` : ""}`),
    [employee?.id],
  );
  const [chosen, setChosen] = React.useState<string | null>(null);
  const due = chosen ?? localInput(proposed.data?.due_at ? new Date(proposed.data.due_at) : hrDiscipline.defaultDueAt());
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [nobody, setNobody] = React.useState(false);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    setNobody(!employee);
    if (!employee) return;
    const body = {
      employee_id: employee.id,
      subject: f.subject,
      body: f.body,
      severity: f.severity as hrDiscipline.QuerySeverity,
      due_at: due ? new Date(due).toISOString() : null,
    };
    const parsed = hrDiscipline.queryCreate.safeParse(body);
    if (!parsed.success) {
      setError(firstIssue(parsed.error.issues));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const row = await tenant<{ hr_query_id: string }>("/hr/queries", { method: "POST", body: parsed.data });
      onSaved(row.hr_query_id);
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
      title={tr("New Query")}
      description={tr("The employee is told in My HR and answers there. After the deadline you can decide without an answer.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => submit()} loading={busy} disabled={busy}>
            {tr("Send Query")}
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <WhoField
          id="query-employee"
          staff={staff}
          employee={employee}
          missing={nobody}
          onChange={(e) => {
            setEmployee(e);
            setNobody(false);
          }}
        />
        <Field label={tr("Subject")} required>
          <Input
            value={f.subject}
            onChange={(e) => set("subject", e.target.value)}
            placeholder={tr("Late arrivals")}
            maxLength={200}
          />
        </Field>
        <Field label={tr("Details")} required>
          <Textarea value={f.body} onChange={(e) => set("body", e.target.value)} rows={4} maxLength={5000} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Severity")} required>
            <Select value={f.severity} onChange={(e) => set("severity", e.target.value)}>
              {hrDiscipline.QUERY_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {label(SEVERITY_LABEL, s)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Answer By")}
            about={tv("The end of the working day that leaves them {{hours}} hours, unless you change it.", { hours: hrDiscipline.DEFAULT_RESPONSE_HOURS })}
          >
            <DateTimeField value={due} onChange={setChosen} min={localInput(new Date())} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
      </form>
    </Modal>
  );
}

/* ── Sanction ─────────────────────────────────────────────────────────────── */

export type RecordedSanction = { hr_sanction_id: string; employee_id: string; type: string; status: string };

export type SanctionFrom = {
  employeeId: string;
  employeeName: string;
  /** The query it follows. Null for a warning Praxis prepared. */
  queryId: string | null;
  /** The warning Praxis prepared, which this issues, as it is or changed. */
  preparedId?: string;
  /** What the reason starts as. */
  reason: string;
  /** The query, or what the warning is called, under the title. */
  about: string;
  answered: boolean;
  /** The employee can still answer until then, so a sanction says why it cannot wait. */
  answerUntil: string | null;
};

export function SanctionDialog({
  from,
  onClose,
  onSaved,
}: {
  /** What it follows. Absent: a sanction recorded on its own. */
  from: SanctionFrom | null;
  onClose: () => void;
  onSaved: (row: RecordedSanction) => void;
}) {
  const can = useCan("MOD-71");
  const staff = useEmployeeSearch();
  const [employee, setEmployee] = React.useState<{ id: string; name: string } | null>(
    from ? { id: from.employeeId, name: from.employeeName } : null,
  );
  const [f, setF] = React.useState({
    type: "WARNING" as SanctionType,
    reason: from?.reason || "",
    effective_date: today(),
    end_date: "",
    early_reason: "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmNode] = useConfirm();
  const waits = hrDiscipline.isSeriousSanction(f.type) && !can("approve");
  const [nobody, setNobody] = React.useState(false);
  const answerUntil = from?.answerUntil || null;
  const early = f.early_reason.trim();

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    setNobody(!employee);
    if (!employee) return;
    const decision = {
      type: f.type,
      reason: f.reason,
      effective_date: f.effective_date || undefined,
      end_date: f.type === "SUSPENSION" ? f.end_date || null : null,
      ...(answerUntil ? { early_reason: early } : {}),
    };
    const parsed = from?.preparedId
      ? hrDiscipline.sanctionIssue.safeParse(decision)
      : hrDiscipline.sanctionCreate.safeParse({ ...decision, employee_id: employee.id, hr_query_id: from?.queryId || null });
    if (!parsed.success) {
      setError(firstIssue(parsed.error.issues));
      return;
    }
    if (answerUntil && early.length < 3) {
      setError(tr("Say why this cannot wait for the answer."));
      return;
    }
    if (f.type === "DISMISSAL" && !waits) {
      const ok = await confirm({
        title: tv("Dismiss {{name}}?", { name: employee.name || tr("this employee") }),
        body: tr("The dismissal goes on their file and they are told in My HR. End Employment opens next, for the last day, the login and the contract."),
        confirmLabel: tr("Record Dismissal"),
        cancelLabel: tr("Go Back"),
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const path = from?.preparedId ? `/hr/sanctions/${from.preparedId}/issue` : "/hr/sanctions";
      onSaved(await tenant(path, { method: "POST", body: parsed.data }));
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
      title={from?.preparedId ? tr("Issue the Prepared Warning") : tr("Record Sanction")}
      description={from ? (from.preparedId ? from.about : tv("Follows the query: {{subject}}", { subject: from.about })) : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => submit()} loading={busy} disabled={busy}>
            {waits ? tr("Send for Approval") : from?.preparedId ? tr("Issue Sanction") : tr("Record Sanction")}
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        {from ? (
          <Field label={tr("Employee")}>
            <Input value={from.employeeName} disabled readOnly />
          </Field>
        ) : (
          <WhoField
            id="sanction-employee"
            staff={staff}
            employee={employee}
            missing={nobody}
            onChange={(e) => {
              setEmployee(e);
              setNobody(false);
            }}
          />
        )}
        {answerUntil ? (
          <>
            <Callout tone="warn">
              {tv("The employee can still answer until {{date}}. After that you can decide without an answer.", { date: dateTimeFmt(answerUntil) })}
            </Callout>
            <Field label={tr("Why This Cannot Wait")} required>
              <Textarea value={f.early_reason} onChange={(e) => set("early_reason", e.target.value)} rows={2} maxLength={2000} />
            </Field>
          </>
        ) : (
          from && !from.answered && !from.preparedId && (
            <Callout tone="info">{tr("The employee has not answered. The sanction records that no answer came.")}</Callout>
          )
        )}
        <Field label={tr("Sanction")} required>
          <Select value={f.type} onChange={(e) => set("type", e.target.value as SanctionType)}>
            {hrDiscipline.SANCTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {sanctionTypeLabel(t)}
              </option>
            ))}
          </Select>
        </Field>
        {waits && <Callout tone="warn">{tr("This takes effect once the CEO approves it.")}</Callout>}
        <Field label={tr("Reason")} required>
          <Textarea value={f.reason} onChange={(e) => set("reason", e.target.value)} rows={from?.preparedId ? 10 : 3} maxLength={5000} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={trc("From", "date")}>
            <DateField value={f.effective_date} onChange={(iso) => set("effective_date", iso)} />
          </Field>
          {f.type === "SUSPENSION" && (
            <Field label={tr("Until")} required>
              <DateField
                value={f.end_date}
                onChange={(iso) => set("end_date", iso)}
                min={f.effective_date || undefined}
                required
              />
            </Field>
          )}
        </div>
        {error && <ErrorState message={error} />}
      </form>
      {confirmNode}
    </Modal>
  );
}
