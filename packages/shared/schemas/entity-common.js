"use strict";
/**
 * Nested resources owned by a CORPORATE ENTITY (MOD-01).
 *
 * The entity master is the third to grow child collections, after client_master
 * and supplier_master got theirs in 0511. Those two share `party-common.js`
 * because a client's contact and a supplier's contact are the same thing said
 * twice. An entity's are NOT: a client's address is where we invoice them, an
 * entity's registered office is a statutory fact printed on our own letterhead,
 * and an entity's "people" carry a cap table that no counterparty has. Same
 * mechanism (`buildResource`), separate meaning, separate schemas.
 *
 * As in party-common, the parent id comes from the ROUTE, never the body — none
 * of these carry an `entity_id`. Fields the SERVICE owns (`verified`,
 * `verified_by`, `verified_at`) are deliberately absent so a request cannot
 * assert a verification it has not earned.
 *
 * Named `exports.x =`, not an object literal — the client bundles this and
 * cjs-module-lexer cannot see named exports through the latter. See index.js.
 */
const { z } = require("zod");
const {
  requiredText,
  requiredString,
  requiredEnum,
  optionalText,
  email,
  phone,
  countryCode,
  currency,
  amount,
  optionalDate,
  optionalPercent,
  optionalTimezone,
  blankToUndefined,
} = require("./common");
const legalForms = require("../data/legal-forms");
const taxRegimes = require("../data/tax-regimes");

const optionalCurrency = blankToUndefined(currency);
const optionalAmount = blankToUndefined(amount);

/** A partial made optional field-by-field — the PATCH shape of any create schema. */
const patchOf = (shape) => z.object(shape).partial();

/**
 * CLEARING A FIELD IS `null`.
 *
 * THE DEFECT THIS CLOSES. Every optional primitive here maps `""` to undefined,
 * and the client's nested-collection save dropped an empty value before it ever
 * reached the wire — so a PATCH for a field somebody had EMPTIED carried no key
 * for it at all, `updateOne` built no SET clause, and the request answered 200
 * having changed nothing. Reported against a corporate entity's RCCM row: the
 * expiry date had been entered by mistake, and clearing it did nothing — the
 * "Registrations needing attention · Expired" banner stayed exactly where it
 * was, with no error to explain why.
 *
 * `masterShape` below had already been given `.nullable()` for this reason, and
 * entity-form-fields.ts says so out loud ("a user who empties a field and saves
 * would watch it come straight back"). The NESTED collections — people,
 * contacts, addresses, registrations, establishments, documents, tax
 * registrations — never were, so the entity's own columns could be emptied and
 * none of its children's could.
 *
 * The rule: a column that is NULLABLE in the database gets one of these, and
 * `null` means "clear it". A NOT NULL column deliberately does not, so trying
 * to clear one is a 422 naming the field rather than a silent no-op or a 23502
 * from Postgres.
 */
const nullableText = optionalText.nullable();
const nullableDate = optionalDate.nullable();
const nullableCountry = countryCode.nullable();
const nullableCurrency = optionalCurrency.nullable();
const nullableAmount = optionalAmount.nullable();
const nullablePercent = optionalPercent.nullable();
const nullableTimezone = optionalTimezone.nullable();
const nullableEmail = email.nullable();
const nullablePhone = phone.nullable();
/** A foreign key that can be set, changed and unset. */
const nullableId = (message) =>
  blankToUndefined(z.string().guid(message)).nullable();

// ── Enumerations shared with the migration's CHECK constraints ──────────────
// Kept in step with 0515 by hand. A value here that the database rejects is a
// 500 rather than a 422, so these lists are the ones to change first.
const PERSON_ROLES = [
  "SHAREHOLDER",
  "DIRECTOR",
  "OFFICER",
  "LEGAL_REPRESENTATIVE",
  "AUTHORISED_SIGNATORY",
  "BENEFICIAL_OWNER",
  "STATUTORY_AUDITOR",
  "SECRETARY",
];
const HOLDER_TYPES = ["PERSON", "COMPANY"];
const ADDRESS_TYPES = [
  "REGISTERED",
  "TRADING",
  "BILLING",
  "REMITTANCE",
  "MAILING",
  "WAREHOUSE",
  "OTHER",
];
const ESTABLISHMENT_KINDS = [
  "HEAD_OFFICE",
  "OFFICE",
  "WAREHOUSE",
  "TERMINAL",
  "WORKSHOP",
  "SITE",
  "AGENCY",
  "OTHER",
];
const RELATIONSHIP_TYPES = [
  "HEADQUARTERS",
  "SUBSIDIARY",
  "BRANCH",
  "REPRESENTATIVE_OFFICE",
  "JOINT_VENTURE",
  "ASSOCIATE",
  "SPV",
];
const LIFECYCLE_STATES = [
  "DRAFT",
  "PENDING_REVIEW",
  "ACTIVE",
  "SUSPENDED",
  "DEACTIVATED",
  "ARCHIVED",
];
/**
 * Which lifecycle moves are legal, from each state.
 *
 * ONE table for both halves (audit E-03): the API's `assertTransition` refuses
 * anything not listed here, and the dossier's Change Status dialog offers only
 * what is listed here, so the screen never offers a move the server refuses.
 *
 * ARCHIVED is terminal: an entity with ledger history can never be deleted, and
 * "archived then quietly reactivated" is how a dormant company's books get mixed
 * into a live period. DRAFT and PENDING_REVIEW can reach DEACTIVATED ("abandon
 * this draft") so the legacy POST /entities/:id/active route, which maps false
 * to DEACTIVATED from whatever state it finds, stays total.
 */
const LIFECYCLE_TRANSITIONS = Object.freeze({
  DRAFT: ["PENDING_REVIEW", "ACTIVE", "DEACTIVATED", "ARCHIVED"],
  PENDING_REVIEW: ["ACTIVE", "DRAFT", "DEACTIVATED", "ARCHIVED"],
  ACTIVE: ["SUSPENDED", "DEACTIVATED"],
  SUSPENDED: ["ACTIVE", "DEACTIVATED"],
  DEACTIVATED: ["ACTIVE", "ARCHIVED"],
  ARCHIVED: [],
});
/** What a person reads for each state: a status pill is chrome, so Title Case. */
const LIFECYCLE_LABELS = Object.freeze({
  DRAFT: "Draft",
  PENDING_REVIEW: "Pending Review",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  DEACTIVATED: "Deactivated",
  ARCHIVED: "Archived",
});
/** The states a move INTO needs a written reason for: the audit trail's whole point. */
const LIFECYCLE_REASON_REQUIRED = Object.freeze(["SUSPENDED", "DEACTIVATED", "ARCHIVED"]);
const ACCOUNTING_FRAMEWORKS = [
  "OHADA",
  "IFRS",
  "IFRS_SME",
  "US_GAAP",
  "FR_PCG",
  "UK_GAAP",
  "LOCAL_OTHER",
];
const CONTACT_ROLE_TAGS = [
  // Printed as "Your Contact" on a quotation nobody follows by name (QUO-4).
  "SALES",
  "BILLING",
  "OPERATIONS",
  "CUSTOMS",
  "LEGAL",
  "HR",
  "TREASURY",
  "ACCOUNTS_PAYABLE",
  "ACCOUNTS_RECEIVABLE",
  "EMERGENCY",
  "TAX",
];

// ── Person: shareholder / director / officer / signatory / UBO ──────────────
// One shape for every role because in practice one human holds several. The
// shareholding block is only meaningful for SHAREHOLDER, but it is not split into
// a separate schema: a director who later acquires shares should be an edit, not
// a delete-and-recreate under a different endpoint.
const personShape = {
  role: requiredEnum(PERSON_ROLES, "Role"),
  /**
   * The OTHER roles this person holds (13850).
   *
   * `role` stays the required primary one; this is additive, so the effective
   * role set is the union. The owner who also runs the company is one row with
   * `role: "SHAREHOLDER", role_tags: ["DIRECTOR"]` rather than two rows that
   * have to be kept in step — which is what 0515's own header asked for and
   * what the row-level CHECK could not express.
   *
   * Not nullable: the column is NOT NULL DEFAULT '{}', and clearing is `[]`.
   * A null here would reach Postgres and come back a 500; the schema says 422.
   */
  role_tags: z.array(requiredEnum(PERSON_ROLES, "Role")).optional(),
  holder_type: requiredEnum(HOLDER_TYPES, "Holder type").optional(),
  full_name: requiredText("Name"),
  title: nullableText,

  // Natural-person identity (AML/KYC).
  date_of_birth: nullableDate,
  nationality: nullableCountry,
  country_of_residence: nullableCountry,
  id_type: nullableText,
  id_number: nullableText,

  // Corporate-holder identity.
  company_registration_number: nullableText,
  company_country: nullableCountry,
  holder_entity_id: nullableId("Must be a valid entity id."),

  email: nullableEmail,
  phone: nullablePhone,

  // Shareholding. `share_count` is the substantive figure; `ownership_percent`
  // is carried too because it is what people read, and the service reconciles
  // the two rather than making the operator do arithmetic.
  share_class: nullableText,
  share_count: nullableAmount,
  share_nominal_value: nullableAmount,
  ownership_percent: nullablePercent,
  voting_percent: nullablePercent,

  is_pep: z.boolean().optional(),
  is_primary_contact: z.boolean().optional(),
  signature_limit_amount: nullableAmount,
  signature_limit_currency: nullableCurrency,

  effective_from: nullableDate,
  effective_to: nullableDate,

  employee_id: nullableId("Must be a valid employee id."),
  client_id: nullableId("Must be a valid client id."),
  supplier_id: nullableId("Must be a valid supplier id."),

  notes: nullableText,
  is_active: z.boolean().optional(),
};

/**
 * Cross-field rules the column CHECKs in 0515 cannot express.
 *
 * The holder-shape rule is duplicated from the database on purpose: the CHECK
 * there is the guarantee, this is the readable 422. Without it the operator gets
 * a raw constraint-violation 500 and no idea which field to fix.
 */
const withPersonRules = (schema) =>
  schema
    .refine(
      (v) =>
        !(v.effective_from && v.effective_to) ||
        v.effective_to >= v.effective_from,
      {
        message: "The end date cannot be before the start date.",
        path: ["effective_to"],
      },
    )
    .refine(
      (v) => v.holder_type !== "COMPANY" || (!v.date_of_birth && !v.id_number),
      {
        message:
          "A company holder has no date of birth or personal ID: use the registration number.",
        path: ["holder_type"],
      },
    )
    .refine(
      (v) => v.holder_type !== "PERSON" || !v.company_registration_number,
      {
        message: "A natural person has no company registration number.",
        path: ["company_registration_number"],
      },
    );

exports.personCreate = withPersonRules(z.object(personShape));
exports.personUpdate = withPersonRules(patchOf(personShape));

/**
 * Every role one `entity_person` row holds: the primary `role` first, then the
 * extras from `role_tags` (13850), de-duplicated.
 *
 * ONE definition, on purpose. Two questions are asked of a person's roles and
 * both must agree: "is this row a shareholder" decides who appears in the
 * shareholding table AND who counts in `reconcileCapTable`, and "which roles
 * does this row hold" is what the officer table renders as pills. A second copy
 * of the union in either place is how the cap table and the totals beside it
 * come to disagree about the same person.
 *
 * Tolerant of a row that predates 13850 (no `role_tags` key at all) and of one
 * written by hand with a null — both mean "just the primary role".
 *
 * @param {{role?: string|null, role_tags?: string[]|null}} person
 * @returns {string[]}
 */
function personRoles(person) {
  const p = person || {};
  const tags = Array.isArray(p.role_tags) ? p.role_tags : [];
  return [...new Set([p.role, ...tags].filter(Boolean))];
}
exports.personRoles = personRoles;

// ── Contact ────────────────────────────────────────────────────────────────
const contactShape = {
  name: requiredText("Contact name"),
  title: nullableText,
  email: nullableEmail,
  phone: nullablePhone,
  role_tags: z.array(z.enum(CONTACT_ROLE_TAGS)).optional().nullable(),
  is_primary: z.boolean().optional(),
  language: blankToUndefined(
    z.string().trim().length(2, "Use a 2-letter language code.").toLowerCase(),
  ).nullable(),
  timezone: nullableTimezone,
  is_active: z.boolean().optional(),
};
exports.contactCreate = z.object(contactShape);
exports.contactUpdate = patchOf(contactShape);

// ── Address ────────────────────────────────────────────────────────────────
// `is_public` / `public_label_*` are the explicit second-address marker
// (Decision Q2, migration 13963). They never publish the REGISTERED office —
// that is resolved by the public read the same way the letterhead resolves
// it — they publish THIS row beside it, and only with a label.
const addressShape = {
  type: requiredEnum(ADDRESS_TYPES, "Address type").optional(),
  line1: nullableText,
  line2: nullableText,
  city: nullableText,
  region: nullableText,
  postal_code: nullableText,
  country_code: nullableCountry,
  po_box: nullableText,
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
  is_public: z.boolean().optional(),
  public_label_fr: nullableText,
  public_label_en: nullableText,
};
/** A row marked public on CREATE must carry its label in the same body. The
 *  UPDATE twin cannot live here — a patch may set the marker on a row that
 *  already carries a label, and only the write service sees that row — so it
 *  is `rowRules` on the addresses spec in nested.js. Neither rule is a
 *  database CHECK: 13963 documents the 13791 provisioning hazard that keeps
 *  `entity_address` constraint-free, and the public read re-asserts the rule
 *  as the third layer anyway. */
const withAddressRules = (schema) =>
  schema.refine(
    (v) =>
      !v.is_public ||
      [v.public_label_fr, v.public_label_en].some((l) => l && String(l).trim()),
    {
      message:
        "A public address needs the label visitors will read beside it. Write it in at least one language.",
      path: ["public_label_fr"],
    },
  );
exports.addressCreate = withAddressRules(z.object(addressShape));
exports.addressUpdate = patchOf(addressShape);

// ── Registration (the entity's own NIU / RCCM / VAT / EORI / EIN …) ─────────
// `kind` is free text rather than an enum: country_profile declares which
// identifiers each jurisdiction expects, and a tenant expanding into a new
// country must not need a code change to record the identifier it was issued.
const registrationShape = {
  country_code: nullableCountry,
  kind: requiredText("Registration type"),
  number: nullableText,
  issuing_authority: nullableText,
  issued_on: nullableDate,
  expires_on: nullableDate,
  is_primary: z.boolean().optional(),
  notes: nullableText,
};
const withRegistrationRules = (schema) =>
  schema.refine(
    (v) => !(v.issued_on && v.expires_on) || v.expires_on >= v.issued_on,
    {
      message: "Expiry cannot be before the issue date.",
      path: ["expires_on"],
    },
  );
exports.registrationCreate = withRegistrationRules(z.object(registrationShape));
exports.registrationUpdate = withRegistrationRules(patchOf(registrationShape));

// ── Establishment (a site that is not a separate legal person) ─────────────
const establishmentShape = {
  code: nullableText,
  name: requiredText("Establishment name"),
  kind: requiredEnum(ESTABLISHMENT_KINDS, "Kind").optional(),
  country_code: nullableCountry,
  city: nullableText,
  address_line: nullableText,
  tax_office_ref: nullableText,
  registration_ref: nullableText,
  customs_office: nullableText,
  manager_employee_id: nullableId("Must be a valid employee id."),
  opened_on: nullableDate,
  closed_on: nullableDate,
  is_active: z.boolean().optional(),
};
const withEstablishmentRules = (schema) =>
  schema.refine(
    (v) => !(v.opened_on && v.closed_on) || v.closed_on >= v.opened_on,
    {
      message: "The closing date cannot be before the opening date.",
      path: ["closed_on"],
    },
  );
exports.establishmentCreate = withEstablishmentRules(
  z.object(establishmentShape),
);
exports.establishmentUpdate = withEstablishmentRules(
  patchOf(establishmentShape),
);

// ── The corporate entity master itself ─────────────────────────────────────
// Lives here rather than in corporate_entity.validator.js because a schema that
// only the API imports is a THIRD definition, not a shared one — the client's
// entity form would re-declare the same field rules and the two would drift.
// `create` and `update` are derived from ONE shape for the same reason: the
// previous pair listed the same fields twice, and a column added to one was
// silently unwritable through the other.
const nullableLegalFormCode = blankToUndefined(
  z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/,
      "Choose a legal form from the list.",
    ),
).nullable();
const nullableLegalFormJurisdiction = blankToUndefined(
  z.string().trim().min(2).max(16),
).nullable();
const nullableUuid = nullableId("Must be a valid id.");
const logoRef = z.string().optional().nullable();

const masterShape = {
  legal_name: requiredText("Legal name"),
  trading_name: nullableText,
  // `legal_form` is the printable suffix/name. The three reference fields make
  // the picker selection jurisdiction-specific and auditable.
  legal_form: nullableText,
  legal_form_code: nullableLegalFormCode,
  legal_form_source: z
    .enum([legalForms.SOURCE_ISO, legalForms.SOURCE_OHADA])
    .optional()
    .nullable(),
  legal_form_jurisdiction: nullableLegalFormJurisdiction,
  // NIU, RCCM and the address are written on the Registrations and Addresses
  // collections; the single-value columns were retired by migration 15440.
  country_code: countryCode,
  description: nullableText,
  industry: nullableText,
  website: nullableText,
  email: nullableText,
  phone: nullableText,
  headcount: nullableAmount,
  timezone: nullableTimezone,

  incorporation_date: nullableDate,
  incorporation_country: nullableCountry,
  incorporation_place: nullableText,
  dissolution_date: nullableDate,
  share_capital: nullableAmount,
  share_capital_currency: nullableCurrency,
  share_capital_paid_up: nullableAmount,

  bank_block: z.record(z.string(), z.any()).optional(),
  doc_prefix: optionalText,
  default_language: z.enum(["fr", "en"]).optional(),
  fiscal_year_start_month: blankToUndefined(
    amount.refine(
      (n) => Number.isInteger(n) && n >= 1 && n <= 12,
      "Pick a month, 1-12.",
    ),
  ),
  accounting_framework: z.enum(ACCOUNTING_FRAMEWORKS).optional().nullable(),

  default_currency: nullableCurrency,
  default_tax_jurisdiction_id: nullableUuid,
  payroll_country: nullableCountry,
  // No numbering_reset (audit DN-11, 15/12/2026): it was stored and never read.
  // Settings › Document Numbering decides each document type's reset.
  vat_registered: z.boolean().optional().nullable(),
  // Whether it counts VAT on the deposits it receives (15975). Off until turned on.
  deposit_vat: z.boolean().optional(),

  parent_entity_id: nullableUuid,
  relationship_type: z.enum(RELATIONSHIP_TYPES).optional().nullable(),
  ownership_percent: nullablePercent,
  consolidates: z.boolean().optional(),
  is_group_parent: z.boolean().optional(),

  logo_light_ref: logoRef,
  logo_dark_ref: logoRef,
};

/** Cross-field rules for statutory identity and incorporation dates. */
const withMasterRules = (schema) =>
  schema
    .refine(
      (v) =>
        !(v.incorporation_date && v.dissolution_date) ||
        v.dissolution_date >= v.incorporation_date,
      {
        message: "Dissolution cannot be before incorporation.",
        path: ["dissolution_date"],
      },
    )
    .refine(
      (v) => {
        const refs = [
          v.legal_form_code,
          v.legal_form_source,
          v.legal_form_jurisdiction,
        ];
        return refs.every(Boolean) || refs.every((value) => !value);
      },
      {
        message: "Choose the legal form again to complete its reference.",
        path: ["legal_form_code"],
      },
    )
    .refine(
      (v) => {
        if (!v.legal_form_code) return true; // pre-picker legacy row
        const selected = legalForms.byReference({
          source: v.legal_form_source,
          code: v.legal_form_code,
          countryCode: v.country_code,
          jurisdictionCode: v.legal_form_jurisdiction,
        });
        return Boolean(selected && selected.abbreviation === v.legal_form);
      },
      {
        message: "Choose a legal form from this country's list.",
        path: ["legal_form"],
      },
    );

exports.masterCreate = withMasterRules(
  z.object({
    ...masterShape,
    code: requiredText("Code"),
    // A new entity may start as a DRAFT and be completed over several sittings —
    // gathering statutes, certificates and a cap table is not a one-form job.
    registration_status: z
      .enum(["DRAFT", "PENDING_REVIEW", "ACTIVE"])
      .optional(),
  }),
);
exports.masterUpdate = withMasterRules(patchOf(masterShape));
exports.logoUpload = z.object({
  data_url: z.string().min(1, "Pick an image."),
  variant: z.enum(["light", "dark"]).optional(),
});
exports.setActive = z.object({ active: z.boolean() });
exports.masterShapeKeys = Object.keys(masterShape);
// ── Administrative document ────────────────────────────────────────────────
// Service-owned state is absent by design: `scan_status` transitions,
// `verification_status`, `verified_by`, `content_hash` and `version_no` are
// asserted by the service after a scan actually arrives, never by the request
// claiming them (0511's Hard Rule 9, carried over).
const documentShape = {
  document_type_id: nullableId("Pick a document type."),
  title: nullableText,
  document_number: nullableText,
  issuing_authority: nullableText,
  issued_on: nullableDate,
  expires_on: nullableDate,
  country_code: nullableCountry,
  establishment_id: nullableId("Must be a valid establishment id."),
  vault_id: nullableId("Must be a valid document id."),
  physical_ref: nullableText,
  // `scan_due_on` is intentionally not part of the writable document shape: the
  // Documents form no longer asks for it (a scan is uploaded inline now, so a
  // "scan due" date is clutter). The column still exists and compliance.rules.js
  // still escalates on any historical value; it is simply no longer settable.
  renewal_lead_days: blankToUndefined(
    amount.refine(
      (n) => Number.isInteger(n) && n >= 0 && n <= 365,
      "Enter 0-365 days.",
    ),
  ).nullable(),
  notes: nullableText,
  is_active: z.boolean().optional(),
};
const withDocumentRules = (schema) =>
  schema.refine(
    (v) => !(v.issued_on && v.expires_on) || v.expires_on >= v.issued_on,
    {
      message: "Expiry cannot be before the issue date.",
      path: ["expires_on"],
    },
  );
exports.documentCreate = withDocumentRules(z.object(documentShape));
exports.documentUpdate = withDocumentRules(patchOf(documentShape));

// ── Tax registration (per entity, per jurisdiction) ────────────────────────
const TAX_KINDS = [
  "VAT",
  "INCOME",
  "WHT",
  "PAYROLL",
  "CUSTOMS",
  "LOCAL",
  "OTHER",
];
const FILING_FREQUENCIES = [
  "MONTHLY",
  "QUARTERLY",
  "ANNUAL",
  "BIMONTHLY",
  "ON_EVENT",
];
// Cameroon tax regimes — the ONE list lives in data/tax-regimes.js, shared by
// the picker, the API schema and the migration that adds the CHECK.
const TAX_REGIMES = taxRegimes.TAX_REGIME_CODES;

const taxRegistrationShape = {
  jurisdiction_id: nullableId("Must be a valid jurisdiction id."),
  // The one country column on these collections that is NOT NULL in the
  // database (0516), so it is the one that must refuse to be cleared.
  country_code: requiredString("Country")
    .length(2, "Use a 2-letter country code.")
    .toUpperCase(),
  tax_kind: requiredEnum(TAX_KINDS, "Tax").optional(),
  tax_number: nullableText,
  // Strict enum for known regimes, but allows a custom uppercase value so the
  // inline \"Add\" UI works without a migration — format is enforced either way.
  regime: blankToUndefined(
    z
      .string()
      .trim()
      .toUpperCase()
      .min(2, "Use at least 2 characters.")
      .max(30, "Use at most 30 characters.")
      .regex(/^[A-Z0-9_]+$/, "Use uppercase letters, numbers and underscore, e.g. REEL"),
  )
    .nullable()
    .refine(
      (v) => !v || TAX_REGIMES.includes(v) || /^[A-Z0-9_]{2,30}$/.test(v),
      { message: "Pick a regime from the list or enter a new uppercase code." },
    ),
  filing_frequency: blankToUndefined(z.enum(FILING_FREQUENCIES)).nullable(),
  filing_due_day: blankToUndefined(
    amount.refine(
      (n) => Number.isInteger(n) && n >= 1 && n <= 31,
      "Enter a day of the month, 1-31.",
    ),
  ).nullable(),
  currency: nullableCurrency,
  is_withholding_agent: z.boolean().optional(),
  reverse_charge_applies: z.boolean().optional(),
  registered_on: nullableDate,
  deregistered_on: nullableDate,
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
  filing_portal_url: nullableText,
  responsible_user_id: nullableId("Must be a valid user id."),
  notes: nullableText,
};
const withTaxRules = (schema) =>
  schema
    .refine(
      (v) =>
        !(v.registered_on && v.deregistered_on) ||
        v.deregistered_on >= v.registered_on,
      {
        message: "Deregistration cannot be before registration.",
        path: ["deregistered_on"],
      },
    )
    .refine(
      // A filing day without a frequency has nothing to attach to, and the
      // obligation generator would silently skip it. `== null` rather than
      // `=== undefined`: clearing the frequency sends an explicit null, and a
      // strict undefined check let that through with the due day still set.
      (v) => v.filing_due_day == null || v.filing_frequency != null,
      {
        message: "Choose a filing frequency before setting a due day.",
        path: ["filing_due_day"],
      },
    );
exports.taxRegistrationCreate = withTaxRules(z.object(taxRegistrationShape));
exports.taxRegistrationUpdate = withTaxRules(patchOf(taxRegistrationShape));

// ── Letterhead configuration ───────────────────────────────────────────────
/*
 * Colour names a person actually types. Meeting 5 (21 Sep 2026, 00:41:19): the
 * letterhead's brand colour was a strict `#RRGGBB` box, so "black" — and
 * "000000" without its hash — was refused as a colour that "doesn't exist".
 * The common names, in English and French, map to their CSS values.
 */
const COLOUR_NAMES = {
  black: "#000000", noir: "#000000", white: "#ffffff", blanc: "#ffffff",
  red: "#ff0000", rouge: "#ff0000", green: "#008000", vert: "#008000",
  blue: "#0000ff", bleu: "#0000ff", navy: "#000080", marine: "#000080",
  orange: "#ffa500", yellow: "#ffff00", jaune: "#ffff00",
  grey: "#808080", gray: "#808080", gris: "#808080",
  purple: "#800080", violet: "#800080", maroon: "#800000", bordeaux: "#800000",
  teal: "#008080", gold: "#ffd700", or: "#ffd700",
};

/**
 * Whatever a person typed as a colour → `#rrggbb`, or null when it is not one.
 *
 * Accepts a name ("black", "noir"), a hex with or without its "#", and the
 * three-digit shorthand, which is EXPANDED: several print styles append an
 * alpha pair to the stored value (`${accent}0d`), and "#000" + "0d" is not a
 * colour. Everything is stored in one form so nothing downstream has to cope
 * with the others.
 */
function colourInput(value) {
  if (typeof value !== "string") return null;
  const t = value.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  if (COLOUR_NAMES[t]) return COLOUR_NAMES[t];
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(t);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return `#${h}`;
}
exports.colourInput = colourInput;

const hexColor = blankToUndefined(
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() ? colourInput(v) ?? v : v),
    z
      .string()
      .trim()
      .regex(
        /^#[0-9a-f]{6}$/,
        "Use a colour name or a hex code like #C2703D.",
      ),
  ),
);
/**
 * One block's placement on the twelve-column letterhead grid.
 *
 * `id` is free-form because the block catalogue is open — a catalogued block
 * ("identifiers") or a tenant's own line ("custom:<uuid>"). An id the renderer
 * does not recognise is DROPPED at compose time rather than rejected here: a
 * layout saved against a block that was later renamed should cost that block,
 * not the whole letterhead.
 */
const letterheadPlacement = z
  .object({
    id: z.string().trim().min(1).max(80),
    row: z.number().int().min(0).max(40).optional(),
    col: z.number().int().min(0).max(11).optional(),
    span: z.number().int().min(1).max(12).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    // The type scale. Hard-bounded: a letterhead set at 4x is not a design
    // choice a tenant recovers from on their own, and the fit model has to be
    // able to trust this number.
    size: z.number().min(0.5).max(2.5).optional(),
    weight: z.enum(["normal", "bold"]).optional(),
    tone: z.enum(["ink", "muted", "accent"]).optional(),
    transform: z.enum(["none", "upper"]).optional(),
    visible: z.boolean().optional(),
    // Place within a stacked cell (meeting 5 — the bank block could not be
    // moved down past the blocks sharing its cell).
    order: z.number().int().min(0).max(99).optional(),
  })
  .strict();

exports.letterheadUpdate = z.object({
  show_legal_form: z.boolean().optional(),
  show_share_capital: z.boolean().optional(),
  show_registered_address: z.boolean().optional(),
  show_registrations: z.boolean().optional(),
  show_contact: z.boolean().optional(),
  show_bank_block: z.boolean().optional(),
  show_establishment: z.boolean().optional(),
  // 13841 — the PO box and postal-address blocks' own switches.
  show_postal_address: z.boolean().optional(),
  show_po_box: z.boolean().optional(),
  // 14140 (meeting 5) — which entity_address rows print, and whether the trade
  // identifiers share one line.
  address_id: blankToUndefined(z.string().guid("Must be a valid address id.")).nullable(),
  postal_address_id: blankToUndefined(z.string().guid("Must be a valid address id.")).nullable(),
  identifiers_inline: z.boolean().optional(),
  header_note_fr: optionalText.nullable(),
  header_note_en: optionalText.nullable(),
  footer_note_fr: optionalText.nullable(),
  footer_note_en: optionalText.nullable(),
  legal_mentions_fr: optionalText.nullable(),
  legal_mentions_en: optionalText.nullable(),
  brand_color: hexColor.nullable(),
  accent_color: hexColor.nullable(),
  logo_position: z.enum(["LEFT", "CENTER", "RIGHT"]).optional(),
  paper_size: z.enum(["A4", "LETTER"]).optional(),
  header_height_mm: blankToUndefined(
    amount.refine((n) => n >= 10 && n <= 120, "Enter 10-120 mm."),
  ).nullable(),
  footer_height_mm: blankToUndefined(
    amount.refine((n) => n >= 10 && n <= 120, "Enter 10-120 mm."),
  ).nullable(),
  /*
   * The mark's printed height (12760). Bounded at 4-60mm: below 4 a logo is an
   * unreadable smudge and above 60 it is most of an A4 header, and this number
   * feeds the one-page fit model as FIXED height — an unbounded value there
   * pushes an instrument sheet onto a second page without anything on screen
   * saying why.
   */
  logo_height_mm: blankToUndefined(
    amount.refine((n) => n >= 4 && n <= 60, "Enter 4-60 mm."),
  ).nullable(),
  /*
   * The block arrangement the editor drags (12760).
   *
   * Validated STRUCTURALLY, not just "is an object": these values are
   * interpolated into a stylesheet that themes every document the tenant
   * prints, and the row is tenant-writable. `size` in particular reaches a
   * `font-size: calc(Npt * var(--k))`. Unknown keys are stripped rather than
   * stored, so a future block property cannot be smuggled in ahead of the
   * renderer that understands it.
   */
  layout: z
    .object({
      version: z.number().int().min(1).max(9).optional(),
      header: z.array(letterheadPlacement).max(60).optional(),
      footer: z.array(letterheadPlacement).max(60).optional(),
    })
    .strict()
    .nullable()
    .optional(),
  remittance_account_id: blankToUndefined(
    z.string().guid("Must be a valid treasury account id."),
  ).nullable(),
});

// ── Working calendar (0650) ────────────────────────────────────────────────
// The hours the milestone engine schedules in. Shared so the entity's calendar
// form and the API validate the same object — a day whose close is not after
// its open, or a calendar with no open day at all, would make every due date
// this entity computes either wrong or unreachable.
const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Use HH:MM, e.g. 07:30.");

exports.workingCalendarDay = z
  .object({
    weekday: z.number().int().min(0).max(6),
    opens_at: hhmm,
    closes_at: hhmm,
  })
  .refine((d) => d.closes_at > d.opens_at, {
    message: "Closing time must be after opening time.",
    path: ["closes_at"],
  });

exports.workingCalendarHoliday = z.object({
  holiday_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
  // Fixed feasts recur on month/day; movable ones (Easter, Eid) carry a real
  // year and must be confirmed each year.
  is_recurring: z.boolean().optional(),
  name_fr: z.string().min(1, "Name the day."),
  name_en: optionalText.nullable(),
  is_system: z.boolean().optional(),
});

exports.workingCalendarSave = z.object({
  timezone: optionalTimezone,
  name: optionalText.nullable(),
  days: z
    .array(exports.workingCalendarDay)
    .min(1, "A calendar needs at least one open day.")
    .max(7),
  holidays: z.array(exports.workingCalendarHoliday).max(200).optional(),
});

// ── Entity-level actions ───────────────────────────────────────────────────
exports.setStatus = z.object({
  status: z.enum(LIFECYCLE_STATES),
  reason: optionalText,
});

exports.setStructure = z.object({
  parent_entity_id: blankToUndefined(
    z.string().guid("Must be a valid entity id."),
  )
    .nullable()
    .optional(),
  relationship_type: blankToUndefined(z.enum(RELATIONSHIP_TYPES))
    .nullable()
    .optional(),
  ownership_percent: optionalPercent.nullable().optional(),
  consolidates: z.boolean().optional(),
  is_group_parent: z.boolean().optional(),
});

/**
 * The entity's operation-reference prefix — `SL` in `SL7Z3K9QW2M4XBSM`.
 *
 * DELIBERATELY NOT IN `masterShape`. Every other column there is a fact about
 * the company that its administrator may correct at will; this one is an
 * identifier that goes out to clients on documents and then belongs to the
 * past. It is generated from the entity's name when the entity is created, and
 * it may only be changed while no operation file has used it — a rule the
 * generic PATCH has no way to express. Hence its own endpoint
 * (`POST /entities/:id/ops-reference-prefix`), its own audit action, and its
 * own schema here.
 *
 * Uppercased on the way in: the database CHECK is `^[A-Z0-9]{2}$`, and a
 * lowercase entry is a typo rather than a different intention.
 *
 * Distinct from `doc_prefix`, which leads INVOICE numbers and is free text.
 */
exports.opsReferencePrefix = z.object({
  ops_reference_prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2}$/, "Two characters, letters A to Z or digits 0 to 9, for example SL."),
});

/*
 * ── Tax obligation generator (PR-05, audit CE-16) ──────────────────────────
 *
 * These are the shapes for the three write endpoints on the generated
 * obligation calendar. They live here rather than in the API validator for the
 * reason the rest of this file does — one definition, both halves of the app —
 * and because the horizon/backfill bounds below are the same numbers the
 * scheduler uses as its defaults, so a client cannot ask for a window the
 * generator would refuse.
 */

/** The statuses a PERSON may set. SUPERSEDED is written by the generator only. */
const TAX_OBLIGATION_MANUAL_STATUSES = ["PENDING", "DONE", "WAIVED"];

/**
 * A run of the generator for one entity.
 *
 * Both knobs are optional and both are bounded: an unbounded `horizon` would
 * let a caller ask for four hundred years of obligations in one request, and
 * an unbounded `backfill` would let one call mark a decade of never-filed
 * periods LATE at once — which is not a generation, it is a demolition.
 */
exports.taxObligationGenerate = z.object({
  horizon: blankToUndefined(
    z.number().int("Whole periods only.").min(0).max(24, "Generate at most 24 periods ahead."),
  )
    .optional(),
  backfill: blankToUndefined(
    z.number().int("Whole periods only.").min(0).max(12, "Backfill at most 12 periods."),
  )
    .optional(),
});

/**
 * Waive, complete or reopen one obligation.
 *
 * `reason` is optional in the shape and REQUIRED for a waiver by the service —
 * the rule is "a waiver needs a reason", not "this endpoint always needs one",
 * and a refine that fired on DONE would ask someone to justify ticking a
 * filing as filed.
 */
exports.taxObligationStatus = z.object({
  status: z.enum(TAX_OBLIGATION_MANUAL_STATUSES),
  reason: blankToUndefined(z.string().trim().min(3, "Give a reason.").max(500)).nullable().optional(),
});

/**
 * Assign the person who files it.
 *
 * Nullable and not optional: sending `responsible_user_id: null` means "take
 * the assignment off", which is a real action and must not be indistinguishable
 * from a body that forgot the field.
 */
exports.taxObligationAssign = z.object({
  responsible_user_id: nullableId("Must be a valid user id."),
});

// ── AI-facing envelopes ────────────────────────────────────────────────────
// The assistant calls a tool with a flat payload and no route parameter, so the
// entity id travels in the body. Composed here rather than in the API validator
// so the envelope is defined once alongside the schemas it wraps.
// An intersection rather than `.extend()`: masterUpdate and setStatus carry
// `.refine()` cross-field rules, which makes them ZodEffects — those have no
// `.shape` to extend, and reaching for the inner object would drop the refine.
const entityIdField = {
  entity_id: z.string().guid("Must be a valid entity id."),
};
const withEntityId = (schema) => z.object(entityIdField).and(schema);

exports.aiUpdate = withEntityId(exports.masterUpdate);
exports.aiSetActive = z.object({ ...entityIdField, active: z.boolean() });
exports.aiSetStatus = withEntityId(exports.setStatus);
exports.aiCapTable = z.object({ ...entityIdField, as_of: optionalDate });
// Re-parenting was the one entity mutation with a route, a shared schema and a
// UI but no tool, so the assistant could describe a group structure it had no
// way to correct. `setStructure` carries no `.refine()`, so this could have been
// `.extend()` — the intersection is used anyway to keep all four envelopes the
// same shape, and so adding a cross-field rule to setStructure later does not
// silently drop it here.
exports.aiSetStructure = withEntityId(exports.setStructure);

/**
 * The writable keys of each nested collection, by route segment.
 *
 * Exported for the same reason `masterShapeKeys` is: `client/scripts/check-schemas.mjs`
 * diffs them against the controls the dossier actually renders. Being importable
 * by both sides is not the same as being reachable by a person — this module
 * shipped with `vault_id`, `jurisdiction_id`, `holder_entity_id`, `role_tags`
 * and a dozen others accepted by the API, displayed by the dossier, and settable
 * by nobody. `vault_id` was the sharpest: the service advances a document's
 * `scan_status` from PENDING only when it is set, so no entity document could
 * ever be recorded as scanned.
 *
 * Keyed by URL segment (`tax-registrations`, not `taxRegistrations`) so the
 * gate's failure message names a route a reader can go and look at.
 */
exports.nestedShapeKeys = {
  people: Object.keys(personShape),
  contacts: Object.keys(contactShape),
  addresses: Object.keys(addressShape),
  registrations: Object.keys(registrationShape),
  establishments: Object.keys(establishmentShape),
  documents: Object.keys(documentShape),
  "tax-registrations": Object.keys(taxRegistrationShape),
};

/**
 * One tenant-authored letterhead line (12760).
 *
 * The text may carry `{{entity.*}}` / `{{doc.*}}` tokens, resolved at render —
 * which is what keeps the sentence the tenant's and the FACT ours. Tokens are
 * NOT validated against the catalogue here: an unknown one resolves to empty at
 * render (never to itself), and rejecting the save would mean a tenant cannot
 * type a line and fix the token afterwards.
 *
 * `text_fr` and `text_en` are both optional and at least one must be present —
 * a line with no text in either language prints nothing and is indistinguishable
 * from a mistake. The table carries the same CHECK, so neither side can be the
 * only one enforcing it.
 */
exports.letterheadLineSave = z
  .object({
    zone: z.enum(["header", "footer"]).optional(),
    text_fr: optionalText.nullable(),
    text_en: optionalText.nullable(),
    sort_order: z.number().int().min(0).max(999).optional(),
    is_active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (v) =>
      // On an UPDATE the caller may send only `is_active` or `sort_order`, so
      // "no text at all" is only an error when the patch is trying to set text.
      (v.text_fr === undefined && v.text_en === undefined) ||
      Boolean((v.text_fr || "").trim() || (v.text_en || "").trim()),
    {
      message: "A line needs text in at least one language.",
      path: ["text_fr"],
    },
  );

/** The letterhead designer's writable columns. `letterheadUpdate` carries no
 *  `.refine()`, so it is a plain ZodObject and its shape is readable directly. */
exports.letterheadKeys = Object.keys(exports.letterheadUpdate.shape);

exports.PERSON_ROLES = PERSON_ROLES;
exports.HOLDER_TYPES = HOLDER_TYPES;
exports.ADDRESS_TYPES = ADDRESS_TYPES;
exports.ESTABLISHMENT_KINDS = ESTABLISHMENT_KINDS;
exports.RELATIONSHIP_TYPES = RELATIONSHIP_TYPES;
exports.LIFECYCLE_STATES = LIFECYCLE_STATES;
exports.LIFECYCLE_TRANSITIONS = LIFECYCLE_TRANSITIONS;
exports.LIFECYCLE_LABELS = LIFECYCLE_LABELS;
exports.LIFECYCLE_REASON_REQUIRED = LIFECYCLE_REASON_REQUIRED;
exports.ACCOUNTING_FRAMEWORKS = ACCOUNTING_FRAMEWORKS;
exports.CONTACT_ROLE_TAGS = CONTACT_ROLE_TAGS;
exports.TAX_KINDS = TAX_KINDS;
exports.FILING_FREQUENCIES = FILING_FREQUENCIES;
exports.TAX_REGIMES = TAX_REGIMES;
exports.TAX_OBLIGATION_MANUAL_STATUSES = TAX_OBLIGATION_MANUAL_STATUSES;
