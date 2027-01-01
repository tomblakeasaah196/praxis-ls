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
import { tn, tr, trc, tv } from "@/lib/i18n";
import { ApiError, tenant, tenantDownload } from "@/lib/api-client";
import { useResource, useListPaged, errMsg, isFeatureDisabled } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { DownloadIcon, SignatureIcon } from "@/components/ui/icons";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Modal, Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { Panel } from "@/components/ui/panel";
import { SectionTabs } from "@/components/ui/section-tabs";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { money, num, dateFmt, dateTimeFmt } from "@/lib/format";
import { documentTypeName } from "@/lib/names";
import * as hrApi from "@/lib/hr-api";
import { MyReviewCard } from "./appraisal-review";
import { TeamReviews } from "./team-reviews";
import { AttendanceHistory } from "./attendance-history";
import { DEDUCTION_KIND_LABEL, periodLabel } from "./payroll-shared";
import { KIND_LABEL } from "./contract-vocab";
import { useSearchParams } from "react-router-dom";
import { tabStep } from "@/lib/pressed-tab";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { MyAdvanceRequests, RequestAdvanceModal } from "./advance-request";
import { MyContractModal } from "./my-contract-sign";
import { PagedView, SubTabs } from "./my-hr-paged";
import { LeaveEvidenceField } from "./leave-evidence";
import { LeaveCost } from "./leave-cost";
import { CancelLeaveDialog } from "./leave-cancel";
import {
  daysText,
  leaveKindLabel,
  leavePhase,
  leaveStatusLabel,
  leaveStatusTone,
  periodText,
  sourceText,
  stoppable,
  waitingText,
} from "./leave-model";
import { useLeaveEvidence } from "./use-leave-evidence";
import { querySubject, sanctionStatusLabel, sanctionStatusTone, sanctionTypeLabel, type LateWeek } from "./discipline-model";
import { QueryBody } from "./query-body";
import { writtenByPraxis } from "./written-by-praxis";
import { PAGE_SIZE, useRefreshPaths, useView } from "./my-hr-paged-state";
import { MyDocumentsTab } from "./my-documents";
import { waitingOnMe } from "./my-documents-model";
import { MyTrainingsTab } from "./my-trainings";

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
  /** A weekly lateness query's facts: each late day. */
  details?: LateWeek | null;
  /** Set when HR wrote down an answer given on paper. */
  answer_recorded_by?: string | null;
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
type Leave = hrApi.LeaveRequest;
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
  title?: string | null;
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
  "trainings",
  "contracts",
  "documents",
  "discipline",
] as const;
export type MyHrTab = (typeof MY_HR_TABS)[number];

const TAB_LABEL: Record<MyHrTab, string> = {
  overview: "Overview",
  attendance: "Attendance",
  leave: "Leave",
  pay: "Pay",
  reviews: "Reviews",
  trainings: "Trainings",
  contracts: "Contracts",
  documents: "Documents",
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
export const DISCIPLINE_TABS = ["queries", "sanctions"] as const;
type LeaveView = (typeof LEAVE_TABS)[number];
type PayView = (typeof PAY_TABS)[number];
type DisciplineView = (typeof DISCIPLINE_TABS)[number];

// A sub-tab's name is the heading of the card it replaced, so its French is
// already in the dictionary.
const LEAVE_VIEW_LABEL: Record<LeaveView, string> = { balance: "Leave Balance", requests: "My Leave Requests" };
const PAY_VIEW_LABEL: Record<PayView, string> = {
  payslips: "Payslips",
  "advance-requests": "Advance Requests",
  deductions: "Advances and Deductions",
};
const DISCIPLINE_VIEW_LABEL: Record<DisciplineView, string> = { queries: "Queries", sanctions: "Sanctions" };

/** The tab each sub-tab belongs to, for a link that names only the sub-tab. */
const VIEW_OF: Record<string, MyHrTab> = {
  balance: "leave",
  requests: "leave",
  payslips: "pay",
  "advance-requests": "pay",
  deductions: "pay",
  // Reviews and appraisals are one list now (5 Dec 2026); an old link still lands on it.
  performance: "reviews",
  appraisals: "reviews",
  queries: "discipline",
  sanctions: "discipline",
};

/* ── labels for the codes the server sends ────────────────────────────────── */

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
// What an employee sees on their record: in force, or lifted (and so over).
const CONTRACT_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Issued",
  SIGNED: "Signed",
  ENDED: "Ended",
  TERMINATED: "Terminated",
};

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
/** A contract named as its own reading dialog names it: its title, else
 *  "Employment Contract", never the bare kind code humanized ("Employment"). */
const contractName = (c: Contract) => c.title || tr(KIND_LABEL[c.kind || ""] || "Contract");
const labelFor = (map: Record<string, string>, code?: string | null) =>
  code ? tr(map[code] || humanize(code)) : "";
/** The same words mean something else elsewhere: "Validated" is a payroll run, "Closed" a vacancy, "Information" a section. */
const inContext = (map: Record<string, string>, context: string, code?: string | null) =>
  code ? trc(map[code] || humanize(code), context) : "";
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
  // The caller's reviews, every one, for the badge and the Overview: a person
  // has a review or two a year. The Reviews tab reads them a page at a time.
  const reviews = useResource(() => hrApi.myReviews(), []);
  // The people who report to them, to rate. Empty for whoever manages nobody.
  const team = useResource(() => hrApi.teamReviews(), []);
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
  /*
   * Is this account linked to an employee record? A user with none (a system
   * account, an auditor, someone HR has not linked yet) saw a new employee's
   * page, and every button on it answered "No employee record on this account".
   */
  const me = useResource<{ linked?: boolean }>(() => tenant("/employees/mine"), []);
  // Every paper on the record and every request HR made (My HR › Documents),
  // read here so the tab's count and the Overview agree with the tab.
  const papers = useResource(() => hrApi.myPapers(), []);
  return { queries, sanctions, reviews, team, balances, payslips, advances, requests, contracts, me, papers };
}
type MyHrData = ReturnType<typeof useMyHr>;

/* ── shared pieces ────────────────────────────────────────────────────────── */

function List<T>({
  res,
  empty,
  children,
}: {
  res: { data?: T[] | null; error?: string | null; loading?: boolean; reload?: () => void };
  empty: string;
  children: (rows: T[]) => React.ReactNode;
}) {
  if (res.error) return res.reload ? <LoadError message={res.error} onRetry={res.reload} /> : <ErrorState message={res.error} />;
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
  const toast = useToast();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await tenant(`/hr/queries/${query.hr_query_id}/respond`, {
        method: "POST",
        body: { response: text },
      });
      toast.success(tr("Response sent to HR."));
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={tr("Answer the Query")} description={querySubject(query.subject, query.details)}>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border bg-muted/30 p-3">
          <QueryBody body={query.body} details={query.details} />
        </div>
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
  const [halfStart, setHalfStart] = React.useState(false);
  const [halfEnd, setHalfEnd] = React.useState(false);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What the server said about one date, under that date: "Overlaps leave already
  // requested from 21/12/2026 to 24/12/2026." The request's own message is written
  // for HR ("already booked for that person"), and the person reading it here is
  // that person.
  const [dateError, setDateError] = React.useState<{ starts_on?: string; ends_on?: string }>({});
  const toast = useToast();
  const chosen = balances.find((b) => b.leave_type_id === f.leave_type_id);
  const backwards = Boolean(f.starts_on && f.ends_on && f.ends_on < f.starts_on);
  const evidence = useLeaveEvidence(null);
  const needsDocument = Boolean(chosen?.requires_document);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDateError({});
    try {
      // The document goes first, so the request can carry its id (APR-03).
      const documentId = needsDocument ? await evidence.send() : null;
      await tenant("/leave/mine", {
        method: "POST",
        body: {
          kind: "leave",
          leave_type_id: f.leave_type_id || undefined,
          starts_on: f.starts_on,
          ends_on: f.ends_on,
          half_day_start: halfStart || undefined,
          half_day_end: halfEnd || undefined,
          reason: f.reason.trim() || undefined,
          document_vault_id: documentId || undefined,
        },
      });
      toast.success(tr("Leave request sent to HR."));
      onSaved();
      onClose();
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : undefined;
      const said = (k: string) => {
        const v = fields?.[k];
        return Array.isArray(v) ? v[0] : v || undefined;
      };
      const dates = { starts_on: said("starts_on"), ends_on: said("ends_on") };
      if (dates.starts_on || dates.ends_on) setDateError(dates);
      else setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const setDate = (k: "starts_on" | "ends_on", v: string) => {
    set(k, v);
    setDateError({});
  };

  return (
    <Modal open onClose={onClose} title={tr("Request Leave")}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {balances.length > 0 && (
            <Field label={tr("Type")} className="sm:col-span-2">
              <Select value={f.leave_type_id} onChange={(e) => set("leave_type_id", e.target.value)}>
                {balances.map((b) => (
                  <option key={b.leave_type_id} value={b.leave_type_id}>
                    {b.limited === false
                      ? tr(b.name)
                      : `${tr(b.name)} (${tv("{{days}} left", { days: daysText(b.balance) })})`}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={trc("From", "date")} required error={dateError.starts_on}>
            <DateField required value={f.starts_on} onChange={(v) => setDate("starts_on", v)} />
          </Field>
          <Field label={trc("To", "date")} required error={backwards ? tr("The leave ends before it starts.") : dateError.ends_on}>
            <DateField required min={f.starts_on || undefined} value={f.ends_on} onChange={(v) => setDate("ends_on", v)} />
          </Field>
          <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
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
          <div className="sm:col-span-2">
            <LeaveCost
              ask={{
                leave_type_id: f.leave_type_id || undefined,
                starts_on: f.starts_on || undefined,
                ends_on: f.ends_on || undefined,
                half_day_start: halfStart,
                half_day_end: halfEnd,
              }}
            />
          </div>
          <Field label={tr("Reason")} className="sm:col-span-2">
            <Textarea rows={2} maxLength={2000} value={f.reason} onChange={(e) => set("reason", e.target.value)} />
          </Field>
          {needsDocument && chosen && <LeaveEvidenceField upload={evidence.upload} typeName={chosen.name} />}
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={busy || !f.starts_on || !f.ends_on || backwards || (needsDocument && !evidence.picked)}
          >
            {tr("Send Request")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Overview ─────────────────────────────────────────────────────────────── */

/** A failed read, said as a failure with a way to try again. Never "nothing". */
function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <ErrorState
      message={message}
      action={
        <Button size="sm" variant="outline" onClick={onRetry}>
          {tr("Retry")}
        </Button>
      }
    />
  );
}

function Overview({
  d,
  canWrite,
  reviewsOff,
  onTab,
  onAnswer,
  onRequestLeave,
  onRequestAdvance,
  onSign,
}: {
  d: MyHrData;
  /** False when the account has no employee record: nothing here can be sent. */
  canWrite: boolean;
  /** The tenant has appraisals off: their read fails by design, not by fault. */
  reviewsOff: boolean;
  onTab: (t: MyHrTab) => void;
  onAnswer: (q: Query) => void;
  onRequestLeave: () => void;
  onRequestAdvance: () => void;
  onSign: (r: hrApi.AdvanceRequest) => void;
}) {
  const month = React.useMemo(thisMonthWindow, []);
  const attendance = useResource(() => hrApi.myAttendanceAnalytics(month), [month.from, month.to]);

  const openQueries = (d.queries.data || []).filter((q) => q.status === "OPEN");
  // A review needs the person either to rate themselves (round open) or to
  // answer it (released): the server says which.
  const toAnswer = (d.reviews.data || []).filter((r) => r.action);
  // The people who report to them, to rate or to answer (PAY-61).
  const toRate = (d.team.data || []).filter((r) => r.to_do).length;
  // An advance asked for and never signed goes nowhere: HR cannot see it yet.
  const toSign = d.requests.rows || [];
  // A paper HR asked for, or sent back: it has to come from the person.
  const toSend = (d.papers.data?.requests || []).filter(waitingOnMe);
  const balances = d.balances.data || [];
  const annual = balances.find((b) => b.code === "ANNUAL") || balances.find((b) => b.is_paid);
  const latest = (d.payslips.rows || [])[0];
  const owed = (d.advances.rows || []).reduce((t, a) => t + n(a.outstanding), 0);
  const k = attendance.data?.kpis;
  const waitingLoaded = !d.queries.loading && !d.reviews.loading && !d.team.loading && !d.requests.loading && !d.papers.loading;
  /*
   * A read that failed is not "nothing is waiting on you", and a failed read
   * of the advances is not "0 owed" in green. Both used to be drawn exactly so,
   * which is the one answer that must never be a guess.
   */
  const reviewsError = reviewsOff ? null : d.reviews.error || d.team.error;
  // An account with no employee record has no papers: the page says so above.
  const papersError = d.papers.errorCode === "NO_EMPLOYEE_RECORD" ? null : d.papers.error;
  const waitingError = d.queries.error || reviewsError || d.requests.error || papersError;
  const retryWaiting = () => {
    if (d.queries.error) d.queries.reload();
    if (reviewsError) {
      d.reviews.reload();
      d.team.reload();
    }
    if (d.requests.error) d.requests.reload();
    if (papersError) d.papers.reload();
  };
  const figuresError = d.balances.error || d.payslips.error || d.advances.error || attendance.error;
  const retryFigures = () => {
    if (d.balances.error) d.balances.reload();
    if (d.payslips.error) d.payslips.reload();
    if (d.advances.error) d.advances.reload();
    if (attendance.error) attendance.reload();
  };

  return (
    <div className="space-y-6">
      <Panel title={tr("Waiting on You")}>
        {waitingError ? (
          <LoadError message={waitingError} onRetry={retryWaiting} />
        ) : openQueries.length === 0 && toAnswer.length === 0 && toRate === 0 && toSign.length === 0 && toSend.length === 0 ? (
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
                    <span className="truncate text-sm font-medium text-foreground">{querySubject(q.subject, q.details)}</span>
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
                  {r.action === "self_assess" ? tr("Rate Yourself") : tr("Respond")}
                </Button>
              </li>
            ))}
            {toRate > 0 && (
              <li className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Pill tone="blue">{tr("Review")}</Pill>
                  <span className="truncate text-sm font-medium text-foreground">
                    {tn(toRate, "Your team: {{n}} review to rate or answer", "Your team: {{n}} reviews to rate or answer")}
                  </span>
                </div>
                <Button size="sm" variant="outline" onClick={() => onTab("reviews")}>
                  {tr("Rate Your Team")}
                </Button>
              </li>
            )}
            {toSign.map((r) => (
              <li key={r.salary_advance_request_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Pill tone="warn">{tr("Advance")}</Pill>
                  <span className="num truncate text-sm font-medium text-foreground">
                    {tv("Sign for your {{amount}} advance", { amount: money(r.amount, r.currency) })}
                  </span>
                </div>
                <Button size="sm" onClick={() => onSign(r)}>
                  {tr("Sign")}
                </Button>
              </li>
            ))}
            {toSend.map((r) => (
              <li key={r.request_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Pill tone={r.status === "REJECTED" ? "bad" : "warn"}>{tr("Document")}</Pill>
                  <span className="truncate text-sm font-medium text-foreground">{documentTypeName(r.name)}</span>
                </div>
                {/* @access:open opens the person's own Documents tab; sending their own papers takes no grant (employees.papers.self). */}
                <Button size="sm" variant="outline" onClick={() => onTab("documents")}>
                  {tr("Send")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {figuresError && <LoadError message={figuresError} onRetry={retryFigures} />}
      <KpiRow fit="content">
        <KpiTile
          label={tr("Leave Left")}
          value={annual ? daysText(annual.balance) : tr("None yet")}
          hint={annual ? tr(annual.name) : undefined}
          onClick={() => onTab("leave")}
        />
        <KpiTile
          label={tr("Last Net Pay")}
          value={latest ? money(latest.net_pay) : tr("None yet")}
          hint={latest ? periodLabel(latest.period_code) : undefined}
          onClick={() => onTab("pay")}
        />
        <KpiTile
          label={tr("Advance Owed")}
          value={d.advances.error ? "" : money(owed)}
          tone={d.advances.error ? "info" : owed > 0 ? "warn" : "ok"}
          onClick={() => onTab("pay")}
        />
        <KpiTile
          label={tr("Attendance This Month")}
          value={
            k && k.owed_settled_days
              ? tv("{{d}} of {{of}} days", { d: k.owed_attended_days ?? 0, of: k.owed_settled_days })
              : tr("No data")
          }
          tone={k && k.absent_days > 0 ? "warn" : "info"}
          onClick={() => onTab("attendance")}
        />
      </KpiRow>

      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={onRequestLeave}>{tr("Request Leave")}</Button>
          <Button variant="outline" onClick={onRequestAdvance}>
            {tr("Request an Advance")}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ── the other tabs ───────────────────────────────────────────────────────── */

/** Leave already started ends, it is not cancelled: the words of the window its button opens. */
const underWay = (l: Leave) => leavePhase(l) === "running";

function LeaveTab({
  onRequestLeave,
  balances,
  canWrite,
}: {
  balances: MyHrData["balances"];
  onRequestLeave: () => void;
  canWrite: boolean;
}) {
  const [view, setView] = useView(LEAVE_TABS, "balance");
  const [stopping, setStopping] = React.useState<Leave | null>(null);
  const refresh = useRefreshPaths();
  const toast = useToast();

  function stopped(l: Leave) {
    toast.success(l.status === "REQUESTED" ? tr("Request withdrawn") : underWay(l) ? tr("Leave ended early") : tr("Leave cancelled"));
    refresh("/leave/mine");
    balances.reload();
  }

  return (
    <div>
      {stopping && (
        <CancelLeaveDialog mine request={stopping} onClose={() => setStopping(null)} onDone={() => stopped(stopping)} />
      )}
      <SubTabs label={tr("Leave views")} views={LEAVE_TABS} value={view} onChange={setView} names={LEAVE_VIEW_LABEL} />
      {view === "balance" && (
        <>
          {canWrite && (
            <div className="mb-3 flex justify-end">
              <Button size="sm" onClick={onRequestLeave}>
                {tr("Request Leave")}
              </Button>
            </div>
          )}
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
            canWrite ? (
              <Button size="sm" onClick={onRequestLeave}>
                {tr("Request Leave")}
              </Button>
            ) : undefined
          }
        >
          {(rows) =>
            rows.map((l) => (
              <div key={l.leave_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {l.leave_type_name ? tr(l.leave_type_name) : leaveKindLabel(l.kind)}
                    </span>
                    <Pill tone={leaveStatusTone(l.status)}>{leaveStatusLabel(l.status)}</Pill>
                    {l.amount ? <span className="num text-sm">{money(l.amount)}</span> : null}
                  </div>
                  {l.status === "REQUESTED" && waitingText(l.approval) && (
                    // @prose:keep whose turn it is, the first thing asked about a request
                    <p className="mt-1 text-sm text-muted-foreground">{waitingText(l.approval)}</p>
                  )}
                  {(l.status === "CANCELLED" || l.booked_ends_on) && l.cancel_note && (
                    // @prose:keep the cancellation note is the record of why, not help text
                    <p className="mt-1 text-sm text-muted-foreground">{l.cancel_note}</p>
                  )}
                  {l.status === "REJECTED" && l.decision_note && (
                    // @prose:keep the reason given for the refusal, not help text
                    <p className="mt-1 text-sm text-muted-foreground">{l.decision_note}</p>
                  )}
                  {l.booked_ends_on && (
                    // @prose:keep what was approved before it was ended early
                    <p className="mt-1 text-xs text-muted-foreground">
                      {tv("Ended early. Approved to {{date}}, {{days}}", { date: dateFmt(l.booked_ends_on), days: daysText(l.booked_days) })}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="num text-xs text-muted-foreground">
                    {periodText(l.starts_on, l.ends_on)}
                    {Number(l.days) > 0 ? `, ${daysText(l.days)}` : ""}
                  </div>
                  {stoppable(l) && (
                    <Button size="sm" variant="outline" onClick={() => setStopping(l)}>
                      {l.status === "REQUESTED" ? tr("Withdraw Request") : underWay(l) ? tr("End Early") : tr("Cancel Leave")}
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
  // Neither does one with no set number of days: unpaid leave has no balance.
  const balances = (res.data || []).filter(
    (b) => b.limited !== false && (b.balance !== 0 || b.accrued !== 0 || b.taken !== 0),
  );
  return (
    <List res={{ ...res, data: balances }} empty={tr("No leave earned yet.")}>
      {(rows) => (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map((b) => (
            <div key={b.leave_type_id} className="lux-card flex items-baseline justify-between gap-3 p-4">
              <div>
                <p className="text-sm font-semibold text-foreground">{tr(b.name)}</p>
                {/* Where the number came from, so "you have 4 days" is never taken on trust.
                    Days given back, an opening balance brought in by an import and
                    corrections are all named, or the sum does not add up. */}
                <p className="text-xs text-muted-foreground">
                  {tv("{{label}}: {{value}}", { label: b.period_year, value: sourceText({ ...b, earned: b.accrued + b.carried }) })}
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
  canWrite,
  onRequestAdvance,
  onSign,
}: {
  d: MyHrData;
  canWrite: boolean;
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
          empty={tr("No payslip yet.")}
          emptyFiltered={tr("No payslip matches that.")}
        >
          {(rows) =>
            rows.map((p) => (
              <div key={p.payroll_run_item_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{periodLabel(p.period_code)}</span>
                  {p.status && (
                    <Pill tone={p.status === "DISBURSED" ? "ok" : "blue"}>{inContext(RUN_STATUS_LABEL, "payslip", p.status)}</Pill>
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
                    <Tooltip content={tr("Confirm Receipt")}>
                      <Button
                        size="icon"
                        variant="outline"
                        icon={null}
                        aria-label={tr("Confirm Receipt")}
                        loading={busy === `ack:${p.payroll_run_item_id}`}
                        disabled={!!busy}
                        onClick={() => void acknowledge(p)}
                      >
                        <SignatureIcon width={16} height={16} />
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip content={tr("Download PDF")}>
                    <Button
                      size="icon"
                      variant="outline"
                      icon={null}
                      aria-label={tr("Download PDF")}
                      loading={busy === p.payroll_run_item_id}
                      onClick={() => void download(p)}
                    >
                      <DownloadIcon width={16} height={16} />
                    </Button>
                  </Tooltip>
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
            canWrite ? (
              <Button size="sm" onClick={onRequestAdvance}>
                {tr("Request an Advance")}
              </Button>
            ) : undefined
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
                      <Pill tone={advanceTone(a.status)}>{inContext(ADVANCE_STATUS_LABEL, "advance", a.status)}</Pill>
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
  const refresh = useRefreshPaths();
  // One list. Each review carries its KPI lines (yours, the manager's, the
  // evidence), so there is no second place to look for the same thing.
  return (
    <div className="space-y-4">
    <TeamReviews team={d.team} onSaved={d.team.reload} />
    <PagedView<hrApi.MyReview>
      path="/appraisals/reviews/mine"
      searchLabel={tr("Search reviews")}
      years
      empty={tr("No review yet.")}
      emptyFiltered={tr("No review matches that.")}
    >
      {(rows) =>
        rows.map((r) => (
          <MyReviewCard
            key={r.appraisal_review_id}
            review={r}
            onSaved={() => {
              refresh("/appraisals/reviews/mine");
              d.reviews.reload();
            }}
          />
        ))
      }
    </PagedView>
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
                <span className="text-sm font-semibold text-foreground">{contractName(c)}</span>
                <Pill tone={contractTone(c.status)}>{labelFor(CONTRACT_STATUS_LABEL, c.status)}</Pill>
              </div>
              <div className="flex items-center gap-3">
                <div className="num text-xs text-muted-foreground">
                  {dateFmt(c.effective_on)}
                  {c.end_on ? ` ${tr("to")} ${dateFmt(c.end_on)}` : ""}
                </div>
                <Button
                  size="sm"
                  icon={null}
                  variant={c.status === "ISSUED" ? "default" : "outline"}
                  onClick={() => setReading(c.hr_contract_id)}
                >
                  {c.status === "ISSUED" ? tr("Read and Sign") : trc("Read", "action")}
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
                      <span className="text-sm font-semibold text-foreground">{querySubject(q.subject, q.details)}</span>
                      <Pill tone={severityTone(q.severity)}>{inContext(SEVERITY_LABEL, "severity", q.severity)}</Pill>
                      <Pill tone={queryTone(q.status)}>{inContext(QUERY_STATUS_LABEL, "query", q.status)}</Pill>
                    </div>
                    <div className="mt-1">
                      <QueryBody body={q.body} details={q.details} />
                    </div>
                    {q.response && (
                      <div className="mt-2 rounded-md border-l-2 border-primary bg-muted/40 px-3 py-1.5 text-sm">
                        <span className="micro mb-0.5 block">
                          {q.answer_recorded_by ? tr("Your Response, Written Down by HR") : tr("Your Response")}
                        </span>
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
                    <span className="text-sm font-semibold text-foreground">{sanctionTypeLabel(s.type)}</span>
                    {/* Lifted and in force looked the same (a pill of the type, only its
                        colour differing). The state is said in words. */}
                    <Pill tone={sanctionStatusTone(s.status, s.effective_date)}>{sanctionStatusLabel(s.status, s.effective_date)}</Pill>
                    {s.amount_xaf ? <span className="num text-sm font-semibold">{money(s.amount_xaf)}</span> : null}
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{writtenByPraxis(s.reason)}</p>
                </div>
                <div className="num text-right text-xs text-muted-foreground">
                  {periodText(s.effective_date, s.end_date)}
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
      if (next === tab) return;
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next === "overview") p.delete("tab");
          else p.set("tab", next);
          p.delete("view");
          p.delete("field");
          return p;
        },
        tabStep(),
      );
    },
    [setParams, tab],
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

  // `linked: false` only: a read that failed or has not answered is not "unlinked".
  const unlinked = d.me.data?.linked === false;
  const canWrite = !unlinked;
  // Appraisals switched off for the tenant: the tab goes, and a link to it says why.
  const reviewsOff = isFeatureDisabled(d.reviews.errorCode);
  const openQueries = (d.queries.data || []).filter((q) => q.status === "OPEN").length;
  const toAnswer = (d.reviews.data || []).filter((r) => r.action).length + (d.team.data || []).filter((r) => r.to_do).length;
  const toSign = (d.requests.rows || []).length;
  const toSend = (d.papers.data?.requests || []).filter(waitingOnMe).length;
  // A count on a tab only where it is something to DO, so a number always
  // means "go here".
  const count: Partial<Record<MyHrTab, number>> = {
    pay: toSign || undefined,
    reviews: toAnswer || undefined,
    discipline: openQueries || undefined,
    documents: toSend || undefined,
  };

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("My HR")}
        description={tr(
          "Your attendance, leave, pay, reviews, contracts, documents and disciplinary record. Only you and HR see this page.",
        )}
      />
      <HubTabs />
      {unlinked && (
        <div className="mb-4">
          <Callout tone="warn">{tr("Your account is not linked to an employee record. Ask HR to link it.")}</Callout>
        </div>
      )}
      <div className="mb-4">
        <SectionTabs
          label={tr("My HR sections")}
          value={tab}
          onChange={setTab}
          tabs={MY_HR_TABS.filter((t) => !(reviewsOff && t === "reviews")).map((t) => ({
            value: t,
            label: tr(TAB_LABEL[t]),
            count: count[t],
          }))}
        />
      </div>

      {tab === "overview" && (
        <Overview
          d={d}
          canWrite={canWrite}
          reviewsOff={reviewsOff}
          onTab={setTab}
          onAnswer={setAnswering}
          onRequestLeave={() => setRequestingLeave(true)}
          onRequestAdvance={requestAdvance}
          onSign={signAdvance}
        />
      )}
      {tab === "attendance" && <AttendanceHistory scope="self" />}
      {tab === "leave" && (
        <LeaveTab balances={d.balances} canWrite={canWrite} onRequestLeave={() => setRequestingLeave(true)} />
      )}
      {tab === "pay" && <PayTab d={d} canWrite={canWrite} onRequestAdvance={requestAdvance} onSign={signAdvance} />}
      {tab === "reviews" &&
        (reviewsOff ? (
          <Callout tone="info">{tr("Performance reviews are not turned on for your company.")}</Callout>
        ) : (
          <ReviewsTab d={d} />
        ))}
      {tab === "trainings" && <MyTrainingsTab />}
      {tab === "contracts" && <ContractsTab d={d} />}
      {tab === "documents" && <MyDocumentsTab res={d.papers} canWrite={canWrite} />}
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
