/**
 * Deductions (14790): everything payroll takes from net pay, with its reason,
 * its authority and its evidence. The Deductions tab of Payroll.
 *
 * ── WHERE THIS CAME FROM ──────────────────────────────────────────────────
 *
 * This was the Salary Advances screen (0698). The owner asked on 2 Dec 2026
 * for one place that holds every amount taken from pay, "so someone destroys
 * office material and there is a deduction we can put there and put the reason
 * and all". An advance is already exactly that shape (an amount, a schedule,
 * PENDING until the run is validated, a balance derived from what was
 * APPLIED), so the plan grew a `kind` and this screen grew the columns that
 * say why.
 *
 * ── WHAT THE LAW ALLOWS, AND WHAT THE SCREEN DOES ABOUT IT ────────────────
 *
 * Code du travail art. 75 makes the permitted deductions a closed list and
 * art. 30 forbids fines, so there is no fine here. A damage recovery or a
 * repayment needs a voluntary assignment or a court order. The owner's
 * decision is to WARN and not block: a deduction with no instrument still
 * runs, inside the décret 94/197 cap, and this screen and the run page say so
 * in amber. The employee's payslip never carries the warning.
 *
 * ── THE PRIMARY JOB ───────────────────────────────────────────────────────
 *
 * Not "record a deduction". It is: look at what is owed, agree a schedule with
 * the person, file the paper that authorises it, and activate it. The backfill
 * of advances approved before recovery existed arrives SUSPENDED, because a
 * migration must not start taking money out of anybody's next payslip.
 *
 * ── TWO BUTTONS, TWO FORMS (3 Dec 2026) ───────────────────────────────────
 *
 * "Record an Advance" is money the employee asked for and pays back: a salary
 * advance, a staff loan or an acompte. Its form is employee, kind, amount,
 * months and the first month, and nothing else. The employee's own signed
 * repayment agreement is the authority behind it (art. 75(1)(c)), and an
 * acompte needs none (art. 75(2)), so there is no reason, no evidence and no
 * legal basis to fill in. "Record a Deduction" is money taken back for
 * something that happened (damage, an overpayment, a court attachment), and
 * keeps the reason, the date, the legal basis and the scan. The owner's words
 * were that an advance form should be "short completely".
 */
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { RequestPaymentButton } from "@/features/costing/request-payment-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { MonthSelect } from "@/components/ui/month-select";
import { Checkbox } from "@/components/ui/checkbox";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { AccessLink } from "@/components/ui/access-link";
import { usePrompt } from "@/components/ui/use-prompt";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { CASH_REQUEST_BASE } from "@/features/costing/cash-request-model";
import { Pill, type Tone } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { ErrorState } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { DataList, type Column } from "@/components/data-list";
import { Facts, type FactRow } from "@/components/ui/facts";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useListFilters } from "@/lib/use-list-filters";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { useRegister } from "@/lib/use-register";
import { useResource, errMsg } from "@/lib/use-resource";
import { PAGE_SIZE } from "./my-hr-paged-state";
import { EmployeePicker, type EmployeeHit } from "@/components/employee-picker";
import { useUpload } from "@/lib/use-upload";
import { money, dateDmy, dateFmt, todayISO } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { useCan } from "@/lib/route-access";
import { ADVANCE_CLEARABLE } from "./clear-on-edit";
import {
  DEDUCTION_KIND_LABEL,
  legalWarningFor,
  nextPeriodCode,
  payrollErrMsg,
  periodLabel,
  refusalText,
  scheduleMonths,
  thisMonth,
} from "./payroll-shared";
import { withClears } from "@/lib/clear-on-edit";
import { Panel } from "@/components/ui/panel";
import { AdvanceRequestQueue } from "./advance-request";

const STATUS_TONE: Record<string, Tone> = {
  ACTIVE: "ok",
  SETTLED: "mute",
  SUSPENDED: "warn",
  WRITTEN_OFF: "mute",
};
const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Active",
  SETTLED: "Settled",
  SUSPENDED: "On Hold",
  WRITTEN_OFF: "Cancelled",
};

/** Kinds that hand the person money: paid by a payment request (TRX-33), or outside Praxis. */
const PAYS_OUT = new Set<api.DeductionKind>(["ADVANCE", "LOAN", "ACOMPTE"]);

const LEGAL_BASIS_LABEL: Record<api.LegalBasis, string> = {
  NONE: "None on File",
  ASSIGNMENT: "Voluntary Assignment",
  COURT_ORDER: "Court Order",
};

/** Kinds the employee did not ask for: these must say what happened (payroll.validator NEEDS_REASON). */
const NEEDS_REASON = new Set<api.DeductionKind>(["GARNISHMENT", "DAMAGE", "OVERPAYMENT", "OTHER"]);
/** Kinds that happened on a day worth recording. */
const HAS_INCIDENT = new Set<api.DeductionKind>(["DAMAGE", "OVERPAYMENT", "OTHER"]);

const EVIDENCE_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";
const EVIDENCE_MAX_BYTES = 15 * 1024 * 1024;

const n = (v: unknown) => (v == null ? 0 : Number(v));
/** An amount, or a blank cell when there is none (UX-01: no dash on screen). */
const cash = (v: unknown) => money(v).replace(/^\u2014$/, "");
const kindOf = (a: api.SalaryAdvance): api.DeductionKind => (a.kind as api.DeductionKind) || "ADVANCE";
const basisOf = (a: api.SalaryAdvance): api.LegalBasis => (a.legal_basis as api.LegalBasis) || "NONE";

/** Next month: where recovery normally starts, the advance having just been paid. */
const nextPeriod = () => nextPeriodCode(thisMonth());

/** Whether an advance's money went out (PAY-06): payroll takes nothing back until it has. */
function PaidOut({ a }: { a: api.SalaryAdvance }) {
  const r = a.payment_request;
  const number = r?.doc_number || tr("Payment request");
  switch (a.payment_state) {
    case "NOT_PAID":
      return <Pill tone="warn">{tr("Not Paid Out")}</Pill>;
    case "REQUESTED":
    case "PART_PAID":
      return (
        <div className="space-y-0.5">
          <Pill tone="blue">{a.payment_state === "REQUESTED" ? tr("Payment Asked") : tr("Part Paid Out")}</Pill>
          {r && (
            <div className="text-xs">
              <AccessLink
                to={`${CASH_REQUEST_BASE}/${r.cash_request_id}`}
                whenDenied="text"
                className="text-primary-ink underline-offset-2 hover:underline"
                onClick={(e) => e.stopPropagation()}
              >
                {number}
              </AccessLink>
            </div>
          )}
        </div>
      );
    case "PAID":
      return <Pill tone="ok">{tr("Paid Out")}</Pill>;
    case "PAID_OUTSIDE":
      return (
        <div className="space-y-0.5">
          <Pill tone="ok">{tr("Paid Out")}</Pill>
          {a.paid_outside_on && <div className="text-xs text-muted-foreground">{dateDmy(a.paid_outside_on)}</div>}
        </div>
      );
    default:
      return <span className="text-xs text-muted-foreground">{tr("Not Needed")}</span>;
  }
}

/** Which header button opened the form. */
export type RecordMode = "advance" | "deduction";

/** "Record an Advance": money the employee asked for and pays back. */
export const ADVANCE_KINDS: api.DeductionKind[] = ["ADVANCE", "LOAN", "ACOMPTE"];
/** "Record a Deduction": money taken back for something that happened. */
export const RECOVERY_KINDS: api.DeductionKind[] = ["DAMAGE", "OVERPAYMENT", "GARNISHMENT", "OTHER"];

/** The person, as the picker returns them. `/employees` also carries the entity. */
export type PickedEmployee = EmployeeHit & { entity_id?: string | null };

/**
 * Who the deduction is for. A search, not a `<select>` over the roster: a
 * dropdown of every employee stops being usable at about fifteen people.
 */
export function EmployeeChoice({
  value,
  onChange,
  id = "deduction-employee",
}: {
  value: PickedEmployee | null;
  onChange: (e: PickedEmployee | null) => void;
  id?: string;
}) {
  if (!value) {
    return (
      <EmployeePicker
        id={id}
        label={tr("Employee")}
        required
        placeholder={tr("Search by name or staff number")}
        onPick={(e) => onChange(e as PickedEmployee)}
      />
    );
  }
  return (
    <Field label={tr("Employee")} htmlFor={id}>
      <div
        id={id}
        className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
      >
        <span className="min-w-0 truncate">
          <span className="font-medium text-foreground">{value.full_name || tr("Unknown")}</span>
          {value.staff_no && <span className="ml-2 text-muted-foreground">{value.staff_no}</span>}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          {tr("Change")}
        </Button>
      </div>
    </Field>
  );
}

/**
 * The evidence picker, deferred: the scan is previewed and compressed the
 * moment it is picked, and sent only once the deduction it belongs to has been
 * saved, because the upload is filed AGAINST that deduction.
 */
function useEvidenceUpload() {
  const target = React.useRef<string | null>(null);
  const upload = useUpload<api.SalaryAdvance>({
    profile: "document",
    autoStart: false,
    maxBytes: EVIDENCE_MAX_BYTES,
    send: (file, ctx) => {
      if (!target.current) throw new Error(tr("Save the deduction first."));
      return api.uploadDeductionEvidence(target.current, file, ctx);
    },
  });
  /** Send the picked scan, if there is one, against this deduction. */
  const sendFor = React.useCallback(
    async (id: string) => {
      target.current = id;
      return upload.start();
    },
    [upload],
  );
  return { upload, sendFor };
}

function EvidenceField({
  upload,
  existing,
  advanceId,
  agreement,
}: {
  /** An advance's own paper: what the employee signed (PAY-33). */
  agreement?: boolean;
  upload: ReturnType<typeof useEvidenceUpload>["upload"];
  existing?: string | null;
  advanceId?: string;
}) {
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Field
      label={agreement ? tr("Signed Agreement") : tr("Evidence")}
      about={
        agreement
          ? tr(
              "The paper the employee signed to agree to these deductions. A PDF or a photograph, up to 15 MB. Without it, the advance is listed as having no signed instrument.",
            )
          : tr(
              "The scan behind the deduction: the damage report, the signed assignment or the court order. A PDF or a photograph, up to 15 MB. It is filed against the deduction and only people with Payroll access can open it.",
            )
      }
      className="sm:col-span-2"
    >
      <div className="space-y-2">
        {existing && advanceId && (
          <div className="flex items-center gap-2 text-sm">
            <Pill tone="ok">{tr("On File")}</Pill>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                api.openDeductionEvidence(advanceId).catch((e) => setError(errMsg(e)))
              }
            >
              {tr("Open")}
            </Button>
          </div>
        )}
        <FilePicker
          accept={EVIDENCE_ACCEPT}
          label={existing ? tr("Replace the scan") : tr("Attach a scan")}
          onPick={(files) => void upload.pick(files)}
        />
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
        {error && <ErrorState message={error} />}
      </div>
    </Field>
  );
}

/** Reason, date and authority: what an inspector would ask for. */
function JustificationFields({
  kind,
  f,
  set,
}: {
  kind: api.DeductionKind;
  f: Record<string, string>;
  set: (k: string, v: string) => void;
}) {
  const basis = (f.legal_basis || "NONE") as api.LegalBasis;
  const warning = legalWarningFor(kind, basis);
  return (
    <>
      <Field
        label={tr("Reason")}
        required={NEEDS_REASON.has(kind)}
        about={tr(
          "What happened, in plain words. The employee will ask about it and a labour inspector will read it.",
        )}
        className="sm:col-span-2"
      >
        <Textarea
          rows={2}
          value={f.reason || ""}
          placeholder={kind === "DAMAGE" ? tr("Broke the office printer on the loading dock") : undefined}
          onChange={(e) => set("reason", e.target.value)}
        />
      </Field>
      {HAS_INCIDENT.has(kind) && (
        <Field label={tr("Date of the Incident")}>
          <DateField value={f.incident_on || ""} onChange={(v) => set("incident_on", v)} />
        </Field>
      )}
      <Field
        label={tr("Legal Basis")}
        about={tr(
          "A voluntary assignment (cession volontaire) is signed by the employee before the court president or notified to the labour inspector. A court attachment (saisie-arrêt) arrives as a court order. Code du travail art. 75, décret 94/197.",
        )}
      >
        <Select value={basis} onChange={(e) => set("legal_basis", e.target.value)}>
          {api.LEGAL_BASES.map((b) => (
            <option key={b} value={b}>
              {tr(LEGAL_BASIS_LABEL[b])}
            </option>
          ))}
        </Select>
      </Field>
      {basis !== "NONE" && (
        <>
          <Field label={tr("Reference")}>
            <Input
              value={f.legal_ref || ""}
              placeholder={basis === "COURT_ORDER" ? "N° 123/ORD/TPI" : undefined}
              onChange={(e) => set("legal_ref", e.target.value)}
            />
          </Field>
          <Field label={tr("Checked On")}>
            <DateField value={f.legal_verified_on || ""} onChange={(v) => set("legal_verified_on", v)} />
          </Field>
        </>
      )}
      {warning && (
        <div className="sm:col-span-2">
          <Callout tone="warn" title={(warning === "COURT_ORDER_MISSING" ? tr("No court order on file") : tr("No signed instrument on file"))}>
            <span className="mt-0.5 block">
              {tr("This deduction still runs, within the legal cap, but it can be challenged. The run page will flag it.")}
            </span>
          </Callout>
        </div>
      )}
    </>
  );
}

const isOver = (a: api.SalaryAdvance) => a.status === "SETTLED" || a.status === "WRITTEN_OFF";

/** The scan behind a deduction, or that there is none. */
function Evidence({ a }: { a: api.SalaryAdvance }) {
  const toast = useToast();
  if (!a.evidence_document_id) return <>{tr("None")}</>;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => void api.openDeductionEvidence(a.salary_advance_id).catch((e) => toast.error(errMsg(e)))}
    >
      {tr("Open the Document")}
    </Button>
  );
}

/** Whether something stands behind it, as an inspector would ask. */
function Authority({ a }: { a: api.SalaryAdvance }) {
  const w = legalWarningFor(kindOf(a), basisOf(a));
  if (w) return <Pill tone="warn">{w === "COURT_ORDER_MISSING" ? tr("No Court Order") : tr("No Instrument")}</Pill>;
  const b = basisOf(a);
  if (b === "NONE") return <span className="text-xs text-muted-foreground">{tr("Not Needed")}</span>;
  return <Pill tone="ok">{tr(LEGAL_BASIS_LABEL[b])}</Pill>;
}

/**
 * One deduction, opened from its row (APP-51): where it stands, what can be done
 * to it, and its schedule. The row carries no button. Whoever may only read, and
 * everybody once it is settled or cancelled, reads the same facts and no form.
 */
export function DeductionWindow({
  advance: a,
  onClose,
  onSaved,
}: {
  advance: api.SalaryAdvance;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Every act is `approve` on MOD-17, as its route asks.
  const mayChange = useCan("MOD-17")("approve") && !isOver(a);
  const [confirm, confirmUi] = useConfirm();
  const [prompt, promptUi] = usePrompt();
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = a.salary_advance_id;
  const name = a.employee_name || tr("This employee");
  const notPaid = PAYS_OUT.has(kindOf(a)) && (a.payment_state || "NOT_PAID") === "NOT_PAID";
  const done = () => {
    onSaved();
    onClose();
  };

  async function run(act: () => Promise<unknown>, said: string) {
    setBusy(true);
    setError(null);
    try {
      await act();
      toast.success(said);
      done();
    } catch (e) {
      setError(payrollErrMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function pause() {
    const yes = await confirm({
      title: tv("Pause this deduction for {{name}}?", { name }),
      body: tr("Payroll takes nothing for it until it is resumed. What was already taken stays taken."),
      confirmLabel: tr("Pause"),
    });
    if (yes) await run(() => api.updateAdvance(id, { status: "SUSPENDED" }), tr("The deduction is paused"));
  }
  async function resume() {
    const yes = await confirm({
      title: tv("Resume this deduction for {{name}}?", { name }),
      body: tv("Payroll takes {{amount}} a month again, from {{month}}.", { amount: money(a.instalment_amount), month: periodLabel(a.first_period_code) }),
      confirmLabel: tr("Resume"),
    });
    if (yes) await run(() => api.updateAdvance(id, { status: "ACTIVE" }), tr("The deduction is active again"));
  }

  /** The money reached the person without a payment request (PAY-06). */
  async function markPaid() {
    const on = await prompt({
      title: tv("{{name}} already has the money?", { name }),
      description: tr("Payroll takes it back from the first month of the plan, and Finance is not asked to pay it."),
      label: tr("Handed Over On"),
      type: "date",
      defaultValue: todayISO(),
      confirmLabel: tr("Mark as Paid Out"),
      cancelLabel: tr("Cancel"),
      validate: (v) => (!v ? tr("Choose the day.") : v > todayISO() ? tr("Choose today or an earlier day.") : null),
    });
    if (on) await run(() => api.updateAdvance(id, { paid_outside: true, paid_outside_on: on }), tr("Marked as paid out"));
  }

  /** Stop a deduction for good, with the reason (PAY-15). */
  async function cancelDeduction() {
    const out = n(a.paid_out) > 0 || a.payment_state === "PAID_OUTSIDE";
    const reason = await prompt({
      title: tv("Cancel this deduction for {{name}}?", { name }),
      description: out
        ? tv("The money already went out, so {{name}} keeps the {{amount}} not taken back yet. What was already taken stays taken.", { name, amount: money(a.outstanding) })
        : tr("Nothing more is taken from their pay. A payment request that has not been paid is rejected."),
      label: tr("Reason"),
      multiline: true,
      confirmLabel: tr("Cancel Deduction"),
      cancelLabel: tr("Keep It"),
      validate: (v) => (v.trim() ? null : tr("Say why.")),
    });
    if (reason) await run(() => api.cancelAdvance(id, reason), tr("The deduction is cancelled"));
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr(DEDUCTION_KIND_LABEL[kindOf(a)])}
      description={`${name}: ${money(a.outstanding)} ${tr("outstanding")}`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATUS_TONE[a.status] || "mute"}>{tr(STATUS_LABEL[a.status] || a.status)}</Pill>
          {mayChange && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {/* An advance that hands money over is paid by a payment request
                  (TRX-33); the deductions that recover money owed pay nothing. */}
              {a.status === "ACTIVE" && notPaid && (
                <RequestPaymentButton sourceKind="SALARY_ADVANCE" sourceId={id} disabled={busy} onRequested={done} />
              )}
              <MoreMenu label={tr("Deduction actions")} disabled={busy}>
                <DropdownItem onSelect={() => void (a.status === "ACTIVE" ? pause() : resume())}>
                  {a.status === "ACTIVE" ? tr("Pause") : tr("Resume")}
                </DropdownItem>
                {a.payment_state === "NOT_PAID" && (
                  <DropdownItem onSelect={() => void markPaid()}>{tr("Mark as Paid Out")}</DropdownItem>
                )}
                <DropdownSeparator />
                <DropdownItem destructive onSelect={() => void cancelDeduction()}>
                  {tr("Cancel Deduction")}
                </DropdownItem>
              </MoreMenu>
            </div>
          )}
        </div>
        <Facts
          rows={[
            [tr("Amount"), cash(a.amount)],
            [tr("Taken Back So Far"), cash(a.recovered)],
            [tr("Money"), PAYS_OUT.has(kindOf(a)) ? <PaidOut key="money" a={a} /> : null],
            // The form below says the rest to whoever may change it.
            ...(mayChange
              ? []
              : ([
                  [tr("Plan"), `${a.instalments} × ${cash(a.instalment_amount)} · ${periodLabel(a.first_period_code)}`],
                  [tr("Reason"), a.reason],
                  [tr("Date of the Incident"), a.incident_on && dateFmt(a.incident_on)],
                  [tr("Authority"), <Authority key="authority" a={a} />],
                  [tr("Reference"), a.legal_ref],
                  [tr("Evidence"), <Evidence key="evidence" a={a} />],
                  [tr("Note"), a.note],
                  [tr("Why It Was Cancelled"), a.cancel_reason],
                ] as FactRow[])),
          ]}
        />
        {error && <ErrorState message={error} />}
        {mayChange && <ScheduleForm advance={a} onClose={onClose} onSaved={onSaved} />}
      </div>
      {confirmUi}
      {promptUi}
    </Modal>
  );
}

/** The schedule and what stands behind it, for whoever may change them. */
function ScheduleForm({
  advance,
  onClose,
  onSaved,
}: {
  advance: api.SalaryAdvance;
  onClose: () => void;
  onSaved: () => void;
}) {
  const kind = kindOf(advance);
  const [f, setF] = React.useState<Record<string, string>>({
    instalments: String(advance.instalments),
    instalment_amount: String(n(advance.instalment_amount)),
    first_period_code: advance.first_period_code,
    note: advance.note || "",
    reason: advance.reason || "",
    incident_on: advance.incident_on || "",
    legal_basis: basisOf(advance),
    legal_ref: advance.legal_ref || "",
    legal_verified_on: advance.legal_verified_on || "",
  });
  const { upload, sendFor } = useEvidenceUpload();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));

  const outstanding = n(advance.outstanding);
  const months = Number(f.instalments) || 1;
  const each = Number(f.instalment_amount) || 0;
  const covers = each * months >= outstanding;
  const reasonMissing = NEEDS_REASON.has(kind) && !f.reason.trim();

  // Editing the number of months re-divides; editing the amount does not, so
  // an employer can agree either "over six months" or "40,000 a month" without
  // the other field fighting them.
  function setMonths(v: string) {
    const m = Number(v) || 1;
    setF((s) => ({
      ...s,
      instalments: v,
      instalment_amount: String(Math.ceil(outstanding / m)),
    }));
  }

  async function submit(e: React.FormEvent, activate: boolean) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateAdvance(
        advance.salary_advance_id,
        // An emptied note or reference is sent as null so it is cleared, not kept.
        withClears(
          {
            instalments: months,
            instalment_amount: each,
            first_period_code: f.first_period_code,
            note: f.note.trim() ? f.note : undefined,
            reason: f.reason.trim() ? f.reason.trim() : undefined,
            incident_on: f.incident_on || undefined,
            legal_basis: f.legal_basis as api.LegalBasis,
            legal_ref: f.legal_basis !== "NONE" && f.legal_ref.trim() ? f.legal_ref.trim() : undefined,
            legal_verified_on:
              f.legal_basis !== "NONE" && f.legal_verified_on ? f.legal_verified_on : undefined,
            ...(activate ? { status: "ACTIVE" as const } : {}),
          },
          advance,
          ADVANCE_CLEARABLE,
        ),
      );
      const sent = await sendFor(advance.salary_advance_id);
      if (!sent.ok) {
        setError(tr("The deduction is saved but the scan did not upload. Try it again from the list."));
        onSaved();
        return;
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => submit(e, false)}>
      {advance.status === "SUSPENDED" && (
        <Callout tone="warn" title={tr("Nothing is being recovered")}>
          <span className="mt-0.5 block">
            {tr("This deduction is on hold. Agree the schedule, then activate it: payroll takes the instalment from the first period named here.")}
          </span>
        </Callout>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Over How Many Months")}>
          <Input
            type="number"
            min="1"
            max="60"
            className="num text-right"
            value={f.instalments}
            onChange={(e) => setMonths(e.target.value)}
          />
        </Field>
        <Field
          label={tr("Each Month")}
          error={covers ? undefined : tr("These instalments never clear the deduction.")}
        >
          <Input
            type="number"
            min="0"
            step="1"
            className="num text-right"
            value={f.instalment_amount}
            onChange={(e) => set("instalment_amount", e.target.value)}
          />
        </Field>
        <Field label={tr("Starting")}>
          <MonthSelect
            {...scheduleMonths()}
            value={f.first_period_code}
            onChange={(m) => set("first_period_code", m)}
          />
        </Field>
        <Field label={tr("Note")}>
          <Input value={f.note} onChange={(e) => set("note", e.target.value)} />
        </Field>
        <JustificationFields kind={kind} f={f} set={set} />
        <EvidenceField
          upload={upload}
          existing={advance.evidence_document_id}
          advanceId={advance.salary_advance_id}
        />
      </div>

      {error && <ErrorState message={error} />}
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          {tr("Cancel")}
        </Button>
        <Button type="submit" variant="outline" loading={busy} disabled={!covers || reasonMissing}>
          {tr("Save")}
        </Button>
        {advance.status !== "ACTIVE" && (
          <Button
            type="button"
            loading={busy}
            disabled={!covers || reasonMissing}
            onClick={(e) => submit(e, true)}
          >
            {tr("Save and Activate")}
          </Button>
        )}
      </div>
    </form>
  );
}

export function RecordDeductionForm({
  mode,
  onClose,
  onSaved,
}: {
  mode: RecordMode;
  onClose: () => void;
  /** With the new deduction, once everything about it is saved. */
  onSaved: (id?: string) => void;
}) {
  const isAdvance = mode === "advance";
  const kinds = isAdvance ? ADVANCE_KINDS : RECOVERY_KINDS;
  const [employee, setEmployee] = React.useState<PickedEmployee | null>(null);
  const [f, setF] = React.useState<Record<string, string>>({
    kind: kinds[0],
    amount: "",
    instalments: "1",
    first_period_code: nextPeriod(),
    note: "",
    reason: "",
    incident_on: "",
    legal_basis: "NONE",
    legal_ref: "",
    legal_verified_on: "",
  });
  const { upload, sendFor } = useEvidenceUpload();
  // Handed over in cash or by a transfer made outside Praxis: nothing is left
  // to ask Finance for, and payroll may take it back (PAY-06).
  const [paid, setPaid] = React.useState(false);
  const [paidOn, setPaidOn] = React.useState(todayISO());
  const signed = upload.items.length > 0;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const kind = f.kind as api.DeductionKind;
  const reasonMissing = !isAdvance && NEEDS_REASON.has(kind) && !f.reason.trim();
  const amount = Number(f.amount) || 0;
  const months = Number(f.instalments) || 1;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!employee) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createAdvance({
        employee_id: employee.employee_id,
        entity_id: employee.entity_id || undefined,
        kind,
        amount,
        // An acompte is pay already earned and paid early: it is settled in
        // full on the next payslip, never spread.
        instalments: kind === "ACOMPTE" ? 1 : months,
        first_period_code: f.first_period_code,
        // What stands behind an advance is the paper the employee signed,
        // when there is one to attach.
        ...(isAdvance
          ? {
              ...(signed ? { legal_basis: "ASSIGNMENT" as const } : {}),
              ...(paid ? { paid_outside: true, paid_outside_on: paidOn || undefined } : {}),
            }
          : {
              note: f.note.trim() || undefined,
              reason: f.reason.trim() || undefined,
              incident_on: HAS_INCIDENT.has(kind) ? f.incident_on || undefined : undefined,
              legal_basis: f.legal_basis as api.LegalBasis,
              legal_ref: f.legal_basis !== "NONE" ? f.legal_ref.trim() || undefined : undefined,
              legal_verified_on: f.legal_basis !== "NONE" ? f.legal_verified_on || undefined : undefined,
            }),
      });
      const sent = signed ? await sendFor(created.salary_advance_id) : { ok: true };
      onSaved(sent.ok ? created.salary_advance_id : undefined);
      if (!sent.ok) {
        setError(tr("The deduction is saved but the scan did not upload. Try it again from the list."));
        return;
      }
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
      size={isAdvance ? "md" : "lg"}
      title={isAdvance ? tr("Record an Advance") : tr("Record a Deduction")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <EmployeeChoice value={employee} onChange={setEmployee} />
          </div>
          <Field
            label={tr("Kind")}
            required
            about={
              isAdvance
                ? tr(
                    "A salary advance or a staff loan is paid back over the months you set. An acompte is pay already earned, paid early, and comes back in full on the next payslip. Together with every other deduction, it never takes more than the share of pay the law allows (décret 94/197).",
                  )
                : tr(
                    "Money taken back for something that happened: damage, an overpayment or a court attachment. It needs a signed assignment or a court order (Code du travail art. 75). Fines are not allowed (art. 30).",
                  )
            }
          >
            <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {tr(DEDUCTION_KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Amount (XAF)")} required>
            <Input
              type="number"
              min="1"
              step="1"
              className="num text-right"
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
          {kind !== "ACOMPTE" && (
            <Field label={tr("Over How Many Months")}>
              <Input
                type="number"
                min="1"
                max="60"
                className="num text-right"
                value={f.instalments}
                onChange={(e) => set("instalments", e.target.value)}
              />
            </Field>
          )}
          <Field label={tr("Starting")} required>
            <MonthSelect
              {...scheduleMonths()}
              value={f.first_period_code}
              onChange={(m) => set("first_period_code", m)}
            />
          </Field>
          {amount > 0 && kind !== "ACOMPTE" && (
            <p className="num text-sm text-muted-foreground sm:col-span-2" aria-live="polite">
              {months} × {money(Math.ceil(amount / months))}
            </p>
          )}
          {isAdvance && (
            <>
              <div className="space-y-3 sm:col-span-2">
                <Checkbox
                  label={tr("The money was already handed over")}
                  about={tr(
                    "Tick it when the person already has the money. Otherwise ask Finance to pay it from the list: payroll takes nothing back until it is paid out.",
                  )}
                  checked={paid}
                  onCheckedChange={setPaid}
                />
                {paid && (
                  <Field label={tr("Handed Over On")} className="max-w-xs">
                    <DateField value={paidOn} max={todayISO()} onChange={setPaidOn} />
                  </Field>
                )}
              </div>
              {kind !== "ACOMPTE" && <EvidenceField upload={upload} agreement />}
            </>
          )}
          {!isAdvance && (
            <>
              <JustificationFields kind={kind} f={f} set={set} />
              <EvidenceField upload={upload} />
              <Field label={tr("Note")} className="sm:col-span-2">
                <Input value={f.note} onChange={(e) => set("note", e.target.value)} />
              </Field>
            </>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!employee || amount <= 0 || !f.first_period_code || reasonMissing || busy}
          >
            {isAdvance ? tr("Record Advance") : tr("Record Deduction")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}


/** The Deductions tab. `creating` is owned by the page, whose header holds the two buttons. */
export function DeductionsTab({
  creating,
  onCreatingChange,
}: {
  creating: RecordMode | null;
  onCreatingChange: (mode: RecordMode | null) => void;
}) {
  const can = useCan("MOD-17");
  /* The table is read a page at a time and searched on the server. The four
     figures above it used to be summed from the whole list in the browser, so
     they come from their own call: a page of twenty-five cannot total the rest. */
  const find = useListFilters(["show", "kind"]);
  const q = useRegister<api.SalaryAdvance>(
    "/payroll/advances",
    find.asked,
    { opensBy: "-created_at", pageSize: PAGE_SIZE, bringForward: false, pageInAddress: true },
  );
  const summary = useResource(() => api.advancesSummary(), []);
  // Advances employees asked for and signed for themselves (14810). Only the
  // open ones are a decision, and the server is asked for exactly those: an
  // approved one is already a row of the table.
  const requests = useResource(
    () => api.listAdvanceRequests({ status: "REQUESTED,AWAITING_SIGNATURE" }),
    [],
  );
  const openRequests = requests.data || [];
  // `?deduction=<id>` is the deduction open over the list: one just recorded, or named by a link, is read on its own.
  const { id: openedId, record, open, openId, close } = useRecordParam(q.rows, (a) => a.salary_advance_id, { param: "deduction" });
  const alone = useResource(() => (openedId && !record ? api.getAdvance(openedId) : Promise.resolve(null)), [openedId, !record]);
  const opened = record ?? alone.data;
  const reload = React.useCallback(() => {
    q.reload();
    summary.reload();
  }, [q, summary]);

  const outstanding = n(summary.data?.outstanding);
  const unscheduled = summary.data?.on_hold ?? 0;
  const monthly = n(summary.data?.monthly);

  const cols: Column<api.SalaryAdvance>[] = [
    {
      key: "emp",
      label: tr("Employee"),
      render: (a) => (
        <span className="font-medium text-foreground">{a.employee_name || tr("Unknown")}</span>
      ),
    },
    {
      key: "kind",
      label: tr("Deduction"),
      render: (a) => (
        <div className="min-w-0 max-w-[22rem]">
          <div className="text-sm text-foreground">{tr(DEDUCTION_KIND_LABEL[kindOf(a)])}</div>
          {(a.reason || a.incident_on) && (
            <div className="truncate text-xs text-muted-foreground" title={a.reason || undefined}>
              {[a.incident_on ? dateFmt(a.incident_on) : null, a.reason].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ),
    },
    { key: "amount", label: tr("Amount"), className: "num text-right", render: (a) => cash(a.amount) },
    {
      key: "outstanding",
      label: tr("Outstanding"),
      className: "num text-right",
      render: (a) => (
        <span className={n(a.outstanding) > 0 ? "num font-semibold text-foreground" : "num text-muted-foreground"}>
          {cash(a.outstanding)}
        </span>
      ),
    },
    {
      key: "plan",
      label: tr("Plan"),
      render: (a) => (
        <span className="num text-xs text-muted-foreground">
          {a.instalments} × {cash(a.instalment_amount)} · {periodLabel(a.first_period_code)}
        </span>
      ),
    },
    {
      key: "legal",
      label: tr("Authority"),
      render: (a) => <Authority a={a} />,
    },
    {
      key: "evidence",
      label: tr("Evidence"),
      render: (a) =>
        a.evidence_document_id ? (
          <Pill tone="ok">{tr("On File")}</Pill>
        ) : (
          <span className="text-xs text-muted-foreground">{tr("None")}</span>
        ),
    },
    { key: "paid_out", label: tr("Money"), render: (a) => <PaidOut a={a} /> },
    {
      key: "status",
      label: tr("Status"),
      render: (a) => (
        <div className="min-w-0 max-w-[14rem]">
          <Pill tone={STATUS_TONE[a.status] || "mute"}>{tr(STATUS_LABEL[a.status] || a.status)}</Pill>
          {a.cancel_reason && (
            <div className="truncate text-xs text-muted-foreground" title={a.cancel_reason}>
              {a.cancel_reason}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {requests.error && <ErrorState message={requests.error} />}
      {openRequests.length > 0 && (
        <Panel title={tr("Advance Requests")}>
          <AdvanceRequestQueue
            rows={openRequests}
            canDecide={can("approve")}
            onChanged={() => {
              requests.reload();
              reload();
            }}
          />
        </Panel>
      )}

      <KpiRow fit="content">
        <KpiTile label={tr("Outstanding")} value={money(outstanding)} />
        <KpiTile
          label={tr("Next Payroll Takes")}
          value={money(monthly)}
          hint={summary.data?.next_period ? periodLabel(summary.data.next_period) : undefined}
          tone="info"
        />
      </KpiRow>
      <StateTiles
        value={find.asked.show}
        onPick={(show) => find.set("show", show)}
        tiles={[
          { value: "", label: tr("All Deductions"), count: q.figure("all") },
          { value: "active", label: trc("Active", "deductions"), count: q.figure("active"), tone: "ok" },
          { value: "on_hold", label: tr("On Hold"), count: q.figure("on_hold"), tone: "warn" },
          { value: "not_paid_out", label: tr("Not Paid Out"), count: q.figure("not_paid_out"), tone: "warn" },
          { value: "unbacked", label: tr("Without Authority"), count: q.figure("unbacked"), tone: "warn" },
          { value: "settled", label: trc("Settled", "deductions"), count: q.figure("settled") },
          { value: "cancelled", label: trc("Cancelled", "deductions"), count: q.figure("cancelled") },
        ]}
      />

      {summary.data?.monthly_error && (
        <Callout tone="warn" title={tr("What the next payroll takes is not complete")}>
          <span className="mt-0.5 block">{refusalText(summary.data.monthly_error)}</span>
        </Callout>
      )}

      {unscheduled > 0 && (
        // The backfill. These are real debts nobody agreed a plan for, and
        // saying so is better than leaving them looking like paused decisions
        // somebody made on purpose.
        <Callout tone="warn" title={tr("Deductions waiting for a schedule")}>
          <span className="mt-0.5 block">
            {tr("Nothing is taken from anybody's pay until a schedule is agreed and activated. Open one to set it.")}
          </span>
        </Callout>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SearchField {...find.search} label={tr("Search deductions")} placeholder={tr("Search by name…")} className="sm:max-w-sm" />
        <label className="text-sm text-muted-foreground" htmlFor="deduction-kind-filter">
          {tr("Kind")}
        </label>
        <Select
          id="deduction-kind-filter"
          className="w-56"
          value={find.asked.kind}
          onChange={(e) => find.set("kind", e.target.value)}
        >
          <option value="">{tr("All Kinds")}</option>
          {api.DEDUCTION_KINDS.map((k) => (
            <option key={k} value={k}>
              {tr(DEDUCTION_KIND_LABEL[k])}
            </option>
          ))}
        </Select>
      </div>

      <DataList
        {...q.table}
        columns={cols}
        rowKey={(a) => a.salary_advance_id}
        onRowClick={open}
        empty={{ title: find.narrowed ? tr("No deduction matches that") : tr("No deductions") }}
      />
      {opened && <DeductionWindow key={opened.salary_advance_id} advance={opened} onClose={close} onSaved={reload} />}
      {creating && (
        <RecordDeductionForm
          mode={creating}
          onClose={() => onCreatingChange(null)}
          onSaved={(id) => {
            reload();
            if (id) openId(id);
          }}
        />
      )}
    </div>
  );
}
