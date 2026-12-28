/**
 * The windows opened from a loan's page: its money came in, the bank's own
 * table, the files that used it, its reminders, its details, a repayment asked
 * for, and the end of a line or a guarantee.
 */
import * as React from "react";
import { financing, loan as rules } from "@praxis/shared";
import { AmountInput } from "@/components/amount-input";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import * as costingApi from "@/lib/costing-api";
import * as api from "@/lib/financing-api";
import { dateFmt, money, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useResource, errMsg } from "@/lib/use-resource";
import { errorsOf, lineInput, lineRow, reminderRow, remindInput, withoutLeavers, type FileRow, type LineRow } from "./loan-form-model";
import { FilesEditor, RemindersEditor, TableEditor } from "./loan-parts";
import { feeName, isMoney, takes } from "./loan-words";

type Props = { loan: api.LoanDetail; onClose: () => void; onDone: () => void };

/** Send one thing, say it was done, close. Whatever is refused stays in the window. */
function useSend({ onClose, onDone }: Pick<Props, "onClose" | "onDone">) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const send = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      toast.success(done);
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, send };
}

/* ── The money came in ───────────────────────────────────────────────────── */

export function ReceiveDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const choices = useResource(() => api.financingChoices(), []);
  const lease = takes(loan) === "LEASE";
  const discount = takes(loan) === "DISCOUNT";
  const principal = Number(loan.principal);
  const kept = loan.fees.filter((f) => f.taken === "WITHHELD");
  const expected = (f: api.LoanFee) =>
    rules.feeAmount({ basis: f.basis, percent: Number(f.percent) || 0, minimum: Number(f.minimum), amount: Number(f.amount) }, { principal, limit: Number(loan.line_limit) || principal, decimals: loan.decimals });
  const [on, setOn] = React.useState(() => (rules.dayOf(loan.started_on) || "") < todayISO() ? rules.dayOf(loan.started_on) || todayISO() : todayISO());
  const [account, setAccount] = React.useState(loan.treasury_account_id || "");
  const [fees, setFees] = React.useState<Record<string, string>>(() => Object.fromEntries(kept.map((f) => [f.debt_fee_id, String(expected(f))])));
  // The interest a discounted bill leaves at the bank depends on the day it was paid.
  const upfront = discount ? rules.upfrontInterest(financing.termsOf({ ...loan, received_on: on }), { decimals: loan.decimals }) : 0;
  const [interest, setInterest] = React.useState<string | null>(null);
  const [arrived, setArrived] = React.useState("");

  const accounts = (choices.data?.accounts || []).filter((a) => a.entity_id === loan.entity_id);
  const into = accounts.find((a) => a.treasury_account_id === account) || null;
  const other = into !== null && into.currency !== loan.currency;
  const net = rules.moneyReceived(principal, [...kept.map((f) => Number(fees[f.debt_fee_id]) || 0), interest === null ? upfront : Number(interest) || 0]);
  const ready = Boolean(on) && on <= todayISO() && (lease || account) && net > 0 && (!other || Number(arrived) > 0);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={lease ? tr("Record the Handover") : tr("Record the Money Received")}
      description={lease ? tr("From this day it is ours to use, and its price is owed to the lessor.") : tr("It enters the bank account and the lender's account on this day.")}
    >
      {choices.loading ? <LoadingRow /> : null}
      {choices.error ? <ErrorState message={choices.error} /> : null}
      {choices.data ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send(
              () => api.receiveLoan(loan.debt_engagement_id, {
                received_on: on, treasury_account_id: lease ? null : account, account_amount: other ? Number(arrived) : null,
                fees: kept.map((f) => ({ debt_fee_id: f.debt_fee_id, amount: Number(fees[f.debt_fee_id]) || 0 })),
                interest_kept: discount && interest !== null ? Number(interest) || 0 : null,
              }),
              lease ? tr("The lease is running.") : tr("The money is in the books. The loan is running."),
            );
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={lease ? tr("Handed Over On") : tr("Received On")} required>
              <DateField value={on} max={todayISO()} onChange={setOn} />
            </Field>
            {!lease && (
              <Field label={tr("Account That Received It")} required>
                <Select value={account} onChange={(e) => setAccount(e.target.value)}>
                  <option value="">{tr("Choose an account")}</option>
                  {accounts.map((a) => <option key={a.treasury_account_id} value={a.treasury_account_id}>{`${a.label} · ${a.currency}`}</option>)}
                </Select>
              </Field>
            )}
            {!lease && kept.map((f) => (
              <Field key={f.debt_fee_id} label={feeName(f.kind, f.label)} about={tr("What the bank kept back. Correct it when the bank's advice says another amount.")}>
                <AmountInput value={fees[f.debt_fee_id]} decimals={loan.decimals} onChange={(v) => setFees((s) => ({ ...s, [f.debt_fee_id]: v }))} className="num text-right" />
              </Field>
            ))}
            {discount && (
              <Field label={tr("Interest Kept")} about={tr("What the bank kept for the days until the bill is paid. Correct it when its advice says another amount.")}>
                <AmountInput value={interest ?? String(upfront)} decimals={loan.decimals} onChange={setInterest} className="num text-right" />
              </Field>
            )}
            {other && (
              <Field label={tv("What Arrived ({{currency}})", { currency: into?.currency || "" })} required about={tr("The account is in another currency: say what the bank credited.")}>
                <AmountInput value={arrived} onChange={setArrived} className="num text-right" />
              </Field>
            )}
          </div>
          {!lease && (
            <dl className="space-y-1.5 rounded-lg border border-border p-3 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{tr("The Loan")}</dt><dd className="num">{money(principal, loan.currency)}</dd></div>
              {principal - net > 0 && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{tr("Kept Back by the Bank")}</dt><dd className="num">{money(principal - net, loan.currency)}</dd></div>}
              <div className="flex justify-between gap-3 font-semibold"><dt>{tr("What Reaches the Account")}</dt><dd className="num">{money(net, loan.currency)}</dd></div>
            </dl>
          )}
          {loan.schedule_source !== "BANK" && on && rules.dayOf(loan.started_on) !== on && loan.schedule.length > 0 && (
            <Callout tone="info">{tr("It is not the day the terms said, so the repayment table is worked out again from this day.")}</Callout>
          )}
          {error && <ErrorState message={error} />}
          <FormButtons busy={busy} disabled={!ready} onCancel={onClose} saveLabel={lease ? tr("Record the Handover") : tr("Record the Money Received")} />
        </form>
      ) : null}
    </Modal>
  );
}

/* ── The bank's table ────────────────────────────────────────────────────── */

export function TableDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  // What was paid, or is being paid, stays as it is: only what comes after is entered.
  const open = loan.schedule.filter((l) => l.status === "LATE" || l.status === "DUE");
  const fixed = loan.schedule.filter((l) => l.status === "PAID" || l.status === "ASKED");
  const left = Math.round((Number(loan.principal) - fixed.reduce((a, l) => a + l.principal, 0)) * 100) / 100;
  const [rows, setRows] = React.useState<LineRow[]>(() => open.map(lineRow));
  const [tried, setTried] = React.useState(false);
  const parsed = financing.table.safeParse({ lines: rows.map(lineInput) });
  const errors = tried ? errorsOf(parsed) : {};
  return (
    <Modal open onClose={onClose} size="xl" title={tr("The Bank's Own Table")} description={tr("It wins over ours. Each line keeps what our arithmetic gives, so a difference is seen.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (parsed.success) void send(() => api.saveTable(loan.debt_engagement_id, parsed.data.lines), tr("The loan follows the bank's table."));
        }}
      >
        {fixed.length > 0 && <Callout tone="info">{tv("The lines already paid or asked for stay as they are. Enter only those after {{date}}.", { date: dateFmt(fixed[fixed.length - 1].due_on) })}</Callout>}
        <TableEditor rows={rows} onChange={setRows} errors={errors} currency={loan.currency} decimals={loan.decimals} toRepay={left} ours={open.map(lineRow)} />
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!rows.length} onCancel={onClose} saveLabel={tr("Follow This Table")} />
      </form>
    </Modal>
  );
}

/* ── The files ───────────────────────────────────────────────────────────── */

export function FilesDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const [rows, setRows] = React.useState<FileRow[]>(() => loan.files.map((f) => ({ dossier_id: f.dossier_id, amount_used: String(Number(f.amount_used)) })));
  const [tried, setTried] = React.useState(false);
  const files = rows.filter((r) => r.dossier_id).map((r) => ({ dossier_id: r.dossier_id, amount_used: Number(r.amount_used) }));
  const parsed = financing.files.safeParse({ files });
  const together = financing.filesProblem(files, Number(loan.principal));
  const errors = tried ? { ...errorsOf(parsed), ...(together ? { files: together } : {}) } : {};
  return (
    <Modal open onClose={onClose} size="lg" title={tr("Operations Files That Use It")} description={tr("Each file bears the interest and the fees in proportion to what it used.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (parsed.success && !together) void send(() => api.saveFiles(loan.debt_engagement_id, parsed.data.files), tr("Files saved."));
        }}
      >
        <FilesEditor rows={rows} onChange={setRows} errors={errors} currency={loan.currency} decimals={loan.decimals} principal={Number(loan.principal)} />
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Save Files")} />
      </form>
    </Modal>
  );
}

/* ── The reminders ───────────────────────────────────────────────────────── */

export function RemindersDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const choices = useResource(() => api.financingChoices(), []);
  const [people, setPeople] = React.useState(() => loan.people.map((p) => p.user_id));
  const [rows, setRows] = React.useState(() => loan.reminders.map(reminderRow));
  const [tried, setTried] = React.useState(false);
  const parsed = financing.reminders.safeParse(remindInput(people, rows));
  return (
    <Modal open onClose={onClose} size="lg" title={tr("Reminders")} description={tr("In the app, on the phone and by email, to the people chosen here.")}>
      {choices.loading ? <LoadingRow /> : null}
      {choices.error ? <ErrorState message={choices.error} /> : null}
      {choices.data ? (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (parsed.success) void send(() => api.saveReminders(loan.debt_engagement_id, parsed.data), tr("Reminders saved."));
          }}
        >
          <RemindersEditor
            people={people}
            rows={rows}
            everyone={choices.data.people}
            onPeople={(ids) => {
              setPeople(ids);
              setRows((r) => withoutLeavers(r, ids));
            }}
            onRows={setRows}
            errors={tried ? errorsOf(parsed) : {}}
          />
          {error && <ErrorState message={error} />}
          <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Save Reminders")} />
        </form>
      ) : null}
    </Modal>
  );
}

/* ── What can still change once it runs ──────────────────────────────────── */

export function DetailsDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const [f, setF] = React.useState({
    purpose: loan.purpose || "", bank_reference: loan.bank_reference || "", beneficiary: loan.beneficiary || "", securities: loan.securities || "",
    notes: loan.notes || "", penalty_rate: Number(loan.penalty_rate) ? String(Number(loan.penalty_rate)) : "",
    early_fee_percent: Number(loan.early_fee_percent) ? String(Number(loan.early_fee_percent)) : "",
  });
  const [debits, setDebits] = React.useState(loan.bank_debits);
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [tried, setTried] = React.useState(false);
  const money0 = isMoney(loan);
  const parsed = financing.details.safeParse({ ...f, ...(money0 ? { bank_debits: debits } : {}) });
  const errors = tried ? errorsOf(parsed) : {};
  return (
    <Modal open onClose={onClose} size="lg" title={tr("Loan Details")} description={tr("The amount, the rate and the dates stay as they were approved.")}>
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (parsed.success) void send(() => api.updateLoan(loan.debt_engagement_id, parsed.data), tr("Details saved."));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("What It Is For")} className="sm:col-span-2">
            <Input value={f.purpose} maxLength={500} onChange={(e) => set("purpose", e.target.value)} />
          </Field>
          <Field label={tr("Contract Reference")}>
            <Input value={f.bank_reference} maxLength={120} onChange={(e) => set("bank_reference", e.target.value)} />
          </Field>
          <Field label={tr("Security Given")}>
            <Input value={f.securities} maxLength={1000} onChange={(e) => set("securities", e.target.value)} />
          </Field>
          {takes(loan) === "GUARANTEE" && (
            <Field label={tr("Given To")}>
              <Input value={f.beneficiary} maxLength={200} onChange={(e) => set("beneficiary", e.target.value)} />
            </Field>
          )}
          {money0 && (
            <>
              <Field label={tr("Penalty for Paying Late (% a Year)")} error={errors.penalty_rate && tr(errors.penalty_rate)}>
                <AmountInput measure value={f.penalty_rate} onChange={(v) => set("penalty_rate", v)} className="num text-right" />
              </Field>
              <Field label={tr("Fee for Repaying Early (%)")} error={errors.early_fee_percent && tr(errors.early_fee_percent)}>
                <AmountInput measure value={f.early_fee_percent} onChange={(v) => set("early_fee_percent", v)} className="num text-right" />
              </Field>
            </>
          )}
          <Field label={tr("Notes")} className="sm:col-span-2">
            <Textarea rows={3} value={f.notes} maxLength={2000} onChange={(e) => set("notes", e.target.value)} />
          </Field>
        </div>
        {money0 && loan.direction !== "LENT" && loan.party_kind === "BANK" && (
          <Checkbox checked={debits} onCheckedChange={setDebits} label={tr("The Bank Takes Each Payment by Itself")} />
        )}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={tr("Save Details")} />
      </form>
    </Modal>
  );
}

/* ── Asking for a repayment ──────────────────────────────────────────────── */

export function RepayDialog({ loan, onClose, onDone }: Props) {
  const { busy, error, send } = useSend({ onClose, onDone });
  const next = loan.next ? loan.schedule.find((l) => l.no === loan.next?.no) || null : null;
  const [principal, setPrincipal] = React.useState(next ? String(next.principal) : "");
  const [interest, setInterest] = React.useState(next && next.interest > 0 ? String(next.interest) : "");
  const p = Number(principal) || 0;
  const i = Number(interest) || 0;
  return (
    <Modal open onClose={onClose} title={tr("Ask for a Repayment")} description={tr("A payment request goes for approval. The repayment is recorded when it is paid.")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(
            () => costingApi.requestPayment({ source_kind: "LOAN_REPAYMENT", source_id: loan.debt_engagement_id, principal_part: p, interest_part: i }),
            tr("The payment request is sent for approval."),
          );
        }}
      >
        {next && <p className="micro">{tv("Payment {{n}}, due on {{date}}: {{amount}}.", { n: next.no, date: dateFmt(next.due_on), amount: money(next.payment, loan.currency) })}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tv("Principal ({{currency}})", { currency: loan.currency })}>
            <AmountInput value={principal} decimals={loan.decimals} onChange={setPrincipal} className="num text-right" />
          </Field>
          <Field label={tv("Interest ({{currency}})", { currency: loan.currency })}>
            <AmountInput value={interest} decimals={loan.decimals} onChange={setInterest} className="num text-right" />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!(p + i > 0)} onCancel={onClose} saveLabel={tr("Ask for the Payment")} />
      </form>
    </Modal>
  );
}
