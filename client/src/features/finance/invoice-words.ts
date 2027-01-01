/** How an invoice and a credit note are called and where each stands, on its list and its own page. */
import type { Tone } from "@/components/ui/pill";
import type * as fin from "@/lib/finance-api";
import { tr, trc, tv } from "@/lib/i18n";
import { statusWords } from "@/lib/status-words";

export const INVOICES_PATH = "/billing/invoices";
export const CREDIT_NOTES_PATH = "/billing/credit-notes";

type Named = Pick<fin.InvoiceRow, "doc_number" | "client_name" | "dossier_ref">;
/** Its number, given when it is posted; until then, the file or the client it bills. */
export function invoiceTitle(i: Named): string {
  const of = i.dossier_ref || i.client_name;
  return i.doc_number || (of ? tv("Invoice for {{name}}", { name: of }) : tr("Draft Invoice"));
}
/** The same for a credit note: until it has a number, the invoice it takes from. */
export function creditNoteTitle(n: Pick<fin.CreditNote, "doc_number" | "original_number" | "client_name">): string {
  const of = n.original_number || n.client_name;
  return n.doc_number || (of ? tv("Credit Note for {{name}}", { name: of }) : tr("Draft Credit Note"));
}

export const isWaiting = (status: string) => /^SUBMITTED/.test(status);

const TONE = (status: string): Tone => (status === "DRAFT" ? "mute" : isWaiting(status) ? "blue" : /LOCKED|PAID|ISSUED/.test(status) ? "ok" : "bad");
export const paperPill = (status: string): { tone: Tone; word: string } => ({ tone: TONE(status), word: statusWords(status) });

/** `owed` is said once it is posted: at zero it is settled, by the client's money or by credit notes. */
export function invoicePill(i: Pick<fin.InvoiceRow, "status" | "owed" | "credited" | "total_ttc">): { tone: Tone; word: string } {
  if (i.owed === null || i.owed === undefined || Number(i.owed) > 0) return paperPill(i.status);
  const byCredit = Number(i.credited) > 0 && Number(i.credited) >= Number(i.total_ttc);
  return { tone: "ok", word: byCredit ? trc("Credited", "invoice") : trc("Paid", "invoice") };
}
