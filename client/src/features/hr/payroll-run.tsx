/**
 * One payroll run, on its own page (14790): /hr/payroll/runs/:runId, and the
 * same view inside Payroll's Current Run tab while a month is unfinished.
 *
 * ── WHAT THE PAGE ANSWERS, TOP TO BOTTOM ────────────────────────────────────
 *
 *   where is it          the lifecycle, OPEN to Paid, and the one or two
 *                        actions this reader may take next
 *   what is in the way   what changed since it was computed, or why it cannot be
 *                        computed as things stand
 *   can it go            the pre-flight list: a missing CNPS number, a
 *                        deduction with no legal instrument, a deduction the
 *                        law capped. Each one filters the table to its people.
 *   what does it cost    gross, net, the employer's cost, against last month
 *   who is owed what     CNPS, the tax office, the employees, and what the
 *                        employer keeps. The four add back to the employer's
 *                        cost to the franc, and the panel says so.
 *   each person          a row each; a click opens the payslip in a side panel,
 *                        deep-linked as ?employee=, with previous and next
 *
 * Every figure comes from the slips the run stored (payroll.summary folds
 * them on the server). Nothing here recomputes a tax: a page that disagreed
 * with the payslip would be worse than no page.
 */
import * as React from "react";
import { RequestPaymentButton } from "@/features/costing/request-payment-button";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { tr, tv, currentLocale } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { Panel } from "@/components/ui/panel";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { StepBar } from "@/components/ui/workflow";
import { AccessLink } from "@/components/ui/access-link";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { getApplyOptions } from "@/lib/my-signature-api";
import { DataList, type Column } from "@/components/data-list";
import { RecordDetails } from "@/components/record-details";
import { useResource, errMsg } from "@/lib/use-resource";
import { ApiError } from "@/lib/api-client";
import { num, dateFmt, dateDmy } from "@/lib/format";
import * as api from "@/lib/hr-api";
import type { SigningProof } from "@/lib/signing-proof";
import { useCan } from "@/lib/route-access";
import { isEditing } from "@/lib/is-editing";
import { testNoEmailDone, testNoEmailTitle, testSendsNoEmail } from "@/lib/test-mail";
import { transitionActions } from "@praxis/shared";
import { PayrollLeftOff } from "./payroll-left-off";
import { BonusReminder } from "./attendance-bonus";
import {
  DEDUCTION_KIND_LABEL,
  runStatus,
  RUN_STATUS_TONE,
  francs,
  nameList,
  payrollErrMsg,
  periodLabel,
  refusalText,
} from "./payroll-shared";
import { daysText } from "./leave-model";
import { PayrollPayment } from "./payroll-payment";
import { PayListButton } from "./payroll-pay-list";
import { PayslipCorrection } from "./payroll-correction";

/* ── shared bits ──────────────────────────────────────────────────────────── */

const STEPS = ["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED", "DISBURSED"];

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

/** The last day of a "YYYY-MM" month, ISO, as the server dates the entry. */
function monthEnd(periodCode?: string | null): string {
  const [y, m] = String(periodCode || "").split("-").map(Number);
  if (!y || !m) return "";
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** A change, signed, in whole francs. */
function signed(v: number): string {
  const r = Math.round(v);
  if (r === 0) return "0";
  return `${r > 0 ? "+" : "-"}${Math.abs(r).toLocaleString(currentLocale())}`;
}

/* ── the actions ──────────────────────────────────────────────────────────── */

type Act = {
  key: string;
  label: string;
  kind: "compute" | "status";
  to?: string;
  variant?: "default" | "outline";
};
function actionsFor(status: string): Act[] {
  switch (status) {
    case "OPEN":
      return [{ key: "compute", label: tr("Compute Payslips"), kind: "compute" }];
    case "COMPUTED":
      return [
        { key: "compute", label: tr("Recompute"), kind: "compute", variant: "outline" },
        { key: "submit", label: tr("Submit for Approval"), kind: "status", to: "SUBMITTED" },
      ];
    case "SUBMITTED":
      return [
        { key: "reject", label: tr("Reject"), kind: "status", to: "REJECTED", variant: "outline" },
        { key: "approve", label: tr("Approve"), kind: "status", to: "APPROVED" },
      ];
    case "APPROVED":
      return [
        { key: "reject", label: tr("Reject"), kind: "status", to: "REJECTED", variant: "outline" },
        { key: "validate", label: tr("Validate and Post"), kind: "status", to: "VALIDATED" },
      ];
    // VALIDATED → DISBURSED is not a button any more (TRX-33): validating asks
    // Finance to pay the run (BIL-09), and it turns Paid when that payment
    // request is disbursed (BUILD_CONVENTIONS §1.1).
    default:
      return [];
  }
}

/* ── pre-flight ───────────────────────────────────────────────────────────── */

/** The warning codes behind each check, mirroring payroll.summary CHECKS. */
const CHECK_CODES: Record<string, string[]> = {
  base_salary: ["NO_BASE_SALARY"],
  cnps_number: ["NO_CNPS_NUMBER"],
  legal_instrument: ["NO_INSTRUMENT", "COURT_ORDER_MISSING"],
  deductions_taken: ["CAPPED_BY_LAW", "CAPPED_BY_NET"],
  withholding: ["WITHHOLDING_SHORTFALL"],
  one_off_dated: ["ONE_OFF_UNDATED"],
  advance_paid: ["ADVANCE_NOT_PAID"],
};
/** What each check says, passed and failed. Messages, so sentence case. */
const CHECK_TEXT: Record<string, { ok: string; bad: string }> = {
  computed: { ok: "Payslips computed", bad: "Not computed yet" },
  attendance: { ok: "Attendance reconciled", bad: "Attendance was not reconciled, so no lateness or absence was applied" },
  base_salary: { ok: "Every employee has a base salary", bad: "{{n}} without a base salary" },
  cnps_number: { ok: "Every employee has a CNPS number", bad: "{{n}} without a CNPS number" },
  legal_instrument: { ok: "Every deduction has its legal instrument", bad: "{{n}} with a deduction and no legal instrument" },
  deductions_taken: { ok: "Every deduction taken in full", bad: "{{n}} with a deduction cut by the legal cap or by the net" },
  withholding: { ok: "Pay covers every withholding", bad: "{{n}} whose pay does not cover the withholding" },
  one_off_dated: { ok: "Every one-off allowance is dated", bad: "{{n}} with an undated one-off allowance" },
  advance_paid: { ok: "Every advance due was paid out", bad: "{{n}} with an advance nobody has paid out, so nothing is taken back" },
};
/** The attendance check counts days once the month's days are known (PAY-44). */
function checkText(c: api.PayrollSummary["checks"][number]): string {
  if (c.key === "attendance" && !c.ok && c.days) {
    return c.days.read === 0
      ? tv("No attendance for any of the {{n}} days of the month, so no lateness or absence was applied", { n: c.days.expected })
      : tv("{{n}} of the month's {{of}} days have no attendance. What they show later comes off the next payroll", { n: c.count, of: c.days.expected });
  }
  const text = CHECK_TEXT[c.key];
  return c.ok ? tr(text.ok) : tv(text.bad, { n: c.count });
}
/** One line per warning, for the side panel. */
const WARNING_TEXT: Record<string, string> = {
  NO_BASE_SALARY: "No base salary on the employee record.",
  NO_CNPS_NUMBER: "No CNPS number on the employee record.",
  NO_INSTRUMENT: "No signed assignment or court order on file for this deduction.",
  COURT_ORDER_MISSING: "A court attachment with no court order on file.",
  CAPPED_BY_LAW: "Cut to the share of pay the law allows (décret 94/197).",
  CAPPED_BY_NET: "Cut to what the net pay could cover.",
  WITHHOLDING_SHORTFALL: "The pay does not cover the statutory withholding.",
  ONE_OFF_UNDATED: "A one-off allowance with no date, so it was not paid.",
  ADVANCE_NOT_PAID: "This advance has not been paid out yet, so nothing is taken back for it.",
};

function Preflight({
  summary,
  filter,
  onFilter,
}: {
  summary: api.PayrollSummary;
  filter: string | null;
  onFilter: (key: string | null) => void;
}) {
  const failing = summary.checks.filter((c) => !c.ok).length;
  return (
    <Panel
      title={tr("Pre-flight Checks")}
      action={
        <Pill tone={failing ? "warn" : "ok"}>
          {failing ? tv("{{n}} to look at", { n: failing }) : tr("All clear")}
        </Pill>
      }
    >
      <ul className="space-y-1">
        {summary.checks.map((c) => {
          if (!CHECK_TEXT[c.key]) return null;
          const clickable = !c.ok && !!CHECK_CODES[c.key];
          const body = (
            <>
              <span
                aria-hidden
                className={cn(
                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                  c.ok ? "bg-[rgb(var(--ok))]" : "bg-[rgb(var(--warn))]",
                )}
              />
              <span className={cn("text-sm", c.ok ? "text-muted-foreground" : "text-foreground")}>
                {checkText(c)}
              </span>
            </>
          );
          return (
            <li key={c.key}>
              {clickable ? (
                <button
                  type="button"
                  aria-pressed={filter === c.key}
                  onClick={() => onFilter(filter === c.key ? null : c.key)}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-accent",
                    filter === c.key && "bg-accent",
                  )}
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-start gap-2 px-2 py-1">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/* ── who is owed what ─────────────────────────────────────────────────────── */

const REMIT_LABEL: Record<string, string> = {
  pension: "Old Age Pension",
  family: "Family Allowances",
  injury: "Work Injury",
  irpp: "IRPP",
  cac: "CAC",
  cfc: "Crédit Foncier (CFC)",
  fne: "FNE",
  rav: "Audiovisual Fee (RAV)",
  tdl: "Local Development Tax (TDL)",
};

function RemitGroup({
  title,
  lines,
  total,
}: {
  title: string;
  lines: { key: string; employee: number; employer: number; total: number }[];
  total: number;
}) {
  return (
    <tbody>
      <tr>
        <th scope="rowgroup" colSpan={4} className="pb-1 pt-3 text-left text-micro uppercase text-muted-foreground">
          {title}
        </th>
      </tr>
      {lines
        .filter((l) => l.total !== 0)
        .map((l) => (
          <tr key={l.key} className="border-t border-border/60">
            <th scope="row" className="py-1 pr-2 text-left font-normal">
              {tr(REMIT_LABEL[l.key] || l.key)}
            </th>
            <td className="num py-1 text-right text-muted-foreground">{l.employee ? num(l.employee) : ""}</td>
            <td className="num py-1 text-right text-muted-foreground">{l.employer ? num(l.employer) : ""}</td>
            <td className="num py-1 text-right">{num(l.total)}</td>
          </tr>
        ))}
      <tr className="border-t">
        <th scope="row" className="py-1 pr-2 text-left font-semibold">
          {tr("Total")}
        </th>
        <td />
        <td />
        <td className="num py-1 text-right font-semibold">{num(total)}</td>
      </tr>
    </tbody>
  );
}

function Remittance({ summary }: { summary: api.PayrollSummary }) {
  const r = summary.remittance;
  return (
    <Panel title={tr("Who Is Owed What")} subtitle={tr("XAF")}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-micro uppercase text-muted-foreground">
            <th scope="col" className="text-left font-normal">
              <span className="sr-only">{tr("Item")}</span>
            </th>
            <th scope="col" className="text-right font-normal">{tr("Employee")}</th>
            <th scope="col" className="text-right font-normal">{tr("Employer")}</th>
            <th scope="col" className="text-right font-normal">{tr("Total")}</th>
          </tr>
        </thead>
        <RemitGroup title={tr("CNPS")} lines={r.cnps.lines} total={r.cnps.total} />
        <RemitGroup title={tr("Tax Office")} lines={r.tax.lines} total={r.tax.total} />
        <tbody>
          <tr>
            <th scope="rowgroup" colSpan={4} className="pb-1 pt-3 text-left text-micro uppercase text-muted-foreground">
              {tr("Employees")}
            </th>
          </tr>
          <tr className="border-t border-border/60">
            <th scope="row" className="py-1 pr-2 text-left font-normal">{tr("Net Pay")}</th>
            <td />
            <td />
            <td className="num py-1 text-right">{num(r.net_pay)}</td>
          </tr>
          {r.retained > 0 && (
            <tr className="border-t border-border/60">
              <th scope="row" className="py-1 pr-2 text-left font-normal">{tr("Kept by the Employer")}</th>
              <td />
              <td />
              <td className="num py-1 text-right text-muted-foreground">{num(r.retained)}</td>
            </tr>
          )}
          <tr className="border-t-2">
            <th scope="row" className="py-1.5 pr-2 text-left font-semibold">{tr("Employer Cost")}</th>
            <td />
            <td />
            <td className="num py-1.5 text-right font-semibold">{num(summary.totals.employer_cost)}</td>
          </tr>
        </tbody>
      </table>
      {!r.balances && (
        <div className="mt-3">
          <Callout tone="warn" title={tr("These do not add back to the employer cost")}>
            <span className="mt-0.5 block">
              {tr("A payslip's withholding is larger than its pay. Open the flagged employees.")}
            </span>
          </Callout>
        </div>
      )}
    </Panel>
  );
}

/* ── the month against the last one ───────────────────────────────────────── */

function Change({ summary, items }: { summary: api.PayrollSummary; items: api.PayrollItem[] }) {
  const c = summary.change;
  if (!c) return null;
  const names = (ids: string[]) =>
    ids
      .map((id) => items.find((i) => i.employee_id === id)?.employee_name)
      .filter(Boolean)
      .join(", ");
  return (
    <Panel title={tr("Against Last Month")} subtitle={periodLabel(c.period_code)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{tr("Headcount")}</dt>
        <dd className="num text-right">
          {num(c.headcount.before)} → {num(c.headcount.now)}
        </dd>
        <dt className="text-muted-foreground">{tr("Gross")}</dt>
        <dd className="num text-right">{signed(c.gross.delta)}</dd>
        <dt className="text-muted-foreground">{tr("Net Pay")}</dt>
        <dd className="num text-right">{signed(c.net.delta)}</dd>
        <dt className="text-muted-foreground">{tr("Joined")}</dt>
        <dd className="text-right">
          {c.joiners.length ? `${num(c.joiners.length)}: ${names(c.joiners)}` : "0"}
        </dd>
        <dt className="text-muted-foreground">{tr("Left")}</dt>
        <dd className="text-right">
          {c.leavers.length ? [num(c.leavers.length), (c.leaver_names ?? []).join(", ")].filter(Boolean).join(": ") : "0"}
        </dd>
        <dt className="text-muted-foreground">{tr("Paid Differently")}</dt>
        <dd className="num text-right">{num(c.moved)}</dd>
      </dl>
    </Panel>
  );
}

/* ── the payslip, in a side panel ─────────────────────────────────────────── */

function Line({
  label,
  value,
  detail,
  strong,
  muted,
}: {
  label: React.ReactNode;
  value: number | null;
  detail?: React.ReactNode;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-1", strong && "border-t pt-1.5 font-semibold")}>
      <div className="min-w-0">
        <div className={cn("text-sm", muted && "text-muted-foreground")}>{label}</div>
        {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
      </div>
      <div className={cn("num shrink-0 text-sm", muted && "text-muted-foreground")}>
        {value == null ? "" : num(Math.round(value))}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-0.5">
      <h3 className="text-micro uppercase text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function PayslipBody({ item, sent }: { item: api.PayrollItem; sent: boolean }) {
  const s = item.breakdown || {};
  const ee = s.employee || {};
  const er = s.employer || {};
  const att = s.attendance;
  const days = s.employment;
  const partial = days && days.days < days.period_days;
  const deductions = (s.post_tax_deductions || []).filter((d) => d.amount > 0 || d.requested);
  const warnings = (s.warnings || []).filter((w) => WARNING_TEXT[w.code]);

  return (
    <div className="space-y-5">
      {warnings.length > 0 && (
        <Callout tone="warn" title={sent ? tr("Noted when this pay was calculated") : tr("Look at this before submitting")}>
          <ul className="list-disc space-y-0.5 pl-4">
            {warnings.map((w, i) => (
              <li key={`${w.code}-${i}`}>
                {w.label ? `${w.label}: ` : ""}
                {tr(WARNING_TEXT[w.code])}
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <Group title={tr("Pay")}>
        <Line
          label={tr("Base Salary")}
          value={s.base ?? null}
          detail={partial ? tv("{{d}} of {{of}} days", { d: days!.days, of: days!.period_days }) : undefined}
        />
        {(s.cash_lines || []).map((l, i) => (
          <Line
            key={`c${i}`}
            label={l.label}
            value={l.amount}
            detail={l.taxable === false ? tr("Not taxed") : undefined}
          />
        ))}
        {(s.benefits_in_kind || []).map((l, i) => (
          <Line key={`k${i}`} label={l.label} value={l.amount} detail={tr("In kind, taxed, not paid in cash")} muted />
        ))}
        {n(s.absence_deduction) > 0 && (
          <Line
            label={tr("Absence and Lateness")}
            value={-n(s.absence_deduction)}
            detail={att ? tv("{{late}} late, {{absent}} absent", { late: att.late_days, absent: att.absent_days }) : undefined}
          />
        )}
        {n(s.unpaid_leave_deduction) > 0 && (
          <Line
            label={tr("Unpaid Leave")}
            value={-n(s.unpaid_leave_deduction)}
            detail={att ? daysText(att.unpaid_leave_days) : undefined}
          />
        )}
        {(s.late_time_off || []).map((l, i) => (
          <Line
            key={`l${i}`}
            label={
              l.kind === "UNPAID_LEAVE"
                ? tv("Unpaid Leave, {{month}}", { month: periodLabel(l.period) })
                : tv("Absence and Lateness, {{month}}", { month: periodLabel(l.period) })
            }
            value={-n(l.amount)}
            detail={[
              n(l.amount) < 0 ? tr("Given back: that payroll took too much") : tr("Known after that payroll was prepared"),
              l.days ? daysText(Math.abs(l.days)) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
        <Line label={tr("Gross Pay")} value={n(s.gross)} strong />
      </Group>

      <Group title={tr("Statutory Deductions")}>
        <Line label={tr("CNPS Pension")} value={n(ee.cnps_pension)} />
        <Line label={tr("IRPP")} value={n(ee.irpp)} />
        <Line label={tr("CAC")} value={n(ee.cac)} />
        <Line label={tr("Crédit Foncier (CFC)")} value={n(ee.cfc)} />
        {n(ee.rav) > 0 && <Line label={tr("Audiovisual Fee (RAV)")} value={n(ee.rav)} />}
        {n(ee.tdl) > 0 && <Line label={tr("Local Development Tax (TDL)")} value={n(ee.tdl)} />}
        <Line label={tr("Total")} value={n(s.total_employee_deductions)} strong />
      </Group>

      {deductions.length > 0 && (
        <Group title={tr("Other Deductions")}>
          {deductions.map((d, i) => (
            <Line
              key={`d${i}`}
              label={d.kind ? `${tr(DEDUCTION_KIND_LABEL[d.kind as api.DeductionKind] || d.label)}` : d.label}
              value={d.amount}
              detail={[
                d.reason,
                d.requested && d.amount < d.requested ? tv("{{a}} of {{r}} due", { a: num(d.amount), r: num(d.requested) }) : null,
                d.outstanding_after != null
                  ? d.outstanding_after > 0
                    ? tv("{{x}} still owed", { x: num(d.outstanding_after) })
                    : tr("Settled")
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Group>
      )}

      <div className="flex items-baseline justify-between rounded-lg bg-muted/50 px-3 py-2.5">
        <span className="font-semibold">{tr("Net Pay")}</span>
        <span className="num text-title font-semibold">{francs(s.net_pay)}</span>
      </div>

      <Group title={tr("Employer Contributions")}>
        <Line label={tr("CNPS Pension")} value={n(er.pension)} />
        <Line label={tr("Family Allowances")} value={n(er.family)} />
        <Line label={tr("Work Injury")} value={n(er.injury)} />
        <Line label={tr("Crédit Foncier (CFC)")} value={n(er.cfc)} />
        <Line label={tr("FNE")} value={n(er.fne)} />
        <Line label={tr("Employer Cost")} value={n(s.employer_cost)} strong />
      </Group>

      {s.ytd && (
        <Group title={tr("Year to Date")}>
          <Line label={tr("Gross")} value={s.ytd.gross} />
          <Line label={tr("Taxable")} value={s.ytd.taxable} />
          <Line label={tr("CNPS Pension")} value={s.ytd.cnps} />
          <Line label={tr("IRPP and CAC")} value={s.ytd.irpp} />
          <Line label={tr("Net Pay")} value={s.ytd.net} strong />
        </Group>
      )}
    </div>
  );
}

function PayslipPanel({
  items,
  employeeId,
  sent,
  onOpen,
  onClose,
  extra,
}: {
  items: api.PayrollItem[];
  employeeId: string;
  /** The run has been submitted, so nothing is left to check before that. */
  sent: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** Under the payslip: how a paid one is put right. */
  extra?: (item: api.PayrollItem) => React.ReactNode;
}) {
  const idx = items.findIndex((i) => i.employee_id === employeeId);
  const item = idx >= 0 ? items[idx] : null;
  const prev = idx > 0 ? items[idx - 1] : null;
  const next = idx >= 0 && idx < items.length - 1 ? items[idx + 1] : null;

  // Arrow keys step through the run, the way a payroll officer reads it.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditing(e.target)) return;
      if (e.key === "ArrowLeft" && prev) onOpen(prev.employee_id);
      if (e.key === "ArrowRight" && next) onOpen(next.employee_id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, onOpen]);

  if (!item) return null;
  return (
    <Modal
      open
      onClose={onClose}
      placement="right"
      size="lg"
      title={item.employee_name || tr("Employee")}
      description={[item.job_title, item.staff_no].filter(Boolean).join(" · ") || undefined}
      headerRight={
        <div className="flex items-center gap-1">
          <span className="num mr-1 text-xs text-muted-foreground">
            {idx + 1}/{items.length}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={!prev}
            aria-label={tr("Previous employee")}
            onClick={() => prev && onOpen(prev.employee_id)}
          >
            ‹
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!next}
            aria-label={tr("Next employee")}
            onClick={() => next && onOpen(next.employee_id)}
          >
            ›
          </Button>
        </div>
      }
      footer={
        <>
          <AccessLink
            to={`/hr/employees?focus=${encodeURIComponent(item.employee_id)}`}
            className="mr-auto text-sm text-primary-ink underline-offset-2 hover:underline"
          >
            {tr("Open Employee")}
          </AccessLink>
          {item.payroll_run_item_id && (
            <DocButton
              docType="PAYSLIP"
              id={item.payroll_run_item_id}
              title={`${tr("Payslip")} ${item.employee_name || ""}`.trim()}
              label={tr("Payslip PDF")}
              variant="default"
            />
          )}
        </>
      }
    >
      <div className="space-y-5">
        <PayslipBody item={item} sent={sent} />
        {extra?.(item)}
      </div>
    </Modal>
  );
}

/* ── the view ─────────────────────────────────────────────────────────────── */

export function RunView({
  runId,
  embedded = false,
  onChanged,
}: {
  runId: string;
  /** Inside Payroll's Current Run tab rather than on its own page. */
  embedded?: boolean;
  /** Tell the host the run moved, so a list beside it can refresh. */
  onChanged?: () => void;
}) {
  const can = useCan("MOD-17");
  const toast = useToast();
  const navigate = useNavigate();
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const [confirmSign, signUi] = useSigningProof();
  const [params, setParams] = useSearchParams();
  const run = useResource(() => api.getPayrollRun(runId), [runId]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Why the payroll could not be posted, in the server's plain words (PAY-03).
  // Kept apart from `error` so it is shown as what it is: the run did not move.
  const [notPosted, setNotPosted] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<string | null>(null);

  const d = run.data;
  const items = React.useMemo(() => d?.items || [], [d]);
  const summary = d?.summary;
  const month = periodLabel(d?.period_code);
  // A month that ends before the books start is paid without a ledger entry,
  // by decision (PAY-01); any other validated run must have one.
  const beforeBooks = !!d?.books_start && monthEnd(d?.period_code) < d.books_start;
  const unposted = !!d && (d.status === "VALIDATED" || d.status === "DISBURSED") && !d.entry_id;
  // Not a payslip for a role that does not see pay, whatever the link says.
  const openEmployee = d?.pay_hidden ? null : params.get("employee");

  const open = React.useCallback(
    (employeeId: string) => {
      const first = !params.get("employee");
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set("employee", employeeId);
          return p;
        },
        // The first open is a step Back can undo; stepping through the run is not.
        { replace: !first },
      );
    },
    [params, setParams],
  );
  const close = React.useCallback(() => {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("employee");
        return p;
      },
      { replace: true },
    );
  }, [setParams]);

  const flagged = React.useMemo(() => {
    if (!filter || !summary) return null;
    const codes = new Set(CHECK_CODES[filter] || []);
    return new Set(summary.warnings.filter((w) => codes.has(w.code)).map((w) => w.employee_id));
  }, [filter, summary]);
  const rows = flagged ? items.filter((i) => flagged.has(i.employee_id)) : items;

  async function act(a: Act) {
    if (!d) return;
    if (a.key === "reject") {
      const ok = await confirm({
        title: tv("Reject the {{month}} payroll?", { month }),
        body: tr("The run stops here and nothing is posted. Starting the month again reopens it and computes it from scratch."),
        confirmLabel: tr("Reject Run"),
        cancelLabel: tr("Keep It"),
        destructive: true,
      });
      if (!ok) return;
    }
    let proof: SigningProof | null = null;
    if (a.key === "validate") {
      // Validating seals every payslip in YOUR name, with the company seal
      // (14820). Say so before, when you have not been given the seal.
      const opts = await getApplyOptions("PAYSLIP").catch(() => {
        /* @silent:parse: without the options the dialog only loses its
           warning about the seal; the server still decides what is sealed. */
        return null;
      });
      const seals = Array.isArray(opts?.seals) ? opts.seals : null;
      const hasSeal = !!seals && seals.some((x) => x.entity_id === d.entity_id);
      const ok = await confirm({
        title: beforeBooks ? tv("Validate the {{month}} payroll?", { month }) : tv("Validate and post the {{month}} payroll?", { month }),
        body: (
          <div className="space-y-2">
            <p>
              {beforeBooks
                ? tv("{{month}} is before your books start on {{date}}, so it is not posted. Its amounts belong in the opening balances.", { month, date: dateDmy(d.books_start) })
                : tv("This posts the payroll journal for {{amount}} to the ledger.", { amount: francs(summary?.totals.employer_cost) })}
            </p>
            <p>{tr("It also settles this month's deduction instalments. Until the money goes out, somebody who approves payroll can still cancel it.")}</p>
            <p>{tr("Its payment request is prepared, and waits for approval.")}</p>
            <p>{tr("Every payslip is sealed in your name.")}</p>
            {seals && !hasSeal && (
              <p className="text-warn">
                {tr("You have not been given this company's seal, so the payslips will be validated without it.")}
              </p>
            )}
          </div>
        ),
        confirmLabel: tr("Validate and Post"),
        cancelLabel: tr("Not Yet"),
        destructive: true,
      });
      if (!ok) return;
      // One confirmation for the run, against its first payslip (the server
      // settles it against the same one: payslip.seal settleForRun).
      const first = items.map((i) => i.payroll_run_item_id).filter((x): x is string => !!x).sort()[0];
      if (first) {
        proof = await confirmSign({ entityRef: `payslip:${first}`, docType: "PAYSLIP" });
        if (!proof) return;
      }
    }
    if (a.key === "paid") {
      const ok = await confirm({
        title: tv("Mark the {{month}} payroll as paid?", { month }),
        body: testSendsNoEmail()
          ? tr("Every payslip will show today as the payment date. This is Test mode, so the payslips are not emailed to anyone.")
          : tr("Every payslip will show today as the payment date."),
        confirmLabel: tr("Mark as Paid"),
        cancelLabel: tr("Cancel"),
      });
      if (!ok) return;
    }
    setBusy(a.key);
    setError(null);
    setNotPosted(null);
    try {
      if (a.kind === "compute") {
        const out = await api.computePayroll(runId);
        toast.success(out.item_count === 1 ? tr("1 payslip computed") : tv("{{n}} payslips computed", { n: out.item_count }));
      } else {
        const out = await api.setPayrollStatus(runId, a.to!, proof);
        const sealing = out.sealing;
        if (sealing && sealing.failed > 0) {
          toast.error(
            sealing.reason === "COMPANY_SEAL_REQUIRED"
              ? tr("Validated. The payslips are not sealed: you have not been given this company's seal.")
              : sealing.failed === 1
                ? tr("Validated. 1 payslip could not be sealed.")
                : tv("Validated. {{n}} payslips could not be sealed.", { n: sealing.failed }),
          );
        } else if (sealing && sealing.sealed > 0) {
          toast.success(sealing.sealed === 1 ? tr("1 payslip sealed") : tv("{{n}} payslips sealed", { n: sealing.sealed }));
        }
        // Validating asks Finance for the money in the same step (BIL-09).
        if (out.payment?.error) {
          toast.error(tv("Validated, but its payment is not requested yet: {{reason}}", { reason: tr(out.payment.error) }));
        } else if (out.payment) {
          toast.success(tv("Payment request {{number}} is waiting for approval", { number: out.payment.doc_number || "" }));
        }
        if (a.to === "DISBURSED") {
          if (testSendsNoEmail()) toast.info(testNoEmailDone());
          else toast.success(tr("Sending the payslips by email"));
        }
      }
      run.reload();
      onChanged?.();
    } catch (e) {
      if (e instanceof ApiError && e.code === "PAYROLL_NOT_POSTED") setNotPosted(errMsg(e));
      else setError(payrollErrMsg(e));
      // Somebody's record moved while the page was open: show who.
      if (e instanceof ApiError && e.code === "RUN_OUT_OF_DATE") run.reload();
    } finally {
      setBusy(null);
    }
  }

  /** Post the entry of a run validated without one (PAY-01). Once only. */
  async function postToLedger() {
    if (!d) return;
    const ok = await confirm({
      title: tv("Post the {{month}} payroll to the ledger?", { month }),
      body: tv("This posts the payroll journal for {{amount}}. A run is posted once.", { amount: francs(summary?.totals.employer_cost) }),
      confirmLabel: tr("Post to the Ledger"),
      cancelLabel: tr("Not Yet"),
    });
    if (!ok) return;
    setBusy("post");
    setError(null);
    setNotPosted(null);
    try {
      await api.postPayrollToLedger(runId);
      toast.success(tr("The payroll is posted to the ledger"));
      run.reload();
      onChanged?.();
    } catch (e) {
      setNotPosted(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** Take back a validated payroll nobody has paid, and open the month again (PAY-04). */
  async function cancelRun() {
    const reason = await prompt({
      title: tv("Cancel the {{month}} payroll?", { month }),
      description: d?.entry_id
        ? tr("Its entry is reversed, its payment request is rejected and its payslips are withdrawn. The month opens again, to be computed afresh.")
        : tr("Its payment request is rejected and its payslips are withdrawn. The month opens again, to be computed afresh."),
      label: tr("Reason"),
      hint: tr("It stays on the payroll."),
      multiline: true,
      confirmLabel: tr("Cancel This Payroll"),
      cancelLabel: tr("Keep It"),
      validate: (v) => (v.trim() ? null : tr("Say why.")),
    });
    if (!reason) return;
    setBusy("cancel");
    setError(null);
    try {
      await api.cancelPayrollRun(runId, reason);
      toast.success(tv("The {{month}} payroll is cancelled. Compute it again when you are ready.", { month }));
      run.reload();
      onChanged?.();
    } catch (e) {
      setError(payrollErrMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** Remove a month started by mistake (PAY-16). */
  async function discard() {
    const ok = await confirm({
      title: tv("Discard the {{month}} payroll?", { month }),
      body: tr("The month and its payslips are removed. Nothing was sent for approval or posted, and you can start the month again."),
      confirmLabel: tr("Discard Payroll"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    setBusy("discard");
    setError(null);
    try {
      await api.discardPayrollRun(runId);
      toast.success(tv("The {{month}} payroll is discarded", { month }));
      onChanged?.();
      if (!embedded) navigate("/hr/payroll");
    } catch (e) {
      setError(payrollErrMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function restart() {
    if (!d?.entity_id) return;
    setBusy("restart");
    setError(null);
    try {
      await api.createPayrollRun({ entity_id: d.entity_id, period_code: d.period_code });
      run.reload();
      onChanged?.();
    } catch (e) {
      setError(payrollErrMsg(e));
    } finally {
      setBusy(null);
    }
  }

  if (run.error) return <ErrorState message={run.error} />;
  if (!d) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  // Computing is `edit`; a status change asks for whatever its target state
  // asks for on the route. A clerk who may submit is not shown Approve.
  // While its approval chain is open, the run is decided in Approvals, where
  // the chain's order and maker-checker apply (APR-02). Approve and Reject here
  // would only be refused.
  const waiting = d.status === "SUBMITTED" && d.pending_approval ? d.pending_approval : null;
  const offered = actionsFor(d.status)
    .filter((a) => !(waiting && (a.to === "APPROVED" || a.to === "REJECTED")))
    // A company payroll cannot prepare is refused every time: not offered.
    .filter((a) => !(a.kind === "compute" && d.blocked?.code === "PAYROLL_COUNTRY"))
    .filter((a) =>
      can(a.kind === "compute" ? "edit" : transitionActions.actionFor(transitionActions.payrollStatus, a.to)),
    );
  // A payroll whose figures moved is computed again before anybody is asked to
  // approve it: the server refuses the rest, so it is not offered (PAY-13).
  const changed = d.changed || [];
  const stale = changed.length > 0 || !!d.blocked;
  const validated = d.status === "VALIDATED" || d.status === "DISBURSED";
  const payment = d.payment || null;
  const canCancel = d.status === "VALIDATED" && can("approve") && !(payment && payment.paid > 0);
  const canDiscard = (d.status === "OPEN" || d.status === "COMPUTED") && !d.cancelled_at && can("edit");
  const Heading = embedded ? "h2" : "h1";
  const t = summary?.totals;
  const change = summary?.change;

  const correctionOf = (item: api.PayrollItem) =>
    d.status === "DISBURSED" ? (
      <PayslipCorrection
        item={item}
        period={d.period_code}
        correction={d.corrections?.find((c) => c.payroll_run_item_id === item.payroll_run_item_id)}
        canCorrect={can("approve")}
        onChanged={run.reload}
      />
    ) : null;

  const allCols: Column<api.PayrollItem>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (it) => {
        const w = it.breakdown?.warnings?.length || 0;
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <span className="truncate">{it.employee_name || tr("Unknown")}</span>
              {w > 0 && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-[rgb(var(--warn))]"
                  role="img"
                  aria-label={tv("{{n}} to look at", { n: w })}
                />
              )}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {[it.job_title, it.staff_no].filter(Boolean).join(" · ")}
            </div>
          </div>
        );
      },
    },
    {
      key: "days",
      label: tr("Days"),
      className: "num text-right",
      render: (it) => {
        const e = it.breakdown?.employment;
        return e ? `${e.days}/${e.period_days}` : "";
      },
    },
    { key: "gross", label: tr("Gross"), className: "num text-right", render: (it) => num(Math.round(n(it.gross))) },
    {
      key: "statutory",
      label: tr("Statutory"),
      className: "num text-right",
      render: (it) => num(Math.round(n(it.breakdown?.total_employee_deductions))),
    },
    {
      key: "other",
      label: tr("Other Deductions"),
      className: "num text-right",
      render: (it) => {
        const v = n(it.breakdown?.total_post_tax_deductions);
        return v ? num(Math.round(v)) : "";
      },
    },
    {
      key: "net",
      label: tr("Net Pay"),
      className: "num text-right",
      render: (it) => <span className="font-semibold text-foreground">{num(Math.round(n(it.net_pay)))}</span>,
    },
    {
      key: "delta",
      label: tr("Vs Last Month"),
      className: "num text-right",
      render: (it) =>
        it.previous_net == null ? (
          <Pill tone="blue">{tr("New")}</Pill>
        ) : (
          <span className="text-muted-foreground">{signed(n(it.net_pay) - n(it.previous_net))}</span>
        ),
    },
  ];
  // Who is on the payroll and for how many days; nobody's pay (PAY-58).
  const cols = d.pay_hidden ? allCols.filter((c) => c.key === "emp" || c.key === "days") : allCols;

  return (
    <div className="space-y-4">
      {confirmDialog}
      {promptDialog}
      {signUi}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Heading className="text-xl font-semibold">{tv("{{month}} Payroll", { month })}</Heading>
            <Pill tone={RUN_STATUS_TONE[d.status] || "mute"}>{runStatus(d.status)}</Pill>
            {d.entry_id && <Pill tone="ok">{tr("Posted to the Ledger")}</Pill>}
            {unposted && !beforeBooks && <Pill tone="warn">{tr("Not Posted")}</Pill>}
            {unposted && beforeBooks && <Pill tone="mute">{tr("Before the Books")}</Pill>}
          </div>
          {d.entity_name && <p className="text-sm text-muted-foreground">{d.entity_name}</p>}
          {d.status !== "REJECTED" && <StepBar steps={STEPS.map((k) => ({ key: k, label: runStatus(k) }))} current={d.status} />}
        </div>
        {(offered.length > 0 || validated || canDiscard) && (
          <div className="flex flex-wrap items-center gap-2">
            {offered.map((a) => (
              <Button
                key={a.key}
                variant={a.variant || "default"}
                loading={busy === a.key}
                disabled={!!busy || (stale && a.key === "submit")}
                onClick={() => void act(a)}
              >
                {tr(a.label)}
              </Button>
            ))}
            {validated && <PayListButton runId={runId} period={d.period_code} />}
            {d.status === "VALIDATED" && (!payment || payment.left > 0) && (
              <RequestPaymentButton
                sourceKind="PAYROLL"
                sourceId={runId}
                size="default"
                variant="default"
                onRequested={() => run.reload()}
              />
            )}
            {(canCancel || canDiscard) && (
              <MoreMenu label={tr("Payroll actions")} disabled={!!busy}>
                {canCancel && (
                  <DropdownItem destructive onSelect={() => void cancelRun()}>
                    {tr("Cancel This Payroll")}
                  </DropdownItem>
                )}
                {canDiscard && (
                  <DropdownItem destructive onSelect={() => void discard()}>
                    {tr("Discard Payroll")}
                  </DropdownItem>
                )}
              </MoreMenu>
            )}
          </div>
        )}
      </div>

      {waiting && (
        <Callout tone="info" title={tr("Waiting for Approval")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {waiting.waits_on
                ? tv("With {{who}}. The run moves on once it is approved.", { who: waiting.waits_on })
                : tr("The run moves on once it is approved.")}
            </span>
            <AccessLink to="/control/approvals" className="text-sm text-primary-ink underline-offset-2 hover:underline">
              {tr("Open Approvals")}
            </AccessLink>
          </div>
        </Callout>
      )}
      {["OPEN", "COMPUTED"].includes(d.status) && <BonusReminder month={d.period_code} />}
      {d.blocked && (
        <Callout tone="bad" title={tr("This payroll cannot be computed again")}>
          <span className="mt-0.5 block">{refusalText(d.blocked)}</span>
        </Callout>
      )}
      {changed.length > 0 && (
        <Callout tone="warn" title={tr("Something changed since this payroll was computed")}>
          <span className="mt-0.5 block">
            {tv("The pay of {{names}} would be different now. Recompute, then submit.", {
              names: nameList(changed.map((c) => c.employee_name)),
            })}
          </span>
        </Callout>
      )}
      {d.cancelled_at && !validated && (
        <Callout tone="info" title={tr("This payroll was cancelled once")}>
          <span className="mt-0.5 block">
            {tv("Reason: {{note}}", { note: d.cancel_reason || "" })}
            {d.cancelled_by_name && <> {tv("({{who}}, {{when}})", { who: d.cancelled_by_name, when: dateFmt(d.cancelled_at) })}</>}
          </span>
        </Callout>
      )}
      {d.status === "COMPUTED" && d.last_rejection && (
        <Callout tone="warn" title={tr("Sent Back by the Approver")}>
          <span className="mt-0.5 block">
            {d.last_rejection.note
              ? tv("Reason: {{note}}", { note: d.last_rejection.note })
              : tr("No reason was recorded.")}
            {d.last_rejection.by && <> {tv("({{who}}, {{when}})", { who: d.last_rejection.by, when: dateFmt(d.last_rejection.at) })}</>}
          </span>
        </Callout>
      )}
      {d.status === "REJECTED" && (
        <Callout tone="bad" title={tr("This run was rejected")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tr("Nothing was posted. Start the month again to compute it from scratch.")}</span>
            {can("create") && d.entity_id && (
              <Button size="sm" loading={busy === "restart"} onClick={() => void restart()}>
                {tv("Start {{month}} Again", { month })}
              </Button>
            )}
          </div>
        </Callout>
      )}
      {notPosted && (
        <Callout tone="bad" title={tr("The payroll was not posted")}>
          <span className="mt-0.5 block">{notPosted}</span>
        </Callout>
      )}
      {unposted && beforeBooks && (
        <Callout tone="info" title={tr("Not posted to the ledger")}>
          <span className="mt-0.5 block">
            {tv("{{month}} is before your books start on {{date}}, so it is not posted. Its amounts belong in the opening balances.", { month, date: dateDmy(d.books_start) })}
          </span>
        </Callout>
      )}
      {unposted && !beforeBooks && (
        <Callout tone="warn" title={tr("Not posted to the ledger")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tr("This run was validated without its ledger entry.")}</span>
            {can("approve") && (
              <Button size="sm" loading={busy === "post"} disabled={!!busy} onClick={() => void postToLedger()}>
                {tr("Post to the Ledger")}
              </Button>
            )}
          </div>
        </Callout>
      )}
      {error && <ErrorState message={error} />}

      <PayrollLeftOff people={d.left_off} />

      {t && items.length > 0 && (
        <KpiRow fit="content">
          <KpiTile label={tr("Employees")} value={num(t.headcount)} />
          <KpiTile
            label={tr("Gross")}
            value={francs(t.gross)}
            delta={change && change.gross.delta ? { value: signed(change.gross.delta), dir: change.gross.delta > 0 ? "up" : "down" } : undefined}
          />
          <KpiTile
            label={tr("Net Pay")}
            value={francs(t.net)}
            delta={change && change.net.delta ? { value: signed(change.net.delta), dir: change.net.delta > 0 ? "up" : "down" } : undefined}
          />
          <KpiTile label={tr("Employer Cost")} value={francs(t.employer_cost)} tone="info" />
        </KpiRow>
      )}

      <PayrollPayment payment={payment} />

      {summary && items.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
          <Preflight summary={summary} filter={filter} onFilter={setFilter} />
          <Remittance summary={summary} />
          <Change summary={summary} items={items} />
        </div>
      )}

      {d.status === "DISBURSED" && items.length > 0 && (
        <PayslipEmails runId={runId} items={items} canSend={can("approve")} />
      )}

      {items.length === 0 ? (
        <Callout tone="info" title={tr("No payslips yet")}>
          <span className="mt-0.5 block">
            {tr("Compute the run to work out everybody employed during the month.")}
          </span>
        </Callout>
      ) : (
        <div className="space-y-2">
          {d.pay_hidden && <Callout tone="info" title={tr("Your role does not see what each person is paid. The totals are above.")} />}
          {flagged && (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                {tv("{{n}} of {{of}} employees", { n: rows.length, of: items.length })}
              </span>
              <Button size="sm" variant="ghost" onClick={() => setFilter(null)}>
                {tr("Show Everyone")}
              </Button>
            </div>
          )}
          <DataList
            columns={cols}
            rows={rows}
            loading={false}
            error={null}
            rowKey={(it) => it.employee_id}
            onRowClick={d.pay_hidden ? undefined : (it) => open(it.employee_id)}
            highlightRowKey={openEmployee}
          />
        </div>
      )}

      <RecordDetails kind="payroll_run" id={runId} readWith={d} />

      {openEmployee && (
        <PayslipPanel items={rows.some((r) => r.employee_id === openEmployee) ? rows : items} employeeId={openEmployee} sent={["SUBMITTED", "VALIDATED", "DISBURSED"].includes(d.status)} onOpen={open} onClose={close} extra={correctionOf} />
      )}
    </div>
  );
}

/**
 * Where the payslip emails stand once the run is paid (14820): how many went,
 * how many employees confirmed receipt, and by name everyone the email could
 * not reach, most often for want of an address on file.
 */
function PayslipEmails({ runId, items, canSend }: { runId: string; items: api.PayrollItem[]; canSend: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const sent = items.filter((i) => i.payslip_emailed_at).length;
  const confirmed = items.filter((i) => i.acknowledged_at).length;
  const noEmail = items.filter((i) => i.has_email === false);
  // Withheld because the run is in TEST (PSL-01): not a failure, and never
  // listed as one.
  const withheld = items.filter((i) => !i.payslip_emailed_at && i.payslip_email_error === "SUPPRESSED");
  const failed = items.filter(
    (i) => !i.payslip_emailed_at && i.has_email !== false && i.payslip_email_error && i.payslip_email_error !== "SUPPRESSED",
  );
  const inTest = testSendsNoEmail();
  async function send() {
    setBusy(true);
    try {
      await api.sendPayslips(runId);
      if (inTest) toast.info(testNoEmailDone());
      else toast.success(tr("Sending the payslips by email"));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title={tr("Payslip Emails")}
      action={
        canSend && sent < items.length - noEmail.length ? (
          <Button size="sm" variant="outline" loading={busy} onClick={() => void send()}>
            {tr("Send Payslips")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {inTest && (
          <Callout tone="info" title={testNoEmailTitle()}>
            <span className="mt-0.5 block">
              {tr("In Test nobody receives an email. Open a payslip here to see it.")}
            </span>
          </Callout>
        )}
        <p className="text-sm">
          {tv("{{sent}} of {{n}} sent, {{confirmed}} confirmed receipt", { sent, n: items.length, confirmed })}
        </p>
        {withheld.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {tv("{{n}} kept back because Test mode sends no email.", { n: withheld.length })}
          </p>
        )}
        {noEmail.length > 0 && (
          <Callout tone="warn" title={tv("{{n}} with no email on file", { n: noEmail.length })}>
            <ul className="list-inside list-disc">
              {noEmail.map((i) => (
                <li key={i.employee_id}>{i.employee_name || tr("Unknown")}</li>
              ))}
            </ul>
          </Callout>
        )}
        {failed.length > 0 && (
          <Callout tone="bad" title={tv("{{n}} could not be sent", { n: failed.length })}>
            <ul className="list-inside list-disc">
              {failed.map((i) => (
                <li key={i.employee_id}>{i.employee_name || tr("Unknown")}</li>
              ))}
            </ul>
          </Callout>
        )}
      </div>
    </Panel>
  );
}

/** /hr/payroll/runs/:runId */
export function PayrollRunPage() {
  const { runId = "" } = useParams();
  return (
    <section className={`${pageShell.wide} space-y-4`}>
      <div className="text-sm">
        <Link to="/hr/payroll?tab=history" className="text-muted-foreground hover:text-foreground">
          ‹ {tr("Run History")}
        </Link>
      </div>
      <RunView runId={runId} />
    </section>
  );
}

export default PayrollRunPage;
