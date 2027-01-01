/**
 * Procurement API helpers — purchase requests, purchase orders, goods received
 * (GRN), supplier invoices. Routes mirror src/modules/procurement/*.
 */
import type { deliveryProof } from "@shared";
import type { Refusal } from "@/components/refusal-callout";
import { tenant } from "./api-client";
import type { PendingApproval } from "./approval-state";
import type { PaperApproval } from "./document-api";
import type { SigningProof } from "./signing-proof";

/* ── Purchase requests(/purchase-requests) ── */
// `scope_id` is the department reference (0490); `department` is the display
// snapshot stored beside it, which is what documents print.
export type PurchaseRequest = {
  pr_id: string;
  ref?: string | null;
  scope_id?: string | null;
  department?: string | null;
  justification?: string | null;
  status: string;
  created_at?: string;
  /** Who asked for it, and what its lines come to. */
  asked_by?: string | null;
  total?: number | string | null;
  /** The purchase orders made from it, and how much of it they cover (BIL-13). */
  orders?: { po_id: string; ref: string | null; status: string }[];
  order_state?: CoverState;
  /** Refused, and not sent again yet: it is a draft to correct. */
  sent_back?: boolean;
};
/** One request as its own page reads it. */
export type PurchaseRequestRecord = PurchaseRequest & {
  lines: { dictionary_item_id: string | null; label: string | null; qty: number; unit_price: number; ordered: number; to_order: number }[];
  /** Why it came back, until it is sent again. */
  refusal: Refusal | null;
  /** The answer it waits for, and whether it is this reader's. */
  approval: PendingApproval | null;
};
/** How much of one paper another covers: what was ordered of a request, what arrived of an order. */
export type CoverState = "NONE" | "PART" | "ALL";
export type PurchaseRequestInput = {
  requested_by?: string;
  scope_id?: string | null;
  department?: string;
  justification?: string;
  lines?: {
    dictionary_item_id: string;
    label?: string;
    qty?: number;
    unit_price?: number;
  }[];
};
export const createPurchaseRequest = (body: PurchaseRequestInput) =>
  tenant<PurchaseRequest>("/purchase-requests", { method: "POST", body });
/** Write a draft again, before it is sent or after it came back. The lines given replace the ones it had. */
export const updatePurchaseRequest = (id: string, body: Omit<PurchaseRequestInput, "requested_by">) =>
  tenant<PurchaseRequest>(`/purchase-requests/${id}`, { method: "PATCH", body });
export const getPurchaseRequest = (id: string) => tenant<PurchaseRequestRecord>(`/purchase-requests/${id}`);
/** The longest reason a refusal keeps (purchase_request.validator.js). */
export const REQUEST_REASON_MAX = 500;
/** DRAFT refuses it: it goes back to whoever asked, with the `reason`. Approving signs: `proof` is who is approving, confirmed. */
export const transitionPR = (
  id: string,
  to: "SUBMITTED" | "APPROVED" | "DRAFT" | "ORDERED",
  extra: { entity_id?: string; date?: string; reason?: string; proof?: SigningProof } = {},
) =>
  tenant<PurchaseRequest>(`/purchase-requests/${id}/transition`, {
    method: "POST",
    body: { to, ...extra },
  });

/** An approved request with something left to order, as the order's form reads it. */
export type RequestToOrder = {
  pr_id: string;
  ref: string | null;
  department: string | null;
  justification: string | null;
  asked_on: string | null;
  asked_by: string | null;
  order_state: CoverState;
  lines: { dictionary_item_id: string | null; label: string | null; qty: number; unit_price: number; ordered: number; to_order: number }[];
};
export const requestToOrder = (id: string) => tenant<RequestToOrder>(`/purchase-orders/requests/${id}`);

/*
 * My Workspace › My Requests › Purchase (TRX-70): the person's own purchase
 * requests, with no MOD-62 grant. The server reads whose rows from the
 * session, so none of these takes a user id.
 */
export type MyPurchaseRequest = PurchaseRequest & {
  total?: number | string | null;
  line_count?: number | null;
  lines?: {
    pr_line_id?: string;
    dictionary_item_id: string;
    label?: string | null;
    qty?: number | string | null;
    unit_price?: number | string | null;
  }[];
  refusal?: Refusal | null;
};
export const getMyPurchaseRequest = (id: string) =>
  tenant<MyPurchaseRequest>(`/purchase-requests/mine/${id}`);
export const createMyPurchaseRequest = (body: Omit<PurchaseRequestInput, "requested_by">) =>
  tenant<PurchaseRequest>("/purchase-requests/mine", { method: "POST", body });
export const updateMyPurchaseRequest = (id: string, body: Omit<PurchaseRequestInput, "requested_by">) =>
  tenant<PurchaseRequest>(`/purchase-requests/mine/${id}`, { method: "PATCH", body });
export const submitMyPurchaseRequest = (id: string) =>
  tenant<PurchaseRequest>(`/purchase-requests/mine/${id}/submit`, { method: "POST", body: {} });

/* ── Purchase orders(/purchase-orders) ── */
export type PoItem = {
  dictionary_item_id?: string;
  label?: string;
  qty: number;
  unit_price: number;
};
// The header a PO can carry — the legacy Finance & Treasury payment block,
// withholding and advance (analysis doc §6.1).
export type PurchaseOrder = {
  po_id: string;
  ref?: string | null;
  supplier_id?: string | null;
  /** On the list: the supplier as they are called now. */
  supplier_name?: string | null;
  dossier_id?: string | null;
  entity_id?: string | null;
  expense_category?: string | null;
  total_ttc?: number | null;
  /** On the list: the total in francs at the rate of the order's day. Null when its currency has none. */
  total_ttc_xaf?: number | null;
  total_ht?: number | null;
  total_vat?: number | null;
  net_payable?: number | null;
  amount_paid?: number | null;
  currency?: string | null;
  delivery_on?: string | null;
  due_on?: string | null;
  delivery_location?: string | null;
  payment_means?: string | null;
  pay_days?: number | null;
  air_rate?: number | null;
  adv_paid?: number | null;
  terms?: string | null;
  remarks?: string | null;
  unlock_reason?: string | null;
  bank_block?: BankBlock;
  items?: PoItem[];
  payments?: { payment_id: string; amount: number; paid_on: string; note?: string | null }[];
  /** On the list and on one order, from its payment requests and its bills' (BIL-08). */
  money?: OrderMoney;
  /** What arrived of it, from its receipts (BIL-13). */
  receipt?: OrderReceipt;
  /** The purchase request it comes from, or why it has none. */
  pr_id?: string | null;
  request_ref?: string | null;
  no_request_reason?: string | null;
  no_request_note?: string | null;
  /** Why it was closed with what had arrived. */
  closed_reason?: string | null;
  status: string;
  created_at?: string;
  /* ── On one order, for its page (APP-51) ── */
  /** The supplier as they are called now, and what the order prints is `supplier_name`. */
  supplier?: { supplier_id: string; name: string | null } | null;
  dossier_ref?: string | null;
  /** The company it is issued for: its own once issued, else its file's or its request's. */
  issues_for?: { entity_id: string; name: string | null } | null;
  /** What the order allows next, whoever asks. The reader's grant is asked beside it. */
  allowed_transitions?: OrderMove[];
  allowed_unlock?: OrderUnlock[];
  /** Why it came back, on a draft somebody refused. */
  refusal?: Refusal | null;
  /** Whose answer it waits for. */
  approval?: { approval_task_id: string; on_record: boolean; waits_for: string | null; may_decide: boolean; can_override: boolean } | null;
};
export type OrderMove = "ISSUED_LOCKED" | "APPROVED_LOCKED" | "DRAFT" | "CLOSED" | "CANCELLED";
export type OrderUnlock = "REQUEST_UNLOCK" | "UNLOCK" | "DENY_UNLOCK";
export type OrderMoney = {
  requested: number;
  paid: number;
  /** Still to pay the supplier. */
  left: number;
  /** What a payment request on the order may still ask for. */
  to_request: number;
};
export type OrderReceipt = {
  state: CoverState;
  items: { dictionary_item_id?: string | null; label: string | null; ordered: number; received: number; to_come: number }[];
};
export type BankBlock = {
  bank?: string | null;
  account_number?: string | null;
  account_name?: string | null;
  momo_network?: string | null;
  momo_number?: string | null;
};
export type PurchaseOrderInput = {
  pr_id?: string | null;
  no_request_reason?: string | null;
  no_request_note?: string | null;
  supplier_id?: string;
  dossier_id?: string;
  expense_category?: "OPERATIONS" | "OVERHEAD";
  currency?: string;
  delivery_on?: string;
  delivery_location?: string;
  payment_means?: "BANK" | "CASH" | "MOBILE_MONEY" | "CHEQUE";
  pay_days?: number;
  bank_block?: BankBlock;
  air_rate?: number;
  adv_paid?: number;
  terms?: string;
  remarks?: string;
  items?: PoItem[];
};
export const getPurchaseOrder = (id: string) =>
  tenant<PurchaseOrder & { items?: PoItem[] }>(`/purchase-orders/${id}`);
export const createPurchaseOrder = (body: PurchaseOrderInput) =>
  tenant<PurchaseOrder>("/purchase-orders", { method: "POST", body });
type PoClearable =
  | "supplier_id"
  | "dossier_id"
  | "delivery_on"
  | "delivery_location"
  | "terms"
  | "remarks";
/** An edit: `null` clears one of these, an absent key leaves it alone. */
export type PurchaseOrderPatch = Omit<PurchaseOrderInput, PoClearable> & {
  [K in PoClearable]?: PurchaseOrderInput[K] | null;
};
export const updatePurchaseOrder = (id: string, body: PurchaseOrderPatch) =>
  tenant<PurchaseOrder>(`/purchase-orders/${id}`, {
    method: "PATCH",
    body,
  });
export const transitionPO = (
  id: string,
  // DRAFT refuses an issued one: it goes back to be corrected.
  to: OrderMove,
  // Approving signs the order: `proof` is who confirms it. Closing or refusing it says why (`reason`).
  extra: { entity_id?: string; date?: string; reason?: string; proof?: SigningProof } = {},
) =>
  tenant<PurchaseOrder>(`/purchase-orders/${id}/transition`, {
    method: "POST",
    body: { to, ...extra },
  });
// 10721: the unlock loop. An order is paid by a payment request (costing-api requestPayment).
export const unlockPurchaseOrder = (
  id: string,
  body: { action: OrderUnlock; reason?: string },
) =>
  tenant<PurchaseOrder>(`/purchase-orders/${id}/unlock`, {
    method: "POST",
    body,
  });

/* ── Goods received / GRN(/goods-received) ── */
export type GrnLine = {
  dictionary_item_id?: string | null;
  label?: string;
  ordered?: number;
  received?: number;
  condition?: string;
};
export type Grn = {
  grn_id: string;
  ref?: string | null;
  po_id?: string | null;
  /** The number of its purchase order. */
  order_ref?: string | null;
  supplier_invoice_ref?: string | null;
  doc_number?: string | null;
  received_on?: string | null;
  note?: string | null;
  wms_inbound_id?: string | null;
  /** Goods delivered straight to a client: the note they signed, or answered for (BIL-10). */
  delivery_note?: ReceiptDeliveryNote | null;
  lines?: GrnLine[];
  /** On the list: how many lines it has. */
  line_count?: number;
  /** The supplier of its order. */
  supplier_id?: string | null;
  supplier_name?: string | null;
  created_at?: string;
};
/** One receipt as its own page reads it. */
export type GrnRecord = Grn & {
  lines: GrnLine[];
  company_name: string | null;
  received_by_name: string | null;
  /** What the warehouse checks, once the goods were sent there. */
  wms_inbound: { grn_inbound_id: string; doc_number: string | null; qa_status: string; putaway_location: string | null } | null;
  /** Where the approval of its paper stands (SIG-08). The goods count whatever is answered. */
  paper: PaperApproval | null;
  /** The answer that paper waits for, and whether it is this reader's. */
  approval: PendingApproval | null;
};
export const getGrn = (id: string) => tenant<GrnRecord>(`/goods-received/${id}`);
export type ReceiptDeliveryNote = {
  delivery_note_id: string;
  ref: string | null;
  status: string;
  received_at: string | null;
  proof: deliveryProof.Standing;
  /** Whether a receipt may point to it. */
  accepted: boolean;
};
export type GrnInput = {
  delivery_note_id?: string;
  po_id: string;
  received_by?: string;
  supplier_invoice_ref?: string;
  entity_id?: string;
  date?: string;
  note?: string;
  lines?: GrnLine[];
};
export const createGrn = (body: GrnInput) =>
  tenant<Grn>("/goods-received", { method: "POST", body });
/** The delivery notes of an order's operations file, for a receipt to point to. */
export const orderDeliveryNotes = (poId: string) =>
  tenant<ReceiptDeliveryNote[]>(`/goods-received/delivery-notes?${new URLSearchParams({ po_id: poId })}`);
/** Null takes it off. */
export const linkReceiptDeliveryNote = (id: string, deliveryNoteId: string | null) =>
  tenant<Grn>(`/goods-received/${id}/delivery-note`, { method: "POST", body: { delivery_note_id: deliveryNoteId } });
export const sendGrnToWarehouse = (id: string) =>
  tenant<Grn>(`/goods-received/${id}/send-to-warehouse`, {
    method: "POST",
    body: {},
  });

/* ── Supplier invoices(/supplier-invoices) ── */
export type SupplierInvoiceLine = {
  dictionary_item_id?: string | null;
  label?: string;
  qty?: number;
  unit_price: number;
  tax_code_id?: string | null;
  container_type_ref_id?: string | null;
  /** The VAT the bill shows on this line. */
  vat_amount?: number;
  /** Left out, it is the account the charge is booked on. */
  expense_account?: string;
  /** The line of the file's approved costing it is for, or that it was in no budget (INV-61). */
  costing_line_id?: string | null;
  not_budgeted?: boolean;
};
/** A budget line of a file, as its supplier's invoice chooses one. Amounts with VAT, in the costing's currency. */
export type BillBudgetLine = {
  costing_line_id: string;
  label: string;
  dictionary_item_id: string | null;
  item_label_en: string | null;
  item_label_fr: string | null;
  container_type_code: string | null;
  container_type_en: string | null;
  container_type_fr: string | null;
  currency: string;
  budget_ttc: number;
  /** What payment requests ask or paid of it, and the request that does. */
  asked: number;
  cash_request_id: string | null;
  cash_request_ref: string | null;
  /** What other supplier's invoices took of it. */
  billed: number;
  left: number;
};
/** The budget lines of a file, none when it has no approved costing. `exceptBill`: the invoice being corrected. */
export const billBudgetLines = (dossierId: string, exceptBill?: string) =>
  tenant<BillBudgetLine[]>(`/supplier-invoices/budget-lines?dossier_id=${dossierId}${exceptBill ? `&except_bill=${exceptBill}` : ""}`);
/** What `BILL_LINE_COVERED` says of the line and of the payment request that covers it. */
export type CoveredLine = {
  costing_line_id: string;
  label: string;
  cash_request_id: string | null;
  cash_request_ref: string | null;
  /** Some of it was paid: there is a payment for the invoice to prove. */
  cash_given: boolean;
  left: number;
  currency: string;
};
/** Where a charge is booked when a supplier bills it to us. */
export type ChargeBooking = {
  dictionary_item_id: string;
  expense_account: string | null;
  account_label_en?: string | null;
  account_label_fr?: string | null;
  /** Its account is followed file by file: the bill needs its operations file. */
  requires_analytic?: boolean | null;
  /** The rate of the VAT its purchase deducts. Null when it deducts none. */
  vat_rate_percent?: number | string | null;
};
export const chargeBooking = (dictionaryItemId: string) =>
  tenant<ChargeBooking>(`/supplier-invoices/charges/${dictionaryItemId}`);
/** Where a bill that is not in the books yet stands with its approval. */
export type BillApproval = {
  /** Somebody has been asked for it. */
  waiting: boolean;
  /** The approval chain decides it: it is sent there, and its last approval posts it. */
  by_chain: boolean;
  /** Why it last came back. */
  refused_because: string | null;
};
/** An approved purchase order a bill can be entered on. */
export type OrderToBill = {
  po_id: string;
  ref: string | null;
  status: string;
  entity_id: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  dossier_id: string | null;
  file_ref: string | null;
  currency: string;
  /** Before VAT: what a bill is set against. */
  total_ht: number | string | null;
  total_vat: number | string | null;
  total_ttc: number | string | null;
  /** The tax it keeps back for the tax office, in % of what is billed before VAT. 0 when none. */
  withheld_rate?: number | string | null;
  due_on: string | null;
  ordered_on: string | null;
  /** What its other bills come to before VAT. */
  billed_ht: number | string;
};
/** With its lines, each on the account its charge is booked on. */
export const orderToBill = (id: string) =>
  tenant<OrderToBill & { lines: StoredBillLine[] }>(`/supplier-invoices/orders/${id}`);
export type SupplierInvoice = {
  supplier_invoice_id: string;
  ref?: string | null;
  po_id?: string | null;
  /** The number of its purchase order. */
  order_ref?: string | null;
  /** Why it has no purchase order: a code of `billWithoutOrder`, and the words of the last one. */
  no_po_reason?: string | null;
  no_po_note?: string | null;
  supplier_id?: string | null;
  /** On the list: the supplier as they are called now. */
  supplier_name?: string | null;
  dossier_id?: string | null;
  /** The supplier's own number for it. */
  supplier_ref?: string | null;
  /** Written when the bill is posted; until then, `draft_ttc` says what its lines come to. */
  amount_ttc?: number | null;
  draft_ttc?: number | string | null;
  vat_total?: number | string | null;
  /** The tax kept back from the supplier. */
  wht_total?: number | string | null;
  currency?: string | null;
  amount_paid?: number | null;
  /** What is left to pay the supplier once posted: the total less the tax withheld and what was paid. */
  owed?: number | string | null;
  /** The same in francs, at the rate it was booked at: for whatever adds several up. */
  owed_xaf?: number | string | null;
  status: string;
  /** The date on the bill. Empty on one entered before it was asked. */
  invoice_date?: string | null;
  /** The day chosen for its entry when it was sent for approval. */
  entry_on?: string | null;
  due_on?: string | null;
  created_at?: string;
  /** Only while it is not in the books. */
  approval?: BillApproval;
};
/** A line as it is stored, its account with its name. */
export type StoredBillLine = {
  dictionary_item_id: string | null;
  label: string;
  qty: number | string;
  unit_price: number | string;
  vat_amount: number | string;
  tax_code_id: string | null;
  container_type_ref_id: string | null;
  expense_account: string | null;
  account_label_en: string | null;
  account_label_fr: string | null;
  requires_analytic: boolean | null;
  costing_line_id?: string | null;
  not_budgeted?: boolean;
};
export type StoredSupplierInvoice = SupplierInvoice & {
  entity_id: string;
  currency: string;
  wht_total: number | string;
  order?: OrderToBill | null;
  lines: StoredBillLine[];
};
/** One invoice as its own page reads it. */
export type SupplierInvoiceRecord = Omit<StoredSupplierInvoice, "approval"> & {
  company_name?: string | null;
  dossier_ref?: string | null;
  /** Its entry in the ledger, once posted. */
  entry_id?: string | null;
  reversal_reason?: string | null;
  payments: { payment_id: string; amount: number | string; paid_on: string; note?: string | null }[];
  /** Where one not posted yet stands with its approval; null once it is in the books. */
  standing: BillApproval | null;
  /** The answer it waits for, and whether it is this reader's. */
  approval: PendingApproval | null;
  /** Why it last came back, until it is sent again. */
  refusal: Refusal | null;
};
export type SupplierInvoiceInput = {
  entity_id: string;
  supplier_id?: string;
  /** Its purchase order, or why it has none, with `due_on`. */
  po_id?: string | null;
  no_po_reason?: string | null;
  no_po_note?: string | null;
  grn_id?: string;
  dossier_id?: string;
  supplier_ref?: string;
  currency?: string;
  vat_total?: number;
  wht_total?: number;
  invoice_date?: string;
  due_on?: string;
  /** Its number looks like one entered already, and it is another invoice. */
  accept_alike?: boolean;
  lines: SupplierInvoiceLine[];
};
/** What `BILL_NUMBER_ALIKE` says of the invoice this one looks like. */
export type AlikeNumber = { entered: string; invoice_date: string | null; other_year: boolean; doc_number: string | null; supplier_invoice_id: string };
export const createSupplierInvoice = (body: SupplierInvoiceInput) =>
  tenant<SupplierInvoice>("/supplier-invoices", { method: "POST", body });
export const getSupplierInvoice = (id: string) =>
  tenant<SupplierInvoiceRecord>(`/supplier-invoices/${id}`);
/** Correct one that is not in the books yet. Null clears a field. */
export const updateSupplierInvoice = (
  id: string,
  body: Omit<SupplierInvoiceInput, "dossier_id" | "supplier_ref" | "due_on"> & {
    dossier_id: string | null;
    supplier_ref: string | null;
    due_on: string | null;
  },
) => tenant<StoredSupplierInvoice>(`/supplier-invoices/${id}`, { method: "PATCH", body });
/** Its last approval posts it on `entry_date`. */
export const submitSupplierInvoice = (id: string, body: { entry_date: string }) =>
  tenant<{ supplier_invoice: SupplierInvoice }>(`/supplier-invoices/${id}/submit`, { method: "POST", body });
/** The longest reason a refusal keeps (supplier_invoice.validator.js). */
export const BILL_REASON_MAX = 500;
/** With no chain, whoever was asked for it sends it back. */
export const refuseSupplierInvoice = (id: string, reason: string) =>
  tenant<SupplierInvoice>(`/supplier-invoices/${id}/refuse`, { method: "POST", body: { reason } });
export const matchSupplierInvoice = (id: string) =>
  tenant<Record<string, unknown>>(`/supplier-invoices/${id}/match`, {
    method: "POST",
    body: {},
  });
export const postSupplierInvoice = (
  id: string,
  body: { entry_date: string; source_doc_ref?: string },
) =>
  tenant<SupplierInvoice>(`/supplier-invoices/${id}/post`, {
    method: "POST",
    body,
  });
export const reverseSupplierInvoice = (
  id: string,
  body: { reason?: string; entry_date?: string },
) =>
  tenant<SupplierInvoice>(`/supplier-invoices/${id}/reverse`, {
    method: "POST",
    body,
  });
