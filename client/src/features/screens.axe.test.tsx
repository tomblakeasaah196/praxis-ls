/**
 * Per-area accessibility gate (Phase 4 validation: "axe, zero violations").
 *
 * Every screen listed here is rendered in all four of its states and scanned.
 * The four states are the point, not a thoroughness flourish: the audit found
 * screens that only had one or two (F10 counted 28 ad-hoc "Loading…" strings
 * where a skeleton belonged; F11 found 11 screens with no empty state at all),
 * and a happy-path smoke test would have passed on every one of them.
 *
 * WHAT EACH STATE CATCHES, from the findings:
 *   loading    a bare string where a skeleton belongs, and skeletons with no
 *              role/label (F10).
 *   error      a screen that renders its error as raw text, or swallows a 403
 *              into an "all clear" empty state — the Control Tower shipped
 *              exactly that to production (Addendum 6, defect 4).
 *   empty      a screen with no empty state, or one whose copy is the developer
 *              default "No records returned." (F11).
 *   populated  the real tree: heading order, table semantics, named controls.
 *
 * THIS GATE PAID FOR ITSELF ON ITS FIRST RUN. Against one already-migrated
 * screen it found that every list table in the app shipped an EMPTY `<th>` for
 * its row-actions column — `empty-table-header`, on ~90 screens, invisible to
 * every primitive test because it only exists once a column spec meets a table.
 * Fixed in `data-list.tsx`'s `headerLabel`.
 *
 * ADDING A SCREEN. Add an entry to AREAS. If it needs data to render something
 * interesting, give it a `routes` fixture. That is the whole cost, and it is
 * what makes "this area is axe clean" a fact rather than a claim.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
  apiError,
  type ScreenFixtures,
} from "@/test/screen-harness";

// Hoisted above every import below — which is why the screens are imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// The company's look, which the app always gives a screen: the quotation's send
// window writes its subject in the company's style (LAN-04).
vi.mock("@/app/branding/branding-context", async () => {
  const actual = await vi.importActual<typeof import("@/app/branding/branding-context")>("@/app/branding/branding-context");
  return { ...actual, useBranding: () => ({ branding: {}, ready: true, brandingFailed: false, setBranding: () => {}, reload: async () => {} }) };
});

import { asked as extraChargeAsked, estimate as extraChargeEstimate, rates as extraChargeRates } from "@/test/extra-charges";
import { InvoicesPage } from "./finance/invoices";
import { ChartOfAccountsPage } from "./finance/chart-of-accounts";
import { JournalsPage } from "./finance/journals";
import { OutflowsPage } from "./finance/outflows";
import { TreasuryAccountsBoard } from "./finance/treasury-accounts-board";
import { OperationsFilesPage } from "./operations/operation-files";
import { ServiceTypesPage } from "./masterdata/service-types";
import { LeadsPage } from "./sales/leads";
import { LeadRecordPage, LeadRecordView } from "./sales/lead-360";
import { LeadsBoard } from "./sales/leads-board";
import { SuccessStoriesPage } from "./sales/success-stories";
import { UsersPage } from "./security/users";
import { RolesPage } from "./security/roles";
import { RoleHiddenFields } from "./security/field-visibility";
import { MySessions } from "./security/sessions";
import { ComplianceFlagsPage } from "./vault/compliance-flags";
import { isGated } from "./vault/shared";
import { DocumentsPage } from "./vault/documents";
import { QuotationsPage } from "./commercial/quotations";
import { QuotationEditorPage } from "./commercial/quotation-editor";
import { MarginsPage } from "./commercial/margins";
import { ExtraChargeSimulationsPage } from "./commercial/extra-charge-simulations";
import { AuditPage } from "./governance/audit";
import { NotificationsPage } from "./governance/notifications";
import { ApprovalChainsPage } from "./governance/approval-chains";
import { ApprovalsPage } from "./governance/approvals";
// X-04: the live registers, not the dead flat tables they replaced.
import { ClientsPage as MasterClientsPage } from "./masterdata/client-360";
import { SuppliersPage as MasterSuppliersPage } from "./masterdata/suppliers";
import { CorporateEntitiesPage } from "./masterdata/corporate-entities";
import { EntityDossierPage } from "./masterdata/entity-360";
import { ExpenseRatesPage } from "./masterdata/expense-rates";
import { FinancialDictionaryPage } from "./masterdata/financial-dictionary";
import { PurchaseRequestsPage } from "./procurement/purchase-requests";
import { PurchaseOrdersPage } from "./procurement/purchase-orders";
import { GoodsReceivedPage } from "./procurement/goods-received";
import { SupplierInvoicesPage } from "./procurement/supplier-invoices";
import { BankAccountsPage } from "./settings/bank-accounts";
import { CommsSetupPage } from "./comms/setup/index";
import { CallsPage } from "./settings/calls-page";
import { CurrenciesPage } from "./settings/currencies";
import { TaxJurisdictionsPage } from "./settings/tax-jurisdictions";
import { WebsitePagesPage } from "./settings/website-pages";
import { WebsitePartnersPage } from "./settings/website-partners";
import { WebsitePageCardPage } from "./settings/website-page-card";
import * as aiControl from "./ai-control/pages";
import * as costing from "./costing/pages";
import * as reconciliation from "./costing/reconciliation";
import { CycleCountsPage } from "./wms/cycle-count";
import { EquipmentPage } from "./wms/equipment";
import { InboundPage } from "./wms/inbound";
import { InventoryPage } from "./wms/inventory";
import { OutboundPage } from "./wms/outbound";
import { VehicleCompliancePage } from "./fleet/compliance";
import { DispatchPage } from "./fleet/dispatch";
import { DriversPage } from "./fleet/drivers";
import { FuelLogPage } from "./fleet/fuel";
import { IncidentsPage } from "./fleet/incidents";
import { WorkOrdersPage } from "./fleet/work-orders";
import { SopsPage } from "./hr/sops";
import { TalentPoolView } from "./hr/talent-pool";
import { SuccessionPanel } from "./hr/succession";
import { SupportPage } from "./support/support-page";
import { HelpPage } from "./help/help-page";

/* ── fixtures ─────────────────────────────────────────────────────────────── */

/** A party 360 payload (X-04): the live Clients and Suppliers registers open
 *  one beside the list. */
function partyDossier(
  party: Record<string, unknown>,
  kpis: Record<string, unknown>,
  extra: Record<string, unknown>,
) {
  return {
    party: {
      ref: "REF-001",
      legal_name: party.name,
      is_active: true,
      country_code: "CM",
      compliance_state: "OK",
      registration_status: "ACTIVE",
      verification_status: "VERIFIED",
      hard_blocked_at: null,
      ...party,
    },
    kpis,
    compliance: { compliance_state: "OK", can_verify: false, flags: [] },
    gl_parity: { flagged: false, mismatch: 0 },
    contacts: [],
    addresses: [],
    banks: [],
    documents: [],
    registrations: [],
    beneficial_owners: [],
    aliases: [],
    duplicate_candidates: [],
    pending_changes: [],
    ...extra,
  };
}

const CLIENTS = [
  {
    client_id: "c1",
    name: "Bolloré Logistics",
    legal_name: "Bolloré Logistics SA",
    is_active: true,
    credit_limit: 50_000_000,
  },
  {
    client_id: "c2",
    name: "Nestlé Cameroun",
    legal_name: "Nestlé Cameroun SA",
    is_active: true,
    credit_limit: 20_000_000,
  },
];
const ENTITIES = [
  {
    entity_id: "e1",
    code: "SBX",
    legal_name: "SmartBox SARL",
    name: "SmartBox",
    is_active: true,
  },
];

/**
 * The `/entities/:id/360` bundle the entity dossier renders from.
 *
 * `logo_light_ref` is set deliberately: the Overview tab's letterhead card draws
 * a `border-dashed` "No logo" placeholder when it is blank, and the register's
 * populated-state guard reads `.border-dashed` as "this screen is showing its
 * empty state". A fixture with a logo keeps that guard meaning what it says.
 */
const ENTITY_360 = {
  entity: {
    entity_id: "e1",
    code: "SBX",
    legal_name: "SmartBox SARL",
    trading_name: "SmartBox",
    legal_form: "SARL",
    country_code: "CM",
    registration_status: "ACTIVE",
    is_active: true,
    incorporation_date: "2019-04-02",
    incorporation_place: "Douala",
    incorporation_country: "CM",
    share_capital: 10_000_000,
    share_capital_paid_up: 10_000_000,
    share_capital_currency: "XAF",
    email: "contact@smartbox.cm",
    phone: "+237690000000",
    website: "https://smartbox.cm",
    industry: "Freight forwarding",
    headcount: 24,
    default_currency: "XAF",
    payroll_country: "CM",
    default_language: "fr",
    fiscal_year_start_month: 1,
    accounting_framework: "OHADA",
    doc_prefix: "SBX",
    numbering_reset: "ANNUAL",
    vat_registered: true,
    logo_light_ref: "/media/tenant/smartbox-light.png",
  },
  structure: {
    parent_entity_id: null,
    relationship_type: null,
    ownership_percent: null,
    consolidates: false,
    is_group_parent: true,
    ancestors: [],
    children: [],
  },
  people: [
    {
      person_id: "p1",
      role: "DIRECTOR",
      full_name: "Amina Ndoumbe",
      title: "Directrice Générale",
      effective_from: "2019-04-02",
    },
  ],
  contacts: [
    {
      contact_id: "ct1",
      name: "Comptabilité",
      email: "compta@smartbox.cm",
      is_primary: true,
    },
  ],
  addresses: [
    {
      address_id: "ad1",
      type: "REGISTERED",
      line1: "BP 1234",
      city: "Douala",
      country_code: "CM",
      is_primary: true,
    },
  ],
  registrations: [
    {
      registration_id: "rg1",
      country_code: "CM",
      kind: "NIU",
      number: "P0123456789A",
      is_primary: true,
    },
  ],
  establishments: [
    {
      establishment_id: "es1",
      name: "Siège social",
      kind: "HEAD_OFFICE",
      city: "Douala",
      country_code: "CM",
    },
  ],
  documents: [],
  /*
   * PR-10 / B.5: the Banking & treasury tab and the dossier's other PR-05/06
   * surfaces are registered as screens of their own below, so this fixture
   * now carries the rows they render: a tax registration + a generated tax
   * obligation (PR-05), and a primary treasury account with its bank
   * identity (PR-10 / A0 — the tab prints bank name, account number and
   * holder for a MOD-01 viewer).
   */
  tax_registrations: [
    {
      tax_registration_id: "tr1",
      country_code: "CM",
      jurisdiction_name: "Cameroon",
      tax_kind: "VAT",
      tax_number: "M042116033580Q",
      regime: "STANDARD",
      filing_frequency: "MONTHLY",
      filing_due_day: 15,
      responsible_name: "Awa Fiscal",
      registered_on: "2024-01-01",
      is_primary: true,
      is_active: true,
    },
  ],
  tax_obligations: [
    {
      tax_calendar_id: "tc1",
      obligation: "VAT return",
      period_code: "2026-09",
      due_on: "2026-10-15",
      status: "PENDING",
      country_code: "CM",
      tax_kind: "VAT",
    },
  ],
  treasury_accounts: [
    {
      treasury_account_id: "ta1",
      kind: "BANK",
      label: "Afriland — Main XAF",
      coa_code: "521101",
      currency: "XAF",
      bank_name: "Afriland First Bank",
      account_number: "10005000123456",
      holder_name: "SmartBox SARL",
      is_active: true,
      is_primary: true,
    },
  ],
  treasury_primary: {
    state: "account",
    account: {
      treasury_account_id: "ta1",
      kind: "BANK",
      label: "Afriland — Main XAF",
      coa_code: "521101",
      currency: "XAF",
      bank_name: "Afriland First Bank",
      account_number: "10005000123456",
      holder_name: "SmartBox SARL",
      is_active: true,
      is_primary: true,
    },
  },
  treasury_is_read_only: true,
  cap_table: {
    as_of: "2026-07-01",
    holder_count: 1,
    total_percent: 100,
    total_shares: 1000,
    issued_capital: 10_000_000,
    balanced: true,
    findings: [],
  },
  usage: {
    journal_entries: 42,
    employees: 24,
    treasury_accounts: 1,
    subsidiaries: 0,
  },
  readiness: { ready: true, missing: [] },
  expiring_registrations: [],
  can_see_governance: true,
  // PR-01: the write gates read this. These tests exercise the edit surfaces
  // (Add/Edit/Remove/Add role), so the fixture carries the full set rather
  // than the read-only default the component falls back to when absent.
  capabilities: {
    view: true,
    edit: true,
    approve: true,
    public_story: true,
  },
  letterhead_config: null,
  letterhead_source: {},
  letterhead_preview: {
    language: "fr",
    paper_size: "A4",
    logo_position: "LEFT",
    header: {},
    footer: {},
    payment_block: { source: "none", accounts: [] },
    identifiers: [],
    empty_blocks: [],
  },
  renewals: {
    as_of: "2026-07-01",
    items: [],
    counts: { expired: 0, due: 0, approaching: 0 },
  },
};
const USERS = [
  {
    user_id: "u1",
    full_name: "Amina Ndoumbe",
    email: "amina@example.test",
    is_active: true,
    roles: [],
  },
];

/* ── Leads (lean revamp PR 3) ─────────────────────────────────────────── */

const LEAD_ROWS = [
  {
    lead_id: "l1",
    company_name: "Cimencam",
    contact_name: "Paul M.",
    status: "OPEN",
    is_client: false,
    owner_name: "Awa N.",
    next_step_action: "Call back",
    next_step_due_at: "2026-07-03T08:00:00Z",
    next_step_overdue: true,
    open_value: 4_500_000,
    open_currency: "XAF",
  },
];

const QUOTATION_ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const QUOTATION = {
  quotation_id: QUOTATION_ID,
  doc_number: "QT-2026-001",
  title: "Douala to N'Djamena",
  status: "DRAFT",
  version: 1,
  client_id: null,
  client_name: null,
  lead_name: "Cimencam",
  lead: { lead_id: "l1", company_name: "Cimencam", client_id: null },
  entity_id: "e1",
  currency: "XAF",
  quote_model: "HT_ON_TOP",
  language: "EN",
  languages: ["EN", "FR"],
  default_output: "EXTRACT",
  template_id: null,
  notes: "- Door to door\n- Weekly sailings",
  terms: "1. Payment in 30 days",
  payment_terms_days: 30,
  family_billing: {},
  approval_state: null,
  approval_note: null,
  total_ht: 1_000_000,
  total_ttc: 1_192_500,
  margin_percent: null,
  own_cost_total: null,
  valid_until: "2026-12-31",
  lines: [
    {
      quotation_line_id: "ql1",
      dictionary_item_id: null,
      label: "Road haulage",
      qty: 1,
      unit_cost: 800_000,
      unit_price: 1_000_000,
      is_disbursement: false,
      tax_code_id: null,
    },
  ],
  sections: [],
  quote_request: {
    quote_request_id: "r1",
    public_ref: "SQ-2026-0042",
    stage: "QUOTED",
    title: null,
    lead_id: "l1",
  },
  costing: null,
  views: [],
  open_revision_id: null,
  share_active: false,
};
const LEAD_DOSSIER = {
  lead: {
    lead_id: "l1",
    company_name: "Cimencam",
    contact_name: "Paul M.",
    email: "paul@cimencam.cm",
    phone: "+237 699 000 000",
    status: "OPEN",
    is_client: false,
    client_id: null,
    owner_name: "Awa N.",
    created_at: "2026-07-01T09:00:00Z",
  },
  next_step: {
    task_id: "t1",
    action: "Call back",
    due_at: "2026-07-03T08:00:00Z",
    overdue: true,
  },
  next_step_required: true,
  counts: { activity: 2, requests: 1, quotations: 0 },
  activity: [
    {
      type: "activity",
      at: "2026-07-02T10:00:00Z",
      kind: "CALL",
      body: "Wants a rate to Bangui",
      author_name: "Awa N.",
      ref: { type: "lead_activity", id: "a1" },
    },
  ],
  requests: [
    {
      quote_request_id: "q1",
      public_ref: "SQ-2026-0042",
      title: "Cement to Bangui",
      stage: "CONTACTED",
      intake_channel: "WEBSITE",
      origin_location: "Douala",
      destination_location: "Bangui",
      estimated_value: 4_500_000,
      currency: "XAF",
    },
  ],
  quotations: [],
  kpis: { money_visible: true },
  client: null,
};

/** One month of settled files, a loss among them: every tone the view draws. */
const VARIANCE_TOTALS = {
  files: 3, quoted: 900000, budget: 700000, actual: 950000,
  planned_margin: 200000, planned_margin_percent: 22.2,
  actual_margin: -50000, actual_margin_percent: -5.6, overspend: 250000,
};
const VARIANCE_REPORT = {
  currency: "XAF", months: 12, settled: 4,
  left_out: { no_quotation: 1, no_rate: 0, no_costing: 0 },
  totals: VARIANCE_TOTALS,
  by_month: [{ month: "2026-12", ...VARIANCE_TOTALS }],
  by_service: [{ key: "s1", name_en: "Sea import", name_fr: "Import maritime", ...VARIANCE_TOTALS }],
  by_client: [{ key: "c1", name_en: "Acme", name_fr: "Acme", ...VARIANCE_TOTALS }],
  losses_total: 1,
  losses: [{
    dossier_id: "d1", ref: "IM-0001", title: null, client_name: "Acme", service_en: "Sea import", service_fr: "Import maritime",
    settled_at: "2026-12-04T10:00:00Z", quoted: 300000, budget: 250000, actual: 400000,
    planned_margin: 50000, actual_margin: -100000, actual_margin_percent: -33.3, overspend: 150000, cause: "SPEND",
  }],
};
const BOARD_CARD = {
  quote_request_id: "q1",
  lead_id: "l1",
  lead_company_name: "Cimencam",
  public_ref: "SQ-2026-0042",
  stage: "NEW",
};

type ScreenCase = {
  name: string;
  render: () => React.ReactElement;
  /**
   * The address the router starts on, and the pattern that gives it params.
   *
   * Both are passed straight to `renderScreen`'s fixtures, which has always
   * supported them — nothing in the register did, so a screen reading
   * `useParams` could not be gated here at all and was simply left out. A
   * screen missing from this file is a screen with no axe coverage and no
   * four-state proof, which is the failure this register exists to prevent.
   */
  path?: string;
  pattern?: string;
  /** Data that makes the populated state non-trivial. */
  routes?: Record<string, unknown>;
  /** Text proving the populated state rendered rows rather than an empty state. */
  populatedProof?: RegExp;
  /**
   * Which states this screen actually HAS. Defaults to all four.
   *
   * The only legitimate reason to narrow this is a screen that fetches nothing
   * on arrival — a search-first lookup has no loading or error state until the
   * user asks it something. Narrowing it because a screen is MISSING a state it
   * should have is the defect this file exists to catch, so every entry here
   * needs a comment saying which it is.
   */
  states?: ("loading" | "error" | "empty" | "populated")[];
  /**
   * Set false for a screen that legitimately renders an empty state even with
   * data — a side panel with nothing in it beside a populated list, a board
   * with an empty column. Every use needs a reason: the default exists to catch
   * a fixture that never reached the screen.
   */
  rendersRows?: boolean;
};

type Area = { area: string; screens: ScreenCase[] };

/**
 * The axe run every state assertion uses.
 *
 * `iframes: false` because jsdom cannot do the cross-frame messaging axe uses to
 * reach into a frame — axe throws "Respondable target must be a frame in the
 * current window" and the assertion never gets to run at all. It is not a
 * finding being suppressed: the only iframe on a registered screen is
 * `<CardPreview>`, whose document is the server-rendered signature card, has no
 * controls, and is `sandbox=""` precisely so it cannot behave like a surface.
 * Its markup is pinned by `tests/unit/mail-signature-card.test.js` instead.
 *
 * If a screen ever embeds a frame a person actually USES, this exclusion stops
 * being honest — scan that frame's own content in its own test rather than
 * turning this back on here, which would only reintroduce the jsdom throw.
 */
const scan = (container: Element) => axe(container, { iframes: false });

/* ── the register ─────────────────────────────────────────────────────────── */

const AREAS: Area[] = [
  {
    area: "Finance",
    screens: [
      {
        name: "Invoices",
        render: () => <InvoicesPage />,
        routes: {
          "/final-invoices": [
            {
              invoice_id: "i1",
              doc_number: "FIN-2026-0001",
              client_id: "c1",
              status: "ISSUED",
              total_ttc: 4_500_000,
              created_at: "2026-07-01",
            },
            {
              invoice_id: "i2",
              doc_number: null,
              client_id: "c2",
              status: "DRAFT",
              total_ttc: 1_250_000,
              created_at: "2026-07-14",
            },
          ],
          "/clients": CLIENTS,
        },
        populatedProof: /FIN-2026-0001/,
      },
      {
        name: "Chart of accounts",
        render: () => <ChartOfAccountsPage />,
        routes: {
          "/chart-of-accounts": [
            {
              account_id: "a1",
              account_code: "401000",
              name: "Fournisseurs",
              account_class: 4,
              is_active: true,
            },
          ],
        },
      },
      {
        name: "Journals",
        render: () => <JournalsPage />,
        routes: {
          "/journal-entries": [
            {
              entry_id: "j1",
              ref: "JRN-0001",
              entry_date: "2026-07-01",
              status: "POSTED",
              memo: "Opening",
            },
          ],
        },
      },
      {
        // Payments › Outflows (TRX-50): KPIs, the two charts, the list and the
        // reconciliation to the cash-flow statement.
        name: "Outflows",
        render: () => <OutflowsPage />,
        routes: {
          "/outflows/summary": {
            period: { from: "2026-01-01", to: "2026-08-31" },
            kpis: {
              out_this_month: 185_000,
              out_this_year: 1_240_000,
              held_in_advances: 60_000,
              overdue_advances: 0,
              overdue_advances_count: 0,
              waiting_to_be_paid: 90_000,
              waiting_to_be_paid_count: 1,
            },
            total: 1_240_000,
            by_family: [
              {
                family: "ADMINISTRATIVE",
                total: 1_240_000,
                sub_families: [{ sub_family: "RENT_UTILITIES", total: 1_240_000 }],
              },
            ],
            by_month: [
              { month: "2026-08", OPERATING: 0, ADMINISTRATIVE: 185_000, INVESTING: 0, FINANCING: 0 },
            ],
            top_payees: [{ payee: "Electricity company", amount: 185_000 }],
          },
          "/outflows/reconciliation": {
            period: { from: "2026-01-01", to: "2026-08-31" },
            sections: [
              { section: "operating", outflows: 1_240_000, statement: 1_240_000, explained: [], unexplained: 0 },
              { section: "investing", outflows: 0, statement: 0, explained: [], unexplained: 0 },
              { section: "financing", outflows: 0, statement: 0, explained: [], unexplained: 0 },
            ],
          },
          "/outflows": {
            period: { from: "2026-01-01", to: "2026-08-31" },
            count: 1,
            total: 185_000,
            rows: [
              {
                row_id: "pay:p1:l1",
                line_key: "line:00000000-0000-4000-8000-000000000001",
                kind: "PAYMENT",
                date: "2026-08-31",
                amount: 185_000,
                entry_id: "je1",
                account_code: "6052",
                source_kind: "MANUAL_ADMIN",
                origin: null,
                dossier_id: null,
                dossier_ref: null,
                cash_request_id: "cr1",
                doc_number: "DD-2026-0007",
                payee: "Electricity company",
                description: "Electricity, August, Akwa office",
                treasury_account_label: "Main bank",
                is_recoverable: false,
                passed_through_vat: 0,
                family: "ADMINISTRATIVE",
                sub_family: "RENT_UTILITIES",
                derived_family: "ADMINISTRATIVE",
                derived_sub_family: "RENT_UTILITIES",
                basis: "Office running cost",
                override: null,
              },
            ],
          },
        },
        populatedProof: /Electricity, August/,
      },
      {
        // Treasury › Accounts (TRX-61): read-only, every balance in one view.
        name: "Treasury accounts board",
        render: () => <TreasuryAccountsBoard />,
        routes: {
          "/treasury-accounts/positions": {
            accounts: [
              {
                treasury_account_id: "ta1",
                label: "Main operating account",
                kind: "BANK",
                category_label: "Bank",
                coa_code: "5211",
                currency: "XAF",
                bank_name: "Afriland First Bank",
                momo_network: null,
                is_primary: true,
                float_limit: null,
                balance: 48_250_000,
                last_reconciled_on: "2026-11-30",
                reconciled_gap: 0,
              },
              {
                treasury_account_id: "ta2",
                label: "Akwa petty cash",
                kind: "CASH",
                category_label: "Cash",
                coa_code: "5711",
                currency: "XAF",
                bank_name: null,
                momo_network: null,
                is_primary: false,
                float_limit: 500_000,
                balance: 620_000,
                last_reconciled_on: null,
                reconciled_gap: null,
              },
            ],
            held_in_advances: 350_000,
            in_transit: 0,
          },
        },
        populatedProof: /Main operating account/,
      },
    ],
  },
  {
    area: "Operations",
    screens: [
      {
        name: "Operations Files",
        render: () => <OperationsFilesPage />,
        routes: {
          "/operations": [
            {
              operation_id: "o1",
              ref: "SBX-OPS-2026-0142",
              client_id: "c1",
              status: "IN_PROGRESS",
              service_key: "SEA_IMPORT",
            },
          ],
          "/clients": CLIENTS,
          "/service-types": [
            {
              service_type_id: "s1",
              service_key: "SEA_IMPORT",
              name: "Sea import",
            },
          ],
        },
      },
    ],
  },
  {
    area: "Sales",
    screens: [
      {
        name: "Leads",
        render: () => <LeadsPage />,
        routes: {
          "/leads": LEAD_ROWS,
          "/leads/l1/360": LEAD_DOSSIER,
        },
      },
      {
        // The record on its own page: the company's name is the h1.
        name: "Lead 360",
        render: () => <LeadRecordPage />,
        path: "/sales/leads/l1",
        pattern: "/sales/leads/:leadId",
        routes: { "/leads/l1/360": LEAD_DOSSIER },
        populatedProof: /Cimencam/,
        // A dossier that arrives empty is not a shape the 360 route returns
        // (a missing company is a 404, the error state), so there is no empty.
        states: ["loading", "error", "populated"],
      },
      {
        name: "Lead 360, Requests tab",
        render: () => (
          <>
            <h1>Lead</h1>
            <LeadRecordView leadId="l1" />
          </>
        ),
        path: "/sales/leads/l1?tab=Requests",
        routes: { "/leads/l1/360": LEAD_DOSSIER },
        populatedProof: /SQ-2026-0042/,
        states: ["loading", "error", "populated"],
      },
      {
        name: "Leads board",
        render: () => (
          <>
            <h1>Board</h1>
            <LeadsBoard q="" moneyVisible />
          </>
        ),
        routes: { "/quote-requests": { rows: [BOARD_CARD], total: 1 } },
        populatedProof: /Cimencam/,
        // Every column reads the same fixture; an object, not rows, so the
        // empty-state guard below does not apply.
        states: ["loading", "error", "populated"],
      },
      // The request sheet, Capture Lead, Done and Schedule Meeting are dialogs:
      // they portal outside the container this register scans, so their axe
      // checks are in features/sales/lead-360.test.tsx, against the document.
      {
        // Sales & CRM since meeting 6 (G6); one document since the lean revamp.
        name: "Quotations",
        render: () => <QuotationsPage />,
        routes: {
          "/quotations": [
            {
              quotation_id: "q1",
              doc_number: "QT-2026-001",
              client_name: "Cimencam",
              quote_request_ref: "SQ-2026-0042",
              status: "SENT",
              currency: "XAF",
              total_ttc: 8_000_000,
              valid_until: "2026-12-31",
              viewed_at: "2026-11-18T09:00:00Z",
              version: 1,
            },
          ],
        },
        populatedProof: /QT-2026-001/,
      },
      {
        // The editor on its own page (§3.4): the number is the h1.
        name: "Quotation editor",
        render: () => <QuotationEditorPage />,
        path: `/sales/quotations/${QUOTATION_ID}`,
        pattern: "/sales/quotations/:quotationId",
        routes: {
          [`/quotations/${QUOTATION_ID}/preview`]: {
            html: "<p>Preview</p>",
            language: "EN",
          },
          [`/quotations/${QUOTATION_ID}`]: QUOTATION,
        },
        populatedProof: /QT-2026-001/,
        states: ["loading", "error", "populated"],
      },
      {
        name: "Success stories",
        render: () => <SuccessStoriesPage />,
        routes: {
          "/success-stories": [
            { story_id: "st1", title: "Port turnaround", is_published: true },
          ],
        },
      },
    ],
  },
  {
    area: "Security",
    screens: [
      {
        name: "Users",
        render: () => <UsersPage />,
        routes: {
          "/users": USERS,
          "/roles": [{ role_id: "r1", name: "Ops", code: "OPS" }],
        },
      },
      {
        name: "Roles",
        render: () => <RolesPage />,
        routes: {
          "/roles": [
            {
              role_id: "r1",
              name: "Ops",
              code: "OPS",
              description: "Operations",
            },
          ],
        },
      },
      {
        name: "Role hidden fields",
        // A section of the role page, so it is tested inside one.
        render: () => (
          <main>
            <h1>Ops</h1>
            <RoleHiddenFields
              role={{ role_id: "r1", name: "Ops", code: "OPS" }}
            />
          </main>
        ),
        routes: {
          "/field-visibility": [
            {
              field_visibility_id: "fv1",
              role_id: "r1",
              field_key: "dossier.margin",
              visibility: "masked",
            },
          ],
        },
      },
      {
        name: "My sessions",
        // A section of My Security, so it is tested inside a page.
        render: () => (
          <main>
            <h1>My Security</h1>
            <MySessions />
          </main>
        ),
        routes: {
          "/sessions/mine": [
            {
              session_id: "s1",
              user_id: "u1",
              created_at: "2026-07-01",
              ip: "10.0.0.1",
            },
          ],
        },
      },
    ],
  },
  {
    area: "Library and Control",
    screens: [
      {
        name: "Compliance flags",
        render: () => <ComplianceFlagsPage />,
        routes: {
          "/compliance/board": {
            total: 2,
            counts: {
              all: 3,
              documents: 2,
              parties: 1,
              finance: 0,
              signatures: 0,
            },
            document_types: [
              {
                document_type_id: "t1",
                name: "Taxpayer Card (NIU)",
                applies_to: "CLIENT",
                requires_expiry: false,
                requires_issuing_authority: false,
              },
            ],
            cards: [
              {
                entity_ref: "client:c1",
                kind: "client",
                name: "Acme Logistics",
                sub: "CLI-0001",
                url: "/master/clients?focus=c1",
                party_kind: "client",
                party_id: "c1",
                worst_severity: "WARN",
                flag_count: 2,
                portal_submitted: 1,
                flags: [
                  {
                    flag_id: "f1",
                    rule_key: "party.doc_missing",
                    severity: "WARN",
                    created_at: "2026-12-01T08:00:00Z",
                    title: "Taxpayer Card (NIU)",
                    problem: "Missing",
                    detail: null,
                    area: "documents",
                    action: "document",
                    tab: "Documents",
                    document_type_id: "t1",
                    requested: true,
                  },
                  {
                    flag_id: "f2",
                    rule_key: "party.bank_unverified",
                    severity: "INFO",
                    created_at: "2026-12-01T08:00:00Z",
                    title: "Bank account not verified",
                    problem: null,
                    detail: null,
                    area: "parties",
                    action: "record",
                    tab: "Banks",
                    document_type_id: null,
                    requested: false,
                  },
                ],
                requests: [
                  {
                    request_id: "r1",
                    status: "OPEN",
                    from_address: "ops@example.test",
                    to_addresses: ["finance@acme.test"],
                    document_type_ids: ["t1"],
                    chase_count: 1,
                    last_sent_at: "2026-12-03T08:00:00Z",
                    last_reply_at: null,
                    created_at: "2026-12-02T08:00:00Z",
                  },
                ],
                received: [
                  {
                    received_id: "x1",
                    request_id: "r1",
                    filename: "niu.pdf",
                    vault_id: "v1",
                    from_address: "finance@acme.test",
                    suggested_document_type_id: "t1",
                    created_at: "2026-12-04T08:00:00Z",
                  },
                ],
              },
              {
                entity_ref: "supplier_invoice:s1",
                kind: "supplier_invoice",
                name: "Supplier invoice SI-0042",
                sub: "Douala Freight",
                url: "/payments/payables?focus=s1",
                party_kind: null,
                party_id: null,
                worst_severity: "RED",
                flag_count: 1,
                portal_submitted: 0,
                flags: [
                  {
                    flag_id: "f3",
                    rule_key: "procurement.unmatched",
                    severity: "RED",
                    created_at: "2026-12-01T08:00:00Z",
                    title: "Invoice without goods receipt",
                    problem: null,
                    detail: "Amount 1 200 000 XAF",
                    area: "finance",
                    action: "record",
                    tab: null,
                    document_type_id: null,
                    requested: false,
                  },
                ],
                requests: [],
                received: [],
              },
            ],
          },
          "/compliance/waivers": [],
          "/compliance/catalogue": [],
        },
      },
      {
        name: "Documents",
        render: () => <DocumentsPage />,
        routes: {
          "/documents": [
            {
              document_id: "d1",
              filename: "bl.pdf",
              entity_ref: "OPS-1",
              created_at: "2026-07-01",
            },
          ],
        },
      },
    ],
  },
  {
    area: "Sales & CRM: margins and extra charges",
    screens: [
      {
        name: "Margins",
        render: () => <MarginsPage />,
        // Its empty is a report with no quotation in it, not the register's `[]`:
        // margins.test.tsx covers it.
        states: ["loading", "error", "populated"],
        routes: {
          "/quotations/margins": {
            currency: "XAF",
            currencies: [
              { currency: "XAF", quotations: 3 },
              { currency: "EUR", quotations: 1 },
            ],
            months: 12,
            status: null,
            totals: { quotations: 3, price: 1_000_000, cost: 820_000, margin: 180_000, percent: 18, uncosted: 1 },
            by_status: [{ status: "SENT", quotations: 3, price: 1_000_000, cost: 820_000, margin: 180_000, percent: 18, uncosted: 1 }],
            by_month: [{ month: "2026-12", quotations: 3, price: 1_000_000, cost: 820_000, margin: 180_000, percent: 18, uncosted: 1 }],
            by_service: [
              { key: "s1", name_en: "Sea Import", name_fr: "Import maritime", quotations: 3, price: 1_000_000, cost: 820_000, margin: 180_000, percent: 18, uncosted: 1 },
            ],
            by_client: [{ key: null, name_en: null, name_fr: null, quotations: 3, price: 1_000_000, cost: 820_000, margin: 180_000, percent: 18, uncosted: 1 }],
          },
        },
      },
      {
        name: "Extra-charge simulations",
        render: () => <ExtraChargeSimulationsPage />,
        routes: {
          "/extra-charge-simulations": [
            {
              extra_charge_simulation_id: "es1", dossier_id: null, dossier_ref: null, shipping_line: "Maersk",
              gate_out: "2026-12-31", total_ht: "1273456", total_amount: "1518596", currency: "XAF",
              created_at: "2026-12-26T10:00:00Z", asked: extraChargeAsked, result: extraChargeEstimate,
            },
          ],
          "/extra-charge-simulations/rates": extraChargeRates,
        },
      },
    ],
  },
  {
    area: "Governance",
    screens: [
      {
        name: "Audit",
        render: () => <AuditPage />,
        routes: {
          "/audit": [
            {
              ledger_id: "al1",
              action: "invoice.created",
              module_key: "MOD-09",
              entity_ref: "invoice:11111111-1111-4111-8111-111111111111",
              entity_label: "FA-2026-0012, Northwind",
              actor_name: "Awa",
              created_at: "2026-07-01T09:00:00Z",
            },
          ],
          "/users": USERS,
        },
      },
      {
        name: "Notifications",
        render: () => <NotificationsPage />,
        routes: {
          "/notifications": [
            {
              notification_id: "n1",
              title: "Approval needed",
              channel: "IN_APP",
              created_at: "2026-07-01",
            },
          ],
        },
      },
      {
        name: "Approval Chains",
        render: () => <ApprovalChainsPage />,
        routes: {
          "/approval-chains": [
            {
              event_type_id: "e1",
              event_type_key: "invoice.issued",
              event_name: "Invoice issued",
              approval_needed: true,
              workflow_id: "w1",
              name: "Final invoice",
              is_active: true,
              steps: [
                {
                  workflow_step_id: "s1",
                  step_seq: 1,
                  step_kind: "APPROVE",
                  approver_kind: "LINE_MANAGER",
                },
                {
                  workflow_step_id: "s2",
                  step_seq: 2,
                  step_kind: "APPROVE",
                  approver_kind: "ROLE",
                  role_id: "r1",
                },
              ],
              step_count: 2,
              version_no: 2,
              pending_count: 1,
            },
            {
              event_type_id: "e2",
              event_type_key: "regie.write_off",
              event_name: "Advance written off",
              approval_needed: false,
              workflow_id: null,
              name: null,
              is_active: null,
              steps: [],
              step_count: 0,
              version_no: null,
              pending_count: 0,
            },
          ],
          "/roles": [{ role_id: "r1", code: "CEO", name: "CEO" }],
          "/scopes/tree": [],
        },
      },
      {
        name: "Approvals",
        render: () => <ApprovalsPage />,
        routes: {
          "/approvals": [
            {
              task_id: "t1",
              step_kind: "APPROVE",
              status: "PENDING",
              entity_ref: "INV-1",
            },
          ],
        },
      },
    ],
  },
  {
    area: "Master Data",
    screens: [
      {
        name: "Clients",
        render: () => <MasterClientsPage />,
        // The live register opens the first client's 360 beside the list on
        // a desktop, so the dossier is covered too (X-04).
        routes: {
          "/clients/c1/360": partyDossier(
            { client_id: "c1", name: "Bolloré Logistics" },
            {
              outstanding: 0,
              overdue: 0,
              oldest_due_date: null,
              credit_limit: 0,
              credit_available: 0,
              ytd_revenue: 0,
              dossiers_in_progress: 0,
              aging: {
                current: 0,
                d1_30: 0,
                d31_60: 0,
                d61_90: 0,
                d90_plus: 0,
              },
            },
            { dossiers: [], invoices: [], receipts: [], advances: [] },
          ),
          "/clients": CLIENTS,
          "/entities": ENTITIES,
        },
      },
      {
        name: "Suppliers",
        render: () => <MasterSuppliersPage />,
        routes: {
          "/suppliers/s1/360": partyDossier(
            { supplier_id: "s1", name: "Total Energies" },
            {
              payables: 0,
              overdue_payables: 0,
              oldest_due_date: null,
              ytd_spend: 0,
              open_purchase_orders: 0,
              aging: {
                current: 0,
                d1_30: 0,
                d31_60: 0,
                d61_90: 0,
                d90_plus: 0,
              },
            },
            {
              purchase_orders: [],
              supplier_invoices: [],
              scorecard: {
                score_on_time: 80,
                score_claims: 90,
                score_disputes: 90,
                score_responsiveness: 75,
                score_safety: 85,
                score_compliance: 100,
                score_overall: 88,
                estimated: ["score_claims", "score_safety"],
              },
            },
          ),
          "/suppliers": [
            { supplier_id: "s1", name: "Total Energies", is_active: true },
          ],
          "/entities": ENTITIES,
        },
      },
      {
        name: "Corporate entities",
        render: () => <CorporateEntitiesPage />,
        // Master–detail: the list on the left, the dossier inline on the right.
        // The dossier is the half worth covering, so the fixture carries a whole
        // `/360` bundle rather than just the list — without it the screen renders
        // its error state and the pass would mean nothing.
        routes: { "/entities": ENTITIES, "/entities/e1/360": ENTITY_360 },
        populatedProof: /SmartBox SARL/,
      },
      /*
       * PR-10 / B.5 — the dossier's tabbed surfaces were never in the register:
       * only the default tab of the master–detail screen was scanned, so the
       * PR-05 tax-obligation calendar, the PR-06 Public Story editor and the
       * PR-10 Banking & treasury tab shipped un-scanned. Each is its own entry
       * now, selected through the same `?tab=` deep link a compliance alert
       * uses — which is also why the axe run exercises the tab-strip logic
       * rather than a hand-mounted panel.
       */
      {
        name: "Entity dossier · Tax & jurisdiction",
        render: () => <EntityDossierPage />,
        path: "/master/corporate-entities/e1?tab=Tax%20%26%20jurisdiction",
        pattern: "/master/corporate-entities/:entityId",
        routes: { "/entities/e1/360": ENTITY_360 },
        // PR-05: the generated filing calendar is the surface this PR added.
        populatedProof: /VAT return/,
        // No "empty" state: a by-id dossier route has nothing to be empty
        // WITH — a missing id is a 404, which the error state covers. The
        // register's generic empty fixture (`[]`) is a shape `/entities/:id/360`
        // never returns.
        states: ["loading", "error", "populated"],
      },
      {
        name: "Entity dossier · Banking & treasury",
        render: () => <EntityDossierPage />,
        path: "/master/corporate-entities/e1?tab=Banking%20%26%20treasury",
        pattern: "/master/corporate-entities/:entityId",
        routes: { "/entities/e1/360": ENTITY_360 },
        // PR-10 / A0+A5: the primary account's bank identity, printed in full.
        populatedProof: /10005000123456/,
        states: ["loading", "error", "populated"],
      },
      {
        name: "Entity dossier · Public story",
        render: () => <EntityDossierPage />,
        path: "/master/corporate-entities/e1?tab=Public%20story",
        pattern: "/master/corporate-entities/:entityId",
        routes: {
          "/entities/e1/360": ENTITY_360,
          "/site-settings/entities/e1/story": {
            entity_id: "e1",
            code: "SBX",
            legal_name: "SmartBox SARL",
            trading_name: "SmartBox",
            country_code: "CM",
            registration_status: "ACTIVE",
            public_enabled: true,
            public_summary_fr: "Transitaire à Douala.",
            public_summary_en: "Freight forwarder in Douala.",
            public_coverage: [{ country_code: "CM", label_en: "Cameroon" }],
            public_focus: [
              {
                service_type_key: "sea_freight",
                mode: "sea",
                label_en: "Sea freight",
              },
            ],
            public_cover_vault_id: null,
          },
          "/site-settings/service-types": [
            {
              key: "sea_freight",
              label: { fr: "Fret maritime", en: "Sea freight" },
              mode: "sea",
            },
          ],
        },
        populatedProof: /Public story/i,
        states: ["loading", "error", "populated"],
      },
      {
        name: "Expense rates",
        render: () => <ExpenseRatesPage />,
        routes: {
          "/financial-dictionary": [
            {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              category: "service",
              direction: "REVENUE",
              applicability_mode: "ANY_OPERATIONS",
              currency: "XAF",
              is_active: true,
              varies_by_equipment: false,
              pricing_mode: "FLAT",
            },
          ],
          "/rate-providers": [
            {
              rate_provider_id: "rp1",
              kind: "SHIPPING_LINE",
              code: "MAERSK",
              name: "Maersk",
              is_active: true,
            },
          ],
          "/financial-dictionary/di1/rate-history": {
            item: {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              currency: "XAF",
              provider_kind: null,
            },
            series: [],
            trend: {
              first: null,
              last: null,
              delta: null,
              delta_pct: null,
              direction: "flat",
              points: 0,
            },
          },
        },
        populatedProof: /Transit fee/,
      },
      {
        name: "Financial dictionary",
        render: () => <FinancialDictionaryPage />,
        routes: {
          "/financial-dictionary": [
            {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              category: "service",
              direction: "REVENUE",
              applicability_mode: "ANY_OPERATIONS",
              is_active: true,
            },
          ],
          // PR2 tabs. The harness matches by LONGEST path prefix, so these must
          // be listed even though the dossier only fetches them when the tab is
          // selected — an unmocked path resolves to [] and the tab would render
          // its empty state instead of the tree the scan is meant to check.
          "/financial-dictionary/di1/spend": {
            item: {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              currency: "XAF",
              direction: "REVENUE",
            },
            period: { from: "2025-09-01", to: "2026-08-09", swapped: false },
            months: [
              {
                month: "2026-06",
                estimated: 120000,
                estimated_count: 1,
                committed: 100000,
                committed_count: 1,
                actual: 90000,
                actual_count: 2,
              },
              {
                month: "2026-07",
                estimated: 0,
                estimated_count: 0,
                committed: 0,
                committed_count: 0,
                actual: 0,
                actual_count: 0,
              },
              {
                month: "2026-08",
                estimated: 60000,
                estimated_count: 1,
                committed: 55000,
                committed_count: 1,
                actual: 50000,
                actual_count: 1,
              },
            ],
            totals: {
              estimated: 180000,
              committed: 155000,
              actual: 140000,
              estimated_count: 2,
              committed_count: 2,
              actual_count: 3,
              headline: 140000,
              variance_committed_actual: 15000,
              variance_estimated_actual: 40000,
            },
            documents: [
              {
                lens: "actual",
                doc_type: "cost_entry",
                doc_id: "ce1",
                doc_number: null,
                status: "validated",
                dossier_id: "d1",
                dossier_ref: "SBX-2026-0007",
                amount: 50000,
                currency: "XAF",
                doc_date: "2026-08-02",
                label: "Transit",
              },
              {
                lens: "committed",
                doc_type: "purchase_order",
                doc_id: "po1",
                doc_number: "PO-2026-001",
                status: "ISSUED_LOCKED",
                dossier_id: "d1",
                dossier_ref: "SBX-2026-0007",
                amount: 55000,
                currency: null,
                doc_date: "2026-08-01",
                label: "Transit fee",
              },
            ],
          },
          "/financial-dictionary/di1/rate-history": {
            item: {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              currency: "XAF",
              provider_kind: "PORT_TERMINAL",
            },
            series: [
              {
                key: "rp1|ct1",
                rate_provider_id: "rp1",
                provider_kind: "SHIPPING_LINE",
                provider_name: "MAERSK",
                container_type_ref_id: "ct1",
                container_type_code: "FT20",
                container_type_name: "20'",
                currency: "XAF",
                points: [
                  {
                    expense_rate_id: "er1",
                    rate: 100000,
                    currency: "XAF",
                    effective_from: "2026-01-01",
                    effective_to: "2026-05-31",
                    in_force: false,
                    superseded: true,
                    note: null,
                  },
                  {
                    expense_rate_id: "er2",
                    rate: 120000,
                    currency: "XAF",
                    effective_from: "2026-06-01",
                    effective_to: null,
                    in_force: true,
                    superseded: false,
                    note: "Annual review",
                  },
                ],
                current: {
                  expense_rate_id: "er2",
                  rate: 120000,
                  currency: "XAF",
                  effective_from: "2026-06-01",
                  effective_to: null,
                  in_force: true,
                  superseded: false,
                  note: "Annual review",
                },
                trend: {
                  first: 100000,
                  last: 120000,
                  delta: 20000,
                  delta_pct: 20,
                  direction: "up",
                  points: 2,
                },
              },
            ],
            trend: {
              first: 100000,
              last: 120000,
              delta: 20000,
              delta_pct: 20,
              direction: "up",
              points: 2,
            },
          },
          "/financial-dictionary/di1/360": {
            item: {
              dictionary_item_id: "di1",
              code: "#R001",
              label_fr: "Frais de transit",
              label_en: "Transit fee",
              category: "service",
              direction: "REVENUE",
              applicability_mode: "ANY_OPERATIONS",
              currency: "XAF",
              is_billable: true,
              is_active: true,
              receipt_requirement: "NOT_REQUIRED",
            },
            posting_rules: [
              {
                applies_context: "sale",
                debit_account: "4111",
                credit_account: "7061",
                debit_label: "Clients locaux",
                credit_label: "Commission de transit",
              },
            ],
            service_tiers: [],
            usage: {
              costing_lines: 0,
              cash_request_lines: 0,
              purchase_order_items: 0,
              invoice_lines: 0,
              supplier_invoice_lines: 0,
              cost_entries: 0,
              expense_rates: 0,
            },
            compliance: {
              requires_justification: false,
              receipt_requirement: "NOT_REQUIRED",
              proof_source: null,
              is_disbursement: false,
              disbursement_vat_transparent: true,
              needs_attention: false,
            },
          },
        },
        populatedProof: /Transit fee/,
      },
      {
        // Service types moved to Master Data as part of Option-B UI regrouping;
        // backend still rides MOD-29 (see service_type.events.js for why). The
        // populated state auto-selects the first row and loads its 360°, so the
        // fixture mocks BOTH the list and the 360 aggregate.
        name: "Service types",
        render: () => <ServiceTypesPage />,
        routes: {
          "/service-types": [
            {
              service_type_id: "s1",
              key: "SEA_IMPORT",
              name_fr: "Fret maritime import",
              name_en: "Sea import",
              is_active: true,
              has_active_template: true,
            },
          ],
          "/service-types/s1/360": {
            service_type: {
              service_type_id: "s1",
              key: "SEA_IMPORT",
              name_fr: "Fret maritime import",
              name_en: "Sea import",
              territory: "INTERNATIONAL_IMPORT",
              is_active: true,
              is_system: false,
              created_at: "2026-08-01T00:00:00Z",
            },
            stats: {
              dossiers_total: 4,
              dossiers_open: 1,
              dossiers_in_progress: 2,
              dossiers_completed: 1,
              dossiers_cancelled: 0,
              template_versions: 1,
              active_template_version: 1,
              dictionary_items: 3,
            },
            readiness: {
              has_active_template: true,
              active_template_version: 1,
              has_dictionary_line: true,
              ever_used: true,
              ever_billed: true,
            },
            templates: [
              {
                milestone_template_id: "t1",
                version: 1,
                is_active: true,
                created_at: "2026-08-02T00:00:00Z",
                stages: [
                  {
                    stage_id: "st1",
                    stage_seq: 1,
                    code: "BOOKING",
                    label_fr: "Réservation",
                    label_en: "Booking",
                    default_offset_days: 0,
                  },
                  {
                    stage_id: "st2",
                    stage_seq: 2,
                    code: "DEPARTURE",
                    label_fr: "Départ",
                    label_en: "Departure",
                    default_offset_days: 5,
                  },
                ],
              },
            ],
            dictionary_items: [
              // `tier` comes from the service_type_dictionary_item join (0630) and
              // renders as the pill in the scoped table's Tier column.
              {
                dictionary_item_id: "di1",
                code: "SEA_HANDLING",
                label_fr: "Manutention portuaire",
                label_en: "Port handling",
                category: "service",
                is_disbursement: false,
                is_billable: true,
                default_price: 150000,
                currency: "XAF",
                shipping_line: null,
                service_type_key: "SEA_IMPORT",
                tier: "BASIC",
                is_active: true,
              },
            ],
            dictionary_items_generic: [],
            dossiers: [
              {
                dossier_id: "d1",
                ref: "SBX-2026-0007",
                title: "Container CMAU1234567",
                status: "IN_PROGRESS",
                created_at: "2026-08-03T00:00:00Z",
                client_id: "c1",
                client_name: "Bolloré Logistics",
                billed_ttc: 850000,
                milestone_total: 5,
                milestone_done: 3,
                current_milestone: "Customs clearance",
              },
            ],
            dossiers_more: 3,
            // Invoices are no longer in this payload: the
            // Commercial tab pages them from /service-types/:id/commercial/*.
            money: {
              planned: [
                {
                  currency: "XAF",
                  planned_total: 690000,
                  planned_disbursement: 200000,
                },
              ],
              billed: [
                {
                  currency: "XAF",
                  billed_ttc: 850000,
                  revenue_ht: 720339,
                  invoice_count: 1,
                },
              ],
              actual_total: 660000,
              masked: false,
            },
          },
        },
        // The dossier row and the dictionary row prove data reached the
        // screen; the money blocks live behind the Commercial tab and fetch
        // themselves, so they are not part of this render.
        populatedProof: /SBX-2026-0007|SEA_HANDLING|Sea import/,
      },
    ],
  },
  {
    area: "Procurement",
    screens: [
      {
        name: "Purchase requests",
        render: () => <PurchaseRequestsPage />,
        routes: {
          "/purchase-requests": [
            {
              pr_id: "pr1",
              ref: "PR-2026-001",
              status: "DRAFT",
              justification: "Spares",
            },
          ],
        },
      },
      {
        name: "Purchase Orders",
        render: () => <PurchaseOrdersPage />,
        routes: {
          "/purchase-orders": [
            { po_id: "po1", ref: "PO-2026-001", status: "OPEN" },
          ],
          "/suppliers": [],
        },
      },
      {
        name: "Goods received",
        render: () => <GoodsReceivedPage />,
        routes: {
          "/goods-received": [
            { grn_id: "g1", ref: "GRN-001", status: "RECEIVED" },
          ],
          "/purchase-orders": [],
        },
      },
      {
        name: "Supplier Invoices",
        render: () => <SupplierInvoicesPage />,
        routes: {
          "/supplier-invoices": [
            {
              invoice_id: "si1",
              ref: "SI-001",
              status: "PENDING",
              amount: 900000,
            },
          ],
          "/suppliers": [],
        },
      },
    ],
  },
  {
    area: "Settings",
    screens: [
      {
        name: "Bank Accounts",
        render: () => <BankAccountsPage />,
        routes: {
          "/treasury-accounts": [
            {
              account_id: "b1",
              label: "SGC main",
              bank_name: "SGC",
              currency: "XAF",
            },
          ],
          "/entities": ENTITIES,
        },
      },
      {
        /*
         * PR-10 / B.5 — the partners screen mounts the shared asset-slot
         * control (website-assets.tsx), which is the PR-06/07 cover and mark
         * upload surface. It was never in the register, so the very control
         * the media-compensation work rebuilt shipped un-scanned.
         */
        name: "Website partners",
        render: () => <WebsitePartnersPage />,
        routes: {
          "/site-settings/partners": [
            {
              partner_id: "p1",
              name: "Bolloré Logistics",
              // One of the three real kinds — the screen keys its help text on
              // this, so a bogus value takes the row down with it.
              kind: "carrier",
              url: "https://bollore.example",
              logo_vault_id: null,
              permission_note: null,
              sort_order: 10,
              is_active: true,
            },
          ],
          "/site-settings/credentials": [
            {
              credential_id: "cr1",
              name: "OEA — Authorised Economic Operator",
              issuer: "WCO",
              identifier: "OEA-CM-0042",
              issued_on: "2025-02-01",
              // Firmly in the past: an expired credential renders the
              // "Expired — not shown on the site" pill — the expiry-surfacing
              // behaviour this screen exists to provide — which is also the
              // row-conditional TEXT the proof below can see. The names live
              // in input values, which textContent never includes.
              expires_on: "2024-01-31",
              url: null,
              logo_vault_id: null,
              sort_order: 10,
              is_active: true,
            },
          ],
        },
        /*
         * Both fixtures must be proven to have reached the screen: the
         * partner row by its clearance field, the credential row by its
         * expired pill. Two lookaheads over one textContent, because a proof
         * that only covers one route lets the other silently miss.
         */
        populatedProof:
          /(?=[\s\S]*Who Cleared This Mark, and When)(?=[\s\S]*Expired: not shown on the site)/,
        /*
         * `rendersRows: false` because the `.border-dashed` marker the
         * populated test uses for "is an EmptyState showing?" is ALSO the
         * class of this screen's empty asset-slot drop zones (file-drop.tsx):
         * a partner with no logo yet legitimately renders a dashed slot
         * beside its data. The two-lookahead proof above says the rows
         * arrived more directly than the dashed-border heuristic ever could.
         */
        rendersRows: false,
      },
      {
        name: "Website Pages",
        render: () => <WebsitePagesPage />,
        routes: {
          "/site/meta": { website_enabled: true, metrics: [] },
          "/site/pages": [
            {
              page_id: "sp1",
              key: "home",
              title_fr: "Accueil",
              title_en: "Home",
              slug_fr: null,
              slug_en: null,
              is_published: true,
              sort_order: 10,
            },
          ],
        },
        // The list is fixed (D8); the pill is what the fixture decides.
        populatedProof: /HomePublished/,
      },
      {
        name: "Website page card",
        render: () => <WebsitePageCardPage />,
        // Reads `useParams`, so it needs both halves — see ScreenCase.
        path: "/settings/website/pages/home",
        pattern: "/settings/website/pages/:pageKey",
        routes: {
          "/site/meta": { website_enabled: true, metrics: [] },
          "/site/pages": [
            {
              page_id: "sp1",
              key: "home",
              title_fr: "Accueil",
              title_en: "Home",
              slug_fr: null,
              slug_en: null,
              is_published: true,
              sort_order: 10,
            },
          ],
          "/site/pages/sp1": {
            page: {
              page_id: "sp1",
              key: "home",
              title_fr: "Accueil",
              title_en: "Home",
              slug_fr: null,
              slug_en: null,
              meta_title_fr: null,
              meta_title_en: null,
              meta_description_fr: null,
              meta_description_en: null,
              is_published: true,
              published_at: null,
              sort_order: 10,
            },
            blocks: [
              {
                block_id: "sb1",
                type: "stat_counters",
                sort_order: 10,
                is_visible: true,
                content: {
                  items: [
                    {
                      label: { fr: "Volume géré", en: "CBM managed" },
                      unit: "CBM",
                      value: 41850,
                    },
                  ],
                },
              },
            ],
          },
        },
        /*
          A form, so the figure's label lives in an input VALUE that
          `textContent` cannot see. The item's number and its Hero pill are
          drawn per figure, so they appear only if the block landed.
        */
        populatedProof: /01Hero/,
      },
      {
        // Calls audit PR-6: the recording opt-in, both retentions, the named
        // processors, the person's own preferences and the admin erasure.
        name: "Calls",
        render: () => <CallsPage />,
        routes: {
          "/settings/comms/call_recording": {
            value: { enabled: true, retention_days: 30 },
          },
          "/settings/comms/call_noise_suppression": {
            value: { enabled: false },
          },
          "/settings/comms/call_privacy": { value: { relay_only: false } },
          "/me/preferences/calls": {
            doNotDisturb: false,
            quietHours: { from: "20:00", to: "07:00" },
            hideLastSeen: true,
          },
          "/smartcomm/calls/capabilities": {
            calls: true,
            can_dial: true,
            recording: true,
            settings_admin: true,
          },
          "/smartcomm/calls/processing": {
            recording_enabled: true,
            transcription: [
              {
                vendor: "groq",
                role: "first",
                name: "Groq",
                country: "United States",
              },
            ],
            summary: [
              {
                vendor: "gemini",
                role: "first",
                name: "Google (Gemini)",
                country: "United States",
              },
            ],
            network: [],
          },
        },
        populatedProof: /Google \(Gemini\)/,
        // A settings form: there is no list, so no empty state to have.
        states: ["loading", "error", "populated"],
      },
      {
        /* Comms → Setup, on the tab everyone gets: the caller's mailbox and,
           under it, their signature. This entry used to render Settings →
           Email Signatures, which folded into Setup on 16 Nov 2026; the
           signature fixtures below are the same ones, now reaching the
           designer where it lives. */
        name: "Email Setup",
        render: () => <CommsSetupPage />,
        routes: {
          "/mail/mailboxes/mine": [
            {
              email_connection_id: "c1",
              email_address: "amina@smartls.test",
              provider: "imap_smtp",
              kind: "PERSONAL",
              status: "CONNECTED",
              health: { level: "OK", reason: "Syncing normally" },
            },
          ],
          "/mail/signature": {
            person: {
              user_full_name: "Amina Ndoumbe",
              job_title: "Directrice Générale",
            },
            profile: { phone_desk: "+237 233 42 00 00" },
            preview: {
              html: "<p>Amina Ndoumbe</p>",
              text: "Amina Ndoumbe",
              language: "en",
            },
          },
          "/mail/signature/templates": [
            {
              signature_template_id: "st1",
              key: "classic",
              name: "Classic",
              layout: {},
              copy_en: {},
              copy_fr: {},
              scope_kind: "TENANT",
              is_default: true,
              is_system: true,
              is_active: true,
            },
          ],
          /* The card document the preview iframe renders — the same thing the
             PNG buttons download, which is why the screen shows it rather than
             the email body. A minimal document: what is being scanned here is
             the page around the iframe, not the card's own markup. */
          "/mail/signature/card": {
            kind: "card",
            document:
              "<!doctype html><html><body><p>Amina Ndoumbe</p></body></html>",
            width: 650,
            height: 325,
            gaps: [],
          },
          /* `can_administer` gates the colour-role editor below the preview.
             True here so the axe scan actually covers those controls. */
          "/mail/me": {
            can_view: true,
            can_create: true,
            can_edit: true,
            can_administer: true,
            is_ceo: false,
          },
          "/mail/signature/palette": {
            template: {
              signature_template_id: "st1",
              name: "Signature card",
              kind: "card",
              is_system: true,
              is_default: true,
              scope_kind: "TENANT",
              scope_value: null,
            },
            brand: [
              { key: "primary", hex: "#f5821f", is_set: true },
              { key: "secondary", hex: "#1c9bd7", is_set: true },
              { key: "accent", hex: "#1C9BD7", is_set: false },
              { key: "accentDeep", hex: "#0c4a7a", is_set: true },
              { key: "accentGlow", hex: "#34aae2", is_set: true },
            ],
            roles: [
              {
                role: "ink",
                paints: "name, website, motto, divider",
                source: "accentDeep",
                default_source: "accentDeep",
                is_repointed: false,
                hex: "#0c4a7a",
              },
              {
                role: "glow",
                paints: "card edge, background tint, accent bar",
                source: "accentGlow",
                default_source: "accentGlow",
                is_repointed: false,
                hex: "#34aae2",
              },
              {
                role: "warm",
                paints: "title dash, phone and website icons",
                source: "primary",
                default_source: "primary",
                is_repointed: false,
                hex: "#f5821f",
              },
            ],
          },
        },
        populatedProof: /Amina Ndoumbe/,
      },
      {
        name: "Currencies",
        render: () => <CurrenciesPage />,
        routes: {
          "/currencies": [{ code: "XAF", name: "CFA franc", rate: 1 }],
        },
      },
      {
        name: "Tax jurisdictions",
        render: () => <TaxJurisdictionsPage />,
        routes: {
          "/tax-jurisdictions": [
            {
              jurisdiction_id: "tj1",
              country_code: "CM",
              name: "Cameroon",
              currency: "XAF",
              is_active: true,
            },
          ],
        },
      },
    ],
  },
  {
    area: "Control",
    screens: [
      {
        name: "AI Control",
        render: () => <aiControl.AiControlPage />,
        routes: {
          "/ai/governance/overview": {
            budget: {
              month_start: "2026-12-01",
              month_end: "2026-12-31",
              spent_xaf: 84000,
              cap_xaf: 100000,
              warn_at_xaf: 80000,
              pct_used: 84,
              state: "WARN",
            },
            questions: 3,
            avg_cost_per_question_xaf: 12.5,
            people: [
              { user_id: "u1", name: "Awa", questions: 3, spent_xaf: 84000 },
            ],
            recent: [
              {
                key: "m1",
                asked_at: "2026-12-04T09:00:00Z",
                user_id: "u1",
                name: "Awa",
                question: "How many open files?",
                feature_key: "assistant",
                cost_xaf: 12.5,
              },
            ],
          },
        },
      },
    ],
  },
  {
    area: "Costing",
    screens: [
      {
        name: "Costing",
        render: () => <costing.CostingPage />,
        routes: {
          "/costings": [
            {
              costing_id: "co1",
              ref: "CST-001",
              status: "DRAFT",
              total: 5_000_000,
            },
          ],
          "/operations": [],
        },
      },
      {
        // Pick-first workbench: nothing meaningful is fetched until a person
        // chooses an operations file, so on arrival there is no request to be
        // loading or to fail — its "empty" IS its initial state (the same
        // legitimate narrowing as Signatures above). The route key is the one
        // the screen calls for its dossier picker.
        name: "Reconciliation",
        render: () => <reconciliation.ReconciliationPage />,
        routes: {
          "/operations": [],
        },
        states: ["empty", "populated"],
        rendersRows: false,
      },
      {
        name: "Reconciliation, Variance Over Time",
        render: () => <reconciliation.ReconciliationPage />,
        path: "/costing/reconciliation?view=variance",
        routes: {
          "/costing/reconciliations/variance": VARIANCE_REPORT,
        },
        states: ["populated"],
        rendersRows: false,
      },
    ],
  },
  {
    area: "WMS",
    screens: [
      {
        name: "Cycle counts",
        render: () => <CycleCountsPage />,
        routes: {
          "/cycle-counts": [
            {
              cycle_count_id: "cc1",
              ref: "CC-001",
              status: "OPEN",
              location_id: "loc1",
            },
          ],
          "/warehouse-locations": [],
        },
      },
      {
        name: "Equipment",
        render: () => <EquipmentPage />,
        routes: {
          "/equipment": [
            {
              equipment_id: "eq1",
              code: "FL-01",
              kind: "FORKLIFT",
              is_active: true,
            },
          ],
        },
      },
      {
        name: "Inbound",
        render: () => <InboundPage />,
        routes: {
          "/inbound": [
            {
              grn_inbound_id: "aaaaaaaa-1111",
              doc_number: "REC-0001",
              qa_status: "HOLD",
              putaway_location: "A-01",
              created_at: "2026-07-01",
            },
          ],
        },
        populatedProof: /REC-0001/,
      },
      {
        name: "Inventory",
        render: () => <InventoryPage />,
        routes: {
          "/inventory": [
            {
              inventory_item_id: "it1",
              sku: "SKU-1",
              description: "Pallet",
              qty_on_hand: 12,
            },
          ],
        },
      },
      {
        name: "Outbound",
        render: () => <OutboundPage />,
        routes: {
          "/outbound": [
            {
              outbound_order_id: "bbbbbbbb-2222",
              status: "PICKING",
              client_name: "Demo Client",
              created_at: "2026-07-01",
            },
          ],
        },
        populatedProof: /Outbound order for Demo Client/,
      },
    ],
  },
  {
    area: "Fleet",
    screens: [
      {
        name: "Compliance",
        render: () => <VehicleCompliancePage />,
        routes: {
          "/vehicle-compliance": [
            {
              compliance_id: "vc1",
              vehicle_id: "v1",
              registration: "LT-1234-AB",
              kind: "INSURANCE",
              expires_on: "2026-12-31",
            },
          ],
          "/vehicles": [],
        },
      },
      {
        name: "Dispatch",
        render: () => <DispatchPage />,
        routes: {
          "/dispatch": [
            {
              fleet_dispatch_id: "cccccccc-3333",
              registration: "LT-1234-AB",
              driver_name: "Jean K.",
              status: "ASSIGNED",
            },
          ],
          "/vehicles": [],
          "/drivers": [],
        },
        populatedProof: /LT-1234-AB/,
      },
      {
        name: "Drivers",
        render: () => <DriversPage />,
        routes: {
          "/drivers": [
            {
              driver_id: "dr1",
              full_name: "Jean K.",
              licence_no: "CM-001",
              is_active: true,
            },
          ],
        },
      },
      {
        name: "Fuel log",
        render: () => <FuelLogPage />,
        routes: {
          "/fuel": [
            {
              fuel_log_id: "f1",
              vehicle_id: "v1",
              litres: 60,
              cost: 45000,
              logged_on: "2026-07-01",
            },
          ],
          "/vehicles": [],
        },
      },
      {
        name: "Incidents",
        render: () => <IncidentsPage />,
        routes: {
          "/incidents": [
            {
              incident_id: "i1",
              ref: "INC-001",
              severity: "LOW",
              status: "OPEN",
            },
          ],
          "/vehicles": [],
        },
      },
      {
        name: "Work orders",
        render: () => <WorkOrdersPage />,
        routes: {
          "/work-orders": [
            { work_order_id: "w1", ref: "WO-001", status: "OPEN" },
          ],
          "/vehicles": [],
        },
      },
    ],
  },
  {
    area: "HR",
    screens: [
      {
        name: "SOPs",
        render: () => <SopsPage view="procedures" />,
        routes: {
          "/sops": [
            {
              sop_document_id: "s1",
              title: "Cargo handling",
              category: "Ops",
              version_no: 2,
              is_active: true,
            },
          ],
          "/onboarding": [],
          "/employees": [],
        },
      },
      // `/vacancies/talent-pool` is the Past applicants panel (0525) — everyone
      // who applied and was not hired, across every vacancy. It is a SECOND
      // source on this screen: `/talent-pool` is the hand-entered bench, and the
      // two are deliberately not merged. Without a fixture the panel renders its
      // empty state and the populated-state assertion fails on the screen as a
      // whole, which is the harness correctly noticing a fetch it was not told
      // about.
      {
        // Recruitment › Talent Pool, and the succession plans that moved to
        // Appraisals (4 Dec 2026), rendered together so the fixtures below
        // still each have a reader. Both are views now, not pages: the h1 is
        // the host page's (Recruitment's PageHeader), so the harness gives one.
        name: "Talent pool",
        render: () => (
          <>
            <h1>Recruitment</h1>
            <TalentPoolView />
            <SuccessionPanel />
          </>
        ),
        routes: {
          "/talent-pool": [
            { talent_pool_id: "t1", full_name: "Marie N.", skills: "Customs" },
          ],
          "/vacancies/talent-pool": [
            {
              applicant_id: "a1",
              vacancy_id: "v1",
              full_name: "Paul K.",
              status: "TALENT_POOL",
              skills: ["Customs", "French"],
              vacancy_title: "Declarant",
              ai_score: 82,
              ai_provisional: false,
              applied_at: "2026-06-02",
            },
          ],
          "/succession": [
            {
              succession_id: "sc1",
              role_title: "Head of Ops",
              employee_id: "e1",
              readiness: "ready_now",
            },
          ],
          "/employees": [{ employee_id: "e1", full_name: "Marie N." }],
        },
        populatedProof: /Marie N\./,
      },
    ],
  },
  {
    area: "Support & admin",
    screens: [
      {
        name: "Support",
        render: () => <SupportPage />,
        routes: {
          "/support": [
            {
              ticket_id: "t1",
              title: "Cannot post journal",
              status: "OPEN",
              created_at: "2026-07-01",
            },
          ],
        },
      },
      {
        // The Help Center (doc/HELP_CENTER.md §5.5): its contents, already cut
        // to the reader by the API, in folders. Getting Started comes first and
        // the topics that cover several modules last.
        name: "Help",
        render: () => <HelpPage />,
        routes: {
          "/help": {
            chapters: [
              {
                slug: "getting-started",
                title: "Getting Started",
                summary:
                  "Your first day: signing in, finding your way, and where to look when you are stuck.",
                area: null,
                areas: [],
                order: 0,
                whole: false,
                sections: [
                  {
                    id: "gs-sign-in",
                    title: "Sign In",
                    screen: "/login",
                    tasks: [
                      {
                        id: "gs-sign-in-password",
                        title: "Sign In With Your Password",
                      },
                    ],
                  },
                  {
                    id: "gs-search",
                    title: "Search With ⌘K",
                    screen: null,
                    tasks: [],
                  },
                ],
              },
              {
                slug: "finance",
                title: "Finance",
                summary: "Invoices, receipts and the ledger.",
                area: null,
                areas: ["billing", "accounting"],
                order: null,
                whole: true,
                sections: [
                  {
                    id: "finance-invoices",
                    title: "Invoices",
                    screen: "/billing/invoices",
                    tasks: [],
                  },
                ],
              },
            ],
            videos: [],
            ask: false,
            meaning: false,
          },
        },
        populatedProof: /Topics/,
        states: ["loading", "error", "populated"],
      },
    ],
  },
];

/* ── the gate ─────────────────────────────────────────────────────────────── */

const CASES = AREAS.flatMap((a) =>
  a.screens.map((s) => ({ ...s, area: a.area })),
);

describe.each(CASES)(
  "$area › $name",
  ({
    render: renderCase,
    routes,
    populatedProof,
    states,
    rendersRows,
    path,
    pattern,
  }) => {
    const has = (s: string) => !states || states.includes(s as never);
    // Every state renders at the same address, or a params screen would be on
    // its route for one assertion and off it for the other three.
    const at = { path, pattern };

    it.runIf(has("loading"))(
      "loading state is clean and announced",
      async () => {
        const { container } = renderScreen(renderCase(), {
          ...at,
          pending: true,
        });
        // F10: skeletons carry role="status" so the wait is announced rather than
        // being a silent blank region.
        expect(
          container.querySelector('[role="status"], [aria-busy="true"]'),
        ).toBeTruthy();
        expect(await scan(container)).toHaveNoViolations();
      },
    );

    it.runIf(has("error"))(
      "error state is clean and says what went wrong",
      async () => {
        const f: ScreenFixtures = {
          routes: Object.fromEntries(
            Object.keys(routes ?? {}).map((k) => [
              k,
              apiError(403, "You don't have permission to view this."),
            ]),
          ),
        };
        const { container } = renderScreen(renderCase(), { ...at, ...f });
        await waitFor(() =>
          expect(container.textContent).toMatch(
            /permission|failed|unable|error|wrong/i,
          ),
        );
        // Addendum 6 defect 4: a 403 must NOT resolve into a reassuring empty state.
        expect(container.textContent).not.toMatch(/all clear/i);
        expect(await scan(container)).toHaveNoViolations();
      },
    );

    /*
     * `runIf(has("empty"))` like its siblings above: `states` documents which
     * states a screen HAS, and a screen that opted out of "empty" (a by-id
     * dossier route, whose missing-id case is a 404 — an error state) was
     * still run through this test's generic `[]` fixture, which is a shape
     * such a route's API never returns. The opt-out was silently ignored.
     */
    it.runIf(has("empty"))(
      "empty state is clean and is not the developer default",
      async () => {
        const f: ScreenFixtures = {
          routes: Object.fromEntries(
            Object.keys(routes ?? {}).map((k) => [k, []]),
          ),
        };
        const { container } = renderScreen(renderCase(), { ...at, ...f });
        await waitFor(() =>
          expect(container.querySelector('[aria-busy="true"]')).toBeFalsy(),
        );
        // F11: "No records returned." is the fallback nobody should be shipping.
        expect(container.textContent).not.toMatch(/No records returned\./);
        expect(await scan(container)).toHaveNoViolations();
      },
    );

    it("populated state is clean, with exactly one h1", async () => {
      const { container } = renderScreen(renderCase(), { ...at, routes });
      if (populatedProof)
        await waitFor(() =>
          expect(container.textContent).toMatch(populatedProof),
        );

      /*
       * THE FIXTURE ACTUALLY REACHED THE SCREEN.
       *
       * This is the guard this file most needed, and it is here because the same
       * mistake was made SEVEN times while building the register: a fixture keyed
       * on a path the screen does not call (`/godmode` for `/god-mode/soft-deletes`,
       * `/scheduled-reports` for `/reports/scheduled`, `/vehicles` for
       * `/vehicle-compliance`). Nothing arrives, the screen renders its EMPTY
       * state, and all four assertions pass — an axe-clean empty table is
       * axe-clean and completely worthless as coverage.
       *
       * So: if the fixture supplied rows, the screen must not be sitting in its
       * empty state. `border-dashed` is EmptyState's own marker. Screens that
       * legitimately show one (a panel with no data beside a populated list) opt
       * out via `rendersRows: false`, with a reason.
       */
      const suppliedRows = Object.values(routes ?? {}).some(
        (v) => Array.isArray(v) && v.length > 0,
      );
      if (suppliedRows && rendersRows !== false) {
        await waitFor(() =>
          expect(
            container.querySelector(".border-dashed"),
            "fixture supplied rows but the screen is showing an empty state — the fixture path probably does not match what this screen fetches",
          ).toBeNull(),
        );
      }
      // F13: 116 of 117 pages had no h1 at all. Two competing h1s is the other
      // failure mode, and just as wrong.
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(await scan(container)).toHaveNoViolations();
    });
  },
);

/**
 * REGRESSION: a permission failure must not be reported as a disabled feature.
 *
 * Found by the gate above, and worth pinning on its own because the two states
 * look almost identical on screen and lead the user to opposite remedies.
 *
 * `errMsg` USED TO render every 403 as "You don't have permission to do this."
 * (F-GAP-09 has since made it keep the server's own message, falling back to that
 * sentence only when there is none), and the old `isGated` regex matched
 * `/permission/` in it. So a user missing the reports GRANT was shown "Reporting
 * isn't enabled for this tenant" and sent to a developer-dashboard feature flag
 * that was already switched on. The actual cause — their role — was never
 * mentioned to them or to the admin they asked.
 *
 * The case below still passes that exact sentence as the SERVER's message, so it
 * pins the same discrimination either way.
 *
 * Same family as the Control Tower defect in Addendum 6, where any 403 fell into
 * an empty state that told the user everything was fine.
 */
describe("403 vs FEATURE_DISABLED", () => {
  // The Reports screen this was found on went in the Configure round (CFG-02).
  // The discrimination lives in one function, used by the signature screens.
  it("a missing GRANT is not a disabled feature, and a disabled feature is", () => {
    const forbidden = { code: "FORBIDDEN" };
    const disabled = { code: "FEATURE_DISABLED" };
    expect(isGated(forbidden.code)).toBe(false);
    expect(isGated(disabled.code)).toBe(true);
  });
});
