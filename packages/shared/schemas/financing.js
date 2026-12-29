"use strict";
/**
 * Loans and bank credits (MOD-53, BIL-11): what is sent to record one, to say
 * its money arrived, to repay it and to be reminded of it. The API's adapter
 * (`debt.validator.js`) and the Financing screens parse with these, so a loan
 * the form accepts is a loan the API accepts.
 *
 * The arithmetic and the kinds of credit are rules/loan.js. Who may approve,
 * what an account holds and what is still owed are the service's: each needs
 * the database.
 */

const { z } = require("zod");
const { uuid, isoDate, positiveAmount, amount, currency, phone, email, requiredText } = require("./common");
const loan = require("../rules/loan");

const STATUSES = Object.freeze(["PENDING", "APPROVED", "ACTIVE", "SETTLED", "REJECTED", "CANCELLED"]);
/** Where a loan may go from each status. Money moves on the way to ACTIVE and to SETTLED only. */
const TRANSITIONS = Object.freeze({
  PENDING: ["PENDING", "APPROVED", "ACTIVE", "REJECTED", "CANCELLED"],
  REJECTED: ["PENDING", "CANCELLED"],
  APPROVED: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["SETTLED", "APPROVED"],
  SETTLED: ["ACTIVE"],
  CANCELLED: [],
});
const canMove = (from, to) => (TRANSITIONS[from] || []).includes(to);

const VIEWS = Object.freeze({
  open: ["PENDING", "APPROVED", "ACTIVE", "REJECTED"],
  "to-approve": ["PENDING"],
  running: ["ACTIVE"],
  closed: ["SETTLED", "CANCELLED"],
  all: null,
});

const ORIGINS = Object.freeze(["NEW", "OPENING"]);
const FEE_KINDS = Object.freeze({
  ARRANGEMENT: { en: "Arrangement Fee", fr: "Frais de dossier" },
  COMMITMENT: { en: "Commitment Fee", fr: "Commission d’engagement" },
  INSURANCE: { en: "Insurance", fr: "Assurance" },
  GUARANTEE: { en: "Guarantee Commission", fr: "Commission de caution" },
  APPRAISAL: { en: "Valuation or Notary Fee", fr: "Frais d’expertise ou de notaire" },
  RENEWAL: { en: "Renewal Fee", fr: "Frais de renouvellement" },
  OTHER: { en: "Other Fee", fr: "Autres frais" },
});
const FEE_BASES = Object.freeze(["AMOUNT", "LOAN", "LIMIT", "UNUSED"]);
const FEE_TAKEN = Object.freeze(["WITHHELD", "APART"]);
const FEE_EVERY = Object.freeze(["ONCE", ...Object.keys(loan.EVERY)]);
const TIMINGS = Object.freeze(["BEFORE", "ON", "LATE", "DATE"]);
/** A reminder's default days: seven, three and one before each payment (owner, 28/12/2026). */
const DEFAULT_REMINDERS = Object.freeze([7, 3, 1].map((days) => Object.freeze({ timing: "BEFORE", days_before: days })));

/** An empty box is "not filled in". */
const blank = (schema) => z.preprocess((v) => (v === "" || v === undefined ? null : v), schema.nullable());
const text = (max) => blank(z.string().trim().max(max));
const orZero = (schema) => z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : v), schema);
const notNegative = amount.refine((n) => n >= 0, "Must not be negative.");
const percent = amount.refine((n) => n >= 0 && n <= 100, "Enter a percentage between 0 and 100.");
const list = (schema, max) => z.preprocess((v) => (v === null || v === undefined ? [] : v), z.array(schema).max(max));

/* ── Who lends, or borrows ───────────────────────────────────────────────── */

const partyFields = {
  kind: z.enum(Object.keys(loan.PARTY_KINDS)),
  name: requiredText("Name").max(200),
  contact_name: text(200),
  // Not everybody who lends gives both: an empty box is no phone, not a wrong one (INV-40).
  phone: blank(phone),
  email: blank(email),
  notes: text(1000),
};
const party = z.object(partyFields).strict();
const partyUpdate = z.object({ ...partyFields, is_active: z.boolean() }).partial().strict();

/* ── The parts of a loan ─────────────────────────────────────────────────── */

const fee = z.object({
  kind: z.enum(Object.keys(FEE_KINDS)),
  label: text(200),
  basis: z.enum(FEE_BASES).default("AMOUNT"),
  percent: blank(percent),
  minimum: orZero(notNegative),
  amount: orZero(notNegative),
  taken: z.enum(FEE_TAKEN).default("WITHHELD"),
  every: z.enum(FEE_EVERY).default("ONCE"),
  first_due_on: blank(isoDate),
}).strict()
  .refine((f) => (f.basis === "AMOUNT" ? f.amount > 0 : Number(f.percent) > 0), { message: "Enter the fee.", path: ["amount"] })
  .refine((f) => f.taken === "APART" || f.every === "ONCE", { message: "A fee that comes back is paid on its own.", path: ["taken"] });

/** One line of the bank's own repayment table. */
const scheduleLine = z.object({
  due_on: isoDate,
  principal: orZero(notNegative),
  interest: orZero(notNegative),
  fees: orZero(notNegative),
}).strict().refine((l) => l.principal + l.interest + l.fees > 0, { message: "Enter an amount, or remove the line.", path: ["principal"] });

const fileShare = z.object({ dossier_id: uuid, amount_used: positiveAmount }).strict();

const reminder = z.object({
  timing: z.enum(TIMINGS),
  days_before: blank(z.coerce.number().int().min(1).max(365)),
  remind_on: blank(isoDate),
  note: text(500),
  user_ids: blank(z.array(uuid).max(50)),
}).strict()
  .refine((r) => (r.timing === "BEFORE") === (r.days_before !== null), { message: "Say how many days before.", path: ["days_before"] })
  .refine((r) => (r.timing === "DATE") === (r.remind_on !== null), { message: "Choose the day.", path: ["remind_on"] });

const people = z.array(uuid).min(1, "Choose at least one person to remind.").max(50);
const reminders = z.object({
  user_ids: people,
  reminders: z.array(reminder).min(1, "Keep at least one reminder.").max(40),
}).strict();

/* ── The loan ────────────────────────────────────────────────────────────── */

const loanFields = {
  entity_id: uuid,
  direction: z.enum(loan.DIRECTIONS).default("BORROWED"),
  facility: z.enum(Object.keys(loan.FACILITIES)),
  origin: z.enum(ORIGINS).default("NEW"),
  /** Someone already on the list, or a new one. */
  party_id: blank(uuid),
  party: blank(party),
  line_id: blank(uuid),
  treasury_account_id: blank(uuid),
  counterpart_account: text(20),

  principal: positiveAmount,
  currency: currency.default("XAF"),
  interest_method: z.enum(loan.INTEREST_METHODS).default("SIMPLE"),
  interest_rate: blank(percent),
  rate_period: z.enum(loan.RATE_PERIODS).default("YEAR"),
  day_basis: z.enum(loan.DAY_BASES).default("MONTH"),
  penalty_rate: blank(percent),
  early_fee_percent: blank(percent),

  started_on: isoDate,
  due_on: blank(isoDate),
  plan: z.enum(loan.PLANS).default("EQUAL"),
  payment_every: z.enum(Object.keys(loan.EVERY)).default("MONTH"),
  first_payment_on: blank(isoDate),
  grace_months: orZero(z.coerce.number().int().min(0).max(120)),
  down_payment: orZero(notNegative),
  residual_amount: orZero(notNegative),
  instalment_fee: orZero(notNegative),
  bank_debits: z.boolean().default(false),

  purpose: text(500),
  bank_reference: text(120),
  invoice_id: blank(uuid),
  guarantee_kind: blank(z.enum(Object.keys(loan.GUARANTEE_KINDS))),
  beneficiary: text(200),
  securities: text(1000),
  notes: text(2000),

  fees: list(fee, 20),
  lines: list(scheduleLine, loan.MAX_INSTALMENTS),
  files: list(fileShare, 100),
  remind: reminders,
};

/** The arithmetic's terms, from a loan as it is sent or as it is stored. */
const termsOf = (l) => ({
  principal: Number(l.principal), rate: Number(l.interest_rate) || 0, rate_period: l.rate_period, interest_method: l.interest_method,
  day_basis: l.day_basis, plan: l.plan, every: l.payment_every, start: loan.dayOf(l.received_on || l.started_on), end: loan.dayOf(l.due_on),
  first_payment_on: loan.dayOf(l.first_payment_on), grace_months: Number(l.grace_months) || 0, down_payment: Number(l.down_payment) || 0,
  residual: Number(l.residual_amount) || 0, instalment_fee: Number(l.instalment_fee) || 0,
  round_once: l.interest_on ? l.interest_on === "TABLE" : loan.facility(l.facility).bank && l.direction !== "LENT",
});

/** Money of its own is owed on it: a loan, a discount, a lease. Not a line, an overdraft or a guarantee. */
const isMoney = (l) => ["LOAN", "DISCOUNT", "LEASE"].includes(loan.facility(l.facility).takes);

/**
 * What a loan brings in and what it takes out, worked out from its terms, its
 * fees and its table: read before it is saved, and on its page afterwards.
 * Null for a line, an overdraft or a guarantee: no money of its own.
 *
 *   received      what reaches the account, the bank's own cut taken
 *   to_repay      every payment of the table
 *   cost          interest and fees, wherever they are taken
 *   yearly_cost   percent a year with everything counted, or null without a table
 *   a_month       a month's interest while nothing is repaid, for a loan without a table
 */
function figures(l, { fees = [], lines = [], limit = null, decimals = 0 } = {}) {
  const { takes } = loan.facility(l.facility);
  if (!isMoney(l)) return null;
  const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
  const principal = Number(l.principal) || 0;
  const terms = termsOf(l);
  const feeOf = (f) => loan.feeAmount(f, { principal, limit: Number(limit) || principal, decimals });
  const sum = (rows) => clean(rows.reduce((a, f) => a + feeOf(f), 0));
  const kept = sum(fees.filter((f) => f.taken === "WITHHELD"));
  const apart = sum(fees.filter((f) => f.taken === "APART" && f.every === "ONCE"));
  const upfront = loan.upfrontInterest(terms, { decimals });
  const table = loan.scheduleTotals(lines);
  const received = takes === "LEASE" ? principal : loan.moneyReceived(principal, [kept, upfront]);
  const rate = l.rate_period === "YEAR" ? terms.rate / 12 : terms.rate;
  const paid = lines.map((x) => ({ on: x.due_on, amount: -(Number(x.principal) + Number(x.interest) + Number(x.fees)) }));
  return {
    received, fees_kept: kept, fees_apart: apart, interest_upfront: upfront,
    to_repay: table.total, interest: clean(table.interest + upfront), instalment_fees: table.fees,
    cost: clean(table.interest + table.fees + kept + apart + upfront),
    yearly_cost: lines.length && terms.start ? loan.trueYearlyCost([{ on: terms.start, amount: received }, { on: terms.start, amount: -apart }, ...paid]) : null,
    a_month: lines.length ? 0 : loan.monthInterest({ method: l.interest_method, rate, principal, decimals }),
  };
}

/** What is wrong with the files that share a loan, or null. */
function filesProblem(rows, principal) {
  const shares = rows || [];
  if (new Set(shares.map((x) => x.dossier_id)).size !== shares.length) return "Each file is listed once.";
  const used = shares.reduce((a, x) => a + Math.round(Number(x.amount_used) * 100), 0);
  return used > Math.round(Number(principal) * 100) ? "The files cannot use more than the loan." : null;
}

/** What reads together, that no field can say alone: [{ path, message }]. */
function problems(l) {
  const out = [];
  const no = (path, message) => out.push({ path: [].concat(path), message });
  const f = loan.facility(l.facility);
  const lent = l.direction === "LENT";
  const table = l.lines || [];
  const cents = (n) => Math.round(Number(n || 0) * 100);

  if (!l.party_id && !l.party) no("party_id", lent ? "Choose who borrows the money." : "Choose who lends the money.");
  if (lent && f.bank) no("facility", "Money we lend is a private loan.");
  if (lent && l.origin === "OPENING") no("origin", "Only a loan we took can be brought in from before.");
  if (l.line_id && (f.takes !== "LOAN" || lent)) no("line_id", "Only a loan can be drawn on a credit line.");

  if (l.interest_method !== "NONE" && !(Number(l.interest_rate) > 0)) no("interest_rate", "Enter the rate.");
  if ((l.interest_method === "UPFRONT") !== (f.takes === "DISCOUNT") && !(f.takes === "DISCOUNT" && l.interest_method === "NONE")) {
    no("interest_method", f.takes === "DISCOUNT" ? "The bank keeps the interest of a discounted bill at once." : "Only a discounted bill has its interest kept at once.");
  }

  const dated = f.takes !== "GUARANTEE" && f.takes !== "LINE" && f.takes !== "OVERDRAFT" && l.plan !== "FREE";
  if (dated && !l.due_on) no("due_on", "Choose the last payment's date.");
  if (l.due_on && l.due_on <= l.started_on) no("due_on", "It must end after it starts.");
  if (l.first_payment_on && (l.first_payment_on <= l.started_on || (l.due_on && l.first_payment_on > l.due_on))) no("first_payment_on", "The first payment falls between the start and the end.");
  if (cents(l.down_payment) + cents(l.residual_amount) >= cents(l.principal) && (l.down_payment > 0 || l.residual_amount > 0)) no("residual_amount", "The first rent and the final amount must be less than the whole.");

  if (f.takes === "OVERDRAFT" && !l.treasury_account_id) no("treasury_account_id", "Choose the account that may go below zero.");
  if (f.takes === "LEASE" && !l.counterpart_account) no("counterpart_account", "Choose the account of what is leased.");
  if (l.origin === "OPENING" && !l.counterpart_account) no("counterpart_account", "Choose the account the opening balance sits on.");
  if (f.takes === "GUARANTEE") {
    if (!l.guarantee_kind) no("guarantee_kind", "Say what the bank guarantees.");
    if (!l.beneficiary) no("beneficiary", "Say who the guarantee is given to.");
  }

  if (lent && (l.fees || []).some((x) => x.taken === "APART")) no("fees", "The fee of a loan we grant is kept back from its money.");
  const kept = (l.fees || []).filter((x) => x.taken === "WITHHELD");
  if (kept.length && (l.origin === "OPENING" || !["LOAN", "DISCOUNT"].includes(f.takes))) no("fees", "No money comes in here for a fee to be kept back from. Say it is paid on its own.");
  else if (kept.length && l.principal > 0 && kept.reduce((a, x) => a + loan.feeAmount(x, { principal: l.principal, decimals: 2 }), 0) >= l.principal) no("fees", "The fees kept back must be less than the loan.");

  if (table.length) {
    if (table.some((x, i) => x.due_on < (i ? table[i - 1].due_on : l.started_on))) no("lines", "The dates must follow each other.");
    if (l.principal > 0 && table.reduce((a, x) => a + cents(x.principal), 0) !== cents(l.principal)) no("lines", "The principal of all the lines must add up to the loan.");
  }
  const files = l.principal > 0 && filesProblem(l.files, l.principal);
  if (files) no("files", files);
  return out;
}

const create = z.object(loanFields).strict().superRefine((v, ctx) => {
  for (const p of problems(v)) ctx.addIssue({ code: "custom", path: p.path, message: p.message });
});

/** What can still change once a loan is approved: nothing the books rest on. */
const details = z.object({
  purpose: text(500), bank_reference: text(120), beneficiary: text(200), securities: text(1000), notes: text(2000),
  bank_debits: z.boolean(), penalty_rate: blank(percent), early_fee_percent: blank(percent),
}).partial().strict();

const reason = z.object({ note: requiredText("The reason").min(3, "Say why.").max(1000) }).strict();

/** The money arrived: when, where, and how much when the bank kept another amount than agreed. */
const receive = z.object({
  received_on: isoDate,
  treasury_account_id: blank(uuid),
  account_amount: blank(positiveAmount),
  fees: list(z.object({ debt_fee_id: uuid, amount: notNegative }).strict(), 20),
  /** A discounted bill: the interest the bank really kept. Empty: what the terms give. */
  interest_kept: blank(notNegative),
}).strict();

/** A credit line given back, a guarantee released, an overdraft withdrawn. */
const close = z.object({ closed_on: isoDate, note: text(1000) }).strict();

/** The bank's own table, entered or corrected line by line. */
const table = z.object({ lines: z.array(scheduleLine).min(1, "Enter at least one line.").max(loan.MAX_INSTALMENTS) }).strict();
const files = z.object({ files: list(fileShare, 100) }).strict();
const rateChange = z.object({ from_on: isoDate, rate: percent, note: text(500) }).strict();

const yes = z.preprocess((v) => (v === "true" ? true : v === undefined || v === null || v === "" || v === "false" ? false : v), z.boolean());

/**
 * A payment to ask for: an instalment of the table (`line_id`), everything that
 * is left, or an amount, which pays the interest owed first and then the
 * principal. `fees` left out are the table's own, and `penalty` what the rate
 * agreed gives for paying late. `on` is the day it will be paid, when everything
 * is repaid later than today.
 */
const repayOf = (more) => z.object({
  ...more,
  line_id: blank(uuid),
  everything: yes,
  amount: blank(positiveAmount),
  fees: blank(notNegative),
  penalty: blank(notNegative),
  on: blank(isoDate),
}).strict()
  .refine((r) => r.line_id || r.everything || r.amount, { message: "Enter the amount.", path: ["amount"] })
  .refine((r) => !(r.everything && (r.line_id || r.amount)), { message: "Everything is an amount of its own.", path: ["everything"] });
const repay = repayOf({});
/** The same, asked for by the assistant, which names the loan in what it sends. */
const aiRepay = repayOf({ debt_id: uuid });

/** One payment of a fee paid apart, at another amount when the bank asks for one. */
const askFee = z.object({ debt_fee_id: uuid, due_on: isoDate, amount: blank(positiveAmount) }).strict();

/**
 * Money a borrower paid back to us, on one of our accounts; or a debt that ends
 * without money, set against an account of the chart. It waits for approval.
 */
const repaymentReceived = z.object({
  amount: positiveAmount,
  paid_on: isoDate,
  treasury_account_id: blank(uuid),
  account_amount: blank(positiveAmount),
  counterpart_account: text(20),
  note: text(500),
}).strict()
  .refine((r) => Boolean(r.treasury_account_id) !== Boolean(r.counterpart_account), { message: "Choose the account.", path: ["treasury_account_id"] })
  .refine((r) => !r.counterpart_account || r.note, { message: "Say why.", path: ["note"] });

/** The bank took a payment by itself: approved already, a person confirms the day, the account and how much. */
const bankTook = z.object({ paid_on: isoDate, treasury_account_id: uuid, amount: blank(positiveAmount), account_amount: blank(positiveAmount) }).strict();

/** What paying late cost, added to what is owed. */
const charge = z.object({ kind: z.enum(["PENALTY"]).default("PENALTY"), amount: positiveAmount, charged_on: isoDate, note: text(500) }).strict();

/** Every payment due in the coming days, late ones included. */
const AGENDA_DAYS = Object.freeze([30, 60, 90, 180]);
const agendaQuery = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }).passthrough();

/**
 * The accounts loans are booked on, by role (settings finance.accounts). A
 * HEADING adds up its lenders, each with an account of its own under it; a COST
 * account takes the entries itself. `starts`: how its code may begin.
 */
const OWED = Object.freeze(["16", "17", "18", "45", "46", "47", "56"]);
const LENT_TO = Object.freeze(["26", "27", "45", "46", "47"]);
const ACCOUNT_ROLES = Object.freeze({
  loan: { sort: "HEADING", starts: OWED, en: "Bank Loans", fr: "Emprunts bancaires" },
  loan_short: { sort: "HEADING", starts: OWED, en: "Short Bank Credits", fr: "Crédits bancaires à court terme" },
  loan_discount: { sort: "HEADING", starts: OWED, en: "Discounted Bills", fr: "Effets escomptés" },
  lease: { sort: "HEADING", starts: OWED, en: "Leases", fr: "Crédit-bail" },
  loan_director: { sort: "HEADING", starts: OWED, en: "Loans From Directors and Shareholders", fr: "Prêts des dirigeants et associés" },
  loan_group: { sort: "HEADING", starts: OWED, en: "Companies of the Group", fr: "Sociétés du groupe" },
  loan_other: { sort: "HEADING", starts: OWED, en: "Savings Groups and Other Lenders", fr: "Tontines et autres prêteurs" },
  loan_given: { sort: "HEADING", starts: LENT_TO, en: "Loans Granted", fr: "Prêts accordés" },
  loan_interest: { sort: "COST", starts: Object.freeze(["6"]), en: "Interest on Loans", fr: "Intérêts des emprunts" },
  lease_interest: { sort: "COST", starts: Object.freeze(["6"]), en: "Interest in Lease Payments", fr: "Intérêts des loyers de crédit-bail" },
  discount_interest: { sort: "COST", starts: Object.freeze(["6"]), en: "Interest on Discounted Bills", fr: "Intérêts d’escompte" },
  bank_charges: { sort: "COST", starts: Object.freeze(["6"]), en: "Loan Fees and Bank Charges", fr: "Frais de crédit et frais bancaires" },
  loan_income: { sort: "COST", starts: Object.freeze(["7"]), en: "Interest We Receive", fr: "Intérêts reçus" },
});
const code = z.string().trim().min(1).max(20);
const accountsChosen = z.object(Object.fromEntries(Object.keys(ACCOUNT_ROLES).map((r) => [r, code]))).partial().strict()
  .refine((a) => Object.keys(a).length > 0, "Choose at least one account.");

const listQuery = z.object({
  view: z.enum(Object.keys(VIEWS)).optional(),
  status: z.enum(STATUSES).optional(),
  direction: z.enum(loan.DIRECTIONS).optional(),
  facility: z.enum(Object.keys(loan.FACILITIES)).optional(),
  dossier_id: uuid.optional(),
  party_id: uuid.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
}).passthrough();

/**
 * How a form starts for a kind of credit: a bank counts days on 360 for the
 * credits of a few months and by month for the others, and takes its
 * instalments itself; a private loan is per month, repaid when it suits.
 */
function startingTerms({ direction = "BORROWED", facility: key }) {
  const f = loan.facility(key);
  const bank = f.bank && direction === "BORROWED";
  const noInterest = f.takes === "GUARANTEE";
  return {
    interest_method: noInterest ? "NONE" : f.takes === "DISCOUNT" ? "UPFRONT" : "SIMPLE",
    rate_period: bank ? "YEAR" : "MONTH",
    day_basis: f.days ? "360" : "MONTH",
    plan: f.plan,
    payment_every: "MONTH",
    bank_debits: bank && !["GUARANTEE", "OVERDRAFT", "LINE"].includes(f.takes),
  };
}

/** Whether interest follows a repayment table (a bank's) or what is still owed that day (everyone else's). */
const interestOn = (l, partyKind) => ((loan.facility(l.facility).bank && l.direction !== "LENT" && partyKind === "BANK" && l.plan !== "FREE") || (l.lines || []).length ? "TABLE" : "BALANCE");

exports.STATUSES = STATUSES;
exports.TRANSITIONS = TRANSITIONS;
exports.canMove = canMove;
exports.VIEWS = VIEWS;
exports.ORIGINS = ORIGINS;
exports.FEE_KINDS = FEE_KINDS;
exports.FEE_BASES = FEE_BASES;
exports.FEE_TAKEN = FEE_TAKEN;
exports.FEE_EVERY = FEE_EVERY;
exports.TIMINGS = TIMINGS;
exports.DEFAULT_REMINDERS = DEFAULT_REMINDERS;
exports.termsOf = termsOf;
exports.figures = figures;
exports.problems = problems;
exports.startingTerms = startingTerms;
exports.interestOn = interestOn;
exports.isMoney = isMoney;
exports.party = party;
exports.partyUpdate = partyUpdate;
exports.create = create;
exports.details = details;
exports.reason = reason;
exports.receive = receive;
exports.close = close;
exports.filesProblem = filesProblem;
exports.table = table;
exports.files = files;
exports.reminders = reminders;
exports.rateChange = rateChange;
exports.repay = repay;
exports.aiRepay = aiRepay;
exports.askFee = askFee;
exports.repaymentReceived = repaymentReceived;
exports.bankTook = bankTook;
exports.charge = charge;
exports.listQuery = listQuery;
exports.AGENDA_DAYS = AGENDA_DAYS;
exports.agendaQuery = agendaQuery;
exports.ACCOUNT_ROLES = ACCOUNT_ROLES;
exports.accountsChosen = accountsChosen;
