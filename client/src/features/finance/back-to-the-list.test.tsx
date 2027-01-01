/**
 * Back from a record shows its list as it is NOW (lead's review, 01/01/2027).
 *
 * The app keeps an answer for half a minute. A page that read only its own
 * record again sent its reader back to a list saying Draft of an invoice they
 * had just posted. Walked as a person does: the list, the row, the action, Back.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeQueryClient } from "@/lib/query-client";
import { showAs, where } from "@/test/record-page";
import { sent } from "@/test/recording-client";
import { rowOffers } from "@/test/register-row";
import type { RouteFixture } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => (await import("@/test/recording-client")).recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock({ user_id: "me" }));
vi.mock("@/lib/pdfjs", () => ({ loadPdfjs: () => new Promise(() => {}), resetPdfjsLoader: () => {} }));

import { DocumentPage } from "@/components/document-view";
import { PurchaseOrder360Page } from "@/features/procurement/purchase-order-360";
import { PurchaseOrdersPage } from "@/features/procurement/purchase-orders";
import { EnquiriesPage } from "@/features/sales/enquiries";
import { Enquiry360Page } from "@/features/sales/enquiry-360";
import { Asset360Page } from "./asset-360";
import { AssetsPage } from "./assets";
import { CreditNote360Page } from "./credit-note-360";
import { CreditNotesPage } from "./credit-notes";
import { Invoice360Page } from "./invoice-360";
import { InvoicesPage } from "./invoices";
import { ProformasPage } from "./proformas";
import { Receipt360Page } from "./receipt-360";
import { ReceivablesPage } from "./receivables";
import { Transfer360Page } from "./transfer-360";
import { TreasuryTransfersPage } from "./treasury-transfers";

const ID = "aaaaaaaa-1111-4111-8111-111111111111";
const ALL = ["view", "create", "edit", "approve"];
const ACCESS = { actions: Object.fromEntries(["MOD-21", "MOD-25", "MOD-27", "MOD-50", "MOD-51", "MOD-52", "MOD-54", "MOD-60", "MOD-62", "MOD-82"].map((m) => [m, ALL])) };

const INVOICE = {
  invoice_id: ID, type: "FINAL", status: "DRAFT", doc_number: null, entity_id: "ent-1", company_name: "Demo Freight SARL", client_id: "c-1", client_name: "Example Imports",
  dossier_id: "file-1", dossier_ref: "FILE-2026-0001", currency: "XAF", total_ttc: 0, lines_ht: 100000, invoice_date: "2026-12-20", owed: null, paid: null, credited: null, payments: [], credit_notes: [],
  approval: null, refusal: null, needs_approval: false, lines: [{ label: "File Opening", qty: 1, unit_price: 100000, line_ht: 100000, is_disbursement: false }],
};
const NOTE = { ...INVOICE, type: "CREDIT_NOTE", reverses_invoice_id: "inv-9", original_number: "INV-2026-0012", original_total: "309250.00", refundable: 0, refund_requests: [] };
const TOTALS = { totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 19250, total: 119250 }, advance_applied: 0, net_due: 119250, line_count: 1, missing: [], unnamed: [], books: null, credit: null, needs_approval: false };
const PACK = {
  invoice: { invoice_id: ID, doc_number: null, status: "DRAFT", issued: false }, sheet_status: "SETTLED", stage: "DRAFT", editable: true, may_explain_difference: false, approval_note: null, submitted_at: null,
  charges: [], others: [], blockers: [], totals: { billed: 0, covered: 0, documents: 0 }, sends: [], portal: null,
};
const RECEIPT = {
  receipt_id: ID, doc_number: "REC-2026-0004", status: "POSTED_LOCKED", client_id: "c-1", client_name: "Example Imports", entity_name: "Demo Freight SARL", method: "BANK", amount: 500000, received_on: "2026-12-29",
  left_to_use: 0, account_label: "Main Bank", treasury_account_id: "ta-1", entry_id: "je-1", allocations: [], open_invoices: [], paper: { state: "REFUSED" }, approval: null,
};
const TRANSFER = {
  treasury_transfer_id: ID, doc_number: "TRF-2026-0003", status: "DRAFT", created_by: "me", submitted_by: null, source_account_id: "ta-1", target_account_id: "ta-2", source_label: "Main Bank", source_kind: "BANK",
  target_label: "Head Office Cash", target_kind: "CASH", target_custodian_name: null, amount: 250000, currency: "XAF", target_amount: 250000, target_currency: "XAF", fee_amount: 0, purpose: "Petty cash for January",
  planned_on: "2026-12-30", slip_vault_ids: [], fee_request_id: null, shortfall_request_id: null, send_entry_id: null, receive_entry_id: null, counted_amount: null, warnings: [], created_at: "2026-12-29T10:00:00Z", approval: null,
};
const ASSET = {
  asset_id: ID, label: "Delivery Truck", tag: "VEH-001", company_name: "Demo Freight SARL", acquisition_cost: 24000000, residual_value: 0, method: "LINEAR", useful_life_months: 48, acquired_on: "2026-11-02",
  status: "ACTIVE", coa_asset_code: "2451", coa_depr_code: null, accumulated_depreciation: 0, net_book_value: 24000000, payment_requests: [], left_to_request: 24000000,
  schedule: [{ depreciation_id: "d-1", period_code: "2026-11", amount: 500000, posted: false }],
};
const ORDER = {
  po_id: ID, ref: "PO-2026-0007", status: "ISSUED_LOCKED", supplier_id: "s-1", supplier_name: "Supplier One", supplier: { supplier_id: "s-1", name: "Supplier One" }, currency: "XAF", total_ht: 50000, total_vat: 9625, total_ttc: 59625,
  items: [{ dictionary_item_id: "i-1", label: "Lashing Straps", qty: 10, unit_price: 5000 }], dossier_id: null, dossier_ref: null, issues_for: null, allowed_transitions: ["APPROVED_LOCKED", "DRAFT", "CANCELLED"], allowed_unlock: [],
  approval: { approval_task_id: "t-1", on_record: true, waits_for: "Finance Manager", may_decide: true, can_override: false },
};
const DEPOSIT = {
  kind: "DEPOSIT_INVOICE", id: ID, doc_number: "DEMO-DI-2026-001", client_id: "c-1", client_name: "Example Imports", dossier_id: "file-1", dossier_ref: "FILE-2026-0001", quotation_id: null, amount: 5000000, received: 0, applied: 0,
  refunded: 0, left_to_deduct: 0, kept_for_refund: 0, refundable: [], vat_amount: 0, issued_on: "2026-12-20", received_on: null, advance_ids: [], status: "UNPAID", cancel_reason: null, payments: [],
};
const PAPER = {
  doc_type: "DEPOSIT_INVOICE", record_id: ID, ref: `deposit_invoice:${ID}`, title: { en: "Deposit Invoice", fr: "Facture d'acompte" }, number: "DEMO-DI-2026-001", status: "UNPAID", language: "en", language_fixed: true,
  party: "Example Imports", facts: [], filename: "Deposit.pdf", signed_copy_id: null, module_key: "MOD-50", signing: null, history: [],
};
const ENQUIRY = {
  contact_enquiry_id: ID, public_ref: "MSG-8Z2GQS82", status: "RESPONDED", enquiry_type: "GENERAL_ENQUIRY", name: "Amina Bello", company_name: "Example Trading", email: "amina@example.test", phone: null, subject: "Two containers",
  message: "Can you clear two containers?", source: "WEBSITE", created_at: "2026-12-22T09:00:00Z", origin_page: "/contact", inbox_notified_at: null, internal_notes: null, lead_id: "lead-1", responses: [], attachments: [],
};

type Walk = {
  list: [path: string, screen: React.ReactElement, api: string, row: object];
  /** What the row reads as, to press. */
  row: string;
  page: [route: string, screen: React.ReactElement];
  answers: Record<string, RouteFixture>;
  act: () => Promise<void>;
};
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const answer = async (name: string) => {
  const button = await within(await screen.findByRole("dialog")).findByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};
const both = (name: string, yes = name) => async () => {
  await press(name);
  await answer(yes);
};

const WALKS: Record<string, Walk> = {
  "an invoice": {
    list: ["/billing/invoices", <InvoicesPage />, "/final-invoices", INVOICE], row: "FILE-2026-0001", page: ["/billing/:section/:invoiceId", <Invoice360Page />],
    answers: { [`/final-invoices/${ID}`]: INVOICE, [`/final-invoices/${ID}/totals`]: TOTALS, [`/invoice-packages/${ID}`]: PACK }, act: both("Submit Invoice"),
  },
  "a credit note": {
    list: ["/billing/credit-notes", <CreditNotesPage />, "/credit-notes", NOTE], row: "FILE-2026-0001", page: ["/billing/credit-notes/:noteId", <CreditNote360Page />],
    answers: { [`/credit-notes/${ID}`]: NOTE, [`/credit-notes/${ID}/totals`]: TOTALS }, act: both("Post", "Post Credit Note"),
  },
  "a payment received": {
    list: ["/billing/invoices", <ReceivablesPage />, "/receivables", RECEIPT], row: "REC-2026-0004", page: ["/billing/receipts/:receiptId", <Receipt360Page />],
    answers: { [`/receivables/${ID}`]: RECEIPT, "/receivables/ageing": { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 } }, act: both("Send for Approval"),
  },
  "a transfer": {
    list: ["/treasury/transfers", <TreasuryTransfersPage />, "/treasury-transfers", TRANSFER], row: "TRF-2026-0003", page: ["/treasury/transfers/:transferId", <Transfer360Page />],
    answers: { [`/treasury-transfers/${ID}`]: TRANSFER }, act: both("Submit for Approval"),
  },
  "an asset": {
    list: ["/accounting/assets", <AssetsPage />, "/assets", ASSET], row: "Delivery Truck", page: ["/accounting/assets/:assetId", <Asset360Page />],
    answers: { [`/assets/${ID}`]: ASSET }, act: both("Post Depreciation"),
  },
  "a purchase order": {
    list: ["/procurement/purchase-orders", <PurchaseOrdersPage />, "/purchase-orders", ORDER], row: "PO-2026-0007", page: ["/procurement/purchase-orders/:poId", <PurchaseOrder360Page />],
    answers: { [`/purchase-orders/${ID}`]: ORDER }, act: () => press("Approve"),
  },
  "a message from the website": {
    list: ["/sales/enquiries", <EnquiriesPage />, "/intake/enquiries", ENQUIRY], row: "Two containers", page: ["/sales/enquiries/:enquiryId", <Enquiry360Page />],
    answers: { [`/intake/enquiries/${ID}`]: ENQUIRY }, act: both("Close Enquiry"),
  },
  "a paper that is its own page": {
    list: ["/billing/proformas", <ProformasPage />, "/deposit-invoices", DEPOSIT], row: "DEMO-DI-2026-001", page: ["/documents/:docType/:id", <DocumentPage />],
    answers: {
      [`/deposit-invoices/${ID}`]: DEPOSIT, "/deposit-invoices/totals": { unpaid_count: 1, unpaid_amount: 5000000, held_amount: 0, kept_amount: 0 }, [`/document-templates/DEPOSIT_INVOICE/${ID}/view`]: PAPER,
    },
    act: async () => {
      await press("Document actions");
      await userEvent.click(await screen.findByRole("menuitem", { name: "Cancel the Deposit Invoice" }));
      await userEvent.type(within(await screen.findByRole("dialog")).getByRole("textbox"), "Asked twice");
      await answer("Cancel the Deposit Invoice");
    },
  },
};

function Back() {
  const go = useNavigate();
  return (
    <button type="button" onClick={() => go(-1)}>
      Go Back
    </button>
  );
}

/** Walks to the record. `reads` counts how often its list was asked for. */
async function openFromList({ list: [path, listScreen, api, row], row: text, page: [route, page], answers }: Walk) {
  const client = makeQueryClient();
  const reads: string[] = [];
  const under = (ui: React.ReactElement) => (
    <QueryClientProvider client={client}>
      {ui}
      <Back />
    </QueryClientProvider>
  );
  const asked = (p: string) => {
    if (p.split("?")[0] === api) reads.push(p);
    return [row];
  };
  showAs(ACCESS, path, { [api]: asked, ...answers }, { [path]: under(listScreen), [route]: under(page) });
  await userEvent.click((await rowOffers(text)).open);
  await waitFor(() => expect(where()).toContain(ID));
  return reads;
}

beforeAll(async () => {
  // Loaded when opened: compiled before the clock of the first test starts.
  await import("./deposit-steps");
}, 60_000);
beforeEach(() => {
  sent.length = 0;
});

describe("Back from a record", () => {
  it.each(Object.entries(WALKS))("reads the list again once %s changed on its page", async (_name, walk) => {
    const reads = await openFromList(walk);
    await walk.act();
    await waitFor(() => expect(sent).not.toHaveLength(0));
    const before = reads.length;
    await press("Go Back");
    await waitFor(() => expect(reads.length).toBe(before + 1));
  });

  it("keeps the list as it was read when nothing changed", async () => {
    const reads = await openFromList(WALKS["an asset"]);
    await screen.findByRole("heading", { level: 1, name: "Delivery Truck" });
    const before = reads.length;
    await press("Go Back");
    await rowOffers("Delivery Truck");
    expect(reads).toHaveLength(before);
  });
});
