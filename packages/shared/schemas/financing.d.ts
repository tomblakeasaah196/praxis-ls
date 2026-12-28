/** Loans and bank credits (MOD-53): what is sent to record one and to run it. See financing.js. */
import type { z } from "zod";
import type {
  LoanDayBasis, LoanDirection, LoanEvery, LoanFacility, LoanGuaranteeKind, LoanInterestMethod, LoanPartyKind, LoanPlan,
  LoanRatePeriod, LoanTerms,
} from "../rules/loan";

export type FinancingStatus = "PENDING" | "APPROVED" | "ACTIVE" | "SETTLED" | "REJECTED" | "CANCELLED";
export type FinancingView = "open" | "to-approve" | "running" | "closed" | "all";
export type FinancingOrigin = "NEW" | "OPENING";
export type FinancingFeeKind = "ARRANGEMENT" | "COMMITMENT" | "INSURANCE" | "GUARANTEE" | "APPRAISAL" | "RENEWAL" | "OTHER";
export type FinancingFeeBasis = "AMOUNT" | "LOAN" | "LIMIT" | "UNUSED";
export type FinancingFeeTaken = "WITHHELD" | "APART";
export type FinancingFeeEvery = "ONCE" | LoanEvery;
export type FinancingTiming = "BEFORE" | "ON" | "LATE" | "DATE";

export type FinancingParty = {
  kind: LoanPartyKind; name: string; contact_name?: string | null; phone?: string | null; email?: string | null; notes?: string | null;
};
export type FinancingFee = {
  kind: FinancingFeeKind; label?: string | null; basis?: FinancingFeeBasis; percent?: number | null; minimum?: number; amount?: number;
  taken?: FinancingFeeTaken; every?: FinancingFeeEvery; first_due_on?: string | null;
};
export type FinancingLine = { due_on: string; principal: number; interest: number; fees: number };
export type FinancingFile = { dossier_id: string; amount_used: number };
export type FinancingReminder = {
  timing: FinancingTiming; days_before?: number | null; remind_on?: string | null; note?: string | null; user_ids?: string[] | null;
};
export type FinancingReminders = { user_ids: string[]; reminders: FinancingReminder[] };

export type FinancingInput = {
  entity_id: string;
  direction: LoanDirection;
  facility: LoanFacility;
  origin: FinancingOrigin;
  party_id?: string | null;
  party?: FinancingParty | null;
  line_id?: string | null;
  treasury_account_id?: string | null;
  counterpart_account?: string | null;
  principal: number;
  currency: string;
  interest_method: LoanInterestMethod;
  interest_rate?: number | null;
  rate_period: LoanRatePeriod;
  day_basis: LoanDayBasis;
  penalty_rate?: number | null;
  early_fee_percent?: number | null;
  started_on: string;
  due_on?: string | null;
  plan: LoanPlan;
  payment_every: LoanEvery;
  first_payment_on?: string | null;
  grace_months: number;
  down_payment: number;
  residual_amount: number;
  instalment_fee: number;
  bank_debits: boolean;
  purpose?: string | null;
  bank_reference?: string | null;
  invoice_id?: string | null;
  guarantee_kind?: LoanGuaranteeKind | null;
  beneficiary?: string | null;
  securities?: string | null;
  notes?: string | null;
  fees: FinancingFee[];
  lines: FinancingLine[];
  files: FinancingFile[];
  remind: FinancingReminders;
};
/** What can still change once a loan runs: nothing the books rest on. */
export type FinancingDetails = Partial<
  Pick<FinancingInput, "purpose" | "bank_reference" | "beneficiary" | "securities" | "notes" | "bank_debits" | "penalty_rate" | "early_fee_percent">
>;
export type FinancingReceipt = {
  received_on: string;
  treasury_account_id?: string | null;
  account_amount?: number | null;
  fees?: { debt_fee_id: string; amount: number }[];
  interest_kept?: number | null;
};

type Named = { en: string; fr: string };

export declare const STATUSES: ReadonlyArray<FinancingStatus>;
export declare const TRANSITIONS: Readonly<Record<FinancingStatus, ReadonlyArray<FinancingStatus>>>;
export declare function canMove(from: string | null | undefined, to: string): boolean;
export declare const VIEWS: Readonly<Record<FinancingView, ReadonlyArray<FinancingStatus> | null>>;
export declare const ORIGINS: ReadonlyArray<FinancingOrigin>;
export declare const FEE_KINDS: Readonly<Record<FinancingFeeKind, Named>>;
export declare const FEE_BASES: ReadonlyArray<FinancingFeeBasis>;
export declare const FEE_TAKEN: ReadonlyArray<FinancingFeeTaken>;
export declare const FEE_EVERY: ReadonlyArray<FinancingFeeEvery>;
export declare const TIMINGS: ReadonlyArray<FinancingTiming>;
export declare const DEFAULT_REMINDERS: ReadonlyArray<{ timing: "BEFORE"; days_before: number }>;

/** The arithmetic's terms, from a loan as it is sent or as it is stored. */
export declare function termsOf(loan: object): LoanTerms;
export type FinancingFigures = {
  /** What reaches the account, the bank's own cut taken. */
  received: number; fees_kept: number; fees_apart: number; interest_upfront: number;
  to_repay: number; interest: number; instalment_fees: number;
  /** Interest and fees, wherever they are taken. */
  cost: number;
  /** Percent a year, everything counted. Null without a table. */
  yearly_cost: number | null;
  /** A month's interest while nothing is repaid, for a loan without a table. */
  a_month: number;
};
/** Money of its own is owed on it: a loan, a discount, a lease. Not a line, an overdraft or a guarantee. */
export declare function isMoney(loan: { facility?: string | null }): boolean;
/** What a loan brings in and takes out. Null for a line, an overdraft or a guarantee. */
export declare function figures(
  loan: object,
  o: { fees?: readonly object[]; lines?: readonly { due_on: string; principal: number; interest: number; fees: number }[]; limit?: number | null; decimals: number },
): FinancingFigures | null;
/** What reads together, that no field can say alone. */
export declare function problems(loan: FinancingInput): { path: (string | number)[]; message: string }[];
/** What is wrong with the files that share a loan, or null. */
export declare function filesProblem(rows: readonly FinancingFile[] | null | undefined, principal: number): string | null;
/** How a form starts for a kind of credit. */
export declare function startingTerms(o: { direction?: LoanDirection; facility: LoanFacility }): Pick<
  FinancingInput, "interest_method" | "rate_period" | "day_basis" | "plan" | "payment_every" | "bank_debits"
>;
/** Whether interest follows a repayment table or what is still owed that day. */
export declare function interestOn(loan: object, partyKind: LoanPartyKind | null | undefined): "TABLE" | "BALANCE";

export declare const party: z.ZodType<FinancingParty, unknown>;
export declare const partyUpdate: z.ZodType<Partial<FinancingParty> & { is_active?: boolean }, unknown>;
export declare const create: z.ZodType<FinancingInput, unknown>;
export declare const details: z.ZodType<FinancingDetails, unknown>;
export declare const reason: z.ZodType<{ note: string }, unknown>;
export declare const receive: z.ZodType<FinancingReceipt, unknown>;
export declare const close: z.ZodType<{ closed_on: string; note?: string | null }, unknown>;
export declare const table: z.ZodType<{ lines: FinancingLine[] }, unknown>;
export declare const files: z.ZodType<{ files: FinancingFile[] }, unknown>;
export declare const reminders: z.ZodType<FinancingReminders, unknown>;
export declare const rateChange: z.ZodType<{ from_on: string; rate: number; note?: string | null }, unknown>;
export type FinancingRepay = { line_id?: string | null; everything?: boolean; amount?: number | null; fees?: number | null; on?: string | null };
export type FinancingAskFee = { debt_fee_id: string; due_on: string; amount?: number | null };
export type FinancingRepaid = { amount: number; paid_on: string; treasury_account_id?: string | null; account_amount?: number | null; counterpart_account?: string | null; note?: string | null };
export type FinancingBankTook = { paid_on: string; treasury_account_id: string; amount?: number | null; account_amount?: number | null };
export type FinancingPenalty = { kind?: "PENALTY"; amount: number; charged_on: string; note?: string | null };
export declare const repay: z.ZodType<FinancingRepay, unknown>;
export declare const aiRepay: z.ZodType<FinancingRepay & { debt_id: string }, unknown>;
export declare const askFee: z.ZodType<FinancingAskFee, unknown>;
export declare const repaymentReceived: z.ZodType<FinancingRepaid, unknown>;
export declare const bankTook: z.ZodType<FinancingBankTook, unknown>;
export declare const charge: z.ZodType<FinancingPenalty, unknown>;
export type FinancingAccountRole =
  | "loan" | "loan_short" | "loan_discount" | "lease" | "loan_director" | "loan_group" | "loan_other" | "loan_given"
  | "loan_interest" | "lease_interest" | "discount_interest" | "bank_charges" | "loan_income";
/** The accounts loans are booked on, by role: how each code may begin, and whether it adds up its lenders or takes the entries itself. */
export declare const ACCOUNT_ROLES: Readonly<Record<FinancingAccountRole, Named & { sort: "HEADING" | "COST"; starts: ReadonlyArray<string> }>>;
export declare const accountsChosen: z.ZodType<Partial<Record<FinancingAccountRole, string>>, unknown>;
/** How far ahead the payments due may be shown, in days. */
export declare const AGENDA_DAYS: ReadonlyArray<number>;
// Read by the API only.
export declare const agendaQuery: z.ZodTypeAny;
export declare const listQuery: z.ZodTypeAny;
