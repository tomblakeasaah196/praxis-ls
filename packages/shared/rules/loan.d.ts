/** Loans and bank credits: what each kind is, and its arithmetic. See loan.js. */

export type LoanFacility =
  | "TERM_LOAN" | "BRIDGE_LOAN" | "SPOT_LOAN" | "CUSTOMS_ADVANCE" | "INVOICE_ADVANCE" | "CREDIT_LINE"
  | "OVERDRAFT" | "DISCOUNT" | "LEASE" | "GUARANTEE" | "OTHER_CREDIT" | "PRIVATE_LOAN";
export type LoanPartyKind = "BANK" | "DIRECTOR" | "RELATED" | "TONTINE" | "OTHER";
export type LoanGuaranteeKind =
  | "CUSTOMS" | "CUSTOMS_CREDIT" | "TEMPORARY_ADMISSION" | "TRANSIT" | "TENDER" | "ADVANCE" | "PERFORMANCE" | "RETENTION" | "OTHER";
export type LoanDirection = "BORROWED" | "LENT";
export type LoanRatePeriod = "MONTH" | "YEAR";
export type LoanInterestMethod = "NONE" | "SIMPLE" | "COMPOUND" | "UPFRONT";
export type LoanDayBasis = "MONTH" | "360" | "365";
export type LoanPlan = "EQUAL" | "PRINCIPAL" | "INTEREST_ONLY" | "ONE_PAYMENT" | "FREE";
export type LoanEvery = "MONTH" | "QUARTER" | "HALF_YEAR" | "YEAR";
export type LoanTakes = "LOAN" | "LINE" | "OVERDRAFT" | "LEASE" | "DISCOUNT" | "GUARANTEE";

export type LoanFacilityRule = {
  en: string; fr: string; takes: LoanTakes; role: string | null; interest: string | null; plan: LoanPlan; bank: boolean; days?: boolean;
};
type Named = { en: string; fr: string };

export type LoanTerms = {
  principal: number;
  rate?: number | null;
  rate_period?: LoanRatePeriod;
  interest_method?: LoanInterestMethod;
  day_basis?: LoanDayBasis;
  plan?: LoanPlan;
  every?: LoanEvery;
  start: string | Date | null;
  end?: string | Date | null;
  first_payment_on?: string | Date | null;
  grace_months?: number | null;
  residual?: number | null;
  down_payment?: number | null;
  instalment_fee?: number | null;
  /** A bank's credit: what one payment asks is rounded once, not each month of it. */
  round_once?: boolean;
};

export type LoanLine = {
  no: number; due_on: string; principal: number; interest: number; fees: number; payment: number; balance_after: number;
};
export type LoanSchedule = {
  lines: LoanLine[];
  reason: "NO_PRINCIPAL" | "NO_TERM" | "FREE" | null;
  principal: number; interest: number; fees: number; total: number;
};

export type LoanFeeTerms = {
  basis?: "AMOUNT" | "LOAN" | "LIMIT" | "UNUSED"; percent?: number | null; minimum?: number | null; amount?: number | null;
};

export declare const FACILITIES: Readonly<Record<LoanFacility, LoanFacilityRule>>;
export declare const PARTY_KINDS: Readonly<Record<LoanPartyKind, Named & { borrowed: string; lent: string }>>;
export declare const GUARANTEE_KINDS: Readonly<Record<LoanGuaranteeKind, Named>>;
export declare const DIRECTIONS: readonly LoanDirection[];
export declare const RATE_PERIODS: readonly LoanRatePeriod[];
export declare const INTEREST_METHODS: readonly LoanInterestMethod[];
export declare const DAY_BASES: readonly LoanDayBasis[];
export declare const PLANS: readonly LoanPlan[];
export declare const EVERY: Readonly<Record<LoanEvery, number>>;
export declare const MAX_INSTALMENTS: number;

export declare function facility(key: string | null | undefined): LoanFacilityRule;
/** The finance-accounts role the other party's own account sits under. */
export declare function headingRole(loan: { direction?: string; facility?: string; party_kind?: string | null }): string;

export declare function dayOf(value: unknown): string | null;
export declare function addDays(day: string, n: number): string;
export declare function daysBetween(a: string, b: string): number;
/** 31 January and one month is 28 February. */
export declare function monthAfter(start: string, k: number): string;

export declare function monthlyRate(rate: unknown, period: string | null | undefined): number;
export declare function yearlyRate(rate: unknown, period: string | null | undefined): number;
/** One month's interest; `rate` is percent a month. */
export declare function monthInterest(m: { method: string; rate: number; principal: number; unpaid?: number; decimals: number }): number;
/** The interest owed first, then the principal. */
export declare function splitRepayment(amount: number, interestOwed: number): { interest: number; principal: number };
export declare function accrue(
  terms: Partial<LoanTerms>,
  stretch: { principal: number; unpaid?: number; from: string; to: string; anchor?: string; decimals: number },
): { on: string; amount: number }[];
/** The interest a bank keeps when it discounts a bill. */
export declare function upfrontInterest(terms: LoanTerms, o: { decimals: number }): number;
export declare function schedule(terms: LoanTerms, o: { decimals: number }): LoanSchedule;
export declare function scheduleTotals(lines: readonly Pick<LoanLine, "principal" | "interest" | "fees">[]): { principal: number; interest: number; fees: number; total: number };
/** When each month's interest enters the books, for a loan that follows a table. */
export declare function interestCalendar(
  terms: LoanTerms,
  lines: readonly Pick<LoanLine, "no" | "due_on" | "principal" | "interest">[],
  o: { decimals: number },
): { on: string; amount: number; line: number }[];
/** The interest borne month by month on what was really owed. `part` is the days since the last month's day. */
export declare function interestDue(
  terms: LoanTerms,
  o: {
    repayments?: readonly { on: string | Date; principal: number; interest: number }[];
    rates?: readonly { from_on: string | Date; rate: number }[];
    to: string; decimals: number;
  },
): { on: string; amount: number; part?: boolean }[];
/** Shares that add up to the amount, to the last unit of its currency. */
export declare function shareOut(amount: number, weights: readonly number[], decimals: number): number[];
export declare function shareByUse<T extends { dossier_id: string; amount_used: number }>(
  amount: number, uses: readonly T[], principal: number, decimals: number,
): { files: { dossier_id: string; amount: number }[]; company: number };

export declare function feeAmount(
  fee: LoanFeeTerms, o: { principal?: number; limit?: number; unused?: number; days?: number | null; decimals: number },
): number;
/** What reaches the account: the loan less what is kept back from it. */
export declare function moneyReceived(principal: number, keptBack: readonly number[]): number;
/** Percent a year, everything paid counted. Money received is above zero, money paid below. */
export declare function trueYearlyCost(flows: readonly { on: string | Date; amount: number }[]): number | null;
export declare function overdraftInterest(
  stretches: readonly { from: string; to: string; balance: number; rate?: number }[],
  o: { rate: number; rate_period?: string; day_basis?: string; decimals: number },
): number;
export declare function latePenalty(o: { amount: number; rate: number; days: number; decimals: number }): number;
