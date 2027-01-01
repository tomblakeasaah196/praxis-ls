/** What the Supporting Bills of an invoice call each thing (BIL-05). */
import type { Tone } from "@/components/ui/pill";
import { money } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import type { BillFileState, ChargeState, InvoicePackage, PackageBlocker, PackageStage } from "@/lib/invoice-package-api";

/** A tab of the invoice's own page. */
export const supportingBillsPath = (invoiceId: string) => `/billing/invoices/${invoiceId}?tab=bills`;

/** Where a charge stands on the page, for what is missing to lead to it. */
export const chargeAnchor = (id: string) => `charge-${id}`;

export const chargeName = (c: { label?: string | null; label_en?: string | null; label_fr?: string | null }) =>
  localName(c.label_en, c.label_fr) || c.label || tr("Charge");

/** An invoice's own name: its number, or that it is a draft. */
export const invoiceName = (inv: InvoicePackage["invoice"]) => (inv.doc_number ? tv("Invoice {{number}}", { number: inv.doc_number }) : tr("Draft Invoice"));

const STAGE: Record<PackageStage, { tone: Tone; word: () => string }> = {
  DRAFT: { tone: "mute", word: () => tr("Being Prepared") },
  WITH_INVOICE: { tone: "blue", word: () => tr("Waiting for Approval") },
  TO_APPROVE: { tone: "warn", word: () => tr("Needs Approval") },
  PENDING: { tone: "blue", word: () => tr("Waiting for Approval") },
  REJECTED: { tone: "bad", word: () => tr("Sent Back") },
  APPROVED: { tone: "ok", word: () => tr("Approved") },
  CLOSED: { tone: "mute", word: () => tr("Invoice Cancelled") },
};
export const stageTone = (s: PackageStage) => STAGE[s].tone;
export const stageWord = (s: PackageStage) => STAGE[s].word();

const CHARGE: Record<ChargeState, { tone: Tone; word: () => string }> = {
  MATCHED: { tone: "ok", word: () => tr("Matches") },
  MISMATCH: { tone: "bad", word: () => tr("Does Not Match") },
  AMOUNT_MISSING: { tone: "warn", word: () => tr("Amount Missing") },
  NO_BILL: { tone: "bad", word: () => tr("No Bill") },
  EXPLAINED: { tone: "blue", word: () => tr("Explained") },
  NOT_NEEDED: { tone: "mute", word: () => tr("No Bill Needed") },
};
export const chargeTone = (s: ChargeState) => CHARGE[s].tone;
export const chargeWord = (s: ChargeState) => CHARGE[s].word();

/** Why a ticked document cannot go in the package, and what to do about it. */
export function fileProblem(state: BillFileState | string | null | undefined): string | null {
  switch (state) {
    case "MISSING":
      return tr("Its file is missing from the library. Untick it and upload the bill again.");
    case "REMOVED":
      return tr("It was removed from the library. Untick it, or upload the bill again.");
    case "UNREADABLE":
      return tr("This file is damaged and cannot be opened. Untick it and upload another copy.");
    case "PROTECTED":
      return tr("This PDF is protected by a password. Untick it and upload a copy without the password.");
    case "UNSUPPORTED":
      return tr("This kind of file cannot be turned into pages. Untick it and upload a PDF or a photo.");
    default:
      return null;
  }
}

/** What stops the invoice, and what to do when it is a file. */
export function blockerText(b: PackageBlocker): string {
  if ("doc_id" in b) return [tv("{{file}} cannot go in the package.", { file: b.file_name || tr("A document") }), fileProblem(b.code.slice(5))].filter(Boolean).join(" ");
  const name = chargeName(b);
  if (b.code === "NO_BILL") return tv("{{charge}} has no bill.", { charge: name });
  if (b.code === "AMOUNT_MISSING") return tv("{{charge}} has a bill with no amount.", { charge: name });
  return tv("{{charge}}: bills of {{covered}} for {{billed}} invoiced.", { charge: name, covered: money(b.covered ?? 0, "XAF"), billed: money(b.billed, "XAF") });
}
