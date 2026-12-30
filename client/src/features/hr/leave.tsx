/**
 * Leave & Allowances: the queue leave and missions are decided from.
 *
 * ── WHO DECIDES, AND WHERE ─────────────────────────────────────────────────
 *
 * A company with an approval chain on leave (line manager, then the CEO, is the
 * standard one) decides each step in turn. This screen used to offer Approve
 * and Reject on every waiting row regardless, and both were refused. The server
 * now says, per row, whose step it is and whether that is the reader: they act
 * on their own step from here, and everybody else reads "Waiting for" with the
 * name. With no chain on, HR decides here as before (TIM-01).
 *
 * ── WHAT IS ON THE ROW ─────────────────────────────────────────────────────
 *
 * DAYS is what the request costs, in that person's own working days. BALANCE is
 * what they have for that type in the YEAR OF THE LEAVE, sent with the row; it
 * is blank for a type with no set number of days, because unpaid leave has no
 * balance to run out of. The row opens the request: reason, document and the
 * decision. `?request=<id>` brings one request to the top and marks it,
 * whatever its status: that is where an alert about it lands.
 */
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useRegister } from "@/lib/use-register";
import { useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { EmployeeChoice, type PickedEmployee } from "./payroll-deductions";
import { cn } from "@/lib/cn";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { useNavigate, useSearchParams } from "react-router-dom";
import { tokenStore } from "@/lib/token-store";
import { PageSettingsButton } from "@/components/page-settings-button";
import { LeaveEvidenceField } from "./leave-evidence";
import { useLeaveEvidence } from "./use-leave-evidence";
import { LeaveCost } from "./leave-cost";
import { LeaveRequestDialog } from "./leave-request-dialog";
import { CancelLeaveDialog } from "./leave-cancel";
import { useLeaveDecision, type LeaveVerdict } from "./use-leave-decision";
import {
  isLeave,
  isShort,
  leaveKindLabel,
  leaveKindTone,
  leavePhase,
  leaveStatusLabel,
  leaveStatusTone,
  periodText,
  waitingText,
} from "./leave-model";

const shell = pageShell.wide;

const num = (v: unknown) => (v == null ? 0 : Number(v));

function NewRequestForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  /* Who the request is for is a SEARCH, not a dropdown of the roster: the
     dropdown was built from the first fifty employees, so the fifty-first could
     not be given leave. */
  const [employee, setEmployee] = React.useState<PickedEmployee | null>(null);
  const types = useResource(() => api.leaveTypes(), []);
  const [f, setF] = React.useState({
    employee_id: "",
    kind: "leave",
    leave_type_id: "",
    starts_on: "",
    ends_on: "",
    reason: "",
  });
  const [halfStart, setHalfStart] = React.useState(false);
  const [halfEnd, setHalfEnd] = React.useState(false);
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  React.useEffect(() => setF((s) => ({ ...s, employee_id: employee?.employee_id || "" })), [employee]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const wantsLeave = f.kind === "leave";

  // Default to the first type offered (ANNUAL is seeded first) rather than
  // leaving it blank — the server falls back to ANNUAL anyway, and a blank
  // select makes the balance hint below look broken.
  // Memoised: `types.data || []` mints a fresh array on every render, which
  // would re-run the defaulting effect below forever.
  const typeRows = React.useMemo(() => types.data || [], [types.data]);
  React.useEffect(() => {
    if (!f.leave_type_id && typeRows.length) set("leave_type_id", typeRows[0].leave_type_id);
  }, [typeRows, f.leave_type_id]);

  const chosenType = typeRows.find((t) => t.leave_type_id === f.leave_type_id);
  const evidence = useLeaveEvidence(f.employee_id || null);
  const needsDocument = wantsLeave && Boolean(chosenType?.requires_document);
  const backwards = Boolean(f.starts_on && f.ends_on && f.ends_on < f.starts_on);
  const complete = Boolean(f.employee_id && f.starts_on && f.ends_on) && !backwards;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The document goes first, so the request can carry its id (APR-03).
      const documentId = needsDocument ? await evidence.send() : null;
      await api.createLeave({
        document_vault_id: documentId || undefined,
        employee_id: f.employee_id,
        kind: f.kind,
        leave_type_id: wantsLeave && f.leave_type_id ? f.leave_type_id : undefined,
        starts_on: f.starts_on || undefined,
        ends_on: f.ends_on || undefined,
        half_day_start: wantsLeave && halfStart ? true : undefined,
        half_day_end: wantsLeave && halfEnd ? true : undefined,
        reason: f.reason || undefined,
      });
      onSaved();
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
      title={tr("New Request")}
      description={tr("Record leave or a mission for somebody. It is approved like any request.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <EmployeeChoice id="leave-employee" value={employee} onChange={setEmployee} />
          <Field label={tr("Request")} required>
            <Select
              value={f.kind}
              onChange={(e) => set("kind", e.target.value)}
            >
              <option value="leave">{tr("Leave")}</option>
              <option value="mission">{tr("Mission")}</option>
            </Select>
          </Field>
          {wantsLeave && (
            <Field
              label={tr("Leave Type")}
              required
              className="sm:col-span-2"
            >
              <Select
                value={f.leave_type_id}
                onChange={(e) => set("leave_type_id", e.target.value)}
              >
                {typeRows.map((t) => (
                  <option key={t.leave_type_id} value={t.leave_type_id}>
                    {tr(t.name)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={tr("From")} required>
            <DateField required value={f.starts_on} onChange={(iso) => set("starts_on", iso)} />
          </Field>
          <Field
            label={tr("To")}
            required
            error={
              backwards
                ? wantsLeave
                  ? tr("The leave ends before it starts.")
                  : tr("The mission ends before it starts.")
                : undefined
            }
          >
            <DateField required min={f.starts_on || undefined} value={f.ends_on} onChange={(iso) => set("ends_on", iso)} />
          </Field>
          {wantsLeave && (
            <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
              {/* The common real request is "from Wednesday afternoon until
                  Monday morning"; rounding both ends up costs the employee a
                  day they never took. */}
              <Checkbox
                checked={halfStart}
                onCheckedChange={(v) => setHalfStart(v === true)}
                label={tr("First day is a half day")}
              />
              <Checkbox
                checked={halfEnd}
                onCheckedChange={(v) => setHalfEnd(v === true)}
                label={tr("Last day is a half day")}
              />
            </div>
          )}
          {wantsLeave && (
            <div className="sm:col-span-2">
              <LeaveCost
                ready={Boolean(f.employee_id && f.leave_type_id)}
                ask={{
                  employee_id: f.employee_id,
                  leave_type_id: f.leave_type_id,
                  starts_on: f.starts_on || undefined,
                  ends_on: f.ends_on || undefined,
                  half_day_start: halfStart,
                  half_day_end: halfEnd,
                }}
              />
            </div>
          )}
          {needsDocument && chosenType && <LeaveEvidenceField upload={evidence.upload} typeName={chosenType.name} />}
          <Field label={tr("Reason")} className="sm:col-span-2">
            <Textarea
              rows={2}
              maxLength={2000}
              value={f.reason}
              onChange={(e) => set("reason", e.target.value)}
              placeholder={tr("Optional. Helps whoever decides this.")}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!complete || busy || (needsDocument && !evidence.picked)}
          >
            {tr("Submit Request")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function LeavePage() {
  const can = useCan("MOD-15");
  const navigate = useNavigate();
  const [pendingOnly, setPendingOnly] = React.useState(true);
  /* A page at a time, searched on the server. The list used to be the newest
     fifty, silently. Advances have had their own tab since 0698 and appeared
     here as well, decided differently in each place (a date range and a day
     count here, an amount and a recovery schedule there), so they are excluded
     SERVER-side: dropping them in the browser would show fewer rows than a
     page and present that as all of them. */
  const [term, setTerm] = React.useState("");
  const search = useDebounced(term.trim(), 300);
  const q = useRegister<api.LeaveRequest>(
    "/leave",
    { q: search, status: pendingOnly ? "REQUESTED" : undefined, exclude_kind: "salary_advance" },
    { opensBy: "-starts_on", pageSize: PAGE_SIZE, bringForward: false },
  );
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [opened, setOpened] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState<api.LeaveRequest | null>(null);
  const [decideOn, decideDialogs] = useLeaveDecision();

  /* An alert about one request lands here as `?request=<id>`: that request goes
     to the top and is marked, whatever its status and whatever page it is on.
     The parameter is then dropped, so a reload or Back does not bring it up
     again. */
  const [params, setParams] = useSearchParams();
  const linked = params.get("request");
  const [pinned, setPinned] = React.useState<api.LeaveRequest | null>(null);
  React.useEffect(() => {
    if (!linked) return;
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete("request");
        return n;
      },
      { replace: true },
    );
    api
      .getLeave(linked)
      .then((r) => setPinned(r))
      .catch((e: unknown) => setError(errMsg(e)));
  }, [linked, setParams]);
  const rows = React.useMemo(() => {
    if (!q.rows || !pinned) return q.rows;
    return [pinned, ...q.rows.filter((r) => r.leave_request_id !== pinned.leave_request_id)];
  }, [q.rows, pinned]);
  // Another page, or another order, is another list: the request goes back to its place.
  const goTo = (n: number) => {
    setPinned(null);
    q.pagination.onPageChange(n);
  };
  const sortBy = (order: string) => {
    setPinned(null);
    q.order.onChange(order);
  };
  const listRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (pinned) listRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [pinned]);
  const { reload } = q;
  const refresh = React.useCallback(() => {
    reload();
    // The marked request is read on its own, so it is refreshed on its own.
    if (pinned) void api.getLeave(pinned.leave_request_id).then(setPinned, () => setPinned(null));
  }, [reload, pinned]);

  async function decide(r: api.LeaveRequest, verdict: LeaveVerdict) {
    setBusy(r.leave_request_id + verdict);
    setError(null);
    try {
      if (await decideOn(r, verdict)) refresh();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** What this reader can do to this row. The row itself opens the request, so
   *  the buttons keep their click to themselves. */
  function actions(r: api.LeaveRequest) {
    const id = r.leave_request_id;
    if (r.status === "REQUESTED") {
      // The server says whose step it is; without an answer, HR's own right does.
      if (r.approval ? r.approval.can_act : can("approve")) {
        return (
          <span role="presentation" className="flex gap-2" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="outline" disabled={busy !== null} loading={busy === id + "reject"} onClick={() => void decide(r, "reject")}>
              {tr("Reject")}
            </Button>
            <Button size="sm" disabled={busy !== null} loading={busy === id + "approve"} onClick={() => void decide(r, "approve")}>
              {r.approval?.action === "validate" ? tr("Validate") : tr("Approve")}
            </Button>
          </span>
        );
      }
      if (!r.approval?.on_chain) return null;
      return (
        <AccessLink
          to={`/approvals?focus=${r.approval.approval_task_id}`}
          className="text-xs font-medium text-primary-ink hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {tr("Open in Approvals")}
        </AccessLink>
      );
    }
    // Cancel is `edit` on MOD-15 (POST /leave/:id/cancel).
    if (r.status === "APPROVED" && can("edit")) {
      return (
        <span role="presentation" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setStopping(r)}>
            {leavePhase(r) === "running" ? tr("End Early") : tr("Cancel")}
          </Button>
        </span>
      );
    }
    return null;
  }

  const cols: Column<api.LeaveRequest>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.employee_name || r.employee_id?.slice(0, 8) || ""}
        </span>
      ),
    },
    {
      key: "kind",
      label: tr("Type"),
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill tone={leaveKindTone(r.kind)}>{leaveKindLabel(r.kind)}</Pill>
          {isLeave(r) && r.leave_type_name && (
            <span className="text-xs text-muted-foreground">{tr(r.leave_type_name)}</span>
          )}
        </div>
      ),
    },
    {
      key: "period",
      label: tr("Period"),
      sort: "starts_on",
      render: (r) => <span className="num text-muted-foreground">{periodText(r.starts_on, r.ends_on)}</span>,
    },
    {
      key: "days",
      label: tr("Days"),
      className: "num text-right",
      // What the request COSTS. Working days with weekends and public holidays
      // already excluded — frozen when the request was raised, so a later
      // change to the holiday calendar cannot re-price an approved booking.
      render: (r) =>
        isLeave(r) && num(r.days) > 0 ? (
          <span className="num text-foreground">
            {num(r.days)}
            {(r.half_day_start || r.half_day_end) && (
              <span className="ml-1 text-xs text-muted-foreground">½</span>
            )}
          </span>
        ) : (
          ""
        ),
    },
    {
      key: "balance",
      label: tr("Balance"),
      className: "num text-right",
      // What they HAVE, for that type, in the year of the leave. Blank for a type
      // with no set number of days (TIM-43) and once the request is decided.
      render: (r) => {
        const has = r.standing;
        if (!has?.limited || has.available === null) return null;
        const short = isShort(has);
        return (
          <span
            className={cn("num", short ? "font-semibold text-destructive" : "text-muted-foreground")}
            title={
              short
                ? tr("Approving this would overdraw the balance, so it will be refused.")
                : has.projected
                  ? tv("What will have been earned for {{year}} by the first day", { year: has.year })
                  : undefined
            }
          >
            {has.available}
          </span>
        );
      },
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const why = r.status === "CANCELLED" ? r.cancel_note : r.status === "REJECTED" ? r.decision_note : null;
        const waiting = r.status === "REQUESTED" ? waitingText(r.approval) : null;
        return (
          <div className="flex flex-col items-start gap-1">
            <Pill tone={leaveStatusTone(r.status)}>{leaveStatusLabel(r.status)}</Pill>
            {why && (
              // @prose:keep the note is the record of why, not help text
              <span className="max-w-[16rem] truncate text-xs text-muted-foreground" title={why}>
                {why}
              </span>
            )}
            {waiting && !r.approval?.can_act && <span className="text-xs text-muted-foreground">{waiting}</span>}
          </div>
        );
      },
    },
    // No column at all when the reader can do nothing to any row in view.
    ...((rows || []).some((r) => actions(r) !== null)
      ? [{ key: "_a", label: "", render: (r: api.LeaveRequest) => <span className="flex justify-end">{actions(r)}</span> }]
      : []),
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="People & HR" to="/hr" />}
        title={tr("Leave & Allowances")}
        description={tr("Decide leave and mission requests, and see who is away.")}
        action={
          (can("edit") || can("create")) && (
            <div className="flex flex-wrap gap-2">
              {/* Leave Settings changes what every balance is measured against:
                  `edit` on MOD-15, the grant its writes take (15450). */}
              {can("edit") && (
                <PageSettingsButton label={tr("Leave Settings")} onClick={() => navigate("/hr/leave/settings")} />
              )}
              {can("create") && <Button onClick={() => setCreating(true)}>{tr("New Request")}</Button>}
            </div>
          )
        }
      />
      <HubTabs />
      {tokenStore.getEnv() !== "live" && (
        <Callout tone="info" className="mb-4">
          {tr("You are in TEST. Attendance always shows LIVE, so leave approved here does not appear there.")}
        </Callout>
      )}
      <div className="mb-4 inline-flex rounded-lg border p-0.5 text-sm">
        {[
          { k: true, l: tr("Pending") },
          { k: false, l: tr("All") },
        ].map((t) => (
          <button
            key={t.l}
            type="button"
            aria-pressed={pendingOnly === t.k}
            onClick={() => {
              setPinned(null);
              setPendingOnly(t.k);
            }}
            className={cn(
              "rounded-md px-3 py-1.5 transition-colors",
              pendingOnly === t.k
                ? "bg-accent font-semibold text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.l}
          </button>
        ))}
      </div>
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}
      <div className="mb-3">
        <Input
          className="max-w-xs"
          value={term}
          onChange={(e) => {
            setPinned(null);
            setTerm(e.target.value);
          }}
          placeholder={tr("Search requests")}
          aria-label={tr("Search requests")}
        />
      </div>
      <div ref={listRef}>
        <DataList
          {...q.table}
          pagination={{ ...q.pagination, onPageChange: goTo }}
          order={{ ...q.order, onChange: sortBy }}
          columns={cols}
          rows={rows}
          rowKey={(r) => r.leave_request_id}
          onRowClick={(r) => setOpened(r.leave_request_id)}
          highlightRowKey={pinned?.leave_request_id}
          empty={{
            title: search ? tr("No request matches that") : pendingOnly ? tr("Nothing pending") : tr("No requests"),
            hint: search
              ? tr("Try a name, a type of leave or a word from the reason.")
              : pendingOnly
                ? undefined
                : tr("Raise a request to get started."),
          }}
        />
      </div>
      {creating && (
        <NewRequestForm onClose={() => setCreating(false)} onSaved={q.reload} />
      )}
      {opened && (
        <LeaveRequestDialog source={{ requestId: opened }} onClose={() => setOpened(null)} onDecided={refresh} />
      )}
      {stopping && <CancelLeaveDialog request={stopping} onClose={() => setStopping(null)} onDone={refresh} />}
      {decideDialogs}
    </section>
  );
}

export default LeavePage;
