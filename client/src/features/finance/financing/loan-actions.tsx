/**
 * What can be done to a loan now: one next step for this reader, and the rest
 * behind the three dots. Money that leaves is a payment request, never a button
 * here.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { useToast } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/use-prompt";
import { useAuth } from "@/app/auth/auth-context";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import * as api from "@/lib/financing-api";
import { todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { DetailsDialog, FilesDialog, RateDialog, ReceiveDialog, RemindersDialog, TableDialog } from "./loan-dialogs";
import { LoanForm } from "./loan-form";
import { PaidBackDialog, PenaltyDialog, RepayDialog, SettleDialog } from "./loan-repay";
import { isLent, isMoney, tableWords, takes } from "./loan-words";

export type LoanWindow = "correct" | "receive" | "table" | "files" | "reminders" | "details" | "repay" | "rate" | "paid_back" | "settle" | "penalty";

const said = (v: string) => (v.trim().length >= 3 ? null : tr("Say why."));

export function LoanActions({
  loan,
  open,
  setOpen,
  onChanged,
}: {
  loan: api.LoanDetail;
  open: LoanWindow | null;
  setOpen: (w: LoanWindow | null) => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-53");
  const { user } = useAuth();
  const toast = useToast();
  const [prompt, promptDialog] = usePrompt();
  const [decide, decideDialogs] = useDecideApproval();
  const [busy, setBusy] = React.useState<string | null>(null);
  const id = loan.debt_engagement_id;
  const { status } = loan;
  const lent = isLent(loan);
  const money = isMoney(loan);
  const mine = Boolean(user?.user_id && loan.created_by === user.user_id);
  const waits = status === "PENDING";
  // On a chain, whoever it waits for answers it; with none, whoever may approve Financing.
  const myTurn = waits && Boolean(loan.approval?.may_decide);
  const close = () => setOpen(null);

  async function run(what: string, act: () => Promise<unknown>, done?: string) {
    setBusy(what);
    try {
      await act();
      if (done) toast.success(done);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }
  const answer = (action: DecideAction) => void run(action, () => decide(loan.approval || {}, action));

  async function giveUp() {
    const note = await prompt({
      title: tr("Cancel the Loan"), label: tr("Reason"), description: tr("No money has moved, so nothing is taken out of the books."), multiline: true,
      confirmLabel: tr("Cancel the Loan"), cancelLabel: tr("Keep It"), validate: said,
    });
    if (note) void run("cancel", () => api.cancelLoan(id, note.trim()), tr("Loan cancelled."));
  }
  async function takeBack() {
    const note = await prompt({
      title: tr("Take Back What Was Recorded"), label: tr("Reason"),
      description: tr("The entry that brought the money in is reversed, with any interest since. The loan waits for its money again."), multiline: true,
      confirmLabel: tr("Reverse the Entry"), cancelLabel: tr("Keep It"), validate: said,
    });
    if (note) void run("undo", () => api.undoReceiveLoan(id, note.trim()), tr("Taken back. The loan waits for its money again."));
  }
  async function end() {
    const on = await prompt({
      title: takes(loan) === "GUARANTEE" ? tr("The Guarantee Is Released") : tr("Close This Credit"), label: tr("Date"), type: "date", defaultValue: todayISO(),
      confirmLabel: tr("Close It"), cancelLabel: tr("Keep It"), validate: (v) => (v ? null : tr("Choose the day.")),
    });
    if (on) void run("close", () => api.closeLoan(id, { closed_on: on }), tr("Closed."));
  }

  let next: React.ReactNode = null;
  if (myTurn) {
    next = (
      <>
        {/* @access:open the server says whose turn it is (approval.may_decide), and asks again when the answer comes */}
        <Button size="sm" loading={busy === "approve"} disabled={Boolean(busy)} onClick={() => answer("approve")}>{tr("Approve")}</Button>
        {/* @access:open as Approve above */}
        <Button size="sm" variant="outline" loading={busy === "reject"} disabled={Boolean(busy)} onClick={() => answer("reject")}>{tr("Reject")}</Button>
      </>
    );
  } else if (status === "REJECTED" && can("edit")) {
    next = <Button size="sm" onClick={() => setOpen("correct")}>{tr("Correct and Send Again")}</Button>;
  } else if (status === "APPROVED" && !lent && can("approve")) {
    next = <Button size="sm" onClick={() => setOpen("receive")}>{takes(loan) === "LEASE" ? tr("Record the Handover") : tr("Record the Money Received")}</Button>;
  } else if (status === "ACTIVE" && money && !lent && can("edit")) {
    next = <Button size="sm" onClick={() => setOpen("repay")}>{tr("Ask for a Repayment")}</Button>;
  } else if (status === "ACTIVE" && money && lent && can("edit")) {
    next = <Button size="sm" onClick={() => setOpen("paid_back")}>{tr("Record Money Received")}</Button>;
  }

  const item = (label: string, onSelect: () => void) => <DropdownItem key={label} onSelect={onSelect}>{label}</DropdownItem>;
  const live = ["PENDING", "APPROVED", "ACTIVE"].includes(status);
  const items = [
    waits && can("edit") && (mine || !myTurn) ? item(tr("Correct the Loan"), () => setOpen("correct")) : null,
    money && live && can("edit") ? item(tableWords(loan).enter, () => setOpen("table")) : null,
    // A loan that follows a table takes the lender's new one instead.
    status === "ACTIVE" && money && loan.interest_on === "BALANCE" && ["SIMPLE", "COMPOUND"].includes(loan.interest_method) && can("edit") && !loan.changes.some((c) => c.kind === "RATE" && c.status === "PENDING") ? item(tr("Change the Rate"), () => setOpen("rate")) : null,
    status === "ACTIVE" && money && can("edit") ? item(tr("Settle Without Money"), () => setOpen("settle")) : null,
    status === "ACTIVE" && money && can("edit") ? item(tr("Add a Penalty"), () => setOpen("penalty")) : null,
    live && !lent && can("edit") ? item(tr("Files That Use It"), () => setOpen("files")) : null,
    status !== "CANCELLED" && can("edit") ? item(tr("Reminders"), () => setOpen("reminders")) : null,
    status !== "CANCELLED" && can("edit") ? item(tr("Loan Details"), () => setOpen("details")) : null,
    status === "ACTIVE" && !money && can("approve") ? item(takes(loan) === "GUARANTEE" ? tr("Release the Guarantee") : tr("Close This Credit"), () => void end()) : null,
  ].filter(Boolean);
  const untouched = status === "ACTIVE" && !lent && Boolean(loan.drawdown_entry_id) && loan.repayments.length === 0;
  const risky = [
    untouched && can("approve") ? <DropdownItem key="undo" destructive onSelect={() => void takeBack()}>{tr("Take Back What Was Recorded")}</DropdownItem> : null,
    ["PENDING", "APPROVED", "REJECTED"].includes(status) && can("edit") ? <DropdownItem key="cancel" destructive onSelect={() => void giveUp()}>{tr("Cancel the Loan")}</DropdownItem> : null,
  ].filter(Boolean);

  const windowProps = { loan, onClose: close, onDone: onChanged };
  return (
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {next}
      {items.length || risky.length ? (
        <MoreMenu label={tr("Loan Actions")} disabled={Boolean(busy)}>
          {items}
          {items.length && risky.length ? <DropdownSeparator /> : null}
          {risky}
        </MoreMenu>
      ) : null}
      {promptDialog}
      {decideDialogs}
      {open === "correct" && (
        <LoanForm
          loan={loan}
          onClose={close}
          onSaved={() => {
            toast.success(tr("Sent for approval."));
            close();
            onChanged();
          }}
        />
      )}
      {open === "receive" && <ReceiveDialog {...windowProps} />}
      {open === "table" && <TableDialog {...windowProps} />}
      {open === "rate" && <RateDialog {...windowProps} />}
      {open === "files" && <FilesDialog {...windowProps} />}
      {open === "reminders" && <RemindersDialog {...windowProps} />}
      {open === "details" && <DetailsDialog {...windowProps} />}
      {open === "repay" && <RepayDialog {...windowProps} />}
      {open === "paid_back" && <PaidBackDialog {...windowProps} />}
      {open === "settle" && <SettleDialog {...windowProps} />}
      {open === "penalty" && <PenaltyDialog {...windowProps} />}
    </div>
  );
}
