/**
 * One loan or bank credit (MOD-53, BIL-11): what is owed on it, what is next,
 * its repayment table, the money that moved, who is reminded, and its history.
 *
 * A page on a computer (`/treasury/financing/:loanId`), a sheet on a phone. The
 * shared chrome is `components/record-360.tsx` (FRONTEND_GUIDE §3.11).
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { loan as rules } from "@praxis/shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Header, Record360Page } from "@/components/record-360";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { RecordDetails } from "@/components/record-details";
import * as api from "@/lib/financing-api";
import { dateFmt, dateTimeFmt, money, num, percentFmt } from "@/lib/format";
import { menuName, tn, tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg, useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { LoanActions, type LoanWindow } from "./loan-actions";
import { PaymentsTab } from "./loan-payments";
import { creditName, EVERY_WORDS, feeName, FINANCING_PATH, isLent, isMoney, loanTitle, partyKindName, PLAN_WORDS, rateLine, reminderLine, said, sentLine, STATUS_TONES, STATUS_WORDS, takes } from "./loan-words";

const LOAN_TABS = ["terms", "payments", "money", "files", "reminders", "history"] as const;
type LoanTab = (typeof LOAN_TABS)[number];
const TAB_WORDS: Record<LoanTab, string> = {
  terms: "Terms", payments: "Repayments", money: "Money Moved", files: "Files", reminders: "Reminders", history: "History",
};

/** Facts as two columns of label and value. */
function Facts({ rows }: { rows: ([string, React.ReactNode] | null | false)[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
      {rows.filter((r): r is [string, React.ReactNode] => Boolean(r) && (r as [string, React.ReactNode])[1] !== "" && (r as [string, React.ReactNode])[1] !== null).map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 border-b border-border/60 pb-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One sentence on where it stands and what it waits for. */
function Standing({ loan }: { loan: api.LoanDetail }) {
  const lent = isLent(loan);
  if (loan.status === "PENDING") {
    if (loan.approval?.may_decide) return <Callout tone="info" title={tr("It waits for your approval.")}>{tr("Read its terms, then approve or reject it. No money moves with your answer.")}</Callout>;
    return <Callout tone="info">{loan.approval?.waits_for ? tv("Waiting for approval: {{who}}.", { who: loan.approval.waits_for }) : tr("Waiting for approval.")}</Callout>;
  }
  if (loan.status === "REJECTED") return <Callout tone="bad" title={tr("It was not approved.")}>{loan.decision_note}</Callout>;
  if (loan.status === "CANCELLED") return <Callout tone="info" title={tr("It was cancelled.")}>{loan.decision_note}</Callout>;
  if (loan.status === "APPROVED") {
    if (lent) return <Callout tone="info">{tr("Approved. The payment request that hands over the money was prepared. The loan runs from the day it is paid.")}</Callout>;
    if (takes(loan) === "LEASE") return <Callout tone="info">{tr("Approved. Record the day it is handed over: the lease runs from it.")}</Callout>;
    return <Callout tone="info">{tr("Approved. Record the day the money reaches the account: interest runs from it.")}</Callout>;
  }
  const late = loan.schedule.filter((l) => l.late);
  if (loan.status === "ACTIVE" && late.length) {
    const facts = { n: late.length, amount: money(late.reduce((a, l) => a + l.to_pay, 0), loan.currency), date: dateFmt(late[0].due_on) };
    return (
      <Callout tone="bad" title={lent ? tr("They are late.") : tn(late.length, "A payment is late.", "{{n}} payments are late.")}>
        {late.length === 1 ? tv("{{amount}} was due on {{date}}.", facts) : tv("{{amount}} in all, the first due on {{date}}.", facts)}
      </Callout>
    );
  }
  return null;
}

/** What needs a hand: an account that will not cover the next payment, months of interest that could not be recorded. */
function Warnings({ loan, onRecord, busy }: { loan: api.LoanDetail; onRecord?: () => void; busy: boolean }) {
  const { cover, interest_missing: missing, next } = loan;
  return (
    <>
      {cover && cover.short > 0 && next ? (
        <Callout tone="warn" title={tr("The account that pays it is short.")}>
          {tv("{{account}} needs {{amount}} more for the loan payments due by {{date}}.", { account: cover.account, amount: money(cover.short, cover.currency), date: dateFmt(next.due_on) })}
        </Callout>
      ) : null}
      {missing ? (
        <Callout tone="warn" title={tr("Some interest is not in the books yet.")}>
          <span className="block">{tv("{{amount}} since {{date}}. Recording it now says what stopped it.", { amount: money(missing.amount, loan.currency), date: dateFmt(missing.since) })}</span>
          {/* @access:open given only to a reader who may edit Financing (Loan360) */}
          {onRecord ? <Button size="sm" variant="outline" className="mt-2" loading={busy} onClick={onRecord}>{tr("Record the Interest")}</Button> : null}
        </Callout>
      ) : null}
    </>
  );
}

function Band({ loan }: { loan: api.LoanDetail }) {
  const ccy = loan.currency;
  const lent = isLent(loan);
  const f = loan.figures;
  if (!isMoney(loan)) {
    const line = takes(loan) === "LINE";
    return (
      <KpiRow stack>
        <KpiTile label={takes(loan) === "GUARANTEE" ? tr("Guaranteed") : tr("Limit")} value={money(loan.principal, ccy)} />
        {line && <KpiTile label={tr("Drawn")} value={money(loan.drawn ?? 0, ccy)} />}
        {line && <KpiTile label={tr("Left to Draw")} value={money(loan.available ?? 0, ccy)} tone={(loan.available ?? 0) > 0 ? "ok" : "warn"} />}
        {loan.overdraft && <KpiTile label={tr("On the Account Now")} value={money(loan.overdraft.balance, ccy)} tone={loan.overdraft.over > 0 ? "bad" : loan.overdraft.balance < 0 ? "warn" : "ok"} hint={loan.overdraft.balance < 0 ? tr("by our books, below zero") : tr("by our books")} />}
        {loan.due_on && <KpiTile label={tr("Ends On")} value={dateFmt(loan.due_on)} />}
      </KpiRow>
    );
  }
  return (
    <KpiRow stack>
      {["ACTIVE", "SETTLED"].includes(loan.status) && <KpiTile label={lent ? tr("Still Owed to Us") : tr("Still Owed")} value={money(loan.owed.total, ccy)} hint={loan.owed.interest > 0 ? tv("of which {{amount}} interest", { amount: money(loan.owed.interest, ccy) }) : undefined} />}
      <KpiTile label={lent ? tr("Amount Lent") : tr("Amount Borrowed")} value={money(loan.principal, ccy)} hint={Number(loan.agreed_principal) > Number(loan.principal) ? tv("of {{amount}} approved", { amount: money(loan.agreed_principal, ccy) }) : undefined} />
      {loan.next && <KpiTile label={tr("Next Payment")} value={money(loan.next.payment, ccy)} hint={dateFmt(loan.next.due_on)} tone={loan.next.late ? "bad" : "accent"} />}
      {f && f.to_repay > 0 && <KpiTile label={lent ? tr("Total We Get Back") : tr("Total to Repay")} value={money(f.to_repay, ccy)} />}
      {f && f.a_month > 0 && <KpiTile label={tr("Interest a Month")} value={money(f.a_month, ccy)} />}
      {f && f.yearly_cost !== null && !lent && <KpiTile label={tr("True Cost a Year")} value={percentFmt(f.yearly_cost, { decimals: 2 })} />}
    </KpiRow>
  );
}

function feeText(f: api.LoanFee, ccy: string) {
  const worth = f.basis === "AMOUNT" ? money(f.amount, ccy) : [percentFmt(Number(f.percent)), Number(f.minimum) > 0 ? tv("at least {{amount}}", { amount: money(f.minimum, ccy) }) : ""].filter(Boolean).join(", ");
  const how = f.taken === "WITHHELD" ? tr("kept back from the loan") : f.every === "ONCE" ? tr("paid on its own") : tr(EVERY_WORDS[f.every]).toLowerCase();
  return `${worth}, ${how}`;
}

/** Its rate today, which may not be the one it started with. */
const rateNow = (loan: api.LoanDetail) => rateLine({ ...loan, interest_rate: loan.rate_now ?? loan.interest_rate });

function TermsTab({ loan }: { loan: api.LoanDetail }) {
  const ccy = loan.currency;
  const f = loan.figures;
  const lent = isLent(loan);
  const party = loan.party_name ? `${loan.party_name} · ${partyKindName(loan.party_kind)}` : "";
  return (
    <div className="space-y-4">
      <Panel title={tr("Terms")}>
        <Facts
          rows={[
            [lent ? tr("Borrower") : takes(loan) === "GUARANTEE" ? tr("Bank") : tr("Lender"), party],
            [tr("Company"), loan.entity_name],
            takes(loan) !== "GUARANTEE" && [tr("Interest"), rateNow(loan)],
            loan.rates.length > 0 && [tr("Rate at the Start"), percentFmt(Number(loan.interest_rate))],
            ...loan.rates.map((r): [string, React.ReactNode] => [tv("Rate From {{date}}", { date: dateFmt(r.from_on) }), [percentFmt(Number(r.rate)), r.note].filter(Boolean).join(", ")]),
            loan.day_basis !== "MONTH" && [tr("Time Is Counted"), loan.day_basis === "360" ? tr("By Day, Year of 360 Days") : tr("By Day, Year of 365 Days")],
            isMoney(loan) && [tr("Repaid In"), [tr(PLAN_WORDS[loan.plan]), ["ONE_PAYMENT", "FREE"].includes(loan.plan) ? "" : tr(EVERY_WORDS[loan.payment_every]).toLowerCase()].filter(Boolean).join(", ")],
            [loan.origin === "OPENING" ? tr("Balance As Of") : tr("Starts On"), dateFmt(loan.received_on || loan.started_on)],
            loan.due_on ? [isMoney(loan) ? tr("Last Payment On") : tr("Ends On"), dateFmt(loan.due_on)] : null,
            loan.treasury_account_label ? [lent ? tr("Paid From") : tr("Our Account"), loan.treasury_account_label] : null,
            loan.line_id && loan.line_number ? [tr("Drawn On"), <AccessLink key="line" to={`${FINANCING_PATH}/${loan.line_id}`} className="text-primary-ink hover:underline">{loan.line_number}</AccessLink>] : null,
            loan.guarantee_kind ? [tr("What It Guarantees"), said(rules.GUARANTEE_KINDS[loan.guarantee_kind])] : null,
            loan.beneficiary ? [tr("Given To"), loan.beneficiary] : null,
            loan.bank_debits && [tr("Each Payment"), tr("Taken by the bank itself")],
            loan.penalty_rate ? [tr("Penalty for Paying Late"), tv("{{rate}} per year", { rate: percentFmt(Number(loan.penalty_rate)) })] : null,
            loan.early_fee_percent ? [tr("Fee for Repaying Early"), percentFmt(Number(loan.early_fee_percent))] : null,
            loan.bank_reference ? [tr("Contract Reference"), loan.bank_reference] : null,
            loan.securities ? [tr("Security Given"), loan.securities] : null,
            loan.purpose ? [tr("What It Is For"), loan.purpose] : null,
            [tr("Recorded By"), loan.created_by_name],
            loan.decided_by_name ? [loan.status === "REJECTED" ? tr("Rejected By") : tr("Approved By"), `${loan.decided_by_name}, ${dateFmt(loan.decided_at)}`] : null,
          ]}
        />
        {loan.notes ? <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">{loan.notes}</p> : null}
      </Panel>
      {(f && f.cost + f.a_month > 0) || loan.fees.length ? (
        <Panel title={isLent(loan) ? tr("What It Brings In") : tr("What It Costs")}>
          <Facts
            rows={[
              f && f.interest > 0 && [tr("Interest"), money(f.interest, ccy)],
              f && f.a_month > 0 && [tr("Interest a Month, While Nothing Is Repaid"), money(f.a_month, ccy)],
              f && f.instalment_fees > 0 && [tr("Fees With the Payments"), money(f.instalment_fees, ccy)],
              ...loan.fees.map((x): [string, React.ReactNode] => [feeName(x.kind, x.label), feeText(x, ccy)]),
              f && f.received !== Number(loan.principal) && [lent ? tr("What We Pay Out") : tr("What Reaches the Account"), money(f.received, ccy)],
              f && f.cost > 0 && [tr("Interest and Fees Together"), money(f.cost, ccy)],
            ]}
          />
        </Panel>
      ) : null}
    </div>
  );
}

const CHARGE_WORDS: Record<api.LoanCharge["kind"], string> = { INTEREST: "Interest", FEE: "Fee", PENALTY: "Penalty", CORRECTION: "Correction" };

type Moved = { key: string; on: string; what: string; note?: string; amount: number; to?: string; link?: string };
/** Everything that moved on the loan, in the order of its days. */
function movements(loan: api.LoanDetail): Moved[] {
  const out: Moved[] = [];
  if (loan.parts.length) {
    for (const p of loan.parts) out.push({ key: `part${p.on}`, on: p.on, amount: p.principal, what: tr("Money Handed Over"), note: loan.treasury_account_label || undefined });
  } else if (loan.received_on && isMoney(loan)) {
    out.push({
      key: "in", on: loan.received_on, amount: Number(loan.principal),
      what: loan.origin === "OPENING" ? tr("Balance Brought In") : isLent(loan) ? tr("Money Handed Over") : takes(loan) === "LEASE" ? tr("Handed Over to Us") : tr("Money Received"),
      note: loan.treasury_account_label || undefined,
    });
  }
  // A fee waits for its payment before it is one.
  for (const c of loan.charges.filter((x) => x.entry_id)) {
    const fee = c.kind === "FEE";
    out.push({
      key: c.debt_charge_id, on: (fee && c.booked_on) || c.charged_on, amount: Number(c.amount), what: fee && c.fee_kind ? feeName(c.fee_kind, c.fee_label) : tr(CHARGE_WORDS[c.kind]),
      note: !fee && c.booked_on && c.booked_on !== c.charged_on ? tv("Its month was closed: in the books on {{date}}", { date: dateFmt(c.booked_on) }) : undefined,
    });
  }
  for (const r of loan.repayments.filter((x) => x.status === "POSTED")) {
    out.push({
      key: r.debt_repayment_id, on: r.paid_on, amount: -Number(r.amount), what: r.counterpart_account ? tr("Settled Without Money") : tr("Repayment"),
      note: tv("{{principal}} principal, {{interest}} interest", { principal: money(r.principal_part, loan.currency), interest: money(r.interest_part, loan.currency) }),
      link: r.cash_request_id ? `/payments/requests/${r.cash_request_id}` : undefined, to: r.request_number || undefined,
    });
  }
  return out.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
}

function MoneyTab({ loan }: { loan: api.LoanDetail }) {
  const rows = movements(loan);
  if (!rows.length) return <EmptyState title={tr("No money has moved yet")} />;
  return (
    <Panel title={tr("Money Moved")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Date")}</TH>
            <TH>{tr("Description")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => (
            <TR key={r.key}>
              <TD className="whitespace-nowrap">{dateFmt(r.on)}</TD>
              <TD>
                <span className="text-foreground">{r.what}</span>
                {r.note ? <span className="micro block">{r.note}</span> : null}
                {r.link ? <AccessLink to={r.link} whenDenied="text" className="micro block text-primary-ink hover:underline">{r.to || tr("Payment Request")}</AccessLink> : null}
              </TD>
              <TD className="num text-right">{money(r.amount, loan.currency)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

/** What going below zero has cost, by our books: the figure to hold against the bank's statement. */
function OverdraftPanel({ loan }: { loan: api.LoanDetail }) {
  const o = loan.overdraft;
  if (!o) return null;
  const ccy = loan.currency;
  return (
    <Panel title={tr("Below Zero, Month by Month")} about={tr("Counted from what our books hold at the end of each day. The bank takes this interest itself; compare its figure with this one. Nothing is recorded from here.")}>
      {o.over > 0 ? <Callout tone="bad" className="mb-3">{tv("The account is {{amount}} past the limit the bank agreed.", { amount: money(o.over, ccy) })}</Callout> : null}
      <Table>
        <THead>
          <TR><TH>{tr("Month")}</TH><TH className="text-right">{tr("Days Below Zero")}</TH><TH className="text-right">{tr("Lowest Point")}</TH><TH className="text-right">{tr("Interest, Our Estimate")}</TH></TR>
        </THead>
        <TBody>
          {o.months.map((m) => (
            <TR key={m.from}>
              <TD className="whitespace-nowrap">{tv("{{from}} to {{to}}", { from: dateFmt(m.from), to: dateFmt(m.to) })}</TD>
              <TD className="num text-right">{num(m.days)}</TD>
              <TD className="num text-right">{money(m.deepest > 0 ? -m.deepest : 0, ccy)}</TD>
              <TD className="num text-right">{money(m.interest, ccy)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

function DrawingsPanel({ loan }: { loan: api.LoanDetail }) {
  const rows = loan.drawings || [];
  return (
    <Panel title={tr("What Was Drawn")}>
      {rows.length ? (
        <Table>
          <THead>
            <TR><TH>{trc("Loan", "record")}</TH><TH>{tr("From")}</TH><TH>{tr("To")}</TH><TH className="text-right">{tr("Amount")}</TH><TH className="text-right">{tr("Still Owed")}</TH><TH>{tr("Status")}</TH></TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.debt_engagement_id}>
                <TD><AccessLink to={`${FINANCING_PATH}/${r.debt_engagement_id}`} className="text-primary-ink hover:underline">{r.doc_number || trc("Loan", "record")}</AccessLink></TD>
                <TD>{dateFmt(r.started_on)}</TD>
                <TD>{dateFmt(r.due_on)}</TD>
                <TD className="num text-right">{money(r.principal, r.currency)}</TD>
                <TD className="num text-right">{money(r.owed.total, r.currency)}</TD>
                <TD><Pill tone={STATUS_TONES[r.status]}>{tr(STATUS_WORDS[r.status])}</Pill></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ) : (
        <EmptyState title={tr("Nothing drawn yet")} hint={tr("Record a loan and choose this line under Drawn On a Credit Line.")} />
      )}
    </Panel>
  );
}

function FilesTab({ loan, onChange }: { loan: api.LoanDetail; onChange?: () => void }) {
  const button = onChange ? <Button size="sm" variant="outline" onClick={onChange}>{loan.files.length ? tr("Change the Files") : tr("Add a File")}</Button> : undefined;
  if (!loan.files.length) return <EmptyState title={tr("No file uses it")} hint={tr("Its interest and fees stay a company cost.")} action={button} />;
  const used = loan.files.reduce((a, f) => a + Number(f.amount_used), 0);
  const left = Number(loan.principal) - used;
  const carried = loan.files.some((f) => f.cost > 0);
  return (
    <Panel title={tr("Files That Use It")} action={button}>
      <Table>
        <THead><TR><TH>{tr("File")}</TH><TH>{tr("Client")}</TH><TH className="text-right">{tr("Amount Used")}</TH><TH className="text-right">{tr("Part of the Loan")}</TH>{carried ? <TH className="text-right">{tr("Interest and Fees So Far")}</TH> : null}</TR></THead>
        <TBody>
          {loan.files.map((f) => (
            <TR key={f.dossier_id}>
              <TD className="whitespace-nowrap"><AccessLink to={`/operations/files/${f.dossier_id}`} whenDenied="text" className="text-primary-ink hover:underline">{f.dossier_ref || tr("File")}</AccessLink></TD>
              <TD>{f.client_name || ""}</TD>
              <TD className="num text-right">{money(f.amount_used, loan.currency)}</TD>
              <TD className="num text-right">{percentFmt((Number(f.amount_used) / Number(loan.principal)) * 100, { decimals: 1 })}</TD>
              {carried ? <TD className="num text-right">{money(f.cost)}</TD> : null}
            </TR>
          ))}
          {left > 0.004 && (
            <TR>
              <TD colSpan={2} className="text-muted-foreground">{tr("Company Cost")}</TD>
              <TD className="num text-right">{money(left, loan.currency)}</TD>
              <TD className="num text-right">{percentFmt((left / Number(loan.principal)) * 100, { decimals: 1 })}</TD>
              {carried ? <TD /> : null}
            </TR>
          )}
        </TBody>
      </Table>
    </Panel>
  );
}

function RemindersTab({ loan, onChange }: { loan: api.LoanDetail; onChange?: () => void }) {
  const gone = loan.people.filter((p) => !p.active);
  return (
    <Panel title={tr("Reminders")} action={onChange ? <Button size="sm" variant="outline" onClick={onChange}>{tr("Change the Reminders")}</Button> : undefined}>
      <div className="space-y-4 text-sm">
        {gone.length > 0 && <Callout tone="warn">{tv("{{who}} can no longer sign in and is not reminded any more.", { who: gone.map((p) => p.name).filter(Boolean).join(", ") || tr("Someone") })}</Callout>}
        <div>
          <h3 className="micro mb-1">{tr("Who Is Reminded")}</h3>
          <p>{loan.people.filter((p) => p.active).map((p) => p.name).join(", ") || tr("Nobody")}</p>
        </div>
        <div>
          <h3 className="micro mb-1">{tr("When They Are Reminded")}</h3>
          <ul className="space-y-1">
            {loan.reminders.map((r) => (
              <li key={r.debt_reminder_id}>
                <span>{reminderLine(r)}</span>
                {r.note ? <span className="text-muted-foreground">{`: ${r.note}`}</span> : null}
              </li>
            ))}
          </ul>
        </div>
        {loan.next_reminder ? <p className="text-muted-foreground">{tv("Next one on {{date}}.", { date: dateFmt(loan.next_reminder.on) })}</p> : null}
        {loan.reminders_sent.length > 0 && (
          <div>
            <h3 className="micro mb-1">{tr("Already Sent")}</h3>
            <ul className="space-y-1">
              {loan.reminders_sent.map((s) => (
                <li key={s.reminder_key} className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span>{sentLine(s.reminder_key)}</span>
                  <span className="micro">{[tn(s.sent_to, "{{n}} person", "{{n}} people"), dateTimeFmt(s.sent_at)].join(", ")}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

const EVENT_WORDS: Record<string, string> = {
  "debt.created": "Recorded", "debt.updated": "Changed", "debt.engaged": "Sent for approval", "debt.approved": "Approved", "debt.rejected": "Not approved",
  "debt.cancelled": "Cancelled", "debt.drawdown": "Money recorded", "debt.drawdown_undone": "Money taken back", "debt.repaid": "Repaid", "debt.settled": "Closed", "debt.interest_charged": "Interest recorded",
  "debt.payment_asked": "Payment asked for", "debt.repayment_recorded": "Repayment recorded, waiting for approval", "debt.repayment_refused": "Repayment refused", "debt.penalty_charged": "Penalty added", "debt.rate_changed": "Rate changed",
  "debt.change_recorded": "Penalty or new rate recorded, waiting for approval", "debt.change_refused": "Penalty or new rate refused",
  "debt.table_changed": "The bank's table entered", "debt.files_changed": "Files changed", "debt.reminders_changed": "Reminders changed",
};

function HistoryTab({ id }: { id: string }) {
  const { data, error, loading } = useResource(() => api.loanHistory(id), [id]);
  if (loading) return <SkeletonTable rows={4} cols={2} />;
  if (error) return <ErrorState message={error} />;
  const rows = (data || []).filter((h) => EVENT_WORDS[h.action]);
  if (!rows.length) return <EmptyState title={tr("Nothing yet")} />;
  return (
    <Panel title={tr("History")}>
      <ol className="divide-y divide-line">
        {rows.map((h, i) => (
          <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-foreground">{tr(EVENT_WORDS[h.action])}</span>
              {h.note && ["debt.rejected", "debt.cancelled", "debt.repayment_refused", "debt.change_refused", "debt.penalty_charged"].includes(h.action) ? <span className="block text-muted-foreground">{h.note}</span> : null}
            </span>
            <span className="micro">{[h.by, dateTimeFmt(h.at)].filter(Boolean).join(", ")}</span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** The loan itself, the same in both shells. */
export function Loan360({ id, variant, onChanged, onRead }: { id: string; variant: "page" | "modal"; onChanged?: () => void; onRead?: (loan: api.LoanDetail) => void }) {
  const res = useResource(() => api.getLoan(id), [id]);
  const [tab, setTab] = useUrlTab<LoanTab>(LOAN_TABS, "terms");
  const [open, setOpen] = React.useState<LoanWindow | null>(null);
  const can = useCan("MOD-53");
  const { data: loan, reload } = res;
  const toast = useToast();
  const [recording, setRecording] = React.useState(false);
  const refresh = React.useCallback(() => {
    reload();
    onChanged?.();
  }, [reload, onChanged]);
  useTrailTitle(variant === "page" && loan ? loanTitle(loan) : null);
  React.useEffect(() => {
    if (loan) onRead?.(loan);
  }, [loan, onRead]);

  async function record() {
    setRecording(true);
    try {
      await api.recordInterest(id);
      toast.success(tr("The interest is in the books."));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRecording(false);
      refresh();
    }
  }

  if (res.loading && !loan) return <SkeletonTable rows={5} cols={4} />;
  if (res.error) return <ErrorState message={res.error} />;
  if (!loan) return <EmptyState title={tr("This loan no longer exists.")} />;

  const live = ["PENDING", "APPROVED", "ACTIVE"].includes(loan.status) && can("edit");
  // Money we lend costs us nothing, so no file carries it.
  const tabs = LOAN_TABS.filter((t) => (t === "payments" ? isMoney(loan) || loan.fees_due.length > 0 : t === "files" ? !isLent(loan) : true));
  const active: LoanTab = tabs.includes(tab) ? tab : "terms";
  const actions = <LoanActions loan={loan} open={open} setOpen={setOpen} onChanged={refresh} />;
  const pill = <Pill tone={STATUS_TONES[loan.status]}>{tr(STATUS_WORDS[loan.status])}</Pill>;
  const kind = isLent(loan) ? tr("Loan Granted") : creditName(loan.facility);
  return (
    <div className="space-y-5">
      {variant === "page" ? (
        <Record360Header title={loanTitle(loan)} pills={<>{pill}<Pill tone="mute">{kind}</Pill></>} meta={[rateNow(loan), loan.entity_name]} subtitle={loan.purpose || undefined} actions={actions} />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">{pill}<Pill tone="mute">{kind}</Pill></div>
          {actions}
        </div>
      )}
      <Standing loan={loan} />
      <Warnings loan={loan} busy={recording} onRecord={can("edit") ? () => void record() : undefined} />
      <Band loan={loan} />
      <SectionTabs
        label={tr("Loan sections")}
        value={active}
        onChange={setTab}
        sticky
        record={{ kind: trc("Loan", "record"), name: loanTitle(loan) }}
        tabs={tabs.map((value) => ({ value, label: value === "payments" && !isMoney(loan) ? tr("Fees") : tr(TAB_WORDS[value]), count: value === "payments" && loan.schedule.length ? String(loan.schedule.length) : value === "files" && loan.files.length ? String(loan.files.length) : undefined }))}
      />
      {active === "terms" && (
        <div className="space-y-4">
          {takes(loan) === "LINE" && <DrawingsPanel loan={loan} />}
          {takes(loan) === "OVERDRAFT" && <OverdraftPanel loan={loan} />}
          <TermsTab loan={loan} />
          <RecordDetails kind="debt_engagement" id={id} readWith={loan} />
        </div>
      )}
      {active === "payments" && <PaymentsTab loan={loan} onChanged={refresh} onEnter={live && isMoney(loan) ? () => setOpen("table") : undefined} />}
      {active === "money" && <MoneyTab loan={loan} />}
      {active === "files" && <FilesTab loan={loan} onChange={live ? () => setOpen("files") : undefined} />}
      {active === "reminders" && <RemindersTab loan={loan} onChange={live ? () => setOpen("reminders") : undefined} />}
      {active === "history" && <HistoryTab id={id} />}
    </div>
  );
}

/** The phone shell, over the list from `?focus=<id>`. */
export function Loan360Modal({ id, row, onClose, onChanged }: { id: string; row?: api.Loan | null; onClose: () => void; onChanged?: () => void }) {
  const [read, setRead] = React.useState<api.LoanDetail>();
  return (
    <Dialog open onClose={onClose} size="xl" title={loanTitle(read ?? row)}>
      <Loan360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/treasury/financing/:loanId`: an address of its own, to send to whoever must approve or pay. */
export function Loan360Page() {
  const { loanId = "" } = useParams();
  return (
    <Record360Page basePath={FINANCING_PATH} backLabel={menuName("Financing")} id={loanId}>
      <Loan360 id={loanId} variant="page" />
    </Record360Page>
  );
}
