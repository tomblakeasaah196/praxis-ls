/**
 * What the loan form holds while it is typed, and what it sends.
 *
 * Every box is text until it is sent. `toInput` turns the boxes into what the
 * API reads, and `check` runs the API's own schema on it (@praxis/shared), so
 * the form refuses exactly what the server would, beside the field it is about.
 */
import { financing, loan as rules } from "@praxis/shared";
import type { LoanDayBasis, LoanDirection, LoanEvery, LoanFacility, LoanGuaranteeKind, LoanInterestMethod, LoanPartyKind, LoanPlan, LoanRatePeriod } from "@praxis/shared/rules/loan";
import type * as api from "@/lib/financing-api";

/** The choice "someone who is not on the list yet". */
export const NEW_PARTY = "new";

export type FeeRow = {
  kind: api.FinancingFeeKind; label: string; basis: api.FinancingFeeBasis; percent: string; minimum: string; amount: string;
  taken: api.FinancingFeeTaken; every: api.FinancingFeeEvery; first_due_on: string;
};
export type LineRow = { due_on: string; principal: string; interest: string; fees: string };
export type FileRow = { dossier_id: string; amount_used: string };
export type ReminderRow = { timing: api.FinancingReminder["timing"]; days_before: string; remind_on: string; note: string; user_ids: string[] };

export type LoanDraft = {
  direction: LoanDirection;
  facility: LoanFacility;
  /** It was running before this system: what is still owed is booked, no money comes in. */
  opening: boolean;
  entity_id: string;
  party_id: string;
  party: { kind: LoanPartyKind; name: string; contact_name: string; phone: string; email: string };
  line_id: string;
  treasury_account_id: string;
  counterpart_account: string;
  principal: string;
  currency: string;
  interest_method: LoanInterestMethod;
  interest_rate: string;
  rate_period: LoanRatePeriod;
  day_basis: LoanDayBasis;
  penalty_rate: string;
  early_fee_percent: string;
  started_on: string;
  due_on: string;
  plan: LoanPlan;
  payment_every: LoanEvery;
  first_payment_on: string;
  grace_months: string;
  down_payment: string;
  residual_amount: string;
  instalment_fee: string;
  bank_debits: boolean;
  purpose: string;
  bank_reference: string;
  guarantee_kind: LoanGuaranteeKind | "";
  beneficiary: string;
  securities: string;
  notes: string;
  fees: FeeRow[];
  /** The bank's own table. Empty: ours. */
  lines: LineRow[];
  files: FileRow[];
  people: string[];
  reminders: ReminderRow[];
};

const day = (v: unknown) => rules.dayOf(v) || "";
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
/** An amount as stored ("250000.00") the way a person types it; nothing for none. */
const figure = (v: unknown) => (v === null || v === undefined || Number(v) === 0 ? "" : String(Number(v)));

export const newFee = (over: Partial<FeeRow> = {}): FeeRow => ({
  kind: "ARRANGEMENT", label: "", basis: "LOAN", percent: "", minimum: "", amount: "", taken: "WITHHELD", every: "ONCE", first_due_on: "", ...over,
});
export const reminderRow = (r: api.FinancingReminder): ReminderRow => ({
  timing: r.timing, days_before: text(r.days_before), remind_on: day(r.remind_on), note: text(r.note), user_ids: r.user_ids || [],
});
/** Seven, three and one day before each payment (owner, 28/12/2026). */
export const defaultReminders = () => financing.DEFAULT_REMINDERS.map(reminderRow);

export function emptyDraft({ today, entity_id = "", currency = "XAF" }: { today: string; entity_id?: string; currency?: string }): LoanDraft {
  return {
    direction: "BORROWED", facility: "TERM_LOAN", opening: false, entity_id, party_id: "",
    party: { kind: "BANK", name: "", contact_name: "", phone: "", email: "" },
    line_id: "", treasury_account_id: "", counterpart_account: "", principal: "", currency,
    interest_rate: "", penalty_rate: "", early_fee_percent: "",
    started_on: today, due_on: "", first_payment_on: "", grace_months: "", down_payment: "", residual_amount: "", instalment_fee: "",
    purpose: "", bank_reference: "", guarantee_kind: "", beneficiary: "", securities: "", notes: "",
    fees: [], lines: [], files: [], people: [], reminders: defaultReminders(),
    ...financing.startingTerms({ facility: "TERM_LOAN" }),
  };
}

/** A stored loan, back in the form. Its table only when it is the bank's: ours is worked out again. */
export function draftOf(l: api.LoanDetail): LoanDraft {
  return {
    direction: l.direction, facility: l.facility, opening: l.origin === "OPENING", entity_id: l.entity_id,
    party_id: text(l.party_id), party: { kind: "BANK", name: "", contact_name: "", phone: "", email: "" },
    line_id: text(l.line_id), treasury_account_id: text(l.treasury_account_id), counterpart_account: text(l.counterpart_account),
    principal: figure(l.principal), currency: l.currency,
    interest_method: l.interest_method, interest_rate: figure(l.interest_rate), rate_period: l.rate_period, day_basis: l.day_basis,
    penalty_rate: figure(l.penalty_rate), early_fee_percent: figure(l.early_fee_percent),
    started_on: day(l.started_on), due_on: day(l.due_on), plan: l.plan, payment_every: l.payment_every, first_payment_on: day(l.first_payment_on),
    grace_months: figure(l.grace_months), down_payment: figure(l.down_payment), residual_amount: figure(l.residual_amount),
    instalment_fee: figure(l.instalment_fee), bank_debits: l.bank_debits,
    purpose: text(l.purpose), bank_reference: text(l.bank_reference), guarantee_kind: l.guarantee_kind || "", beneficiary: text(l.beneficiary),
    securities: text(l.securities), notes: text(l.notes),
    fees: l.fees.map((f) => ({
      kind: f.kind, label: text(f.label), basis: f.basis, percent: figure(f.percent), minimum: figure(f.minimum), amount: figure(f.amount),
      taken: f.taken, every: f.every, first_due_on: day(f.first_due_on),
    })),
    lines: l.schedule_source === "BANK" ? l.schedule.map(lineRow) : [],
    files: l.files.map((f) => ({ dossier_id: f.dossier_id, amount_used: figure(f.amount_used) })),
    people: l.people.map((p) => p.user_id),
    reminders: l.reminders.map(reminderRow),
  };
}

export const lineRow = (l: { due_on: string; principal: number; interest: number; fees: number }): LineRow => ({
  due_on: day(l.due_on), principal: figure(l.principal), interest: figure(l.interest), fees: figure(l.fees),
});

/**
 * Another kind of credit starts from its own terms: how its interest is worked
 * out and how it is repaid. What was typed and still makes sense is kept.
 */
export function withCredit(d: LoanDraft, change: { direction?: LoanDirection; facility?: LoanFacility }): LoanDraft {
  const direction = change.direction ?? d.direction;
  // Money we lend is a private loan; a private loan is not a bank's.
  const facility = direction === "LENT" ? "PRIVATE_LOAN" : change.facility ?? (d.direction === "LENT" ? "TERM_LOAN" : d.facility);
  const kind = rules.facility(facility);
  const wasBank = rules.facility(d.facility).bank && d.direction !== "LENT";
  const isBank = kind.bank && direction !== "LENT";
  const money = ["LOAN", "DISCOUNT", "LEASE"].includes(kind.takes);
  return {
    ...d, ...financing.startingTerms({ direction, facility }), direction, facility,
    opening: money && direction !== "LENT" ? d.opening : false,
    party_id: wasBank === isBank && direction === d.direction ? d.party_id : "",
    party: { ...d.party, kind: isBank ? "BANK" : wasBank ? "DIRECTOR" : d.party.kind },
    line_id: kind.takes === "LOAN" && isBank ? d.line_id : "",
    counterpart_account: "",
    fees: kind.takes === "LOAN" || kind.takes === "DISCOUNT" ? d.fees : d.fees.map((f) => ({ ...f, taken: "APART" })),
    lines: money ? d.lines : [],
  };
}

const amountOf = (v: string) => (v.trim() === "" ? undefined : Number(v));
const orNull = (v: string) => (v.trim() === "" ? null : v.trim());

/** The draft as the API reads it. An empty box is absent. */
export function toInput(d: LoanDraft): unknown {
  const kind = rules.facility(d.facility);
  const dated = !["LINE", "OVERDRAFT", "GUARANTEE"].includes(kind.takes);
  const none = d.interest_method === "NONE";
  const known = d.party_id && d.party_id !== NEW_PARTY;
  return {
    entity_id: d.entity_id, direction: d.direction, facility: d.facility, origin: d.opening ? "OPENING" : "NEW",
    party_id: known ? d.party_id : null,
    party: d.party_id === NEW_PARTY ? { ...d.party, name: d.party.name.trim(), contact_name: orNull(d.party.contact_name), phone: orNull(d.party.phone), email: orNull(d.party.email) } : null,
    line_id: orNull(d.line_id), treasury_account_id: orNull(d.treasury_account_id), counterpart_account: orNull(d.counterpart_account),
    // An empty box is zero here, so the schema goes on and names every other box too.
    principal: amountOf(d.principal) ?? 0, currency: d.currency,
    interest_method: d.interest_method, interest_rate: none ? null : amountOf(d.interest_rate), rate_period: d.rate_period, day_basis: d.day_basis,
    penalty_rate: amountOf(d.penalty_rate), early_fee_percent: amountOf(d.early_fee_percent),
    started_on: d.started_on, due_on: orNull(d.due_on), plan: dated ? d.plan : "FREE", payment_every: d.payment_every,
    first_payment_on: dated ? orNull(d.first_payment_on) : null, grace_months: amountOf(d.grace_months) ?? 0,
    down_payment: kind.takes === "LEASE" ? amountOf(d.down_payment) ?? 0 : 0, residual_amount: amountOf(d.residual_amount) ?? 0,
    instalment_fee: amountOf(d.instalment_fee) ?? 0, bank_debits: d.bank_debits,
    purpose: orNull(d.purpose), bank_reference: orNull(d.bank_reference), guarantee_kind: orNull(d.guarantee_kind), beneficiary: orNull(d.beneficiary),
    securities: orNull(d.securities), notes: orNull(d.notes),
    fees: d.fees.map(feeInput),
    lines: d.lines.map(lineInput),
    files: d.files.filter((f) => f.dossier_id).map((f) => ({ dossier_id: f.dossier_id, amount_used: amountOf(f.amount_used) })),
    remind: remindInput(d.people, d.reminders),
  };
}

export const feeInput = (f: FeeRow) => ({
  kind: f.kind, label: orNull(f.label), basis: f.basis,
  percent: f.basis === "AMOUNT" ? null : amountOf(f.percent), minimum: f.basis === "AMOUNT" ? 0 : amountOf(f.minimum) ?? 0,
  amount: f.basis === "AMOUNT" ? amountOf(f.amount) ?? 0 : 0,
  taken: f.taken, every: f.taken === "WITHHELD" ? "ONCE" : f.every, first_due_on: f.taken === "WITHHELD" ? null : orNull(f.first_due_on),
});
export const lineInput = (l: LineRow) => ({ due_on: l.due_on, principal: amountOf(l.principal) ?? 0, interest: amountOf(l.interest) ?? 0, fees: amountOf(l.fees) ?? 0 });
export const remindInput = (people: string[], rows: ReminderRow[]) => ({
  user_ids: people,
  reminders: rows.map((r) => ({
    timing: r.timing, days_before: r.timing === "BEFORE" ? amountOf(r.days_before) ?? null : null, remind_on: r.timing === "DATE" ? orNull(r.remind_on) : null,
    note: orNull(r.note), user_ids: r.user_ids.length ? r.user_ids : null,
  })),
});

/** Someone taken off the list is taken off the reminders meant for them. */
export const withoutLeavers = (rows: ReminderRow[], people: string[]) => rows.map((r) => ({ ...r, user_ids: r.user_ids.filter((id) => people.includes(id)) }));

export type Errors = Record<string, string>;
type Parsed<T> = { success: true; data: T } | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };

/** The first message for each field, keyed "principal", "fees.0.amount", "remind.user_ids". */
export function errorsOf(parsed: Parsed<unknown>): Errors {
  const out: Errors = {};
  if (parsed.success) return out;
  for (const i of parsed.error.issues) {
    const key = i.path.join(".");
    if (!out[key]) out[key] = i.message;
  }
  return out;
}

/** The draft checked by the API's own rules: what it sends, or what is wrong and where. */
export function check(d: LoanDraft): { input: api.FinancingInput | null; errors: Errors } {
  const parsed = financing.create.safeParse(toInput(d)) as Parsed<api.FinancingInput>;
  return { input: parsed.success ? parsed.data : null, errors: errorsOf(parsed) };
}

/** What a draft will cost, from what is typed so far: null until it can be said. */
export function preview(d: LoanDraft, { decimals, limit = null }: { decimals: number; limit?: number | null }) {
  const input = toInput(d) as Record<string, unknown> & { fees: ReturnType<typeof feeInput>[]; lines: ReturnType<typeof lineInput>[] };
  if (!(Number(input.principal) > 0) || !d.started_on) return null;
  const ours = rules.schedule(financing.termsOf(input), { decimals });
  const bank = input.lines.filter((l) => l.due_on);
  const lines = bank.length ? bank : ours.lines;
  const figures = financing.figures(input, { fees: input.fees, lines, limit, decimals });
  if (!figures) return null;
  return { figures, ours: ours.lines, lines, reason: bank.length ? null : ours.reason };
}

/** How many whole months lie between two days, or nothing when they do not fall on the same day of the month. */
export function monthsBetween(start: string, end: string): string {
  if (!start || !end || end <= start) return "";
  const k = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7));
  return k > 0 && rules.monthAfter(start, k) === end ? String(k) : "";
}
export const endAfter = (start: string, months: string) =>
  start && /^\d+$/.test(months.trim()) && Number(months) > 0 && Number(months) <= rules.MAX_INSTALMENTS ? rules.monthAfter(start, Number(months)) : "";

/**
 * Copied from the bank's paper or from a spreadsheet: a date, then the
 * principal, the interest and the fees, one instalment a line.
 */
export function readPasted(text: string): LineRow[] {
  const out: LineRow[] = [];
  for (const row of text.split(/\r?\n/)) {
    const cells = row.split(/\t|;|\|/).map((c) => c.trim()).filter((c, i, all) => c !== "" || i < all.length - 1);
    const at = cells.findIndex((c) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(c) || /^\d{4}-\d{2}-\d{2}$/.test(c));
    if (at < 0) continue;
    const parts = cells[at].split(/[/.-]/);
    const iso = parts[0].length === 4 ? cells[at] : `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
    if (!rules.dayOf(iso)) continue;
    const [principal = "", interest = "", fees = ""] = cells.slice(at + 1).map(plain);
    out.push({ due_on: iso, principal, interest, fees });
  }
  return out;
}
/** "1 250 000", "1,250,000.50" and "1.250.000,50" are one amount each. */
function plain(cell: string): string {
  const s = cell.replace(/[^\d.,-]/g, "");
  const mark = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
  const decimals = mark >= 0 && s.length - mark - 1 <= 2 && s.length - mark - 1 > 0;
  const digits = decimals ? `${s.slice(0, mark).replace(/[.,]/g, "")}.${s.slice(mark + 1)}` : s.replace(/[.,]/g, "");
  return digits === "" || Number.isNaN(Number(digits)) ? "" : String(Number(digits));
}
