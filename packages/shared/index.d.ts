/**
 * Hand-written declarations for the client.
 *
 * The package ships plain CommonJS so the backend can `require` it with no build
 * step (see README.md). These types are what make it a first-class import on the
 * TypeScript side: `z.input<typeof finalInvoice.submit>` has to give the client
 * the EXACT payload shape the API will accept, which means being precise here.
 * `ZodTypeAny` would compile and then quietly erase every field type into `any`
 * — the shared package would typecheck while proving nothing.
 */
import type { z } from "zod";

/** `YYYY-MM-DD`, round-trip validated (see schemas/common.js). */
type IsoDate = z.ZodType<string, string>;
/** Number or numeric string in, number out. */
type Amount = z.ZodType<number, number | string>;

/**
 * Raw `setting` section='pwa' values as the API stores and returns them. Every
 * field is nullable and null means INHERIT (from branding, or from the built-in
 * default) — not "empty". See pwa-design.js.
 */
export type PwaConfig = {
  appName: string | null;
  shortName: string | null;
  description: string | null;
  display: "standalone" | "fullscreen" | "minimal-ui" | "browser" | null;
  orientation: "any" | "portrait" | "landscape" | null;
  themeColor: string | null;
  backgroundColor: string | null;
  iconUrl: string | null;
  iconBackground: string | null;
  iconPadding: number | null;
  iconZoom: number | null;
  iconOffsetX: number | null;
  iconOffsetY: number | null;
  iconRadius: number | null;
  maskableBackground: string | null;
  maskablePadding: number | null;
  splashEnabled: boolean | null;
  splashPreset: "none" | "fade" | "pulse" | "shimmer" | "ring" | "mesh" | null;
  splashDuration: number | null;
  splashBackground: string | null;
  splashTagline: string | null;
  splashShowProgress: boolean | null;
  installEnabled: boolean | null;
  installTitle: string | null;
  installBody: string | null;
  installIosBody: string | null;
  installButton: string | null;
  offlineText: string | null;
  offlineReadyText: string | null;
  updateTitle: string | null;
  updateBody: string | null;
  updateButton: string | null;
  titlebarMode: "surface" | "brand" | "custom" | null;
  titlebarLight: string | null;
  titlebarDark: string | null;
  titlebarImageUrl: string | null;
  titlebarImageOpacity: number | null;
  titlebarBlur: number | null;
};

/** What every consumer actually renders: nothing here is null except the two
 *  asset URLs and the copy overrides, which fall back in the component. */
export type EffectivePwa = {
  name: string;
  shortName: string;
  description: string;
  display: NonNullable<PwaConfig["display"]>;
  orientation: NonNullable<PwaConfig["orientation"]>;
  themeColor: string;
  backgroundColor: string;
  iconUrl: string | null;
  iconBackground: string;
  iconPadding: number;
  iconZoom: number;
  iconOffsetX: number;
  iconOffsetY: number;
  iconRadius: number;
  maskableBackground: string;
  maskablePadding: number;
  splashEnabled: boolean;
  splashPreset: NonNullable<PwaConfig["splashPreset"]>;
  splashDuration: number;
  splashBackground: string;
  splashTagline: string;
  splashShowProgress: boolean;
  splashLogoUrl: string | null;
  installEnabled: boolean;
  installTitle: string | null;
  installBody: string | null;
  installIosBody: string | null;
  installButton: string | null;
  offlineText: string | null;
  offlineReadyText: string | null;
  updateTitle: string | null;
  updateBody: string | null;
  updateButton: string | null;
  titlebarMode: NonNullable<PwaConfig["titlebarMode"]>;
  titlebarLight: string;
  titlebarDark: string;
  titlebarImageUrl: string | null;
  titlebarImageOpacity: number;
  titlebarBlur: number;
};

/** The installed window's title bar, resolved for one theme. `base` is both the
 *  colour the page paints and the `theme_color` the OS paints behind the caption
 *  buttons — they must be the same value or the window shows a seam. */
export type ResolvedTitlebar = {
  base: string;
  imageUrl: string | null;
  /** 0..1 — artwork in a title bar is texture, so the ceiling is low. */
  opacity: number;
  /** px */
  blur: number;
};

/** Branding fields `effectivePwa` inherits from. A subset of the client's
 *  `Branding` type, declared structurally so neither side has to import the
 *  other. */
export type PwaBrandSource = {
  name?: string | null;
  primary?: string | null;
  logoUrl?: string | null;
  theme?: "dark" | "light" | null;
  /** The company's Default Language: the description Praxis writes is in it. */
  language?: "en" | "fr" | null;
};

export declare namespace pwaDesign {
  const PWA_ENUMS: {
    display: readonly NonNullable<PwaConfig["display"]>[];
    orientation: readonly NonNullable<PwaConfig["orientation"]>[];
    splashPreset: readonly NonNullable<PwaConfig["splashPreset"]>[];
  };
  const PWA_RANGES: Record<string, [number, number]>;
  const PWA_BOOLS: readonly string[];
  const PWA_TEXT_MAX: Record<string, number>;
  const PWA_TEXT_DEFAULT_MAX: number;
  const PWA_DEFAULTS: Record<string, string | number | boolean>;
  const SPLASH_FALLBACK_BG: string;
  function effectivePwa(
    pwa: Partial<PwaConfig> | null,
    brand: PwaBrandSource | null,
  ): EffectivePwa;
  /** Artwork box inside the icon canvas, as fractions of the canvas (0..1). */
  function iconLayout(
    cfg: EffectivePwa,
    maskable: boolean,
  ): { size: number; left: number; top: number };
  function resolveTitlebar(
    cfg: EffectivePwa,
    theme: "dark" | "light",
  ): ResolvedTitlebar;
  const TITLEBAR_MODES: readonly NonNullable<PwaConfig["titlebarMode"]>[];
  const SURFACE_LIGHT: string;
  const SURFACE_DARK: string;
  function clamp(n: number, range: [number, number]): number;
}

export declare namespace common {
  const uuid: z.ZodString;
  const isoDate: IsoDate;
  function requiredText(label?: string): z.ZodString;
  const amount: Amount;
  const positiveAmount: Amount;
  const currency: z.ZodString;
  function blankToUndefined<T>(schema: z.ZodType<T>): Blankable<T>;
  const optionalText: Blankable<string>;
  const ianaTimezone: z.ZodType<string, string>;
  const optionalTimezone: Blankable<string>;
  const email: Blankable<string>;
  const countryCode: Blankable<string>;
  const optionalDate: Blankable<string>;
  const phone: Blankable<string>;
  /** Strip spaces/dots/dashes/parentheses and rewrite a leading `00` to `+`. Non-strings pass through. */
  function normalizePhone<T>(v: T): T extends string ? string : T;
  const optionalPercent: BlankableNumeric;
}

/** What Billing › Invoices › By File can be narrowed to. */
export type FilesShown = "left" | "not_billed" | "paid_ahead";

export declare namespace finalInvoice {
  const FILES_SHOWN: readonly FilesShown[];
  const byFile: z.ZodTypeAny;

  const line: z.ZodObject<{
    dictionary_item_id: z.ZodString;
    amount: Amount;
    is_debours: z.ZodOptional<z.ZodBoolean>;
    label: z.ZodOptional<z.ZodString>;
  }>;

  const createDraft: z.ZodObject<{
    entity_id: z.ZodString;
    client_id: z.ZodOptional<z.ZodString>;
    dossier_id: z.ZodOptional<z.ZodString>;
    lines: z.ZodOptional<z.ZodArray<typeof line>>;
  }>;

  const updateDraft: z.ZodObject<{
    client_id: z.ZodOptional<z.ZodString>;
    dossier_id: z.ZodOptional<z.ZodString>;
    lines: z.ZodOptional<z.ZodArray<typeof line>>;
  }>;

  const submit: z.ZodObject<{
    entry_date: IsoDate;
    source_doc_ref: z.ZodString;
  }>;

  const aiUpdate: z.ZodObject<{
    client_id: z.ZodOptional<z.ZodString>;
    dossier_id: z.ZodOptional<z.ZodString>;
    lines: z.ZodOptional<z.ZodArray<typeof line>>;
    invoice_id: z.ZodString;
  }>;

  const aiSubmit: z.ZodObject<{
    entry_date: IsoDate;
    source_doc_ref: z.ZodString;
    invoice_id: z.ZodString;
  }>;
}

/**
 * `debit` / `credit` on a journal line. Number or numeric string in — and `""`,
 * which is how a form represents "this side is empty" — `number | undefined` out.
 */
type Side = z.ZodType<number | undefined, number | string | undefined>;

export declare namespace journalEntry {
  const line: z.ZodObject<{
    account_code: z.ZodString;
    debit: Side;
    credit: Side;
    dossier_id: z.ZodOptional<z.ZodString>;
    dictionary_item_id: z.ZodOptional<z.ZodString>;
    is_debours: z.ZodOptional<z.ZodBoolean>;
    tax_code_id: z.ZodOptional<z.ZodString>;
    currency: z.ZodOptional<z.ZodString>;
    fx_rate: z.ZodOptional<z.ZodNumber>;
  }>;

  /**
   * A bare `ZodType`, not a `ZodObject` — `post` carries an object-level `.refine()`
   * for "journal_code or journal_id". Declaring it as a plain object would
   * compile and then let a caller pass neither.
   */
  const post: z.ZodType<z.output<z.ZodObject<{
      journal_code: z.ZodOptional<z.ZodString>;
      journal_id: z.ZodOptional<z.ZodString>;
      entity_id: z.ZodString;
      entry_date: IsoDate;
      description: z.ZodOptional<z.ZodString>;
      source_doc_ref: z.ZodOptional<z.ZodString>;
      source: z.ZodOptional<
        z.ZodEnum<{ SYSTEM_AUTO: "SYSTEM_AUTO"; SYSTEM_RULE: "SYSTEM_RULE"; HUMAN_MANUAL: "HUMAN_MANUAL"; HUMAN_CORRECTION: "HUMAN_CORRECTION" }>
      >;
      validate: z.ZodOptional<z.ZodBoolean>;
      lines: z.ZodArray<typeof line>;
    }>>, z.input<z.ZodObject<{
      journal_code: z.ZodOptional<z.ZodString>;
      journal_id: z.ZodOptional<z.ZodString>;
      entity_id: z.ZodString;
      entry_date: IsoDate;
      description: z.ZodOptional<z.ZodString>;
      source_doc_ref: z.ZodOptional<z.ZodString>;
      source: z.ZodOptional<
        z.ZodEnum<{ SYSTEM_AUTO: "SYSTEM_AUTO"; SYSTEM_RULE: "SYSTEM_RULE"; HUMAN_MANUAL: "HUMAN_MANUAL"; HUMAN_CORRECTION: "HUMAN_CORRECTION" }>
      >;
      validate: z.ZodOptional<z.ZodBoolean>;
      lines: z.ZodArray<typeof line>;
    }>>>;

  const reverse: z.ZodObject<{
    reason: z.ZodOptional<z.ZodString>;
    entry_date: z.ZodOptional<IsoDate>;
  }>;

  const aiReverse: z.ZodObject<{
    reason: z.ZodOptional<z.ZodString>;
    entry_date: z.ZodOptional<IsoDate>;
    entry_id: z.ZodString;
  }>;
}

/** How a chain's stages share the time: each part of the work totals 100. See rules/stage-shares.js. */
export declare namespace stageShares {
  interface Sharing {
    weight?: number | string | null;
    chain_segment?: string | null;
  }
  /** Every part at 100; `kept` has the share it was just given and the others share the rest. */
  function balance<T extends Sharing>(stages: T[], kept?: T | null): (T & { weight: number })[];
  /** The most this stage can take: every other one with a share keeps one point. */
  function mostFor<T extends Sharing>(stages: T[], stage: T): number;
}

/**
 * The ledger's posting invariants — DOMAIN rules, not shape.
 *
 * Deliberately not Zod: each carries its own API error code, and a `.refine()`
 * would collapse six meanings into one `VALIDATION_ERROR`. See rules/ledger.js.
 */
export declare namespace ledger {
  /** A line as a form holds it — amounts may still be strings. */
  interface ProposedLine {
    account_code?: string;
    debit?: number | string;
    credit?: number | string;
  }
  type Ok = { ok: true };
  type Fail = {
    ok: false;
    /** ENTRY_UNBALANCED · LINE_ONE_SIDE · LINE_NO_ACCOUNT · … — the 422's code. */
    code: string;
    /** Operator-facing. Render it; do not match on it. */
    message: string;
    /** Zero-based index of the offending line, when there is one. */
    line?: number;
  };
  type Result = Ok | Fail;

  /** Decimal → integer minor units. `null` when it has more than 2 decimals. */
  function toMinor(value: number | string | undefined | null): number | null;
  function checkLine(line: ProposedLine | undefined, index: number): Result;
  function checkEntry(lines: ProposedLine[]): Result;
  function checkNoCompensation(lines: ProposedLine[]): Result;
  /** Every invariant, in the order the API applies them. Call this from a form. */
  function checkPostable(lines: ProposedLine[]): Result;
  function totals(lines: ProposedLine[]): {
    debitMinor: number;
    creditMinor: number;
  };
}

/**
 * An optional text field as a FORM sends it: `""` in, `undefined` out.
 *
 * The declaration matters as much as the runtime here — a caller must be able to
 * pass `""` (which every untouched input does) and must NOT be able to read `""`
 * back out, because normalising blanks to `undefined` is the point.
 */
type Blankable<T> = z.ZodType<T | undefined, T | "" | undefined>;

/**
 * The numeric version. Its INPUT accepts a string, because that is what an
 * `<input type="number">` holds — declaring it as `number | ""` compiled and
 * then rejected `defaultValues: { credit_limit: String(row.credit_limit) }`,
 * which is the only way a form can seed one.
 */
type BlankableNumeric = z.ZodType<number | undefined, number | string | undefined>;

/**
 * A field an EDIT may clear: `null` in, `null` out ("empty this column"), as
 * well as everything the blankable field takes. See CLEARABLE in
 * schemas/client-master.js and schemas/supplier-master.js.
 */
type Clearable<S> = S extends z.ZodType<infer O, infer I> ? z.ZodType<O | null, I | null> : never;
type ClearableShape<Shape, K extends keyof Shape> = Omit<Shape, K> & { [P in K]: Clearable<Shape[P]> };
type ClientClearable = "entity_id" | "trading_name" | "niu" | "rccm" | "email" | "payment_terms_days" | "credit_limit";
type SupplierClearable = "entity_id" | "trading_name" | "supplier_type_id" | "niu" | "rccm" | "email" | "rating";

/**
 * The shared identity/terms fields of a client payload. `create` uses it as-is;
 * `update` loosens `name` and adds the lifecycle flags. Declared as a shape type
 * so the two cannot drift.
 */
type ClientBaseShape = {
  entity_id: Blankable<string>;
  name: z.ZodString;
  legal_name: Blankable<string>;
  trading_name: Blankable<string>;
  client_type_id: Blankable<string>;
  niu: Blankable<string>;
  rccm: Blankable<string>;
  email: Blankable<string>;
  /** Review #26 (13900) — company-level phone; requiredness is tenant policy. */
  phone: Blankable<string>;
  address: Blankable<string>;
  city: Blankable<string>;
  country_code: Blankable<string>;
  industry: Blankable<string>;
  website: Blankable<string>;
  notes: Blankable<string>;
  risk_tier: Blankable<string>;
  tax_residency_country: Blankable<string>;
  default_currency: Blankable<string>;
  default_language: Blankable<string>;
  preferred_language: Blankable<"en" | "fr">;
  preferred_channel: Blankable<string>;
  relationship_manager_user_id: Blankable<string>;
  /** "Also notify" logins (D7), written through account_manager.setAlsoNotify. */
  also_notify_user_ids: z.ZodOptional<z.ZodArray<z.ZodString>>;
  payment_terms_days: BlankableNumeric;
  credit_limit: BlankableNumeric;
  credit_insured: z.ZodOptional<z.ZodBoolean>;
  credit_insurance_ref: Blankable<string>;
  credit_insurance_expires_on: Blankable<string>;
  guarantee_amount: BlankableNumeric;
  deposit_amount: BlankableNumeric;
  advance_required: z.ZodOptional<z.ZodBoolean>;
  advance_required_percent: BlankableNumeric;
  kyc_docs: z.ZodOptional<z.ZodArray<z.ZodAny>>;
  is_withholding_agent: z.ZodOptional<z.ZodBoolean>;
};

type RegistrationStatus = z.ZodOptional<
  z.ZodEnum<{ DRAFT: "DRAFT"; PENDING_REVIEW: "PENDING_REVIEW"; ACTIVE: "ACTIVE"; SUSPENDED: "SUSPENDED"; DEACTIVATED: "DEACTIVATED"; ARCHIVED: "ARCHIVED" }>
>;

export declare namespace clientMaster {
  const create: z.ZodObject<ClientBaseShape>;
  const update: z.ZodObject<
    Omit<ClearableShape<ClientBaseShape, ClientClearable>, "name"> & {
      name: z.ZodOptional<z.ZodString>;
      is_active: z.ZodOptional<z.ZodBoolean>;
      registration_status: RegistrationStatus;
    }
  >;
  const aiUpdate: typeof update;
  /** PUT /clients/:id/account-manager — a login, or null to clear (PR 3). */
  const accountManager: z.ZodObject<{ user_id: z.ZodNullable<z.ZodString> }>;
  const aiAccountManager: z.ZodObject<{ user_id: z.ZodNullable<z.ZodString>; client_id: z.ZodString }>;
  /** PUT /clients/:id/also-notify — the whole "Also notify" list (D7). */
  const alsoNotify: z.ZodObject<{ user_ids: z.ZodArray<z.ZodString> }>;
  const aiAlsoNotify: z.ZodObject<{ user_ids: z.ZodArray<z.ZodString>; client_id: z.ZodString }>;
}

/**
 * The client portal's staff-side forms (tenant review 29 Sep 2026, PR 1).
 * See schemas/client-portal.js.
 */
export declare namespace clientPortal {
  type DocumentRequestItem = { document_type_id: string } | { other: string };
  /** "Other: describe it". */
  const describedDocument: z.ZodString;
  const documentRequestItem: z.ZodType<DocumentRequestItem>;
  const documentRequests: z.ZodType<
    { items: DocumentRequestItem[]; note?: string; due_on?: string }, { items: DocumentRequestItem[]; note?: string | null; due_on?: string | null }
  >;
  /** "Ask the Client". */
  type AskClient = {
    client_id: string; dossier_id?: string | null; kind: "DOCUMENT" | "INFO"; doc_type_code?: string | null;
    title?: string | null; note?: string | null; due_on?: string | null; to?: string; mail?: EmailChoice;
  };
  const askClient: z.ZodObject<Record<keyof AskClient, z.ZodTypeAny>> & z.ZodType<AskClient, unknown>;
  type AcceptDocument = { issued_on?: string; expires_on?: string; issuing_authority?: string };
  const acceptDocument: z.ZodType<AcceptDocument, Record<string, string | null | undefined>>;
  const reviewRequest: z.ZodType<
    { decision: "ACCEPT" | "REJECT" | "CANCEL"; note?: string | null; document?: AcceptDocument | null }, unknown
  >;
  type AcceptFields = { asks: boolean; issued_on: boolean; expires_on: boolean; issuing_authority: boolean };
  function acceptFieldsFor(
    type?: { requires_expiry?: boolean | null; requires_issuing_authority?: boolean | null } | null,
  ): AcceptFields;
  function missingAcceptFields(
    type: { requires_expiry?: boolean | null; requires_issuing_authority?: boolean | null } | null | undefined,
    document: Partial<Record<"issued_on" | "expires_on" | "issuing_authority", string | null>> | null | undefined,
  ): Array<"expires_on" | "issuing_authority">;
  const messageEmail: z.ZodType<
    { recipients: string[]; request_key: string; mail?: EmailChoice }, { recipients: string[]; request_key: string; mail?: EmailChoice }
  >;
}

/**
 * Print and Authenticate: a conversation certified as evidence.
 * See schemas/conversation-certificate.js.
 */
export declare namespace conversationCertificate {
  const LIMITS: Readonly<{ messages: number; photos: number; files: number; bytes: number; day: number }>;
  const LANGUAGES: readonly ["en", "fr"];
  const clientThread: z.ZodType<{ client_id: string; thread: string }, unknown>;
  const dayQuery: z.ZodType<{ since: string; until: string }, unknown>;
  const ends: z.ZodType<{ from_message_id: string; to_message_id: string }, unknown>;
  type Issue = { from_message_id: string; to_message_id: string; language: "en" | "fr"; entity_id?: string | null };
  const issue: z.ZodType<Issue, unknown>;
}

/**
 * Compliance flags (Vault › Compliance Flags). See schemas/compliance.js.
 */
export declare namespace compliance {
  const LANGUAGES: readonly ["en", "fr"];
  const run: z.ZodType<{ rules?: string[] }, unknown>;
  const waive: z.ZodType<{ reason: string }, { reason: string }>;
  type DocumentRequest = {
    document_type_ids: string[];
    /** Papers with no type yet, described by whoever asks. */
    others: string[];
    due_on?: string;
    connection_id: string;
    to: string[];
    cc: string[];
    bcc?: string[];
    conversation_id?: string | null;
    language: "en" | "fr";
    subject?: string;
    intro?: string;
  };
  const documentRequest: z.ZodType<DocumentRequest, unknown>;
  const chase: z.ZodType<
    { connection_id?: string; to?: string[]; cc?: string[]; bcc?: string[]; conversation_id?: string | null; subject?: string; intro?: string }, unknown
  >;
  const approveReceived: z.ZodType<
    { document_type_id: string; document?: clientPortal.AcceptDocument | null }, unknown
  >;
  const sendBack: z.ZodType<{ reason: string }, { reason: string }>;
  type MatchEmailPaper = { document_type_id: string; issued_on?: string; expires_on?: string; physical_ref?: string };
  const matchEmailPaper: z.ZodType<MatchEmailPaper, unknown>;
  const emailPaperParams: z.ZodType<{ partyId: string; attachmentId: string }, unknown>;
}

/** The shared identity/terms fields of a supplier payload; see ClientBaseShape. */
type SupplierBaseShape = {
  entity_id: Blankable<string>;
  name: z.ZodString;
  legal_name: Blankable<string>;
  trading_name: Blankable<string>;
  supplier_type: Blankable<string>;
  supplier_type_id: Blankable<string>;
  niu: Blankable<string>;
  rccm: Blankable<string>;
  email: Blankable<string>;
  address: Blankable<string>;
  city: Blankable<string>;
  country_code: Blankable<string>;
  industry: Blankable<string>;
  website: Blankable<string>;
  notes: Blankable<string>;
  evaluation_notes: Blankable<string>;
  risk_tier: Blankable<string>;
  tax_residency_country: Blankable<string>;
  default_currency: Blankable<string>;
  default_language: Blankable<string>;
  preferred_channel: Blankable<string>;
  relationship_manager_user_id: Blankable<string>;
  payment_method: Blankable<string>;
  /** Review #29 (13900) — every accepted method; payment_method mirrors [0]. */
  payment_methods: z.ZodOptional<z.ZodType<string[]>>;
  momo_network: Blankable<string>;
  momo_number: Blankable<string>;
  is_non_resident: z.ZodOptional<z.ZodBoolean>;
  rating: BlankableNumeric;
  withholding_rate: BlankableNumeric;
  withholding_certificate_ref: Blankable<string>;
  withholding_certificate_expires_on: Blankable<string>;
};

export declare namespace supplierMaster {
  const create: z.ZodObject<SupplierBaseShape>;
  const update: z.ZodObject<
    Omit<ClearableShape<SupplierBaseShape, SupplierClearable>, "name"> & {
      name: z.ZodOptional<z.ZodString>;
      is_active: z.ZodOptional<z.ZodBoolean>;
      registration_status: RegistrationStatus;
    }
  >;
  const aiUpdate: typeof update;
}

/**
 * Nested master-data resources shared by both masters. Each `*Create` is the
 * full body a nested POST accepts; each `*Update` is its partial. Typed
 * loosely as objects — the fields are enumerated at runtime in party-common.js
 * and the API strips unknown keys.
 */
export declare namespace partyCommon {
  const contactCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const contactUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const addressCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const addressUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const bankCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const bankUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const documentCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const documentUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const registrationCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const registrationUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const beneficialOwnerCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const beneficialOwnerUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const blockReason: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const ROLE_TAGS: readonly string[];
  const ADDRESS_TYPES: readonly string[];
  /** The bulk import's upload body (D7): the filled template as a data URL. */
  const importUpload: z.ZodObject<{ file: z.ZodString; filename: z.ZodOptional<z.ZodString> }>;
  /** …plus the reviewer's choices: sheet row → a record id, "new" or "skip". */
  const importCommit: z.ZodObject<{
    file: z.ZodString;
    filename: z.ZodOptional<z.ZodString>;
    decisions: z.ZodOptional<z.ZodType<Record<string, string>>>;
  }>;
  const IMPORT_DECISIONS: readonly ["new", "skip"];
}

/**
 * Nested resources owned by a corporate entity (MOD-01). Separate from
 * `partyCommon` because an entity's address is a statutory fact about us, not a
 * delivery point for a counterparty. Typed loosely as objects for the same
 * reason partyCommon is — the fields are enumerated at runtime in
 * entity-common.js and the API strips unknown keys.
 */
export declare namespace entityCommon {
  /** The entity master itself — the API validator is a thin adapter over these. */
  const masterCreate: z.ZodTypeAny;
  const masterUpdate: z.ZodTypeAny;
  const logoUpload: z.ZodObject<Record<string, z.ZodTypeAny>>;
  /** Working calendar — the hours the milestone engine schedules in. */
  const workingCalendarSave: z.ZodTypeAny;
  const workingCalendarDay: z.ZodTypeAny;
  const workingCalendarHoliday: z.ZodTypeAny;
  const setActive: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const masterShapeKeys: readonly string[];
  /** AI-tool envelopes — the same schemas with `entity_id` in the body. */
  const aiUpdate: z.ZodTypeAny;
  const aiSetActive: z.ZodTypeAny;
  const aiSetStatus: z.ZodTypeAny;
  const aiCapTable: z.ZodTypeAny;
  const documentCreate: z.ZodTypeAny;
  const documentUpdate: z.ZodTypeAny;
  const taxRegistrationCreate: z.ZodTypeAny;
  const taxRegistrationUpdate: z.ZodTypeAny;
  const letterheadUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  /** A typed colour ("black", "000", "#C2703D") → "#rrggbb", or null. */
  function colourInput(value: unknown): string | null;
  const TAX_KINDS: readonly string[];
  const FILING_FREQUENCIES: readonly string[];
  const personCreate: z.ZodTypeAny;
  const personUpdate: z.ZodTypeAny;
  const contactCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const contactUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const addressCreate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const addressUpdate: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const registrationCreate: z.ZodTypeAny;
  const registrationUpdate: z.ZodTypeAny;
  const establishmentCreate: z.ZodTypeAny;
  const establishmentUpdate: z.ZodTypeAny;
  const setStatus: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const setStructure: z.ZodObject<Record<string, z.ZodTypeAny>>;
  const PERSON_ROLES: readonly string[];
  /**
   * Every role one person holds — the primary `role` plus the extras in
   * `role_tags` (13850). The single definition both the cap table and the
   * dossier's role pills are built from.
   */
  const personRoles: (person: {
    role?: string | null;
    role_tags?: string[] | null;
  }) => string[];
  const HOLDER_TYPES: readonly string[];
  const ADDRESS_TYPES: readonly string[];
  const ESTABLISHMENT_KINDS: readonly string[];
  const RELATIONSHIP_TYPES: readonly string[];
  const LIFECYCLE_STATES: readonly string[];
  /** Legal lifecycle moves from each state: the API refuses anything else. */
  const LIFECYCLE_TRANSITIONS: Readonly<Record<string, readonly string[]>>;
  /** Title Case label per lifecycle state. */
  const LIFECYCLE_LABELS: Readonly<Record<string, string>>;
  /** Target states a move into needs a written reason for. */
  const LIFECYCLE_REASON_REQUIRED: readonly string[];
  const ACCOUNTING_FRAMEWORKS: readonly string[];
  const CONTACT_ROLE_TAGS: readonly string[];
}

/** One `party_field_config` row, as the API returns it and the form reads it. */
export type FieldConfig = {
  applies_to: "CLIENT" | "SUPPLIER";
  field_key: string;
  field_group: string | null;
  /** Required to CREATE the record (the create form's policy). */
  is_required: boolean;
  /** Required to ACTIVATE it (14030) — the activation gate's policy, and a
   *  separate question from `is_required`. */
  required_for_activation: boolean;
  is_visible: boolean;
  is_custom: boolean;
  sort_order: number;
  label_override: string | null;
};

export declare namespace partyConfig {
  /** `[applies_to, field_key, field_group, is_required, required_for_activation?]` */
  const DEFAULT_ROWS: ReadonlyArray<
    [string, string, string, boolean, boolean?]
  >;
  const GROUP_ORDER: readonly string[];
  function defaultsFor(appliesTo: string): FieldConfig[];
  function effectiveConfig(
    appliesTo: string,
    dbRows: FieldConfig[] | null | undefined,
  ): FieldConfig[];
  function checkRequired(
    data: Record<string, unknown>,
    config: FieldConfig[],
  ): { ok: boolean; missing: string[] };
  function checkActivationRequired(
    data: Record<string, unknown>,
    config: FieldConfig[],
  ): { ok: boolean; missing: string[] };
  /** The fields the New Client / New Supplier forms fill (D6). */
  const FORM_FIELDS: { CLIENT: string[]; SUPPLIER: string[] };
  const FIELD_LABELS: Record<string, string>;
  function isFormField(appliesTo: string, key: string): boolean;
  function labelFor(key: string, override?: string | null): string;
}

/** A country as the reference module and the picker render it. */
export type Country = {
  code: string;
  name: string;
  phone: string;
  currency: string;
};
export type CountryRow = Country & { sort_order: number };
export type RegistrationRequirement = {
  kind: string;
  label_fr: string;
  label_en: string;
  regex: string;
  placeholder: string;
  required: boolean;
};

export declare namespace countries {
  const COUNTRIES: readonly Country[];
  const CATALOGUE: readonly CountryRow[];
  const CEMAC: readonly string[];
  const OHADA: readonly string[];
  const EU: readonly string[];
  const PRIORITY_ORDER: readonly string[];
  const REGISTRATION_REQUIREMENTS: Record<string, RegistrationRequirement[]>;
  function sortOrder(code: string): number;
  function requirementsFor(code: string): RegistrationRequirement[];
  function byCode(code: string): Country | undefined;
  function nameIn(code: string | null | undefined, lang: string): string;
  function phoneCodeFor(code: string): string;
}

/** A currency as the ISO-4217 catalogue and the Smart Currency Picker render it. */
export type Currency = {
  code: string;
  name: string;
  symbol: string;
  decimals: number;
  numeric: string;
};
export type CurrencyRow = Currency & {
  country_code: string | null;
  sort_order: number;
};

/** A currency fixed by treaty to an anchor (XAF/XOF → EUR at 655.957). */
export type CurrencyPeg = {
  anchor: string;
  /** Units of the pegged currency one unit of `anchor` buys. */
  per_anchor: number;
  authority: string;
  source: string;
};
/** A fixed pair, "1 base = rate quote", in the direction asked. */
export type FixedParity = {
  base: string;
  quote: string;
  rate: number;
  authority: string;
  anchor: string;
  source: string;
};

export declare namespace currencies {
  const CURRENCIES: readonly Currency[];
  const CATALOGUE: readonly CurrencyRow[];
  const PEGS: Readonly<Record<string, CurrencyPeg>>;
  function pegOf(code: string): CurrencyPeg | null;
  /** The fixed parity for a pair in either direction, or null when a market sets it. */
  function fixedParity(base: string, quote: string): FixedParity | null;
  function isFixedPair(base: string, quote: string): boolean;
  function byCode(code: string): Currency | undefined;
  function decimalsFor(code: string): number;
  /** The countries that trade in a currency, priority-ordered; `[]` when none. */
  function countriesFor(code: string): { code: string; name: string }[];
  /** The currency a country trades in (full catalogue row), or undefined. */
  function forCountry(countryCode: string): Currency | undefined;
  /** The most representative country for a currency (for its flag), or null. */
  function representativeCountry(code: string): string | null;
}

/** One canonical geographic IANA timezone (or UTC). */
export type Timezone = {
  id: string;
  region: string;
  city: string;
  country_code: string | null;
  comment: string;
  /** Deprecated IANA links retained for discovery, never for persistence. */
  aliases: readonly string[];
};

export declare namespace timezones {
  const TZDB_VERSION: string;
  /** All 418 geographic tzdb zones plus UTC. */
  const CATALOGUE: readonly Timezone[];
  const ALIASES: Readonly<Record<string, string>>;
  function normalize(id: string): string;
  function isValid(id: string): boolean;
  function byId(id: string): Timezone | undefined;
}

export type LegalFormSource = "GLEIF_ISO_20275" | "OHADA";
export type LegalFormKind =
  "LEGAL_ENTITY" | "REGISTERED_BUSINESS" | "UNINCORPORATED" | "ESTABLISHMENT";
export type LegalForm = {
  key: string;
  code: string;
  source: LegalFormSource;
  source_version: string;
  source_url: string;
  country_code: string;
  country_name: string;
  jurisdiction_code: string;
  jurisdiction_name: string;
  name: string;
  abbreviation: string;
  aliases: readonly string[];
  kind: LegalFormKind;
};
export type LegalFormReference = {
  source?: string | null;
  code?: string | null;
  countryCode?: string | null;
  jurisdictionCode?: string | null;
};

export declare namespace legalForms {
  const SOURCE_ISO: "GLEIF_ISO_20275";
  const SOURCE_OHADA: "OHADA";
  const GLEIF_VERSION: string;
  const GLEIF_RELEASED_ON: string;
  const GLEIF_SOURCE_URL: string;
  const GLEIF_SOURCE_SHA256: string;
  const OHADA_VERSION: string;
  const OHADA_MEMBERS: readonly string[];
  /** Active ISO forms plus verified OHADA supplements. */
  const CATALOGUE: readonly LegalForm[];
  function forCountry(countryCode: string): readonly LegalForm[];
  function byKey(key: string): LegalForm | undefined;
  function byReference(reference: LegalFormReference): LegalForm | undefined;
  function matchStored(
    countryCode: string,
    value: string,
  ): LegalForm | undefined;
  function isValidReference(reference: LegalFormReference): boolean;
}

export type TaxRegime = {
  code: string;
  label_fr: string;
  label_en: string;
  hint_fr: string;
  hint_en: string;
};

export declare namespace taxRegimes {
  const TAX_REGIMES: readonly TaxRegime[];
  const TAX_REGIME_CODES: readonly string[];
  function byCode(code: string): TaxRegime | null;
  function labelFor(code: string, lang?: string): string;
  function hintFor(code: string, lang?: string): string;
}

/** Names Praxis ships in a company's own lists, English to French. See data/shipped-names.js. */
export declare namespace shippedNames {
  const DOCUMENT_TYPES: Readonly<Record<string, string>>;
  const CLIENT_CATEGORIES: Readonly<Record<string, string>>;
  const SUPPLIER_CATEGORIES: Readonly<Record<string, string>>;
  function sayName(list: Readonly<Record<string, string>>, name: string | null | undefined, lang: string): string;
}

/**
 * Marks & Numbers — the FORMAT, not a shape.
 *
 * Byte-identical to the legacy generator (`01*20'RF, 02*40'HC`) because the
 * final invoice, transit order, delivery note and both costing packages read
 * the string. Nobody types it (OPS-02): the API fills it from the containers, or
 * from the packages (`24*PKG`) where there is no container, and the client
 * previews the same answer while the form is open. See rules/marks.js.
 */
export type MarksContainerType = {
  code?: string;
  extra?: { marks_token?: string; size?: string; family?: string };
};
export type MarksLine = { qty: number | string; container_type_ref_id: string };

export declare namespace containerNumber {
  /** Capitals, without the spaces and dashes people type. */
  function clean(value: unknown): string;
  /** What is said of one that is not. */
  const NOT_A_NUMBER: string;
  /** Four letters and seven digits. */
  function isContainerNumber(value: unknown): boolean;
  /** A whole number, or one of those already held. */
  function mayBeWritten(value: unknown, held?: ReadonlyArray<unknown>): boolean;
  /** A whole number whose last digit disagrees with the rest. */
  function isDoubtful(value: unknown): boolean;
  /** Does the last digit fit the ten characters before it (ISO 6346)? */
  function checkDigitFits(value: unknown): boolean;
}

/** A customs regime under its two codes. See rules/customs-regime.js. */
export declare namespace customsRegime {
  type Direction = "IMPORT" | "EXPORT";
  /** What a regime's row carries beside its code and names. */
  type Extra = { camcis?: string | null; direction?: Direction | null; when_en?: string | null; when_fr?: string | null };
  const DIRECTIONS: ReadonlyArray<Direction>;
  /** "IMP (IM4)", or the one code there is. */
  function codes(code: string | null | undefined, camcis?: string | null): string;
  /** "IMP (IM4) Home Use". */
  function label(code: string | null | undefined, camcis?: string | null, name?: string | null): string;
  /** Import or export, or null when neither the list nor the code says. */
  function direction(code: string | null | undefined, extra?: { direction?: unknown } | null): Direction | null;
}

/** The lists every form picks from (Operating Standards, MOD-84). See schemas/standard-list.js. */
export declare namespace standardList {
  type Kind =
    | "SUBCATEGORY" | "UNIT" | "PROOF_SOURCE" | "PROVIDER_KIND" | "CONTAINER_TYPE"
    | "LOAD_MODE" | "DOCUMENT_TYPE" | "CLIENT_HEADING" | "CUSTOMS_REGIME"
    | "INCOTERM" | "WEIGHT_UNIT";
  type Create = {
    kind: Kind;
    code: string;
    name_fr: string;
    name_en?: string | null;
    extra?: Record<string, unknown>;
    sort_order?: number;
  };
  type Update = Partial<Omit<Create, "kind" | "code">> & { is_active?: boolean };
  const KINDS: ReadonlyArray<Kind>;
  const create: z.ZodType<Create, unknown>;
  const update: z.ZodType<Update, unknown>;
  /** What is wrong with a value's own facts, each in words, or an empty list. */
  function extraProblems(kind: Kind | string, extra?: Record<string, unknown> | null): { field: string; message: string }[];
  /** What is wrong with the code itself, in words, or null. */
  function codeProblem(kind: Kind | string, code: string): string | null;
}

export declare namespace fileContainers {
  /** PUT /operations/:id/containers: the file's whole list. */
  const replace: z.ZodType<{ lines: unknown[] }, unknown>;
  /** POST /operations/:id/containers: one more, by its number. */
  const addNumber: z.ZodType<{ container_no: string; container_type_ref_id: string }, unknown>;
  /** What is wrong with the list as a whole, each with the box it belongs to.
   *  `held`: the numbers the file holds today, which are never refused. */
  function problems(
    lines: ReadonlyArray<{ qty?: number | string | null; units?: ReadonlyArray<{ container_no?: string | null }> | null }>,
    held?: ReadonlyArray<string | null | undefined>,
  ): { code: "TOO_MANY_UNITS" | "CONTAINER_NUMBER" | "DUPLICATE_CONTAINER"; message: string; line: number; unit?: number; field: "qty" | "container_no" }[];
}

/** Extra charges on a sea import (MOD-28). See schemas/extra-charge.js. */
export declare namespace extraCharge {
  type Kind = "DRY" | "SPECIAL" | "REEFER";
  type Size = "20" | "40" | "45";
  type PortSize = "20" | "40";
  type Charge = "DEMURRAGE" | "STORAGE" | "YARD" | "PLUGGING" | "DETENTION";
  const KINDS: readonly Kind[];
  const SIZES: readonly Size[];
  const PORT_SIZES: readonly PortSize[];
  const CHARGES: readonly Charge[];
  /** The two a shipping line bills, and so the two a discount touches. */
  const LINE_CHARGES: readonly Charge[];

  type LinePrice = { first: number; then: number; empty: number };
  type LineBody = {
    currency: string;
    first_days: number;
    prices: Record<Kind, Record<Size, LinePrice>>;
    free: { zone: string; port: Record<Kind, number>; empty: Record<Kind, number>; first_days?: number | null }[];
  };
  type PortPrice = Record<PortSize, number>;
  type PortBody = {
    currency: string;
    storage: {
      free_days: number;
      working_days: boolean;
      bands: { to: number | null; local: PortPrice; transit: PortPrice }[];
      shares: { name: string; percent: number }[];
      transit_zones: string[];
    };
    yard: { after_days: number; amount: PortPrice };
    plugging: { per_day: PortPrice };
  };
  type Origin = {
    effective_from: string;
    is_estimate?: boolean;
    source_name?: string | null;
    source_url?: string | null;
  };
  /** What can be tried without changing anything. */
  type Tries = { leave_on?: string | null; return_days?: number | null; discount_percent?: number | null };
  /** What a file keeps about its extra charges. Null is an answer; what is not sent stays as it is. */
  type FilePlan = {
    zone?: string | null;
    leave_on?: string | null;
    return_days?: number | null;
    discount_percent?: number | null;
    free_port_days?: number | null;
    free_empty_days?: number | null;
  };
  type Question = Tries & {
    dossier_id?: string | null;
    rate_provider_id?: string | null;
    port_place_id: string;
    zone?: string | null;
    arrived_on: string;
    containers: { container_type_ref_id: string; qty: number }[];
    free_port_days?: number | null;
    free_empty_days?: number | null;
  };

  const lineBody: z.ZodType<LineBody, unknown>;
  const portBody: z.ZodType<PortBody, unknown>;
  /** PUT /extra-charge-simulations/rates/line */
  const saveLine: z.ZodType<Origin & { rate_provider_id: string; country: string; body: LineBody }, unknown>;
  /** PUT /extra-charge-simulations/rates/port */
  const savePort: z.ZodType<Origin & { port_place_id: string; body: PortBody }, unknown>;
  /** POST /extra-charge-simulations/file/:dossierId */
  const tryOnFile: z.ZodType<Tries & FilePlan, unknown>;
  /** PUT /extra-charge-simulations/file/:dossierId */
  const saveOnFile: z.ZodType<FilePlan, unknown>;
  const saveOnFileById: z.ZodType<FilePlan & { dossier_id: string }, unknown>;
  /** POST /extra-charge-simulations and /preview */
  const compute: z.ZodType<Question, unknown>;
  /** POST /extra-charge-simulations/file/:dossierId/costing */
  const updateCosting: z.ZodType<{ reason?: string | null }, unknown>;
  const updateCostingById: z.ZodType<{ dossier_id: string; reason?: string | null }, unknown>;
  /** POST /extra-charge-simulations/file/:dossierId/quotation */
  const quoteFile: z.ZodType<{ quotation_id?: string | null }, unknown>;
  const quoteFileById: z.ZodType<{ dossier_id: string; quotation_id: string }, unknown>;
  /** POST /extra-charge-simulations/quotation */
  const quote: z.ZodType<{ quotation_id?: string | null; client_id?: string | null; question: Question }, unknown>;
}

export declare namespace marks {
  /** Family → legacy's type code (DRY→DC, REEFER→RF, …). */
  const FAMILY_TOKEN: Readonly<Record<string, string>>;
  /** How one container type prints. Never returns an empty string. */
  function marksTokenFor(type: MarksContainerType): string;
  /** The whole string for a file's equipment; empty when nothing qualifies. */
  function marksFromContainers(
    lines: MarksLine[],
    typesById:
      Map<string, MarksContainerType> | Record<string, MarksContainerType>,
  ): string;
  /** What one package prints as (`PKG`). */
  const PACKAGE_TOKEN: string;
  /** `24*PKG`; empty when there is no count above zero. */
  function marksFromPackages(count: number | string | null | undefined): string;
  /** The containers, or the packages where there is no container. */
  function marksForFile(file: {
    lines?: MarksLine[] | null;
    typesById?:
      Map<string, MarksContainerType> | Record<string, MarksContainerType>;
    packages?: number | string | null;
  }): string;
}

/**
 * Which notifications may INTERRUPT — sound, hold the banner until dealt with,
 * vibrate a phone. Shared because the API stamps it onto the push payload, the
 * socket listener decides whether to make a noise with it, and the Preferences
 * matrix draws its default from it. See rules/notification-interrupt.js.
 */
export declare namespace notificationInterrupt {
  /** Categories that interrupt regardless of priority. */
  const INTERRUPT_CATEGORIES: ReadonlySet<string>;
  /** The pseudo-channel these preferences are stored under (migration 13795). */
  const INTERRUPT_CHANNEL: "INTERRUPT";
  /** The answer absent any preference: anything HIGH, plus approvals and comms. */
  function defaultInterrupt(input: {
    priority?: string | null;
    category?: string | null;
  }): boolean;
  /**
   * The answer for one notification and one user. An explicit `false`
   * preference silences a category even for HIGH; only security notifications
   * ignore preferences, and that is enforced in the service, not here.
   */
  function interruptFor(input: {
    priority?: string | null;
    category?: string | null;
    preference?: boolean | null;
  }): boolean;
}

/**
 * Which categories EMAIL by default — the opt-out exception to email's
 * opt-in rule (every other category emails only when asked). Shared because
 * the API hands the default to the EMAIL preference read and the Preferences
 * matrix draws its checkbox from it. See rules/notification-email-default.js.
 */
export declare namespace notificationEmailDefault {
  /** Categories whose EMAIL channel defaults ON: tasks, client activity, approvals, and the reader's files. */
  const EMAIL_DEFAULT_CATEGORIES: ReadonlySet<string>;
  /** The answer absent any preference row. */
  function emailDefaultFor(category?: string | null): boolean;
}

/**
 * Where a notification about an `entity_ref` should take the reader.
 *
 * Shared because the API stamps `notification.link_url` from it when the row is
 * written and the client resolves it again when the row is drawn — every
 * notification predating that column has a null `link_url` and a good
 * `entity_ref`. See rules/entity-route.js for why one copy rather than two.
 */
export type EntityLinkPrecision = "record" | "section";
export type EntityLink = { url: string; precision: EntityLinkPrecision };

export declare namespace entityRoute {
  /** The URL shape for a type with a detail route: either a path `prefix` the id
   *  is appended to, or a list `path` the id rides on as a `query` parameter. */
  type DetailSpec =
    | { prefix: string; query?: undefined }
    | { path: string; query: string; prefix?: undefined };
  /** Types with a detail route; the id opens the record itself. */
  const DETAIL: Readonly<Record<string, DetailSpec>>;
  /** Types with no detail route; the link opens the list that holds them. */
  const SECTION: Readonly<Record<string, string>>;
  /** "email_thread:39cb…" → { type, id }. Null for an empty ref. */
  function parseRef(
    entityRef?: string | null,
  ): { type: string; id: string } | null;
  /**
   * The link, or null when the ref maps nowhere — a `domain:` alert, or a
   * notification with no entity at all (a God Mode PIN has no page, and
   * inventing one would send the reader back where they clicked from).
   */
  function linkFor(entityRef?: string | null): EntityLink | null;
  /** Just the path, for callers indifferent to how precise it is. */
  function urlFor(entityRef?: string | null): string | null;
  /**
   * The reverse of `urlFor`: a path, root-relative URL or absolute URL back to
   * the record it addresses. Null for a section landing, which names no record.
   */
  function parseUrl(
    href?: string | null,
  ): { type: string; id: string; precision: "record" } | null;
  /** Every path this module can emit — what the router test asserts against. */
  function allRoutes(): string[];
}

/**
 * What in a message body is a link, and where does it go.
 *
 * Shared because the API and the client must agree on it: the API decides which
 * URLs to unfurl and what to store, the client decides what is clickable. See
 * rules/link-detect.js.
 */
export type DetectedLinkKind = "web" | "app" | "mail";
export type DetectedLink = {
  /** Index into the body this link was found in. */
  start: number;
  end: number;
  /** Exactly the characters the sender typed. */
  raw: string;
  kind: DetectedLinkKind;
  /** Absolute URL for "web", `mailto:` for "mail", the in-app path for "app". */
  href: string;
  /** The record an in-app link names, when it names one. */
  entity?: { type: string; id: string; precision: "record" } | null;
  /** English surface copy for an in-app chip, run through `tr()` by the client. */
  label?: string | null;
};

export declare namespace linkDetect {
  const MAX_LINKS: number;
  /** Entity type → the word a chip carries for it. */
  const APP_LABEL: Readonly<Record<string, string>>;
  /** Every link in a body, in the order they appear. */
  function extractLinks(text?: string | null): DetectedLink[];
  /** The cache/dedup key for a URL: canonical, no fragment. Null when refused. */
  function normaliseUrl(href: string): string | null;
  /** The distinct web URLs in a body — what the unfurl queue is fed. */
  function webUrls(text?: string | null): string[];
  /** The records the in-app links point at, as `entity_ref` strings. */
  function entityRefs(text?: string | null): string[];
  /** The in-app path for a URL on a host the caller owns, else null. */
  function toAppPath(
    href: string,
    selfHosts?: ReadonlyArray<string>,
  ): string | null;
  /** Sentence punctuation peeled off a candidate's tail. */
  function peelTail(candidate: string): string;
}

/**
 * Who a chat message names with an @, and where. Shared because the API
 * decides who is notified and the bubble decides what is drawn as a name chip.
 * See rules/mention-detect.js.
 */
export type MentionPerson = { user_id: string; name?: string | null; full_name?: string | null };
export type DetectedMention = {
  start: number;
  end: number;
  /** Exactly what was typed, the `@` included. */
  raw: string;
  /** `@all`: every member but the writer. */
  all: boolean;
  /** The people named; empty for `@all`. Two members who share a name are both here. */
  user_ids: string[];
};

export declare namespace mentionDetect {
  const ALL: string;
  /** `@all`, and « @tous » for a reader of French. */
  const ALL_WORDS: readonly string[];
  const MAX_QUERY: number;
  function findMentions(
    text: string | null | undefined,
    people: ReadonlyArray<MentionPerson>,
    opts?: { allowAll?: boolean },
  ): DetectedMention[];
  function mentionTargets(
    text: string | null | undefined,
    people: ReadonlyArray<MentionPerson>,
    opts?: { allowAll?: boolean },
  ): { all: boolean; user_ids: string[] };
  /** The name being typed at the cursor, for the composer's picker. */
  function activeQuery(beforeCursor: string | null | undefined): { start: number; query: string } | null;
}

/**
 * Quick PIN — the length, and why a PIN is refused. Shared because the API
 * refuses a weak PIN at registration and the My security screen says so as the
 * user types. See rules/quick-pin.js.
 */
export declare namespace quickPin {
  const PIN_LENGTH: number;
  /** The reason a PIN is refused, in plain words — or null when it is fine. */
  function weakPinReason(pin: string | null | undefined): string | null;
}

/** The KPIs Praxis ships: the company default and one set for each common role. See rules/kpi-roles.js. */
export declare namespace kpiRoles {
  /** Every KPI name and target sentence Praxis wrote. */
  const WORDS: string[];
  /** Did Praxis write this name or sentence? One a company typed is not translated. */
  function isShipped(text: string | null | undefined): boolean;
}

/**
 * The working week, per day: worked or not, from when to when, on site or
 * remote. `employee.work_schedule` stores it and `employee.working_hours` — the
 * line a contract prints — is DERIVED from it by `summarise()` on every write,
 * so the sentence and the grid cannot disagree. See rules/work-schedule.js.
 */
export type WorkDayCode = "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN";
export type WorkDayMode = "ON_SITE" | "REMOTE";
export type WorkDay = {
  day: WorkDayCode;
  worked: boolean;
  /** `HH:MM`, 24-hour. */
  start: string;
  end: string;
  mode: WorkDayMode;
};
export type WorkSchedule = { days: WorkDay[] };

export declare namespace workSchedule {
  /** One day, as the API accepts it. */
  const daySchema: z.ZodType<WorkDay, unknown>;
  /** The week — `employee.work_schedule`'s wire shape. Nullable: clearing the
   *  grid is a real edit, and it takes the derived line with it. */
  const schema: z.ZodType<WorkSchedule | null | undefined, unknown>;
  const DAYS: ReadonlyArray<{
    code: WorkDayCode;
    label: string;
    short: string;
  }>;
  const DAY_CODES: ReadonlyArray<WorkDayCode>;
  const MODES: ReadonlyArray<WorkDayMode>;
  const DEFAULT_START: string;
  const DEFAULT_END: string;
  /** Mon–Fri, 09:00–17:00, on site — what the new-employee form opens with. */
  function defaultSchedule(): WorkSchedule;
  /** Canonical shape, or null when nothing schedule-shaped arrived. */
  function normalise(input: unknown): WorkSchedule | null;
  /** `"9:5"` → `"09:05"`; not a time of day → null. */
  function normaliseTime(value: unknown): string | null;
  /** The line a contract prints ("Mon–Fri, 09:00–17:00"). */
  function summarise(schedule: unknown): string;
  function weeklyHours(schedule: unknown): number;
  /** "On-site" | "Remote" | "Hybrid" — vacancy.work_mode's three words. */
  function workMode(schedule: unknown): string | null;
  function workedDays(schedule: WorkSchedule | null): WorkDay[];
}

/**
 * Website settings payloads. Every one is a FORM the settings screens render
 * and the API validates — one definition, so a field that accepts a value
 * cannot hand the API something it refuses.
 *
 * Typed as concrete Zod objects rather than `ZodTypeAny` for the reason stated
 * at the top of this file: the loose form compiles and erases every field into
 * `any`, which makes the shared package typecheck while proving nothing.
 */
export declare const siteSettings: {
  theme: z.ZodObject<{
    primary_hex: z.ZodString;
    secondary_hex: z.ZodTypeAny;
    tertiary_hex: z.ZodTypeAny;
    font_display: z.ZodString;
    font_body: z.ZodString;
    font_mono: z.ZodString;
    radius_px: z.ZodTypeAny;
    default_mode: z.ZodEnum<{ light: "light"; dark: "dark" }>;
    label_case: z.ZodOptional<z.ZodEnum<{ TITLE: "TITLE"; AS_WRITTEN: "AS_WRITTEN" }>>;
  }>;
  socialLink: z.ZodTypeAny;
  partner: z.ZodTypeAny;
  credential: z.ZodTypeAny;
  /** One field at a time, from the partners screen (14660). */
  partnerPatch: z.ZodTypeAny;
  credentialPatch: z.ZodTypeAny;
  about: z.ZodTypeAny;
  leader: z.ZodTypeAny;
  entityPublicStory: z.ZodTypeAny;
  HEX: z.ZodString;

  /**
   * The website's image slots (§6.3), and what each one accepts.
   *
   * Typed concretely for the reason the theme object is: the settings upload
   * control READS these numbers to state a constraint before the file dialog
   * opens, and a `Record<string, any>` would let it print a field that does not
   * exist. `evidence` and `transparent` in particular are rules, not metadata —
   * §1.3's generated-imagery line and O-3's white-rectangle problem — and both
   * are decided by a `boolean` the compiler should be checking.
   */
  SITE_MEDIA_SLOTS: Record<
    "leader-portrait" | "partner-mark" | "credential-mark" | "entity-cover",
    {
      role: string;
      evidence: boolean;
      transparent: boolean;
      maxBytes: number;
      minWidth: number;
      aspect: string;
    }
  >;
  SITE_MEDIA_SLOT_IDS: string[];
  SITE_MEDIA_PROVENANCE: string[];
  siteMediaUpload: z.ZodTypeAny;

  /** The website's switches (14600): languages offered and the optional
   *  sections, every one of them off until a tenant turns it on. */
  siteSwitches: z.ZodTypeAny;
  SITE_SWITCHES: SiteSwitchKey[];

  /** The AI profile (14700): what AI assistants read about the company.
   *  Every field is optional, so the object itself validates a partial PUT. */
  aiProfile: z.ZodTypeAny;
};

export type SiteSwitchKey =
  | "top_rail"
  | "portfolio"
  | "corridors"
  | "case_notes"
  | "careers_in_header"
  | "visitor_theme_switch";

/**
 * Which language a tenant's website requires, and what its public reads may
 * fall back to (rules/site-languages.js). English always offered, French
 * opt-in; English only means English is required and French never shown.
 */
/**
 * The website's brand layer (14660): photograph slots, the About page's
 * sections and the trust documents. See schemas/site-brand.js.
 */
export declare const siteBrand: {
  SITE_IMAGE_SLOTS: Record<
    string,
    { page: "home" | "about" | "partners" | "trust" | "services" | "pages"; label: string; aspect: string }
  >;
  SITE_IMAGE_LIMITS: { maxBytes: number; minWidth: number };
  isImageSlot: (key: string) => boolean;
  imageSlotKey: z.ZodTypeAny;
  imageAlt: z.ZodObject<{
    alt_en: z.ZodTypeAny;
    alt_fr: z.ZodTypeAny;
  }>;
  imageUpload: z.ZodTypeAny;
  aboutSections: z.ZodTypeAny;
  DOCUMENT_KINDS: ("POLICY" | "LEGAL")[];
  DOCUMENT_LANGS: ("en" | "fr" | "de")[];
  documentCreate: z.ZodTypeAny;
  documentUpdate: z.ZodTypeAny;
  documentPublish: z.ZodTypeAny;
  publishGaps: (doc: Record<string, unknown>, required?: "en" | "fr") => string[];
};

export declare namespace siteLanguages {
  type Lang = "en" | "fr";
  type Input = Lang[] | { languages?: Lang[] | null } | null | undefined;
  const SITE_LANGUAGES: readonly Lang[];
  const DEFAULT_LANGUAGES: readonly Lang[];
  function normaliseLanguages(value: unknown): Lang[];
  /** What the admin console allows the website and the portal (LAN-03); nothing usable means both. */
  function allowedLanguages(value: unknown): Lang[];
  /** The one language the console allows, else the company's own choice. */
  function offeredLanguages(chosen: unknown, allowed: unknown): Lang[];
  function offersFrench(input: Input): boolean;
  function mainLanguage(input: Input): Lang;
  function requiredLanguage(input: Input): Lang;
  function optionalLanguage(input: Input): Lang;
  function isBilingual(node: unknown): boolean;
  function bilingualGaps(tree: unknown, input: Input, path?: string[]): string[];
  function pairGaps(
    row: Record<string, unknown> | null | undefined,
    bases: string[],
    input: Input,
    opts?: { mustHave?: string[] },
  ): string[];
  function gapMessage(input: Input): string;
  function withoutUnofferedLanguage<T>(payload: T, input: Input): T;
  /** On a French-only site, the French in the English half of every pair that has some. */
  function inMainLanguage<T>(payload: T, input: Input): T;
}

/** The four families of papers and the languages a company allows for each (LAN-01). */
export declare namespace paperLanguages {
  type Lang = "en" | "fr";
  type Family = "OFFICIAL" | "STAFF" | "BUSINESS" | "INTERNAL";
  const PAPER_FAMILIES: readonly Family[];
  const PAPER_LANGUAGES: readonly Lang[];
  /** What is allowed, in a fixed order; nothing usable means both. */
  function allowedLanguages(value: unknown): Lang[];
  /** The one language when only one is allowed, else null. */
  function onlyLanguage(value: unknown): Lang | null;
}

/** Which of a company's offices a client asks for, as a region and never a country (27/12/2026). */
export type OfficeRegion = "CEMAC" | "EUROPE" | "AFRICA" | "ASIA" | "NORTH_AMERICA" | "SOUTH_AMERICA" | "OCEANIA";
export declare namespace officeRegion {
  type Office = { region: OfficeRegion; name_en: string; name_fr: string; entity_id: string };
  const REGIONS: readonly OfficeRegion[];
  /** Kept on a request when the client was asked and left it to the team. */
  const TEAM: "TEAM";
  const COUNTRIES_IN: Readonly<Record<OfficeRegion, readonly string[]>>;
  function regionOf(countryCode: string | null | undefined): OfficeRegion | null;
  /** "European Office", « Bureau européen »; "" for what is not a region. */
  function nameOf(region: string | null | undefined, lang: string): string;
  /** One office per region of the active entities given, in the order given. Empty under two regions. */
  function officesOf(entities: ReadonlyArray<{ entity_id: string; country_code?: string | null }>): Office[];
}

/** The subject of every email about a paper, in the company's style (LAN-04). */
export declare namespace paperSubjects {
  type Style = "SLASHES" | "SENTENCE" | "ACTION_FIRST";
  type Ask =
    | "SIGN" | "SIGN_REMINDER" | "SIGN_AGAIN" | "SIGNING_CODE" | "SIGNED_COPY"
    | "ANSWER" | "ACCEPTED" | "RECEIVED" | "CONFIRM_RECEIPT";
  type Input = { paper: string; number?: string | null; ask?: Ask | null; language?: string | null; style?: string | null };
  const SUBJECT_STYLES: readonly Style[];
  const DEFAULT_SUBJECT_STYLE: Style;
  const ASKS: Readonly<Record<Ask, { en: string; fr: string }>>;
  /** The company's style; anything else is the default. */
  function subjectStyle(value: unknown): Style;
  function paperSubject(input: Input): string;
  /** The same subject in each of the three styles. */
  function everySubject(input: Omit<Input, "style">): string[];
  /** The subject with the number the send gave the paper. */
  function numberedSubject(subject: string, number: string | null | undefined, papers?: string[]): string;
}

/**
 * "Clean Up and Send" in a chat: what the composer sends to be corrected, and
 * which messages the button is offered on.
 */
export declare namespace chatCleanUp {
  /** The longest message the API corrects. */
  const MAX_TEXT: number;
  const schema: z.ZodObject<{ text: z.ZodString }>;
  /** Is there something to correct here, and will the API take it? */
  function canCleanUp(value: unknown): boolean;
}

/** What a page sends about a group call (SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE §3.8). */
export declare namespace groupCall {
  /** The first page that knows a call can hold more than two people, and records there. */
  const APP_LEVEL: 3;
  const start: z.ZodObject<{
    app: z.ZodNumber;
    group_id: z.ZodString;
    ring: z.ZodDefault<z.ZodArray<z.ZodString>>;
    record: z.ZodOptional<z.ZodBoolean>;
  }>;
  const join: z.ZodObject<{ app: z.ZodNumber; stay: z.ZodOptional<z.ZodNumber>; showing: z.ZodOptional<z.ZodBoolean>; leave_current: z.ZodOptional<z.ZodBoolean> }>;
  const leave: z.ZodObject<{ stay: z.ZodOptional<z.ZodNumber>; closing: z.ZodOptional<z.ZodBoolean> }>;
  const people: z.ZodObject<{ app: z.ZodOptional<z.ZodNumber>; user_ids: z.ZodArray<z.ZodString> }>;
  const lock: z.ZodObject<{ locked: z.ZodBoolean }>;
  const host: z.ZodType<{ user_id?: string; next?: string | null }>;
  const show: z.ZodType<{ on: boolean; stay?: number; user_id?: string }>;
}

/**
 * The call summary contract (SMART_COMMS_CALLS_ENGINEERING_GUIDE §4.10).
 *
 * `schema` is the strict shape — the caller's own edit is validated with it,
 * so an edit that violates the contract is a 422 rather than a stored draft
 * nobody can render. `sanitise` is the forgiving coercion the pipeline uses on
 * a provider's answer: it returns null rather than inventing a summary, which
 * is what sends the flow down the labelled "transcript-only" path.
 *
 * `summary` is the draft-language prose; `key_points[].text` and
 * `follow_ups[].text` are VERBATIM quotations in the language spoken and are
 * never translated by either side.
 */
export declare namespace callSummary {
  type Speaker = "caller" | "callee";
  type Language = "en" | "fr";

  type KeyPoint = { text: string; raised_by: Speaker };
  type FollowUp = { text: string; owner: Speaker; due: string | null };

  /** In a group call a speaker is a person's place, "p1", "p2", ..., or nobody. */
  type GroupSpeaker = `p${number}` | null;
  type GroupKeyPoint = { text: string; raised_by: GroupSpeaker };
  type GroupFollowUp = { text: string; owner: GroupSpeaker; due: string | null };
  type GroupSummary = { summary: string; key_points: GroupKeyPoint[]; follow_ups: GroupFollowUp[] };

  const LANGUAGES: readonly ["en", "fr"];

  const LIMITS: {
    summaryMax: number;
    pointsMax: number;
    followUpsMax: number;
    textMax: number;
  };

  const language: z.ZodEnum<{ en: "en"; fr: "fr" }>;

  const schema: z.ZodObject<{
    summary: z.ZodString;
    key_points: z.ZodArray<
      z.ZodObject<{ text: z.ZodString; raised_by: z.ZodEnum<{ caller: "caller"; callee: "callee" }> }>
    >;
    follow_ups: z.ZodArray<
      z.ZodObject<{
        text: z.ZodString;
        owner: z.ZodEnum<{ caller: "caller"; callee: "callee" }>;
        due: z.ZodNullable<z.ZodType<string, string>>;
      }>
    >;
  }>;

  /** The same for a group call whose people are `sides` ("p1", "p2", ...). */
  function schemaFor(sides: readonly string[]): z.ZodType<GroupSummary>;

  /** Coerce a provider's answer into the contract, or null when it invented
   *  nothing usable. Unknown keys are dropped; lists are capped. `people` is a
   *  group call's: the name of each by place, `{ p1: "Awa Diallo" }`. */
  function sanitise(value: unknown, options: { people: Record<string, string | null> }): GroupSummary | null;
  function sanitise(value: unknown, options?: { people?: null }): {
    summary: string;
    key_points: KeyPoint[];
    follow_ups: FollowUp[];
  } | null;

  /** The first balanced `{…}` in a string (tolerates ```json fences). */
  function extractJson(text: string): unknown;

  function isLanguage(value: unknown): value is Language;
}

/** A dictionary row seen as one fulfilment mode of a service (meeting 6, F2). */
export type SiblingMode = "billed" | "own" | "deposit" | "service";
export type SiblingLike = { direction: string; [k: string]: unknown };

/** The address a preview's clickable values link to (rules/preview-links.js). */
export declare namespace previewLinks {
  const FIELD_LINK: string;
}

/** What a cargo is packed as, and what it adds up to. See rules/packages.js. */
export declare const packageSizes: typeof import("./rules/packages");
/** What a line of a quotation or an invoice bills, and what it costs us. */
export declare const rounding: typeof import("./rules/rounding");
export declare const lineMoney: typeof import("./rules/line-money");
/** Loans and bank credits: their kinds, their interest and their repayment table. See rules/loan.js. */
export declare const loan: typeof import("./rules/loan");
/** What is sent to record a loan, to say its money came, to repay it and to be reminded of it. See schemas/financing.js. */
export declare const financing: typeof import("./schemas/financing");

export declare namespace dictionarySibling {
  const MODE_BY_DIRECTION: Readonly<Record<string, SiblingMode>>;
  const MODE_ORDER: readonly SiblingMode[];
  const QUESTION: { readonly en: string; readonly fr: string };
  const ANSWERS: Readonly<Record<SiblingMode, { readonly en: string; readonly fr: string }>>;
  const SUFFIX: RegExp;
  function modeOf(direction: string | null | undefined): SiblingMode | null;
  function baseLabel(label: string | null | undefined): string;
  /** What a client reads: the name without the word for how we book it. */
  function clientLabel(label: string | null | undefined): string;
  function hasSiblingSuffix(label: string | null | undefined): boolean;
  function answerFor(mode: SiblingMode, lang: "en" | "fr" | string): string;
  function orderSiblings<T extends SiblingLike>(siblings: readonly T[]): T[];
  function presetFor<T extends SiblingLike>(context: "billed" | "own" | null | undefined, siblings: readonly T[]): T | null;
  function mismatch<T extends SiblingLike>(
    context: "billed" | "own" | null | undefined,
    direction: string,
    siblings: readonly T[],
    /** `retired`: the line's own charge is no longer offered. */
    line?: { retired?: boolean },
  ): { to: T; to_mode: SiblingMode; reason: { en: string; fr: string } } | null;
}

/** The deposit a pro forma asks for (BIL-01). See rules/deposit-asked.js. */
export type DepositBasis = "PERCENT" | "AMOUNT" | "DISBURSEMENTS" | "TOTAL" | "TO_DISCUSS";
export type DepositAsked = {
  basis: DepositBasis | null;
  percent: number | null;
  /** What is asked and what it leaves for the final invoice. Null when it is to be discussed, or nobody chose. */
  amount: number | null;
  left: number | null;
  disbursements: number;
  services: number;
};
export declare namespace depositAsked {
  const BASES: readonly DepositBasis[];
  /** The two that need a figure beside them. */
  const TYPED: readonly DepositBasis[];
  const NO_DISBURSEMENTS: string;
  const OVER_TOTAL: string;
  function disbursementsOf(lines: readonly object[], decimals: number): number;
  function askedOn(input: { basis?: DepositBasis | null; value?: number | null; total: unknown; lines: readonly object[] }, decimals: number): DepositAsked;
  /** Why this quotation cannot be asked for that, or null. */
  function refusal(asked: DepositAsked): string | null;
}

/** What every paper prints to be signed, and the number it goes by (SIG-08). See rules/paper-boxes.js. */
export declare namespace paperBoxes {
  type Side = "ours" | "theirs";
  type Paper = {
    readonly type: string;
    readonly group: string;
    readonly boxes: readonly Side[];
    /** Its boxes always print. */
    readonly locked?: true;
    /** The numbering series it takes its number from. */
    readonly series?: string;
    /** It prints another paper's number, or the number of the record it reports on. */
    readonly follows?: string;
    /** Their box is not on the paper until they sign it. */
    readonly onceSigned?: true;
  };
  const GROUPS: readonly string[];
  const PAPERS: readonly Paper[];
  function paperOf(type: string): Paper | null;
  /** Which boxes print: every one, unless the company took it off a paper that lets it. */
  function shown(type: string, saved?: { ours?: boolean; theirs?: boolean } | null): Record<Side, boolean>;
  const put: z.ZodType<{ ours?: boolean; theirs?: boolean }>;
  const aiPut: z.ZodType<{ doc_type: string; ours?: boolean; theirs?: boolean }>;
}

/** How we know the client has the goods (BIL-10). See rules/delivery-proof.js. */
export declare namespace deliveryProof {
  type Proof = "SIGNED_COPY" | "CLIENT_MESSAGE" | "NONE";
  /** What stands behind a delivered note: their signature, their message, or our word alone. */
  type Standing = "SIGNED" | "MESSAGE" | "NONE" | null;
  const SIGNED_COPY: "SIGNED_COPY";
  const CLIENT_MESSAGE: "CLIENT_MESSAGE";
  const NONE: "NONE";
  const PROOFS: readonly Proof[];
  const SIGNED: "SIGNED";
  const MESSAGE: "MESSAGE";
  function missing(body?: {
    proof?: Proof | null;
    signature_vault_id?: string | null;
    message_vault_id?: string | null;
    reason?: string | null;
  }): Partial<Record<"proof" | "signature_vault_id" | "message_vault_id" | "reason", string>>;
  function proofOf(note?: {
    status?: string;
    signature_vault_id?: string | null;
    signature_request_id?: string | null;
    proof_kind?: string | null;
    proof_vault_id?: string | null;
  } | null): Standing;
  function notSigned(proof?: Standing): boolean;
  function proves(proof?: Standing): boolean;
}

/** Why a supplier's bill has no purchase order (BIL-06). See rules/bill-without-order.js. */
export declare namespace billWithoutOrder {
  type Reason = { readonly code: string; readonly en: string; readonly fr: string };
  const OTHER: "OTHER";
  const REASONS: readonly Reason[];
  const CODES: readonly string[];
  /** The reason in one language: the words somebody wrote, else the name of the code. */
  function said(reason: string | null | undefined, note: string | null | undefined, lang: string): string | null;
}

/** Why a purchase order has no purchase request (BIL-13). See rules/order-without-request.js. */
export declare namespace orderWithoutRequest {
  type Reason = { readonly code: string; readonly en: string; readonly fr: string };
  const OTHER: "OTHER";
  const REASONS: readonly Reason[];
  const CODES: readonly string[];
  /** The reason in one language: the words somebody wrote, else the name of the code. */
  function said(reason: string | null | undefined, note: string | null | undefined, lang: string): string | null;
}

/** Purchase orders: writing one, moving it along, reopening it. See schemas/purchase-order.js. */
export declare namespace purchaseOrder {
  /** The longest reason somebody writes when an order has no request. */
  const NOTE_MAX: number;
  /** The longest reason for closing an order with what arrived. */
  const REASON_MAX: number;
  /** Where a person moves an order. */
  const TO: readonly string[];
  const create: z.ZodTypeAny;
  const update: z.ZodTypeAny;
  const transition: z.ZodTypeAny;
  const unlock: z.ZodTypeAny;
  const aiUpdate: z.ZodTypeAny;
  const aiTransition: z.ZodTypeAny;
  const aiUnlock: z.ZodTypeAny;
}

/**
 * Which grant a lifecycle transition asks for, by TARGET state. The routes
 * mount these maps and the screens read them, so the button a role is offered
 * and the route that accepts it cannot disagree. See rules/transition-actions.js.
 */
export declare namespace transitionActions {
  type Action = "create" | "edit" | "delete" | "approve" | "export" | "validate" | "disburse" | "test";
  type Map = Readonly<Record<string, Action>>;
  const FALLBACK: Action;
  const payrollStatus: Map;
  const purchaseOrderTransition: Map;
  const purchaseOrderUnlock: Map;
  const workOrderStatus: Map;
  const vacancyStatus: Map;
  const contractStatus: Map;
  const trainingStatus: Map;
  const quoteRequestStage: Map;
  const inboundIntakeTransition: Map;
  const quotationTransition: Map;
  const operationsFileTransition: Map;
  const transitOrderTransition: Map;
  const deliveryNoteTransition: Map;
  const outboundStatus: Map;
  const equipmentStatus: Map;
  const dispatchStatus: Map;
  const incidentStatus: Map;
  const costingTransition: Map;
  const costingUnlock: Map;
  const cashRequestTransition: Map;
  const purchaseRequestTransition: Map;
  /** The action a transition to `target` asks for. Unlisted is `approve`. */
  function actionFor(map: Map, target: string | null | undefined): Action;
}

export declare namespace coverage {
  type Row = { country_code?: string | null; label_fr?: string | null; label_en?: string | null };
  type Flag = {
    index: number;
    country_code: string;
    label: string;
    kind: "NOT_A_COUNTRY" | "PLACE_ELSEWHERE";
    place?: string;
    place_country?: string;
    message: string;
  };
  function isCountryCode(code: unknown): boolean;
  function placesIn(label: unknown): { name: string; code: string; kind: "place" | "country" }[];
  /** Why a row cannot be saved; empty when it is complete. */
  function rowProblems(row: Row): string[];
  /** Stored rows that need a person's eye — never blocks, never fixes. */
  function flags(rows: Row[] | null | undefined): Flag[];
  const PLACES: Record<string, string[]>;
}

export declare namespace carrier {
  type CarrierKind = "SHIPPING_LINE" | "AIRLINE" | "TRUCKING" | "RAIL" | "BARGE" | "COURIER";
  type Kind = CarrierKind | "PORT_AUTHORITY" | "CUSTOMS_AUTHORITY" | "OTHER";
  type Create = {
    kind: Kind;
    code: string;
    name: string;
    carrier_code?: string | null;
    country_code?: string | null;
    sort_order?: number;
    is_active?: boolean;
  };
  type Update = Partial<Omit<Create, "kind" | "code">>;
  /** What is asked inside a file: its name and its kind, never an authority. */
  type FromFile = { name: string; kind: CarrierKind | "OTHER" };
  /** Everything a rate can be scoped to. */
  const KINDS: ReadonlyArray<Kind>;
  /** The ones that move cargo. */
  const CARRIER_KINDS: ReadonlyArray<CarrierKind>;
  /** The code a name becomes; empty when the name has no letter or digit. */
  function codeFromName(name: string, max?: number): string;
  const create: z.ZodType<Create, unknown>;
  const update: z.ZodType<Update, unknown>;
  const fromFile: z.ZodType<FromFile, unknown>;
}

export declare namespace expenseRate {
  type Create = {
    dictionary_item_id: string;
    rate_provider_id?: string | null;
    container_type_ref_id?: string | null;
    rate: number;
    currency?: string;
    effective_from?: string;
    effective_to?: string | null;
    note?: string | null;
    price_includes_vat?: boolean;
  };
  type Update = Partial<Omit<Create, "dictionary_item_id">>;
  type Supersede = {
    rate: number;
    currency?: string;
    effective_from: string;
    effective_to?: string | null;
    rate_provider_id?: string | null;
    container_type_ref_id?: string | null;
    note?: string | null;
    price_includes_vat?: boolean;
  };
  type ApplyAll = {
    rate: number;
    currency?: string;
    effective_from: string;
    container_type_ref_id?: string | null;
    rate_provider_ids: string[];
    note?: string | null;
    price_includes_vat?: boolean;
  };
  const create: import("zod").ZodType<Create>;
  const update: import("zod").ZodType<Update>;
  const aiUpdate: import("zod").ZodType<{ expense_rate_id: string; note: string | null }>;
  const withdrawParams: import("zod").ZodType<{ id: string; rateId: string }>;
  const aiWithdraw: import("zod").ZodType<{ dictionary_item_id: string; expense_rate_id: string }>;
  const supersede: import("zod").ZodType<Supersede>;
  const applyAll: import("zod").ZodType<ApplyAll>;
  const resolveQuery: import("zod").ZodTypeAny;
  const vatBasisQuery: import("zod").ZodType<{ dictionary_item_id: string; date?: string }>;
  const importUpload: import("zod").ZodTypeAny;
  const importCommit: import("zod").ZodTypeAny;
  /** TTC ÷ (1 + rate/100), unrounded; null when either is not a number. */
  function htFromTtc(ttc: number | string, vatRatePercent: number | string): number | null;
  /** Does a free-text note say the price includes VAT ("TTC", "TVA incluse"…)? */
  function noteSaysTtc(note: unknown): boolean;
}

export declare namespace dictionaryPosting {
  type Direction = "REVENUE" | "EXPENSE" | "DISBURSEMENT" | "ASSET";
  type Context = "sale" | "purchase" | "disbursement";
  type VatTreatment = "STANDARD" | "EXEMPT" | "DISBURSEMENT";
  type Confidence = "high" | "medium" | "low";
  type Source = "cache" | "near_cache" | "search" | "local";
  const DIRECTIONS: readonly Direction[];
  const CATEGORIES: readonly string[];
  const CONTEXTS: readonly Context[];
  const VAT_TREATMENTS: readonly VatTreatment[];
  const CONFIDENCES: readonly Confidence[];
  const SOURCES: readonly Source[];
  type Answer = {
    direction: Direction;
    is_disbursement: boolean;
    vat_treatment: VatTreatment;
    postings: { context: Context; debit: string; credit: string }[];
    confidence: Confidence;
    sources_agree?: boolean;
    rationale?: string;
  };
  type Request = {
    label_fr: string;
    label_en?: string | null;
    category: string;
    direction?: Direction | null;
    fresh?: boolean;
    is_billable?: boolean;
    language?: "en" | "fr";
  };
  type RuleInput = {
    applies_context: Context;
    debit_account?: string | null;
    credit_account?: string | null;
    tax_code_id?: string | null;
    is_disbursement?: boolean;
  };
  const CONTEXT_LABEL: Readonly<Record<Context, string>>;
  const RULE_MESSAGES: {
    readonly accounts: string;
    readonly duplicate: (ctx: Context) => string;
    readonly saleNeeded: string;
    readonly none: string;
  };
  function ruleProblems(rules: RuleInput[]): string[];
  function postingProblems(item: { is_billable?: boolean; posting_rules: RuleInput[] }): string[];
  function hasSaleRule(rules: RuleInput[]): boolean;
  function billableDefault(rules: RuleInput[]): boolean;
  /** Adds the Sale rule a billable line needs to a suggestion that has none (D4). */
  function withSaleRule<A extends { is_disbursement: boolean; postings: { context: Context; debit: string; credit: string }[] }>(answer: A, isBillable: boolean | undefined): A;
  type Provenance = {
    source: Source;
    model?: string | null;
    cache_entry_id?: string | null;
    confidence: Confidence;
    direction: Direction;
    suggested_rules: { applies_context: Context; debit_account?: string | null; credit_account?: string | null }[];
    checked?: boolean;
  };
  const answer: import("zod").ZodType<Answer>;
  const request: import("zod").ZodType<Request>;
  const provenance: import("zod").ZodType<Provenance>;
  /** One posting rule as every writer sends it: both accounts named (FD-13). */
  const postingRule: import("zod").ZodType<RuleInput>;
  /** At least one rule, one per context (FD-02). */
  const postingRules: import("zod").ZodType<RuleInput[]>;
  /** A superRefine for a whole line: a billable line needs a Sale rule (FD-01). */
  function refineBillableSale(v: { is_billable?: boolean; posting_rules?: RuleInput[] }, ctx: import("zod").RefinementCtx): void;
  function lowerConfidence(c: Confidence): Confidence;
}

/**
 * Incoterms® 2020 — the eleven terms, their names, and which four are
 * sea-only. Every service type carries its own list, pre-filled from
 * `defaultsForMode`. See data/incoterms.js.
 */
export type IncotermCode =
  | "EXW" | "FCA" | "FAS" | "FOB" | "CPT" | "CIP" | "CFR" | "CIF" | "DAP" | "DPU" | "DDP";
export type Incoterm = {
  code: IncotermCode;
  name_en: string;
  name_fr: string;
  sea_only: boolean;
};

export declare namespace incoterms {
  const INCOTERMS: ReadonlyArray<Incoterm>;
  const CODES: ReadonlyArray<IncotermCode>;
  const ANY_MODE: ReadonlyArray<IncotermCode>;
  const SEA_ONLY: ReadonlyArray<IncotermCode>;
  /** `TBD` — what "Not sure" is stored as. */
  const NOT_SURE: "TBD";
  /** `N/A` — a service with no delivery term (storage, representation). */
  const NOT_APPLICABLE: "N/A";
  function isCode(code: unknown): boolean;
  /** The list a service type of this transport mode is pre-filled with. */
  function defaultsForMode(mode: string | null | undefined): IncotermCode[];
  /** Known codes only, de-duplicated, in ICC order. */
  function normalise(list: unknown): IncotermCode[];
  /** "FOB — Free On Board", "To be determined" for TBD, in the reader's language. */
  function label(code: string | null | undefined, lang?: "en" | "fr"): string;
  function describe(codes: unknown): Incoterm[];
}

/**
 * Where a service type sits in a quote request: its card (`transport_mode`)
 * and its flow (from `territory`). See rules/service-scope.js.
 */
export type TransportMode = "SEA" | "AIR" | "RAIL" | "ROAD" | "STORAGE" | "CUSTOMS" | "OTHER";
export type QuoteFlow = "IMPORT" | "EXPORT" | "END_TO_END" | "INLAND" | "HINTERLAND";
export type HinterlandDirection = "INTO" | "OUT_OF";

export declare namespace serviceScope {
  const MODES: ReadonlyArray<TransportMode>;
  const TRANSPORT_MODES: ReadonlyArray<TransportMode>;
  const CARD_ORDER: ReadonlyArray<TransportMode>;
  const FLOWS: ReadonlyArray<QuoteFlow>;
  const FLOW_OF_TERRITORY: Readonly<Record<string, QuoteFlow>>;
  const HINTERLAND_DIRECTIONS: ReadonlyArray<HinterlandDirection>;
  const MODE_LADDER: ReadonlyArray<readonly [TransportMode, ReadonlyArray<string>]>;
  /** The card a key's words suggest — the default a new service type gets. */
  function modeFromKey(key: string | null | undefined): TransportMode;
  /** The tracking page's glyph vocabulary (storage is WAREHOUSE). */
  function glyphOf(mode: string | null | undefined): string;
  function modeOf(row: { transport_mode?: string | null; key?: string | null } | null | undefined): TransportMode;
  function flowOf(territory: string | null | undefined): QuoteFlow | null;
  function placementOf(
    row: { transport_mode?: string | null; key?: string | null; territory?: string | null } | null | undefined,
  ): { mode: TransportMode; flow: QuoteFlow | null };
  /** Active services that would collapse into one chip — same card, same flow. */
  function collisions(
    rows: ReadonlyArray<{
      service_type_id: string;
      transport_mode?: string | null;
      key?: string | null;
      territory?: string | null;
      is_active?: boolean | null;
    }>,
  ): { mode: TransportMode; flow: QuoteFlow; ids: string[] }[];
  function needsHinterlandDirection(
    row: { transport_mode?: string | null; key?: string | null; territory?: string | null } | null | undefined,
  ): boolean;
}

/** The quote engine: website service + answers to one service type or desk review. See rules/quote-engine.js. */
export declare const quoteEngine: typeof import("./rules/quote-engine");
/** How a typed port or airport is matched, for the API and every picker. See rules/place-search.js. */
export declare const placeSearch: typeof import("./rules/place-search");
/** The two ports of a quote request, and which are still to confirm. See rules/quote-ports.js. */
export declare const quotePorts: typeof import("./rules/quote-ports");
/** A place of collection or delivery: a door, never a port. See rules/door-place.js. */
export declare const doorPlace: typeof import("./rules/door-place");
/** What the door picker sends. See schemas/door-place.js. */
export declare namespace doorPlaceSchemas {
  const pin: z.ZodType;
  const fileContacts: z.ZodType;
  const confirm: z.ZodType;
  const knownQuery: z.ZodType;
  const searchQuery: z.ZodType;
}

/**
 * Which part of an email says who the sender works for, and the public
 * webmail domains where it says nothing. See rules/email-domain.js.
 */
export declare namespace emailDomain {
  const PUBLIC_WEBMAIL: ReadonlyArray<string>;
  function domainOf(email: string | null | undefined): string | null;
  function isPublicWebmail(domain: string | null | undefined): boolean;
  /** The domain a company can be matched on, or null (none, or public webmail). */
  function companyDomainOf(email: string | null | undefined): string | null;
}

/** Which logo prints on a company's papers. See rules/printed-logo.js. */
export declare namespace printedLogo {
  type Source = "own" | "main" | "none";
  type LogoRecord = { logo_url?: string | null; logo_light_ref?: string | null };
  const SOURCE: Readonly<{ OWN: "own"; MAIN: "main"; NONE: "none" }>;
  /** The logo held on the company's own record, or null. */
  function ownLogo(entity: LogoRecord | null | undefined): string | null;
  /** Own logo first, then the main one from Appearance, else none (the name prints). */
  function printedLogo(
    entity: LogoRecord | null | undefined,
    mainLogo: string | null | undefined,
  ): { source: Source; logo: string | null };
}

/**
 * The System Email sender: what a From address is, and whether it matches the
 * SMTP sign-in. See rules/system-email.js.
 */
export declare namespace systemEmail {
  const MAX_ADDRESS: number;
  const MAX_NAME: number;
  const ADDRESS_MESSAGE: string;
  const FROM_REQUIRED_MESSAGE: string;
  function isEmailAddress(value: unknown): boolean;
  /** The lower-cased address a From carries (bare or display form), or null. */
  function addressOf(from: unknown): string | null;
  /** true same mailbox, false different, null when nothing can be said. */
  function fromMatchesUser(from: unknown, smtpUser: unknown): boolean | null;
  /** True when an own server is set, its sign-in is not an address, and no From is given. */
  function fromRequired(smtpHost: unknown, smtpUser: unknown, from: unknown): boolean;
  function formatFrom(address: unknown, name?: unknown): string | null;
  /** A display name safe inside a quoted From header, capped at `max` characters. */
  function cleanDisplayName(name: unknown, max?: number): string;
  const VIA_SUFFIX: string;
  const MAX_ORG_NAME: number;
  /** `"<organisation> via Praxis LS"`, or null when there is no name. */
  function viaDisplayName(orgName: unknown): string | null;
  const senderFields: {
    from: z.ZodType<string | null | undefined, string | null | undefined>;
    from_name: z.ZodType<string | null | undefined, string | null | undefined>;
    reply_to: z.ZodType<string | null | undefined, string | null | undefined>;
  };
}

/**
 * Quote request payloads for the desk, the portal and the public website.
 * See schemas/quote-request.js.
 */
export type QuoteIntakeChannel = "MANUAL" | "WEBSITE" | "PORTAL" | "EMAIL" | "REFERRAL" | "CAMPAIGN";
export type WarehouseDuration =
  | "LESS_THAN_7_DAYS"
  | "DAYS_7_TO_14"
  | "DAYS_15_TO_30"
  | "OVER_30_DAYS"
  | "UNKNOWN";
export type QuoteDocumentKind =
  | "COMMERCIAL_INVOICE"
  | "PROFORMA"
  | "PACKING_LIST"
  | "BL_AWB"
  | "CARGO_PHOTOS"
  | "OTHER";

/** What the desk sends (create requires `incoterm`; edit sends any subset). */
export type StaffQuoteRequest = {
  entity_id?: string | null;
  lead_id?: string | null;
  client_id?: string | null;
  intake_channel?: QuoteIntakeChannel;
  requester_name?: string;
  requester_company?: string;
  requester_email?: string;
  requester_phone?: string;
  service_type_id?: string | null;
  hinterland_direction?: HinterlandDirection | null;
  service_category?: string;
  service_type?: string;
  origin_location?: string;
  destination_location?: string;
  collection_location?: string;
  delivery_location?: string;
  warehouse_location?: string;
  warehouse_duration?: WarehouseDuration | null;
  estimated_weight?: number | null;
  project_cargo_flag?: boolean;
  cargo_description?: string;
  additional_notes?: string;
  incoterm?: string;
  owner_user_id?: string | null;
  title?: string;
  estimated_value?: number | null;
  currency?: string | null;
};

/** An edit: the free-text fields may also be `null`, which clears them. */
export type StaffQuoteRequestUpdate = {
  [K in keyof StaffQuoteRequest]: K extends
    | "requester_name" | "requester_company" | "requester_email" | "requester_phone"
    | "service_category" | "service_type" | "origin_location" | "destination_location"
    | "collection_location" | "delivery_location" | "warehouse_location"
    | "cargo_description" | "additional_notes" | "title"
    ? StaffQuoteRequest[K] | null
    : StaffQuoteRequest[K];
};

export type QuoteRequestStage = "NEW" | "CONTACTED" | "MEETING" | "QUOTED" | "WON" | "LOST";
export type LostReason = "PRICE" | "TIMING" | "COMPETITOR" | "NO_RESPONSE" | "OTHER";

export declare namespace quoteRequest {
  const INTAKE_CHANNELS: ReadonlyArray<QuoteIntakeChannel>;
  const WAREHOUSE_DURATIONS: ReadonlyArray<WarehouseDuration>;
  const DOCUMENT_KINDS: ReadonlyArray<QuoteDocumentKind>;
  const PUBLIC_DOCUMENTS_MAX: number;
  const PUBLIC_DOCUMENT_MAX_BYTES: number;
  const PUBLIC_DOCUMENTS_TOTAL_BYTES: number;
  const PORTAL_DOCUMENTS_MAX: number;
  /** False once a request is won or lost: it keeps the client it had. */
  function canRelink(stage: string | null | undefined): boolean;
  /** The deal's stage (14511): fixed, Won only through a win. */
  const STAGES: ReadonlyArray<QuoteRequestStage>;
  const OPEN_STAGES: ReadonlyArray<QuoteRequestStage>;
  /** The stages a click on the bar may move to (Lost asks why). */
  const MOVABLE_STAGES: ReadonlyArray<Exclude<QuoteRequestStage, "WON">>;
  const LOST_REASONS: ReadonlyArray<LostReason>;
  /** The channels whose wizards ask for an Incoterm, so one is owed. */
  const INCOTERM_REQUIRED_CHANNELS: ReadonlyArray<QuoteIntakeChannel>;
  const staffCreate: z.ZodType<StaffQuoteRequest, unknown>;
  const staffUpdate: z.ZodType<StaffQuoteRequestUpdate, unknown>;
  const moveStage: z.ZodType<
    { stage: Exclude<QuoteRequestStage, "WON">; lost_reason_code?: LostReason; lost_reason?: string | null }, unknown
  >;
  const markWon: z.ZodType<{ entity_id?: string | null }, unknown>;
  const fromChat: z.ZodType<
    { chat_attachment_id: string; document_kind?: QuoteDocumentKind | null }, unknown
  >;
  const fromMail: z.ZodType<
    { email_attachment_id: string; document_kind?: QuoteDocumentKind | null }, unknown
  >;
  const clientMatchQuery: z.ZodType<{ email: string }, unknown>;
  // The remaining shapes (convert, attachment, the AI variants, publicQuote,
  // portalCreate, portalDocumentUpload) are read by the API only; typed loosely
  // here on purpose so the client cannot mistake them for its own forms.
  const attachment: z.ZodTypeAny;
  const aiMoveStage: z.ZodTypeAny;
  const aiMarkLost: z.ZodTypeAny;
  const aiMarkWon: z.ZodTypeAny;
  const aiLinkClient: z.ZodTypeAny;
  const aiFileFromChat: z.ZodTypeAny;
  const aiFileFromMail: z.ZodTypeAny;
  const aiById: z.ZodTypeAny;
  const publicQuote: z.ZodTypeAny;
  const portalCreate: z.ZodTypeAny;
  const portalDocumentUpload: z.ZodTypeAny;
}

export type LeadSource = "MANUAL" | "WEBSITE" | "PORTAL" | "EMAIL" | "REFERRAL";
export type LeadClientType = "SHIPPER" | "CONSIGNEE" | "BOTH" | "CARRIER" | "AGENT";
export type LeadActivityKind = "CALL" | "EMAIL" | "WHATSAPP" | "VISIT" | "NOTE";

/** A next step: what to do and when (an ISO day, or a day and a time). */
export type LeadNextStep = { action: string; due_at: string; assigned_to?: string | null };

/** The optional text Edit Company may clear with `null`. */
type LeadClearable = "contact_name" | "email" | "phone" | "country" | "address" | "niu" | "rccm" | "service_interest";

export type LeadCompany = {
  company_name: string;
  contact_name?: string;
  email?: string;
  phone?: string;
  country?: string;
  address?: string;
  niu?: string;
  rccm?: string;
  source?: LeadSource;
  service_interest?: string;
  owner_user_id?: string | null;
  entity_id?: string | null;
  client_type_hint?: LeadClientType | null;
  payment_terms_days?: number | null;
};

export type LeadCapture = LeadCompany & {
  service_type_id?: string | null;
  next_step: LeadNextStep;
  details?: Record<string, unknown>;
};

export type LeadActivity = {
  kind: LeadActivityKind;
  body: string;
  occurred_at?: string;
  quote_request_id?: string | null;
};

export type CostingRequestStatus = "OPEN" | "IN_PROGRESS" | "PRICED" | "CANCELLED";

/** Request Costing (ENG-04): what Sales sends Operations. */
export type CostingRequestCreate = {
  quote_request_id: string;
  due_at: string;
  assigned_to?: string | null;
  watcher_ids?: string[];
  note?: string;
  file_details?: Record<string, unknown>;
};

export declare namespace costingRequest {
  const STATUSES: ReadonlyArray<CostingRequestStatus>;
  const VIEWS: ReadonlyArray<"open" | "mine" | "priced" | "all">;
  /** Working days the deadline defaults to. */
  const DEFAULT_DAYS: number;
  const create: z.ZodType<CostingRequestCreate, unknown>;
  const assign: z.ZodType<{ assigned_to?: string | null }, unknown>;
  // Read by the API only.
  const listQuery: z.ZodTypeAny;
  const aiAssign: z.ZodTypeAny;
  const aiById: z.ZodTypeAny;
}

/** Certified copies of emails. See schemas/mail-copy.js. */
export declare namespace mailCopy {
  /** The most emails one copy may hold. */
  const MAX_EMAILS: number;
  const LANGUAGES: ReadonlyArray<"en" | "fr">;
  const issue: z.ZodType<{ message_ids: string[]; language: "en" | "fr" }, unknown>;
  const withdraw: z.ZodType<{ reason: string }, unknown>;
}

/** Task Settings, a task's notes and its moves (LED-09). See schemas/workspace-task.js. */
/** The tasks the app gives out by itself. */
export type AutoTaskKind = "LEAD_NEW" | "ENQUIRY" | "QUOTATION_ACCEPTED" | "PAYMENT_PROOF" | "CLIENT_DOCUMENT";
export type AutoTaskSetting = { on: boolean; receivers: "TEAM" | "PEOPLE"; user_ids: string[]; priority: "LOW" | "NORMAL" | "HIGH" | "URGENT" };
export type TaskSettingsInput = { senders: string[]; kinds?: Partial<Record<AutoTaskKind, AutoTaskSetting>> };
export type TaskStatusChange = {
  status: "TO_DO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE" | "CANCELLED";
  audience?: "mine" | "team" | "all";
  note?: string | null;
};
/** My Notes: what a note holds and how its lines are read (schemas/my-note.js). */
export type NoteDoc = { type: "doc"; content?: unknown[]; [k: string]: unknown };
export type NoteLine = {
  text: string;
  starred: boolean;
  kind: "text" | "heading" | "bullet" | "number" | "todo";
  /** How far it is indented. */
  depth: number;
  /** A ticked box. Always false for a line that is not one. */
  done: boolean;
  /** The task the line became. */
  task: string | null;
  /** The document the line was taken from. */
  from: NoteFrom | null;
};
/** A sentence's document: its name that day, the page, and the way back to it when it has one. */
export type NoteFrom = { name: string; page: number; to?: string };
/** What a note is about: "dossier:<id>", and the name it had when it was linked. */
export type NoteLink = { ref: string; label: string };
export type NoteStarredLine = { n: number; text: string; done: boolean };
export type NoteDigest = {
  /** The title, or the first line when there is none. */
  label: string;
  snippet: string;
  text: string;
  starred_lines: NoteStarredLine[];
  todo_total: number;
  todo_done: number;
};
export declare namespace myNote {
  const MAX_TITLE: number;
  const MAX_TEXT: number;
  const PAGE: number;
  function cleanDoc(doc: unknown): NoteDoc;
  function cleanFrom(from: unknown): NoteFrom | null;
  function linesOf(doc: unknown): NoteLine[];
  function digest(note: { title?: string | null; doc: unknown }): NoteDigest;
  function isBlank(note: { title?: string | null; doc: unknown }): boolean;
  /** The record types a note can be linked to, as entity-route names them. */
  const LINK_TYPES: readonly string[];
  const MAX_LINKS: number;
  const save: z.ZodTypeAny;
  const star: z.ZodTypeAny;
  const list: z.ZodTypeAny;
  const links: z.ZodTypeAny;
  const around: z.ZodTypeAny;
  const remind: z.ZodTypeAny;
  const tidy: z.ZodTypeAny;
  const speech: z.ZodTypeAny;
  const pdf: z.ZodTypeAny;
}

export declare namespace workspaceTask {
  /** The most people an automatic task can come from. */
  const SENDERS_MAX: number;
  /** The longest note, in characters. */
  const NOTE_MAX: number;
  const AUTO_KINDS: readonly AutoTaskKind[];
  /** Those that cannot be switched off. */
  const ALWAYS_ON: readonly AutoTaskKind[];
  /** The most people one automatic task can be sent to by name. */
  const RECEIVERS_MAX: number;
  /** What an automatic task is before anybody changes it. */
  const autoDefault: (kind: AutoTaskKind) => AutoTaskSetting;
  const settings: z.ZodType<TaskSettingsInput, unknown>;
  const note: z.ZodType<{ body: string }, unknown>;
  const statusChange: z.ZodType<TaskStatusChange, unknown>;
  // Read by the API only.
  const STATUSES: readonly string[];
  const AUDIENCES: readonly string[];
  const PRIORITIES: readonly string[];
  const RECEIVERS: readonly string[];
  const settingsStored: z.ZodTypeAny;
  const aiStatusChange: z.ZodTypeAny;
  const aiNote: z.ZodTypeAny;
  const take: z.ZodTypeAny;
  const aiTake: z.ZodTypeAny;
}

/**
 * The Account Opening Form B2B (owner, 18/12/2026). See
 * schemas/client-application.js.
 */
export type ClientApplicationLanguage = "en" | "fr" | "de";
export type ClientApplicationStatus = "AWAITING_SIGNATURE" | "SUBMITTED" | "RETURNED" | "APPROVED" | "REJECTED";
export type ClientApplicationDocumentKind = "REGISTER_EXTRACT" | "REPRESENTATIVE_ID" | "TAX_COMPLIANCE" | "POWER_OF_ATTORNEY" | "SEPA_MANDATE" | "OTHER";
export type ClientApplicationPaymentMethod = "TRANSFER" | "SEPA_DEBIT" | "PREPAYMENT" | "OTHER";
export type ClientApplicationLangText = { en?: string; fr?: string; de?: string };
export type ClientApplicationRule = {
  kind: string;
  label: Required<ClientApplicationLangText>;
  regex: string | null;
  placeholder: string;
  required: boolean;
  digitsOnly?: boolean;
  authority?: { label: Required<ClientApplicationLangText>; placeholder: string; required: boolean } | null;
};
export type ClientApplicationFormSettings = {
  is_enabled?: boolean;
  declaration_eu?: ClientApplicationLangText;
  declaration_other?: ClientApplicationLangText;
  payment_note?: ClientApplicationLangText;
  notify_emails?: string[];
  notify_user_ids?: string[];
  sepa_creditor_id?: string | null;
  terms_doc_key?: string | null;
};

/* What a company asks on its form (15750). See rules/account-opening-form.js. */
export type AccountOpeningStep = "company" | "contacts" | "payment" | "documents";
export type AccountOpeningQuestionType = "TEXT" | "LONG_TEXT" | "NUMBER" | "DATE" | "YES_NO" | "CHOICE";
/** What a company says about one thing on its form; only what differs from the standard form. */
export type AccountOpeningItem = {
  off?: boolean;
  required?: boolean;
  label?: ClientApplicationLangText;
  hint?: ClientApplicationLangText;
  /** ISO codes, or OHADA, CEMAC, EU. Empty: everybody. Left out: the standard form's own (the ACF is Cameroon's). */
  countries?: string[];
  names?: { countries: string[]; label: ClientApplicationLangText }[];
};
export type AccountOpeningDocumentLayout = AccountOpeningItem & { key: string; type_id?: string | null };
export type AccountOpeningQuestionLayout = AccountOpeningItem & {
  id: string;
  step: AccountOpeningStep;
  type: AccountOpeningQuestionType;
  label: ClientApplicationLangText;
  options?: { id: string; label: ClientApplicationLangText }[];
};
export type AccountOpeningLayout = {
  fields?: Record<string, AccountOpeningItem>;
  documents?: AccountOpeningDocumentLayout[];
  questions?: AccountOpeningQuestionLayout[];
  payment_methods?: ClientApplicationPaymentMethod[];
};
/** The form one applicant is asked: the company's layout, resolved for their country. */
export type AccountOpeningForm = {
  country: string | null;
  fields: Record<string, { on: boolean; required: boolean; label: ClientApplicationLangText | null; hint: ClientApplicationLangText | null; countries?: string[] }>;
  documents: {
    key: string; type: string | null; type_id: string | null; required: boolean; multiple: boolean; when: "OTHER_SIGNATORY" | null;
    label: ClientApplicationLangText | null; hint: ClientApplicationLangText | null; countries?: string[];
  }[];
  questions: {
    id: string; step: AccountOpeningStep; type: AccountOpeningQuestionType; required: boolean;
    label: ClientApplicationLangText; hint: ClientApplicationLangText | null; options?: { id: string; label: ClientApplicationLangText }[]; countries?: string[];
  }[];
  payment_methods: ClientApplicationPaymentMethod[];
};

export declare namespace clientApplication {
  const LANGUAGES: ReadonlyArray<ClientApplicationLanguage>;
  const STATUSES: ReadonlyArray<ClientApplicationStatus>;
  const EDITABLE: ReadonlyArray<ClientApplicationStatus>;
  const DOCUMENT_KINDS: ReadonlyArray<ClientApplicationDocumentKind>;
  const PAYMENT_METHODS: ReadonlyArray<ClientApplicationPaymentMethod>;
  const MAX_TERMS_DAYS: number;
  const DOCUMENT_MAX_BYTES: number;
  const DOCUMENT_TYPES: ReadonlyArray<string>;
  const STAMP_MAX_BYTES: number;
  const DEFAULT_DECLARATION_EU: Required<ClientApplicationLangText>;
  const DEFAULT_DECLARATION_OTHER: Required<ClientApplicationLangText>;
  const DEFAULT_PAYMENT_NOTE: Required<ClientApplicationLangText>;
  function registerRules(country: string): { country: string; eu: boolean; register: ClientApplicationRule; tax: ClientApplicationRule[] };
  function isEu(country: string): boolean;
  function normalizeNumber(value: string, opts?: { digitsOnly?: boolean }): string;
  function kindOf(rule: ClientApplicationRule, number: string): string | null;
  function normalizeIban(value: string): string;
  function ibanValid(value: string): boolean;
  const formSettings: z.ZodType<ClientApplicationFormSettings, unknown>;
  const formLayout: z.ZodType<AccountOpeningLayout, unknown>;
  const publishForm: z.ZodType<{ layout: AccountOpeningLayout; version: number }, unknown>;
  /** The form an applicant from `country` is asked; null for "not known yet". */
  function resolveForm(layout: AccountOpeningLayout | null | undefined, country: string | null, opts?: { sepa?: boolean }): AccountOpeningForm;
  namespace form {
    const LANGS: ReadonlyArray<ClientApplicationLanguage>;
    const STEPS: ReadonlyArray<AccountOpeningStep>;
    const QUESTION_TYPES: ReadonlyArray<AccountOpeningQuestionType>;
    const MAX_QUESTIONS: number;
    const MAX_DOCUMENTS: number;
    const MAX_OPTIONS: number;
    const COUNTRY_GROUPS: Readonly<Record<"OHADA" | "CEMAC" | "EU", ReadonlyArray<string>>>;
    const FIELDS: ReadonlyArray<{ key: string; step: AccountOpeningStep; locked?: boolean; always?: boolean; required?: boolean | "COUNTRY"; label: Required<ClientApplicationLangText> }>;
    const DOCUMENTS: ReadonlyArray<{ key: string; type: string; required: boolean; multiple?: boolean; when?: "OTHER_SIGNATORY"; countries?: string[]; label: Required<ClientApplicationLangText>; hint: Required<ClientApplicationLangText>; names?: { countries: string[]; label: Required<ClientApplicationLangText> }[] }>;
    const KNOWN_DOCUMENTS: Readonly<Record<string, { label: Required<ClientApplicationLangText>; hint?: Required<ClientApplicationLangText>; countries?: string[] }>>;
    /** The papers a company listed, with the standard ones it says nothing about in their place. */
    function withStandard(listed: ReadonlyArray<AccountOpeningDocumentLayout> | null | undefined): AccountOpeningDocumentLayout[];
    /** The entry of the shipped document list a paper of the form is, by its key or by its name. */
    function paperType(d: AccountOpeningDocumentLayout): string | null;
    /** The entry of the shipped document list a name is another name of: "Attestation de conformité fiscale" is FISCAL_COMPLIANCE. */
    function paperOf(name: string | null | undefined): string | null;
    function inCountries(list: ReadonlyArray<string> | null | undefined, code: string): boolean;
    function text(v: unknown): ClientApplicationLangText | null;
    function say(v: ClientApplicationLangText | null | undefined, lang: ClientApplicationLanguage): string;
    /** A company's own name for a standard item; "" where it kept the standard one in that language. */
    function renamed(v: ClientApplicationLangText | null | undefined, lang: ClientApplicationLanguage): string;
    function isOn(form: AccountOpeningForm | null | undefined, key: string): boolean;
    function isRequired(form: AccountOpeningForm | null | undefined, key: string): boolean;
    function stepHas(form: AccountOpeningForm, step: AccountOpeningStep): boolean;
  }
  const returnForCorrections: z.ZodType<{ reason: string }, unknown>;
  // Read by the API only.
  const answers: z.ZodTypeAny;
  const answersFor: (layout: AccountOpeningLayout, opts?: { sepa?: boolean }) => z.ZodTypeAny;
  const normalizeAnswers: (v: unknown) => unknown;
  const pruneAnswers: (form: AccountOpeningForm, v: unknown) => unknown;
  const checkAnswers: (form: AccountOpeningForm, v: unknown) => { path: (string | number)[]; message: string }[];
  const submit: z.ZodTypeAny;
  const documentUpload: z.ZodTypeAny;
  const signStart: z.ZodTypeAny;
  const signComplete: z.ZodTypeAny;
  const listQuery: z.ZodTypeAny;
}

export type TreasuryTransferStatus =
  | "DRAFT" | "SUBMITTED" | "APPROVED" | "IN_TRANSIT" | "RECEIVED" | "REJECTED" | "CANCELLED";
export type TreasuryTransferView = "drafts" | "to-approve" | "to-send" | "in-transit" | "all";
export type TreasuryTransferDraft = {
  source_account_id: string;
  target_account_id: string;
  amount: number;
  target_amount?: number | null;
  exchange_rate?: number | null;
  fee_amount?: number;
  purpose?: string | null;
  planned_on?: string | null;
};

export declare namespace treasuryTransfer {
  const STATUSES: ReadonlyArray<TreasuryTransferStatus>;
  const TRANSITIONS: Readonly<Record<TreasuryTransferStatus, ReadonlyArray<TreasuryTransferStatus>>>;
  function canMove(from: string | null | undefined, to: string): boolean;
  const VIEWS: ReadonlyArray<TreasuryTransferView>;
  const VIEW_STATUSES: Readonly<Record<TreasuryTransferView, ReadonlyArray<TreasuryTransferStatus> | null>>;
  const create: z.ZodType<TreasuryTransferDraft, unknown>;
  const update: z.ZodType<Partial<TreasuryTransferDraft>, unknown>;
  const reject: z.ZodType<{ reason: string }, unknown>;
  const cancel: z.ZodType<{ reason?: string | null }, unknown>;
  const send: z.ZodType<{ sent_on?: string | null }, unknown>;
  const receive: z.ZodType<{ received_on?: string | null; counted_amount?: number | null; count_note?: string | null }, unknown>;
  const sendAndReceive: z.ZodType<{ on?: string | null }, unknown>;
  const slip: z.ZodType<{ vault_id: string }, unknown>;
  // Read by the API only.
  const listQuery: z.ZodTypeAny;
  const aiDraft: z.ZodTypeAny;
  const aiUpdate: z.ZodTypeAny;
  const aiById: z.ZodTypeAny;
}

export declare namespace lead {
  const STATUSES: ReadonlyArray<"OPEN" | "ARCHIVED">;
  const SOURCES: ReadonlyArray<LeadSource>;
  const CLIENT_TYPES: ReadonlyArray<LeadClientType>;
  const ACTIVITY_KINDS: ReadonlyArray<LeadActivityKind>;
  /** The list's chips; All ("open", the pipeline) is the default (ENG-07). */
  const VIEWS: ReadonlyArray<"open" | "mine" | "prospects" | "clients" | "archived">;
  const DUE: ReadonlyArray<"today" | "overdue">;
  /** "Call back": the next step a capture proposes when nothing is changed. */
  const DEFAULT_NEXT_STEP_ACTION: string;
  const nextStep: z.ZodType<LeadNextStep, unknown>;
  const capture: z.ZodType<LeadCapture, unknown>;
  /** An edit: the optional text may also be `null`, which clears it. */
  const update: z.ZodType<
    Omit<Partial<LeadCompany>, LeadClearable> & Partial<Record<LeadClearable, string | null>>,
    unknown
  >;
  const duplicatesQuery: z.ZodType<{ company_name?: string; email?: string; phone?: string; exclude_id?: string }, unknown>;
  const activity: z.ZodType<LeadActivity, unknown>;
  const done: z.ZodType<{ task_id?: string; activity: LeadActivity; next_step: LeadNextStep | null }, unknown>;
  const archive: z.ZodType<{ reason: string; reason_code?: LostReason }, unknown>;
  const reopen: z.ZodType<{ next_step: LeadNextStep }, unknown>;
  // Read by the API only; typed loosely so a form does not mistake them for its own.
  const listQuery: z.ZodTypeAny;
  const makeClient: z.ZodTypeAny;
  const aiActivity: z.ZodTypeAny;
  const aiNextStep: z.ZodTypeAny;
  const aiArchive: z.ZodTypeAny;
  const aiMakeClient: z.ZodTypeAny;
  // Read by the API only.
  const documentRequestQuery: z.ZodTypeAny;
  const mailsQuery: z.ZodTypeAny;
  const mailParams: z.ZodTypeAny;
  const mailFileParams: z.ZodTypeAny;
  const mailImageParams: z.ZodTypeAny;
}

export type QuotationFromCosting = {
  /** undefined = the suggested request; null = link none. */
  quote_request_id?: string | null;
  valid_until?: string | null;
};

export declare namespace quotation {
  /** The costing statuses "Create quotation" is offered on (validated or approved). */
  const COSTING_QUOTABLE: ReadonlyArray<string>;
  const familyOrder: z.ZodType<string[], unknown>;
  const fromCosting: z.ZodType<QuotationFromCosting, unknown>;
  const targetMargin: z.ZodType<number, unknown>;
  /** The Quotations page's settings: the default margin, ON or OFF, and its percentage. */
  const commercialSettings: z.ZodType<{ enabled: boolean; target_margin_percent: number }, unknown>;
  /** What the settings store accepts: the same, with `enabled` optional for a row saved before it existed. */
  const commercialSettingsStored: z.ZodType<{ enabled?: boolean; target_margin_percent: number }, unknown>;
  /** A client's no: the portal, the link and staff Record Decline. */
  const decline: z.ZodTypeAny;
  /** The section library, in its fixed print order (lean revamp §3.4). */
  const SECTION_KEYS: ReadonlyArray<QuotationSectionKey>;
  /** What a Commercial Extract prints. */
  const EXTRACT_SECTIONS: ReadonlyArray<QuotationSectionKey>;
  /** Sections whose words a person writes on the quotation. */
  const TEXT_SECTIONS: ReadonlyArray<QuotationSectionKey>;
  /** Sections a template carries default words for. */
  const TEMPLATE_TEXT_SECTIONS: ReadonlyArray<QuotationSectionKey>;
  const ALWAYS_ON: ReadonlyArray<QuotationSectionKey>;
  const LANGUAGES: ReadonlyArray<QuotationLanguage>;
  const DEFAULT_LANGUAGE: QuotationLanguage;
  const OUTPUTS: ReadonlyArray<QuotationOutput>;
  const MAX_STORIES: number;
  const section: z.ZodType<QuotationSectionInput, unknown>;
  const sections: z.ZodType<QuotationSectionInput[], unknown>;
  const documentFields: Record<string, z.ZodTypeAny>;
  const templateSection: z.ZodTypeAny;
  const templateSections: z.ZodTypeAny;
  const template: z.ZodType<QuotationTemplateInput, unknown>;
  const templatePatch: z.ZodType<Partial<QuotationTemplateInput> & { active?: boolean }, unknown>;
  const send: z.ZodType<QuotationSendInput, unknown>;
  const revise: z.ZodTypeAny;
  const share: z.ZodType<{ expires_on?: string | null }, unknown>;
  /** How a client accepts away from the link, each with its proof. */
  const ACCEPTANCE_WAYS: ReadonlyArray<QuotationAcceptanceWay>;
  const recordAcceptance: z.ZodType<QuotationAcceptanceInput, unknown>;
  const aiRecordAcceptance: z.ZodTypeAny;
  /** What a pro forma asks for: a basis, and its figure for a percentage or an amount. */
  const askDeposit: z.ZodType<{ basis: DepositBasis; value?: number | null }, unknown>;
  const PRO_FORMA_DEPOSITS: readonly ["TO_ASK", "WAITING", "PAID"];
  const proFormasQuery: z.ZodTypeAny;
  const aiAskDeposit: z.ZodTypeAny;
  const linkAcceptStart: z.ZodType<{ full_name: string; role?: string | null }, unknown>;
  const linkAcceptComplete: z.ZodType<{ code: string; preset_code: "STAMP" | "DRAWN"; full_name: string; role?: string | null; mark_image_b64?: string | null }, unknown>;
  const linkAcceptConfirm: z.ZodType<{ full_name: string; role?: string | null }, unknown>;
  const draftSections: z.ZodTypeAny;
  /** How a family prints: its lines, one total, or one price typed for it. */
  const FAMILY_MODES: ReadonlyArray<QuotationFamilyMode>;
  const DEFAULT_FAMILY_MODE: QuotationFamilyMode;
  /** Send for Approval on a draft: not asked (null), PENDING, APPROVED, REJECTED. */
  const APPROVAL_STATES: ReadonlyArray<QuotationApprovalState>;
  const MAX_NOTES: number;
  const familyBilling: z.ZodType<Record<string, QuotationFamilyMode>, unknown>;
  /** The prices typed for the families that print as One Price. */
  const familyPrices: z.ZodType<Record<string, number>, unknown>;
  /** How many of each family, and the price for one typed with it. */
  const familyUnits: z.ZodType<QuotationFamilyUnits, unknown>;
  /** A family on one row: how many, at what price for one, and whether that comes back to its amount. */
  function familyUnit(
    lines: ReadonlyArray<{ qty?: unknown; unit?: unknown }>,
    amount: number,
    opts: { typed?: QuotationFamilyUnit | null; decimals: number },
  ): { qty: number; unit: number; exact: boolean };
  /** The same as a paper prints it: one, at the amount, where no price for one comes back to it. */
  function printedUnit(
    lines: ReadonlyArray<{ qty?: unknown; unit?: unknown }>,
    amount: number,
    opts: { typed?: QuotationFamilyUnit | null; decimals: number },
  ): { qty: number; unit: number };
  /** Why a family cannot be sold at one price, in English. */
  const FAMILY_PRICE_REFUSALS: Readonly<Record<QuotationFamilyPriceRefusal, string>>;
  /** A family's typed price shared over its services, to the franc; `shares` has null for a line that keeps its amount. `vatOf` tells two rates apart. */
  function shareFamilyPrice<T extends QuotationPricedLine>(
    lines: ReadonlyArray<T>,
    price: number,
    opts: { decimals: number; vatOf: (line: T) => unknown },
  ): { shares: ({ unit_price: number; line_ht: number } | null)[]; refused?: undefined } | { refused: QuotationFamilyPriceRefusal; shares?: undefined };
  /** Every family price shared over its lines; `refused` names the families that cannot be sold at theirs. */
  function holdFamilyPrices<T extends QuotationPricedLine>(
    lines: ReadonlyArray<T>,
    prices: Record<string, number> | null | undefined,
    opts: { keyOf: (line: T) => string; vatOf: (line: T) => unknown; decimals: number },
  ): { lines: T[]; refused: Record<string, QuotationFamilyPriceRefusal> };
  /** Price, cost, margin and margin % from two sums. */
  function marginOf(price: unknown, cost: unknown, decimals: number): QuotationMargin;
  /** What a quotation earns over its lines, before our VAT; `ownCost` is paid and not billed. `uncosted` lines count at a cost of 0; `passed_on`: every charge is one we pay for the client. */
  function figuresOf(
    lines: ReadonlyArray<QuotationPricedLine & { label?: unknown }>,
    opts: { ownCost?: unknown; decimals: number },
  ): QuotationMargin & { uncosted: number; passed_on: boolean };
  /** At or below cost, unless it is only what we pay for the client, at what it costs: Send for Approval then needs a written reason. */
  function needsLossReason(figures: { margin: number; passed_on?: boolean }): boolean;
  const LOSS_REASON_MIN: number;
  const submitForApproval: z.ZodType<{ loss_reason?: string | null }, unknown>;
  /** Quotation Settings: the standard Terms, per language. */
  const termsSettings: z.ZodType<{ terms_en?: string | null; terms_fr?: string | null }, unknown>;
}

/** `percent` is the margin on the price, to one decimal; null with no price. */
export type QuotationMargin = { price: number; cost: number; margin: number; percent: number | null };

export type QuotationAcceptanceWay = "EMAIL" | "SIGNED_COPY" | "PURCHASE_ORDER";
export type QuotationAcceptanceInput = {
  how: QuotationAcceptanceWay;
  message_id?: string | null;
  document_id?: string | null;
  order_number?: string | null;
  convert?: boolean;
  by_name?: string | null;
  by_email?: string | null;
};
export type QuotationFamilyMode = "LINES" | "TOTAL" | "PRICE";
/** `unit_price` is null until somebody types one. */
export type QuotationFamilyUnit = { qty: number; unit_price?: number | null };
export type QuotationFamilyUnits = Record<string, QuotationFamilyUnit>;
export type QuotationFamilyPriceRefusal = "DIFFERENT_VAT" | "ONLY_PASSED_ON" | "BELOW_PASSED_ON";
export type QuotationPricedLine = { qty?: unknown; unit_price?: unknown; unit_cost?: unknown; supplier_vat_amount?: unknown; line_ht?: unknown; is_disbursement?: boolean };
export type QuotationApprovalState = "PENDING" | "APPROVED" | "REJECTED";

export type QuotationSectionKey =
  | "cover" | "needs" | "solution" | "scope" | "pricing" | "terms" | "case_stories" | "next_steps";
/** English or French, never both (LNG-01). */
export type QuotationLanguage = "EN" | "FR";
export type QuotationOutput = "FULL" | "EXTRACT";
export type QuotationSectionInput = {
  section_key: QuotationSectionKey;
  enabled?: boolean;
  body_en?: string | null;
  body_fr?: string | null;
  story_ids?: string[];
};
export type QuotationTemplateInput = {
  name: string;
  service_type_ids?: string[];
  is_default?: boolean;
  sections?: Partial<Record<QuotationSectionKey, { enabled?: boolean; body_en?: string | null; body_fr?: string | null }>>;
};
export type QuotationSendInput = {
  to: string;
  cc?: string[];
  bcc?: string[];
  /** The mailbox it leaves from; absent for the company's outgoing address. */
  from_connection_id?: string | null;
  /** Send it as a reply in this conversation, under its subject. */
  conversation_id?: string | null;
  subject: string;
  message?: string | null;
  output?: QuotationOutput;
  language?: "EN" | "FR";
  entity_id?: string | null;
  follow_up?: boolean;
  /** Who may accept it for the client, when nobody is listed for its quotations yet. */
  signatory?: NamedSignatory;
};

/** Who may sign for a client or a lead (schemas/party-signatory.js). */
export type PartySignatoryPaper = "QUOTATION" | "TRANSIT_ORDER" | "DELIVERY_NOTE" | "OTHER";
export type NamedSignatory = { full_name: string; role?: string | null; email: string };
export type PartySignatoryInput = {
  full_name: string;
  role?: string;
  email: string;
  phone?: string;
  /** None: every paper. */
  papers?: PartySignatoryPaper[];
};
export type PartySignatoryPatch = Partial<
  Omit<PartySignatoryInput, "role" | "phone"> & { role: string | null; phone: string | null; is_active: boolean }
>;
export declare namespace partySignatory {
  const PAPERS: readonly PartySignatoryPaper[];
  /** The kind a document type belongs to; anything not named is `OTHER`. */
  function paperOf(docType: string): PartySignatoryPaper;
  const create: z.ZodType<PartySignatoryInput, unknown>;
  const update: z.ZodType<PartySignatoryPatch, unknown>;
  const named: z.ZodType<NamedSignatory, unknown>;
}

/** Send to Client on a transit order or a delivery note (schemas/file-paper.js). */
export type FilePaperSendInput = {
  to: string;
  cc?: string[];
  bcc?: string[];
  /** The mailbox it leaves from; absent for the company's outgoing address. */
  from_connection_id?: string | null;
  subject: string;
  message?: string | null;
  language?: "EN" | "FR";
  /** Ask the client to sign from the email. Transit order only. */
  sign_online?: boolean;
  /** Send it as a reply in this conversation, under its subject and from its mailbox. */
  conversation_id?: string | null;
  /** Who may sign it for the client, when nobody is listed for this kind of paper yet. */
  signatory?: NamedSignatory;
};
export declare namespace filePaper {
  /** Where a draft stands with its chain; null = not asked yet. */
  const APPROVAL_STATES: ReadonlyArray<"PENDING" | "APPROVED" | "REJECTED">;
  const send: z.ZodType<FilePaperSendInput, unknown>;
  const approval: z.ZodTypeAny;
  /** What may happen next: a draft is only issued once it is approved, and never once its file is closed. */
  function transitionsOf<S extends string>(
    paper: { status?: string | null; approval_state?: string | null; file_closed?: boolean } | null | undefined,
    next: S[],
  ): S[];
}

/** What a sender chose at the top of a record's email window (schemas/email-window.js). */
export type EmailChoice = {
  from_connection_id?: string | null;
  conversation_id?: string | null;
  cc?: string[];
  bcc?: string[];
  subject?: string;
};
export declare namespace emailWindow {
  const address: z.ZodType<string, unknown>;
  const choice: z.ZodType<EmailChoice, unknown>;
}

/** The supporting bills of a final invoice (schemas/invoice-package.js). */
export type InvoiceBillInput = { dictionary_item_id: string; doc_id: string; amount?: number | null; note?: string | null };
export type InvoiceBillUploadInput = { dictionary_item_id: string; amount?: number | null; note?: string | null };
export type InvoiceBillChange = { dictionary_item_id: string; included?: boolean; amount?: number | null; note?: string | null };
export type InvoiceBillReasonInput = { dictionary_item_id: string; reason: string | null };
export type InvoicePackageSendInput = Omit<FilePaperSendInput, "sign_online" | "signatory">;
export declare namespace invoicePackage {
  /** The shortest reason that says something to the person who approves it. */
  const REASON_MIN: number;
  const addBill: z.ZodType<InvoiceBillInput, unknown>;
  const uploadBill: z.ZodType<InvoiceBillUploadInput, unknown>;
  const changeBill: z.ZodType<InvoiceBillChange, unknown>;
  const removeBill: z.ZodType<{ dictionary_item_id: string }, unknown>;
  const giveReason: z.ZodType<InvoiceBillReasonInput, unknown>;
  const send: z.ZodType<InvoicePackageSendInput, unknown>;
  const nothing: z.ZodTypeAny;
}

/** Deposit invoices: the paper that asks a client for a deposit (schemas/deposit-invoice.js). */
export type DepositInvoiceStatus = "UNPAID" | "PART_PAID" | "PAID" | "CANCELLED";
export type DepositInvoiceInput = { dossier_id: string; quotation_id?: string | null; entity_id?: string | null; amount: number; issued_on?: string | null };
export declare namespace depositInvoice {
  const STATUSES: readonly DepositInvoiceStatus[];
  const FILE_NEEDED: string;
  const issue: z.ZodType<DepositInvoiceInput, unknown>;
  const cancel: z.ZodType<{ reason: string }, unknown>;
  const covers: z.ZodTypeAny;
  const list: z.ZodTypeAny;
  const aiCancel: z.ZodType<{ deposit_invoice_id: string; reason: string }, unknown>;
}

/** Who else hears of a late milestone, beside the person in charge (rules/late-milestones.js). */
export declare namespace lateMilestones {
  /** The role codes ticked until a company says otherwise. */
  const ALSO_TELL: readonly string[];
  /** The role codes a scheduling policy names. An empty list is an answer: nobody else. */
  function alsoTold(policy?: { alsoTell?: string[] | null } | null): string[];
}

/** Closing an operations file and completing its milestones (schemas/file-closing.js). */
export type FileTransitionInput = { to: "IN_PROGRESS" | "COMPLETED" | "CANCELLED"; reason?: string | null };
export type StageAdvanceInput = {
  to: "IN_PROGRESS" | "DONE" | "BLOCKED" | "PENDING";
  evidence_vault_id?: string | null;
  evidence_missing_reason?: string | null;
  /** The client may open this document from their portal. */
  show_to_client?: boolean;
  cause_reason_code?: string;
  cause_note?: string;
  /** Completing: the milestone to start with it. */
  start_next_id?: string | null;
};
export declare namespace fileClosing {
  /** The shortest reason that says anything. */
  const REASON_MIN: number;
  const REASON_MAX: number;
  function isReason(text: unknown): boolean;
  const transition: z.ZodType<FileTransitionInput, unknown>;
  const closing: z.ZodType<{ to: "COMPLETED" | "CANCELLED" }, unknown>;
  /** Whom the report of a file is for, and the language of whoever downloads it. */
  const report: z.ZodType<{ for: "us" | "client"; lang?: "en" | "fr" }, unknown>;
  /** The language of whoever downloads a file's supporting documents. */
  const supporting: z.ZodType<{ lang?: "en" | "fr" }, unknown>;
  const advance: z.ZodType<StageAdvanceInput, unknown>;
  const stageDocument: z.ZodType<{ evidence_vault_id: string; show_to_client?: boolean }, unknown>;
  /** What can complete a milestone by itself. */
  const STAGE_EVENTS: ReadonlyArray<
    "transit_order.lodged" | "delivery_note.issued" | "delivery_note.delivered" | "invoice.issued" | "dossier.completed"
  >;
  /** The parts a milestone chain can be made of, each totalling 100 on its own. */
  const CHAIN_SEGMENTS: ReadonlyArray<"MAIN" | "INBOUND" | "MANDATE" | "STEADY" | "OUTBOUND" | "RENEWAL">;
}

export type SearchQuery = { q: string; types?: string; limit?: number };

export declare namespace search {
  /** GET /search — what the palette may send and the API accepts. */
  const query: z.ZodType<SearchQuery, unknown>;
  /** The one maintained synonym list: each group is one thing, EN and FR. */
  const SYNONYMS: ReadonlyArray<{ key: string; words: ReadonlyArray<string> }>;
  /** The group a word or phrase belongs to (folded), or null. */
  function conceptOf(word: string): string | null;
  /** Lower-case, accents stripped, spaces collapsed — 14382's search_fold(). */
  function fold(s: string | null | undefined): string;
  const FOLD_FROM: string;
  const FOLD_TO: string;
}

/** Settings › Website › Messages. The password and the Turnstile secret are
 *  integration secrets and never appear in these shapes. */
export type WebsiteMessagesDelivery = {
  inbox?: string | null;
  from_address?: string | null;
  from_name?: string | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_user?: string | null;
};
export type WebsiteMessagesTurnstile = { site_key?: string | null };

export declare namespace websiteMessages {
  const deliverySetting: z.ZodType<WebsiteMessagesDelivery, unknown>;
  const turnstileSetting: z.ZodType<WebsiteMessagesTurnstile, unknown>;
  /** Must a sea or air request name its ports from the list? */
  const quotePortsSetting: z.ZodType<{ must_pick: boolean }, unknown>;
  const ATTACHMENTS_TOTAL_BYTES: number;
  const ATTACHMENTS_MAX_FILES: number;
  const ATTACHMENTS_INLINE_BYTES: number;
  const ATTACHMENT_LINK_DAYS: number;
  const ATTACHMENT_TYPES: ReadonlyArray<string>;
  const DOCX: string;
  const XLSX: string;
}

/**
 * HR discipline (tracker I-07): a query, the employee's answer, the sanction.
 * See schemas/hr-discipline.js for the owner's rules behind each list.
 */
export declare namespace hrDiscipline {
  type QuerySeverity = "INFO" | "WARNING" | "SERIOUS";
  type SanctionType = "WARNING" | "REPRIMAND" | "SUSPENSION" | "DEMOTION" | "DISMISSAL";
  type SanctionStatus = "PROPOSED" | "PENDING_APPROVAL" | "ACTIVE" | "ENDED" | "LIFTED" | "REJECTED" | "DROPPED";
  type CaseStage =
    | "TO_DECIDE" | "OVERDUE" | "AWAITING_APPROVAL" | "AWAITING_ANSWER"
    | "SANCTIONED" | "LIFTED" | "CLOSED" | "REJECTED";
  type CaseView = "open" | "closed" | "all";
  type QueryCreateInput = {
    employee_id: string;
    subject: string;
    body: string;
    severity?: QuerySeverity;
    due_at?: string | null;
  };
  type SanctionCreateInput = {
    employee_id: string;
    hr_query_id?: string | null;
    type: SanctionType;
    reason: string;
    effective_date?: string;
    end_date?: string | null;
    early_reason?: string | null;
  };
  type SanctionIssueInput = Partial<Omit<SanctionCreateInput, "employee_id" | "hr_query_id">>;
  /** One late day, as a weekly lateness query lists it. */
  type LateDay = {
    work_date: string;
    due: string | null;
    clock_in: string | null;
    minutes_late: number;
  };
  const QUERY_SEVERITIES: ReadonlyArray<QuerySeverity>;
  const SANCTION_TYPES: ReadonlyArray<SanctionType>;
  const LEGACY_SANCTION_TYPES: ReadonlyArray<string>;
  const SERIOUS_SANCTION_TYPES: ReadonlyArray<SanctionType>;
  const SANCTION_STATUSES: ReadonlyArray<SanctionStatus>;
  const VOID_SANCTION_STATUSES: ReadonlyArray<SanctionStatus>;
  const DEFAULT_RESPONSE_HOURS: number;
  const OPEN_STAGES: ReadonlyArray<CaseStage>;
  const CASE_STAGES: ReadonlyArray<CaseStage>;
  const CASE_VIEWS: ReadonlyArray<CaseView>;
  function isSeriousSanction(type: string | null | undefined): boolean;
  function defaultDueAt(from?: Date, options?: {
    hours?: number;
    timeZone?: string;
    time?: string;
    isWorkingDay?: (iso: string) => boolean;
  }): Date;
  function stillAnswerable(
    query: { status: string; response?: string | null; due_at?: string | null } | null | undefined,
    now?: Date,
  ): boolean;
  function caseStage(input: {
    query?: { status: string; due_at?: string | null } | null;
    sanction?: { status: string } | null;
    now?: Date;
  }): CaseStage;
  const queryCreate: z.ZodType<QueryCreateInput, unknown>;
  const queryUpdate: z.ZodType<Partial<QueryCreateInput>, unknown>;
  const queryRespond: z.ZodType<{ response: string }, unknown>;
  const queryClose: z.ZodType<{ note?: string | null; waive_deduction?: boolean }, unknown>;
  const queryAnswer: z.ZodType<{ response: string; answered_on?: string | null }, unknown>;
  const sanctionCreate: z.ZodType<SanctionCreateInput, unknown>;
  const sanctionUpdate: z.ZodType<Partial<Pick<SanctionCreateInput, "reason" | "effective_date" | "end_date">>, unknown>;
  const sanctionDecide: z.ZodType<{ note?: string | null }, unknown>;
  const sanctionIssue: z.ZodType<SanctionIssueInput, unknown>;
  const sanctionDrop: z.ZodType<{ note: string }, unknown>;
  const sanctionRef: z.ZodType<{ hr_sanction_id: string }, unknown>;
  const employeeRef: z.ZodType<{ employee_id: string }, unknown>;
  const latenessExemption: z.ZodType<{ exempt: boolean; note?: string | null }, unknown>;
}

/**
 * End Employment (PEO-02): the last day somebody works, why, and whether their
 * login and contract go with them. See schemas/employee-leaving.js.
 */
export declare namespace employeeLeaving {
  type LeavingReason =
    | "RESIGNATION" | "END_OF_CONTRACT" | "PROBATION_ENDED" | "MUTUAL_AGREEMENT" | "DISMISSAL"
    | "REDUNDANCY" | "ABANDONMENT" | "RETIREMENT" | "DEATH" | "OTHER";
  type EndEmploymentInput = {
    last_day: string;
    reason: LeavingReason;
    note?: string | null;
    close_login?: boolean;
    end_contract?: boolean;
  };
  const LEAVING_REASONS: ReadonlyArray<{ code: LeavingReason; label: string }>;
  const LEAVING_REASON_CODES: ReadonlyArray<LeavingReason>;
  function isLeavingReason(code: string | null | undefined): code is LeavingReason;
  /** The words for a stored reason: the list's, or the text as it was typed. */
  function leavingReasonLabel(value: string | null | undefined): string | null;
  const endEmployment: z.ZodType<EndEmploymentInput, unknown>;
}

export type AccessLevel = "none" | "view" | "work" | "pay" | "approve" | "full";
export type AccessFlag =
  | "can_read" | "can_create" | "can_update" | "can_delete" | "can_approve"
  | "can_validate" | "can_disburse" | "can_export" | "can_test";
export type AccessFamily = "monitor" | "engage" | "fulfill" | "transact" | "empower" | "configure";
export type AccessFlags = Record<AccessFlag, boolean>;
export type AccessTarget =
  | { modules: string[]; family?: undefined; all?: undefined }
  | { family: AccessFamily; modules?: undefined; all?: undefined }
  | { all: true; modules?: undefined; family?: undefined };
export type RoleLevelInput = { role_id: string; level: AccessLevel } & AccessTarget;
export type PersonLevelInput = { level: AccessLevel } & AccessTarget;
export type RoleCreateInput = {
  name: string;
  description?: string | null;
  is_line_manager?: boolean;
  from_role_id?: string | null;
};
export type RoleUpdateInput = Partial<Omit<RoleCreateInput, "from_role_id">>;

export declare namespace access {
  const FLAGS: ReadonlyArray<AccessFlag>;
  const LEVELS: ReadonlyArray<AccessLevel>;
  /** Every level that can be given, Pay included. `LEVELS` is the ladder alone. */
  const CHOICES: ReadonlyArray<AccessLevel>;
  const PAY_MODULES: ReadonlyArray<string>;
  /** Whether Pay may be given on all of these modules. */
  function canPayOn(modules: ReadonlyArray<string>): boolean;
  const LEVEL_FLAGS: Readonly<Record<AccessLevel, ReadonlyArray<AccessFlag>>>;
  const LEVEL_LABEL: Readonly<Record<AccessLevel | "custom", string>>;
  const LEVEL_ABOUT: Readonly<Record<AccessLevel, string>>;
  const RESERVED_CODES: ReadonlyArray<string>;
  /** The full flag object a level writes. */
  function flagsFor(level: AccessLevel): AccessFlags;
  /** The level a grant equals exactly, or "custom". A missing grant is "none". */
  function levelOf(grant: Partial<AccessFlags> | null | undefined): AccessLevel | "custom";
  /** Position on the ladder; -1 for pay and custom. */
  function rank(level: AccessLevel | "custom"): number;
  /** OR of several grants, the way the server combines a person's roles. */
  function union(grants: ReadonlyArray<Partial<AccessFlags> | null | undefined>): AccessFlags;
  /** A role code made from its name; clashes and reserved codes get a suffix. */
  function roleCodeFromName(name: string, taken?: ReadonlyArray<string>): string;
  const roleLevel: z.ZodType<RoleLevelInput, unknown>;
  const personLevel: z.ZodType<PersonLevelInput, unknown>;
  const copyRole: z.ZodType<{ from_role_id: string; to_role_id: string }, unknown>;
  const copyPerson: z.ZodType<{ from_user_id: string }, unknown>;
  const roleCreate: z.ZodType<RoleCreateInput, unknown>;
  const roleUpdate: z.ZodType<RoleUpdateInput, unknown>;
}

/* ── Module names (08/12/2026) ─────────────────────────────────────────── */

export type ModuleLevelText = { en: string; fr: string };
export type ModuleText = {
  name: string;
  name_fr: string;
  about: string;
  about_fr: string;
  levels: Partial<Record<AccessLevel, ModuleLevelText>>;
};
export declare namespace moduleNames {
  const MODULE_NAMES: Readonly<
    Record<string, { name: [string, string]; about: [string, string]; levels?: Partial<Record<AccessLevel, [string, string]>> }>
  >;
  const SMART_COMMS_TABS: ReadonlyArray<{ key: string; route: string; label: string }>;
  function moduleText(key: string): ModuleText | null;
}

/* ── The kinds of record, and the module of each (data/record-modules.js) ── */

export type RecordKind =
  | "client" | "client_application" | "supplier" | "corporate_entity" | "employee" | "treasury_account"
  | "treasury_category" | "account" | "currency" | "dict" | "expense_rate" | "tax_jurisdiction"
  | "service_type" | "rate_provider" | "lead" | "meeting" | "quote_request" | "contact_enquiry"
  | "success_story" | "quotation" | "extra_charge_simulation" | "dossier" | "transit_order" | "delivery_note"
  | "q_ticket" | "costing" | "costing_request" | "dossier_reconciliation" | "cash_request" | "regie_advance"
  | "invoice" | "deposit_invoice" | "advance" | "payment_receipt" | "asset" | "journal_entry"
  | "debt_engagement" | "tax_declaration" | "treasury_transfer" | "purchase_request" | "purchase_order"
  | "goods_received_note" | "supplier_invoice" | "inbound" | "warehouse_location" | "inventory" | "outbound"
  | "equipment" | "cycle_count" | "vehicle" | "vehicle_compliance" | "work_order" | "fleet_dispatch"
  | "fuel_log" | "driver_license" | "incident" | "vacancy" | "applicant" | "hr_contract" | "appraisal_review"
  | "leave_allowance" | "sop_document" | "onboarding_checklist" | "payroll_run" | "salary_advance"
  | "salary_advance_request" | "training" | "succession_plan" | "talent_pool" | "hr_query" | "hr_sanction"
  | "document_vault" | "insight_article" | "app_user";
export declare namespace recordModules {
  const RECORD_MODULES: Readonly<Record<RecordKind, string>>;
}

/* ── Help Center (doc/HELP_CENTER.md §9) ─────────────────────────────────── */

/** Text inside a block of the guide, already cut to the reader. */
export type HelpInline =
  | { t: "text" | "b" | "i" | "code"; v: string }
  | { t: "link"; to: string; text: HelpInline[] }
  | { t: "ref"; id: string; chapter: string; text: HelpInline[] }
  | { t: "video"; slug: string; at: number; text: HelpInline[] }
  | { t: "ext"; href: string; text: HelpInline[] };

export type HelpDevice = "desktop" | "phone";

export type HelpBlock =
  | { kind: "para"; inlines: HelpInline[] }
  | { kind: "heading"; title: string }
  | { kind: "note"; label: "Tip" | "Important" | "Note" | null; paras: HelpInline[][] }
  | { kind: "picture"; shot: string; alt: string; devices: HelpDevice[]; marks?: { n: number; legend: string }[] }
  | { kind: "code"; text: string }
  | { kind: "table"; head: HelpInline[][]; rows: { cells: HelpInline[][] }[] }
  | { kind: "list"; items: { inlines: HelpInline[]; blocks: HelpBlock[] }[] }
  | { kind: "steps"; items: { n: number; inlines: HelpInline[]; blocks: HelpBlock[] }[] }
  | { kind: "task"; id: string; title: string; blocks: HelpBlock[] };

export type HelpSection = { kind: "section"; id: string; title: string; screen: string | null; blocks: HelpBlock[] };

/** What a chapter says of itself: its names, where it is filed and how it opens (doc/HELP_CENTER.md §5.5). */
export type HelpChapterHead = {
  slug: string;
  title: string;
  summary: string;
  /** The module it explains (an areas.ts key). */
  area: string | null;
  /** The modules a topic covers; empty for a chapter about one, or none. */
  areas: string[];
  order: number | null;
  /** Short: it opens on one page. Otherwise each section is a page of its own. */
  whole: boolean;
};

export type HelpChapter = HelpChapterHead & {
  /** The language its words are in: "fr" where its French file is served (doc/HELP_CENTER.md §5.4). */
  lang?: "en" | "fr";
  intro: HelpBlock[];
  sections: HelpSection[];
  moments: HelpMoment[];
};

export type HelpContents = {
  chapters: (HelpChapterHead & {
    sections: { id: string; title: string; screen: string | null; tasks: { id: string; title: string }[] }[];
  })[];
  videos: unknown[];
  ask: boolean;
  meaning: boolean;
};

export type HelpForScreen = {
  route: string;
  sections: {
    chapter: string;
    chapterTitle: string;
    id: string;
    title: string;
    lead: HelpInline[] | null;
    tasks: { id: string; title: string }[];
    steps: { task: string | null; items: { n: number; inlines: HelpInline[] }[]; more: boolean } | null;
  }[];
  moments: HelpMoment[];
};

/** A video moment as a reader receives it (doc/HELP_CENTER.md §8.1). */
export type HelpMoment = {
  slug: string;
  title: string;
  at: number;
  time: string;
  chapter: { n: number; title: string };
  line: string;
  lang: "en" | "fr";
  route: string | null;
  score: number;
};

export type HelpSearchResult = {
  kind: "section" | "task";
  id: string;
  title: string;
  chapter: string;
  chapterTitle: string;
  section: { id: string; title: string };
  screen: string | null;
  step: number | null;
  text: string | null;
  score: number;
};

export type HelpSearchResults = {
  results: HelpSearchResult[];
  total: number;
  offset: number;
  limit: number;
  moments: HelpMoment[];
  meaning: boolean;
};

export type HelpAnswerSource = { n: number; kind: "section" | "task" | "moment"; title: string; detail: string | null; href: string };

/** POST /help/answer: the cited answer, or null when there is none to give (§8.4). */
export type HelpAnswer = {
  answer: { sentences: { text: string; cites: number[] }[]; sources: HelpAnswerSource[] } | null;
};

export type HelpSearchBody = { q: string; offset?: number; limit?: number; prefix?: boolean; lang?: "en" | "fr" };

export declare namespace help {
  const SLUG_RE: RegExp;
  const PICTURE_FILE_RE: RegExp;
  const LIMITS: Readonly<{ q: number; route: number; page: number; offset: number }>;
  const chapterParams: z.ZodType<{ slug: string }, unknown>;
  const imageParams: z.ZodType<{ chapter: string; file: string }, unknown>;
  const forScreenQuery: z.ZodType<{ route: string; lang?: "en" | "fr" }, unknown>;
  const chapterQuery: z.ZodType<{ lang?: "en" | "fr" }, unknown>;
  /** GET /help: the reader's language, for the chapters' titles and summaries. */
  const contentsQuery: z.ZodType<{ lang?: "en" | "fr" }, unknown>;
  /** POST /help/answer: the question travels in the body, never in an address. */
  const answerBody: z.ZodType<{ q: string; lang?: "en" | "fr" }, unknown>;
  const moment: z.ZodType<HelpMoment, unknown>;
  const answer: z.ZodType<HelpAnswer, unknown>;
  const answerSource: z.ZodType<HelpAnswerSource, unknown>;
  /** POST /help/search: the words travel in the body, never in an address. */
  const searchBody: z.ZodType<HelpSearchBody, unknown>;
  const inline: z.ZodType<HelpInline, unknown>;
  const block: z.ZodType<HelpBlock, unknown>;
  const chapter: z.ZodType<HelpChapter, unknown>;
  const contents: z.ZodType<HelpContents, unknown>;
  const forScreen: z.ZodType<HelpForScreen, unknown>;
  const searchResult: z.ZodType<HelpSearchResult, unknown>;
  const searchResults: z.ZodType<HelpSearchResults, unknown>;
  /** `/help?id=<section or task>&step=<n>`: where a result opens. */
  function helpHref(id: string, step?: number | null): string;
  /** `/help/videos/<slug>?t=<seconds>`: where a video moment opens. */
  function momentHref(slug: string, at: number): string;
}

/** One question of a Feature Feedback questionnaire, in both languages. */
export type FeatureSurveyQuestionType = "rating" | "yes_no" | "choice" | "text";
export type FeatureSurveyOption = { en: string; fr: string };
export type FeatureSurveyQuestion = {
  id: string;
  type: FeatureSurveyQuestionType;
  en: string;
  fr: string;
  options?: FeatureSurveyOption[];
  required?: boolean;
};
/** An answer: a rating (1 to 5), yes or no, a choice's index, or words. */
export type FeatureSurveyAnswer = number | boolean | string | null;
export type FeatureSurveyAnswers = Record<string, FeatureSurveyAnswer>;
/** The language a person is asked in. */
export type FeatureSurveyLanguage = "en" | "fr";
/** A person to ask, and the language they are asked in. */
export type FeatureSurveyPerson = { user_id: string; language: FeatureSurveyLanguage };

export declare namespace featureSurvey {
  const QUESTION_TYPES: ReadonlyArray<FeatureSurveyQuestionType>;
  const LANGUAGES: ReadonlyArray<FeatureSurveyLanguage>;
  const language: z.ZodType<FeatureSurveyLanguage, unknown>;
  const LIMITS: Readonly<{
    questions: number; options: number; question: number; option: number; title: number; intro: number;
    focus: number; route: number; text: number; organisations: number; people: number; forward: number;
  }>;
  const QUESTION_ID: RegExp;
  const question: z.ZodType<FeatureSurveyQuestion, unknown>;
  const questions: z.ZodType<FeatureSurveyQuestion[], unknown>;
  const draftRequest: z.ZodType<{ feature_route: string; focus: string }, unknown>;
  const survey: z.ZodType<Record<string, unknown>, unknown>;
  const surveyPatch: z.ZodType<Record<string, unknown>, unknown>;
  const send: z.ZodType<{ organisations: { slug: string; people: FeatureSurveyPerson[] }[]; email: boolean }, unknown>;
  const recipientLanguage: z.ZodType<{ organisation: string; email: string; language: FeatureSurveyLanguage }, unknown>;
  const forward: z.ZodType<{ people: FeatureSurveyPerson[] }, unknown>;
  const response: z.ZodType<{ lang: "en" | "fr"; answers: FeatureSurveyAnswers }, unknown>;
  /** What is wrong with these answers, keyed by question id, in the reader's language. */
  function answerProblems(
    questions: FeatureSurveyQuestion[],
    answers: FeatureSurveyAnswers | null | undefined,
    lang?: "en" | "fr",
  ): Record<string, string>;
  /** Only the answers to these questions, blanks dropped, text trimmed. */
  function keptAnswers(questions: FeatureSurveyQuestion[], answers: FeatureSurveyAnswers | null | undefined): FeatureSurveyAnswers;
  /** The words in the reader's language, falling back to English. */
  function textOf(item: { en: string; fr?: string } | null | undefined, lang: "en" | "fr"): string;
}

/** `GET /permissions/mine`'s answer, as much of it as the route rules read. */
export type RouteAccessReader = { modules: string[]; actions?: Record<string, string[]>; isCeo?: boolean; decides?: boolean; off?: string[] };

export declare namespace routeAccess {
  /** The signed-in person's own account pages: a session is enough. */
  const OWN_ACCOUNT: ReadonlyArray<string>;
  /** Pages the server grants per record, beyond the module grant. */
  const RECORD_GRANTED: ReadonlyArray<string>;
  /** Pages that are one figure, and the Field Visibility key that hides it. */
  const SHOWS_FIELD: Readonly<Record<string, string>>;
  /** Pages that open for whoever has something to decide, whatever their modules. */
  const FOR_DECIDERS: ReadonlyArray<string>;
  /** Is this page closed because its one figure is hidden from the reader's role? */
  function hidesItsField(access: { hiddenFields?: string[] }, pathname: string): boolean;
  type RouteModel = unknown;
  function buildRouteModel(input: {
    registry: { screens: { route: string; module_key: string | null }[]; hubs?: { route: string }[] };
    areas: unknown[] | string;
  }): RouteModel;
  function moduleForPath(model: RouteModel, pathname: string): string | null | undefined;
  function gatingModulesForPath(model: RouteModel, pathname: string): string[];
  function canOpenRoute(access: RouteAccessReader, pathname: string, model: RouteModel): boolean;
  function canDo(access: RouteAccessReader, module: string, action: string): boolean;
  function parseAreas(source: string): unknown[];
}

/** Appearance and Login Screen payloads (schemas/branding.js, audit AP-02). */
export declare namespace branding {
  const DEFAULT_PRIMARY: string;
  const LOGIN_LAYOUT_DEFAULT: "centered" | "split";
  const COLOUR_FIELDS: string[];
  const COLOUR_MESSAGE: string;
  const LENGTH_MESSAGE: string;
  const UPLOAD_TYPES: string[];
  const UPLOAD_ACCEPT: string;
  const UPLOAD_FIELDS: ("logo" | "logoAlt" | "favicon")[];
  const colour: z.ZodTypeAny;
  const length: z.ZodTypeAny;
  const appearance: z.ZodTypeAny;
  const login: z.ZodTypeAny;
  const upload: z.ZodTypeAny;
  function colourError(value: unknown): string | null;
  function lengthError(value: unknown): string | null;
  function isColour(value: unknown): boolean;
}

/** Document Numbering (schemas/numbering.js, audit DN-01..DN-16, D4, D5). */
export declare namespace numbering {
  type Reset = "yearly" | "never";
  type YearDigits = 4 | 2;
  type Scheme = {
    code?: string;
    padding?: number;
    reset?: Reset;
    separator?: string;
    year_digits?: YearDigits;
    year_joined?: boolean;
  };
  type FormatScheme = Scheme & { prefix?: string | null };
  const RESETS: ReadonlyArray<Reset>;
  const CODE_MAX: number;
  const SEPARATOR_MAX: number;
  const PADDING_MIN: number;
  const PADDING_MAX: number;
  const START_MAX: number;
  const YEAR_DIGITS: ReadonlyArray<YearDigits>;
  const PREFIX_MESSAGE: string;
  const DEFAULTS: {
    prefix: string;
    padding: number;
    reset: Reset;
    separator: string;
    year_digits: YearDigits;
    year_joined: boolean;
  };
  const scheme: z.ZodTypeAny;
  const put: z.ZodTypeAny;
  const aiPut: z.ZodTypeAny;
  const start: z.ZodTypeAny;
  const renumber: z.ZodTypeAny;
  function yearPart(cfg: FormatScheme, year: number): string;
  function formatNumber(cfg: FormatScheme, at: { year: number; seq: number }): string;
}

/** Outflows (schemas/outflow.js, Transact restructure §6, TRX-50 to TRX-56). */
export declare namespace outflow {
  type Family = "OPERATING" | "ADMINISTRATIVE" | "INVESTING" | "FINANCING";
  type Words = { en: string; fr: string };
  const FAMILIES: ReadonlyArray<Family>;
  const SUB_FAMILIES: Record<Family, ReadonlyArray<string>>;
  const FAMILY_LABEL: Record<Family, Words>;
  const SUB_FAMILY_LABEL: Record<string, Words>;
  function isSubFamilyOf(family: string, subFamily: string | null | undefined): boolean;
  const reclassify: z.ZodTypeAny;
  const listQuery: z.ZodTypeAny;
  const aiList: z.ZodTypeAny;
}

/** The client's optional shipment answers on the quotation link (E2E-37). */
export type ShipmentStartAnswers = {
  cargo_ready_date?: string;
  pickup_contact_name?: string;
  pickup_contact_phone?: string;
  delivery_contact_name?: string;
  delivery_contact_phone?: string;
  /** Where the goods leave from, asked only when nobody knew it (OPS-13). */
  origin_port?: string;
  origin_place_id?: string;
  origin_unknown?: true;
};
export declare namespace shipmentStart {
  const FIELDS: readonly (keyof ShipmentStartAnswers)[];
  const ORIGIN_FIELDS: readonly (keyof ShipmentStartAnswers)[];
  const answers: z.ZodType<ShipmentStartAnswers, ShipmentStartAnswers>;
  function answeredAny(v: Record<string, unknown> | null | undefined): boolean;
}

/** Finding typed words in a page's text. See rules/find-words.js. */
export declare const findWords: typeof import("./rules/find-words");
/** The Learning library: topics, regions, and what an edition needs before it is published. See schemas/reference.js. */
export declare const reference: typeof import("./schemas/reference");
export type {
  ReferenceDocument, ReferenceEdition, ReferenceFile, ReferenceLanguage, ReferenceMissing, ReferenceScope,
} from "./rules/reference";
