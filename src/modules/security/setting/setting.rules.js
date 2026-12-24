/**
 * Settings hub (MOD-70) — pure validation. Settings are keyed by (section, key)
 * with a jsonb value. Known sections are advisory (arbitrary sections allowed for
 * forward-compat), but a value must always be a JSON object, and a few sections
 * get a light shape check so a bad numbering scheme / cap can't be saved.
 */
"use strict";
const { AppError } = require("../../../utils/errors");

const KNOWN_SECTIONS = [
  "appearance", "legal", "finance", "comms", "email", "fx", "workflow",
  "numbering", "commercial", "procurement", "security", "ai", "hr", "sales",
  // Pixie-parity gap-fixes hosted in the generic setting store:
  "document_template", "integration_secret", "email_signature",
  // Settings › Website › Messages: the inbox, the sender mailbox, the bot check.
  "website_messages",
  // My Workspace › Task Settings: who the automatic tasks come from.
  "workspace",
];

// document_template.status vocabulary, enforced so a consuming module can trust the shape it reads back (see
// doc/GAP_FIXES_PLAN.md §1.1 / §2.2 and the "settings must be enforced" rule).
const TEMPLATE_STATUS = ["draft", "published", "archived"];

function assertValue(section, key, value) {
  /* hr.timezone is one of the few scalar settings the hub accepts, and its
   * value must be a real IANA name BEFORE anything else about it is checked.
   * It is read by Workspace and Attendance through `Intl.DateTimeFormat` and
   * `AT TIME ZONE`, and an arbitrary string (the production value was "WAT")
   * raised `RangeError: Invalid time zone` on every reader — a blank-screen
   * 500 on two sections, surfaced as `INTERNAL_ERROR`. Rejecting it at write
   * time is the half of the fix that stops the input; the read-side fallback
   * is in workspace.time.js, and a deprecated IANA link is left to
   * `timezones.normalize` upstream. The runtime check is the authority rather
   * than a static catalogue, because a case-insensitive host resolves names
   * the catalogue does not. */
  if (section === "hr" && key === "timezone") {
    if (typeof value !== "string" || !value.trim()) {
      throw new AppError("BAD_TIMEZONE", "hr.timezone must be an IANA timezone name, e.g. Africa/Douala", 422);
    }
    const zoned = String(value).trim();
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: zoned });
    } catch {
      throw new AppError("BAD_TIMEZONE", "hr.timezone must be an IANA timezone name, e.g. Africa/Douala. '" + zoned + "' is not one this server recognises", 422);
    }
    return true;
  }

  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    // arrays are allowed for a few list-style settings (e.g. dunning policy)
    const listOk = ["finance", "commercial"].includes(section)
      || key.endsWith("_policy") || key.endsWith("_tiers");
    if (!(Array.isArray(value) && listOk)) {
      throw new AppError("BAD_VALUE", "a setting value must be a JSON object (or a list for policy/tier settings)", 422);
    }
  }
  // The default margin a quotation priced from a costing applies (meeting 6,
  // PR 4; a switch and a percentage since SET-08, kept by the Quotations
  // page's settings button). The shared definition, with `enabled` optional so
  // a row saved before the switch existed still validates. priceForMargin
  // divides by (1 − m/100), and a 100 % "margin" is a division by zero on
  // someone's quotation.
  if (section === "commercial" && key === "quotation") {
    const parsed = require("@praxis/shared").quotation.commercialSettingsStored.safeParse(value);
    if (!parsed.success) {
      throw new AppError("BAD_MARGIN", "commercial.quotation must be { enabled: true or false, target_margin_percent: a number from 0 to below 100 }", 422);
    }
  }
  // The standard terms a new quotation starts with (Quotation Settings, owner
  // 17/12/2026). The shared definition, so the dialog refuses what this refuses.
  if (section === "commercial" && key === "quotation_terms") {
    const parsed = require("@praxis/shared").quotation.termsSettings.safeParse(value);
    if (!parsed.success) {
      throw new AppError("BAD_VALUE", "commercial.quotation_terms must be { terms_en: text or null, terms_fr: text or null }, at most 8,000 characters each", 422);
    }
  }
  // The default sales owner (lean revamp PR 2; the Leads page's settings
  // button since SET-09): who owns a website lead no existing company row
  // claims. The shared definition, so the dialog refuses exactly what this
  // refuses.
  if (section === "sales" && key === "default_owner") {
    const parsed = require("@praxis/shared").lead.defaultOwnerSetting.safeParse(value);
    if (!parsed.success) {
      throw new AppError("BAD_VALUE", "sales.default_owner must be { user_id: <a user id or null> }", 422);
    }
  }
  // My Workspace › Task Settings: whose name the tasks Praxis gives out carry.
  if (section === "workspace" && key === "auto_tasks") {
    const parsed = require("@praxis/shared").workspaceTask.settingsStored.safeParse(value);
    if (!parsed.success) {
      throw new AppError("BAD_VALUE", "workspace.auto_tasks is not valid", 422, parsed.error.flatten().fieldErrors);
    }
  }
  // Settings › Website › Messages. The shared definition, so the screen and the
  // API refuse the same things: a sender host with no From address cannot send.
  if (section === "website_messages" && ["delivery", "turnstile", "quote_ports"].includes(key)) {
    const wm = require("@praxis/shared").websiteMessages;
    const shape = { delivery: wm.deliverySetting, turnstile: wm.turnstileSetting, quote_ports: wm.quotePortsSetting };
    const parsed = shape[key].safeParse(value);
    if (!parsed.success) {
      throw new AppError("BAD_VALUE", "website_messages." + key + " is not valid", 422, parsed.error.flatten().fieldErrors);
    }
  }
  // A numbering scheme is @praxis/shared's, the same one Settings › Document
  // Numbering and its route use (audit DN-07): reset yearly or never, padding
  // 1 to 10, and no prefix, which is each company's Document Prefix (D4).
  // "monthly" used to pass here though nothing printed a month or restarted
  // the counter monthly, so numbers repeated each year.
  if (section === "numbering") {
    const parsed = require("@praxis/shared").numbering.scheme.safeParse(value);
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors;
      const first = Object.values(fields)[0];
      throw new AppError("BAD_SCHEME", "numbering." + key + ": " + ((first && first[0]) || "not a numbering scheme"), 422, fields);
    }
  }

  // Document templates (1.1) — one key per doc_type; the stored value is the
  // template the issuing module renders. Shape-checked so a consumer can rely
  // on { name, status, body_html }.
  if (section === "document_template" && value && typeof value === "object" && !Array.isArray(value)) {
    if (!value.name || typeof value.name !== "string") {
      throw new AppError("BAD_TEMPLATE", "document_template.name is required", 422);
    }
    if (value.status !== undefined && !TEMPLATE_STATUS.includes(value.status)) {
      throw new AppError("BAD_TEMPLATE", "document_template.status must be " + TEMPLATE_STATUS.join("|"), 422);
    }
    if (value.body_html !== undefined && value.body_html !== null && typeof value.body_html !== "string") {
      throw new AppError("BAD_TEMPLATE", "document_template.body_html must be a string", 422);
    }
    if (value.css_vars !== undefined && (typeof value.css_vars !== "object" || Array.isArray(value.css_vars))) {
      throw new AppError("BAD_TEMPLATE", "document_template.css_vars must be an object", 422);
    }
  }

  // Email signature brand template (2.1) — tenant-wide template stored at
  // key='template'; the per-user render lives on app_user (email_signature table).
  if (section === "email_signature" && value && typeof value === "object" && !Array.isArray(value)) {
    if (value.html !== undefined && value.html !== null && typeof value.html !== "string") {
      throw new AppError("BAD_SIGNATURE", "email_signature.html must be a string", 422);
    }
  }


  return true;
}

module.exports = { KNOWN_SECTIONS, TEMPLATE_STATUS, assertValue };
