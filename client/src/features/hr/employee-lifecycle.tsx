/**
 * The first day and the last one, on the employee page (Empower QA PEO-02,
 * PEO-28; owner decisions 1 and 2, 22/12/2026).
 *
 *   EmployeeLifecycleActions   the header's buttons, by where the person
 *                              stands: Suspend and End Employment, Activate,
 *                              Reactivate, Bring Back. Each says what it stops
 *                              or starts before it does it.
 *   EndEmploymentDialog        the last working day, why, and two ticked boxes:
 *                              close the login, end the contract
 *   DepartureNote              what the record says about the days ahead: starts
 *                              on, leaving on, left on
 *
 * ── THE LINK ────────────────────────────────────────────────────────────────
 *
 * `/hr/employees?focus=<id>&end=employment&reason=DISMISSAL` opens the dialog on
 * that person with that reason. Discipline's Dismissal uses it, so a dismissal
 * is recorded in the same step as any other departure and never by a second
 * path. The two parameters are cleared once read: the browser's back button
 * must not reopen a dialog that was answered.
 *
 * The server decides "now" or "later" by the company's day (`today` in the
 * preview), not by this browser's clock.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { employeeLeaving } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { dateDmy } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { ApiError, type FieldErrors } from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import * as api from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Textarea } from "@/components/ui/textarea";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { KIND_LABEL } from "./contract-vocab";
import { leavingReason } from "./employee-form-model";

const day = (v?: string | null) => (v ? String(v).slice(0, 10) : "");

/* ── the dialog ───────────────────────────────────────────────────────────── */

export function EndEmploymentDialog({
  employee,
  reason: asked,
  onClose,
  onDone,
}: {
  employee: api.Employee;
  /** The reason a link asked for; one the list does not know is ignored. */
  reason?: string | null;
  onClose: () => void;
  onDone: (e: api.Employee) => void;
}) {
  const eid = employee.employee_id;
  const name = employee.full_name || "";
  const toast = useToast();
  const preview = useResource(() => api.getLeavingPreview(eid), [eid], { fresh: true });
  const p = preview.data;

  const [lastDay, setLastDay] = React.useState(day(employee.terminated_on));
  const [reason, setReason] = React.useState<employeeLeaving.LeavingReason | "">(
    employeeLeaving.isLeavingReason(asked) ? asked : employeeLeaving.isLeavingReason(employee.termination_reason) ? employee.termination_reason : "",
  );
  const [note, setNote] = React.useState(employee.termination_note || "");
  // Ticked unless somebody already chose otherwise for this departure.
  const recorded = !!employee.terminated_on;
  const [closeLogin, setCloseLogin] = React.useState(recorded ? employee.leaving_close_login !== false : true);
  const [endContract, setEndContract] = React.useState(recorded ? employee.leaving_end_contract !== false : true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fields, setFields] = React.useState<FieldErrors>({});
  const said = (k: string) => (Array.isArray(fields[k]) ? fields[k][0] : fields[k]) as string | undefined;

  // The last day opens on today, the company's.
  const today = p?.today;
  React.useEffect(() => {
    if (today) setLastDay((d) => d || today);
  }, [today]);

  const later = !!(today && lastDay && lastDay > today);
  const left = employee.status === "TERMINATED";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFields({});
    const missing: FieldErrors = {};
    if (!lastDay) missing.last_day = [tr("Give the last working day.")];
    if (!reason) missing.reason = [tr("Choose why they are leaving.")];
    if (!reason || Object.keys(missing).length) {
      setFields(missing);
      return;
    }
    setBusy(true);
    try {
      const out = await api.endEmployment(eid, {
        last_day: lastDay,
        reason,
        note: note.trim() || null,
        close_login: closeLogin,
        end_contract: endContract,
      });
      toast.success(
        out.when === "scheduled"
          ? tv("{{name}} is leaving on {{date}}", { name, date: dateDmy(lastDay) })
          : tv("{{name}} left on {{date}}", { name, date: dateDmy(lastDay) }),
      );
      onDone(out.employee);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields && Object.keys(err.fields).length) setFields(err.fields);
      setError(errMsg(err));
      setBusy(false);
    }
  }

  const contracts = p?.contracts ?? [];
  const logins = p?.logins ?? [];
  const reports = p?.reports ?? [];
  const heads = p?.heads ?? [];

  return (
    <Modal open title={left ? tr("Change the Departure") : tr("End Employment")} description={name} onClose={onClose}>
      {preview.error ? (
        <ErrorState message={preview.error} />
      ) : !p ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : p.is_self ? (
        <Callout tone="warn" title={tr("This is your own record")}>
          <span className="mt-0.5 block">{tr("Ask a colleague in HR to end your employment.")}</span>
        </Callout>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Last Working Day")} required error={said("last_day")}>
              <DateField value={lastDay} onChange={setLastDay} />
            </Field>
            <Field label={tr("Reason")} required error={said("reason")}>
              <Select value={reason} onChange={(e) => setReason(employeeLeaving.isLeavingReason(e.target.value) ? e.target.value : "")}>
                <option value="">{tr("Choose a reason")}</option>
                {employeeLeaving.LEAVING_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {tr(r.label)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={tr("Note")} about={tr("Kept on the staff file for HR. The person does not see it.")}>
            <Textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          {logins.length > 0 && (
            <Checkbox
              checked={closeLogin}
              onCheckedChange={setCloseLogin}
              label={tr("Close their login")}
              hint={logins.map((l) => l.email || l.username).filter(Boolean).join(", ")}
            />
          )}
          {!p.logins_here && (
            <p className="text-sm text-muted-foreground">{tr("Logins are always live, so none is closed from Test mode.")}</p>
          )}
          {contracts.length > 0 && (
            <Checkbox
              checked={endContract}
              onCheckedChange={setEndContract}
              label={contracts.length === 1 ? tr("End their contract") : tv("End their {{n}} contracts", { n: contracts.length })}
              hint={contracts
                .map((c) => [tr(KIND_LABEL[c.kind || ""] || "Contract"), c.doc_number].filter(Boolean).join(" "))
                .join(", ")}
            />
          )}

          <Callout tone="info" title={later ? tv("They work until {{date}}", { date: dateDmy(lastDay) }) : tr("They leave now")}>
            <span className="mt-0.5 block">
              {later
                ? (logins.length > 0 && closeLogin) || (contracts.length > 0 && endContract)
                  ? tr("Nothing changes before then. The next morning Praxis marks them as left and does what is ticked above. Pay runs up to and including that day.")
                  : tr("Nothing changes before then. The next morning Praxis marks them as left. Pay runs up to and including that day.")
                : tv("Pay runs up to and including {{date}}. Leave, attendance and reminders stop, and they come off the organisation chart. Their record and history stay.", { date: dateDmy(lastDay) })}
            </span>
          </Callout>
          {(reports.length > 0 || heads.length > 0) && (
            <Callout tone="warn" title={tr("Somebody takes over from them")}>
              {reports.length > 0 && (
                <span className="mt-0.5 block">
                  {tv("Report to them: {{names}}.", { names: reports.map((r) => r.full_name).join(", ") })}
                </span>
              )}
              {heads.length > 0 && (
                <span className="mt-0.5 block">{tv("They head: {{names}}.", { names: heads.map((h) => h.name).join(", ") })}</span>
              )}
              <AccessLink to="/hr/organisation" className="mt-1 inline-block text-primary-ink underline-offset-2 hover:underline">
                {tr("Open Organisation")}
              </AccessLink>
            </Callout>
          )}
          {error && <ErrorState message={error} />}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button type="submit" variant={later ? "default" : "destructive"} loading={busy}>
              {left ? tr("Save Changes") : later ? tr("Record Last Day") : tr("End Employment")}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/* ── the header's buttons ─────────────────────────────────────────────────── */

export function EmployeeLifecycleActions({
  employee,
  onChanged,
  onError,
}: {
  employee: api.Employee;
  /** The record as the server now has it. */
  onChanged: (e: api.Employee) => void;
  onError: (message: string | null) => void;
}) {
  const eid = employee.employee_id;
  const name = employee.full_name || "";
  const status = employee.status || (employee.is_active === false ? "SUSPENDED" : "ACTIVE");
  const can = useCan("MOD-02");
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const [ending, setEnding] = React.useState<{ reason: string | null } | null>(null);

  // ?end=employment&reason=… opens the dialog once, then leaves the URL.
  const [params, setParams] = useSearchParams();
  const asked = params.get("end") === "employment";
  const askedReason = params.get("reason");
  React.useEffect(() => {
    if (!asked) return;
    setEnding({ reason: askedReason });
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("end");
        next.delete("reason");
        return next;
      },
      { replace: true },
    );
  }, [asked, askedReason, setParams]);

  async function move(active: boolean, question: Parameters<typeof confirm>[0]) {
    if (!(await confirm(question))) return;
    setBusy(true);
    onError(null);
    try {
      onChanged(await api.setEmployeeActive(eid, active));
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const start = day(employee.hired_on);
  const suspend = () =>
    move(false, {
      title: tv("Suspend {{name}}?", { name }),
      body: tr("From today they are not paid, earn no leave and are off attendance, until you reactivate them. The days they worked before today are still paid. Their login keeps working."),
      confirmLabel: tr("Suspend"),
      destructive: true,
    });
  const activate = () =>
    move(true, {
      title: tv("Make {{name}} active now?", { name }),
      body: start
        ? tv("They become Active by themselves on {{date}}. Active now, they earn leave and are on attendance from today. Pay still starts on {{date}}.", { date: dateDmy(start) })
        : tr("No start date is on file, so pay would count the whole month. With a start date they become Active by themselves on that day."),
      confirmLabel: tr("Activate"),
      cancelLabel: tr("Not Yet"),
    });
  const reactivate = () =>
    move(true, {
      title: tv("Reactivate {{name}}?", { name }),
      body: tr("From today they are paid, earn leave and are on attendance again. The days they were suspended stay unpaid."),
      confirmLabel: tr("Reactivate"),
    });
  const bringBack = () =>
    move(true, {
      title: tv("Bring {{name}} back?", { name }),
      body: tr("Use this when the departure was a mistake, or they come back to work. They are Active again and the last day is cleared. Their login stays closed and their contract stays ended: reopen the login in Users, and prepare a new contract."),
      confirmLabel: tr("Bring Back"),
    });

  return (
    <>
      {status === "ACTIVE" && can("edit") && (
        <Button size="sm" variant="outline" loading={busy} onClick={() => void suspend()}>
          {tr("Suspend")}
        </Button>
      )}
      {status === "PENDING" && can("edit") && (
        <Button size="sm" variant="outline" loading={busy} onClick={() => void activate()}>
          {tr("Activate")}
        </Button>
      )}
      {status === "SUSPENDED" && can("edit") && (
        <Button size="sm" loading={busy} onClick={() => void reactivate()}>
          {tr("Reactivate")}
        </Button>
      )}
      {status === "TERMINATED" && can("edit") && (
        <Button size="sm" variant="outline" loading={busy} onClick={() => void bringBack()}>
          {tr("Bring Back")}
        </Button>
      )}
      {status !== "TERMINATED" && can("edit") && (
        <Button size="sm" variant="outline" onClick={() => setEnding({ reason: null })}>
          {tr("End Employment")}
        </Button>
      )}
      {ending && (
        <EndEmploymentDialog employee={employee} reason={ending.reason} onClose={() => setEnding(null)} onDone={onChanged} />
      )}
      {confirmDialog}
    </>
  );
}

/* ── what the record says about the days ahead ────────────────────────────── */

export function DepartureNote({
  employee,
  canEdit,
  onChanged,
  onError,
}: {
  employee: api.Employee;
  canEdit: boolean;
  onChanged: (e: api.Employee) => void;
  onError: (message: string | null) => void;
}) {
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const last = day(employee.terminated_on);
  const reason = leavingReason(employee.termination_reason);
  const inTest = tokenStore.getEnv() !== "live";
  // What there is to close and to end: a person with no login and no running
  // contract is not promised that Praxis closes the one and ends the other.
  const ahead = canEdit && !!last && employee.status !== "TERMINATED";
  const eid = employee.employee_id;
  const preview = useResource(() => (ahead ? api.getLeavingPreview(eid) : Promise.resolve(null)), [ahead, eid]);
  const hasLogin = !preview.data || preview.data.logins.length > 0;
  const hasContract = !preview.data || preview.data.contracts.length > 0;

  async function stay() {
    const ok = await confirm({
      title: tv("{{name}} is staying?", { name: employee.full_name || "" }),
      body: tv("The last day, {{date}}, is cleared and nothing happens on it.", { date: dateDmy(last) }),
      confirmLabel: tr("They Are Staying"),
      cancelLabel: tr("Keep the Last Day"),
    });
    if (!ok) return;
    setBusy(true);
    onError(null);
    try {
      onChanged(await api.cancelEndEmployment(employee.employee_id));
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const change = canEdit && (
    <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
      {tr("Change")}
    </Button>
  );

  let body: React.ReactNode = null;
  if (employee.status === "TERMINATED") {
    if (last) {
      body = (
        <Callout tone="info" title={tv("Left on {{date}}", { date: dateDmy(last) })}>
          <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
            <span>{[reason, employee.termination_note].filter(Boolean).join(". ") || tr("No reason was recorded.")}</span>
            {change}
          </div>
        </Callout>
      );
    }
  } else if (last) {
    const does = [
      employee.leaving_close_login && !inTest && hasLogin ? tr("closes their login") : null,
      employee.leaving_end_contract && hasContract ? tr("ends their contract") : null,
    ].filter(Boolean);
    body = (
      <Callout tone="warn" title={tv("Leaving on {{date}}", { date: dateDmy(last) })}>
        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
          <span>
            {reason && <>{reason}. </>}
            {does.length > 0
              ? tv("The next morning Praxis marks them as left, {{what}}.", { what: does.join(tr(" and ")) })
              : tr("The next morning Praxis marks them as left.")}
          </span>
          <span className="flex flex-wrap gap-2">
            {canEdit && (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void stay()}>
                {tr("They Are Staying")}
              </Button>
            )}
            {change}
          </span>
        </div>
      </Callout>
    );
  } else if (employee.status === "PENDING") {
    const start = day(employee.hired_on);
    body = start ? (
      <Callout tone="info" title={tv("Starts on {{date}}", { date: dateDmy(start) })}>
        <span className="mt-0.5 block">{tr("They become Active by themselves on that day. Their contract can be prepared, sent and signed before it.")}</span>
      </Callout>
    ) : (
      <Callout tone="warn" title={tr("No start date yet")}>
        <span className="mt-0.5 block">{tr("They stay Pending, with no pay, leave or attendance, until the start date is filled in.")}</span>
      </Callout>
    );
  }
  if (!body) return null;
  return (
    <div className="mt-3">
      {body}
      {editing && <EndEmploymentDialog employee={employee} onClose={() => setEditing(false)} onDone={onChanged} />}
      {confirmDialog}
    </div>
  );
}
