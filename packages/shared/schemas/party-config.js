"use strict";
/**
 * Configurable field-requirements — the runtime half of spec §5.
 *
 * The Zod schemas (client-master.js / supplier-master.js) answer "is this a
 * well-SHAPED client payload". They deliberately do NOT answer "did this tenant
 * require an NIU", because that is policy, not shape, and it changes per tenant
 * from Settings → Master Data. `party_field_config` holds that policy; this
 * module applies it, on the SERVER (the API is the enforcement point) and — for
 * PR 2 — on the form, from one definition so the two cannot disagree
 * (acceptance gate 7).
 *
 * Pure: it takes the tenant's config rows and a parsed payload and returns what
 * is missing. The API loads the rows (master_config.repo) and calls
 * `checkRequired`; if the tenant has no rows at all it falls back to
 * `DEFAULTS`, which mirrors the seed in 0511 so a fresh tenant with no setup
 * still validates.
 */

/**
 * Seeded defaults — the SAME set 0511 writes into party_field_config. Kept here
 * as the fallback for a tenant whose config table is somehow empty, and as the
 * source PR 2's form reads when the API has not answered yet. `[applies_to,
 * field_key, field_group, is_required, required_for_activation?]`; everything
 * unlisted defaults to visible + optional + not-an-activation-requirement.
 *
 * `is_required` is enforced when the record is CREATED. `required_for_activation`
 * (14030) is enforced when the party is ACTIVATED — the fifth element is
 * optional so the two policies stay readable side by side, and every seeded row
 * leaves it false: activation requirements are opt-in per tenant (only `name`
 * is required out of the box, via `is_required`, and it can never be blank).
 */
const DEFAULT_ROWS = [
  ["CLIENT", "name", "IDENTITY", true],
  ["CLIENT", "legal_name", "IDENTITY", false],
  ["CLIENT", "trading_name", "IDENTITY", false],
  ["CLIENT", "client_type_id", "IDENTITY", false],
  ["CLIENT", "industry", "IDENTITY", false],
  ["CLIENT", "website", "IDENTITY", false],
  ["CLIENT", "niu", "IDENTITY", false],
  ["CLIENT", "rccm", "IDENTITY", false],
  ["CLIENT", "tax_residency_country", "COMPLIANCE", false],
  ["CLIENT", "risk_tier", "COMPLIANCE", false],
  ["CLIENT", "registrations", "COMPLIANCE", false],
  ["CLIENT", "beneficial_owners", "COMPLIANCE", false],
  ["CLIENT", "documents", "COMPLIANCE", false],
  // Review #26 (13900): a client the company cannot phone is not a client
  // anyone can serve. Required by default; a tenant that disagrees toggles it
  // off in Settings → Master Data like any other rule.
  ["CLIENT", "phone", "CONTACT", true],
  ["CLIENT", "contacts.billing", "CONTACT", false],
  ["CLIENT", "addresses.registered", "ADDRESS", false],
  ["CLIENT", "bank_accounts", "BANK", false],
  ["CLIENT", "credit_limit", "ACCOUNTING", false],
  ["CLIENT", "payment_terms_days", "ACCOUNTING", false],
  ["CLIENT", "is_withholding_agent", "ACCOUNTING", false],
  ["CLIENT", "default_currency", "ACCOUNTING", false],
  ["CLIENT", "relationship_manager_user_id", "IDENTITY", false],
  ["SUPPLIER", "name", "IDENTITY", true],
  ["SUPPLIER", "legal_name", "IDENTITY", false],
  ["SUPPLIER", "trading_name", "IDENTITY", false],
  ["SUPPLIER", "supplier_type_id", "IDENTITY", false],
  ["SUPPLIER", "industry", "IDENTITY", false],
  ["SUPPLIER", "website", "IDENTITY", false],
  ["SUPPLIER", "niu", "IDENTITY", false],
  ["SUPPLIER", "rccm", "IDENTITY", false],
  ["SUPPLIER", "tax_residency_country", "COMPLIANCE", false],
  ["SUPPLIER", "is_non_resident", "COMPLIANCE", false],
  ["SUPPLIER", "registrations", "COMPLIANCE", false],
  ["SUPPLIER", "beneficial_owners", "COMPLIANCE", false],
  ["SUPPLIER", "documents", "COMPLIANCE", false],
  ["SUPPLIER", "contacts.operations", "CONTACT", false],
  ["SUPPLIER", "addresses.registered", "ADDRESS", false],
  ["SUPPLIER", "bank_accounts", "BANK", false],
  ["SUPPLIER", "payment_method", "ACCOUNTING", false],
  ["SUPPLIER", "payment_terms_days", "ACCOUNTING", false],
  ["SUPPLIER", "withholding_rate", "ACCOUNTING", false],
  ["SUPPLIER", "default_currency", "ACCOUNTING", false],
  ["SUPPLIER", "avl_status", "COMPLIANCE", false],
];

/**
 * The fields the New Client and New Supplier forms fill (owner decision D6,
 * 14/12/2026). Settings · Required fields offers "Required" only for these,
 * and only these are demanded when a record is created: a field the form has no
 * box for cannot be required of it. Everything else (documents, bank accounts,
 * owners) is added on the 360 and may still be required to ACTIVATE.
 */
const FORM_FIELDS = {
  CLIENT: [
    "name", "legal_name", "trading_name", "client_type_id", "industry", "website",
    "niu", "rccm", "phone", "contacts.billing", "addresses.registered",
    "credit_limit", "payment_terms_days", "is_withholding_agent", "default_currency",
    "relationship_manager_user_id",
  ],
  SUPPLIER: [
    "name", "legal_name", "trading_name", "supplier_type_id", "industry", "website",
    "niu", "rccm", "is_non_resident", "contacts.operations", "addresses.registered",
    "payment_method", "withholding_rate", "default_currency",
  ],
};

function isFormField(appliesTo, key) {
  const list = FORM_FIELDS[String(appliesTo || "").toUpperCase()];
  return !!list && list.includes(key);
}

/**
 * What a person calls each key (audit ST-02, F-05): the settings rows, the
 * activation checklist and a refusal name the field as the form does, never
 * "contacts.billing". Title Case: these are field names (chrome).
 */
const FIELD_LABELS = {
  name: "Name",
  legal_name: "Legal Name",
  trading_name: "Trading Name",
  client_type_id: "Category",
  supplier_type_id: "Supplier Type",
  industry: "Industry",
  website: "Website",
  niu: "NIU",
  rccm: "RCCM",
  phone: "Phone",
  tax_residency_country: "Tax Residency",
  risk_tier: "Risk Tier",
  registrations: "Tax and Legal Registrations",
  beneficial_owners: "Beneficial Owners",
  documents: "Documents",
  "contacts.billing": "Billing Contact",
  "contacts.operations": "Operations Contact",
  "addresses.registered": "Registered Address",
  bank_accounts: "Bank Accounts",
  credit_limit: "Credit Limit",
  payment_terms_days: "Payment Terms",
  is_withholding_agent: "Withholding Agent",
  default_currency: "Currency",
  relationship_manager_user_id: "Account Manager",
  is_non_resident: "Non-Resident",
  payment_method: "Payment Method",
  withholding_rate: "Withholding Rate",
  avl_status: "Approved Vendor Status",
};

/** The same names in French, as the client dictionary has them: an email is
 *  written on the server, in the language of the person it goes to. */
const FIELD_LABELS_FR = {
  Name: "Nom",
  "Legal Name": "Raison sociale",
  "Trading Name": "Nom commercial",
  Category: "Catégorie",
  "Supplier Type": "Type de fournisseur",
  Industry: "Secteur d'activité",
  Website: "Site web",
  Phone: "Téléphone",
  "Tax Residency": "Résidence fiscale",
  "Risk Tier": "Niveau de risque",
  "Tax and Legal Registrations": "Immatriculations fiscales et juridiques",
  "Beneficial Owners": "Bénéficiaires effectifs",
  "Billing Contact": "Contact de facturation",
  "Operations Contact": "Contact opérationnel",
  "Registered Address": "Adresse du siège",
  "Bank Accounts": "Comptes bancaires",
  "Credit Limit": "Plafond de crédit",
  "Payment Terms": "Délai de paiement",
  "Withholding Agent": "Agent de retenue",
  Currency: "Devise",
  "Account Manager": "Chargé de clientèle",
  "Non-Resident": "Non-résident",
  "Payment Method": "Mode de paiement",
  "Withholding Rate": "Taux de retenue",
  "Approved Vendor Status": "Statut de fournisseur agréé",
};

/** `[English, French]` for a label as `labelFor` gives it. A tenant's own word is
 *  the same in both. */
function labelPair(label) {
  return [label, FIELD_LABELS_FR[label] || label];
}

/** A key's label: the tenant's override, the known label, or the key made readable. */
function labelFor(key, override) {
  if (override && String(override).trim()) return String(override).trim();
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return String(key || "")
    .split(/[._]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** The stable order groups render in on the settings page. */
const GROUP_ORDER = [
  "IDENTITY",
  "CONTACT",
  "ADDRESS",
  "BANK",
  "ACCOUNTING",
  "COMPLIANCE",
];

/** The seeded defaults for one side, as config-row objects. */
function defaultsFor(appliesTo) {
  const want = String(appliesTo || "").toUpperCase();
  return DEFAULT_ROWS.filter(([a]) => a === want).map(
    ([applies_to, field_key, field_group, is_required, required_for_activation], i) => ({
      applies_to,
      field_key,
      field_group,
      is_required,
      required_for_activation: required_for_activation === true,
      is_visible: true,
      is_custom: false,
      sort_order: (i + 1) * 10,
      label_override: null,
    }),
  );
}

/**
 * The effective config for a side: the tenant's stored rows, or the seeded
 * defaults when it has none. The DB is authoritative once seeded (0511 seeds it
 * on provision), so this only falls back on a genuinely empty table.
 */
function effectiveConfig(appliesTo, dbRows) {
  return dbRows && dbRows.length ? dbRows : defaultsFor(appliesTo);
}

const isBlank = (v) => {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
};

/**
 * Resolve a config `field_key` against a payload. Scalar keys map to their
 * column (`name`, `niu`, `credit_limit`); structural keys map to the nested
 * collection the create payload may carry (`bank_accounts`, `contacts.billing`,
 * `registrations`, …) so a tenant that marks "at least one bank account
 * required" is enforced against whatever the create modal submitted.
 */
function resolveValue(data, key) {
  if (Object.prototype.hasOwnProperty.call(data, key) && !isBlank(data[key])) return data[key];
  // The New Client / New Supplier forms send ONE primary contact and address,
  // and the tax IDs as `registrations` rows (audit F-05): each answers its key.
  if (key.startsWith("contacts")) return !isBlank(data.contacts) ? data.contacts : data.primary_contact;
  if (key.startsWith("addresses")) return !isBlank(data.addresses) ? data.addresses : data.primary_address;
  if (key === "niu" || key === "rccm") {
    const want = key.toUpperCase();
    const hit = (Array.isArray(data.registrations) ? data.registrations : [])
      .find((r) => r && String(r.kind || "").toUpperCase() === want && !isBlank(r.number));
    return hit ? hit.number : data[key];
  }
  if (key === "payment_method") return !isBlank(data.payment_method) ? data.payment_method : data.payment_methods;
  if (key === "bank_accounts")
    return data.bank_accounts !== undefined ? data.bank_accounts : data.banks;
  if (key === "registrations") return data.registrations;
  if (key === "documents") return data.documents;
  if (key === "beneficial_owners") {
    return data.beneficial_owners !== undefined
      ? data.beneficial_owners
      : data.beneficialOwners;
  }
  return data[key];
}

/**
 * Which fields carrying `flag` the payload has not filled in. `is_required` and
 * `required_for_activation` are two different questions asked of the same rows,
 * so they share one walk rather than two that can drift:
 *
 *   is_required             → required to CREATE the record.
 *   required_for_activation → required to ACTIVATE it (14030).
 */
function checkFlagged(data, config, flag) {
  const rows = config && config.length ? config : [];
  const missing = [];
  for (const c of rows) {
    if (!c[flag]) continue;
    // A declared "No NIU" answers the NIU requirement: the party has none, and
    // the record says so rather than leaving the box looking forgotten.
    if (c.field_key === "niu" && data && data.no_niu === true) continue;
    if (isBlank(resolveValue(data || {}, c.field_key)))
      missing.push(c.field_key);
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Which required, visible fields the payload has not filled in.
 *
 * @param {object} data   the parsed payload (post-Zod)
 * @param {Array}  config the effective config rows for this side
 * @returns {{ok: boolean, missing: string[]}}
 */
function checkRequired(data, config) {
  // Only what the New form fills can be demanded when the record is created
  // (D6): a required "documents" or "bank_accounts" made New impossible (F-05).
  const rows = (config || []).filter((c) => !c.applies_to || isFormField(c.applies_to, c.field_key));
  return checkFlagged(data, rows, "is_required");
}

/**
 * Which ACTIVATION fields (14030) the party does not yet carry. Same rows, same
 * nesting rules, different flag — the act of activating a party is where a
 * tenant's `required_for_activation` policy is enforced.
 *
 * @param {object} data   the party's data (a payload, or a stored row hydrated
 *                        with its child collections by the caller)
 * @param {Array}  config the effective config rows for this side
 * @returns {{ok: boolean, missing: string[]}}
 */
function checkActivationRequired(data, config) {
  return checkFlagged(data, config, "required_for_activation");
}

// Named `exports.x =` assignments, NOT `module.exports = { x }` — see index.js.
exports.DEFAULT_ROWS = DEFAULT_ROWS;
exports.GROUP_ORDER = GROUP_ORDER;
exports.defaultsFor = defaultsFor;
exports.effectiveConfig = effectiveConfig;
exports.checkRequired = checkRequired;
exports.checkActivationRequired = checkActivationRequired;
exports.FORM_FIELDS = FORM_FIELDS;
exports.FIELD_LABELS = FIELD_LABELS;
exports.isFormField = isFormField;
exports.labelFor = labelFor;
exports.labelPair = labelPair;
