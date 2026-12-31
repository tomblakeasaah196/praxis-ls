/**
 * Master-data API helpers (typed) — clients, suppliers, corporate entities,
 * treasury accounts + payment gateways, expense rates, financial dictionary.
 * Routes/fields mirror src/modules/master/*. All calls go through `tenant()`.
 */
import {
  tenant,
  tenantDownload,
  tenantWithProgress,
  uploadFile,
  downloadPost,
} from "./api-client";
import { langParam, localName } from "./i18n";
import { serverWords } from "./server-words";
import { carrier, type dictionaryPosting, type expenseRate } from "@shared";

/* ── Clients(/clients) ──────────────────────────────────────────── */
export type Client = {
  client_id: string;
  entity_id?: string | null;
  name: string;
  client_type_id?: string | null;
  niu?: string | null;
  /** Declared "No NIU" (15010): the client has no taxpayer number. */
  no_niu?: boolean;
  rccm?: string | null;
  email?: string | null;
  /** Review #26 (13900) — the company's own phone, mandatory on creation. */
  phone?: string | null;
  // 0480 — bill-to address. Neither master had one before, so the counterparty
  // side of an invoice could only carry a name and a tax number.
  address?: string | null;
  city?: string | null;
  country_code?: string | null;
  payment_terms_days?: number | null;
  credit_limit?: number | null;
  is_withholding_agent?: boolean;
  /** The language papers, links and emails to this client are in. Empty: English. */
  preferred_language?: "en" | "fr" | null;
  is_active: boolean;
  registration_status?: string | null;
  verification_status?: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
// Country-first form blocks (PR3-B §2) — the service persists these as their
// own rows (party_registration / *_contact / *_address) in the create tx.
export type PartyRegistrationInput = {
  kind: string;
  number?: string;
  country_code?: string;
};
export type PartyContactInput = {
  name?: string;
  email?: string;
  phone?: string;
  role_tags?: string[];
};
export type PartyAddressInput = {
  line1?: string;
  city?: string;
  region?: string;
  postal_code?: string;
  country_code?: string;
};

export type ClientInput = {
  name: string;
  entity_id?: string;
  client_type_id?: string;
  niu?: string;
  no_niu?: boolean;
  rccm?: string;
  registrations?: PartyRegistrationInput[];
  primary_contact?: PartyContactInput;
  primary_address?: PartyAddressInput;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  country_code?: string;
  payment_terms_days?: number;
  credit_limit?: number;
  is_withholding_agent?: boolean;
  preferred_language?: "en" | "fr";
  is_active?: boolean;
  /** Who is told about the client (tenant review 29 Sep 2026, D7) — logins,
   *  picked at creation; the service writes them through the audited door. */
  relationship_manager_user_id?: string;
  also_notify_user_ids?: string[];
  // PR 2 extended fields (all optional; the shared schema owns validation).
  legal_name?: string;
  trading_name?: string;
  industry?: string;
  website?: string;
  notes?: string;
  risk_tier?: string;
  tax_residency_country?: string;
  default_currency?: string;
  registration_status?: string;
};
/** Extended master fields (PR 2) — present after the 0511 revamp; all optional
 *  so the existing list/table code keeps compiling against the same type. */
export type PartyExtras = {
  ref?: string | null;
  legal_name?: string | null;
  trading_name?: string | null;
  registration_status?: string | null;
  compliance_state?: string | null;
  verification_status?: string | null;
  coa_aux_account?: string | null;
  risk_tier?: string | null;
  industry?: string | null;
  website?: string | null;
  tax_residency_country?: string | null;
  default_currency?: string | null;
  withholding_rate?: number | string | null;
  hard_block_reason?: string | null;
  hard_blocked_at?: string | null;
  category_name?: string | null;
  // Conversion bridge links (PR3-C §6) + merge bookkeeping (§5.2).
  linked_client_id?: string | null;
  linked_supplier_id?: string | null;
  merged_into_id?: string | null;
};

export const getClientCredit = (id: string) =>
  tenant<{
    credit_limit: number | null;
    outstanding: number;
    available: number | null;
  }>(`/clients/${id}/credit`);
/* Client 360 rollups — receivables (overdue) + receipts. */
export type OverdueInvoice = {
  invoice_id: string;
  doc_number?: string | null;
  total_ttc: number;
  outstanding: number;
  payment_due_on?: string | null;
  days_overdue: number;
};
export type OverdueResult = {
  as_of: string;
  total: number;
  count: number;
  invoices: OverdueInvoice[];
};
export const clientOverdue = (clientId: string) =>
  tenant<OverdueResult>(
    `/receivables/overdue?client_id=${encodeURIComponent(clientId)}`,
  );
export type Receipt = {
  receipt_id: string;
  client_id?: string | null;
  amount: number | string;
  method?: string | null;
  received_on?: string | null;
  status?: string | null;
};
export const clientReceipts = (clientId: string) =>
  tenant<Receipt[]>(`/receivables?client_id=${encodeURIComponent(clientId)}`);

export const createClient = (body: ClientInput) =>
  tenant<Client>("/clients", { method: "POST", body });
export const updateClient = (id: string, body: Partial<ClientInput>) =>
  tenant<Client>(`/clients/${id}`, { method: "PATCH", body });

/* ── Suppliers(/suppliers) ──────────────────────────────────────── */
export type Supplier = {
  supplier_id: string;
  entity_id?: string | null;
  name: string;
  supplier_type?: string | null;
  niu?: string | null;
  rccm?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  country_code?: string | null;
  payment_method?: string | null;
  /** Review #29 (13900) — every accepted method; payment_method mirrors [0]. */
  payment_methods?: string[] | null;
  momo_network?: string | null;
  momo_number?: string | null;
  is_non_resident?: boolean;
  rating?: number | null;
  is_active: boolean;
  registration_status?: string | null;
  verification_status?: string | null;
  avl_status?: string | null;
  supplier_type_id?: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type SupplierInput = {
  name: string;
  entity_id?: string;
  supplier_type?: string;
  niu?: string;
  rccm?: string;
  registrations?: PartyRegistrationInput[];
  primary_contact?: PartyContactInput;
  primary_address?: PartyAddressInput;
  email?: string;
  address?: string;
  city?: string;
  country_code?: string;
  payment_method?:
    "BANK" | "CASH" | "MOBILE_MONEY" | "CHEQUE" | "BANK_TRANSFER";
  /** Review #29 — the canonical multi-select; the scalar becomes a mirror. */
  payment_methods?: (
    "BANK" | "CASH" | "MOBILE_MONEY" | "CHEQUE" | "BANK_TRANSFER"
  )[];
  momo_network?: string;
  momo_number?: string;
  is_non_resident?: boolean;
  rating?: number;
  is_active?: boolean;
  // PR 2 extended fields.
  supplier_type_id?: string;
  legal_name?: string;
  trading_name?: string;
  industry?: string;
  website?: string;
  tax_residency_country?: string;
  default_currency?: string;
  withholding_rate?: number;
  registration_status?: string;
};
export const createSupplier = (body: SupplierInput) =>
  tenant<Supplier>("/suppliers", { method: "POST", body });
export const updateSupplier = (id: string, body: Partial<SupplierInput>) =>
  tenant<Supplier>(`/suppliers/${id}`, { method: "PATCH", body });

/* ── Corporate entities(/entities) ──────────────────────────────── */
/** Bank details rendered on the entity's invoices / letterhead. Free-form jsonb
 *  server-side; these are the keys the document templates expect. */
export type BankBlock = {
  bank_name?: string;
  branch?: string;
  account_number?: string;
  iban?: string;
  swift?: string;
};
export type EntityLifecycle =
  | "DRAFT"
  | "PENDING_REVIEW"
  | "ACTIVE"
  | "SUSPENDED"
  | "DEACTIVATED"
  | "ARCHIVED";
export type AccountingFramework =
  | "OHADA"
  | "IFRS"
  | "IFRS_SME"
  | "US_GAAP"
  | "FR_PCG"
  | "UK_GAAP"
  | "LOCAL_OTHER";
export type EntityRelationship =
  | "HEADQUARTERS"
  | "SUBSIDIARY"
  | "BRANCH"
  | "REPRESENTATIVE_OFFICE"
  | "JOINT_VENTURE"
  | "ASSOCIATE"
  | "SPV";

export type Entity = {
  entity_id: string;
  code: string;
  legal_name: string;
  trading_name?: string | null;
  legal_form?: string | null;
  legal_form_code?: string | null;
  legal_form_source?: "GLEIF_ISO_20275" | "OHADA" | null;
  legal_form_jurisdiction?: string | null;
  country_code?: string | null;
  /** Retired by migration 15440: never sent now. The address lives on the
   * entity's Addresses; this stays only for a screen's empty fallback. */
  address?: string | null;
  description?: string | null;
  industry?: string | null;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  headcount?: number | null;
  timezone?: string | null;
  incorporation_date?: string | null;
  incorporation_country?: string | null;
  incorporation_place?: string | null;
  dissolution_date?: string | null;
  share_capital?: number | string | null;
  share_capital_currency?: string | null;
  share_capital_paid_up?: number | string | null;
  bank_block?: BankBlock | null;
  logo_light_ref?: string | null;
  logo_dark_ref?: string | null;
  doc_prefix?: string | null;
  /**
   * The two characters that LEAD this entity's operation-file references
   * (`SL` in `SL7Z3K9QW2M4XBSM`). Distinct from `doc_prefix`, which leads
   * invoice numbers: one is seen by clients on a dossier, the other by
   * accountants on a ledger, and they change for different reasons.
   */
  ops_reference_prefix?: string | null;
  default_language?: string | null;
  fiscal_year_start_month?: number | null;
  accounting_framework?: AccountingFramework | null;
  default_currency?: string | null;
  default_tax_jurisdiction_id?: string | null;
  payroll_country?: string | null;
  numbering_reset?: "NEVER" | "ANNUAL" | "MONTHLY" | null;
  vat_registered?: boolean | null;
  /** Whether it counts VAT on the deposits it receives. */
  deposit_vat?: boolean;
  parent_entity_id?: string | null;
  relationship_type?: EntityRelationship | null;
  ownership_percent?: number | string | null;
  consolidates?: boolean;
  is_group_parent?: boolean;
  registration_status?: EntityLifecycle | null;
  deactivation_reason?: string | null;
  status_changed_at?: string | null;
  is_active: boolean;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type EntityInput = Partial<Omit<Entity, "entity_id" | "is_active">> & {
  code: string;
  legal_name: string;
  /** PR-02 atomic creation: optional initial REGISTERED address committed in the same transaction. */
  initial_address?: Partial<EntityAddress> & {
    type?: EntityAddress["type"];
  };
};

/* Nested collections owned by an entity. */
/** The eight roles 0515 allows on an entity person, named once for the union. */
export type EntityPersonRole =
  | "SHAREHOLDER"
  | "DIRECTOR"
  | "OFFICER"
  | "LEGAL_REPRESENTATIVE"
  | "AUTHORISED_SIGNATORY"
  | "BENEFICIAL_OWNER"
  | "STATUTORY_AUDITOR"
  | "SECRETARY";

export type EntityPerson = {
  person_id: string;
  role: EntityPersonRole;
  /**
   * The OTHER roles this person holds (13850). `role` is the primary one; the
   * effective set is the union — see `entityCommon.personRoles`, which is what
   * the dossier filters its two tables with.
   */
  role_tags?: EntityPersonRole[] | null;
  holder_type?: "PERSON" | "COMPANY";
  full_name: string;
  title?: string | null;
  date_of_birth?: string | null;
  nationality?: string | null;
  country_of_residence?: string | null;
  id_type?: string | null;
  id_number?: string | null;
  company_registration_number?: string | null;
  company_country?: string | null;
  holder_entity_id?: string | null;
  holder_entity_code?: string | null;
  holder_entity_name?: string | null;
  email?: string | null;
  phone?: string | null;
  share_class?: string | null;
  share_count?: number | string | null;
  share_nominal_value?: number | string | null;
  ownership_percent?: number | string | null;
  voting_percent?: number | string | null;
  is_pep?: boolean;
  is_primary_contact?: boolean;
  signature_limit_amount?: number | string | null;
  signature_limit_currency?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  employee_id?: string | null;
  client_id?: string | null;
  supplier_id?: string | null;
  notes?: string | null;
  is_active?: boolean;
  /** Set when the caller lacks the governance grant — personal fields are stripped. */
  redacted?: boolean;
};
export type EntityContact = {
  contact_id: string;
  name: string;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  role_tags?: string[] | null;
  is_primary?: boolean;
  language?: string | null;
  timezone?: string | null;
  is_active?: boolean;
};
export type EntityAddress = {
  address_id: string;
  type:
    | "REGISTERED"
    | "TRADING"
    | "BILLING"
    | "REMITTANCE"
    | "MAILING"
    | "WAREHOUSE"
    | "OTHER";
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  po_box?: string | null;
  is_primary?: boolean;
  is_active?: boolean;
  /** The explicit public-address marker (13963, Decision Q2): publishes this
   *  row on the public entity card beside the canonical registered address —
   *  only with a label, never automatically. */
  is_public?: boolean;
  public_label_fr?: string | null;
  public_label_en?: string | null;
};
export type EntityRegistration = {
  registration_id: string;
  country_code?: string | null;
  kind: string;
  number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  is_primary?: boolean;
  verified?: boolean;
  verified_by?: string | null;
  verified_at?: string | null;
  notes?: string | null;
  /**
   * Set when the caller lacks MOD-01 view: the number itself is absent from
   * the row rather than blanked, so the kind/country/dates still render and
   * the compliance story stays readable. See entity-360.service.redactRegistration.
   */
  redacted?: boolean;
};
export type EntityEstablishment = {
  establishment_id: string;
  code?: string | null;
  name: string;
  kind?:
    | "HEAD_OFFICE"
    | "OFFICE"
    | "WAREHOUSE"
    | "TERMINAL"
    | "WORKSHOP"
    | "SITE"
    | "AGENCY"
    | "OTHER";
  country_code?: string | null;
  city?: string | null;
  address_line?: string | null;
  tax_office_ref?: string | null;
  registration_ref?: string | null;
  customs_office?: string | null;
  manager_employee_id?: string | null;
  /** Joined from `employee` so the table can print a name, not a uuid. */
  manager_name?: string | null;
  opened_on?: string | null;
  closed_on?: string | null;
  is_active?: boolean;
};

export type EntityDocument = {
  document_id: string;
  document_type_id?: string | null;
  document_type_code?: string | null;
  document_type_name?: string | null;
  default_severity?: string | null;
  title?: string | null;
  document_number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  country_code?: string | null;
  establishment_id?: string | null;
  /** Joined from `entity_establishment` — which site the document belongs to. */
  establishment_name?: string | null;
  vault_id?: string | null;
  /**
   * PR-07 (CE-11): true when a live vault document under this row's
   * `entity_ref` holds the scan bytes but `vault_id` was never linked — the
   * middle request of the three-request attach flow failed. The
   * reconciliation completes the link; the register shows this pill until it
   * does, so "stored, link pending" stops reading as "no scan at all".
   */
  scan_stored_unlinked?: boolean;
  scan_status: "PENDING" | "SCANNED" | "VERIFIED" | "REJECTED" | "EXPIRED";
  physical_ref?: string | null;
  scan_due_on?: string | null;
  verification_status: "PENDING" | "VERIFIED" | "REJECTED" | "EXPIRED";
  renewal_lead_days?: number | null;
  type_renewal_lead_days?: number | null;
  notes?: string | null;
  is_active?: boolean;
  /**
   * Set when the caller lacks the MOD-01 update grant: the number, issuing
   * authority, filing reference, notes and vault fields are absent from the
   * row rather than null. See entity-360.service.redactDocument.
   */
  redacted?: boolean;
};

export type TaxKind =
  "VAT" | "INCOME" | "WHT" | "PAYROLL" | "CUSTOMS" | "LOCAL" | "OTHER";
export type EntityTaxRegistration = {
  tax_registration_id: string;
  jurisdiction_id?: string | null;
  jurisdiction_name?: string | null;
  country_code: string;
  tax_kind: TaxKind;
  tax_number?: string | null;
  regime?: string | null;
  filing_frequency?:
    "MONTHLY" | "QUARTERLY" | "ANNUAL" | "BIMONTHLY" | "ON_EVENT" | null;
  filing_due_day?: number | null;
  currency?: string | null;
  is_withholding_agent?: boolean;
  reverse_charge_applies?: boolean;
  registered_on?: string | null;
  deregistered_on?: string | null;
  is_primary?: boolean;
  is_active?: boolean;
  filing_portal_url?: string | null;
  responsible_user_id?: string | null;
  /** Joined from `app_user` — who chases this filing. */
  responsible_name?: string | null;
  notes?: string | null;
  /** Set when the caller lacks MOD-01 view — the number is absent, not blanked. */
  redacted?: boolean;
};

export type TaxObligation = {
  tax_calendar_id: string;
  obligation: string;
  due_on: string;
  status: "PENDING" | "DONE" | "LATE" | "WAIVED" | "SUPERSEDED";
  period_code?: string | null;
  tax_kind?: string | null;
  country_code?: string | null;
  /**
   * Joined from the tax registration — which number files this obligation.
   * Absent (with `redacted`) for a caller without MOD-01 view.
   */
  tax_number?: string | null;
  redacted?: boolean;
  /** Who files it; the override of the registration's own Responsible. */
  responsible_user_id?: string | null;
  responsible_name?: string | null;
  /** Why it was waived, when it was. */
  status_reason?: string | null;
};

export type LetterheadConfig = {
  entity_id?: string;
  show_legal_form: boolean;
  show_share_capital: boolean;
  show_registered_address: boolean;
  show_registrations: boolean;
  show_contact: boolean;
  show_bank_block: boolean;
  show_establishment: boolean;
  header_note_fr?: string | null;
  header_note_en?: string | null;
  footer_note_fr?: string | null;
  footer_note_en?: string | null;
  legal_mentions_fr?: string | null;
  legal_mentions_en?: string | null;
  brand_color?: string | null;
  accent_color?: string | null;
  logo_position: "LEFT" | "CENTER" | "RIGHT";
  paper_size: "A4" | "LETTER";
  header_height_mm?: number | null;
  footer_height_mm?: number | null;
  /** The mark's printed height, 4-60mm. Feeds the one-page fit model (12760). */
  logo_height_mm?: number | null;
  layout?: LetterheadLayout | null;
  show_postal_address?: boolean;
  show_po_box?: boolean;
  /** 14140 — the entity_address row the address block prints; null = automatic. */
  address_id?: string | null;
  /** 14140 — the row the PO box / postal block prints; null = automatic. */
  postal_address_id?: string | null;
  /** 14140 — "RCCM: … · NIU: …" on one line (default) or one per line. */
  identifiers_inline?: boolean;
};

/** One block's placement on the twelve-column letterhead grid (12760). */
export type LetterheadPlacement = {
  id: string;
  row?: number;
  col?: number;
  span?: number;
  align?: "left" | "center" | "right";
  size?: number;
  weight?: "normal" | "bold";
  tone?: "ink" | "muted" | "accent";
  transform?: "none" | "upper";
  visible?: boolean;
  /** Place within a stacked cell — lower prints higher. */
  order?: number;
};

export type LetterheadLayout = {
  version?: number;
  header?: LetterheadPlacement[];
  footer?: LetterheadPlacement[];
};

/**
 * One composed block, as the renderer resolved it.
 *
 * This is the SAME object the document renderer prints from — the editor draws
 * these rather than re-deriving the content, so what the canvas shows is what
 * the sheet says. `source` is the deep link: which dossier tab and field fixes
 * this block, so the editor never hardcodes a route.
 */
export type LetterheadBlock = Required<
  Pick<LetterheadPlacement, "id" | "row" | "col" | "span" | "align" | "size" | "order">
> & {
  zone: "header" | "footer";
  kind: "text" | "image" | "rule" | "wordmark";
  weight: "normal" | "bold";
  tone: "ink" | "muted" | "accent";
  transform: "none" | "upper";
  visible: boolean;
  custom: boolean;
  authored: boolean;
  fixed: boolean;
  empty: boolean;
  label: { fr: string; en: string };
  hint: { fr: string; en: string };
  source: { tab: string; field: string };
  /** The `show_*` column(s) governing this block, so one control writes one truth. */
  toggle: string[] | null;
  lines: { type: string; text?: string; src?: string }[];
  height_mm?: number;
};

export type LetterheadComposition = {
  language: string;
  header: LetterheadBlock[];
  footer: LetterheadBlock[];
  empty_blocks: string[];
  height: { header_mm: number; footer_mm: number };
};

export type LetterheadLine = {
  line_id: string;
  entity_id: string;
  zone: "header" | "footer";
  text_fr?: string | null;
  text_en?: string | null;
  sort_order: number;
  is_active: boolean;
};

/** What the editor may add, and where each block's content comes from. */
export type LetterheadCatalogueItem = {
  id: string;
  zone: "header" | "footer";
  label: string;
  hint: string;
  source: { tab: string; field: string };
  toggle: string[] | null;
  authored: boolean;
  fixed: boolean;
};

export type PaymentAccount = {
  label: string;
  bank_name?: string | null;
  branch?: string | null;
  account_number?: string | null;
  iban?: string | null;
  swift_bic?: string | null;
  currency?: string | null;
  /** PR-10 / A4: the holder — whose account the remittance must land in. */
  holder_name?: string | null;
  /** The legacy 0516 spelling, still returned by the frozen bank_block
   *  fallback for pre-treasury tenants. */
  beneficiary_name?: string | null;
};

/** The rendered letterhead — the same shape the invoice renderer consumes. */
export type LetterheadPreview = {
  language: string;
  paper_size: string;
  logo_position: string;
  brand_color?: string | null;
  accent_color?: string | null;
  header: {
    logo?: string | null;
    logo_dark?: string | null;
    company_line?: string | null;
    trading_name?: string | null;
    address_line?: string | null;
    contact_line?: string | null;
    note?: string | null;
  };
  footer: {
    company_line?: string | null;
    address_line?: string | null;
    identifier_line?: string | null;
    contact_line?: string | null;
    establishment_line?: string | null;
    note?: string | null;
    legal_mentions?: string | null;
  };
  payment_block: {
    source: "treasury" | "no_primary" | "bank_block_legacy" | "none" | "hidden";
    accounts: PaymentAccount[];
  };
  identifiers: { kind: string; number: string }[];
  empty_blocks: string[];
};

export type LetterheadBundle = {
  config: LetterheadConfig;
  remittance_account_id: string | null;
  treasury_accounts: Treasury[];
  preview: { fr: LetterheadPreview; en: LetterheadPreview };
  /** The composed blocks the editor drags — the renderer's own composition. */
  blocks: { fr: LetterheadComposition; en: LetterheadComposition };
  custom_lines: LetterheadLine[];
  /** Active address rows the studio offers for "which address prints". */
  addresses?: { address_id: string; type: string; is_primary: boolean; line: string | null; po_box: string | null }[];
  /** The rows the resolver picked (the chosen ones, or its precedence). */
  resolved_address_id?: string | null;
  resolved_postal_address_id?: string | null;
  catalogue: LetterheadCatalogueItem[];
  tokens: { token: string; label_en: string; label_fr: string }[];
  language: string;
};

export type RenewalItem = {
  kind: "DOCUMENT" | "REGISTRATION" | "TAX_REGISTRATION";
  id: string;
  label: string;
  type_code?: string | null;
  country_code?: string | null;
  expires_on: string;
  days_remaining: number | null;
  state: "EXPIRED" | "DUE" | "APPROACHING";
  severity: "INFO" | "WARN" | "ESCALATED" | "SOFT_BLOCK_RECOMMENDATION" | null;
};
export type Renewals = {
  as_of: string;
  items: RenewalItem[];
  counts: { expired: number; due: number; approaching: number };
  /**
   * Current-row data-quality findings (doc/CORPORATE_ENTITY_REGISTRATION_
   * CURRENT_ROW.md): registration keys where no row could be selected — no sole
   * row and no unique primary. Nothing is monitored for those keys; the
   * ambiguity itself is the finding. Advisory, like every renewal.
   */
  ambiguous_registrations?: Array<{
    country_code: string | null;
    kind: string | null;
    rows: number;
    reason: "multiple_primary_rows" | "no_primary_multiple_rows";
  }>;
};

export type CapTableFinding = {
  code: string;
  severity: "INFO" | "WARN";
  message: string;
  person_id?: string;
};
export type CapTable = {
  as_of: string;
  holder_count: number;
  total_percent: number;
  total_shares: number;
  issued_capital: number;
  balanced: boolean;
  findings: CapTableFinding[];
  redacted?: boolean;
};

/**
 * What this caller may DO on an entity dossier (PR-01).
 *
 * Resolved server-side (identity database) and sent on the `/360` bundle, so
 * the dossier hides or disables controls that would otherwise predictably 403.
 * The routes are still the authority — this only shapes the UI.
 *
 * `public_story` is MOD-01 `edit` OR MOD-80 `edit` (Decision Q10): the entity
 * editor owns the whole dossier including the Story tab, and the website editor
 * keeps writing the Story on its own.
 */
export type EntityCapabilities = {
  view: boolean;
  edit: boolean;
  approve: boolean;
  public_story: boolean;
};

/** The `/entities/:id/360` aggregation — everything the dossier page renders. */
export type Entity360 = {
  entity: Entity;
  structure: {
    parent_entity_id: string | null;
    relationship_type: EntityRelationship | null;
    ownership_percent: number | string | null;
    consolidates: boolean;
    is_group_parent: boolean;
    ancestors: {
      entity_id: string;
      code: string;
      legal_name: string;
      country_code?: string | null;
      depth: number;
    }[];
    children: Pick<
      Entity,
      | "entity_id"
      | "code"
      | "legal_name"
      | "country_code"
      | "relationship_type"
      | "ownership_percent"
      | "consolidates"
      | "registration_status"
      | "is_active"
      | "accounting_framework"
    >[];
  };
  people: EntityPerson[];
  contacts: EntityContact[];
  addresses: EntityAddress[];
  registrations: EntityRegistration[];
  establishments: EntityEstablishment[];
  /** Read-only here: treasury accounts are owned by MOD-09 and created there. */
  treasury_accounts: Treasury[];
  /** PR-10 / A1: the resolver's answer — which ONE account is the primary.
   *  "unset"/"ambiguous" is what the Banking & treasury tab renders as its
   *  explicit "No primary account selected" hint. */
  treasury_primary: TreasuryPrimary;
  treasury_is_read_only: boolean;
  cap_table: CapTable;
  usage: {
    journal_entries: number;
    employees: number;
    treasury_accounts: number;
    subsidiaries: number;
  };
  documents: EntityDocument[];
  tax_registrations: EntityTaxRegistration[];
  tax_obligations: TaxObligation[];
  letterhead_config: LetterheadConfig | null;
  letterhead_preview: LetterheadPreview;
  /** Which logo prints and where it comes from (LAN-05). */
  printed_logo?: {
    source: "own" | "main" | "none";
    logo: string | null;
    main_logo: string | null;
  };
  renewals: Renewals;
  letterhead_source: Record<string, unknown>;
  readiness: { ready: boolean; missing: { field: string; label: string }[] };
  expiring_registrations: {
    registration_id: string;
    kind: string;
    number?: string | null;
    expires_on: string;
    expired: boolean;
  }[];
  can_see_governance: boolean;
  /** PR-01: the caller's MOD-01 view/edit/approve + public-story capabilities.
   *  Absent (null) for non-request reads such as the AI surface. */
  capabilities: EntityCapabilities | null;
  /** A status change waiting on the Corporate Entities approval chain (D1). */
  pending_changes?: PendingChange[];
};

export const listEntities = () => tenant<Entity[]>("/entities");
export const createEntity = (body: EntityInput) =>
  tenant<Entity>("/entities", { method: "POST", body });
export const updateEntity = (id: string, body: Partial<EntityInput>) =>
  tenant<Entity>(`/entities/${id}`, { method: "PATCH", body });
export const setEntityActive = (id: string, active: boolean) =>
  tenant<Entity>(`/entities/${id}/active`, {
    method: "POST",
    body: { active },
  });
export const getEntity = (id: string) => tenant<Entity>(`/entities/${id}`);
export const entityDossier = (id: string) =>
  tenant<Entity360>(`/entities/${id}/360`);
/** Decide an entity's pending status change from its 360 (D1). */
export const decideEntityChange = (
  id: string,
  changeRequestId: string,
  action: "approve" | "reject",
  body: ChangeDecision = {},
) =>
  tenant(`/entities/${id}/change-requests/${changeRequestId}/${action}`, {
    method: "POST",
    body,
  });
/**
 * In LIVE a lifecycle change may need an approval: the server then answers 202
 * with `{ pending: true, change_request_id, change_type: "STATUS" }` instead of
 * the updated entity, and nothing has changed yet.
 */
export type EntityStatusResult =
  | Entity
  | { pending: true; change_request_id: string; change_type: "STATUS" };
export const setEntityStatus = (
  id: string,
  status: EntityLifecycle,
  reason?: string,
) =>
  tenant<EntityStatusResult>(`/entities/${id}/status`, {
    method: "POST",
    // A reason only when one is given: an empty one is not a reason.
    body: reason ? { status, reason } : { status },
  });
export const setEntityStructure = (id: string, body: Record<string, unknown>) =>
  tenant<Entity>(`/entities/${id}/structure`, { method: "POST", body });
/**
 * Its own endpoint rather than a PATCH field: the prefix is an identifier
 * clients hold, so the API refuses to change it once an operation file has used
 * one, and it carries its own audit action.
 */
export const setEntityOpsReferencePrefix = (id: string, prefix: string) =>
  tenant<Entity>(`/entities/${id}/ops-reference-prefix`, {
    method: "POST",
    body: { ops_reference_prefix: prefix },
  });

export const entityLetterhead = (id: string) =>
  tenant<LetterheadBundle>(`/entities/${id}/letterhead`);
/**
 * Add, edit or remove one tenant-authored letterhead line (12760).
 *
 * Returns the whole bundle, not the row: a line that changed the composed
 * height has just changed the page it sits on, and the canvas has to redraw
 * against what was actually stored.
 */
export const saveEntityLetterheadLine = (
  id: string,
  lineId: string | null,
  body: Record<string, unknown> | null,
) =>
  tenant<LetterheadBundle>(
    `/entities/${id}/letterhead/lines${lineId ? `/${lineId}` : ""}`,
    body === null
      ? { method: "DELETE" }
      : { method: lineId ? "PUT" : "POST", body },
  );

export const saveEntityLetterhead = (
  id: string,
  body: Record<string, unknown>,
) =>
  tenant<LetterheadBundle>(`/entities/${id}/letterhead`, {
    method: "PUT",
    body,
  });
/**
 * Renewals and the cap table, both as of a chosen date.
 *
 * The `/360` bundle carries today's answer, which is the right default and the
 * wrong only option. "Who held what when the 2024 accounts were signed" and
 * "what had already lapsed at the last audit" are the questions these are asked,
 * and the API has always taken `as_of` — the assistant's `aiCapTable` tool
 * passes one. `entityCapTable` had no client function at all; `entityRenewals`
 * existed and was called by nothing.
 */
const asOfQuery = (asOf?: string | null) =>
  asOf ? `?as_of=${encodeURIComponent(asOf)}` : "";
export const entityRenewals = (id: string, asOf?: string | null) =>
  tenant<Renewals>(`/entities/${id}/renewals${asOfQuery(asOf)}`);
export const entityCapTable = (id: string, asOf?: string | null) =>
  tenant<CapTable>(`/entities/${id}/cap-table${asOfQuery(asOf)}`);

/*
 * PR-09: ENTITY_LIST ("/entities?limit=200") is gone. Every screen that used it
 * filtered the fetched rows in the browser, so entity 201+ was unreachable —
 * and every nested modal that contained an entity picker re-fetched the whole
 * tenant-wide list just to open. The pickers now search server-side through
 * `/entities?registration_status=ACTIVE&q=…&limit=…` (see
 * components/entity-picker.tsx) and the entity list page pages through
 * `/entities` with `useListPaged`, whose `X-Total-Count` the list route now
 * sends. Do not reintroduce a "fetch them all" constant here — that ceiling is
 * what this PR removed.
 */

/** Generic nested-collection helpers — one implementation for all seven. */
export type EntityCollection =
  | "people"
  | "contacts"
  | "addresses"
  | "registrations"
  | "establishments"
  | "documents"
  | "tax-registrations";
export const addEntityChild = <T>(
  id: string,
  seg: EntityCollection,
  body: Record<string, unknown>,
) => tenant<T>(`/entities/${id}/${seg}`, { method: "POST", body });
export const updateEntityChild = <T>(
  id: string,
  seg: EntityCollection,
  childId: string,
  body: Record<string, unknown>,
) => tenant<T>(`/entities/${id}/${seg}/${childId}`, { method: "PATCH", body });
/** Explicit human approval after a scan has been attached. */
export const verifyEntityDocument = (entityId: string, documentId: string) =>
  tenant<EntityDocument>(
    `/entities/${entityId}/documents/${documentId}/verify`,
    { method: "POST" },
  );
/** MOD-01 approval transitions; ordinary registration PATCH cannot write these fields. */
export const verifyEntityRegistration = (
  entityId: string,
  registrationId: string,
) =>
  tenant<EntityRegistration>(
    `/entities/${entityId}/registrations/${registrationId}/verify`,
    { method: "POST" },
  );
export const unverifyEntityRegistration = (
  entityId: string,
  registrationId: string,
) =>
  tenant<EntityRegistration>(
    `/entities/${entityId}/registrations/${registrationId}/unverify`,
    { method: "POST" },
  );
export const deleteEntityChild = (
  id: string,
  seg: EntityCollection,
  childId: string,
) =>
  tenant<{ deleted: boolean }>(`/entities/${id}/${seg}/${childId}`, {
    method: "DELETE",
  });
/**
 * A row in the document vault (MOD-64), as returned when one is uploaded.
 *
 * Entity administrative documents reference it by `vault_id` rather than storing
 * bytes of their own: the vault hashes, stores and audits the file once, and
 * `entity_document` points at it. Nothing in the client could create one for an
 * entity document before, which is why every such record was stuck at
 * `scan_status: PENDING` — the API only advances that when `vault_id` is set.
 */
export type VaultDocument = {
  doc_id: string;
  doc_type?: string | null;
  entity_ref?: string | null;
  storage_path?: string | null;
  content_hash?: string | null;
  status?: string | null;
};

/** Store a file in the document vault. `entity_ref` traces it back to the owner.
 *
 * An upload carrying `dossier_id` is an OPERATIONS document and is held to
 * legacy's rules server-side: 5 MB, PDF/PNG/JPG, and the contents checked
 * rather than the declared type trusted. Everywhere else keeps the vault's
 * wider defaults. `doc_type_ref_id` is the registry reference — the server
 * derives the legacy `doc_type` text from it, so the two cannot drift.
 */
/**
 * Upload a file to the vault as multipart, through the upload engine.
 *
 * Multipart rather than the base64 body below: a 5 MB scan becomes a 6.7 MB
 * JSON string otherwise, and that whole string is held in memory, parsed and
 * sliced before a byte reaches storage. The bytes are the wait the progress bar
 * is measuring.
 */
export const uploadVaultFile = (
  file: File,
  fields: {
    doc_type?: string;
    entity_ref?: string;
    dossier_id?: string;
    doc_type_ref_id?: string;
    client_id?: string;
    original_name?: string;
  },
  ctx?: { onProgress?: (percent: number) => void; signal?: AbortSignal },
) =>
  uploadFile<VaultDocument>("/tenant/documents", file, {
    fields,
    onProgress: ctx?.onProgress,
    signal: ctx?.signal,
  });

export const uploadVaultDocument = (
  body: {
    data_url: string;
    doc_type?: string;
    entity_ref?: string;
    dossier_id?: string;
    doc_type_ref_id?: string;
    client_id?: string;
    original_name?: string;
  },
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<VaultDocument>("/documents", body, onProgress)
    : tenant<VaultDocument>("/documents", { method: "POST", body });

/** Upload a per-entity letterhead logo (base64 data URL). MOD-01 edit — not the
 *  MOD-70-gated /branding/logo. Returns the updated entity with the /media URL. */
export const uploadEntityLogo = (
  id: string,
  dataUrl: string,
  variant: "light" | "dark" = "light",
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<Entity>(
        `/entities/${id}/logo`,
        { data_url: dataUrl, variant },
        onProgress,
      )
    : tenant<Entity>(`/entities/${id}/logo`, {
        method: "POST",
        body: { data_url: dataUrl, variant },
      });

/* ── Treasury accounts(/treasury-accounts) ──────────────────────── */
export type Treasury = {
  treasury_account_id: string;
  entity_id?: string | null;
  kind: string;
  label: string;
  coa_code: string;
  currency?: string;
  momo_network?: string | null;
  momo_fee_account?: string | null;
  is_active: boolean;
  /** PR-10 / A1: ONE primary per entity — the account the letterhead payment
   *  block prints and the Banking & treasury tab details. */
  is_primary?: boolean;
  show_on_documents?: boolean;
  /** Bank identity (0516/0520). Unmasked on the corporate-entity 360 and
   *  letterhead surfaces for every MOD-01 viewer (PR-10 / A0) — these are the
   *  details the entity's own invoices print. */
  bank_name?: string | null;
  branch?: string | null;
  account_number?: string | null;
  iban?: string | null;
  swift_bic?: string | null;
  /** The account holder — holder_name is the source of truth (0520), with
   *  beneficiary_name (0516) as the legacy fallback, coalesced server-side. */
  holder_name?: string | null;
};
/**
 * The resolver's answer for "which account is this entity's primary?" —
 * serialized by the /360 bundle so the Banking & treasury tab and the
 * letterhead can never disagree with the invoice (PR-10 / A1).
 */
export type TreasuryPrimary =
  | { state: "account"; account: Treasury }
  | { state: "unset" | "ambiguous"; account: null };
export type TreasuryInput = {
  entity_id: string;
  kind: "BANK" | "CASH" | "MOMO";
  label: string;
  coa_code: string;
  currency?: string;
  momo_network?: string;
  momo_fee_account?: string;
};
export const createTreasury = (body: TreasuryInput) =>
  tenant<Treasury>("/treasury-accounts", { method: "POST", body });
export const updateTreasury = (id: string, body: Partial<TreasuryInput>) =>
  tenant<Treasury>(`/treasury-accounts/${id}`, { method: "PATCH", body });
export const setTreasuryActive = (id: string, active: boolean) =>
  tenant<Treasury>(`/treasury-accounts/${id}/active`, {
    method: "POST",
    body: { active },
  });

/* ── Rate providers(/rate-providers) — carriers & rate authorities ─────────
 * Shipping lines, airlines, hauliers, rail, and rate-setting authorities
 * (port/customs) an expense rate can be scoped to. Seeded-but-editable: a
 * manager extends the list from the admin panel, inline from the Expense Rates
 * grid, or inline from a file's own carrier picker. */
// TRUCKING/RAIL/BARGE/COURIER joined at 0666. Before that a subcontracted haul
// had nowhere to exist, so the haulier field on inland files was free text.
export type RateProviderKind = carrier.Kind;
/** The kinds that move cargo, as opposed to the authorities that price it. */
export const CARRIER_KINDS: RateProviderKind[] = [...carrier.CARRIER_KINDS];
export type RateProvider = {
  rate_provider_id: string;
  kind: RateProviderKind;
  code: string;
  name: string;
  carrier_code?: string | null;
  country_code?: string | null;
  sort_order?: number;
  is_system?: boolean;
  is_active?: boolean;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type RateProviderInput = {
  kind: RateProviderKind;
  code: string;
  name: string;
  carrier_code?: string | null;
  country_code?: string | null;
  sort_order?: number;
  is_active?: boolean;
};
/** `kind` takes one kind or several — an inland picker wants TRUCKING and RAIL. */
export const listRateProviders = (
  opts: {
    kind?: RateProviderKind | RateProviderKind[];
    active?: boolean;
    q?: string;
  } = {},
) => {
  const p = new URLSearchParams();
  if (opts.kind)
    p.set("kind", Array.isArray(opts.kind) ? opts.kind.join(",") : opts.kind);
  if (opts.active !== undefined) p.set("active", String(opts.active));
  if (opts.q) p.set("q", opts.q);
  const qs = p.toString();
  return tenant<RateProvider[]>(`/rate-providers${qs ? `?${qs}` : ""}`);
};
export const createRateProvider = (body: RateProviderInput) =>
  tenant<RateProvider>("/rate-providers", { method: "POST", body });
/** A carrier a file names and the register does not have yet: MOD-29, not MOD-84. */
export const addCarrierFromFile = (body: { name: string; kind: RateProviderKind }) =>
  tenant<RateProvider>("/rate-providers/from-file", { method: "POST", body });
export const updateRateProvider = (
  id: string,
  body: Partial<RateProviderInput>,
) => tenant<RateProvider>(`/rate-providers/${id}`, { method: "PATCH", body });

/* ── Expense rates(/expense-rates) ──────────────────────────────── */
export type ExpenseRate = {
  expense_rate_id: string;
  dictionary_item_id: string;
  /** NULL = the item's plain default rate (no carrier/authority scope). */
  rate_provider_id?: string | null;
  /** NULL = no equipment dimension (authority fee per BL, air rate by weight). */
  container_type_ref_id?: string | null;
  rate: number;
  currency?: string;
  effective_from?: string | null;
  effective_to?: string | null;
  note?: string | null;
  /** Meeting 6, F4: the figure typed included VAT — `rate` is the HT derived
   *  from it, `rate_ttc` the figure as typed, `vat_rate_percent` the divisor. */
  price_includes_vat?: boolean;
  rate_ttc?: number | string | null;
  vat_rate_percent?: number | string | null;
  // Denormalised display fields, joined server-side.
  provider_name?: string | null;
  provider_kind_resolved?: RateProviderKind | null;
  container_type_code?: string | null;
  container_type_name?: string | null;
  container_type_name_fr?: string | null;
};
/** The shape lives in @praxis/shared (expenseRate.create) — one definition. */
export type ExpenseRateInput = expenseRate.Create;
export const listExpenseRates = (
  f: { dictionary_item_id?: string; rate_provider_id?: string } = {},
) => {
  const p = new URLSearchParams();
  if (f.dictionary_item_id) p.set("dictionary_item_id", f.dictionary_item_id);
  if (f.rate_provider_id) p.set("rate_provider_id", f.rate_provider_id);
  const qs = p.toString();
  return tenant<ExpenseRate[]>(`/expense-rates${qs ? `?${qs}` : ""}`);
};
export const createExpenseRate = (body: ExpenseRateInput) =>
  tenant<ExpenseRate>("/expense-rates", { method: "POST", body });
export const updateExpenseRate = (
  id: string,
  body: Partial<ExpenseRateInput>,
) => tenant<ExpenseRate>(`/expense-rates/${id}`, { method: "PATCH", body });
export const deleteExpenseRate = (id: string) =>
  tenant<{ deleted: boolean }>(`/expense-rates/${id}`, { method: "DELETE" });
/** Resolve the effective rate for an item at a date, cascading from the most
 *  specific (carrier + container type) down to the item's plain default.
 *  Throws (404 NO_RATE / NO_RATE_MATCH) when nothing is eligible — callers
 *  (e.g. costing) should catch this and fall back to a free-typed rate. */
export const resolveExpenseRate = (opts: {
  dictionary_item_id: string;
  date?: string;
  rate_provider_id?: string;
  container_type_ref_id?: string;
}) => {
  const p = new URLSearchParams({
    dictionary_item_id: opts.dictionary_item_id,
  });
  if (opts.date) p.set("date", opts.date);
  if (opts.rate_provider_id) p.set("rate_provider_id", opts.rate_provider_id);
  if (opts.container_type_ref_id)
    p.set("container_type_ref_id", opts.container_type_ref_id);
  return tenant<ExpenseRate>(`/expense-rates/resolve?${p.toString()}`);
};

/** The VAT a line's VAT-inclusive price is divided by, and whether "Price
 *  includes VAT" is offered at all — never on a débours (meeting 6, F4). */
export type VatBasis = {
  dictionary_item_id: string;
  is_disbursement: boolean;
  offered: boolean;
  vat_rate_percent: number | null;
  tax_code_id: string | null;
  tax_code: string | null;
  /** "line" = the line's own tax code; "standard" = the tenant's standard rate. */
  source: "line" | "standard" | null;
};
export const getVatBasis = (dictionaryItemId: string, date?: string) => {
  const p = new URLSearchParams({ dictionary_item_id: dictionaryItemId });
  if (date) p.set("date", date);
  return tenant<VatBasis>(`/expense-rates/vat-basis?${p.toString()}`);
};
/** Rates in force, entered HT, whose note says "TTC" / "TVA incluse" — listed
 *  for a person to review; nothing is changed (F4). */
export type VatReviewRate = {
  expense_rate_id: string;
  dictionary_item_id: string;
  rate: number | string;
  currency: string | null;
  effective_from: string;
  note: string | null;
  item_code: string;
  item_label_fr: string;
  item_label_en: string | null;
  is_disbursement: boolean;
  provider_name: string | null;
  container_type_code: string | null;
};
export const listVatReview = () =>
  tenant<{ count: number; rates: VatReviewRate[] }>("/expense-rates/vat-review");

/* Expense rates: the bulk Excel import, services audit D7. Template, then a
 * staging read that writes nothing, then a partial commit through the same
 * supersede as the grid. Gated on MOD-10 create. */
export type RateImportRow = {
  row?: number;
  raw: Record<string, unknown>;
  data?: Record<string, unknown>;
  reasons?: string[];
};
export type RateImportValidateResult = {
  sheet: string;
  parsed: number;
  valid: RateImportRow[];
  rejected: RateImportRow[];
  summary: { total: number; valid: number; rejected: number };
};
export type RateImportCommitResult = {
  created: { row?: number; expense_rate_id: string; dictionary_item_id: string; rate: number | string }[];
  rejected: RateImportRow[];
  summary: { attempted: number; created: number; rejected: number };
};
/** The template in the reader's language; a filled file is read back in either. */
export const downloadRateImportTemplate = (lang = langParam()) =>
  tenantDownload(
    `/expense-rates/import/template${lang ? `?lang=${lang}` : ""}`,
    localName("expense-rates-template.xlsx", "modele-taux-de-frais.xlsx"),
  );
export const validateRateImport = (
  file: string,
  filename?: string,
  onProgress?: (percent: number) => void,
) => {
  const body = { file, filename };
  return onProgress
    ? tenantWithProgress<RateImportValidateResult>("/expense-rates/import/validate", body, onProgress)
    : tenant<RateImportValidateResult>("/expense-rates/import/validate", { method: "POST", body });
};
export const commitRateImport = (rows: RateImportRow[]) =>
  tenant<RateImportCommitResult>("/expense-rates/import/commit", {
    method: "POST",
    body: { rows: rows.map(({ row, raw }) => ({ row, raw })) },
  });

/* ── Financial dictionary(/financial-dictionary) ────────────────── */
export type PostingContext = "sale" | "purchase" | "disbursement";
export type PostingRule = {
  applies_context: PostingContext;
  debit_account?: string | null;
  credit_account?: string | null;
  tax_code_id?: string | null;
  is_disbursement?: boolean;
  // Resolved on the 360 read (joined from chart_of_accounts) — labels for display.
  debit_label?: string | null;
  credit_label?: string | null;
  debit_class?: number | null;
  credit_class?: number | null;
  /** The rule's tax code by name, on the 360 read (FD-15). */
  tax_code?: string | null;
  tax_rate_percent?: number | string | null;
};
export type Direction = "REVENUE" | "EXPENSE" | "DISBURSEMENT" | "ASSET";
export type ApplicabilityMode =
  "SERVICE_SCOPED" | "ANY_OPERATIONS" | "NON_OPERATIONAL";
/** FLAT = a rate card resolves the price (the default). FORMULA = the price
 *  depends on a tariff and elapsed time (Demurrage, Storage) — the real
 *  calculation lives in the Extra Charges Simulation module (MOD-28); Expense
 *  Rates still shows a reference/typical rate and deep-links to the simulator. */
export type PricingMode = "FLAT" | "FORMULA";
export type ReceiptRequirement =
  "ALWAYS_REQUIRED" | "CONDITIONALLY_REQUIRED" | "NOT_REQUIRED";
export type Tier = "BASIC" | "ADVANCED" | "FULL";
export type ServiceTier = {
  service_type_id: string;
  service_key?: string | null;
  name_fr?: string | null;
  name_en?: string | null;
  territory?: string | null;
  tier: Tier;
  sort_order?: number;
};
export type DictItem = {
  dictionary_item_id: string;
  code: string;
  label_fr?: string;
  label_en?: string | null;
  description?: string | null;
  category: string;
  direction: Direction;
  subcategory?: string | null;
  unit_of_measure?: string | null;
  applicability_mode: ApplicabilityMode;
  currency?: string;
  is_disbursement?: boolean;
  is_billable?: boolean;
  /** The item's STANDARD expense rate in force today (no carrier, no container
   *  type) — read from the rates since 14120, never a column of its own. */
  default_price?: number | string | null;
  default_price_currency?: string | null;
  default_price_from?: string | null;
  default_price_rate_id?: string | null;
  /** Meeting 6, F4: the standard rate was typed VAT-inclusive — the figure
   *  typed and the VAT rate it was divided by. `default_price` is the HT. */
  default_price_ttc?: number | string | null;
  default_price_vat_rate?: number | string | null;
  /** 14130: the family a client document prints this line under. */
  client_heading_ref_id?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
  shipping_line?: string | null;
  provider_kind?: string | null;
  proof_source?: string | null;
  requires_justification?: boolean;
  receipt_requirement?: ReceiptRequirement;
  disbursement_vat_transparent?: boolean;
  pricing_mode?: PricingMode;
  varies_by_equipment?: boolean;
  service_type_key?: string | null;
  is_active: boolean;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type DictInput = {
  label_fr: string;
  label_en?: string | null;
  description?: string | null;
  category: "disbursement" | "service" | "overhead" | "asset" | "other";
  direction: Direction;
  subcategory?: string | null;
  unit_of_measure?: string | null;
  applicability_mode?: ApplicabilityMode;
  is_disbursement?: boolean;
  is_billable?: boolean;
  default_price?: number | null;
  /** 14130: the family a client document prints this line under. */
  client_heading_ref_id?: string | null;
  currency?: string;
  shipping_line?: string | null;
  provider_kind?: string | null;
  proof_source?: string | null;
  requires_justification?: boolean;
  receipt_requirement?: ReceiptRequirement;
  disbursement_vat_transparent?: boolean;
  pricing_mode?: PricingMode;
  posting_rules: PostingRule[];
  service_tiers?: {
    service_type_id: string;
    service_key?: string | null;
    tier: Tier;
    sort_order?: number;
  }[];
  is_active?: boolean;
  /** Where an AI-suggested posting came from — audit only (meeting 6, F3). */
  posting_suggestion?: dictionaryPosting.Provenance | null;
};
export type DictFull = DictItem & {
  posting_rules: PostingRule[];
  service_tiers: ServiceTier[];
};
export type DictUsage = {
  costing_lines: number;
  cash_request_lines: number;
  purchase_order_items: number;
  invoice_lines: number;
  supplier_invoice_lines: number;
  cost_entries: number;
  expense_rates: number;
};
export type DictCompliance = {
  requires_justification: boolean;
  receipt_requirement: ReceiptRequirement;
  proof_source?: string | null;
  is_disbursement: boolean;
  disbursement_vat_transparent: boolean;
  needs_attention: boolean;
};
export type DictDossier = {
  item: DictFull;
  posting_rules: PostingRule[];
  service_tiers: ServiceTier[];
  usage: DictUsage;
  compliance: DictCompliance;
  /** What THIS viewer may do beyond the dictionary's own verbs. `edit_rates` is
   *  Expense rates (MOD-10) edit — the gate on changing what a line costs. */
  capabilities?: { edit_rates?: boolean };
};
export type DictListFilter = {
  q?: string;
  direction?: Direction;
  category?: string;
  applicability_mode?: ApplicabilityMode;
  service_type_id?: string;
  tier?: string;
  include_inactive?: boolean;
};
export const listDict = (f: DictListFilter = {}) => {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.direction) p.set("direction", f.direction);
  if (f.category) p.set("category", f.category);
  if (f.applicability_mode) p.set("applicability_mode", f.applicability_mode);
  if (f.service_type_id) p.set("service_type_id", f.service_type_id);
  if (f.tier) p.set("tier", f.tier);
  if (f.include_inactive) p.set("include_inactive", "true");
  const qs = p.toString();
  return tenant<DictItem[]>(`/financial-dictionary${qs ? `?${qs}` : ""}`);
};
export const getDict = (id: string) =>
  tenant<DictFull>(`/financial-dictionary/${id}`);

/* ── The shared finder (GET /financial-dictionary/search) ──────────────────
 * Fuzzy, server-ranked search behind <DictionaryFinder>. Distinct from
 * `loadDict({ q })`, which is a plain substring filter for browsing a list:
 * this one matches seeded keywords (local names, abbreviations, misspellings,
 * superseded and legacy codes) and trigram similarity, and returns a `score`
 * so the caller can show the best answer first. Blank term returns []. */
export type DictSearchHit = {
  dictionary_item_id: string;
  code: string;
  label_fr?: string | null;
  label_en?: string | null;
  description?: string | null;
  direction: Direction;
  category: string;
  subcategory?: string | null;
  unit_of_measure?: string | null;
  is_disbursement?: boolean;
  is_billable?: boolean;
  varies_by_equipment?: boolean;
  is_active?: boolean;
  /** The standard rate in force today, when the item has one. */
  default_price?: number | string | null;
  default_price_currency?: string | null;
  /** 14130: the catalogue's client heading for this line. */
  client_heading_ref_id?: string | null;
  client_heading_code?: string | null;
  client_heading_fr?: string | null;
  client_heading_en?: string | null;
  /** The VAT this charge is sold at (its sale rule's), or null when it names none. */
  sale_tax_code_id?: string | null;
  sale_tax_code?: string | null;
  sale_tax_rate_percent?: number | string | null;
  score?: number;
  /** 14342: the rows of one service in its fulfilment modes share this id. */
  sibling_group?: string | null;
  /** The row's fulfilment mode — billed (débours) / own / deposit / service. */
  mode?: SiblingMode | null;
  /** Every mode of the service, when it has more than one (meeting 6, F2).
   *  The finder shows the service once and asks which one. */
  siblings?: DictSearchHit[];
  /** The service's name without the "— Client Account" suffix. */
  group_label_en?: string | null;
  group_label_fr?: string | null;
};
export type SiblingMode = "billed" | "own" | "deposit" | "service";
/** Who a document charges, which decides the sibling a picker presets and
 *  what its guard flags: a document that bills a client, or our own purchase. */
export type Fulfilment = "billed" | "own";
export const searchDict = (opts: {
  q: string;
  limit?: number;
  direction?: Direction;
  service_type_id?: string;
  include_inactive?: boolean;
  /** false lists every fulfilment mode as its own row (service-type mapping). */
  group?: boolean;
  /** "billed": only what a client may be billed (no own cost, no deposit, nothing whose
   *  Billable is off). "bought": only what a supplier may bill us (no service of ours). */
  only?: "billed" | "bought";
}) => {
  const p = new URLSearchParams({ q: opts.q });
  if (opts.limit) p.set("limit", String(opts.limit));
  if (opts.direction) p.set("direction", opts.direction);
  if (opts.service_type_id) p.set("service_type_id", opts.service_type_id);
  if (opts.include_inactive) p.set("include_inactive", "true");
  if (opts.group === false) p.set("group", "false");
  if (opts.only) p.set(opts.only, "true");
  return tenant<DictSearchHit[]>(
    `/financial-dictionary/search?${p.toString()}`,
  );
};

/* ── Siblings (14342, meeting 6 F2) ─────────────────────────────────────── */

export type DictSiblingInfo = {
  dictionary_item_id: string;
  direction: Direction;
  mode: SiblingMode | null;
  /** false: retired. A new line cannot use it; `siblings` holds what is offered today. */
  is_active?: boolean;
  sibling_group: string | null;
  siblings: DictSearchHit[];
};

/*
 * The line guard asks about every line on a document, so the lookups are
 * batched: ids requested in the same tick go out as one
 * GET /financial-dictionary/siblings?ids=… and each answer is kept for the
 * session — a line's siblings do not change while someone edits a costing.
 */
const siblingCache = new Map<string, Promise<DictSiblingInfo | null>>();
let siblingQueue: string[] = [];
let siblingResolvers = new Map<string, (v: DictSiblingInfo | null) => void>();
let siblingTimer: ReturnType<typeof setTimeout> | null = null;

function flushSiblings() {
  const ids = siblingQueue;
  const resolvers = siblingResolvers;
  siblingQueue = [];
  siblingResolvers = new Map();
  siblingTimer = null;
  tenant<Record<string, DictSiblingInfo>>(
    `/financial-dictionary/siblings?ids=${ids.map(encodeURIComponent).join(",")}`,
  )
    .then((map) => {
      for (const id of ids) resolvers.get(id)?.(map?.[id] ?? null);
    })
    .catch(() => {
      // A defined fallback: the guard is advice, so without an answer it
      // stays quiet and the line saves exactly as before. Forgotten from the
      // cache so the next render asks again.
      for (const id of ids) {
        siblingCache.delete(id);
        resolvers.get(id)?.(null);
      }
    });
}

export function dictSiblings(id: string): Promise<DictSiblingInfo | null> {
  const hit = siblingCache.get(id);
  if (hit) return hit;
  const p = new Promise<DictSiblingInfo | null>((resolve) => {
    siblingQueue.push(id);
    siblingResolvers.set(id, resolve);
    if (!siblingTimer) siblingTimer = setTimeout(flushSiblings, 0);
  });
  siblingCache.set(id, p);
  return p;
}

export type UnpairedDictLine = {
  dictionary_item_id: string;
  code: string;
  label_en: string | null;
  label_fr: string;
  direction: Direction;
  sibling_group: string | null;
  reason: "NO_PARTNER" | "MODE_CONTRADICTS_NAME";
};
export const unpairedDictLines = () =>
  tenant<UnpairedDictLine[]>("/financial-dictionary/siblings/unpaired");
export const linkDictSibling = (
  id: string,
  body: { link_to: string } | { stands_alone: true },
) => {
  siblingCache.clear();
  return tenant<DictSiblingInfo>(`/financial-dictionary/${id}/siblings`, {
    method: "POST",
    body,
  });
};

export const dictDossier = (id: string) =>
  tenant<DictDossier>(`/financial-dictionary/${id}/360`);

/* ── Where a line is used (GET /financial-dictionary/:id/usage/:kind) ───────
 * The rows behind the 360's usage tiles — the same table and filter as each
 * count in `DictUsage`, one page at a time. Read with `useListPaged`, which
 * takes the true total off `X-Total-Count`. Each document list needs the view
 * grant of the module that owns it (403 otherwise); rates need only this one. */
export type DictUsageKind =
  "costings" | "cash_requests" | "invoices" | "purchase_orders" | "rates";
export const dictUsagePath = (id: string, kind: DictUsageKind) =>
  `/financial-dictionary/${encodeURIComponent(id)}/usage/${kind}`;
/** One LINE on a document — a costing sheet, cash request, invoice or PO. */
export type DictUsageDoc = {
  row_id: string;
  doc_id: string;
  doc_number?: string | null;
  status?: string | null;
  /** Invoices only: FINAL | PROFORMA | CREDIT_NOTE. */
  doc_type?: string | null;
  doc_date?: string | null;
  currency?: string | null;
  amount: number | string;
  label?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  /** The file's client — or, on a purchase order, the supplier. */
  party_id?: string | null;
  party_name?: string | null;
};
export type DictUsageRate = {
  row_id: string;
  rate: number;
  currency?: string | null;
  effective_from: string;
  effective_to?: string | null;
  note?: string | null;
  provider_name?: string | null;
  provider_kind?: string | null;
  container_type_code?: string | null;
  container_type_name?: string | null;
  container_type_name_fr?: string | null;
  in_force: boolean;
  superseded: boolean;
};
export const createDict = (body: DictInput) =>
  tenant<DictFull>("/financial-dictionary", { method: "POST", body });
export const updateDict = (id: string, body: Partial<DictInput>) =>
  tenant<DictFull>(`/financial-dictionary/${id}`, { method: "PATCH", body });

/* ── Spend over a period (GET /financial-dictionary/:id/spend) ─────────────
 * Three lenses, one dense month axis. The headline is `actual` — the only lens
 * that has actually happened; `estimated` is what a costing planned and
 * `committed` is what has been promised to a third party but may not be posted
 * yet. The server zero-fills every month in the window, so a chart drawn from
 * `months` never closes a gap it should show. */
export type SpendLens = "estimated" | "committed" | "actual";
export type SpendMonth = {
  month: string; // "YYYY-MM"
  estimated: number;
  estimated_count: number;
  committed: number;
  committed_count: number;
  actual: number;
  actual_count: number;
};
export type SpendTotals = {
  estimated: number;
  committed: number;
  actual: number;
  estimated_count: number;
  committed_count: number;
  actual_count: number;
  headline: number;
  variance_committed_actual: number;
  variance_estimated_actual: number;
};
export type SpendDocument = {
  lens: SpendLens;
  doc_type: "costing" | "purchase_order" | "cash_request" | "cost_entry";
  doc_id: string;
  doc_number?: string | null;
  status?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  amount: number | string;
  currency?: string | null;
  /** The amount in the company's base currency; null when no rate converts it (D5). */
  amount_base?: number | null;
  doc_date?: string | null;
  label?: string | null;
};
export type SpendPeriod = { from: string; to: string; swapped?: boolean };
export type DictSpend = {
  item: {
    dictionary_item_id: string;
    code: string;
    label_fr?: string;
    label_en?: string | null;
    currency: string;
    direction: Direction;
  };
  period: SpendPeriod;
  months: SpendMonth[];
  totals: SpendTotals;
  documents: SpendDocument[];
  /** Every amount is in this currency, the company's base (D5). */
  currency?: string;
  /** Lenses this reader does not hold the modules for (D5). */
  hidden?: SpendLens[];
  /** Documents left out of the sums for want of a rate. */
  unconverted?: { count: number; currencies: string[] };
};
export const dictSpend = (
  id: string,
  p: { from?: string; to?: string; include_documents?: boolean; dossier_id?: string | null } = {},
) => {
  const q = new URLSearchParams();
  if (p.from) q.set("from", p.from);
  if (p.to) q.set("to", p.to);
  // One operations file only (meeting 5). Absent = every file.
  if (p.dossier_id) q.set("dossier_id", p.dossier_id);
  if (p.include_documents === false) q.set("include_documents", "false");
  const qs = q.toString();
  return tenant<DictSpend>(
    `/financial-dictionary/${id}/spend${qs ? `?${qs}` : ""}`,
  );
};

/** The paged documents behind the Spend tab's tiles (GET /:id/spend/documents)
 *  — the same rows as `documents` above, one lens at a time, with the true
 *  total. Read with `useListPaged`, passing from / to / dossier_id / lens as
 *  its filters. */
export const dictSpendDocsPath = (id: string) =>
  `/financial-dictionary/${encodeURIComponent(id)}/spend/documents`;

/* ── Cost evolution (GET /financial-dictionary/:id/rate-history) ───────────
 * Grouped into SERIES — one per (provider, shipping line, variant) — because a
 * 20ft and a 40ft price are both current and neither supersedes the other. */
export type RatePoint = {
  expense_rate_id: string;
  rate: number;
  currency?: string | null;
  effective_from: string;
  effective_to?: string | null;
  in_force: boolean;
  superseded: boolean;
  note?: string | null;
  /** Meeting 6, F4: the figure typed included VAT — `rate` is the HT derived
   *  from it, `rate_ttc` the figure as typed, `vat_rate_percent` the divisor. */
  price_includes_vat?: boolean;
  rate_ttc?: number | string | null;
  vat_rate_percent?: number | string | null;
  provider_name?: string | null;
};
export type RateTrend = {
  first: number | null;
  last: number | null;
  delta: number | null;
  delta_pct: number | null;
  direction: "up" | "down" | "flat";
  points: number;
};
export type RateSeries = {
  key: string;
  rate_provider_id?: string | null;
  provider_kind?: RateProviderKind | null;
  provider_name?: string | null;
  container_type_ref_id?: string | null;
  container_type_code?: string | null;
  container_type_name?: string | null;
  container_type_name_fr?: string | null;
  currency: string;
  points: RatePoint[];
  current: RatePoint | null;
  /** The next rate set to start, when one is (services audit ER-05). */
  upcoming?: RatePoint | null;
  trend: RateTrend;
};
export type DictRateEvolution = {
  item: {
    dictionary_item_id: string;
    code: string;
    label_fr?: string;
    label_en?: string | null;
    currency: string;
    provider_kind?: string | null;
  };
  series: RateSeries[];
  trend: RateTrend;
};
export const dictRateHistory = (id: string, asOf?: string) =>
  tenant<DictRateEvolution>(
    `/financial-dictionary/${id}/rate-history${asOf ? `?as_of=${asOf}` : ""}`,
  );

/** Amend a rate the only way an effective-dated series may be amended: the
 *  server expires the open row the day before this one opens. Never an edit. */
/** The shape lives in @praxis/shared (expenseRate.supersede) — one definition. */
export type RateSupersedeInput = expenseRate.Supersede;
export const supersedeDictRate = (id: string, body: RateSupersedeInput) =>
  tenant<DictRateEvolution>(`/financial-dictionary/${id}/rates/supersede`, {
    method: "POST",
    body,
  });

/** One rate for many carriers at once ("apply to all shipping lines"). The ids
 *  are the carriers left ticked. All or nothing: one refusal saves none. */
export type RateApplyAllInput = expenseRate.ApplyAll;
export const applyDictRateToProviders = (id: string, body: RateApplyAllInput) =>
  tenant<{ applied: number; evolution: DictRateEvolution }>(
    `/financial-dictionary/${id}/rates/apply-all`,
    { method: "POST", body },
  );

/** Withdraw a rate that has not started (services audit D1): the server
 *  deletes it and re-opens the rate it closed. Refused for a rate in force. */
export const withdrawDictRate = (id: string, rateId: string) =>
  tenant<DictRateEvolution>(
    `/financial-dictionary/${id}/rates/${rateId}`,
    { method: "DELETE" },
  );

/* ── Bulk Excel import ─────────────────────────────────────────────────────
 * Three steps, deliberately separate: download a template built from THIS
 * tenant's accounts and service keys, upload it to see exactly what will be
 * created and what will not, then commit — partially, so 400 good rows are
 * never lost to one typo. */
export type ImportStagingRow = {
  row?: number;
  raw: Record<string, unknown>;
  data?: Record<string, unknown>;
  reasons?: string[];
  /** A row with no posting gets one suggested at validate time (meeting 6,
   *  F8); commit takes it only once the person has accepted it. */
  ai_posting?: ImportAiPosting;
  accept_posting?: {
    rules: PostingRule[];
    provenance?: dictionaryPosting.Provenance | null;
  } | null;
};
export type ImportAiPosting = {
  source: dictionaryPosting.Source;
  model: string | null;
  cache_entry_id: string | null;
  confidence: dictionaryPosting.Confidence;
  check_needed: boolean;
  direction: Direction;
  rationale: string;
  sources: { title: string; uri: string | null }[];
  search_suggestion_html: string | null;
  fallback_reason: string | null;
  rules: (PostingRule & { tax_code_id?: string | null; mint?: unknown })[];
  acceptable: boolean;
};
export type ImportRejectedRow = {
  row?: number;
  reasons: string[];
  raw: Record<string, unknown>;
};
export type ImportValidateResult = {
  sheet: string;
  parsed: number;
  valid: ImportStagingRow[];
  rejected: ImportRejectedRow[];
  summary: {
    total: number;
    valid: number;
    rejected: number;
    ai_suggested?: number;
    /** Rows past the cap, not read (FD-12). */
    truncated?: number;
    max_rows?: number;
    /** The template's sample row, left in and skipped. */
    sample_skipped?: number;
  };
};
export type ImportCommitResult = {
  created: {
    row?: number;
    dictionary_item_id: string;
    code: string;
    label_fr?: string;
  }[];
  rejected: ImportRejectedRow[];
  /** `prices_dropped`: rows imported without their price, for a reader
   *  without Expense Rates (FD-07). */
  summary: { attempted: number; created: number; rejected: number; prices_dropped?: number };
};
export const downloadDictImportTemplate = (lang = langParam()) =>
  tenantDownload(
    `/financial-dictionary/import/template${lang ? `?lang=${lang}` : ""}`,
    localName("financial-dictionary-template.xlsx", "modele-catalogue-des-frais.xlsx"),
  );
/** `file` is a base64 data URL (FileReader.readAsDataURL) — the same upload
 *  shape the document vault uses, so there is one convention in the product. */
export const validateDictImport = (
  file: string,
  filename?: string,
  onProgress?: (percent: number) => void,
) => {
  const body = { file, filename };
  return onProgress
    ? tenantWithProgress<ImportValidateResult>(
        "/financial-dictionary/import/validate",
        body,
        onProgress,
      )
    : tenant<ImportValidateResult>("/financial-dictionary/import/validate", {
        method: "POST",
        body,
      });
};
export const commitDictImport = (rows: ImportStagingRow[]) =>
  tenant<ImportCommitResult>("/financial-dictionary/import/commit", {
    method: "POST",
    body: { rows },
  });
/** The rejected rows to correct, with the reasons in the words the screen showed. */
export const downloadDictImportErrors = (rows: ImportRejectedRow[], lang = langParam()) =>
  downloadPost(
    `/tenant/financial-dictionary/import/errors${lang ? `?lang=${lang}` : ""}`,
    { rows: rows.map((r) => ({ ...r, reasons: (r.reasons || []).map((why) => serverWords(why)) })) },
    localName("financial-dictionary-rejected.xlsx", "catalogue-des-frais-lignes-rejetees.xlsx"),
  );

/* dictionary_ref — the seeded-but-editable values behind the dropdowns (gear modal).
 * CONTAINER_TYPE and LOAD_MODE are managed here too: they were seed-only until
 * the API enum was opened, which meant a carrier's new box size needed a deploy.
 * Expense Rates and the dossier container editor both read the same list. */
// LOAD_MODE (FCL/LCL) joined the list with the SSDC equipment block (0660):
// a container line records how it was stowed as well as what it is.
// DOCUMENT_TYPE (0669) is the list a person picks from when attaching a file to
// an operations file — distinct from `document_vault.types.js`, which governs
// system-generated documents and doubles as the template key.
export type DictRefKind =
  | "SUBCATEGORY"
  | "UNIT"
  | "PROOF_SOURCE"
  | "PROVIDER_KIND"
  | "CONTAINER_TYPE"
  | "LOAD_MODE"
  | "DOCUMENT_TYPE"
  /** 14130: the families a quotation / invoice prints lines under. */
  | "CLIENT_HEADING"
  /** 15910: the customs regimes, one list for every service. */
  | "CUSTOMS_REGIME"
  /** 16412: the Incoterms, and the units a weight is given in. */
  | "INCOTERM"
  | "WEIGHT_UNIT";
/** `extra` carries the structured facts a consumer computes on rather than
 *  displays — for CONTAINER_TYPE that is `teu` (capacity), `size` (the rate
 *  lookup key) and `family`, so the sized variants of one kind group together.
 *  `teu` and `size` are REQUIRED by the API for that kind: a container type
 *  without them counts as zero TEU and has no rate-card key, and neither
 *  failure raises anything. */
export type DictRefExtra = {
  /** INCOTERM: for sea and inland waterway alone. It says when to use it too. */
  sea_only?: boolean;
  /** WEIGHT_UNIT: what one weighs in kilogrammes, and how it is written after a figure. */
  kg?: number;
  symbol?: string;
  /** CUSTOMS_REGIME: its CAMCIS code, which way the goods go, and when to use it. */
  camcis?: string | null;
  direction?: "IMPORT" | "EXPORT" | null;
  when_en?: string | null;
  when_fr?: string | null;
  teu?: number;
  size?: string;
  family?: string;
  special?: boolean;
  aliases?: string[];
  /** CONTAINER_TYPE only — how the type prints on a marks & numbers line
   *  (`20'RF`). Legacy's vocabulary, because five documents read that string. */
  marks_token?: string;
  /** DOCUMENT_TYPE only. */
  client_visible?: boolean;
  client_scoped?: boolean;
  reusable?: boolean;
};
export type DictRef = {
  ref_id: string;
  kind: DictRefKind;
  code: string;
  name_fr: string;
  name_en?: string | null;
  extra?: DictRefExtra;
  sort_order?: number;
  is_system?: boolean;
  is_active?: boolean;
};
export const listDictRefs = (kind: DictRefKind, includeInactive = false) =>
  tenant<DictRef[]>(
    `/financial-dictionary/refs?kind=${kind}${includeInactive ? "&include_inactive=true" : ""}`,
  );
export const createDictRef = (body: {
  kind: DictRefKind;
  code: string;
  name_fr: string;
  name_en?: string;
  sort_order?: number;
  extra?: DictRefExtra;
}) => tenant<DictRef>("/financial-dictionary/refs", { method: "POST", body });
/** `extra` REPLACES the stored object — send the whole thing, not a fragment. */
export const updateDictRef = (
  id: string,
  body: Partial<{
    name_fr: string;
    /** Null empties it: the French name is read instead. */
    name_en: string | null;
    sort_order: number;
    is_active: boolean;
    extra: DictRefExtra;
  }>,
) =>
  tenant<DictRef>(`/financial-dictionary/refs/${id}`, {
    method: "PATCH",
    body,
  });

/* ── Currencies(/currencies) — for selects ──────────────────────── */
export type Currency = {
  code: string;
  name?: string;
  symbol?: string | null;
  is_active?: boolean;
};
export const listCurrencies = () => tenant<Currency[]>("/currencies");

/* ── Tax codes(/tax-jurisdictions/:id/codes) — for line-item pickers ──
 * There is no flat tax-code endpoint, so aggregate across jurisdictions and
 * expose the sales-applicable VAT codes for quotation / invoice line pickers. */
export type TaxCode = {
  tax_code_id: string;
  code: string;
  kind: string;
  rate_percent?: number | null;
  applies_to?: string | null;
};
/** A tax jurisdiction, as the entity form's default-jurisdiction picker and the
 *  entity tax-registration modal need it (0210's `tax_jurisdiction`). */
export type TaxJurisdiction = {
  jurisdiction_id: string;
  country_code?: string | null;
  name: string;
  currency?: string | null;
  is_active?: boolean;
};
export const listTaxJurisdictions = () =>
  tenant<TaxJurisdiction[]>("/tax-jurisdictions?limit=200");

/**
 * The sales-applicable VAT codes across every jurisdiction, deduped.
 *
 * B1 (class F — mutation-adjacent read on a picker). Both fetches used to be
 * `.catch(() => [])`, which meant that if either the jurisdictions list or
 * ANY per-jurisdiction /codes call failed, an invoice line silently offered
 * zero VAT codes — indistinguishable from a tenant that legitimately has no
 * tax configured. In an OHADA ledger that is a correctness defect, not a
 * cosmetic one. Now:
 *
 *   - The jurisdictions call throws on failure. The caller (a picker inside
 *     a useAction / useResource) surfaces the real message.
 *   - Per-jurisdiction /codes calls STILL tolerate individual failures —
 *     one jurisdiction whose codes endpoint is broken should not zero out
 *     every other jurisdiction's codes — but the caller receives
 *     { codes, degraded, failed_jurisdictions } so a visible marker can be
 *     rendered next to the picker instead of silently missing rows.
 */
export type SalesTaxCodes = {
  codes: TaxCode[];
  /** True when at least one jurisdiction failed to list its codes. */
  degraded: boolean;
  /** IDs of jurisdictions that failed; the caller can name them in the UI. */
  failed_jurisdictions: string[];
};

export const listSalesTaxCodes = (): Promise<SalesTaxCodes> =>
  listVatTaxCodes("sales");

/**
 * The VAT codes for one side of the ledger, across every jurisdiction,
 * deduped: "sales" for what we bill, "purchases" for the recoverable input
 * VAT on what we buy (a dictionary line's purchase rule). A code that scopes
 * no side is offered on both.
 */
export async function listVatTaxCodes(
  side: "sales" | "purchases",
): Promise<SalesTaxCodes> {
  const jurs = await tenant<TaxJurisdiction[]>("/tax-jurisdictions?limit=200");
  const perJur = await Promise.all(
    (jurs || []).map(async (j) => {
      try {
        const codes = await tenant<TaxCode[]>(
          `/tax-jurisdictions/${j.jurisdiction_id}/codes`,
        );
        return { ok: true as const, id: j.jurisdiction_id, codes };
      } catch {
        // Class E — degraded read. The user MUST see the degradation
        // (the returned `degraded` flag drives an inline note in the picker),
        // so this is silent to the reporter but never silent to the UI.
        return {
          ok: false as const,
          id: j.jurisdiction_id,
          codes: [] as TaxCode[],
        };
      }
    }),
  );
  const failed_jurisdictions = perJur.filter((r) => !r.ok).map((r) => r.id);
  const flat = perJur.flatMap((r) => r.codes);
  // VAT codes that apply to this side (or don't scope applies_to). Deduped by id.
  const seen = new Set<string>();
  const codes = flat.filter((c) => {
    if (c.kind !== "VAT") return false;
    if (c.applies_to && c.applies_to !== side) return false;
    if (seen.has(c.tax_code_id)) return false;
    seen.add(c.tax_code_id);
    return true;
  });
  return {
    codes,
    degraded: failed_jurisdictions.length > 0,
    failed_jurisdictions,
  };
}

/* ═══════════════ Party 360° revamp (PR 2) — src/modules/master ═══════════════ */

export type PartyKind = "client" | "supplier";
const base = (kind: PartyKind) =>
  kind === "client" ? "/clients" : "/suppliers";

/* ── Dynamic registries ─────────────────────────────────────────── */
export type Registry = {
  code: string;
  name: string;
  is_system?: boolean;
  is_active?: boolean;
};
export type ClientType = Registry & { client_type_id: string };
export type SupplierType = Registry & { supplier_type_id: string };
export type DocumentType = Registry & {
  document_type_id: string;
  // 0513 widened the registry to cover our own corporate entities, so the same
  // table now backs client/supplier KYC and entity administrative documents.
  applies_to: "CLIENT" | "SUPPLIER" | "BOTH" | "ENTITY" | "ALL";
  requires_expiry?: boolean;
  requires_issuing_authority?: boolean;
  default_severity?: string;
  /** How far ahead of expiry this kind of document starts warning. */
  renewal_lead_days?: number | null;
  /** Advisory: raises a flag when absent, never blocks activation (0512). */
  is_required?: boolean;
  /** The ACTIVATION set (14030): a flagged type is on the 360's "Required to
   *  activate" checklist AND is what the verification gate demands. */
  required_for_activation?: boolean;
  /** ISO-2 jurisdiction the type is exempt OUTSIDE of ('CM' on the ACF), or
   *  null for no exemption. Seeded product data, not a tenant toggle. */
  exempt_outside_country?: string | null;
};
/* The company's own short lists, asked for whole: the server sends 50 unasked,
   and there were 54 document types, of which Settings showed the first 50. */
export const listClientTypes = () => tenant<ClientType[]>("/client-types?limit=200");
export const createClientType = (body: { code: string; name: string }) =>
  tenant<ClientType>("/client-types", { method: "POST", body });
export const updateClientType = (id: string, body: Partial<ClientType>) =>
  tenant<ClientType>(`/client-types/${id}`, { method: "PATCH", body });
export const listSupplierTypes = () =>
  tenant<SupplierType[]>("/supplier-types?limit=200");
export const createSupplierType = (body: { code: string; name: string }) =>
  tenant<SupplierType>("/supplier-types", { method: "POST", body });
export const updateSupplierType = (id: string, body: Partial<SupplierType>) =>
  tenant<SupplierType>(`/supplier-types/${id}`, { method: "PATCH", body });
export const listDocumentTypes = (
  appliesTo?: "CLIENT" | "SUPPLIER" | "ENTITY",
) =>
  tenant<DocumentType[]>(
    `/party-document-types?limit=200${appliesTo ? `&applies_to=${appliesTo}` : ""}`,
  );
export const createDocumentType = (body: {
  code: string;
  name: string;
  applies_to?: string;
  default_severity?: string;
  /** 14030 — start a new type off gating activation. */
  required_for_activation?: boolean;
}) => tenant<DocumentType>("/party-document-types", { method: "POST", body });
export const updateDocumentType = (id: string, body: Partial<DocumentType>) =>
  tenant<DocumentType>(`/party-document-types/${id}`, {
    method: "PATCH",
    body,
  });

/* ── Countries (reference) ──────────────────────────────────────── */
export type RegistrationRequirement = {
  kind: string;
  label_en: string;
  label_fr: string;
  regex: string;
  placeholder: string;
  required: boolean;
};
export type CountryProfile = {
  code: string;
  name: string;
  phone: string;
  currency: string;
  sort_order: number;
  registration_requirements: RegistrationRequirement[];
};
export const listCountries = () => tenant<CountryProfile[]>("/countries");

/* ── Field-requirement config (§5) ──────────────────────────────── */
export type FieldConfigRow = {
  applies_to: "CLIENT" | "SUPPLIER";
  field_key: string;
  field_group: string | null;
  /** Required to CREATE the record. */
  is_required: boolean;
  /** Required to ACTIVATE it (14030) — a separate policy, enforced at the
   *  verification gate rather than on the create form. */
  required_for_activation: boolean;
  is_visible: boolean;
  is_custom?: boolean;
  sort_order: number;
  label_override?: string | null;
};
export type MasterConfig = {
  applies_to: string;
  groups: string[];
  fields: FieldConfigRow[];
};
export const getMasterConfig = (appliesTo: "CLIENT" | "SUPPLIER") =>
  tenant<MasterConfig>(`/master-config/${appliesTo}`);
export const putMasterConfig = (
  appliesTo: "CLIENT" | "SUPPLIER",
  fields: FieldConfigRow[],
) =>
  tenant<MasterConfig>(`/master-config/${appliesTo}`, {
    method: "PUT",
    body: { fields },
  });

/* ── Nested collections (contacts / addresses / banks / documents / … ) ── */
export type Contact = {
  contact_id: string;
  name: string;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  role_tags?: string[];
  is_primary?: boolean;
  language?: string | null;
  timezone?: string | null;
  is_active?: boolean;
};
export type Address = {
  address_id: string;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  type?: string | null;
  is_primary?: boolean;
  is_active?: boolean;
};
export type BankAccount = {
  bank_account_id: string;
  beneficiary_name?: string | null;
  bank_name?: string | null;
  branch?: string | null;
  account_number?: string | null;
  iban?: string | null;
  swift_bic?: string | null;
  currency?: string | null;
  momo_network?: string | null;
  momo_number?: string | null;
  is_primary?: boolean;
  is_verified?: boolean;
  is_active?: boolean;
  masked?: boolean;
};
export type PartyDocument = {
  document_id: string;
  document_type_id?: string | null;
  document_type_name?: string | null;
  document_number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  vault_id?: string | null;
  scan_status?: string;
  physical_ref?: string | null;
  scan_due_on?: string | null;
  verification_status?: string;
  default_severity?: string;
};
export type Registration = {
  registration_id: string;
  country_code?: string | null;
  kind: string;
  number?: string | null;
  issuing_authority?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  verified?: boolean;
};
export type BeneficialOwner = {
  owner_id: string;
  full_name: string;
  date_of_birth?: string | null;
  nationality?: string | null;
  id_type?: string | null;
  id_number?: string | null;
  ownership_percent?: number | null;
  is_pep?: boolean;
  notes?: string | null;
};

/** Generic nested-resource CRUD — one set of helpers for every child collection,
 *  keyed by the URL segment. The parent id is always in the path. */
function nested<T>(seg: string) {
  return {
    list: (kind: PartyKind, id: string) =>
      tenant<T[]>(`${base(kind)}/${id}/${seg}`),
    create: (kind: PartyKind, id: string, body: Partial<T>) =>
      tenant<T>(`${base(kind)}/${id}/${seg}`, { method: "POST", body }),
    update: (kind: PartyKind, id: string, childId: string, body: Partial<T>) =>
      tenant<T>(`${base(kind)}/${id}/${seg}/${childId}`, {
        method: "PATCH",
        body,
      }),
    remove: (kind: PartyKind, id: string, childId: string) =>
      tenant<{ deleted: boolean }>(`${base(kind)}/${id}/${seg}/${childId}`, {
        method: "DELETE",
      }),
  };
}
export const contacts = nested<Contact>("contacts");
export const addresses = nested<Address>("addresses");
export const banks = nested<BankAccount>("banks");
export const documents = nested<PartyDocument>("documents");
/** Human verification of a scanned client/supplier document. Uploading the file
 * only advances scan_status to SCANNED; this explicit approval stamps the
 * record VERIFIED. */
export const verifyDocument = (
  kind: PartyKind,
  partyId: string,
  documentId: string,
) =>
  tenant<PartyDocument>(
    `${base(kind)}/${partyId}/documents/${documentId}/verify`,
    { method: "POST" },
  );
export const registrations = nested<Registration>("registrations");
export const beneficialOwners = nested<BeneficialOwner>("beneficial-owners");

/* ── 360° dossier ───────────────────────────────────────────────── */
export type ComplianceFlag = {
  flag_id: string;
  rule_key: string;
  severity: string;
  message?: string | null;
  created_at?: string;
  onboarding?: boolean;
};
export type Compliance = {
  compliance_state: string;
  can_verify: boolean;
  flags: ComplianceFlag[];
};
export type GlParity = {
  docTotal: number;
  gl: number;
  mismatch: number;
  flagged: boolean;
};
export type Aging = {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
};

// 360 richness (PR3-C §3 / §5) — aliases, likely duplicates, pending governed changes.
export type PartyAlias = {
  alias: string;
  kind?: string | null;
  created_at?: string;
};
export type DedupeCandidate = {
  id: string;
  name?: string | null;
  ref?: string | null;
  status?: string | null;
  score: number;
  reasons: string[];
};
export type PendingChange = {
  change_request_id: string;
  change_type: string;
  target_table?: string | null;
  target_id?: string | null;
  reason?: string | null;
  status: string;
  requested_by?: string | null;
  requested_by_name?: string | null;
  requested_at?: string;
  /** "Client · Probe SARL · Status: Draft to Active", as the Approvals list names it. */
  summary?: string | null;
  /** The change in words, from and to: "Status: Draft to Active". */
  change?: string | null;
  /** The same in French: « Statut : Actif (avant : Brouillon) ». */
  change_fr?: string | null;
  label?: string | null;
  approval_task_id?: string | null;
  /** Decided by the register's approval chain (D1); false: by the approve grant. */
  via_chain?: boolean;
  decider_role?: string | null;
  decider_name?: string | null;
  /** The reader raised it: never offered Approve (A-04), the CEO excepted. */
  mine?: boolean;
  can_override?: boolean;
  /** The chain's current step is the reader's (role or named person). */
  chain_decides?: boolean;
};
/** A decision from a 360's Pending Approval card. A rejection carries why. */
export type ChangeDecision = { note?: string; ceo_override?: boolean };
export type Scorecard = {
  score_on_time: number;
  score_claims: number;
  score_disputes: number;
  score_responsiveness: number;
  score_safety: number;
  score_compliance: number;
  score_overall: number;
  /** P-11: sub-scores that are a fallback, not a measurement. */
  estimated?: string[];
  last_evaluated_at?: string | null;
};

export type Client360 = {
  party: Client & PartyExtras;
  kpis: {
    outstanding: number;
    overdue: number;
    oldest_due_date?: string | null;
    credit_limit: number | null;
    credit_available: number | null;
    ytd_revenue: number;
    dossiers_in_progress: number;
    aging: Aging;
  };
  compliance: Compliance;
  gl_parity: GlParity;
  contacts: Contact[];
  addresses: Address[];
  banks: BankAccount[];
  documents: PartyDocument[];
  registrations: Registration[];
  beneficial_owners: BeneficialOwner[];
  dossiers: {
    dossier_id: string;
    ref?: string | null;
    title?: string | null;
    status?: string | null;
    created_at?: string;
    service_name?: string | null;
    service_name_fr?: string | null;
    value?: number | string | null;
    milestone_total?: number | null;
    milestone_done?: number | null;
    current_milestone?: string | null;
    current_milestone_en?: string | null;
  }[];
  invoices: {
    invoice_id: string;
    doc_number?: string | null;
    type?: string;
    total_ttc: number;
    status?: string;
    payment_due_on?: string | null;
    /** The day it was issued; the day a draft was first saved. */
    invoice_date?: string | null;
  }[];
  receipts: Receipt[];
  advances: {
    advance_id: string;
    amount: number | string;
    applied_amount?: number | string | null;
    received_on?: string | null;
  }[];
  aliases: PartyAlias[];
  duplicate_candidates: DedupeCandidate[];
  pending_changes: PendingChange[];
};
export type Supplier360 = {
  party: Supplier &
    PartyExtras & {
      avl_status?: string | null;
      withholding_rate?: number | null;
    };
  kpis: {
    payables: number;
    overdue_payables: number;
    oldest_due_date?: string | null;
    ytd_spend: number;
    open_purchase_orders: number;
    aging: Aging;
  };
  compliance: Compliance;
  gl_parity: GlParity;
  contacts: Contact[];
  addresses: Address[];
  banks: BankAccount[];
  documents: PartyDocument[];
  registrations: Registration[];
  beneficial_owners: BeneficialOwner[];
  purchase_orders: {
    po_id: string;
    doc_number?: string | null;
    total_ttc?: number | null;
    currency?: string | null;
    status?: string;
    created_at?: string;
  }[];
  supplier_invoices: {
    supplier_invoice_id: string;
    doc_number?: string | null;
    amount_ttc?: number | null;
    wht_total?: number | null;
    /** The bill's own currency; KPIs sum amount × fx_rate in the base (P-03). */
    currency?: string | null;
    fx_rate?: number | string | null;
    status?: string;
    due_on?: string | null;
  }[];
  scorecard: Scorecard;
  aliases: PartyAlias[];
  duplicate_candidates: DedupeCandidate[];
  pending_changes: PendingChange[];
};
export const clientDossier = (id: string) =>
  tenant<Client360>(`/clients/${id}/360`);
export const supplierDossier = (id: string) =>
  tenant<Supplier360>(`/suppliers/${id}/360`);

/* ── Aging drill-down (Aging card → invoice list, both masters) ─────────────── */
export type AgingBucket = keyof Aging;
export type AgingInvoice = {
  id: string;
  doc_number?: string | null;
  due_on?: string | null;
  /** In the base currency, so the bucket sums. */
  amount: number;
  /** A supplier bill's own currency and amount, when it differs (P-03). */
  currency?: string;
  amount_doc?: number;
  bucket: AgingBucket;
  /** > 0 once the due date has passed; 0 otherwise. */
  days_overdue: number;
  /** Days remaining until due; null once overdue or with no due date. */
  days_until_due: number | null;
};
export type AgingDetail = {
  as_of: string;
  bucket: AgingBucket;
  count: number;
  total: number;
  invoices: AgingInvoice[];
};
export const agingDetail = (kind: PartyKind, id: string, bucket: AgingBucket) =>
  tenant<AgingDetail>(
    `${base(kind)}/${id}/aging?bucket=${encodeURIComponent(bucket)}`,
  );

/* ── Deduplication (PR3-C §5.1) ─────────────────────────────────────────────── */
export type DedupeInput = {
  name?: string;
  legal_name?: string;
  email?: string;
  phone?: string;
  registrations?: { kind?: string; number?: string }[];
  exclude_id?: string;
};
export const dedupeCheck = (kind: PartyKind, input: DedupeInput) =>
  tenant<{ candidates: DedupeCandidate[] }>(`${base(kind)}/dedupe-check`, {
    method: "POST",
    body: input,
  });

/* ── Governed merge (PR3-C §5.2) ────────────────────────────────────────────── */
export type MergeParty = {
  id: string;
  ref?: string | null;
  name?: string | null;
};
export type MergePreviewResult = {
  kind: PartyKind;
  survivor: MergeParty;
  loser: MergeParty;
  moves: { table: string; column: string; count: number }[];
  total: number;
};
export const mergePreview = (
  kind: PartyKind,
  id: string,
  survivorId: string,
  loserId: string,
) =>
  tenant<MergePreviewResult>(`${base(kind)}/${id}/merge-preview`, {
    method: "POST",
    body: { survivor_id: survivorId, loser_id: loserId },
  });
export const mergeParty = (
  kind: PartyKind,
  id: string,
  survivorId: string,
  loserId: string,
) =>
  tenant<{
    survivor_id?: string;
    loser_id?: string;
    pending?: boolean;
    change_request_id?: string;
  }>(`${base(kind)}/${id}/merge`, {
    method: "POST",
    body: { survivor_id: survivorId, loser_id: loserId },
  });

/* ── Copy-from-origin (PR3-C §6) ────────────────────────────────────────────── */
export type CloneSection = "banks" | "contacts" | "addresses";
export const cloneFromOrigin = (
  kind: PartyKind,
  id: string,
  sections: CloneSection[],
) =>
  tenant<{ cloned: Record<string, number>; from: string }>(
    `${base(kind)}/${id}/copy-from-origin`,
    { method: "POST", body: { sections } },
  );

/* ── Maker-checker decisions (PR3-C §8) ─────────────────────────────────────── */
export const approveChange = (
  kind: PartyKind,
  id: string,
  changeRequestId: string,
  body: ChangeDecision = {},
) =>
  tenant(`${base(kind)}/${id}/change-requests/${changeRequestId}/approve`, {
    method: "POST",
    body,
  });
export const rejectChange = (
  kind: PartyKind,
  id: string,
  changeRequestId: string,
  body: ChangeDecision = {},
) =>
  tenant(`${base(kind)}/${id}/change-requests/${changeRequestId}/reject`, {
    method: "POST",
    body,
  });

/* ── Masked-bank reveal (PR3-C §3.5) — finance/CEO only; audited server-side ─── */
export const revealBank = (
  kind: PartyKind,
  id: string,
  bankAccountId: string,
) =>
  tenant<{
    bank_account_id: string;
    account_number?: string | null;
    iban?: string | null;
    swift_bic?: string | null;
  }>(`${base(kind)}/${id}/banks/${bankAccountId}/reveal`, { method: "POST" });

/* ── Lifecycle actions ──────────────────────────────────────────── */
export const blockParty = (kind: PartyKind, id: string, reason: string) =>
  tenant(`${base(kind)}/${id}/block`, { method: "POST", body: { reason } });
export const unblockParty = (kind: PartyKind, id: string) =>
  tenant(`${base(kind)}/${id}/unblock`, { method: "POST" });
export const verifyParty = (kind: PartyKind, id: string) =>
  tenant(`${base(kind)}/${id}/verify`, { method: "POST" });
/** Activate / deactivate — a direct `registration_status` transition (governed
 *  like any other sensitive master field: applied at once in TEST/sandbox, opened
 *  as a maker-checker change request in LIVE). */
export const setRegistrationStatus = (
  kind: PartyKind,
  id: string,
  status: "ACTIVE" | "DEACTIVATED",
) =>
  kind === "client"
    ? updateClient(id, { registration_status: status } as Partial<ClientInput>)
    : updateSupplier(id, {
        registration_status: status,
      } as Partial<SupplierInput>);
/** Meeting 6, 3.6 — can this client be discarded? Only a DRAFT with no history;
 *  otherwise the answer names what it has, and the screen says "Deactivate
 *  instead". Gated on the client master's `delete` right (403 otherwise). */
export type ClientDiscardCheck = {
  client_id: string;
  registration_status: string | null;
  can_discard: boolean;
  reason: "NOT_DRAFT" | "HAS_HISTORY" | null;
  history: { key: string; count: number; label: string }[];
};
/** A-06: the same check and discard on either register. */
export type PartyDiscardCheck = Omit<ClientDiscardCheck, "client_id"> & {
  client_id?: string;
  supplier_id?: string;
};
export const partyDiscardCheck = (kind: PartyKind, id: string) =>
  tenant<PartyDiscardCheck>(`/${kind === "client" ? "clients" : "suppliers"}/${id}/discard-check`);
export const discardParty = (kind: PartyKind, id: string) =>
  tenant<{ discarded: true; removed: Record<string, number> }>(
    `/${kind === "client" ? "clients" : "suppliers"}/${id}`,
    { method: "DELETE" },
  );
export const clientDiscardCheck = (id: string) =>
  tenant<ClientDiscardCheck>(`/clients/${id}/discard-check`);
/** Delete a DRAFT client with no history and its own children, in one
 *  audited transaction (a full snapshot is kept in the audit trail). */
export const discardClient = (id: string) =>
  tenant<{ discarded: true; client_id: string; removed: Record<string, number> }>(
    `/clients/${id}`,
    { method: "DELETE" },
  );
/** Smart Copy — a supplier id → a draft client, or a client id → a draft supplier. */
export const convertFromSupplier = (supplierId: string) =>
  tenant<Client>(`/clients/convert-from-supplier/${supplierId}`, {
    method: "POST",
  });
export const convertFromClient = (clientId: string) =>
  tenant<Supplier>(`/suppliers/convert-from-client/${clientId}`, {
    method: "POST",
  });

/* ── The AI-suggested OHADA posting (meeting 6, F3 / F7 / F8) ──────────────
 * POST /financial-dictionary/posting-suggestion — cache first, then a web
 * search, else the labelled local suggestion. Saves nothing. */
export type MintProposal = { code: string; parent_code: string | null; label_fr: string | null };
export type AccountMapping = {
  suggested: string;
  account: string | null;
  how: "exact" | "child" | "mint";
  mint?: MintProposal;
};
export type SuggestedRule = {
  applies_context: PostingContext;
  debit_account: string | null;
  credit_account: string | null;
  tax_code_id: string | null;
  is_disbursement: boolean;
  mapping?: { debit: AccountMapping; credit: AccountMapping };
};
export type PostingSuggestion = {
  source: dictionaryPosting.Source;
  model: string | null;
  cache_entry_id: string | null;
  answered_at: string | null;
  direction: Direction;
  is_disbursement: boolean;
  vat_treatment: dictionaryPosting.VatTreatment;
  rules: SuggestedRule[];
  needs_mint: boolean;
  confidence: dictionaryPosting.Confidence;
  check_needed: boolean;
  rationale: string;
  /** Titles and links as Google returned them — shown, never stored. */
  sources: { title: string; uri: string | null }[];
  /** Google's Search Suggestions (HTML + CSS), required with a grounded answer. */
  search_suggestion_html: string | null;
  matched_label: string | null;
  similarity: number | null;
  fallback_reason: string | null;
  cost: { native: number; currency: string | null; search: number; note?: string };
};
export const suggestDictPosting = (body: dictionaryPosting.Request) =>
  tenant<PostingSuggestion>("/financial-dictionary/posting-suggestion", {
    method: "POST",
    body,
  });

export type PostingReview = {
  review: {
    review_id: string;
    status: "queued" | "running" | "done" | "failed";
    started_at: string;
    finished_at: string | null;
    total: number;
    examined: number;
    mismatches: number;
    fresh_calls: number;
    error: string | null;
  } | null;
  lines: {
    dictionary_item_id: string;
    code: string;
    label_en: string | null;
    label_fr: string;
    direction: Direction;
    category: string;
    outcome: "mismatch" | "no_suggestion";
    reasons: string[];
    source: dictionaryPosting.Source | null;
    model: string | null;
    confidence: dictionaryPosting.Confidence | null;
    suggestion: {
      direction: Direction;
      is_disbursement: boolean;
      vat_treatment: dictionaryPosting.VatTreatment;
      rules: SuggestedRule[];
    } | null;
  }[];
};
export const getPostingReview = () =>
  tenant<PostingReview>("/financial-dictionary/posting-review");
export const startPostingReview = () =>
  tenant<{ review: PostingReview["review"]; already_running: boolean }>(
    "/financial-dictionary/posting-review",
    { method: "POST" },
  );
