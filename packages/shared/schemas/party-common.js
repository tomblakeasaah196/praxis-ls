"use strict";
/**
 * Nested master-data resources shared by BOTH masters.
 *
 * A client and a supplier carry the identical shape of contact, address, bank
 * account, document, registration and beneficial owner — the two masters stay
 * separate rows (Hard Rule 1), but the body a form posts to
 * `/clients/:id/contacts` and `/suppliers/:id/contacts` is the same, so it is
 * defined once here. The parent id comes from the ROUTE, never the body, so none
 * of these carry `client_id`/`supplier_id`.
 *
 * Every field an operator can set is here; fields the SERVICE owns — verification
 * state, `verified_by`, `scan_status` transitions, `content_hash`, immutable
 * ledger — are deliberately absent, so a request cannot assert them (mass-
 * assignment is closed both by this schema and by the repo allow-list).
 *
 * Named `exports.x =`, not an object literal — the client bundles this and
 * cjs-module-lexer cannot see named exports through the latter. See index.js.
 */
const { z } = require("zod");
const {
  uuid,
  requiredText,
  optionalText,
  email,
  phone,
  countryCode,
  currency,
  optionalDate,
  optionalPercent,
  optionalTimezone,
  blankToUndefined,
} = require("./common");

const optionalCurrency = blankToUndefined(currency);
const roleTag = z.enum([
  "BILLING",
  "OPERATIONS",
  "CUSTOMS",
  "LEGAL",
  "EMERGENCY",
  "PORTAL_ADMIN",
  "ACCOUNTS_PAYABLE",
  "ACCOUNTS_RECEIVABLE",
]);
const addressType = z.enum([
  "REGISTERED",
  "BILLING",
  "DELIVERY",
  "PICKUP",
  "WAREHOUSE",
  "REMITTANCE",
  "NOTIFY",
]);

/** A partial made optional field-by-field — the PATCH shape of any create schema. */
const patchOf = (shape) => z.object(shape).partial();

/**
 * The PATCH shape with `null` accepted on the listed keys: CLEARING A FIELD IS
 * `null`, the same rule entity-common.js states for the entity's own nested
 * collections. `""` still means "not filled in" (blankToUndefined), so an edit
 * form that wants to empty a column sends `null` for it (client
 * `lib/clear-on-edit.ts`, `withClears`). Only columns that are NULLABLE in 0511
 * are listed; a NOT NULL one (a contact's name, role_tags) refuses a `null`
 * with a 422 naming the field instead of a 23502 from Postgres.
 *
 * Create shapes are left as they were: there is nothing to clear on a create,
 * and `primary_contact` / `primary_address` on the master create reuse them.
 */
const clearableOf = (shape, keys) =>
  patchOf({
    ...shape,
    ...Object.fromEntries(keys.map((k) => [k, shape[k].nullable()])),
  });

// ── Contact (2.8) ───────────────────────────────────────────────────────────
const contactShape = {
  name: requiredText("Contact name"),
  title: optionalText,
  email,
  phone,
  role_tags: z.array(roleTag).optional(),
  is_primary: z.boolean().optional(),
  language: blankToUndefined(
    z.string().trim().length(2, "Use a 2-letter language code.").toLowerCase(),
  ),
  timezone: optionalTimezone,
  portal_access: z.boolean().optional(),
  is_active: z.boolean().optional(),
};
exports.contactCreate = z.object(contactShape);
exports.contactUpdate = clearableOf(contactShape, [
  "title",
  "email",
  "phone",
  "language",
  "timezone",
]);

// ── Address (2.9) ───────────────────────────────────────────────────────────
const addressShape = {
  line1: optionalText,
  line2: optionalText,
  city: optionalText,
  region: optionalText,
  postal_code: optionalText,
  country_code: countryCode,
  type: blankToUndefined(addressType),
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
};
exports.addressCreate = z.object(addressShape);
exports.addressUpdate = clearableOf(addressShape, [
  "line1",
  "line2",
  "city",
  "region",
  "postal_code",
  "country_code",
  "type",
]);

// ── Bank / payment account (2.10) ───────────────────────────────────────────
// is_verified / verified_by / verified_at are set by the service on the
// maker-checker path, never taken from the body.
//
// A MASKED NUMBER IS NOT A NUMBER. Without finance visibility the API serves
// account_number / iban / swift_bic as `••••1234` (master/_shared/confidential
// maskAccount). An edit form prefilled from that row, saved unchanged, would
// write the mask over the real account and every later payment would go to
// "••••1234". The form leaves those boxes blank for a masked row; this is the
// guarantee for any other caller. No real identifier contains the mask glyph.
const MASK_GLYPH = "\u2022";
const bankIdentifier = blankToUndefined(
  z
    .string()
    .trim()
    .refine(
      (v) => !v.includes(MASK_GLYPH),
      "Type the full number: a hidden value cannot be saved.",
    ),
);
const bankShape = {
  beneficiary_name: optionalText,
  bank_name: optionalText,
  branch: optionalText,
  account_number: bankIdentifier,
  iban: bankIdentifier,
  swift_bic: bankIdentifier,
  routing_code: optionalText,
  currency: optionalCurrency,
  momo_network: optionalText,
  momo_number: phone,
  is_primary: z.boolean().optional(),
  is_active: z.boolean().optional(),
};
exports.bankCreate = z.object(bankShape);
exports.bankUpdate = clearableOf(bankShape, [
  "beneficiary_name",
  "bank_name",
  "branch",
  "account_number",
  "iban",
  "swift_bic",
  "routing_code",
  "currency",
  "momo_network",
  "momo_number",
]);

// ── Document (2.7) ──────────────────────────────────────────────────────────
// A document may be saved paper-only (physical_ref, no vault_id): the digital
// scan is a verification gate, not a creation gate (Hard Rule 9). scan_status /
// verification_status / verified_by transitions are service-owned.
const documentShape = {
  document_type_id: blankToUndefined(uuid),
  document_number: optionalText,
  issuing_authority: optionalText,
  issued_on: optionalDate,
  expires_on: optionalDate,
  vault_id: blankToUndefined(uuid),
  physical_ref: optionalText,
  // `scan_due_on` is intentionally not writable: the Documents form uploads the
  // scan inline now, so a "scan due" date is clutter. The column and the
  // compliance escalation that reads it stay; it is simply no longer settable.
};
exports.documentCreate = z.object(documentShape);
exports.documentUpdate = patchOf(documentShape);

// ── Registration / tax-legal ID (2.4) ───────────────────────────────────────
const registrationShape = {
  country_code: countryCode,
  kind: requiredText("Registration kind"),
  number: optionalText,
  issuing_authority: optionalText,
  issued_on: optionalDate,
  expires_on: optionalDate,
};
exports.registrationCreate = z.object(registrationShape);
exports.registrationUpdate = patchOf(registrationShape);

// ── Beneficial owner (2.11, AML) ────────────────────────────────────────────
const beneficialOwnerShape = {
  full_name: requiredText("Full legal name"),
  date_of_birth: optionalDate,
  nationality: countryCode,
  id_type: optionalText,
  id_number: optionalText,
  ownership_percent: optionalPercent,
  is_pep: z.boolean().optional(),
  notes: optionalText,
  vault_id: blankToUndefined(uuid),
};
exports.beneficialOwnerCreate = z.object(beneficialOwnerShape);
exports.beneficialOwnerUpdate = patchOf(beneficialOwnerShape);

// ── Manual hard block (Hard Rule 3) ─────────────────────────────────────────
// A human applies a HARD_BLOCK with a reason; the reason is mandatory precisely
// because this is the one block a rule can never issue.
exports.blockReason = z.object({ reason: requiredText("A block reason") });
// A decision on a pending master-data change from its record's Pending Approval
// card (D1). A rejection says why; the approval engine refuses one without.
exports.changeDecision = z.object({
  note: z.string().trim().max(2000).optional(),
  ceo_override: z.boolean().optional(),
});

// ── Dedupe check (PR3-C §5.1) ───────────────────────────────────────────────
// The candidate a create form / 360 asks about. All optional — the more it
// carries, the better the match. `bank_last4` is compared server-side only and
// never returned. `exclude_id` drops the record itself when checking on edit.
//
// `email` is text here, not an address to judge: the forms ask while the person
// is still typing, and a half-written one ("ap@tot") refused the whole question,
// the match by name included (fault 17f5c385). It is only ever compared, so an
// unfinished address matches nobody. Saving a party still validates it.
exports.dedupeCheck = z.object({
  name: optionalText,
  legal_name: optionalText,
  email: optionalText,
  phone,
  registrations: z
    .array(z.object({ kind: optionalText, number: optionalText }))
    .optional(),
  bank_last4: z.array(z.string()).optional(),
  exclude_id: blankToUndefined(uuid),
});

// ── Governed merge (PR3-C §5.2) ─────────────────────────────────────────────
// Fold the LOSER into the SURVIVOR. Same kind only (a client never merges into a
// supplier — that is the conversion bridge). Both ids are required and must
// differ; the service enforces the "different record" rule with a clearer error.
exports.mergeRequest = z.object({ survivor_id: uuid, loser_id: uuid });

// ── Copy-from-origin (PR3-C §6) ─────────────────────────────────────────────
// On a converted party, explicitly clone chosen sections from its linked origin
// (never automatic — Hard Rule 2). At least one section.
const cloneSection = z.enum(["banks", "contacts", "addresses"]);
exports.cloneFromOrigin = z.object({
  sections: z.array(cloneSection).min(1, "Choose at least one section to copy"),
});
exports.CLONE_SECTIONS = cloneSection.options;

// The enum vocabularies, exported so a picker and the API agree on the option
// lists without re-typing them.
exports.ROLE_TAGS = roleTag.options;
exports.ADDRESS_TYPES = addressType.options;

// ── Bulk import (D7, 14/12/2026) ────────────────────────────────────────────
// The filled template, as the base64 data URL every importer uploads, and the
// reviewer's choices on commit: a sheet row number → the id of the record on
// file that row is, "new" (create it whatever it resembles) or "skip". Shared
// so the import screen builds exactly the body the API accepts.
exports.importUpload = z.object({
  file: z.string().min(1),
  filename: z.string().max(260).optional(),
});
exports.IMPORT_DECISIONS = ["new", "skip"];
exports.importCommit = exports.importUpload.extend({
  decisions: z
    .record(z.string().regex(/^\d{1,5}$/), z.union([uuid, z.enum(["new", "skip"])]))
    .refine((d) => Object.keys(d).length <= 5000, "Too many decisions")
    .optional(),
});
