/** How a payment received is called, how it reached us and where it stands, on its list and its own page. */
import type { Tone } from "@/components/ui/pill";
import type * as fin from "@/lib/finance-api";
import { labelOf } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { statusWords } from "@/lib/status-words";

/** Its own page, `/billing/receipts/<id>`. The list is the Ageing view of Invoices. */
export const RECEIPTS_PATH = "/billing/receipts";
export const RECEIPTS_LIST = "/billing/invoices?view=ageing";

export const RECEIPT_METHODS = ["BANK", "CASH", "MOBILE_MONEY", "CHEQUE"];
/** How a payment reached us, as a person says it. */
const METHOD_NAME: Record<string, string> = {
  BANK: "Bank Transfer",
  CASH: "Cash",
  MOBILE_MONEY: "Mobile Money",
  CHEQUE: "Cheque",
};
export const methodName = (m?: string | null) => labelOf(METHOD_NAME, String(m || "").toUpperCase());

/** Its number, given when it is posted; until then, who paid. */
export const receiptTitle = (r: Pick<fin.Receipt, "doc_number" | "client_name">): string =>
  r.doc_number || (r.client_name ? tv("Receipt from {{name}}", { name: r.client_name }) : tr("Draft Receipt"));

const TONES: Record<string, Tone> = { DRAFT: "mute", POSTED_LOCKED: "ok", REVERSED: "bad" };
export const receiptPill = (status: string): { tone: Tone; word: string } => ({ tone: TONES[status] || "mute", word: statusWords(status) });
