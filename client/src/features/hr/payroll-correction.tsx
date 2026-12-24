/**
 * Put a paid payslip right on the next one (Empower QA PAY-04).
 *
 * A payroll that is paid is never reopened: the payslips were sealed and the
 * money has gone. What was wrong is said on the next payslip instead, on a line
 * that names the month it corrects: arrears paid to the person, or an
 * overpayment taken back within the legal limit.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import * as api from "@/lib/hr-api";
import { francs, payrollErrMsg, periodLabel } from "./payroll-shared";

type Kind = "ARREARS" | "OVERPAYMENT";
type Correction = NonNullable<api.PayrollRunDetail["corrections"]>[number];

function CorrectionForm({
  item,
  period,
  onClose,
  onSaved,
}: {
  item: api.PayrollItem;
  period: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = React.useState<Kind>("ARREARS");
  const [amount, setAmount] = React.useState("");
  const [months, setMonths] = React.useState("1");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const name = item.employee_name || tr("this employee");
  const whole = Math.round(Number(amount) || 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!item.payroll_run_item_id) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api.correctPayslip(item.payroll_run_item_id, {
        kind,
        amount: whole,
        reason: reason.trim(),
        ...(kind === "OVERPAYMENT" ? { instalments: Number(months) || 1 } : {}),
      });
      const month = periodLabel(out.pay_month);
      toast.success(
        kind === "ARREARS"
          ? tv("{{amount}} will be paid to {{name}} with the {{month}} payroll", { amount: francs(whole), name, month })
          : tv("{{amount}} will be taken back from {{name}} from the {{month}} payroll", { amount: francs(whole), name, month }),
      );
      onSaved();
      onClose();
    } catch (err) {
      setError(payrollErrMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} wrapTitle title={tv("Correct {{name}}'s {{month}} Pay", { name, month: periodLabel(period) })}>
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("What Was Wrong")}
          about={tr(
            "The payslip already paid does not change. The next payroll carries a line that names the month it puts right. An overpayment is taken back within the share of pay the law allows (décret 94/197).",
          )}
        >
          <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="ARREARS">{tr("Paid too little: pay the rest")}</option>
            <option value="OVERPAYMENT">{tr("Paid too much: take it back")}</option>
          </Select>
        </Field>
        <Field label={kind === "ARREARS" ? tr("Gross Amount Owed (XAF)") : tr("Amount to Take Back (XAF)")} required>
          <Input
            type="number"
            min="1"
            step="1"
            className="num text-right"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        {kind === "OVERPAYMENT" && (
          <Field label={tr("Over How Many Months")}>
            <Input
              type="number"
              min="1"
              max="60"
              step="1"
              className="num text-right"
              value={months}
              onChange={(e) => setMonths(e.target.value)}
            />
          </Field>
        )}
        <Field label={tr("Reason")} required about={tr("The employee will ask about it, and an inspector will read it.")}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={whole < 1 || !reason.trim() || busy}>
            {tr("Correct on the Next Payslip")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** On a paid payslip: what is already promised on the next one, and the way to correct it. */
export function PayslipCorrection({
  item,
  period,
  correction,
  canCorrect,
  onChanged,
}: {
  item: api.PayrollItem;
  period: string;
  correction?: Correction;
  canCorrect: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmUi] = useConfirm();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const waiting = correction?.status === "PENDING";

  async function withdraw() {
    if (!item.payroll_run_item_id || !correction) return;
    const ok = await confirm({
      title: tr("Take back these arrears?"),
      body: tv("{{amount}} will not be paid with the {{month}} payroll.", {
        amount: francs(correction.amount),
        month: periodLabel(correction.pay_month),
      }),
      confirmLabel: tr("Take Back Arrears"),
      cancelLabel: tr("Keep Them"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.withdrawArrears(item.payroll_run_item_id);
      onChanged();
    } catch (e) {
      toast.error(payrollErrMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!correction && !canCorrect) return null;
  return (
    <div className="space-y-3">
      {confirmUi}
      {correction && (
        <Callout tone="info" title={tr("Corrected on Another Payslip")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {waiting
                ? tv("{{amount}} will be paid with the {{month}} payroll.", { amount: francs(correction.amount), month: periodLabel(correction.pay_month) })
                : tv("{{amount}} is on the {{month}} payslip.", { amount: francs(correction.amount), month: periodLabel(correction.pay_month) })}
            </span>
            {waiting && canCorrect && (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void withdraw()}>
                {tr("Take Back")}
              </Button>
            )}
          </div>
        </Callout>
      )}
      {canCorrect && (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          {tr("Correct This Pay")}
        </Button>
      )}
      {open && (
        <CorrectionForm item={item} period={period} onClose={() => setOpen(false)} onSaved={onChanged} />
      )}
    </div>
  );
}
