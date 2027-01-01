/**
 * The reward of one KPI rating: what it is, and the window that recommends,
 * adjusts or withdraws it. It becomes an earning of the next payroll run, and is
 * locked once that run has paid it. Offered on the review, beside the rating.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { money } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { tr, tv } from "@/lib/i18n";
import { monthYear } from "@/lib/months";
import { errMsg } from "@/lib/use-resource";

/** What the window needs of a rating, whether it was read in the list or on its review. */
export type Rewardable = Pick<
  api.Appraisal,
  "appraisal_id" | "employee_name" | "cycle_name" | "reward_amount" | "reward_status" | "reward_month" | "reward_label"
> & { period_code?: string | null };

/** A reward and the payroll that pays it: one was filed under the round's own
 *  code for months, and no payroll ever looked for it there. */
export function RewardBadge({ a }: { a: Pick<Rewardable, "reward_amount" | "reward_status" | "reward_month"> }) {
  const amount = money(a.reward_amount);
  const month = a.reward_month ? monthYear(a.reward_month) : null;
  if (a.reward_status === "APPLIED")
    return <Pill tone="ok">{month ? tv("Paid {{amount}}, {{month}} payroll", { amount, month }) : tv("Paid {{amount}}", { amount })}</Pill>;
  if (a.reward_status === "PENDING")
    return (
      <Pill tone="warn">{month ? tv("Reward {{amount}}, {{month}} payroll", { amount, month }) : tv("Reward {{amount}}", { amount })}</Pill>
    );
  return null;
}

export function RewardForm({
  appraisal,
  onClose,
  onSaved,
}: {
  appraisal: Rewardable;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = React.useState(
    appraisal.reward_amount != null ? String(appraisal.reward_amount) : "",
  );
  const [label, setLabel] = React.useState(appraisal.reward_label || "");
  const round = appraisal.cycle_name || appraisal.period_code || "";
  // What the empty box shows is what the payslip prints.
  const suggested = tv("Performance bonus {{period}}", { period: round });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const name = appraisal.employee_name || tr("this employee");

  async function withdraw() {
    const ok = await confirm({
      title: tr("Withdraw this reward?"),
      body: tv("{{amount}} will not be paid to {{name}}.", { amount: money(appraisal.reward_amount), name }),
      confirmLabel: tr("Withdraw Reward"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.withdrawReward(appraisal.appraisal_id);
      toast.success(tr("The reward is withdrawn"));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await api.recommendReward(appraisal.appraisal_id, {
        amount: Number(amount),
        label: label.trim() || suggested,
      });
      toast.success(
        tv("{{amount}} will be paid to {{name}} with the {{month}} payroll", {
          amount: money(Number(amount)),
          name,
          month: monthYear(out.pay_month),
        }),
      );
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
      title={tr("Recommend Reward")}
      description={`${appraisal.employee_name || tr("Employee")} · ${round}`}
    >
      {confirmDialog}
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Reward Amount (XAF)")}
          required
          about={tr("Added to gross pay at the next payroll run and taxed, then locked once paid.")}
          aboutLabel={tr("About the reward")}
        >
          <Input
            type="number"
            min="1"
            className="num text-right"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={tr("Label")} about={tr("Optional. Printed on the payslip beside the amount.")}>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={suggested}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {appraisal.reward_status === "PENDING" && (
            <Button type="button" variant="ghost" className="mr-auto" onClick={() => void withdraw()} disabled={busy}>
              {tr("Withdraw Reward")}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!(Number(amount) > 0) || busy}>
            {tr("Recommend Reward")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
