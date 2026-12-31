"use strict";
/**
 * Client master payloads.
 *
 * The consumer of this schema is `src/modules/master/client_master/
 * client_master.validator.js` (an adapter, not the owner) and — for PR 2 — the
 * client's create/edit form. One definition, both sides.
 *
 * SHAPE ONLY. This is a pure shape schema (types + `""`→undefined
 * normalisation); it does NOT decide which fields are mandatory. That is
 * per-tenant policy and lives in `party_field_config`, applied on top of this by
 * `party-config.js` at the API boundary (spec §5.2). The only field this schema
 * hard-requires is `name`, because a nameless client is not a client on any
 * tenant.
 *
 * WHAT IS NOT HERE, deliberately. `verification_status`, `compliance_state`,
 * `avl_status`, `coa_aux_account`, `hard_block*`, `screened_*` are owned by the
 * service and its gated endpoints — a client must not be able to PATCH itself to
 * VERIFIED and walk past the digital-scan gate (Hard Rule 9). `registration_status`
 * IS accepted on update because moving to ACTIVE is what triggers aux-account
 * allocation, and that transition is what the service guards.
 *
 * The blank-normalisation helpers now live in `common.js` so this schema and the
 * supplier one share them; see the note there on the `optional().or("")` pattern
 * this replaced.
 */
const { z } = require("zod");
const {
  uuid,
  requiredText,
  amount,
  blankToUndefined,
  optionalText,
  email,
  countryCode,
  optionalDate,
} = require("./common");
const partyCommon = require("./party-common");

/**
 * Whole days. `z.number().int()` rejects `30.5`, but a form sends a STRING, so
 * this coerces first — and rejects a fractional value rather than silently
 * flooring it, because "45.5 day terms" is a typo, not an instruction.
 */
const wholeDays = blankToUndefined(
  z
    .union([z.number(), z.string()])
    .transform((v) => (typeof v === "number" ? v : Number(v)))
    .refine(
      (n) => Number.isInteger(n) && n >= 0,
      "Enter a whole number of days.",
    ),
);

const nonNegativeAmount = blankToUndefined(
  amount.refine((n) => n >= 0, "Cannot be negative."),
);
const percent = blankToUndefined(
  amount.refine(
    (n) => n >= 0 && n <= 100,
    "Enter a percentage between 0 and 100.",
  ),
);
const language = blankToUndefined(
  z.string().trim().length(2, "Use a 2-letter language code.").toLowerCase(),
);
const registrationStatus = z.enum([
  "DRAFT",
  "PENDING_REVIEW",
  "ACTIVE",
  "SUSPENDED",
  "DEACTIVATED",
  "ARCHIVED",
]);

const base = {
  entity_id: blankToUndefined(uuid),
  name: requiredText("Client name"),
  legal_name: optionalText,
  trading_name: optionalText,
  client_type_id: blankToUndefined(uuid),
  niu: optionalText,
  // "No NIU" (live QA 08/12/2026): the client has no taxpayer number, and
  // saying so answers the tenant's NIU requirement. The service drops any NIU
  // sent alongside it, and clears it when a real NIU arrives.
  no_niu: z.boolean().optional(),
  rccm: optionalText,
  email,
  // Review #26 — company-level phone (13900). Shape only, like everything here:
  // whether it is MANDATORY is per-tenant policy in party_field_config, where
  // 13900 seeds it required. E.164 preferred but not forced — a legacy row
  // carries what it carries, and refusing to save an edit over an old number
  // format would lock the record.
  phone: optionalText,
  // 0480 — the bill-to address. Required on an OHADA-compliant invoice.
  address: optionalText,
  city: optionalText,
  country_code: countryCode,
  industry: optionalText,
  website: optionalText,
  notes: optionalText,
  risk_tier: optionalText,
  tax_residency_country: countryCode,
  default_currency: blankToUndefined(
    z.string().trim().length(3, "Use a 3-letter currency code.").toUpperCase(),
  ),
  default_language: language,
  // The language papers, signing links and emails to this client are in (10766).
  // Empty means nobody chose, and then it is English.
  preferred_language: blankToUndefined(z.enum(["en", "fr"])),
  preferred_channel: optionalText,
  relationship_manager_user_id: blankToUndefined(uuid),
  // "Also notify" (tenant review 29 Sep 2026, D7): extra people told about
  // this client beside its account manager and the CEO-role users. Logins,
  // picked at creation; the service writes them through account_manager
  // .setAlsoNotify like the dedicated endpoint, so every door is audited.
  also_notify_user_ids: z.array(uuid).max(25, "Pick at most 25 people.").optional(),
  payment_terms_days: wholeDays,
  credit_limit: nonNegativeAmount,
  credit_insured: z.boolean().optional(),
  credit_insurance_ref: optionalText,
  credit_insurance_expires_on: optionalDate,
  guarantee_amount: nonNegativeAmount,
  deposit_amount: nonNegativeAmount,
  advance_required: z.boolean().optional(),
  advance_required_percent: percent,
  kyc_docs: z.array(z.any()).optional(),
  is_withholding_agent: z.boolean().optional(),
  // Country-first form blocks (PR3-B §2). The service pulls these OUT of the
  // flat payload and writes them as their own rows in the same transaction:
  // `registrations` → party_registration (+ OHADA NIU/RCCM mirrored onto the
  // master), `primary_contact` → client_contact, `primary_address` →
  // client_address. Optional so the plain flat create still works.
  registrations: z.array(partyCommon.registrationCreate).optional(),
  primary_contact: partyCommon.contactCreate.optional(),
  primary_address: partyCommon.addressCreate.optional(),
};

/**
 * The fields an edit may CLEAR, by sending `null`.
 *
 * `""` still means "not filled in" (undefined, so a PATCH leaves the column
 * alone); `null` means "empty it". The edit form sends `null` for a box the
 * operator emptied on a record that held a value, which an absent key could
 * never say: a deleted email or NIU came straight back on the next open. Only
 * the nullable columns the forms can empty are listed; `name` never is.
 */
const CLEARABLE = [
  "entity_id",
  "trading_name",
  "niu",
  "rccm",
  "email",
  "payment_terms_days",
  "credit_limit",
  // D6: the form's Category, Industry, Website and Currency can be emptied.
  "client_type_id",
  "industry",
  "website",
  "default_currency",
  "preferred_language",
];
const clearable = Object.fromEntries(CLEARABLE.map((k) => [k, base[k].nullable()]));

const create = z.object(base);
const update = z.object({
  ...base,
  ...clearable,
  name: requiredText("Client name").optional(),
  is_active: z.boolean().optional(),
  registration_status: registrationStatus.optional(),
});
// AI-facing: client_id in the payload → list_clients picker.
const aiUpdate = update.extend({ client_id: uuid });
// Approve-gated public-reference consent. Shared because client controls that
// surface and API acceptance must never drift from the three UI choices.
const consent = z.object({
  consent: z.enum(["NOT_ASKED", "ANONYMISED_ONLY", "NAMED"]),
});

/**
 * The client's account manager (PR 3, 14200) — a LOGIN, chosen through the
 * employee picker (which offers only people who have one), or null to clear
 * it. Its own endpoint rather than a field of `update`, because the people who
 * assign account managers answer the Client inbox (MOD-64C) and need not hold
 * the client master's edit right. The service checks the login is ACTIVE —
 * a shape cannot. `create` and `update` still accept
 * `relationship_manager_user_id`, and the client service hands it to the same
 * account-manager service, so every door applies the same check, audit and
 * notice.
 */
const accountManager = z.object({ user_id: uuid.nullable() }).strict();
// AI-facing: the client by id, and the login (null clears).
const aiAccountManager = accountManager.extend({ client_id: uuid });

/**
 * "Also notify" (D7) — the whole list of extra people told about a client,
 * replacing what was there. Logins; an empty list clears it. Its own endpoint
 * for the same reason the account manager has one: the people who decide who
 * is told answer the Client inbox (MOD-64C), not the client master.
 */
const alsoNotify = z
  .object({ user_ids: z.array(uuid).max(25, "Pick at most 25 people.") })
  .strict();
const aiAlsoNotify = alsoNotify.extend({ client_id: uuid });

// Named `exports.x =` assignments, NOT `module.exports = { x }` — see index.js.
exports.create = create;
exports.update = update;
exports.aiUpdate = aiUpdate;
exports.consent = consent;
exports.accountManager = accountManager;
exports.aiAccountManager = aiAccountManager;
exports.alsoNotify = alsoNotify;
exports.aiAlsoNotify = aiAlsoNotify;
