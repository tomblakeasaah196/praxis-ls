/** Which invoices bill something already, in the reader's words (E2E-117). */
import type { BilledAgain, BilledOn } from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tv } from "@/lib/i18n";

/** A file billed in many parts has many: the first ones are named, and the others counted. */
const NAMED = 3;

/** An invoice's number, or its day until it has one. */
const paperName = ({ doc_number: number, status, day }: BilledOn): string =>
  number || (status === "DRAFT" ? tv("a draft of {{date}}", { date: dateFmt(day) }) : tv("an invoice of {{date}} waiting for approval", { date: dateFmt(day) }));

export function papersNamed(on: BilledOn[]): string {
  const names = on.slice(0, NAMED).map(paperName).join(", ");
  return on.length > NAMED ? tv("{{names}} and {{n}} more", { names, n: on.length - NAMED }) : names;
}

/** What stops an invoice from being submitted, and the two ways on. */
export const billedAgainText = ({ label, quoted, billed, on }: BilledAgain): string =>
  tv("“{{line}}” is already billed on {{papers}}: {{amount}} of the {{quoted}} quoted. Remove it, or save the draft with a reason.", {
    line: label, papers: papersNamed(on), amount: money(billed), quoted: money(quoted),
  });
