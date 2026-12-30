/**
 * HR Discipline (MOD-71, tracker I-07): ONE tab for the whole case.
 *
 *   raise a query  →  the employee answers in My HR  →  sanction or close
 *
 * The SmartLS CEO asked (meeting 03/12/2026) for Queries and Sanctions to be
 * one flow, so HR never switches screens between reading an answer and
 * deciding. Before this, the answer was not shown to HR at all, and a sanction
 * was a second form on a second tab that could not cite the query.
 *
 * The list is `GET /hr/discipline`: a query with the sanction that followed
 * it, or a sanction alone, each at its stage, server-paged (attendance raises
 * queries on its own, so this runs into the thousands). A row opens the case
 * dialog; `?query=` / `?sanction=` open it from a bell or a bookmark.
 *
 * The owner's rules (4 Dec 2026), from @praxis/shared hrDiscipline: Warning,
 * Reprimand, Suspension, Demotion or Dismissal (no fines: deductions belong to
 * payroll); a Suspension or Dismissal waits for the CEO unless the issuer may
 * approve; an answer deadline per query, 48 hours by default, after which HR
 * may act without an answer. Before it, a sanction says why it cannot wait.
 *
 * Since 22 Dec 2026 a sanction can also start from Praxis: the third lateness
 * query in three months prepares a formal warning, which waits here for HR to
 * issue it, change it or drop it. The employee hears of it only once issued.
 *
 * Employees see and answer their own cases in My HR (/workspace/my-hr?tab=discipline).
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { hrDiscipline } from "@praxis/shared";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { Segmented } from "@/components/ui/segmented";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { EmployeeSelect } from "@/components/employee-select";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordDetails } from "@/components/record-details";
import { useRegister } from "@/lib/use-register";
import { useResource, errMsg } from "@/lib/use-resource";
import { useEmployeeSearch } from "@/lib/employee-search";
import { tenant } from "@/lib/api-client";
import { num, dateFmt, dateTimeFmt } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { CloseQueryDialog, RecordAnswerDialog } from "./discipline-dialogs";
import {
  endEmploymentPath,
  querySubject,
  sanctionApprovalEffect,
  sanctionStatusLabel,
  sanctionStatusTone,
  sanctionTypeLabel,
  type LateWeek,
} from "./discipline-model";
import { LateDays, QueryBody } from "./query-body";
import { writtenByPraxis } from "./written-by-praxis";
import { serverWords } from "@/lib/server-words";

const shell = pageShell.wide;

type Stage = hrDiscipline.CaseStage;
type CaseView = hrDiscipline.CaseView;
type SanctionType = hrDiscipline.SanctionType;

/* ── labels and tones ─────────────────────────────────────────────────────── */

const STAGE_LABEL: Record<Stage, string> = {
  TO_DECIDE: "To Decide",
  OVERDUE: "Overdue",
  AWAITING_APPROVAL: "Awaiting Approval",
  AWAITING_ANSWER: "Awaiting Answer",
  SANCTIONED: "Sanctioned",
  LIFTED: "Lifted",
  CLOSED: "Closed",
  REJECTED: "Declined",
};
const STAGE_TONE: Record<Stage, Tone> = {
  TO_DECIDE: "warn",
  OVERDUE: "bad",
  AWAITING_APPROVAL: "orange",
  AWAITING_ANSWER: "blue",
  SANCTIONED: "bad",
  LIFTED: "mute",
  CLOSED: "mute",
  REJECTED: "mute",
};
const SEVERITY_LABEL: Record<string, string> = {
  INFO: "Info",
  WARNING: "Warning",
  SERIOUS: "Serious",
};
const sevTone = (s?: string | null): Tone =>
  s === "SERIOUS" ? "bad" : s === "WARNING" ? "warn" : "blue";
const label = (map: Record<string, string>, v?: string | null) =>
  v ? tr(map[v] || v) : "";

/* ── rows ─────────────────────────────────────────────────────────────────── */

type CaseRow = {
  kind: "QUERY" | "SANCTION";
  case_id: string;
  hr_query_id: string | null;
  hr_sanction_id: string | null;
  employee_id: string;
  employee_name?: string | null;
  title: string;
  severity?: string | null;
  due_at?: string | null;
  sanction_type?: string | null;
  sanction_status?: string | null;
  stage: Stage;
  created_at?: string | null;
};

type SanctionLite = {
  hr_sanction_id: string;
  type: string;
  status: string;
  reason: string;
  effective_date?: string | null;
  end_date?: string | null;
  query_unanswered?: boolean;
  /** Why it was decided while the employee could still answer. */
  early_reason?: string | null;
  decision_note?: string | null;
  approved_at?: string | null;
  created_at?: string | null;
};

type QueryDetail = {
  hr_query_id: string;
  employee_id: string;
  employee_name?: string | null;
  subject: string;
  body: string;
  severity: string;
  status: "OPEN" | "RESPONDED" | "CLOSED";
  response?: string | null;
  responded_at?: string | null;
  due_at?: string | null;
  created_at?: string | null;
  issued_by_name?: string | null;
  closed_at?: string | null;
  closed_by_name?: string | null;
  close_note?: string | null;
  answer_recorded_by_name?: string | null;
  details?: LateWeek | null;
  /** What the days it is about still cost, where charges are on. */
  deduction?: { days: number; amount: number } | null;
  sanctions: SanctionLite[];
};

/** One of the lateness queries behind a warning Praxis prepared. */
type BasisQuery = {
  hr_query_id: string;
  subject: string;
  status: string;
  response?: string | null;
  due_at?: string | null;
  details?: LateWeek | null;
};

type SanctionDetail = SanctionLite & {
  employee_id: string;
  employee_name?: string | null;
  hr_query_id?: string | null;
  issued_by_name?: string | null;
  approved_by_name?: string | null;
  query_subject?: string | null;
  query_body?: string | null;
  query_response?: string | null;
  query_responded_at?: string | null;
  basis?: BasisQuery[];
};

type Summary = Record<Stage, number>;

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
        id={id}
        value={employee?.id || ""}
        label={tr("Employee")}
        emptyLabel="Choose an employee"
        employees={staff.employees}
        loading={staff.loading}
        error={staff.error}
        onSearch={staff.setTerm}
        selectedLabel={employee?.name}
        onChange={(e) => onChange(e ? { id: e.employee_id, name: e.full_name || "" } : null)}
      />
    </Field>
  );
}

/* ── New Query ────────────────────────────────────────────────────────────── */

function NewQueryDialog({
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

type SanctionFrom = {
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

function SanctionDialog({
  from,
  onClose,
  onSaved,
}: {
  /** What it follows. Absent: a sanction recorded on its own. */
  from: SanctionFrom | null;
  onClose: () => void;
  onSaved: (row: { hr_sanction_id: string; employee_id: string; type: string; status: string }) => void;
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

/* ── The case ─────────────────────────────────────────────────────────────── */

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="micro">{title}</h3>
      {children}
    </section>
  );
}

function SanctionCard({ s }: { s: SanctionLite }) {
  // Never took effect, so it has no dates to show.
  const undecided = s.status === "PROPOSED" || s.status === "DROPPED";
  return (
    <div className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={s.status === "ACTIVE" ? "bad" : "mute"}>{sanctionTypeLabel(s.type)}</Pill>
        <Pill tone={sanctionStatusTone(s.status, s.effective_date)}>{sanctionStatusLabel(s.status, s.effective_date)}</Pill>
        {!undecided && (
          <span className="num text-muted-foreground">
            {s.end_date
              ? tv("{{from}} to {{to}}", { from: dateFmt(s.effective_date), to: dateFmt(s.end_date) })
              : dateFmt(s.effective_date)}
          </span>
        )}
      </div>
      <p className="mt-2 whitespace-pre-line break-words">{writtenByPraxis(s.reason)}</p>
      {s.query_unanswered && !undecided && <p className="hint mt-1">{tr("No answer had come when this was decided.")}</p>}
      {s.early_reason && (
        <p className="hint mt-1">{tv("Decided before the answer deadline: {{reason}}", { reason: s.early_reason })}</p>
      )}
      {s.decision_note && (
        <p className="hint mt-1">
          {s.status === "DROPPED"
            ? tv("Why it was dropped: {{note}}", { note: s.decision_note })
            : tv("Approver's note: {{note}}", { note: s.decision_note })}
        </p>
      )}
    </div>
  );
}

function CaseDialog({
  kind,
  id,
  onClose,
  onChanged,
  onSanction,
}: {
  kind: "query" | "sanction";
  id: string;
  onClose: () => void;
  onChanged: () => void;
  onSanction: (from: SanctionFrom) => void;
}) {
  const can = useCan("MOD-71");
  const canEmployees = useCan("MOD-02");
  const toast = useToast();
  const [confirm, confirmNode] = useConfirm();
  const [prompt, promptNode] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<"close" | "answer" | null>(null);
  // `fresh`: the case is re-opened right after a decision taken in another
  // dialog (Record Sanction), and a cached copy under 30 s old showed it still
  // "To Decide" on SmartLS TEST (4 Dec 2026). Re-read on every open.
  const res = useResource<QueryDetail | SanctionDetail>(
    () => tenant(kind === "query" ? `/hr/queries/${id}` : `/hr/sanctions/${id}`),
    [kind, id],
    { fresh: true },
  );
  const query = kind === "query" ? (res.data as QueryDetail | null) : null;
  const sanctionRow = kind === "sanction" ? (res.data as SanctionDetail | null) : null;
  // The live sanction: the sanction itself, or the newest one on the query
  // that has not been declined or dropped.
  const live: SanctionLite | null =
    sanctionRow || query?.sanctions.find((s) => !(hrDiscipline.VOID_SANCTION_STATUSES as readonly string[]).includes(s.status)) || null;
  const basis = sanctionRow?.basis || [];
  const stage: Stage | null = res.data
    ? hrDiscipline.caseStage({
        query: query || (sanctionRow?.hr_query_id ? { status: "CLOSED" } : null),
        sanction: live,
      })
    : null;

  async function act(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    try {
      await fn();
      toast.success(done);
      res.reload();
      onChanged();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  /** A decision taken in its own dialog: say so, and read the case again. */
  function decided(done: string) {
    toast.success(done);
    res.reload();
    onChanged();
  }

  async function drop(s: SanctionLite) {
    const note = await prompt({
      title: tr("Drop this warning?"),
      description: tr("The employee is not told and nothing goes on their file. The next lateness queries count from the beginning."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (hrDiscipline.sanctionDrop.safeParse({ note: v }).success ? null : tr("Say why, in a few words.")),
      confirmLabel: tr("Drop Warning"),
      cancelLabel: tr("Go Back"),
    });
    if (note === null) return;
    await act("drop", () => tenant(`/hr/sanctions/${s.hr_sanction_id}/drop`, { method: "POST", body: { note } }), tr("Warning dropped"));
  }

  async function approve(s: SanctionLite) {
    const ok = await confirm({
      title: tv("Approve this {{type}}?", { type: sanctionTypeLabel(s.type).toLowerCase() }),
      body:
        s.type === "DISMISSAL"
          ? tr("It goes on their file and they are told in My HR. Their employment ends with End Employment, on their page.")
          : sanctionApprovalEffect(s.effective_date),
      confirmLabel: tr("Approve"),
      cancelLabel: tr("Go Back"),
      destructive: s.type === "DISMISSAL",
    });
    if (ok) await act("approve", () => tenant(`/hr/sanctions/${s.hr_sanction_id}/approve`, { method: "POST", body: {} }), tr("Sanction approved"));
  }

  async function decline(s: SanctionLite) {
    const note = await prompt({
      title: tr("Decline this sanction?"),
      description: tr("HR is told, and the query opens again so a different decision can be taken."),
      label: tr("Reason"),
      multiline: true,
      validate: (v) => (v.trim() ? null : tr("Say why it is declined")),
      confirmLabel: tr("Decline Sanction"),
      cancelLabel: tr("Go Back"),
    });
    if (note === null) return;
    await act("decline", () => tenant(`/hr/sanctions/${s.hr_sanction_id}/reject`, { method: "POST", body: { note } }), tr("Sanction declined"));
  }

  async function lift(s: SanctionLite) {
    const ok = await confirm({
      title: tr("Lift this sanction now?"),
      body: tr("It ends today, cannot be put back in force, and the employee is told. It stays on their file as lifted."),
      confirmLabel: tr("Lift Sanction"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (ok) await act("lift", () => tenant(`/hr/sanctions/${s.hr_sanction_id}/lift`, { method: "POST", body: {} }), tr("Sanction lifted"));
  }

  const employeeName = (res.data?.employee_name as string | null | undefined) || tr("Employee");
  const employeeId = res.data?.employee_id;
  const decidable = !!query && query.status !== "CLOSED" && !live;
  /** The latest moment one of these queries can still be answered, if any can. */
  const answerUntil = (queries: { status: string; response?: string | null; due_at?: string | null }[]) =>
    queries
      .filter((x) => hrDiscipline.stillAnswerable(x))
      .map((x) => x.due_at as string)
      .sort()
      .pop() || null;
  const footer = res.data ? (
    <>
      {decidable && can("edit") && (
        <Button variant="outline" onClick={() => setAsking("close")} disabled={!!busy}>
          {tr("Close Without Sanction")}
        </Button>
      )}
      {decidable && query?.status === "OPEN" && can("edit") && (
        <Button variant="outline" onClick={() => setAsking("answer")} disabled={!!busy}>
          {tr("Record Their Answer")}
        </Button>
      )}
      {decidable && can("create") && (
        <Button
          onClick={() =>
            onSanction({
              employeeId: query!.employee_id,
              employeeName,
              queryId: query!.hr_query_id,
              reason: query!.subject,
              about: querySubject(query!.subject, query!.details),
              answered: !!query!.response,
              answerUntil: answerUntil([query!]),
            })
          }
          disabled={!!busy}
        >
          {tr("Sanction")}
        </Button>
      )}
      {sanctionRow?.status === "PROPOSED" && can("create") && (
        <>
          <Button variant="outline" onClick={() => drop(sanctionRow)} loading={busy === "drop"} disabled={!!busy}>
            {tr("Drop Warning")}
          </Button>
          <Button
            onClick={() =>
              onSanction({
                employeeId: sanctionRow.employee_id,
                employeeName,
                queryId: null,
                preparedId: sanctionRow.hr_sanction_id,
                reason: sanctionRow.reason,
                about: tr("Issue it as it is, change the words, or choose another sanction."),
                answered: basis.every((b) => !!b.response),
                answerUntil: answerUntil(basis),
              })
            }
            disabled={!!busy}
          >
            {tr("Review and Issue")}
          </Button>
        </>
      )}
      {live?.status === "ACTIVE" && live.type === "DISMISSAL" && canEmployees("edit") && employeeId && (
        <AccessLink
          to={endEmploymentPath(employeeId)}
          className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline"
        >
          {tr("End Employment")}
        </AccessLink>
      )}
      {live?.status === "PENDING_APPROVAL" && can("approve") && (
        <>
          <Button variant="outline" onClick={() => decline(live)} loading={busy === "decline"} disabled={!!busy}>
            {tr("Decline")}
          </Button>
          <Button onClick={() => approve(live)} loading={busy === "approve"} disabled={!!busy}>
            {tr("Approve")}
          </Button>
        </>
      )}
      {live?.status === "ACTIVE" && can("edit") && (
        <Button variant="outline" onClick={() => lift(live)} loading={busy === "lift"} disabled={!!busy}>
          {tr("Lift Sanction")}
        </Button>
      )}
    </>
  ) : undefined;

  // The query half, from either record.
  const q = query
    ? {
        subject: query.subject,
        body: query.body,
        severity: query.severity,
        response: query.response,
        responded_at: query.responded_at,
        due_at: query.due_at,
        created_at: query.created_at,
        by: query.issued_by_name,
        details: query.details,
        recordedBy: query.answer_recorded_by_name,
      }
    : sanctionRow?.hr_query_id
      ? {
          subject: sanctionRow.query_subject || "",
          body: sanctionRow.query_body || "",
          severity: null,
          response: sanctionRow.query_response,
          responded_at: sanctionRow.query_responded_at,
          due_at: null,
          created_at: null,
          by: null,
          details: null,
          recordedBy: null,
        }
      : null;
  const sanctions: SanctionLite[] = query ? query.sanctions : sanctionRow ? [sanctionRow] : [];

  return (
    <Modal
      open
      onClose={onClose}
      title={employeeName}
      placement="right"
      size="lg"
      headerRight={stage ? <Pill tone={STAGE_TONE[stage]}>{label(STAGE_LABEL, stage)}</Pill> : undefined}
      footer={footer}
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !res.data ? (
        <p className="text-sm text-muted-foreground">{tr("Loading…")}</p>
      ) : (
        <div className="space-y-6">
          {q && (
            <Block title={tr("Query")}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{querySubject(q.subject, q.details)}</span>
                {q.severity && <Pill tone={sevTone(q.severity)}>{label(SEVERITY_LABEL, q.severity)}</Pill>}
              </div>
              <QueryBody body={q.body} details={q.details} />
              {(q.created_at || q.due_at) && (
                <p className="num text-xs text-muted-foreground">
                  {q.created_at ? tv("Raised {{date}}", { date: dateFmt(q.created_at) }) : ""}
                  {q.by ? ` ${tv("by {{name}}", { name: q.by })}` : ""}
                  {q.due_at ? `. ${tv("Answer by {{date}}", { date: dateTimeFmt(q.due_at) })}` : ""}
                </p>
              )}
            </Block>
          )}
          {q && (
            <Block title={tr("Employee's Answer")}>
              {q.response ? (
                <div className="rounded-md border-l-2 border-primary bg-muted/40 px-3 py-2 text-sm">
                  <p className="whitespace-pre-line">{q.response}</p>
                  {q.responded_at && (
                    <p className="num mt-1 text-xs text-muted-foreground">
                      {q.recordedBy
                        ? tv("Given on {{date}}, written down by {{name}}", { date: dateFmt(q.responded_at), name: q.recordedBy })
                        : dateTimeFmt(q.responded_at)}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {stage === "OVERDUE"
                    ? tr("No answer, and the deadline has passed. You can decide now.")
                    : tr("No answer yet.")}
                </p>
              )}
            </Block>
          )}
          {sanctionRow?.status === "PROPOSED" && (
            <Callout tone="info">
              {tv("Praxis prepared this warning after {{n}} lateness queries in 3 months. The employee has not been told: issue it, change it or drop it.", { n: num(basis.length) })}
            </Callout>
          )}
          {basis.length > 0 && (
            <Block title={tr("Lateness Queries Behind It")}>
              <div className="space-y-3">
                {basis.map((b) => (
                  <div key={b.hr_query_id} className="space-y-2 rounded-lg border p-3">
                    <p className="text-sm font-semibold">{querySubject(b.subject, b.details)}</p>
                    {b.details && <LateDays week={b.details} />}
                    {b.response ? (
                      <p className="whitespace-pre-line border-l-2 border-primary pl-3 text-sm">{b.response}</p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {hrDiscipline.stillAnswerable(b)
                          ? tv("No answer yet. They have until {{date}}.", { date: dateTimeFmt(b.due_at) })
                          : tr("No answer was given.")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </Block>
          )}
          {sanctions.length > 0 && (
            <Block title={tr("Sanction")}>
              <div className="space-y-2">
                {sanctions.map((s) => (
                  <SanctionCard key={s.hr_sanction_id} s={s} />
                ))}
              </div>
            </Block>
          )}
          {query?.status === "CLOSED" && !live && (
            <Block title={tr("Outcome")}>
              <p className="text-sm">
                {tr("Closed with no sanction.")}
                {query.closed_at ? ` ${dateFmt(query.closed_at)}` : ""}
                {query.closed_by_name ? `, ${query.closed_by_name}` : ""}
              </p>
              {query.close_note && <p className="hint">{query.close_note}</p>}
            </Block>
          )}
          {query ? (
            <RecordDetails kind="hr_query" id={query.hr_query_id} readWith={query} />
          ) : (
            <RecordDetails kind="hr_sanction" id={sanctionRow?.hr_sanction_id} readWith={sanctionRow} />
          )}
        </div>
      )}
      {confirmNode}
      {promptNode}
      {asking === "close" && query && (
        <CloseQueryDialog
          queryId={query.hr_query_id}
          deduction={query.deduction}
          onClose={() => setAsking(null)}
          onDone={() => decided(tr("Query closed"))}
        />
      )}
      {asking === "answer" && query && (
        <RecordAnswerDialog
          queryId={query.hr_query_id}
          raisedOn={query.created_at}
          onClose={() => setAsking(null)}
          onDone={() => decided(tr("Answer recorded"))}
        />
      )}
    </Modal>
  );
}

/* ── The tab ──────────────────────────────────────────────────────────────── */

const VIEWS: { value: CaseView; label: string }[] = [
  { value: "open", label: "Open_state" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

export function DisciplinePage() {
  const can = useCan("MOD-71");
  const canEmployees = useCan("MOD-02");
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [view, setView] = React.useState<CaseView>("open");
  const [stage, setStage] = React.useState<Stage | null>(null);
  const [term, setTerm] = React.useState("");
  const [q, setQ] = React.useState("");
  React.useEffect(() => {
    const t = setTimeout(() => setQ(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);

  // What is open is read by what it waits for; the rest, the latest raised first.
  const byStage = view === "open" && !stage;
  const cases = useRegister<CaseRow>(
    "/hr/discipline",
    { view: stage ? "all" : view, stage: stage || undefined, q },
    { opensBy: byStage ? "" : "-created_at", opensAs: byStage ? tr("By Stage") : undefined, pageSize: 25, bringForward: false },
  );
  // `fresh`: an employee's answer arrives from My HR, so a cached count would
  // still say "Awaiting Answer" when HR comes back to the tab.
  const summary = useResource<Summary>(() => tenant("/hr/discipline/summary"), [], { fresh: true });
  const [creating, setCreating] = React.useState(false);
  const [sanctioning, setSanctioning] = React.useState<{ from: SanctionFrom | null } | null>(null);
  // Bumped after a decision, so an open case re-reads what it now shows.
  const [caseVersion, setCaseVersion] = React.useState(0);

  // The open case lives in the URL, so a bell, a bookmark or Back lands on it.
  const openQuery = params.get("query");
  const openSanction = params.get("sanction");
  const openCase = (kind: "query" | "sanction", id: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.delete("query");
      n.delete("sanction");
      n.set(kind, id);
      return n;
    });
  const closeCase = () =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.delete("query");
      n.delete("sanction");
      return n;
    });
  const refresh = () => {
    cases.reload();
    summary.reload();
  };

  const s = summary.data;
  const tile = (key: Stage, tone: "warn" | "bad" | "info" | "accent") => (
    <KpiTile
      label={tr(STAGE_LABEL[key])}
      value={s ? num(s[key] || 0) : "…"}
      tone={tone}
      onClick={() => setStage((cur) => (cur === key ? null : key))}
      ariaLabel={tv("Show cases: {{stage}}", { stage: tr(STAGE_LABEL[key]) })}
    />
  );

  const columns: Column<CaseRow>[] = [
    {
      key: "employee_name",
      label: tr("Employee"),
      render: (r) => <span className="font-medium">{r.employee_name || tr("Unknown")}</span>,
    },
    {
      key: "title",
      label: tr("Case"),
      render: (r) => (
        <span className="block max-w-md">
          <span className="block truncate">{r.title}</span>
          <span className="micro">
            {r.kind === "QUERY" ? tr("Query") : tr("Sanction")}
            {r.sanction_type ? `: ${sanctionTypeLabel(r.sanction_type)}` : ""}
            {r.sanction_status === "PROPOSED" || r.sanction_status === "DROPPED" ? `, ${sanctionStatusLabel(r.sanction_status).toLowerCase()}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "stage",
      label: tr("Stage"),
      render: (r) => <Pill tone={STAGE_TONE[r.stage]}>{label(STAGE_LABEL, r.stage)}</Pill>,
    },
    {
      key: "due_at",
      label: tr("Answer By"),
      sort: "due_at",
      sortAs: "due",
      render: (r) => <span className="num">{r.due_at && r.kind === "QUERY" ? dateTimeFmt(r.due_at) : ""}</span>,
    },
    {
      key: "created_at",
      label: tr("Raised"),
      sort: "created_at",
      render: (r) => <span className="num">{dateFmt(r.created_at)}</span>,
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Discipline")}
        description={tr("Raise a query, read the employee's answer, then sanction or close it, in one place. Suspensions and dismissals wait for the CEO's approval.")}
        action={
          can("create") && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setSanctioning({ from: null })}>
                {tr("Record Sanction")}
              </Button>
              <Button onClick={() => setCreating(true)}>{tr("New Query")}</Button>
            </div>
          )
        }
      />
      <HubTabs />
      <KpiRow>
        {tile("TO_DECIDE", "warn")}
        {tile("OVERDUE", "bad")}
        {tile("AWAITING_APPROVAL", "warn")}
        {tile("AWAITING_ANSWER", "info")}
      </KpiRow>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          label={tr("Show")}
          value={stage ? "all" : view}
          options={VIEWS.map((v) => ({ value: v.value, label: tr(v.label) }))}
          onChange={(v) => {
            setStage(null);
            setView(v);
          }}
        />
        {stage && (
          <Button size="sm" variant="ghost" onClick={() => setStage(null)}>
            {tv("Showing {{stage}}: show all", { stage: tr(STAGE_LABEL[stage]) })}
          </Button>
        )}
        <Input
          className="ml-auto w-full sm:w-72"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search employee or subject")}
          aria-label={tr("Search employee or subject")}
        />
      </div>
      <DataList
        {...cases.table}
        columns={columns}
        rowKey={(r) => `${r.kind}:${r.case_id}`}
        onRowClick={(r) =>
          r.kind === "QUERY" ? openCase("query", r.case_id) : openCase("sanction", r.case_id)
        }
        empty={{ title: view === "open" && !stage && !q ? tr("Nothing open") : tr("No cases match") }}
      />

      {creating && (
        <NewQueryDialog
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            toast.success(tr("Query sent"));
            refresh();
            openCase("query", id);
          }}
        />
      )}
      {(openQuery || openSanction) && (
        <CaseDialog
          key={`${openQuery || openSanction}:${caseVersion}`}
          kind={openQuery ? "query" : "sanction"}
          id={(openQuery || openSanction) as string}
          onClose={closeCase}
          onChanged={refresh}
          onSanction={(from) => setSanctioning({ from })}
        />
      )}
      {sanctioning && (
        <SanctionDialog
          from={sanctioning.from}
          onClose={() => setSanctioning(null)}
          onSaved={(row) => {
            setSanctioning(null);
            toast.success(tr("Sanction recorded"));
            refresh();
            setCaseVersion((v) => v + 1);
            // A dismissal is only half done here: the last day, the login and
            // the contract are End Employment, on the person's page (TIM-16).
            if (row.type === "DISMISSAL" && row.status === "ACTIVE" && canEmployees("edit")) {
              navigate(endEmploymentPath(row.employee_id));
              return;
            }
            // Back to the case it followed, now showing the decision; a
            // sanction on its own opens as its own case.
            if (sanctioning.from?.queryId) openCase("query", sanctioning.from.queryId);
            else openCase("sanction", row.hr_sanction_id);
          }}
        />
      )}
    </section>
  );
}
