/**
 * What is paid on a loan: what waits for somebody, the repayment table with the
 * payment to ask for, and the fees paid on their own.
 *
 * Money that leaves is a payment request (MOD-49). What a borrower pays back, a
 * penalty and a new rate are recorded here by one person and approved here by
 * another.
 */
import * as React from "react";
import { useAuth } from "@/app/auth/auth-context";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { EmptyState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import * as api from "@/lib/financing-api";
import { dateFmt, money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { errMsg } from "@/lib/use-resource";
import { BankTookDialog, FeeDialog, RepayDialog } from "./loan-repay";
import { ScheduleTable } from "./loan-table";
import { feeName, isLent, isMoney, leftOn, LINE_TONES, LINE_WORDS, OPEN_REQUESTS, rateLine, tableWords } from "./loan-words";

type Open = { line: api.ScheduleLine } | { fee: api.FeeDue } | { took: api.LoanRequest };

const TO_PAY = ["APPROVED", "PARTIALLY_DISBURSED"];

function requestName(r: api.LoanRequest) {
  if (r.source_kind === "LOAN_FEE") return feeName(r.fee_kind, r.fee_label);
  if (r.source_kind === "LOAN_ADVANCE") return tr("Money to hand over");
  return r.line_no ? tv("Payment {{n}}", { n: r.line_no }) : tr("Repayment");
}

/** Something one person recorded and another decides: which buttons this reader gets. */
type Recorded = { key: string; by: string | null; asks: string; does: string; approved: string; approve: () => Promise<unknown>; reject: (note: string) => Promise<unknown>; withdraw: () => Promise<unknown>; refuseTitle: string };

/** Requests not paid yet, and what was recorded that nobody approved yet. */
function Waiting({ loan, onTook, onChanged }: { loan: api.LoanDetail; onTook: (r: api.LoanRequest) => void; onChanged: () => void }) {
  const can = useCan("MOD-53");
  const canPay = useCan("MOD-49");
  const { user } = useAuth();
  const toast = useToast();
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);
  const requests = loan.requests.filter((r) => OPEN_REQUESTS.includes(r.status));
  const received = loan.repayments.filter((r) => r.status === "PENDING");
  const changes = loan.changes.filter((c) => c.status === "PENDING");
  if (!requests.length && !received.length && !changes.length) return null;
  const id = loan.debt_engagement_id;

  async function run(key: string, act: () => Promise<unknown>, done: string) {
    setBusy(key);
    try {
      await act();
      toast.success(done);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }
  async function refuse(r: Recorded) {
    const note = await prompt({ title: r.refuseTitle, label: tr("Reason"), multiline: true, confirmLabel: tr("Refuse"), cancelLabel: tr("Go Back"), validate: (v) => (v.trim().length >= 3 ? null : tr("Say why.")) });
    if (note) void run(`no${r.key}`, () => r.reject(note.trim()), tr("Refused."));
  }
  async function approve(r: Recorded) {
    if (await confirm({ title: r.asks, body: r.does, confirmLabel: tr("Approve"), cancelLabel: tr("Go Back") })) void run(r.key, r.approve, r.approved);
  }
  async function takeBack(r: Recorded) {
    if (await confirm({ title: tr("Take Back What You Recorded?"), body: tr("Nobody approves it any more. Nothing was written in the books."), confirmLabel: tr("Take Back"), cancelLabel: tr("Go Back") }))
      void run(r.key, r.withdraw, tr("Taken back."));
  }
  /** Approve and Refuse for somebody else; Take It Back for whoever recorded it. */
  function answers(r: Recorded) {
    const mine = Boolean(user?.user_id && r.by === user.user_id);
    return (
      <>
        {!mine && can("approve") && <Button size="sm" loading={busy === r.key} disabled={Boolean(busy)} onClick={() => void approve(r)}>{tr("Approve")}</Button>}
        {!mine && can("approve") && <Button size="sm" variant="outline" loading={busy === `no${r.key}`} disabled={Boolean(busy)} onClick={() => void refuse(r)}>{tr("Refuse")}</Button>}
        {mine && can("edit") && <Button size="sm" variant="outline" loading={busy === r.key} disabled={Boolean(busy)} onClick={() => void takeBack(r)}>{tr("Take Back")}</Button>}
        {!can("approve") && !mine && <span className="text-muted-foreground">{tr("Waiting for approval.")}</span>}
      </>
    );
  }
  const by = (r: { created_by_name: string | null }) => (r.created_by_name ? tv("Recorded by {{who}}", { who: r.created_by_name }) : "");

  return (
    <Panel title={tr("Waiting")}>
      <ul className="divide-y divide-line">
        {requests.map((r) => (
          <li key={r.cash_request_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{requestName(r)}</span>
              <span className="micro block">
                <AccessLink to={`/payments/requests/${r.cash_request_id}`} whenDenied="text" className="text-primary-ink hover:underline">{r.doc_number || tr("Payment Request")}</AccessLink>
                {` · ${statusWords(r.status, "CASH_REQUEST")}`}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <span className="num font-medium">{money(leftOn(r), r.currency)}</span>
              {/* What the bank takes by itself is confirmed here; anything else is paid from Payments. */}
              {TO_PAY.includes(r.status) && r.source_kind !== "LOAN_ADVANCE" && loan.party_kind === "BANK" && canPay("disburse") && (
                <Button size="sm" onClick={() => onTook(r)}>{tr("The Bank Took It")}</Button>
              )}
            </span>
          </li>
        ))}
        {received.map((r) => (
          <li key={r.debt_repayment_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{r.counterpart_account ? tr("Settled without money") : tr("Money received")}</span>
              <span className="micro block">
                {[dateFmt(r.paid_on), r.counterpart_account ? tv("Account {{code}}", { code: r.counterpart_account }) : r.treasury_account_label, by(r), r.note].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <span className="num font-medium">{money(r.amount, loan.currency)}</span>
              {answers({
                key: r.debt_repayment_id, by: r.created_by, asks: tr("Approve This Repayment?"), does: tr("It is written in the books, and the loan goes down by it."), approved: tr("Approved. It is in the books."), refuseTitle: tr("Refuse This Repayment"),
                approve: () => api.approveRepaid(id, r.debt_repayment_id), reject: (note) => api.rejectRepaid(id, r.debt_repayment_id, note), withdraw: () => api.withdrawRepaid(id, r.debt_repayment_id),
              })}
            </span>
          </li>
        ))}
        {changes.map((c) => {
          const penalty = c.kind === "PENALTY";
          return (
            <li key={c.debt_change_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-foreground">{penalty ? tr("Penalty") : tv("New rate from {{date}}", { date: dateFmt(c.on_day) })}</span>
                <span className="micro block">{[penalty ? dateFmt(c.on_day) : "", by(c), c.note].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="flex items-center gap-3">
                <span className="num font-medium">{penalty ? money(c.amount, loan.currency) : rateLine({ ...loan, interest_rate: c.rate })}</span>
                {answers({
                  key: c.debt_change_id, by: c.created_by,
                  asks: penalty ? tr("Approve This Penalty?") : tr("Approve This Rate?"),
                  does: penalty ? tr("It is written in the books, and is owed with the loan.") : tr("Interest is counted at this rate from its day."),
                  approved: penalty ? tr("Approved. It is in the books.") : tr("Approved. The new rate holds from its day."),
                  refuseTitle: penalty ? tr("Refuse This Penalty") : tr("Refuse This Rate"),
                  approve: () => api.approveChange(id, c.debt_change_id), reject: (note) => api.rejectChange(id, c.debt_change_id, note), withdraw: () => api.withdrawChange(id, c.debt_change_id),
                })}
              </span>
            </li>
          );
        })}
      </ul>
      {promptDialog}
      {confirmDialog}
    </Panel>
  );
}

function FeesPanel({ loan, onAsk }: { loan: api.LoanDetail; onAsk?: (f: api.FeeDue) => void }) {
  if (!loan.fees_due.length) return null;
  return (
    <Panel title={tr("Fees Paid on Their Own")}>
      <Table>
        <THead><TR><TH>{tr("Due On")}</TH><TH>{tr("Fee")}</TH><TH className="text-right">{tr("Amount")}</TH><TH>{tr("Status")}</TH></TR></THead>
        <TBody>
          {loan.fees_due.map((f) => (
            <TR key={`${f.debt_fee_id}:${f.due_on}`}>
              <TD className="whitespace-nowrap">{dateFmt(f.due_on)}</TD>
              <TD>{feeName(f.kind, f.label)}</TD>
              <TD className="num text-right">{money(f.amount, loan.currency)}</TD>
              <TD className="whitespace-nowrap">
                <span className="inline-flex items-center gap-2">
                  <Pill tone={LINE_TONES[f.status]}>{tr(LINE_WORDS[f.status])}</Pill>
                  {f.status === "ASKED" && f.cash_request_id ? <AccessLink to={`/payments/requests/${f.cash_request_id}`} whenDenied="text" className="micro text-primary-ink hover:underline">{f.request_number || tr("Payment Request")}</AccessLink> : null}
                  {/* @access:open given only to a reader who may edit Financing (PaymentsTab) */}
                  {onAsk && ["LATE", "DUE"].includes(f.status) ? <Button size="sm" variant="ghost" onClick={() => onAsk(f)}>{tr("Ask for Payment")}</Button> : null}
                </span>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

export function PaymentsTab({ loan, onEnter, onChanged }: { loan: api.LoanDetail; onEnter?: () => void; onChanged: () => void }) {
  const can = useCan("MOD-53");
  const [open, setOpen] = React.useState<Open | null>(null);
  const props = { loan, onClose: () => setOpen(null), onDone: onChanged };
  const running = loan.status === "ACTIVE" && !isLent(loan) && can("edit");
  const bank = loan.schedule_source === "BANK";
  const words = tableWords(loan);
  // Every late payment can be asked for, and the next one to come.
  const next = loan.schedule.find((l) => l.status === "DUE");
  const askable = (l: api.ScheduleLine) => l.status === "LATE" || l === next;
  // Lowered by us after more than was due was paid: the bank's own new table wins.
  const lowered = loan.status === "ACTIVE" && loan.interest_on === "TABLE" && !bank && loan.schedule.some((l) => l.status !== "PAID" && l.our_principal === null);
  return (
    <div className="space-y-4">
      <Waiting loan={loan} onTook={(took) => setOpen({ took })} onChanged={onChanged} />
      {lowered && (
        <Callout tone="info" title={tr("The payments to come were worked out again.")}>
          {words.again}
        </Callout>
      )}
      {loan.schedule.length ? (
        <Panel
          title={tr("Repayment Table")}
          subtitle={bank ? words.own : tr("Worked out from the terms")}
          action={onEnter ? <Button size="sm" variant="outline" onClick={onEnter}>{bank ? tr("Correct the Table") : words.enter}</Button> : undefined}
        >
          <ScheduleTable
            lines={loan.schedule}
            currency={loan.currency}
            compare={bank}
            action={running ? (l) => (askable(l) ? <Button size="sm" variant="ghost" onClick={() => setOpen({ line: l })}>{tr("Ask for Payment")}</Button> : null) : undefined}
          />
        </Panel>
      ) : isMoney(loan) ? (
        <EmptyState
          title={loan.plan === "FREE" ? tr("Repaid when it suits both sides") : tr("No repayment table")}
          hint={tr("When the lender gives a table, enter it here and it is followed.")}
          action={onEnter ? <Button variant="outline" onClick={onEnter}>{words.enter}</Button> : undefined}
        />
      ) : null}
      <FeesPanel loan={loan} onAsk={running ? (fee) => setOpen({ fee }) : undefined} />
      {open && "line" in open ? <RepayDialog {...props} line={open.line} /> : null}
      {open && "fee" in open ? <FeeDialog {...props} fee={open.fee} /> : null}
      {open && "took" in open ? <BankTookDialog {...props} request={open.took} /> : null}
    </div>
  );
}
