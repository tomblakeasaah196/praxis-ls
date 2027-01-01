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
 * Ask (amount, months, first month), then Sign (the agreement, Apply My
 * Signature, the fingerprint or face). The request is created between the two,
 * because the signature is made on a numbered document that has to exist
 * first. Closing the dialog at the second step leaves the request waiting for
 * the signature, and the Overview's "Waiting on You" brings it back.
 *
 * ── WHY IT IS THEIR SAVED SIGNATURE, AND THEN CONFIRMED ────────────────────
 *
 * Code du travail art. 75(1)(c): an advance comes back out of pay only under
 * the employee's own voluntary assignment. The employee's saved signature (My
 * Signature, 14800) is what prints on the agreement, with their name stamp when
 * they have one and tick it: the same Apply My Signature a payslip's receipt
 * uses, so nobody draws their signature again for each advance. The server
 * loads the marks from the session, never from this screen. The passkey (or
 * the password, or the emailed code) is what proves it was the employee who
 * applied it, on this exact version of the document.
 *
 * No saved signature: the same Callout Payroll's Confirm Receipt shows, linking
 * to My Signature. The request waits in "Waiting on You" until they are back.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { MonthSelect } from "@/components/ui/month-select";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { AccessLink } from "@/components/ui/access-link";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { ApiError } from "@/lib/api-client";
import { addMonths } from "@/lib/months";
import { errMsg, useResource } from "@/lib/use-resource";
import { getApplyOptions, getMySignature } from "@/lib/my-signature-api";
import { money, dateFmt } from "@/lib/format";
import * as hrApi from "@/lib/hr-api";
import { nextPeriodCode, periodLabel, thisMonth } from "./payroll-shared";
import { AgreementViewer } from "./advance-agreement-viewer";
import { screenLanguage } from "./agreement-language";
import { serverWords } from "@/lib/server-words";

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
function repayment(r: Pick<hrApi.AdvanceRequest, "instalments" | "instalment_amount" | "amount" | "currency">) {
  return Number(r.instalments) > 1
    ? `${r.instalments} × ${money(r.instalment_amount, r.currency)}`
    : money(r.amount, r.currency);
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
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The full agreement, open in the viewer over this dialog (B-08).
  const [reading, setReading] = React.useState(false);

  // Apply My Signature (14800): what this person has saved, and whether this
  // document type ticks the name stamp by default (Settings › Signatures).
  // Fresh, so a signature saved on My Signature a moment ago is seen.
  const mine = useResource(
    () =>
      Promise.all([
        getMySignature(),
        getApplyOptions(hrApi.AGREEMENT_DOC_TYPE).catch(() => {
          /* @silent:parse: without the options only the stamp's default tick is lost. */
          return null;
        }),
      ]),
    [],
    { fresh: true },
  );
  const signature = mine.data?.[0]?.signature?.image ? mine.data[0].signature : null;
  const stamp = mine.data?.[0]?.name_stamp?.image ? mine.data[0].name_stamp : null;
  const stampDefault = Boolean(mine.data?.[1]?.defaults?.name_stamp);
  const [addStamp, setAddStamp] = React.useState<boolean | null>(null);
  const withStamp = Boolean(stamp) && (addStamp ?? stampDefault);
  // The server said there is none (removed on another tab since this opened).
  const [noSignature, setNoSignature] = React.useState(false);
  const canApply = Boolean(signature) && !noSignature;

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
    if (!req || !canApply) return;
    setError(null);
    const proof = await confirmSign({ entityRef: req.agreement_ref, docType: hrApi.AGREEMENT_DOC_TYPE });
    if (!proof) return; // they backed out of the fingerprint
    setBusy(true);
    try {
      // The language they read it in on this screen is the language they sign
      // in, and the signed record keeps it (B-09).
      await hrApi.signAdvanceRequest(req.salary_advance_request_id, {
        add_name_stamp: withStamp,
        proof,
        language: screenLanguage(),
      });
      toast.success(tr("Signed and sent to HR."));
      onDone();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === "NO_SIGNATURE_ON_FILE") setNoSignature(true);
      else setError(errMsg(err));
    } finally {
      setBusy(false);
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
              <MonthSelect
                from={thisMonth()}
                to={addMonths(thisMonth(), 24)}
                value={f.first_period_code}
                onChange={(m) => set("first_period_code", m)}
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
            <dd className="num text-right font-semibold">{money(req.amount, req.currency)}</dd>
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
                "I have asked {{employer}} for this advance. If it is granted, I authorise my employer to deduct it from my pay as shown above.",
                { employer: req.employer_name || tr("my employer") },
              )}
            </p>
            <p>
              {/* Says what the French says, and what article 75 asks for: a
                  written authorisation, given voluntarily (B-09). */}
              {tr(
                "This is my written authorisation for that deduction, given voluntarily as an assignment of salary under article 75 of the Labour Code. If my request is declined, or I withdraw it first, this authorisation has no effect.",
              )}
            </p>
          </div>
          {/* Opens on the click: the viewer shows a placeholder while the
              agreement loads, and covers this button until it is closed. */}
          <Button type="button" variant="ghost" size="sm" disabled={reading} onClick={() => setReading(true)}>
            {tr("Read the Full Agreement")}
          </Button>
          <div role="group" aria-labelledby="advance-signature-label" className="space-y-1.5">
            <p id="advance-signature-label" className="text-sm font-medium text-foreground">
              {tr("Your Signature")}
            </p>
            {mine.loading ? (
              <LoadingRow />
            ) : mine.error ? (
              <ErrorState message={mine.error} />
            ) : canApply && signature ? (
              <div className="flex flex-col gap-3">
                {/* As it prints: the signature, the name stamp to its right. Same frame as My Signature. */}
                <div className="flex flex-wrap items-center gap-3">
                  <img
                    src={signature.image}
                    alt={tr("Your Signature")}
                    className="h-24 max-w-xs rounded-md border bg-background object-contain p-2"
                  />
                  {withStamp && stamp && (
                    <img
                      src={stamp.image}
                      alt={tr("Name Stamp")}
                      className="h-20 max-w-xs rounded-md border bg-background object-contain p-2"
                    />
                  )}
                </div>
                {stamp && (
                  <Checkbox label={tr("Add My Name Stamp")} checked={withStamp} onCheckedChange={setAddStamp} />
                )}
              </div>
            ) : (
              <Callout
                tone="warn"
                title={tr("Add your signature first.")}
                action={<AccessLink to="/workspace/my-signature">{tr("Open My Signature")}</AccessLink>}
              >
                {tr("Your saved signature is what signs the agreement.")}
              </Callout>
            )}
          </div>
          {error && <ErrorState message={error} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr("Later")}
            </Button>
            <Button type="submit" loading={busy} disabled={busy || !canApply}>
              {tr("Apply My Signature")}
            </Button>
          </div>
        </form>
      </Modal>
      {signUi}
      {reading && <AgreementViewer request={req} scope="self" onClose={() => setReading(false)} />}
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
  const [viewing, setViewing] = React.useState<hrApi.AdvanceRequest | null>(null);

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

  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.salary_advance_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num text-sm font-semibold text-foreground">{money(r.amount, r.currency)}</span>
              <Pill tone={requestTone(r.status)}>{trc(MY_REQUEST_STATUS_LABEL[r.status], "request")}</Pill>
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
              <Button size="sm" variant="outline" onClick={() => setViewing(r)}>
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
      {viewing && <AgreementViewer request={viewing} scope="self" onClose={() => setViewing(null)} />}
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
  const [viewing, setViewing] = React.useState<hrApi.AdvanceRequest | null>(null);

  async function approve(r: hrApi.AdvanceRequest) {
    const ok = await confirm({
      title: tv("Approve {{name}}'s advance?", { name: r.employee_name }),
      body: tv("{{amount}}, taken back as {{repay}} from {{month}}. The deduction is created with the signed agreement attached.", {
        amount: money(r.amount, r.currency),
        repay: repayment(r),
        month: periodLabel(r.first_period_code),
      }),
      confirmLabel: tr("Approve Advance"),
    });
    if (!ok) return;
    setBusy(r.salary_advance_request_id);
    try {
      const out = await hrApi.approveAdvanceRequest(r.salary_advance_request_id);
      // Approving also asks Finance to pay it out (PAY-06). Say which happened.
      const pay = out.payment;
      if (pay?.error) toast.error(tv("Approved, but the payment was not requested: {{why}}", { why: serverWords(pay.error) }));
      else if (pay?.cash_request_id) toast.success(tr("Approved. Finance is asked to pay it."));
      else toast.success(tr("Approved. The deduction is on the list below."));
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

  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.salary_advance_request_id} className="lux-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">{r.employee_name}</span>
              <Pill tone={requestTone(r.status)}>{trc(HR_REQUEST_STATUS_LABEL[r.status], "request")}</Pill>
            </div>
            <p className="num mt-0.5 text-xs text-muted-foreground">
              {tv("{{amount}}: {{repay}} from {{month}}, asked {{date}}", {
                amount: money(r.amount, r.currency),
                repay: repayment(r),
                month: periodLabel(r.first_period_code),
                date: dateFmt(r.requested_on),
              })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.status === "REQUESTED" && (
              <Button size="sm" variant="outline" onClick={() => setViewing(r)}>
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
      {viewing && <AgreementViewer request={viewing} scope="hr" onClose={() => setViewing(null)} />}
    </div>
  );
}
