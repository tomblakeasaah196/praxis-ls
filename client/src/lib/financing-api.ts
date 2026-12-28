/** Financing (MOD-53): loans and bank credits, borrowed and lent. */
import type { LoanFacility, LoanPartyKind } from "@praxis/shared/rules/loan";
import type {
  FinancingDetails, FinancingFeeBasis, FinancingFeeEvery, FinancingFeeKind, FinancingFeeTaken, FinancingFigures, FinancingFile,
  FinancingInput, FinancingLine, FinancingReceipt, FinancingReminder, FinancingReminders, FinancingStatus, FinancingView,
} from "@praxis/shared/schemas/financing";
import { tenant, tenantPaged } from "@/lib/api-client";

export type {
  FinancingFeeBasis, FinancingFeeEvery, FinancingFeeKind, FinancingFeeTaken, FinancingInput, FinancingLine, FinancingReminder,
  FinancingStatus, FinancingView, LoanFacility, LoanPartyKind,
};

type Amount = number | string;

/** What is left on a loan. Nothing before its money moved. */
export type Owed = { principal: number; interest: number; total: number };
export type LineStatus = "PAID" | "ASKED" | "LATE" | "DUE";
export type NextPayment = { no: number; due_on: string; payment: number; status: LineStatus };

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
  debt_repayment_id: string; amount: Amount; principal_part: Amount; interest_part: Amount; paid_on: string;
  treasury_account_label: string | null; cash_request_id: string | null; request_number: string | null; line_no: number | null; status: string;
};
export type LoanDrawing = Pick<Loan, "debt_engagement_id" | "doc_number" | "status" | "principal" | "currency" | "started_on" | "due_on" | "owed">;

export type LoanDetail = Loan & {
  created_by: string | null;
  created_by_name: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  submitted_at: string | null;
  drawdown_entry_id: string | null;
  decimals: number;
  fees: LoanFee[];
  schedule: ScheduleLine[];
  figures: FinancingFigures | null;
  files: (FinancingFile & { dossier_ref: string | null; client_name: string | null })[];
  people: { user_id: string; name: string | null; active: boolean }[];
  reminders: (FinancingReminder & { debt_reminder_id: string })[];
  charges: LoanCharge[];
  repayments: LoanRepayment[];
  /** A credit line: what its drawings owe, and what is left to draw. */
  drawn?: number;
  available?: number;
  drawings?: LoanDrawing[];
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
export const saveTable = (id: string, lines: FinancingLine[]) => tenant<LoanDetail>(`/financing/${id}/schedule`, { method: "PUT", body: { lines } });
export const saveFiles = (id: string, files: FinancingFile[]) => tenant<LoanDetail>(`/financing/${id}/files`, { method: "PUT", body: { files } });
export const saveReminders = (id: string, body: FinancingReminders) => tenant<LoanDetail>(`/financing/${id}/reminders`, { method: "PUT", body });
