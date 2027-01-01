/**
 * Deposit invoices (BIL-01): the paper that asks a client for a deposit on one
 * operations file, and the one every deposit is paid on. The money itself is
 * recorded with `payAdvance` (lib/finance-api), by Finance alone.
 */
import { tenant } from "@/lib/api-client";
import type { DepositAsked, quotation } from "@shared";

export type DepositInvoiceStatus = "UNPAID" | "PART_PAID" | "PAID" | "CANCELLED";

/** One line of the register. An ADVANCE is a deposit recorded before there were deposit invoices. */
export type DepositRow = {
  kind: "DEPOSIT_INVOICE" | "ADVANCE";
  id: string;
  doc_number: string | null;
  client_id: string | null;
  client_name: string | null;
  dossier_id: string | null;
  dossier_ref: string | null;
  quotation_id: string | null;
  /** All in francs. */
  amount: number;
  received: number;
  /** What final invoices took off already. */
  applied: number;
  /** What was given back to the client. */
  refunded: number;
  /** What the next invoice can still deduct. */
  left_to_deduct: number;
  /** What a refund asked for, and not paid yet, keeps: no invoice takes it. */
  kept_for_refund: number;
  /** Each deposit on it that can still be given back, with what is left of it. */
  refundable: { advance_id: string; number: string | null; left: number }[];
  vat_amount: number;
  issued_on: string | null;
  received_on: string | null;
  advance_ids: string[];
  status: DepositInvoiceStatus;
  cancel_reason: string | null;
};

export type DepositInvoice = {
  deposit_invoice_id: string;
  doc_number: string;
  entity_id: string;
  client_id: string;
  client_name: string | null;
  dossier_id: string;
  dossier_ref: string | null;
  amount: number;
  received: number;
  status: DepositInvoiceStatus;
  payments: { advance_id: string; number: string | null; received_on: string; amount: number }[];
};

/** What an amount would pay for on its file, or null when no accepted quotation says it. */
export type DepositShare = {
  /** The company counts VAT on its deposits. */
  counted: boolean;
  disbursement: number;
  /** Its VAT included. */
  service: number;
  vat: number;
  /** More than the file's quotation. */
  beyond: number;
};

export type DepositTotals = { unpaid_count: number; unpaid_amount: number; held_amount: number; kept_amount: number };

/** An accepted quotation, as Billing lists its pro forma. */
export type ProFormaRow = {
  quotation_id: string;
  doc_number: string | null;
  client_name: string | null;
  dossier_id: string | null;
  dossier_ref: string | null;
  currency: string;
  total_ttc: number;
  answered_at: string | null;
  deposit_asked: DepositAsked;
  /** Where its deposit stands, over every deposit invoice made on it. */
  deposit_state?: ProFormaDeposit;
  deposit_invoices: { deposit_invoice_id: string; doc_number: string; amount: number }[];
};
export type ProFormaDeposit = (typeof quotation.PRO_FORMA_DEPOSITS)[number];

export const DEPOSITS_PATH = "/deposit-invoices";
export const PRO_FORMAS_PATH = "/quotations/pro-formas";

/** A row of the register, with the money that came on it. */
export type DepositStanding = DepositRow & { payments: DepositInvoice["payments"] };

/** Where a deposit stands, by its deposit invoice or by the receipt of a payment on it. */
export const getDeposit = (id: string) => tenant<DepositStanding>(`${DEPOSITS_PATH}/${id}/standing`);

export const getDepositInvoice = (id: string) => tenant<DepositInvoice>(`${DEPOSITS_PATH}/${id}`);

export const issueDepositInvoice = (body: { dossier_id: string; quotation_id?: string | null; entity_id?: string | null; amount: number; disbursement_part?: number; issued_on: string }) =>
  tenant<DepositInvoice>(DEPOSITS_PATH, { method: "POST", body });

export const cancelDepositInvoice = (id: string, reason: string) =>
  tenant<DepositInvoice>(`${DEPOSITS_PATH}/${id}/cancel`, { method: "POST", body: { reason } });

export const depositInvoiceHref = (id: string) => `/documents/DEPOSIT_INVOICE/${encodeURIComponent(id)}`;
export const depositReceiptHref = (id: string) => `/documents/PROFORMA_ADVANCE/${encodeURIComponent(id)}`;
export const proFormaHref = (quotationId: string) => `/documents/PRO_FORMA/${encodeURIComponent(quotationId)}`;

/** Where a deposit opens: its deposit invoice, or the receipt of one recorded before there were any. */
export const depositHref = (r: Pick<DepositRow, "kind" | "id">) => (r.kind === "DEPOSIT_INVOICE" ? depositInvoiceHref(r.id) : depositReceiptHref(r.id));

/** What is still to come on one. */
export const leftToReceive = (r: { amount: number; received: number }) => Math.max(0, r.amount - r.received);
export const isOpen = (r: { status: DepositInvoiceStatus }) => r.status === "UNPAID" || r.status === "PART_PAID";

/** Where the window was opened from: what is known already is not asked again. */
export type DepositStart = {
  dossierId?: string | null;
  quotationId?: string | null;
  /** What the pro forma asks for, in the currency it is written in. */
  asked?: { amount: number; currency: string } | null;
};

/** From an accepted quotation: its file, and what its pro forma asks for. */
export const startFrom = (q: { quotation_id: string; dossier_id?: string | null; currency: string; deposit_asked?: DepositAsked | null }): DepositStart => {
  const amount = q.deposit_asked?.amount;
  return { quotationId: q.quotation_id, dossierId: q.dossier_id, asked: amount ? { amount, currency: q.currency } : null };
};
