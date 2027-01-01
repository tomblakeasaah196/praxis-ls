/**
 * A record in the words a person knows it by, in the reader's language.
 *
 * The server names a numbered record by its number ("SLAS-CST-2026-0004") and
 * one that has no number yet by what it is for, in English ("Draft costing for
 * Probe SARL"): workspace.repo REF_NUMBER. A transit order and a delivery note go
 * by their file, "Delivery note for SLAS-OPS-2026-0001, 2 containers", a purchase
 * order by its supplier, and a purchase request by who asked and what for.
 */
import { loan, orderWithoutRequest } from "@praxis/shared";
import { dateFmt, money } from "./format";
import { screenLang, tn, tr, trc, tv } from "./i18n";

// @french:keep the first of each pair is what the server wrote, looked for and never shown
const NAMED: [string, string][] = [
  ["Draft quotation for ", "Draft quotation for {{who}}"],
  ["Draft costing for ", "Draft costing for {{who}}"],
  ["Transit order for ", "Transit order for {{file}}"],
  ["Delivery note for ", "Delivery note for {{file}}"],
  ["Purchase order for ", "Purchase order for {{who}}"],
  ["Purchase request by ", "Purchase request by {{who}}"],
  ["Draft invoice for ", "Draft invoice for {{who}}"],
  ["Draft credit note for ", "Draft credit note for {{who}}"],
  ["Draft supplier invoice from ", "Draft supplier invoice from {{who}}"],
  ["Budget reconciliation of ", "Budget reconciliation of {{who}}"],
  ["Payment request for ", "Payment request for {{who}}"],
];
const namedBy = (label: string) => NAMED.find(([start]) => label.startsWith(start));

/** Does the label already say what the record is? "Costing Draft costing for…" says it twice. */
export const saysItsKind = (label: string) => label.startsWith("Draft ") || !!namedBy(label) || !!namedBy(`${label} for `) || !!namedBy(`${label} by `);

export function recordLabel(label: string): string {
  const named = namedBy(label);
  if (!named) return tr(label);
  const what = containerWords(label.slice(named[0].length));
  return tv(named[1], { who: what, file: what });
}

/** "SLS-2027-0012, 2 containers", as the server names a note that has no number yet, in the reader's language. */
export const containerWords = (text: string): string =>
  text.replace(/, (\d+) containers?$/, (_, n: string) => `, ${tn(Number(n), "{{n}} container", "{{n}} containers")}`);

const WITHOUT_NUMBER = {
  costing: "Draft costing",
  cash_request: "Payment request",
  purchase_order: "Purchase order",
  invoice: "Draft invoice",
  credit_note: "Draft credit note",
};

/**
 * A paper by its number, or in words until its approval gives it one (D1,
 * 31/12/2026): "Draft costing for Probe SARL", as its alerts say it. `who` is
 * whom or which file it is for.
 */
export const paperName = (kind: keyof typeof WITHOUT_NUMBER, number?: string | null, who?: string | null): string =>
  number || recordLabel(who ? `${WITHOUT_NUMBER[kind]} for ${who}` : WITHOUT_NUMBER[kind]);
export const costingName = (number?: string | null, who?: string | null): string => paperName("costing", number, who);

/** The papers approved under their own name, where that name is not how a person says it. */
// @prose:keep the start of a line, before a number and a name
const PAPER_KIND: Record<string, string> = {
  proforma_advance: "Advance receipt",
  goods_received: "Goods received note",
  grn: "Warehouse receipt",
  bank_authorisation: "Bank letter",
  dunning_letter: "Payment reminder",
  cycle_count_sheet: "Stock count",
};

/** What a reference points at: "transit_order:7a…" is "Transit order". A costing
 *  here is the sheet, not the module it is made in. */
export function recordKind(ref?: string | null): string {
  const kind = String(ref || "").split(":")[0];
  if (PAPER_KIND[kind]) return tr(PAPER_KIND[kind]);
  const type = kind.replace(/[._]+/g, " ").trim();
  if (!type) return "";
  // "hr_sanction" is an "HR sanction": a short form keeps its capitals.
  const words = capital(type);
  const said = trc(words, "sheet");
  // The kinds only the bell names are in small letters, in the middle of its sentences.
  return (said === words && screenLang() === "fr" ? capital(trc(words, "record")) : said).replace(/^(Hr|Ai)(?= )/, (short) => short.toUpperCase());
}

/** The approval a record is waiting in, for one with no name of its own: "Sanction approval" is a name Praxis gives,
 *  in small letters in the bell's sentences, and one a company typed stays as it is. */
export const approvalName = (name?: string | null): string => (name ? capital(trc(name, "record")) : "");

/** A money record waiting for approval, as the server read it: src/modules/workflow/approval-facts.js. */
export type RecordFacts = {
  kind?: string;
  number?: string;
  who?: string;
  /** The operations file it is for: "SLAS-OPS-2026-0001". For a costing made before there is one, its quote request. */
  file?: string;
  amount?: string | number;
  currency?: string;
  on?: string;
  until?: string;
  /** The day a payment request has to be paid by. */
  due?: string;
  from?: string;
  to?: string;
  /** The purchase request an order comes from, or why it has none (order-without-request.js). */
  request?: string;
  no_request?: string;
  no_request_note?: string;
  /** Why an invoice differs from the quotation the client accepted, as its author wrote it. */
  off_quotation?: string;
};

/** The three papers kept as invoices. An invoice for approval is "Invoice", as its screen says. */
// @prose:keep the start of a line, before a number and a name, worded as recordKind words every other kind
const INVOICE_KIND: Record<string, string> = { CREDIT_NOTE: "Credit note", PROFORMA: "Proforma invoice" };
/** Kept under a name that alone does not say of what. */
// @prose:keep the start of a line, as above
const FULL_KIND: Record<string, string> = { reconciliation: "Bank reconciliation", debt_repayment: "Loan repayment" };
/** What waits on a loan that runs (debt_change): one or the other, never "Debt change". */
// @prose:keep the start of a line, as above
const LOAN_CHANGE: Record<string, string> = { PENALTY: "Penalty on a loan", RATE: "New rate on a loan" };

/** A loan is named by its kind of credit ("Customs duty advance"), so the reader knows which one waits. */
function creditKind(type: string, kind?: string): string {
  if (type !== "debt_engagement" || !kind) return "";
  const said = loan.facility(kind);
  return screenLang() === "fr" ? said.fr : said.en.charAt(0) + said.en.slice(1).toLowerCase();
}

/** What an order comes from, said to whoever approves it: ", PR-2026-0004", or why nobody approved the need first. */
function orderOrigin({ request, no_request: reason, no_request_note: note }: RecordFacts): string {
  if (request) return `, ${request}`;
  const said = orderWithoutRequest.said(reason, note, screenLang());
  return said ? `, ${tv("no request: {{reason}}", { reason: said })}` : "";
}

/**
 * What a money record is called while it waits (INV-05): what it is, its number
 * once it has one, whose it is, then how much and of what day. An invoice is
 * numbered only after its approval, so the client is what tells two apart.
 *
 * `amountShown` is the figure in francs the row already prints beside it: the
 * amount is said again only when that is another figure, or none.
 *
 * `label` is the name the server gave the record (workspace.repo REF_NUMBER). One
 * that says what it is and for whom ("Draft costing for Probe SARL") is the title
 * as it stands, so a record has one name everywhere; a bare number is not. The
 * file follows the client, unless that name already says it (E2E-102).
 */
export function recordLine(
  ref: string | null | undefined,
  facts: RecordFacts,
  amountShown?: string | number | null,
  label?: string | null,
): { title: string; amount: string; day: string } {
  const type = String(ref || "").split(":")[0];
  const named = INVOICE_KIND[facts.kind || ""] || FULL_KIND[type] || (type === "debt_change" ? LOAN_CHANGE[facts.kind || ""] : undefined);
  const what = [creditKind(type, facts.kind) || (named ? tr(named) : recordKind(ref)), facts.number].filter(Boolean).join(" ");
  const who = facts.who || [facts.from, facts.to].filter(Boolean).join(" → ");
  const beside = amountShown !== null && amountShown !== undefined && amountShown !== "";
  const said = beside && (facts.currency || "XAF") === "XAF" && Number(amountShown) === Number(facts.amount);
  const given = label && saysItsKind(label) ? recordLabel(label) : "";
  const name = given || [what, who].filter(Boolean).join(" · ");
  const file = facts.file && !name.includes(facts.file) ? `${given || who ? ", " : " · "}${facts.file}` : "";
  const [on, until, due] = [facts.on, facts.until, facts.due].map((d) => (d ? dateFmt(d) : ""));
  return {
    title: name + file + orderOrigin(facts),
    amount: facts.amount === undefined || said ? "" : money(facts.amount, facts.currency),
    day: on && until && on !== until ? tv("{{from}} to {{to}}", { from: on, to: until }) : on || until || (due && tv("Due {{date}}", { date: due })),
  };
}

/** Whose it is and for which file, for a row that already has a title of its own: "Probe SARL, SLAS-OPS-2026-0001". */
export const whoseRecord = (facts?: RecordFacts | null) => [facts?.who, facts?.file].filter(Boolean).join(", ");

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** The document behind a ledger entry: "treasury_transfer:TR-0002" is "Treasury transfer TR-0002". An id names
 *  nothing to a person, so then only the kind is said. A number that came without its kind is shown as it is, and a
 *  bank line with no reference of its own is its statement's (reconciliation.service.js writes "STMT-" and an id). */
export function sourceDocument(ref?: string | null): string {
  const text = String(ref || "");
  if (/^STMT-/.test(text) && ID.test(text.slice(5))) return trc("Bank statement", "state");
  if (!/^[a-z_]+:./.test(text)) return text;
  const number = text.slice(text.indexOf(":") + 1);
  return ID.test(number) ? recordKind(text) : `${recordKind(text)} ${number}`;
}
