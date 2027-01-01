/** How a transfer is called and where it stands, on its list and its own page. */
import type { Tone } from "@/components/ui/pill";
import { tr, tv } from "@/lib/i18n";
import type { TransferStatus, TreasuryTransfer } from "@/lib/treasury-transfers-api";

export const TRANSFERS_PATH = "/treasury/transfers";

const WORDS: Record<TransferStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Waiting Approval",
  APPROVED: "Approved",
  IN_TRANSIT: "In Transit",
  RECEIVED: "Received",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
const TONES: Record<TransferStatus, Tone> = {
  DRAFT: "mute",
  SUBMITTED: "warn",
  APPROVED: "blue",
  IN_TRANSIT: "blue",
  RECEIVED: "ok",
  REJECTED: "bad",
  CANCELLED: "mute",
};
export const transferPill = (s: TransferStatus): { tone: Tone; word: string } => ({ tone: TONES[s] || "mute", word: tr(WORDS[s] || "Draft") });

type Ends = Pick<TreasuryTransfer, "source_label" | "target_label">;
/** "Main bank → Head-office cash box". */
export const transferRoute = (t: Ends) => `${t.source_label} → ${t.target_label}`;

/** Its number, given when it is approved (D1); until then, its two accounts. */
export const transferTitle = (t: Ends & Pick<TreasuryTransfer, "doc_number">): string =>
  t.doc_number || tv("Transfer from {{from}} to {{to}}", { from: t.source_label, to: t.target_label });
