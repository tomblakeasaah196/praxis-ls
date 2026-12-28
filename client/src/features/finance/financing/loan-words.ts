/**
 * Financing's words, said in one place: what a loan is, where it stands, how it
 * is repaid. The names of the credits, the lenders and the fees are the shared
 * ones (@praxis/shared), so a form, a list and an email call a thing the same.
 */
import { financing, loan as rules } from "@praxis/shared";
import type { LoanEvery, LoanPartyKind, LoanPlan } from "@praxis/shared/rules/loan";
import { screenLang, tn, tr, trc, tv } from "@/lib/i18n";
import type { Tone } from "@/components/ui/pill";
import { dateFmt, percentFmt } from "@/lib/format";
import type * as api from "@/lib/financing-api";

/** Where Financing is, and each loan under it. */
export const FINANCING_PATH = "/treasury/financing";
export const loanTitle = (l?: { doc_number?: string | null; party_name?: string | null } | null) => [l?.doc_number, l?.party_name].filter(Boolean).join(" · ") || trc("Loan", "record");

/** A name both languages carry with them. */
export const said = (x: { en: string; fr: string } | null | undefined) => (x ? (screenLang() === "fr" ? x.fr : x.en) : "");

export const creditName = (key?: string | null) => said(rules.facility(key));
export const partyKindName = (key?: string | null) => said(rules.PARTY_KINDS[(key || "OTHER") as LoanPartyKind]);
export const feeName = (kind?: string | null, label?: string | null) => label || said(financing.FEE_KINDS[(kind || "OTHER") as api.FinancingFeeKind]);

export const isLent = (l: { direction?: string | null }) => l.direction === "LENT";
export const takes = (l: { facility?: string | null }) => rules.facility(l.facility).takes;
/** Its principal is money, or a thing, that is owed until it is repaid. */
export const isMoney = (l: { facility?: string | null }) => financing.isMoney(l);

export const STATUS_WORDS: Record<api.FinancingStatus, string> = {
  PENDING: "Waiting Approval",
  APPROVED: "Approved",
  ACTIVE: "Running",
  SETTLED: "Closed",
  REJECTED: "Not Approved",
  CANCELLED: "Cancelled",
};
export const STATUS_TONES: Record<api.FinancingStatus, Tone> = {
  PENDING: "warn", APPROVED: "blue", ACTIVE: "ok", SETTLED: "mute", REJECTED: "bad", CANCELLED: "mute",
};

/** A payment request that is not paid yet, and not refused. */
export const OPEN_REQUESTS = ["DRAFT", "SUBMITTED", "VALIDATED", "APPROVED", "PARTIALLY_DISBURSED"];
/** What a payment request still has to pay. */
export const leftOn = (r: api.LoanRequest) => Math.round((Number(r.amount) - Number(r.disbursed_amount || 0)) * 100) / 100;

export const LINE_WORDS: Record<api.LineStatus, string> = { PAID: "Paid", ASKED: "Payment Asked", LATE: "Late", DUE: "To Come" };
export const LINE_TONES: Record<api.LineStatus, Tone> = { PAID: "ok", ASKED: "blue", LATE: "bad", DUE: "mute" };

/** What falls due, on the Due Soon list: "Payment 3", a fee by its name, or the whole loan. */
export function agendaName(r: Pick<api.AgendaRow, "kind" | "no" | "fee_kind" | "fee_label">) {
  if (r.kind === "FEE") return feeName(r.fee_kind, r.fee_label);
  return r.kind === "WHOLE" ? tr("The Whole Loan") : tv("Payment {{n}}", { n: r.no ?? "" });
}

export const PLAN_WORDS: Record<LoanPlan, string> = {
  EQUAL: "Equal Payments",
  PRINCIPAL: "Equal Principal, Less Each Time",
  INTEREST_ONLY: "Interest Only, Principal at the End",
  ONE_PAYMENT: "One Payment at the End",
  FREE: "When It Suits Both Sides",
};
export const EVERY_WORDS: Record<LoanEvery, string> = { MONTH: "Every Month", QUARTER: "Every 3 Months", HALF_YEAR: "Every 6 Months", YEAR: "Every Year" };

/** "1.5% per month, compound", or that it bears none. */
export function rateLine(l: { interest_method?: string | null; interest_rate?: unknown; rate_period?: string | null }) {
  if (l.interest_method === "NONE" || !Number(l.interest_rate)) return tr("No Interest");
  const rate = percentFmt(l.interest_rate as number);
  const per = l.rate_period === "MONTH" ? tv("{{rate}} per month", { rate }) : tv("{{rate}} per year", { rate });
  if (l.interest_method === "COMPOUND") return tv("{{rate}}, compound", { rate: per });
  if (l.interest_method === "UPFRONT") return tv("{{rate}}, kept at once", { rate: per });
  return tv("{{rate}}, simple", { rate: per });
}

/** A reminder already sent, by the key it was claimed under (debt.reminders.js): "7 days before the payment of 30/06/2026". */
export function sentLine(key: string) {
  const [kind, day, n] = key.split(":");
  const date = dateFmt(day);
  if (kind === "BEFORE") return tn(Number(n), "{{n}} day before {{date}}", "{{n}} days before {{date}}", { date });
  if (kind === "ON") return tv("On the day, {{date}}", { date });
  if (kind === "LATE") return tr("A payment is late");
  if (kind === "INTEREST") return tr("The month's interest could not be recorded");
  return tv("The reminder of {{date}}", { date });
}

/** When a reminder goes out: "7 days before each payment". */
export function reminderLine(r: Pick<api.FinancingReminder, "timing" | "days_before" | "remind_on">) {
  if (r.timing === "BEFORE") return tn(Number(r.days_before), "{{n}} day before each payment", "{{n}} days before each payment");
  if (r.timing === "ON") return tr("On the day of each payment");
  if (r.timing === "LATE") return tr("Every day while a payment is late");
  return tv("On {{date}}", { date: dateFmt(r.remind_on) });
}

/** What a loan's own repayment table is called: a bank's, or the one agreed with anybody else. */
export function tableWords(loan: { party_kind?: string | null }) {
  return loan.party_kind === "BANK"
    ? { enter: tr("Enter the Bank's Table"), title: tr("The Bank's Own Table"), own: tr("The bank's own"), followed: tr("The loan follows the bank's table."), again: tr("More than was due was paid. Ask the bank for its new table, then enter it here.") }
    : { enter: tr("Enter the Agreed Table"), title: tr("The Agreed Table"), own: tr("As agreed with them"), followed: tr("The loan follows this table."), again: tr("More than was due was paid. Agree on the new table with them, then enter it here.") };
}
