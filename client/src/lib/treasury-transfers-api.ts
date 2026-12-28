/**
 * Treasury › Transfers (MOD-82, Transact restructure §7.2): the company's own
 * money moving between two of its accounts, through 585. Types and calls for
 * `/treasury-transfers`; the states and views are the shared ones, so the
 * screen and the API cannot disagree on what a stage holds.
 */
import { tenant, tenantPaged } from "./api-client";
import type { TreasuryTransferDraft, TreasuryTransferStatus, TreasuryTransferView } from "@praxis/shared";

export type TransferStatus = TreasuryTransferStatus;
export type TransferView = TreasuryTransferView;

export type TransferWarning = {
  code: "ABOVE_FLOAT" | string;
  kind: string | null;
  balance_after: number;
  float_limit: number;
};

export type TreasuryTransfer = {
  treasury_transfer_id: string;
  doc_number: string | null;
  entity_id: string;
  source_account_id: string;
  target_account_id: string;
  source_label: string;
  source_kind: string;
  source_currency: string;
  target_label: string;
  target_kind: string;
  target_account_currency: string;
  target_custodian_user_id: string | null;
  target_custodian_name: string | null;
  target_float_limit: number | string | null;
  amount: number | string;
  currency: string;
  target_amount: number | string;
  target_currency: string;
  exchange_rate: number | string;
  fee_amount: number | string;
  purpose: string | null;
  planned_on: string | null;
  status: TransferStatus;
  slip_vault_ids: string[] | null;
  sent_on: string | null;
  send_entry_id: string | null;
  received_on: string | null;
  receive_entry_id: string | null;
  fee_request_id: string | null;
  fee_request_number: string | null;
  fee_request_status: string | null;
  counted_amount: number | string | null;
  count_note: string | null;
  shortfall_request_id: string | null;
  shortfall_request_number: string | null;
  shortfall_request_status: string | null;
  created_by: string | null;
  created_by_name: string | null;
  submitted_by_name: string | null;
  submitted_at: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  rejected_by_name: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  sent_by_name: string | null;
  received_by_name: string | null;
  cancelled_by_name: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  warnings?: TransferWarning[];
};

export type TransferTiles = {
  to_approve: number;
  to_send: number;
  in_transit: number;
  in_transit_value: number;
  received_this_month: number;
};

/** An account a transfer may use, with its balance and float, as the board reads it. */
export type TransferAccount = {
  treasury_account_id: string;
  label: string;
  kind: string;
  currency: string;
  balance: number;
  /** How far below zero its bank lets it go. */
  overdraft_limit?: number;
  float_limit: number | null;
  is_primary: boolean;
};

export type TransferDraft = TreasuryTransferDraft;

const base = "/treasury-transfers";

export const listTransfers = (q: { view?: TransferView; account_id?: string; q?: string; limit?: number; offset?: number } = {}) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  const s = qs.toString();
  return tenantPaged<TreasuryTransfer[]>(`${base}${s ? `?${s}` : ""}`);
};
export const transferTiles = () => tenant<TransferTiles>(`${base}/kpis`);
export const transferAccounts = () => tenant<TransferAccount[]>(`${base}/accounts`);
export const getTransfer = (id: string) => tenant<TreasuryTransfer>(`${base}/${id}`);
export const createTransfer = (body: TransferDraft) => tenant<TreasuryTransfer>(base, { method: "POST", body });
export const updateTransfer = (id: string, body: Partial<TransferDraft>) =>
  tenant<TreasuryTransfer>(`${base}/${id}`, { method: "PATCH", body });

const act = (id: string, verb: string, body: Record<string, unknown> = {}) =>
  tenant<TreasuryTransfer>(`${base}/${id}/${verb}`, { method: "POST", body });
export const submitTransfer = (id: string) => act(id, "submit");
export const approveTransfer = (id: string) => act(id, "approve");
export const rejectTransfer = (id: string, reason: string) => act(id, "reject", { reason });
export const reopenTransfer = (id: string) => act(id, "reopen");
export const cancelTransfer = (id: string, reason?: string) => act(id, "cancel", reason ? { reason } : {});
export const sendTransfer = (id: string, sent_on?: string) => act(id, "send", sent_on ? { sent_on } : {});
export const receiveTransfer = (
  id: string,
  body: { received_on?: string; counted_amount?: number; count_note?: string },
) => act(id, "receive", body);
export const sendAndReceiveTransfer = (id: string, on?: string) => act(id, "send-and-receive", on ? { on } : {});
export const attachSlip = (id: string, vault_id: string) => act(id, "slips", { vault_id });
