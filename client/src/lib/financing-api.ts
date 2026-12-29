/** Financing (MOD-53): loans and bank credits, borrowed and lent. */
import type { LoanFacility, LoanPartyKind } from "@praxis/shared/rules/loan";
import type {
  FinancingAccountRole, FinancingAskFee, FinancingBankTook, FinancingDetails, FinancingFeeBasis, FinancingFeeEvery, FinancingFeeKind, FinancingFeeTaken, FinancingFigures, FinancingFile,
  FinancingInput, FinancingLine, FinancingReceipt, FinancingPenalty, FinancingReminder, FinancingReminders, FinancingRepaid,
  FinancingRepay, FinancingStatus, FinancingView,
} from "@praxis/shared/schemas/financing";
import { tenant, tenantPaged } from "@/lib/api-client";

export type {
  FinancingAccountRole, FinancingFeeBasis, FinancingFeeEvery, FinancingFeeKind, FinancingFeeTaken, FinancingInput, FinancingLine, FinancingReminder,
  FinancingStatus, FinancingView, LoanFacility, LoanPartyKind,
};

type Amount = number | string;

/** What is left on a loan. Nothing before its money moved. */
export type Owed = { principal: number; interest: number; total: number };
export type LineStatus = "PAID" | "ASKED" | "LATE" | "DUE";
export type NextPayment = { no: number; due_on: string; payment: number; status: LineStatus; late: boolean };

export type Loan = Omit<FinancingInput, "principal" | "fees" | "lines" | "files" | "remind" | "party"> & {
  debt_engagement_id: string;
  doc_number: string | null;
  status: FinancingStatus;
  principal: Amount;
  entity_name: string | null;
  party_name: string | null;
  party_kind: LoanPartyKind | null;
  coa_code: string | null;
  schedule_source: "OURS" | "BANK";
  received_on: string | null;
  closed_on: string | null;
  treasury_account_label: string | null;
  treasury_account_currency: string | null;
  line_number: string | null;
  line_limit: Amount | null;
  owed: Owed;
  next: NextPayment | null;
  decision_note: string | null;
};

export type ScheduleLine = FinancingLine & {
  debt_schedule_line_id: string;
  no: number;
  payment: number;
  /** What our own arithmetic gives, beside the bank's figures. */
  our_principal: number | null;
  our_interest: number | null;
  status: LineStatus;
  paid: number;
  left: number;
  /** What is left, its fees included. */
  to_pay: number;
  /** Past its day and not paid, whether it was asked for or not. */
  late: boolean;
  paid_on: string | null;
  cash_request_id: string | null;
  request_number: string | null;
};

export type LoanFee = {
  debt_fee_id: string; kind: FinancingFeeKind; label: string | null; basis: FinancingFeeBasis; percent: Amount | null;
  minimum: Amount; amount: Amount; taken: FinancingFeeTaken; every: FinancingFeeEvery; first_due_on: string | null;
};
export type LoanCharge = {
  debt_charge_id: string; kind: "INTEREST" | "FEE" | "PENALTY" | "CORRECTION"; amount: Amount; charged_on: string;
  booked_on: string | null; fee_kind: FinancingFeeKind | null; fee_label: string | null; entry_id: string | null; entry_no: Amount | null;
};
export type LoanRepayment = {
  debt_repayment_id: string; amount: Amount; principal_part: Amount; interest_part: Amount; fee_part: Amount; paid_on: string;
  treasury_account_label: string | null; cash_request_id: string | null; request_number: string | null; line_no: number | null;
  /** PENDING: recorded, and waiting for somebody else's approval. */
  status: "PENDING" | "POSTED" | "REJECTED";
  /** What it was settled against, when no money moved. */
  counterpart_account: string | null; note: string | null; decision_note: string | null; created_by: string | null; created_by_name: string | null;
};
/** A payment request raised for a loan: an instalment, an amount, or a fee. */
export type LoanRequest = {
  cash_request_id: string; doc_number: string | null; source_kind: "LOAN_REPAYMENT" | "LOAN_ADVANCE" | "LOAN_FEE"; status: string;
  amount: Amount; disbursed_amount: Amount | null; currency: string; line_no: number | null; fee_kind: FinancingFeeKind | null; fee_label: string | null;
};
/** A penalty or a new rate, recorded by one person and decided by another. */
export type LoanChange = {
  debt_change_id: string; kind: "PENALTY" | "RATE"; on_day: string; amount: Amount | null; rate: Amount | null; note: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED"; decision_note: string | null; created_by: string | null; created_by_name: string | null;
};
/** One payment of a fee paid on its own. */
export type FeeDue = {
  debt_fee_id: string; kind: FinancingFeeKind; label: string | null; due_on: string; amount: number; status: LineStatus;
  cash_request_id: string | null; request_number: string | null;
};
/** What a payment would be, worked out by the server before it is asked for. */
export type Proposal = {
  principal: number; interest: number;
  /** Of it, `penalty_late` is for paying late; the rest is recorded already. `late`: what is paid is past its day. */
  penalty: number; penalty_late: number; late: boolean;
  fees: number; amount: number; total: number; closes: boolean; on: string; currency: string;
};
export type LoanDrawing = Pick<Loan, "debt_engagement_id" | "doc_number" | "status" | "principal" | "currency" | "started_on" | "due_on" | "owed">;

export type LoanDetail = Loan & {
  created_by: string | null;
  created_by_name: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  submitted_at: string | null;
  drawdown_entry_id: string | null;
  /** A loan we grant that leaves in several parts: what was approved, and the parts that left. `principal` is what left so far. */
  agreed_principal: Amount | null;
  parts: { on: string; principal: number }[];
  decimals: number;
  fees: LoanFee[];
  schedule: ScheduleLine[];
  figures: FinancingFigures | null;
  /** `cost`: the interest and fees each file has carried so far, in francs. */
  files: (FinancingFile & { dossier_ref: string | null; client_name: string | null; cost: number })[];
  interest_on: "TABLE" | "BALANCE";
  /** The rate today, and each change since the loan started. */
  rate_now: number | null;
  rates: { debt_rate_change_id: string; from_on: string; rate: Amount; note: string | null }[];
  /** Months of interest that could not enter the books by themselves. */
  interest_missing: { months: number; amount: number; since: string } | null;
  /** Whether the account that pays holds enough for what is due by the next payment. */
  cover: { short: number; needed: number; currency: string; account: string } | null;
  next_reminder: { on: string; kind: string; due_on: string | null } | null;
  reminders_sent: { reminder_key: string; sent_to: number; sent_at: string }[];
  people: { user_id: string; name: string | null; active: boolean }[];
  reminders: (FinancingReminder & { debt_reminder_id: string })[];
  charges: LoanCharge[];
  repayments: LoanRepayment[];
  changes: LoanChange[];
  requests: LoanRequest[];
  fees_due: FeeDue[];
  /** What paying late comes to by the rate agreed, when a payment is late. */
  penalty: { amount: number; days: number; lines: number } | null;
  /** A credit line: what its drawings owe, and what is left to draw. */
  drawn?: number;
  available?: number;
  drawings?: LoanDrawing[];
  /** An overdraft, by our books: this month and the two before. `over` is what goes past its limit today. */
  overdraft?: { balance: number; over: number; months: { from: string; to: string; days: number; deepest: number; interest: number }[] } | null;
  approval: { approval_task_id: string; waits_for: string | null; may_decide: boolean; can_override: boolean } | null;
};

export type DuePayment = {
  debt_engagement_id: string; doc_number: string | null; party_name: string | null; due_on: string; payment: number; currency: string; late: boolean;
};
export type FinancingSummary = {
  we_owe: number;
  owed_to_us: number;
  guaranteed: number;
  awaiting_approval: { count: number; amount: number };
  next_payment: DuePayment | null;
  next_receipt: DuePayment | null;
  active_count: number;
  lent_count: number;
  /** Currencies with no rate today: their loans are left out. */
  unconverted: string[];
};

/** One payment or fee that falls due, on any loan. `in_francs` is null in a currency with no rate today. */
export type AgendaRow = {
  kind: "PAYMENT" | "WHOLE" | "FEE"; no: number | null; fee_kind?: FinancingFeeKind; fee_label?: string | null;
  due_on: string; amount: number; late: boolean; status: LineStatus; cash_request_id: string | null; request_number: string | null;
  debt_engagement_id: string; doc_number: string | null; party_name: string | null; direction: "BORROWED" | "LENT"; facility: string;
  currency: string; in_francs: number | null; treasury_account_label: string | null;
};
export type Agenda = {
  days: number; rows: AgendaRow[]; to_pay: number; late: number; to_receive: number; late_to_us: number;
  /** Our accounts that do not hold what their loans take by then. */
  short: { account: string; short: number; needed: number; currency: string }[];
  unconverted: string[];
};
/** An account loans are booked on, and what is wrong with it. */
export type LoanAccount = { role: FinancingAccountRole; sort: "HEADING" | "COST"; code: string; label_fr: string | null; label_en: string | null; problem: string | null };

export type LenderOrBorrower = { debt_party_id: string; kind: LoanPartyKind; name: string; open_loans: number };
export type OurAccount = {
  treasury_account_id: string; entity_id: string; label: string; kind: string; currency: string; is_primary: boolean; entity_name: string | null;
};
export type RunningLine = {
  debt_engagement_id: string; doc_number: string | null; entity_id: string; party_id: string; party_name: string | null;
  currency: string; limit: number; available: number;
};
export type Choices = {
  accounts: OurAccount[];
  lines: RunningLine[];
  parties: LenderOrBorrower[];
  people: { user_id: string; name: string }[];
  reminders: FinancingReminder[];
};
export type LoanEvent = { action: string; at: string; by: string | null; note: string | null };

export type LoanFilter = { view?: FinancingView; direction?: string; facility?: string; q?: string; dossier_id?: string; limit?: number; offset?: number };

export function listLoans(filter: LoanFilter) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== "") p.set(k, String(v));
  return tenantPaged<Loan[]>(`/financing?${p.toString()}`);
}
export const financingSummary = () => tenant<FinancingSummary>("/financing/summary");
export const financingChoices = () => tenant<Choices>("/financing/choices");
export const loanAgenda = (days: number) => tenant<Agenda>(`/financing/due?days=${days}`);
export const loanAccounts = () => tenant<LoanAccount[]>("/financing/accounts");
export const chooseLoanAccounts = (body: Partial<Record<FinancingAccountRole, string>>) => tenant<LoanAccount[]>("/financing/accounts", { method: "PUT", body });
export const getLoan = (id: string) => tenant<LoanDetail>(`/financing/${id}`);
export const loanHistory = (id: string) => tenant<LoanEvent[]>(`/financing/${id}/history`);

export const recordLoan = (body: FinancingInput) => tenant<LoanDetail>("/financing", { method: "POST", body });
export const reviseLoan = (id: string, body: FinancingInput) => tenant<LoanDetail>(`/financing/${id}`, { method: "PUT", body });
export const updateLoan = (id: string, body: FinancingDetails) => tenant<LoanDetail>(`/financing/${id}`, { method: "PATCH", body });
export const cancelLoan = (id: string, note: string) => tenant<LoanDetail>(`/financing/${id}/cancel`, { method: "POST", body: { note } });
export const receiveLoan = (id: string, body: FinancingReceipt) => tenant<LoanDetail>(`/financing/${id}/receive`, { method: "POST", body });
export const undoReceiveLoan = (id: string, note: string) => tenant<LoanDetail>(`/financing/${id}/undo-receive`, { method: "POST", body: { note } });
export const closeLoan = (id: string, body: { closed_on: string; note?: string | null }) =>
  tenant<LoanDetail>(`/financing/${id}/close`, { method: "POST", body });
/** Record now the interest that could not enter the books by itself. */
export const recordInterest = (id: string) => tenant<LoanDetail>(`/financing/${id}/interest`, { method: "POST" });
export const changeRate = (id: string, body: { from_on: string; rate: number; note?: string | null }) =>
  tenant<LoanDetail>(`/financing/${id}/rate`, { method: "POST", body });
export const saveTable = (id: string, lines: FinancingLine[]) => tenant<LoanDetail>(`/financing/${id}/schedule`, { method: "PUT", body: { lines } });
export const saveFiles = (id: string, files: FinancingFile[]) => tenant<LoanDetail>(`/financing/${id}/files`, { method: "PUT", body: { files } });
export const saveReminders = (id: string, body: FinancingReminders) => tenant<LoanDetail>(`/financing/${id}/reminders`, { method: "PUT", body });

const decideChange = (what: "approve" | "reject" | "withdraw") => (id: string, changeId: string, note?: string) =>
  tenant<LoanDetail>(`/financing/${id}/changes/${changeId}/${what}`, { method: "POST", ...(note === undefined ? {} : { body: { note } }) });
export const approveChange = decideChange("approve");
export const rejectChange = decideChange("reject");
export const withdrawChange = decideChange("withdraw");

/* ── Repaying ────────────────────────────────────────────────────────────── */

export function repaymentProposal(id: string, what: FinancingRepay) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(what)) if (v !== undefined && v !== null && v !== false) p.set(k, String(v));
  return tenant<Proposal>(`/financing/${id}/proposal?${p.toString()}`);
}
export const askRepayment = (id: string, body: FinancingRepay) => tenant<LoanDetail>(`/financing/${id}/ask`, { method: "POST", body });
export const askFee = (id: string, body: FinancingAskFee) => tenant<LoanDetail>(`/financing/${id}/ask-fee`, { method: "POST", body });
/** An approved request the bank paid by itself. */
export const bankTook = (id: string, requestId: string, body: FinancingBankTook) =>
  tenant<LoanDetail>(`/financing/${id}/requests/${requestId}/bank-took`, { method: "POST", body });
/** Money a borrower paid back, or a debt that ends without money: it waits for approval. */
export const recordRepaid = (id: string, body: FinancingRepaid) => tenant<LoanDetail>(`/financing/${id}/repayments`, { method: "POST", body });
export const approveRepaid = (id: string, repaymentId: string) => tenant<LoanDetail>(`/financing/${id}/repayments/${repaymentId}/approve`, { method: "POST" });
export const rejectRepaid = (id: string, repaymentId: string, note: string) =>
  tenant<LoanDetail>(`/financing/${id}/repayments/${repaymentId}/reject`, { method: "POST", body: { note } });
export const withdrawRepaid = (id: string, repaymentId: string) => tenant<LoanDetail>(`/financing/${id}/repayments/${repaymentId}/withdraw`, { method: "POST" });
export const addPenalty = (id: string, body: FinancingPenalty) => tenant<LoanDetail>(`/financing/${id}/penalty`, { method: "POST", body });
