/** Billing › Invoices › By File (BIL-01): what each operations file was quoted, billed, received and has left to pay. */
import type { FilesShown } from "@shared";

export const BY_FILE_PATH = "/final-invoices/by-file";
export type { FilesShown };

/** In francs, VAT included. A row adds up: billed less received is left to pay less paid ahead. */
type Figures = {
  /** Its posted invoices, less the credit notes. */
  billed: number;
  /** Its deposits, and the payments put on its invoices. */
  received: number;
  left_to_pay: number;
  /** What no invoice has used: a deposit not taken off yet, or an invoice credited after it was paid. */
  paid_ahead: number;
};

export type FileBilling = Figures & {
  dossier_id: string;
  dossier_ref: string | null;
  client_name: string | null;
  invoices: number;
  /** What the client accepted. Null with no accepted quotation, or with one in a currency nobody fixed a rate for. */
  quoted: number | null;
  quotations: { quotation_id: string; doc_number: string | null; currency: string; total_ttc: number }[];
};

export type FileBillingTotals = Figures & { files: number };
