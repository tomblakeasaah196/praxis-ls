/**
 * An employee asks for a salary advance and signs for it, from My HR; HR
 * approves or declines it from Payroll's Deductions tab (14810, 3 Dec 2026).
 *
 * ── THE OWNER'S WORDS ──────────────────────────────────────────────────────
 *
 * "When the employee asks for an advance they receive something to sign
 * immediately then. So once signed it's stored and is used as justif here.
 * It's attached here immediately." And: "HR just validates."
 *
 * ── TWO STEPS IN ONE DIALOG ────────────────────────────────────────────────
 *
 * Ask (amount, months, first month), then Sign (the agreement, a drawn
 * signature, the fingerprint or face). The request is created between the two,
 * because the signature is made on a numbered document that has to exist
 * first. Closing the dialog at the second step leaves the request waiting for
 * the signature, and the Overview's "Waiting on You" brings it back.
 *
 * ── WHY THE SIGNATURE IS DRAWN AND THEN CONFIRMED ──────────────────────────
 *
 * Code du travail art. 75(1)(c): an advance comes back out of pay only under
 * the employee's own voluntary assignment. The drawn mark is what prints on
 * the agreement; the passkey (or the emailed code) is what proves it was the
 * employee who drew it, on this exact version of the document.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { SignaturePad } from "@/features/public/signature-pad";
import { errMsg } from "@/lib/use-resource";
import { money, dateFmt } from "@/lib/format";
import * as hrApi from "@/lib/hr-api";
import { nextPeriodCode, periodLabel, thisMonth } from "./payroll-shared";

/* ── labels ──────────────────────────────────────────────────────────────── */

/** What the EMPLOYEE reads about their own request. */
const MY_REQUEST_STATUS_LABEL: Record<hrApi.AdvanceRequestStatus, string> = {
  AWAITING_SIGNATURE: "Awaiting Your Signature",
  REQUESTED: "With HR",
  APPROVED: "Approved",
  DECLINED: "Declined",
  CANCELLED: "Withdrawn",
};
/** What HR reads about the same request. */
const HR_REQUEST_STATUS_LABEL: Record<hrApi.AdvanceRequestStatus, string> = {
  AWAITING_SIGNATURE: "Not Signed Yet",
  REQUESTED: "To Decide",
  APPROVED: "Approved",
  DECLINED: "Declined",
  CANCELLED: "Withdrawn",
};
const requestTone = (s: hrApi.AdvanceRequestStatus): Tone =>
  s === "APPROVED" ? "ok" : s === "DECLINED" ? "bad" : s === "CANCELLED" ? "mute" : s === "REQUESTED" ? "blue" : "warn";

const OPEN: hrApi.AdvanceRequestStatus[] = ["AWAITING_SIGNATURE", "REQUESTED"];

/** "3 × 33 334 XAF", or just the amount when it comes back in one go. */
function repayment(r: Pick<hrApi.AdvanceRequest, "instalments" | "instalment_amount" | "amount">) {
  return Number(r.instalments) > 1
    ? `${r.instalments} × ${money(r.instalment_amount)}`
    : money(r.amount);
}

/* ── the employee's dialog ───────────────────────────────────────────────── */

/**
 * Ask, then sign. `existing` opens straight at the signature, for a request
 * created earlier and left unsigned.
 */
export function RequestAdvanceModal({
  existing = null,
  onClose,
  onDone,
}: {
  existing?: hrApi.AdvanceRequest | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [confirmSign, signUi] = useSigningProof();
  const [req, setReq] = React.useState<hrApi.AdvanceRequest | null>(existing);
  const [f, setF] = React.useState({
    amount: "",
    instalments: "1",
    first_period_code: nextPeriodCode(thisMonth()),
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [mark, setMark] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const amount = Number(f.amount) || 0;
  const months = Math.max(1, Math.trunc(Number(f.instalments) || 1));
  const each = amount > 0 ? Math.ceil(amount / months) : 0;
  const pastMonth = f.first_period_code < thisMonth();

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setReq(
        await hrApi.requestAdvance({
          amount,
          instalments: months,
          first_period_code: f.first_period_code,
        }),
      );
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (!req || !mark) return;
    setError(null);
    const proof = await confirmSign({ entityRef: req.agreement_ref, docType: hrApi.AGREEMENT_DOC_TYPE });
    if (!proof) return; // they backed out of the fingerprint
    setBusy(true);
    try {
      await hrApi.signAdvanceRequest(req.salary_advance_request_id, { mark_image_b64: mark, proof });
      toast.success(tr("Signed and sent to HR."));
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function readAgreement() {
    if (!req) return;
    try {
      await hrApi.downloadMyAdvanceAgreement(req);
    } catch (err) {
      setError(errMsg(err));
    }
  }

  if (!req) {
    return (
      <Modal open onClose={onClose} title={tr("Request an Advance")} size="md">
        <form onSubmit={ask} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Amount")} required className="sm:col-span-2">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="num text-right"
                value={f.amount}
                onChange={(e) => set("amount", e.target.value)}
              />
            </Field>
            <Field label={tr("Months to Repay")} required>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                className="num text-right"
                value={f.instalments}
                onChange={(e) => set("instalments", e.target.value)}
              />
            </Field>
            <Field
              label={tr("First Deduction")}
              required
              error={pastMonth ? tr("Choose this month or a later one.") : undefined}
            >
              <Input
                type="month"
                min={thisMonth()}
                value={f.first_period_code}
                onChange={(e) => set("first_period_code", e.target.value)}
              />
            </Field>
            {amount > 0 && (
              <p className="num text-sm text-muted-foreground sm:col-span-2" aria-live="polite">
                {months > 1 ? `${months} × ${money(each)}` : money(amount)}
              </p>
            )}
          </div>
          {error && <ErrorState message={error} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy || amount <= 0 || !f.first_period_code || pastMonth}
            >
              {tr("Continue")}
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={tr("Sign the Agreement")}
        description={req.doc_number || undefined}
        size="md"
      >
        <form onSubmit={sign} className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border p-3 text-sm">
            <dt className="micro">{tr("Advance")}</dt>
            <dd className="num text-right font-semibold">{money(req.amount)}</dd>
            <dt className="micro">{tr("Repayment")}</dt>
            <dd className="num text-right">{repayment(req)}</dd>
            <dt className="micro">{tr("First Deduction")}</dt>
            <dd className="text-right">{periodLabel(req.first_period_code)}</dd>
            {Number(req.instalments) > 1 && (
              <>
                <dt className="micro">{tr("Last Deduction")}</dt>
                <dd className="text-right">{periodLabel(req.last_period_code)}</dd>
              </>
            )}
          </dl>
          {/* @prose:keep the undertaking itself: what the employee signs has to be on the screen they sign it on. */}
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
            <p>
              {tv(
                "I have asked {{employer}} for this advance. If it is granted, I authorise my employer to take it back from my pay as shown above.",
                { employer: req.employer_name || tr("my employer") },
              )}
            </p>
            <p>
              {tr(
                "I give this assignment voluntarily, under article 75 of the Labour Code. If my request is declined, or I withdraw it first, it has no effect.",
              )}
            </p>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => void readAgreement()}>
            {tr("Read the Full Agreement")}
          </Button>
          <Field label={tr("Your Signature")} required>
            <SignaturePad onChange={setMark} clearLabel={tr("Clear")} />
          </Field>
          {error && <ErrorState message={error} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Later")}
            </Button>
            <Button type="submit" loading={busy} disabled={busy || !mark}>
              {tr("Sign and Send")}
            </Button>
          </div>
        </form>
      </Modal>
      {signUi}
    </>
  );
}

/* ── the employee's list (My HR › Pay) ───────────────────────────────────── */

export function MyAdvanceRequests({
  rows,
  onSign,
  onChanged,
}: {
  rows: hrApi.AdvanceRequest[];
  onSign: (r: hrApi.AdvanceRequest) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);

  async function withdraw(r: hrApi.AdvanceRequest) {
    const ok = await confirm({
      title: tr("Withdraw this request?"),
      body:
        r.status === "REQUESTED"
          ? tr("HR will not see it any more, and your signature on the agreement is cancelled.")
          : tr("It will not be sent to HR."),
      confirmLabel: tr("Withdraw Request"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(r.salary_advance_request_id);
    try {
      await hrApi.cancelAdvanceRequest(r.salary_advance_request_id);
      onChanged();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function agreement(r: hrApi.AdvanceRequest) {
    try {
      await hrApi.downloadMyAdvanceAgreement(r);
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.salary_advance_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num text-sm font-semibold text-foreground">{money(r.amount)}</span>
              <Pill tone={requestTone(r.status)}>{tr(MY_REQUEST_STATUS_LABEL[r.status])}</Pill>
            </div>
            <p className="num mt-0.5 text-xs text-muted-foreground">
              {tv("{{repay}} from {{month}}", { repay: repayment(r), month: periodLabel(r.first_period_code) })}
            </p>
            {r.status === "DECLINED" && r.decline_reason && (
              <p className="mt-0.5 text-xs text-muted-foreground">{r.decline_reason}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.status === "AWAITING_SIGNATURE" && (
              <Button size="sm" onClick={() => onSign(r)}>
                {tr("Sign")}
              </Button>
            )}
            {(r.status === "REQUESTED" || r.status === "APPROVED") && (
              <Button size="sm" variant="outline" onClick={() => void agreement(r)}>
                {tr("Agreement")}
              </Button>
            )}
            {OPEN.includes(r.status) && (
              <Button
                size="sm"
                variant="ghost"
                loading={busy === r.salary_advance_request_id}
                onClick={() => void withdraw(r)}
              >
                {tr("Withdraw")}
              </Button>
            )}
          </div>
        </div>
      ))}
      {confirmUi}
    </div>
  );
}

/* ── HR's queue (Payroll › Deductions) ───────────────────────────────────── */

/**
 * The requests employees have made. Only what is still open is listed: an
 * approved one is a deduction in the table below, and a declined or withdrawn
 * one is history the audit keeps. Approving needs `approve` on Payroll, the
 * same grant as recording an advance by hand, so `canDecide` comes from the
 * page's own `useCan`.
 */
export function AdvanceRequestQueue({
  rows,
  canDecide,
  onChanged,
}: {
  rows: hrApi.AdvanceRequest[];
  canDecide: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const [prompt, promptUi] = usePrompt();
  const [busy, setBusy] = React.useState<string | null>(null);

  async function approve(r: hrApi.AdvanceRequest) {
    const ok = await confirm({
      title: tv("Approve {{name}}'s advance?", { name: r.employee_name }),
      body: tv("{{amount}}, taken back as {{repay}} from {{month}}. The deduction is created with the signed agreement attached.", {
        amount: money(r.amount),
        repay: repayment(r),
        month: periodLabel(r.first_period_code),
      }),
      confirmLabel: tr("Approve Advance"),
    });
    if (!ok) return;
    setBusy(r.salary_advance_request_id);
    try {
      await hrApi.approveAdvanceRequest(r.salary_advance_request_id);
      toast.success(tr("Approved. The deduction is on the list below."));
      onChanged();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function decline(r: hrApi.AdvanceRequest) {
    const reason = await prompt({
      title: tv("Decline {{name}}'s advance?", { name: r.employee_name }),
      label: tr("Reason"),
      multiline: true,
      confirmLabel: tr("Decline Advance"),
      validate: (v) => (v.trim() ? null : tr("Say why. The employee will read it.")),
    });
    if (reason === null || reason === undefined) return;
    setBusy(r.salary_advance_request_id);
    try {
      await hrApi.declineAdvanceRequest(r.salary_advance_request_id, reason.trim());
      onChanged();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(null);
    }
  }

  async function agreement(r: hrApi.AdvanceRequest) {
    try {
      await hrApi.openAdvanceAgreement(r.salary_advance_request_id);
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.salary_advance_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{r.employee_name}</span>
              <Pill tone={requestTone(r.status)}>{tr(HR_REQUEST_STATUS_LABEL[r.status])}</Pill>
            </div>
            <p className="num mt-0.5 text-xs text-muted-foreground">
              {tv("{{amount}}: {{repay}} from {{month}}, asked {{date}}", {
                amount: money(r.amount),
                repay: repayment(r),
                month: periodLabel(r.first_period_code),
                date: dateFmt(r.requested_on),
              })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.status === "REQUESTED" && (
              <Button size="sm" variant="outline" onClick={() => void agreement(r)}>
                {tr("Agreement")}
              </Button>
            )}
            {canDecide && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === r.salary_advance_request_id}
                  onClick={() => void decline(r)}
                >
                  {tr("Decline")}
                </Button>
                {r.status === "REQUESTED" && (
                  <Button
                    size="sm"
                    loading={busy === r.salary_advance_request_id}
                    onClick={() => void approve(r)}
                  >
                    {tr("Approve")}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      ))}
      {confirmUi}
      {promptUi}
    </div>
  );
}
