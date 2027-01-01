/**
 * A recorded cost in words: what it paid for, what recorded it, and the paper it
 * comes from. A file's list of costs and the reconciliation's tray both say it
 * this way, so one cost reads the same on both.
 */
import { localName, tr, tv } from "@/lib/i18n";
import { lineName, readerName } from "@/lib/dict-label";
import { money } from "@/lib/format";
import type { CostOrigin, NotInBooks, ReconDocument, ReconLine, ReconUnderBooks } from "@/lib/costing-api";

/** The kinds the server writes by itself. Anything else was typed by a person
 *  and is shown as typed. */
const RECORDED_BY = new Map<string, string>([
  ["procurement", "Supplier Invoice"],
  ["procurement_reversal", "Supplier Invoice Reversed"],
  ["reconciliation", "Budget Reconciliation"],
  ["reconciliation_reversal", "Budget Reconciliation Reopened"],
  ["financing", "Loan Interest and Fees"],
  ["financing_reversal", "Loan Interest and Fees Taken Back"],
  ["fuel", "Fuel"],
  ["handling", "Warehouse Handling"],
  ["maintenance", "Vehicle Maintenance"],
  ["driver_labour", "Driver Labour"],
]);

/** What recorded the cost. Empty when it is a person's sheet with no words. */
export function recordedBy(cost: CostOrigin): string {
  const words = RECORDED_BY.get(String(cost.category ?? ""));
  return words ? tr(words) : cost.category || "";
}

/** What the money paid for: its charge, else what recorded it. */
export const costName = (cost: CostOrigin): string =>
  readerName(cost.item_label_en, cost.item_label_fr) || recordedBy(cost) || tr("Cost");

/** The paper behind it: the supplier's invoice and the supplier, else the number
 *  a person typed with the cost. */
export const costPaper = (cost: CostOrigin): string =>
  cost.supplier_invoice_id
    ? [cost.bill_number, cost.supplier_name].filter(Boolean).join(" · ")
    : cost.document_ref || "";

/** A budget line as a list of them needs it: two lines of one charge differ only
 *  by the container they are for. */
export const budgetLineName = (line: Parameters<typeof lineName>[0] & Pick<ReconLine, "container_type_en" | "container_type_fr" | "container_type_code">): string =>
  [lineName(line), localName(line.container_type_en, line.container_type_fr) || line.container_type_code]
    .filter(Boolean)
    .join(" · ");

/** The four words of Cost Tracking in a sentence, for the ⓘ beside its title. */
export const moneyWords = () =>
  tr("Budget is the approved costing, with the suppliers' VAT. Paid Out is the cash given on payment requests. Spent is what receipts and suppliers' invoices say. Left is the budget less what was paid out.");

/** What was spent and no entry carries, said with its reason; empty when there is none. */
export const notInBooks = ({ spent_above_cash: above = 0, spent_unpaid: unpaid = 0 }: NotInBooks, currency: string) => ({
  above: above > 0 ? tv("{{amount}} spent above the cash given, paid by the officer.", { amount: money(above, currency) }) : "",
  unpaid: unpaid > 0 ? tv("{{amount}} does not go into the books: no payment request covers it.", { amount: money(unpaid, currency) }) : "",
});

/** A proof on a line, called what the statement calls it. */
export const proofName = (d: ReconDocument) =>
  localName(d.name?.en, d.name?.fr) || d.note || d.original_name || tr("Supporting document");

/** A sheet that accounts for less than the books hold, with the two figures, and the two ways out there are. Word for word the server's: one French for both. */
export const underBooks = (u: ReconUnderBooks, currency: string) =>
  tv("{{justified}} of payment request {{ref}} is already justified in the books, and this sheet now accounts for {{accounted}} of it.", {
    justified: money(u.justified, currency), ref: u.cash_request_ref ?? "", accounted: money(u.accounted, currency),
  });
export const waysOut = (u: ReconUnderBooks, currency: string) =>
  `${tr("What is in the books cannot be taken back here.")} ${tv("If the {{amount}} missing was spent on another line, add it there.", { amount: money(u.missing, currency) })} ${tr("If it came back in cash, put the amount back on its line and hand the cash to Finance: it goes into the books with the next cash count of the till.")}`;
