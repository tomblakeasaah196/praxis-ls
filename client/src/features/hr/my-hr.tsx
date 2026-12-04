/**
 * My HR: everything HR holds about the person signed in, as a tab of My
 * Workspace (3 Dec 2026).
 *
 * ── TWO PAGES BECAME ONE ───────────────────────────────────────────────────
 *
 * There were two. `/my-hr`, from the account menu, was one long page of nine
 * sections (attendance, queries, sanctions, reviews, appraisals, balances,
 * requests, payslips, contracts) with no way to download a payslip. And
 * `/self-service`, reached only from Settings, had the payslip PDFs, the
 * leave request form and the advances. Each was missing what the other had,
 * and nobody could say which one was "My HR". Both addresses now open this
 * page, on the tab that matches what they used to show.
 *
 * ── WHY A TAB OF MY WORKSPACE ──────────────────────────────────────────────
 *
 * The owner's words: "accessible from the My Workspace... they see overview, My
 * Attendance, My Leaves, My Payslips etc. as separate tabs... not just the drop
 * down". My Workspace is already the page that is about the person signed in,
 * so My HR sits beside Today, Tasks and Calendar, and the account menu link
 * opens the same place. It is ungated (`module_key: null`): every endpoint it
 * reads is a `/mine` endpoint, and the server resolves the employee from the
 * token, so there is nothing to grant.
 *
 * ── THE OVERVIEW ANSWERS "WHAT DO I HAVE TO DO" FIRST ──────────────────────
 *
 * A query with a deadline, a review waiting for the employee's response: those
 * have consequences if missed, so they come before any figure. Then the four
 * numbers people come to check (leave left, last net pay, what is still owed on
 * an advance, this month's attendance), each opening the tab behind it.
 */
import * as React from "react";
import { pageShell } from "@/lib/layout";
import { tr, tv } from "@/lib/i18n";
import { ApiError, tenant, tenantDownload } from "@/lib/api-client";
import { useResource, useListPaged, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { Panel } from "@/components/ui/panel";
import { SectionTabs } from "@/components/ui/section-tabs";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { PageHeader } from "@/components/data-list";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { money, num, dateFmt, dateTimeFmt } from "@/lib/format";
import * as hrApi from "@/lib/hr-api";
import { MyReviewCard } from "./appraisal-review";
import { AttendanceHistory } from "./attendance-history";
import { DEDUCTION_KIND_LABEL, periodLabel } from "./payroll-shared";
import { useSearchParams } from "react-router-dom";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/use-prompt";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { MyAdvanceRequests, RequestAdvanceModal } from "./advance-request";
import { MyContractModal } from "./my-contract-sign";
import { PagedView, SubTabs } from "./my-hr-paged";
import { PAGE_SIZE, useRefreshPaths, useView } from "./my-hr-paged-state";

/* ── what the /mine endpoints return ──────────────────────────────────────── */

type Query = {
  hr_query_id: string;
  subject: string;
  body: string;
  severity: string;
  status: string;
  response?: string | null;
  responded_at?: string | null;
  due_at?: string | null;
  created_at?: string | null;
};
type Sanction = {
  hr_sanction_id: string;
  type: string;
  reason: string;
  amount_xaf?: number | null;
  effective_date?: string | null;
  end_date?: string | null;
  status: string;
};
type Appraisal = {
  appraisal_id: string;
  period_code?: string | null;
  rating?: number | null;
  metric?: string | null;
  comments?: string | null;
};
type Leave = {
  leave_request_id: string;
  kind?: string | null;
  leave_type_name?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  days?: number | string | null;
  amount?: number | null;
  status: string;
  reason?: string | null;
  // Why it was cancelled (14970); absent on a cancellation made before the note.
  cancel_note?: string | null;
};
type Payslip = {
  payroll_run_item_id: string;
  period_code?: string | null;
  gross?: number | string | null;
  net_pay?: number | string | null;
  status?: string | null;
  /** When you confirmed receipt with your own signature (14820). */
  acknowledged_at?: string | null;
};
type Contract = {
  hr_contract_id: string;
  kind?: string | null;
  status: string;
  effective_on?: string | null;
  end_on?: string | null;
};

/* ── the tabs ─────────────────────────────────────────────────────────────── */

export const MY_HR_TABS = [
  "overview",
  "attendance",
  "leave",
  "pay",
  "reviews",
  "contracts",
  "discipline",
] as const;
export type MyHrTab = (typeof MY_HR_TABS)[number];

const TAB_LABEL: Record<MyHrTab, string> = {
  overview: "Overview",
  attendance: "Attendance",
  leave: "Leave",
  pay: "Pay",
  reviews: "Reviews",
  contracts: "Contracts",
  discipline: "Discipline",
};

/*
 * The second row of tabs. A tab that held two or three stacked cards is now one
 * list at a time: the cards were headings over lists, and the sub-tab is that
 * heading. `?view=` carries it; a bare `?tab=pay` opens the first.
 *
 * The values are unique across the page, so `?tab=payslips` (what ⌘K opens,
 * and what an old link would carry) resolves to Pay, Payslips: see `VIEW_OF`.
 */
export const LEAVE_TABS = ["balance", "requests"] as const;
export const PAY_TABS = ["payslips", "advance-requests", "deductions"] as const;
export const REVIEW_TABS = ["performance", "appraisals"] as const;
export const DISCIPLINE_TABS = ["queries", "sanctions"] as const;
type LeaveView = (typeof LEAVE_TABS)[number];
type PayView = (typeof PAY_TABS)[number];
type ReviewView = (typeof REVIEW_TABS)[number];
type DisciplineView = (typeof DISCIPLINE_TABS)[number];

// A sub-tab's name is the heading of the card it replaced, so its French is
// already in the dictionary.
const LEAVE_VIEW_LABEL: Record<LeaveView, string> = { balance: "Leave Balance", requests: "My Requests" };
const PAY_VIEW_LABEL: Record<PayView, string> = {
  payslips: "Payslips",
  "advance-requests": "Advance Requests",
  deductions: "Advances and Deductions",
};
const REVIEW_VIEW_LABEL: Record<ReviewView, string> = { performance: "Performance Reviews", appraisals: "Appraisals" };
const DISCIPLINE_VIEW_LABEL: Record<DisciplineView, string> = { queries: "Queries", sanctions: "Sanctions" };

/** The tab each sub-tab belongs to, for a link that names only the sub-tab. */
const VIEW_OF: Record<string, MyHrTab> = {
  balance: "leave",
  requests: "leave",
  payslips: "pay",
  "advance-requests": "pay",
  deductions: "pay",
  performance: "reviews",
  appraisals: "reviews",
  queries: "discipline",
  sanctions: "discipline",
};

/* ── labels for the codes the server sends ────────────────────────────────── */

const LEAVE_STATUS_LABEL: Record<string, string> = {
  REQUESTED: "Requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  TAKEN: "Taken",
};
const RUN_STATUS_LABEL: Record<string, string> = {
  APPROVED: "Approved",
  VALIDATED: "Validated",
  DISBURSED: "Paid",
};
const QUERY_STATUS_LABEL: Record<string, string> = {
  OPEN: "Awaiting You",
  RESPONDED: "Answered",
  CLOSED: "Closed",
};
const SEVERITY_LABEL: Record<string, string> = {
  INFO: "Information",
  WARNING: "Warning",
  SERIOUS: "Serious",
};
const ADVANCE_STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Being Repaid",
  SUSPENDED: "On Hold",
  SETTLED: "Repaid",
  WRITTEN_OFF: "Written Off",
};
const CONTRACT_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Issued",
  SIGNED: "Signed",
  ENDED: "Ended",
  TERMINATED: "Terminated",
};

const leaveTone = (s: string): Tone =>
  s === "APPROVED" || s === "TAKEN" ? "ok" : s === "REJECTED" ? "bad" : s === "CANCELLED" ? "mute" : "warn";
const severityTone = (s: string): Tone =>
  s === "SERIOUS" ? "bad" : s === "WARNING" ? "warn" : "blue";
const queryTone = (s: string): Tone =>
  s === "OPEN" ? "warn" : s === "RESPONDED" ? "blue" : "mute";
const contractTone = (s: string): Tone =>
  s === "SIGNED" ? "ok" : s === "ISSUED" ? "blue" : "mute";
const advanceTone = (s: string): Tone =>
  s === "ACTIVE" ? "warn" : s === "SETTLED" ? "ok" : s === "WRITTEN_OFF" ? "mute" : "blue";

/** "EMPLOYMENT_CONTRACT" → "Employment contract", for codes with no label map. */
const humanize = (code?: string | null) => {
  const s = String(code || "").replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const labelFor = (map: Record<string, string>, code?: string | null) =>
  code ? tr(map[code] || humanize(code)) : "";
const n = (v: unknown) => (v == null ? 0 : Number(v));

/** The first and last day of the current month, as the attendance reads want them. */
function thisMonthWindow() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${day}` };
}

/* ── data ─────────────────────────────────────────────────────────────────── */

/**
 * Everything the page reads, loaded once at the top so the Overview, the tab
 * counts and the tabs themselves agree, and switching tab costs no request.
 */
function useMyHr() {
  const queries = useResource<Query[]>(() => tenant("/hr/queries/mine"), []);
  const sanctions = useResource<Sanction[]>(() => tenant("/hr/sanctions/mine"), []);
  const appraisals = useResource<Appraisal[]>(() => tenant("/appraisals/mine"), []);
  // The half of an appraisal that did not exist (0701). A performance record
  // that may later justify a dismissal had only ever been seen by the person
  // who wrote it.
  const reviews = useResource(() => hrApi.myReviews(), []);
  const balances = useResource(() => hrApi.myLeaveBalances(), []);
  /*
   * The three lists that grow are read here only for what the Overview and the
   * tab counts need, and nothing more: the latest payslip, what is still being
   * recovered, what is waiting for a signature. Their full lists are paged in
   * their own sub-tabs, so a payslip history of any length costs the Overview
   * one row.
   */
  const payslips = useListPaged<Payslip>("/payroll/mine", { pageSize: 1 });
  const advances = useListPaged<hrApi.SalaryAdvance>("/payroll/advances/mine", {
    pageSize: 100,
    status: "ACTIVE,SUSPENDED",
  });
  // What the employee has ASKED for (14810), before HR has made it a deduction.
  const requests = useListPaged<hrApi.AdvanceRequest>("/payroll/advance-requests/mine", {
    pageSize: 20,
    status: "AWAITING_SIGNATURE",
  });
  const contracts = useResource<Contract[]>(() => tenant("/contracts/mine"), []);
  return { queries, sanctions, appraisals, reviews, balances, payslips, advances, requests, contracts };
}
type MyHrData = ReturnType<typeof useMyHr>;

/* ── shared pieces ────────────────────────────────────────────────────────── */

function List<T>({
  res,
  empty,
  children,
}: {
  res: { data?: T[] | null; error?: string | null; loading?: boolean };
  empty: string;
  children: (rows: T[]) => React.ReactNode;
}) {
  if (res.error) return <ErrorState message={res.error} />;
  const rows = res.data || [];
  if (!rows.length && !res.loading) return <EmptyState title={empty} />;
  return <div className="flex flex-col gap-2">{children(rows)}</div>;
}

function RespondModal({
  query,
  onClose,
  onDone,
}: {
  query: Query;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant(`/hr/queries/${query.hr_query_id}/respond`, {
        method: "POST",
        body: { response: text },
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={tr("Answer the Query")} description={query.subject}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">{query.body}</div>
        <Field label={tr("Your Response")} required>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !text.trim()}>
            {tr("Send Response")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Ask for leave. The types offered are the ones this person holds a balance
 * in, which is what they can take; with none yet, the server books it as
 * annual leave.
 */
export function RequestLeaveForm({
  balances,
  onClose,
  onSaved,
}: {
  balances: hrApi.LeaveBalance[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = React.useState({
    leave_type_id: balances[0]?.leave_type_id || "",
    starts_on: "",
    ends_on: "",
    reason: "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const chosen = balances.find((b) => b.leave_type_id === f.leave_type_id);
  const backwards = Boolean(f.starts_on && f.ends_on && f.ends_on < f.starts_on);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant("/leave/mine", {
        method: "POST",
        body: {
          kind: "leave",
          leave_type_id: f.leave_type_id || undefined,
          starts_on: f.starts_on,
          ends_on: f.ends_on,
          reason: f.reason.trim() || undefined,
        },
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
    <Modal open onClose={onClose} title={tr("Request Leave")}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {balances.length > 0 && (
            <Field label={tr("Type")} className="sm:col-span-2">
              <Select value={f.leave_type_id} onChange={(e) => set("leave_type_id", e.target.value)}>
                {balances.map((b) => (
                  <option key={b.leave_type_id} value={b.leave_type_id}>
                    {b.name} ({tv("{{n}} days left", { n: num(b.balance) })})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={tr("From")} required>
            <DateField required value={f.starts_on} onChange={(v) => set("starts_on", v)} />
          </Field>
          <Field label={tr("To")} required error={backwards ? tr("The leave ends before it starts.") : undefined}>
            <DateField required min={f.starts_on || undefined} value={f.ends_on} onChange={(v) => set("ends_on", v)} />
          </Field>
          <Field label={tr("Reason")} className="sm:col-span-2">
            <Textarea rows={2} maxLength={2000} value={f.reason} onChange={(e) => set("reason", e.target.value)} />
          </Field>
        </div>
        {chosen?.requires_document && (
          <p className="text-sm text-muted-foreground">{tr("This leave needs a document. HR will ask you for it.")}</p>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={busy || !f.starts_on || !f.ends_on || backwards}>
            {tr("Send Request")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Overview ─────────────────────────────────────────────────────────────── */

function Overview({
  d,
  onTab,
  onAnswer,
  onRequestLeave,
  onRequestAdvance,
  onSign,
}: {
  d: MyHrData;
  onTab: (t: MyHrTab) => void;
  onAnswer: (q: Query) => void;
  onRequestLeave: () => void;
  onRequestAdvance: () => void;
  onSign: (r: hrApi.AdvanceRequest) => void;
}) {
  const month = React.useMemo(thisMonthWindow, []);
  const attendance = useResource(() => hrApi.myAttendanceAnalytics(month), [month.from, month.to]);

  const openQueries = (d.queries.data || []).filter((q) => q.status === "OPEN");
  const toAnswer = (d.reviews.data || []).filter((r) => r.status === "SUBMITTED");
  // An advance asked for and never signed goes nowhere: HR cannot see it yet.
  const toSign = d.requests.rows || [];
  const balances = d.balances.data || [];
  const annual = balances.find((b) => b.code === "ANNUAL") || balances.find((b) => b.is_paid);
  const latest = (d.payslips.rows || [])[0];
  const owed = (d.advances.rows || []).reduce((t, a) => t + n(a.outstanding), 0);
  const k = attendance.data?.kpis;
  const waitingLoaded = !d.queries.loading && !d.reviews.loading && !d.requests.loading;

  return (
    <div className="space-y-6">
      <Panel title={tr("Waiting on You")}>
        {openQueries.length === 0 && toAnswer.length === 0 && toSign.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {waitingLoaded ? tr("Nothing is waiting on you.") : tr("Loading…")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {openQueries.map((q) => (
              <li key={q.hr_query_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="warn">{tr("Query")}</Pill>
                    <span className="truncate text-sm font-medium text-foreground">{q.subject}</span>
                  </div>
                  {q.due_at && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {tv("Answer by {{date}}", { date: dateTimeFmt(q.due_at) })}
                    </p>
                  )}
                </div>
                <Button size="sm" onClick={() => onAnswer(q)}>
                  {tr("Answer")}
                </Button>
              </li>
            ))}
            {toAnswer.map((r) => (
              <li key={r.appraisal_review_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Pill tone="blue">{tr("Review")}</Pill>
                  <span className="truncate text-sm font-medium text-foreground">
                    {r.cycle_name || r.cycle_code || tr("Performance review")}
                  </span>
                </div>
                <Button size="sm" variant="outline" onClick={() => onTab("reviews")}>
                  {tr("Respond")}
                </Button>
              </li>
            ))}
            {toSign.map((r) => (
              <li key={r.salary_advance_request_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Pill tone="warn">{tr("Advance")}</Pill>
                  <span className="num truncate text-sm font-medium text-foreground">
                    {tv("Sign for your {{amount}} advance", { amount: money(r.amount) })}
                  </span>
                </div>
                <Button size="sm" onClick={() => onSign(r)}>
                  {tr("Sign")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <KpiRow fit="content">
        <KpiTile
          label={tr("Leave Left")}
          value={annual ? tv("{{n}} days", { n: num(annual.balance) }) : "—"}
          hint={annual?.name}
          onClick={() => onTab("leave")}
        />
        <KpiTile
          label={tr("Last Net Pay")}
          value={latest ? money(latest.net_pay) : "—"}
          hint={latest ? periodLabel(latest.period_code) : undefined}
          onClick={() => onTab("pay")}
        />
        <KpiTile
          label={tr("Advance Owed")}
          value={money(owed)}
          tone={owed > 0 ? "warn" : "ok"}
          onClick={() => onTab("pay")}
        />
        <KpiTile
          label={tr("Attendance This Month")}
          value={k && k.expected_days > 0 ? tv("{{d}} of {{of}} days", { d: k.attended_days, of: k.expected_days }) : "—"}
          tone={k && k.absent_days > 0 ? "warn" : "info"}
          onClick={() => onTab("attendance")}
        />
      </KpiRow>

      <div className="flex flex-wrap gap-2">
        <Button onClick={onRequestLeave}>{tr("Request Leave")}</Button>
        <Button variant="outline" onClick={onRequestAdvance}>
          {tr("Request an Advance")}
        </Button>
      </div>
    </div>
  );
}

/* ── the other tabs ───────────────────────────────────────────────────────── */

/** Can this request still be cancelled by the person it belongs to? A pending
 *  one can be withdrawn; an approved one until its last day has passed. */
function cancellable(l: Leave): boolean {
  if (l.status === "REQUESTED") return true;
  if (l.status !== "APPROVED" || (l.kind || "leave") !== "leave") return false;
  const ends = String(l.ends_on || "").slice(0, 10);
  // Two ISO days compared as text; nothing here is shown to anyone.
  return !ends || ends >= new Date().toISOString().slice(0, 10);
}

function LeaveTab({ onRequestLeave, balances }: { balances: MyHrData["balances"]; onRequestLeave: () => void }) {
  const [view, setView] = useView(LEAVE_TABS, "balance");
  const [prompt, promptDialog] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);
  const refresh = useRefreshPaths();
  const toast = useToast();

  async function cancel(l: Leave) {
    const withdrawing = l.status === "REQUESTED";
    const note = await prompt({
      title: withdrawing ? tr("Withdraw this request?") : tr("Cancel this leave?"),
      description: withdrawing
        ? tr("HR will no longer see it.")
        : tr("The days go back to your balance and HR is told."),
      label: tr("Reason for Cancelling"),
      multiline: true,
      validate: (v) => (v.trim().length < 3 ? tr("Say why, in a few words.") : null),
      confirmLabel: withdrawing ? tr("Withdraw Request") : tr("Cancel Leave"),
      cancelLabel: tr("Keep Leave"),
    });
    if (note === null) return;
    setBusy(l.leave_request_id);
    try {
      await hrApi.cancelMyLeave(l.leave_request_id, note);
      toast.success(withdrawing ? tr("Request withdrawn") : tr("Leave cancelled"));
      refresh("/leave/mine");
      balances.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      {promptDialog}
      <SubTabs label={tr("Leave views")} views={LEAVE_TABS} value={view} onChange={setView} names={LEAVE_VIEW_LABEL} />
      {view === "balance" && (
        <>
          <div className="mb-3 flex justify-end">
            <Button size="sm" onClick={onRequestLeave}>
              {tr("Request Leave")}
            </Button>
          </div>
          <LeaveBalances balances={balances} />
        </>
      )}
      {view === "requests" && (
        <PagedView<Leave>
          path="/leave/mine"
          searchLabel={tr("Search leave requests")}
          years
          empty={tr("You have not asked for leave yet.")}
          emptyFiltered={tr("No leave request matches that.")}
          action={
            <Button size="sm" onClick={onRequestLeave}>
              {tr("Request Leave")}
            </Button>
          }
        >
          {(rows) =>
            rows.map((l) => (
              <div key={l.leave_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {l.leave_type_name || humanize(l.kind || "leave")}
                    </span>
                    <Pill tone={leaveTone(l.status)}>{labelFor(LEAVE_STATUS_LABEL, l.status)}</Pill>
                    {l.amount ? <span className="num text-sm">{money(l.amount)}</span> : null}
                  </div>
                  {l.status === "CANCELLED" && l.cancel_note && (
                    // @prose:keep the cancellation note is the record of why, not help text
                    <p className="mt-1 text-sm text-muted-foreground">{l.cancel_note}</p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="num text-xs text-muted-foreground">
                    {dateFmt(l.starts_on)}
                    {l.ends_on ? ` → ${dateFmt(l.ends_on)}` : ""}
                    {Number(l.days) > 0 ? `, ${tv("{{n}} days", { n: Number(l.days) })}` : ""}
                  </div>
                  {cancellable(l) && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy === l.leave_request_id}
                      disabled={busy !== null}
                      onClick={() => void cancel(l)}
                    >
                      {l.status === "REQUESTED" ? tr("Withdraw Request") : tr("Cancel Leave")}
                    </Button>
                  )}
                </div>
              </div>
            ))
          }
        </PagedView>
      )}
    </div>
  );
}

function LeaveBalances({ balances: res }: { balances: MyHrData["balances"] }) {
  // A row of zeroes for a type nobody has any standing in says nothing.
  const balances = (res.data || []).filter((b) => b.balance !== 0 || b.accrued !== 0 || b.taken !== 0);
  return (
    <List res={{ ...res, data: balances }} empty={tr("No leave earned yet.")}>
      {(rows) => (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map((b) => (
            <div key={b.leave_type_id} className="lux-card flex items-baseline justify-between gap-3 p-4">
              <div>
                <p className="text-sm font-semibold text-foreground">{b.name}</p>
                {/* Where the number came from, so "you have 4 days" is never taken on trust.
                    Days given back by a cancellation are said, or "6 earned, 2 taken"
                    beside a balance of 6 reads as a sum that does not add up. */}
                <p className="text-xs text-muted-foreground">
                  {tv(
                    b.returned > 0
                      ? "{{earned}} earned, {{taken}} taken, {{returned}} returned, {{year}}"
                      : "{{earned}} earned, {{taken}} taken, {{year}}",
                    {
                      earned: num(b.accrued + b.carried),
                      taken: num(b.taken),
                      returned: num(b.returned),
                      year: b.period_year,
                    },
                  )}
                </p>
              </div>
              <span className={`num text-lg font-semibold ${b.balance <= 0 ? "text-[rgb(var(--bad))]" : "text-foreground"}`}>
                {num(b.balance)}
              </span>
            </div>
          ))}
        </div>
      )}
    </List>
  );
}

function PayTab({
  d,
  onRequestAdvance,
  onSign,
}: {
  d: MyHrData;
  onRequestAdvance: () => void;
  onSign: (r: hrApi.AdvanceRequest) => void;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [noSignature, setNoSignature] = React.useState(false);
  const [params, setParams] = useSearchParams();
  const [confirm, confirmDialog] = useConfirm();
  const [confirmSign, signUi] = useSigningProof();
  const toast = useToast();
  const refresh = useRefreshPaths();
  const [view, setView] = useView(PAY_TABS, "payslips");
  // The payslip email links here with ?acknowledge=<payslip>, which has to find
  // that payslip whichever sub-tab is open. The first page is the same request
  // the Payslips sub-tab makes, so this is one read, not two.
  const recent = useListPaged<Payslip>("/payroll/mine", { pageSize: PAGE_SIZE });

  /*
   * Confirming receipt (14820): your own signature on your own payslip, in its
   * "Reçu par le salarié" box. The payslip email links here with
   * ?acknowledge=<payslip>, which asks once and then leaves the address.
   */
  const acknowledge = React.useCallback(async (p: Payslip) => {
    setError(null);
    setNoSignature(false);
    const proof = await confirmSign({ entityRef: `payslip:${p.payroll_run_item_id}`, docType: "PAYSLIP" });
    if (!proof) return;
    setBusy(`ack:${p.payroll_run_item_id}`);
    try {
      await hrApi.acknowledgePayslip(p.payroll_run_item_id, proof);
      toast.success(tr("Receipt confirmed"));
      refresh("/payroll/mine");
    } catch (e) {
      if (e instanceof ApiError && e.code === "NO_SIGNATURE_ON_FILE") setNoSignature(true);
      else setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }, [confirmSign, refresh, toast]);

  const asked = params.get("acknowledge");
  const rows = recent.rows;
  React.useEffect(() => {
    if (!asked || !rows) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("acknowledge");
      return next;
    }, { replace: true });
    const p = rows.find((x) => x.payroll_run_item_id === asked);
    if (!p || p.acknowledged_at) return;
    void (async () => {
      const ok = await confirm({
        title: tv("Confirm receipt of your {{month}} payslip?", { month: periodLabel(p.period_code) }),
        body: tr("Your signature is added to the payslip, in the employee's box."),
        confirmLabel: tr("Apply My Signature"),
        cancelLabel: tr("Not Now"),
      });
      if (ok) await acknowledge(p);
    })();
  }, [asked, rows, setParams, confirm, acknowledge]);

  async function download(p: Payslip) {
    setBusy(p.payroll_run_item_id);
    setError(null);
    try {
      // @date-format:filename an ISO month in a filename sorts, and "/" is not legal in one.
      await tenantDownload(`/payroll/mine/${p.payroll_run_item_id}/pdf`, `payslip-${p.period_code}.pdf`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      {confirmDialog}
      {signUi}
      <SubTabs
        label={tr("Pay views")}
        views={PAY_TABS}
        value={view}
        onChange={setView}
        names={PAY_VIEW_LABEL}
        counts={{ "advance-requests": d.requests.rows?.length || undefined }}
      />
      {error && (
        <div className="mb-3">
          <ErrorState message={error} />
        </div>
      )}
      {noSignature && (
        <div className="mb-3">
          <Callout
            tone="warn"
            title={tr("Add your signature first.")}
            action={<AccessLink to="/workspace/my-signature">{tr("Open My Signature")}</AccessLink>}
          >
            {tr("Your signature is what confirms receipt.")}
          </Callout>
        </div>
      )}

      {view === "payslips" && (
        <PagedView<Payslip>
          path="/payroll/mine"
          searchLabel={tr("Search payslips")}
          years
          empty={tr("No payslip yet. It appears once your first payroll is approved.")}
          emptyFiltered={tr("No payslip matches that.")}
        >
          {(rows) =>
            rows.map((p) => (
              <div key={p.payroll_run_item_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{periodLabel(p.period_code)}</span>
                  {p.status && (
                    <Pill tone={p.status === "DISBURSED" ? "ok" : "blue"}>{labelFor(RUN_STATUS_LABEL, p.status)}</Pill>
                  )}
                </div>
                <div className="flex items-center gap-5 text-right">
                  <div>
                    <div className="micro">{tr("Gross")}</div>
                    <div className="num text-sm">{money(p.gross)}</div>
                  </div>
                  <div>
                    <div className="micro">{tr("Net")}</div>
                    <div className="num text-sm font-semibold">{money(p.net_pay)}</div>
                  </div>
                  {p.acknowledged_at ? (
                    <Pill tone="ok">{tr("Receipt Confirmed")}</Pill>
                  ) : (p.status === "VALIDATED" || p.status === "DISBURSED") && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busy === `ack:${p.payroll_run_item_id}`}
                      disabled={!!busy}
                      onClick={() => void acknowledge(p)}
                    >
                      {tr("Confirm Receipt")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busy === p.payroll_run_item_id}
                    onClick={() => void download(p)}
                  >
                    {tr("Download PDF")}
                  </Button>
                </div>
              </div>
            ))
          }
        </PagedView>
      )}

      {view === "advance-requests" && (
        <PagedView<hrApi.AdvanceRequest>
          path="/payroll/advance-requests/mine"
          searchLabel={tr("Search advance requests")}
          empty={tr("You have not asked for an advance.")}
          emptyFiltered={tr("No advance request matches that.")}
          action={
            <Button size="sm" onClick={onRequestAdvance}>
              {tr("Request an Advance")}
            </Button>
          }
        >
          {(rows) => (
            <MyAdvanceRequests
              rows={rows}
              onSign={onSign}
              onChanged={() => refresh("/payroll/advance", "/payroll/advances")}
            />
          )}
        </PagedView>
      )}

      {view === "deductions" && (
        <PagedView<hrApi.SalaryAdvance>
          path="/payroll/advances/mine"
          searchLabel={tr("Search deductions")}
          empty={tr("Nothing is being taken from your pay.")}
          emptyFiltered={tr("No deduction matches that.")}
        >
          {(rows) =>
            rows.map((a) => {
              const kind = (a.kind || "ADVANCE") as hrApi.DeductionKind;
              return (
                <div key={a.salary_advance_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{tr(DEDUCTION_KIND_LABEL[kind])}</span>
                      <Pill tone={advanceTone(a.status)}>{labelFor(ADVANCE_STATUS_LABEL, a.status)}</Pill>
                    </div>
                    <p className="num mt-0.5 text-xs text-muted-foreground">
                      {tv("{{n}} × {{each}} from {{month}}", {
                        n: a.instalments,
                        each: money(a.instalment_amount),
                        month: periodLabel(a.first_period_code),
                      })}
                    </p>
                    {a.reason && <p className="mt-0.5 truncate text-xs text-muted-foreground">{a.reason}</p>}
                  </div>
                  <div className="flex items-center gap-5 text-right">
                    <div>
                      <div className="micro">{tr("Amount")}</div>
                      <div className="num text-sm">{money(a.amount)}</div>
                    </div>
                    <div>
                      <div className="micro">{tr("Still Owed")}</div>
                      <div className="num text-sm font-semibold">{money(a.outstanding)}</div>
                    </div>
                  </div>
                </div>
              );
            })
          }
        </PagedView>
      )}
    </div>
  );
}

function ReviewsTab({ d }: { d: MyHrData }) {
  const [view, setView] = useView(REVIEW_TABS, "performance");
  return (
    <div>
      <SubTabs label={tr("Review views")} views={REVIEW_TABS} value={view} onChange={setView} names={REVIEW_VIEW_LABEL} />
      {view === "performance" && (
        <List res={d.reviews} empty={tr("No review yet. One appears once your manager has written it and the cycle is released.")}>
          {(rows) => rows.map((r) => <MyReviewCard key={r.appraisal_review_id} review={r} onSaved={d.reviews.reload} />)}
        </List>
      )}
      {view === "appraisals" && (
        <List res={d.appraisals} empty={tr("No appraisal yet.")}>
          {(rows) =>
            rows.map((a) => (
              <div key={a.appraisal_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">{a.period_code || "—"}</span>
                    {a.metric && <span className="text-sm text-muted-foreground">{a.metric}</span>}
                  </div>
                  {a.comments && <p className="mt-1 text-sm text-muted-foreground">{a.comments}</p>}
                </div>
                {a.rating != null && <span className="num text-lg font-semibold">{a.rating}</span>}
              </div>
            ))
          }
        </List>
      )}
    </div>
  );
}

function ContractsTab({ d }: { d: MyHrData }) {
  const [reading, setReading] = React.useState<string | null>(null);
  return (
    <Panel title={tr("Contracts")}>
      <List res={d.contracts} empty={tr("No contract on file yet.")}>
        {(rows) =>
          rows.map((c) => (
            <div key={c.hr_contract_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{humanize(c.kind || "contract")}</span>
                <Pill tone={contractTone(c.status)}>{labelFor(CONTRACT_STATUS_LABEL, c.status)}</Pill>
              </div>
              <div className="flex items-center gap-3">
                <div className="num text-xs text-muted-foreground">
                  {dateFmt(c.effective_on)}
                  {c.end_on ? ` → ${dateFmt(c.end_on)}` : ""}
                </div>
                <Button
                  size="sm"
                  icon={null}
                  variant={c.status === "ISSUED" ? "default" : "outline"}
                  onClick={() => setReading(c.hr_contract_id)}
                >
                  {c.status === "ISSUED" ? tr("Read and Sign") : tr("Read")}
                </Button>
              </div>
            </div>
          ))
        }
      </List>
      {reading && (
        <MyContractModal
          id={reading}
          onClose={() => setReading(null)}
          onSigned={() => {
            setReading(null);
            void d.contracts.reload();
          }}
        />
      )}
    </Panel>
  );
}

function DisciplineTab({ d, onAnswer }: { d: MyHrData; onAnswer: (q: Query) => void }) {
  const [view, setView] = useView(DISCIPLINE_TABS, "queries");
  const openQueries = (d.queries.data || []).filter((q) => q.status === "OPEN").length;
  return (
    <div>
      <SubTabs
        label={tr("Discipline views")}
        views={DISCIPLINE_TABS}
        value={view}
        onChange={setView}
        names={DISCIPLINE_VIEW_LABEL}
        counts={{ queries: openQueries || undefined }}
      />
      {view === "queries" && (
        <List res={d.queries} empty={tr("No query on file.")}>
          {(rows) =>
            rows.map((q) => (
              <div key={q.hr_query_id} className="lux-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{q.subject}</span>
                      <Pill tone={severityTone(q.severity)}>{labelFor(SEVERITY_LABEL, q.severity)}</Pill>
                      <Pill tone={queryTone(q.status)}>{labelFor(QUERY_STATUS_LABEL, q.status)}</Pill>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{q.body}</p>
                    {q.response && (
                      <div className="mt-2 rounded-md border-l-2 border-[rgb(var(--primary))] bg-muted/40 px-3 py-1.5 text-sm">
                        <span className="micro mb-0.5 block">{tr("Your Response")}</span>
                        {q.response}
                      </div>
                    )}
                    <p className="num mt-1 text-xs text-muted-foreground">
                      {dateFmt(q.created_at)}
                      {q.status === "OPEN" && q.due_at ? `, ${tv("answer by {{date}}", { date: dateTimeFmt(q.due_at) })}` : ""}
                    </p>
                  </div>
                  {q.status === "OPEN" && (
                    <Button size="sm" onClick={() => onAnswer(q)}>
                      {tr("Answer")}
                    </Button>
                  )}
                </div>
              </div>
            ))
          }
        </List>
      )}

      {view === "sanctions" && (
        <List res={d.sanctions} empty={tr("Nothing on your disciplinary record.")}>
          {(rows) =>
            rows.map((s) => (
              <div key={s.hr_sanction_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={s.status === "ACTIVE" ? "bad" : "mute"}>{humanize(s.type)}</Pill>
                    {s.amount_xaf ? <span className="num text-sm font-semibold">{money(s.amount_xaf)}</span> : null}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{s.reason}</p>
                </div>
                <div className="num text-right text-xs text-muted-foreground">
                  {dateFmt(s.effective_date)}
                  {s.end_date ? ` → ${dateFmt(s.end_date)}` : ""}
                </div>
              </div>
            ))
          }
        </List>
      )}
    </div>
  );
}

/* ── the page ─────────────────────────────────────────────────────────────── */

export function MyHrPage() {
  const [tab] = useUrlTab(MY_HR_TABS, "overview");
  const [params, setParams] = useSearchParams();
  const refresh = useRefreshPaths();
  const d = useMyHr();

  // A link that names only a sub-tab (`?tab=payslips`, which is what ⌘K opens)
  // is rewritten to the pair it means.
  const named = params.get("tab") || "";
  React.useEffect(() => {
    const parent = VIEW_OF[named];
    if (!parent) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", parent);
        next.set("view", named);
        return next;
      },
      { replace: true },
    );
  }, [named, setParams]);

  // Changing tab drops the sub-tab, which belongs to the tab that was left.
  // One write, not `setTopTab` then a second `setParams`: both read the address
  // as it was before either landed, so the second would put the old tab back.
  const setTab = React.useCallback(
    (next: MyHrTab) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next === "overview") p.delete("tab");
          else p.set("tab", next);
          p.delete("view");
          p.delete("field");
          return p;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const [answering, setAnswering] = React.useState<Query | null>(null);
  const [requestingLeave, setRequestingLeave] = React.useState(false);
  // `existing: null` asks for a new advance; a request opens it at the signature.
  const [advance, setAdvance] = React.useState<{ existing: hrApi.AdvanceRequest | null } | null>(null);
  // One request in flight at a time (the server refuses a second). An unsigned
  // one is reopened at its signature rather than answered with an error.
  const requestAdvance = () =>
    setAdvance({
      existing: (d.requests.rows || [])[0] || null,
    });
  const signAdvance = (r: hrApi.AdvanceRequest) => setAdvance({ existing: r });

  const openQueries = (d.queries.data || []).filter((q) => q.status === "OPEN").length;
  const toAnswer = (d.reviews.data || []).filter((r) => r.status === "SUBMITTED").length;
  const toSign = (d.requests.rows || []).length;
  // A count on a tab only where it is something to DO, so a number always
  // means "go here".
  const count: Partial<Record<MyHrTab, number>> = {
    pay: toSign || undefined,
    reviews: toAnswer || undefined,
    discipline: openQueries || undefined,
  };

  return (
    <section className={pageShell.wide}>
      <PageHeader
        title={tr("My HR")}
        description={tr(
          "Your attendance, leave, pay, reviews, contracts and disciplinary record. Only you and HR see this page.",
        )}
      />
      <div className="mb-4">
        <SectionTabs
          label={tr("My HR sections")}
          value={tab}
          onChange={setTab}
          tabs={MY_HR_TABS.map((t) => ({ value: t, label: tr(TAB_LABEL[t]), count: count[t] }))}
        />
      </div>

      {tab === "overview" && (
        <Overview
          d={d}
          onTab={setTab}
          onAnswer={setAnswering}
          onRequestLeave={() => setRequestingLeave(true)}
          onRequestAdvance={requestAdvance}
          onSign={signAdvance}
        />
      )}
      {tab === "attendance" && <AttendanceHistory scope="self" />}
      {tab === "leave" && <LeaveTab balances={d.balances} onRequestLeave={() => setRequestingLeave(true)} />}
      {tab === "pay" && <PayTab d={d} onRequestAdvance={requestAdvance} onSign={signAdvance} />}
      {tab === "reviews" && <ReviewsTab d={d} />}
      {tab === "contracts" && <ContractsTab d={d} />}
      {tab === "discipline" && <DisciplineTab d={d} onAnswer={setAnswering} />}

      {answering && (
        <RespondModal query={answering} onClose={() => setAnswering(null)} onDone={d.queries.reload} />
      )}
      {requestingLeave && (
        <RequestLeaveForm
          balances={d.balances.data || []}
          onClose={() => setRequestingLeave(false)}
          onSaved={() => {
            refresh("/leave/mine");
            d.balances.reload();
          }}
        />
      )}
      {advance && (
        <RequestAdvanceModal
          existing={advance.existing}
          onClose={() => setAdvance(null)}
          onDone={() => refresh("/payroll/advance", "/payroll/advances")}
        />
      )}
    </section>
  );
}

export default MyHrPage;
