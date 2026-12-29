/**
 * The windows money comes back through, both ways: a repayment asked for, a fee
 * asked for, what the bank took by itself, what a borrower paid back, a debt
 * that ends without money, and a penalty.
 *
 * How a payment is shared between interest and principal is worked out by the
 * server, here and again on the day it is paid.
 */
import * as React from "react";
import { financing, loan as rules } from "@praxis/shared";
import { AmountInput } from "@/components/amount-input";
import { OtherAmount } from "@/components/other-amount";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import * as api from "@/lib/financing-api";
import { dateFmt, money, todayISO } from "@/lib/format";
import { tn, tr, tv } from "@/lib/i18n";
import { useDebounced } from "@/lib/use-debounced";
import { useExchange } from "@/lib/use-exchange";
import { useResource } from "@/lib/use-resource";
import { errorsOf } from "./loan-form-model";
import { AccountSelect } from "./loan-parts";
import { useSend, type LoanDialogProps } from "./use-send";
import { feeName, isLent, leftOn, OPEN_REQUESTS } from "./loan-words";

const TWO = "grid gap-4 sm:grid-cols-2";
const typed = (v: string) => (v.trim() === "" ? undefined : Number(v));
/** A figure as an amount box holds it. */
const box = (n: number | string | null | undefined) => (Number(n) > 0 ? String(Number(n)) : "");

function Figures({ rows, total }: { rows: ([string, string] | null | false)[]; total: [string, string] }) {
  return (
    <dl className="space-y-1.5 rounded-lg border border-border p-3 text-sm">
      {rows.filter((r): r is [string, string] => Boolean(r)).map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="num">{value}</dd></div>
      ))}
      <div className="flex justify-between gap-3 font-semibold"><dt>{total[0]}</dt><dd className="num">{total[1]}</dd></div>
    </dl>
  );
}

/* ── Asking for a repayment ──────────────────────────────────────────────── */

type What = "line" | "all" | "amount";

export function RepayDialog({ loan, line: given, onClose, onDone }: LoanDialogProps & { line?: api.ScheduleLine }) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const id = loan.debt_engagement_id;
  const line = given || loan.schedule.find((l) => l.status === "LATE" || l.status === "DUE");
  const [what, setWhat] = React.useState<What>(line ? "line" : "all");
  const [on, setOn] = React.useState(todayISO());
  const [amount, setAmount] = React.useState("");
  const [fees, setFees] = React.useState<string | null>(null);
  // The lender's own penalty for paying late. Untouched, it is what the rate agreed gives.
  const [penalty, setPenalty] = React.useState<string | null>(null);
  const settled = useDebounced(amount, 300);
  const settledPenalty = useDebounced(penalty, 300);
  const own = settledPenalty === null || what === "amount" ? {} : { penalty: Number(settledPenalty) || 0 };
  const ask = { ...(what === "line" ? { line_id: line?.debt_schedule_line_id } : what === "all" ? { everything: true, on } : { amount: typed(settled) }), ...own };
  const ready = what !== "amount" || (typed(settled) || 0) > 0;
  const { data: p, error: refused, loading } = useResource(
    () => (ready ? api.repaymentProposal(id, ask) : Promise.resolve(null)), [id, what, line?.debt_schedule_line_id, what === "all" ? on : "", what === "amount" ? settled : "", own.penalty]);
  const shown = ready ? p : null;
  const extra = fees === null ? shown?.fees || 0 : Number(fees) || 0;
  const cash = (n: number) => money(n, loan.currency);
  const asked = loan.requests.filter((r) => r.source_kind === "LOAN_REPAYMENT" && OPEN_REQUESTS.includes(r.status)).reduce((a, r) => a + leftOn(r), 0);
  return (
    <Modal open onClose={onClose} title={tr("Ask for a Repayment")} description={tr("A payment request goes for approval. The repayment is recorded when it is paid.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (shown) void send(() => api.askRepayment(id, { ...ask, ...(fees === null ? {} : { fees: extra }) }), tr("The payment request is sent for approval."));
        }}
      >
        <Segmented
          label={tr("What to Repay")}
          value={what}
          onChange={(v) => {
            setWhat(v);
            setFees(null);
            setPenalty(null);
          }}
          options={[...(line ? [{ value: "line" as const, label: tr("One Payment") }] : []), { value: "all" as const, label: tr("Everything") }, { value: "amount" as const, label: tr("Another Amount") }]}
        />
        {what === "line" && line && <p className="text-sm text-muted-foreground">{tv("Payment {{n}}, due on {{date}}.", { n: line.no, date: dateFmt(line.due_on) })}</p>}
        {what === "all" && (
          <Field label={tr("Day It Will Be Paid")} required about={tr("Interest runs to that day. The figure is worked out again when it is paid.")}>
            <DateField value={on} min={todayISO()} onChange={(v) => setOn(v || todayISO())} />
          </Field>
        )}
        {what === "amount" && (
          <Field
            label={tv("Amount ({{currency}})", { currency: loan.currency })}
            required
            about={tr("The interest owed is paid first, then the principal. What is over what is due lowers the payments still to come.")}
          >
            <AmountInput value={amount} decimals={loan.decimals} onChange={setAmount} className="num text-right" />
          </Field>
        )}
        {what !== "line" && asked > 0 && <p className="text-sm text-muted-foreground">{tv("{{amount}} already asked for is left out.", { amount: cash(asked) })}</p>}
        {ready && refused ? <ErrorState message={refused} /> : null}
        {shown ? (
          <>
            {shown.late && (
              <Field
                label={tv("Penalty for Paying Late ({{currency}})", { currency: loan.currency })}
                about={tr("Worked out by the rate agreed, for the days it is late. Type the lender's own figure if it is another. A penalty already recorded is added by itself.")}
              >
                <AmountInput value={penalty ?? box(shown.penalty_late)} decimals={loan.decimals} onChange={setPenalty} className="num text-right" />
              </Field>
            )}
            <Field label={tv("Fees Paid With It ({{currency}})", { currency: loan.currency })} about={tr("What the lender adds to this payment: the fee of an instalment, or the one for repaying early.")}>
              <AmountInput value={fees ?? box(shown.fees)} decimals={loan.decimals} onChange={setFees} className="num text-right" />
            </Field>
            <Figures
              rows={[[tr("Principal"), cash(shown.principal)], [tr("Interest"), cash(shown.interest)], shown.penalty > 0 && [tr("Penalty"), cash(shown.penalty)], extra > 0 && [tr("Fees"), cash(extra)]]}
              total={[tr("To Pay"), cash(Math.round((shown.amount + extra) * 100) / 100)]}
            />
            {shown.closes ? <Callout tone="info">{tr("This payment ends the loan.")}</Callout> : null}
          </>
        ) : null}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!shown || loading || settled !== amount || settledPenalty !== penalty} onCancel={onClose} saveLabel={tr("Ask for the Payment")} />
      </form>
    </Modal>
  );
}

/** One payment of a fee paid on its own, at the lender's figure when it is another. */
export function FeeDialog({ loan, fee, onClose, onDone }: LoanDialogProps & { fee: api.FeeDue }) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const [amount, setAmount] = React.useState(box(fee.amount));
  return (
    <Modal open onClose={onClose} title={feeName(fee.kind, fee.label)} description={tr("A payment request goes for approval.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send(() => api.askFee(loan.debt_engagement_id, { debt_fee_id: fee.debt_fee_id, due_on: fee.due_on, amount: Number(amount) }), tr("The payment request is sent for approval."));
        }}
      >
        <Field label={tv("Amount Due on {{date}} ({{currency}})", { date: dateFmt(fee.due_on), currency: loan.currency })} required about={tr("Worked out from the terms. Type the lender's own figure if it is another.")}>
          <AmountInput value={amount} decimals={loan.decimals} onChange={setAmount} className="num text-right" />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!(Number(amount) > 0)} onCancel={onClose} saveLabel={tr("Ask for the Payment")} />
      </form>
    </Modal>
  );
}

/* ── On one of our accounts ──────────────────────────────────────────────── */

/** The day, the account and how much; and the second amount when the account is in another currency. */
function useAccountMove(loan: api.LoanDetail, start: { amount: number; on?: string }) {
  const choices = useResource(() => api.financingChoices(), []);
  const [on, setOn] = React.useState(start.on || todayISO());
  const [account, setAccount] = React.useState(loan.treasury_account_id || "");
  const [amount, setAmount] = React.useState(box(start.amount));
  const [other, setOther] = React.useState("");
  const accounts = (choices.data?.accounts || []).filter((a) => a.entity_id === loan.entity_id);
  const chosen = accounts.find((a) => a.treasury_account_id === account) || null;
  const exchange = useExchange({ account: chosen, currency: loan.currency, amount: Number(amount) || 0, on });
  return {
    ready: Boolean(on && chosen && Number(amount) > 0), failed: choices.error,
    values: { paid_on: on, treasury_account_id: account, amount: Number(amount), account_amount: exchange.crosses ? typed(other) ?? null : null },
    on, setOn, account, setAccount, amount, setAmount: (v: string) => { setAmount(v); setOther(""); }, other, setOther, accounts, exchange,
  };
}

function AccountMove({ loan, move, words }: { loan: api.LoanDetail; move: ReturnType<typeof useAccountMove>; words: { on: string; account: string; other: string } }) {
  return (
    <div className={TWO}>
      <Field label={words.on} required>
        <DateField value={move.on} min={rules.dayOf(loan.received_on) || undefined} max={todayISO()} onChange={move.setOn} />
      </Field>
      <Field label={tv("Amount ({{currency}})", { currency: loan.currency })} required>
        <AmountInput value={move.amount} decimals={loan.decimals} onChange={move.setAmount} className="num text-right" />
      </Field>
      <Field label={words.account} required className="sm:col-span-2">
        <Select value={move.account} onChange={(e) => move.setAccount(e.target.value)}>
          <option value="">{tr("Choose an account")}</option>
          {move.accounts.map((a) => <option key={a.treasury_account_id} value={a.treasury_account_id}>{`${a.label} · ${a.currency}`}</option>)}
        </Select>
      </Field>
      {move.exchange.crosses && (
        <OtherAmount
          side="account"
          exchange={move.exchange}
          label={words.other}
          about={tr("Worked out at the day's rate. Type what the bank really took if it used its own.")}
          value={move.other}
          onChange={move.setOther}
        />
      )}
    </div>
  );
}

/** The bank paid itself: somebody says the day, the account and how much. */
export function BankTookDialog({ loan, request, onClose, onDone }: LoanDialogProps & { request: api.LoanRequest }) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const line = loan.schedule.find((l) => l.no === request.line_no);
  const left = leftOn(request);
  const move = useAccountMove(loan, { amount: left, on: line && line.due_on < todayISO() ? line.due_on : undefined });
  return (
    <Modal open onClose={onClose} title={tr("The Bank Took It")} description={tr("Read the date and the amount on the bank statement.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send(() => api.bankTook(loan.debt_engagement_id, request.cash_request_id, move.values), tr("The payment is recorded."));
        }}
      >
        <AccountMove loan={loan} move={move} words={{ on: tr("Day the Bank Took It"), account: tr("From Our Account"), other: tv("Amount Leaving the Account ({{currency}})", { currency: move.exchange.accountCurrency }) }} />
        {Number(move.amount) > left ? <Callout tone="warn">{tv("{{amount}} was approved. Confirm that, then ask for the rest.", { amount: money(left, loan.currency) })}</Callout> : null}
        {(error || move.failed) && <ErrorState message={error || move.failed || ""} />}
        <FormButtons busy={busy} disabled={!move.ready || Number(move.amount) > left} onCancel={onClose} saveLabel={tr("Record the Payment")} />
      </form>
    </Modal>
  );
}

/** The next payment expected, or all that is owed when no table says. */
const expected = (loan: api.LoanDetail) => loan.schedule.find((l) => l.status === "LATE" || l.status === "DUE")?.left || loan.owed.total;

/** A borrower paid us back. */
export function PaidBackDialog({ loan, onClose, onDone }: LoanDialogProps) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const move = useAccountMove(loan, { amount: expected(loan) });
  const [note, setNote] = React.useState("");
  return (
    <Modal open onClose={onClose} title={tr("Record Money Received")} description={tr("Somebody else approves it before it enters the books.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send(() => api.recordRepaid(loan.debt_engagement_id, { ...move.values, note }), tr("Sent for approval."));
        }}
      >
        <AccountMove loan={loan} move={move} words={{ on: tr("Received On"), account: tr("Into Our Account"), other: tv("Amount Reaching the Account ({{currency}})", { currency: move.exchange.accountCurrency }) }} />
        <Field label={tr("Note")}>
          <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {(error || move.failed) && <ErrorState message={error || move.failed || ""} />}
        <FormButtons busy={busy} disabled={!move.ready} onCancel={onClose} saveLabel={tr("Send for Approval")} />
      </form>
    </Modal>
  );
}

/* ── Without money ───────────────────────────────────────────────────────── */

export function SettleDialog({ loan, onClose, onDone }: LoanDialogProps) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const [f, setF] = React.useState({ amount: box(loan.owed.total), paid_on: todayISO(), counterpart_account: "", note: "" });
  const [tried, setTried] = React.useState(false);
  const parsed = financing.repaymentReceived.safeParse({ ...f, amount: typed(f.amount) });
  const errors = tried ? errorsOf(parsed) : {};
  return (
    <Modal open onClose={onClose} title={tr("Settle Without Money")} description={isLent(loan) ? tr("The borrower owes less, and nothing reaches an account.") : tr("We owe less, and nothing leaves an account.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (parsed.success) void send(() => api.recordRepaid(loan.debt_engagement_id, parsed.data), tr("Sent for approval."));
        }}
      >
        <div className={TWO}>
          <Field label={tr("Date")} required error={errors.paid_on && tr(errors.paid_on)}>
            <DateField value={f.paid_on} min={rules.dayOf(loan.received_on) || undefined} max={todayISO()} onChange={(v) => setF((s) => ({ ...s, paid_on: v }))} />
          </Field>
          <Field label={tv("Amount ({{currency}})", { currency: loan.currency })} required error={errors.amount && tr(errors.amount)}>
            <AmountInput value={f.amount} decimals={loan.decimals} onChange={(v) => setF((s) => ({ ...s, amount: v }))} className="num text-right" />
          </Field>
          <Field
            label={tr("Account It Is Settled Against")}
            required
            className="sm:col-span-2"
            error={(errors.treasury_account_id || errors.counterpart_account) && tr("Choose the account.")}
            about={tr("For a bill its client paid to the bank, the client's account. For a debt given up, a gain or a loss. Ask your accountant.")}
          >
            <AccountSelect value={f.counterpart_account} onSelect={(code) => setF((s) => ({ ...s, counterpart_account: code }))} />
          </Field>
          <Field label={tr("Why")} required className="sm:col-span-2" error={tried && !f.note.trim() ? tr("Say why.") : undefined}>
            <Input value={f.note} maxLength={500} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Send for Approval")} />
      </form>
    </Modal>
  );
}

/* ── A penalty ───────────────────────────────────────────────────────────── */

export function PenaltyDialog({ loan, onClose, onDone }: LoanDialogProps) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const lent = isLent(loan);
  const [f, setF] = React.useState({ amount: box(loan.penalty?.amount), charged_on: todayISO(), note: "" });
  const [tried, setTried] = React.useState(false);
  const parsed = financing.charge.safeParse({ ...f, amount: typed(f.amount) });
  const errors = tried ? errorsOf(parsed) : {};
  return (
    <Modal open onClose={onClose} title={tr("Add a Penalty")} description={lent ? tr("Once somebody else approves it, it is added to what the borrower owes.") : tr("Once somebody else approves it, it is added to what is owed and paid with the next payment.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (parsed.success) void send(() => api.addPenalty(loan.debt_engagement_id, parsed.data), tr("Sent for approval."));
        }}
      >
        <div className={TWO}>
          <Field
            label={tv("Amount ({{currency}})", { currency: loan.currency })}
            required
            error={errors.amount && tr(errors.amount)}
            hint={loan.penalty ? tn(loan.penalty.days, "By the rate agreed, {{n}} day late.", "By the rate agreed, {{n}} days late.") : undefined}
          >
            <AmountInput value={f.amount} decimals={loan.decimals} onChange={(v) => setF((s) => ({ ...s, amount: v }))} className="num text-right" />
          </Field>
          <Field label={tr("Date")} required error={errors.charged_on && tr(errors.charged_on)}>
            <DateField value={f.charged_on} min={rules.dayOf(loan.received_on) || undefined} max={todayISO()} onChange={(v) => setF((s) => ({ ...s, charged_on: v }))} />
          </Field>
          <Field label={tr("Why")} className="sm:col-span-2">
            <Input value={f.note} maxLength={500} onChange={(e) => setF((s) => ({ ...s, note: e.target.value }))} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Send for Approval")} />
      </form>
    </Modal>
  );
}
