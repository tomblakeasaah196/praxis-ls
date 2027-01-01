/**
 * Document templates (Studio backend, doc/DOCUMENT_TEMPLATES_PLAN.md §2/§6).
 * Resolves per-(docType, entity_id) config over the branding/entity defaults,
 * renders a template to HTML (live preview) or to a real, vaulted PDF (generate),
 * and lists real records for the preview picker. Config lives in the generic
 * settings store under section "document_template", key "<docType>:<entity|default>".
 */
"use strict";
const { billWithoutOrder, lineMoney, paperLanguages, paperSubjects: { paperSubject }, rounding: { round, percentOf, sumOf } } = require("@praxis/shared");
const { clientHeadingJoin, CLIENT_HEADING_COLUMNS } = require("../../master/financial_dictionary/client-heading.sql");
const { saleVatJoin } = require("../../../shared/finance/sales-vat");
const { LINE_RATE_SQL } = require("../../../shared/finance/line-vat");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { routeFrom, routeTo, subjectInWords } = require("../../operations/_shared/file-route");
const { computeTotals: invoiceTotals } = require("../../../services/accounting/invoicing.rules");
const settings = require("../../security/setting/setting.service");
const registry = require("../../../services/documents/templates/registry");
const documentFacts = require("../../../services/documents/templates/document-facts");
const sendable = require("./template.sendable");
const { sampleIn } = require("../../../services/documents/templates/sample-language");
const kit = require("../../../services/documents/templates/kit");
const pdf = require("../../../services/pdf.service");
const { renderCached } = require("../../../services/pdf-cache");
const brandLogo = require("../../../services/brand-logo.service");
const paperLanguage = require("../../../services/documents/paper-language");
const emailSvc = require("../../../services/email.service");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const verifyLink = require("../../../services/signatures/verify-link");
const sealView = require("../../../services/signatures/seal-view");
const paperRules = require("../../../services/signatures/paper-rules");
const storage = require("../../../services/storage.service");
const { getSetting } = require("../../../shared/config/settings");
// The one outbound-language helper (mail/signature/language.js). A second copy
// of this rule is how a French client starts receiving English documents.
const { asLang } = require("../../mail/signature/language");
// The one letterhead assembler (MOD-01). The entity dossier previews with the
// same function, so the designer and the printer cannot disagree.
const letterhead = require("../../master/entity-letterhead.service");
const paperBoxes = require("../../../services/documents/paper-boxes");
const letterheadBlocks = require("../../../services/documents/templates/letterhead-blocks");
const plainMd = require("../../hr/hr_contract/library/markdown");
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { capture } = require("../../../shared/observability/capture");

// Own section — NOT "document_template", which carries a legacy name/status/
// body_html validator (setting.rules.js) for the old raw template editor.
const SECTION = "document_template_config";
const keyOf = (docType, entityId) => `${docType}:${entityId || "default"}`;

// settings.get throws NOT_FOUND when a key is absent (the common "unconfigured"
// case) — swallow that into null so an unconfigured template still resolves.
async function safeGet(client, key) {
  try { return await settings.get(client, SECTION, key); } catch { return null; }
}

const list = () => registry.list();

// Moved to services/brand-logo.service.js when the signature card needed the
// same resolution — see that file's header for why it is shared rather than
// copied. Re-exported through these local bindings so the call sites below read
// unchanged.
const { resolveLogo, brandingLogoRef } = brandLogo;

/**
 * The tenant's active-currency catalogue (code → { symbol, decimals, name }),
 * used to render the currency SYMBOL (e.g. "FCFA") and the right fraction
 * digits instead of a hardcoded "XAF" + 2 decimals. Falls back to an empty map
 * so a tenant whose currency master is empty still renders the raw code.
 */
async function currencyCatalog(client) {
  try {
    const { rows } = await client.query(
      "SELECT code, symbol, name, decimals FROM currency WHERE is_active = true",
    );
    const m = {};
    for (const r of rows) m[r.code.trim()] = { symbol: r.symbol || r.code.trim(), name: r.name, decimals: Number.isInteger(r.decimals) ? r.decimals : kit.isoDecimals(r.code.trim()) };
    return m;
  } catch {
    /* @silent:storage — an unreadable currency master must not fail the render;
       the document falls back to the raw ISO code + 2 decimals. */
    return {};
  }
}

/**
 * A country's name in the document's own language.
 *
 * `Intl.DisplayNames` rather than a lookup table: the shared catalogue carries
 * English exonyms only, so a French Cameroonian letterhead printed "Cameroon".
 * The alternative was a second country list with French names in it, which is a
 * catalogue to maintain and to disagree with the first one. This is ICU data,
 * it covers every ISO code, and it is already in the runtime.
 */
function countryName(code, language) {
  const c = String(code || "").trim().toUpperCase();
  if (c.length !== 2) return null;
  try {
    return new Intl.DisplayNames([language === "fr" || language === "de" ? language : "en"], { type: "region" }).of(c) || null;
  } catch {
    /* @silent:parse — a runtime built without full ICU, or an unassigned code.
       The caller falls back to the raw code, which is still true. */
    return null;
  }
}

/**
 * The issuing entity, with the facts a letterhead is BUILT FROM rather than the
 * raw row.
 *
 * ── Why this stopped reading `corporate_entity.address` ────────────────────
 * It is a free-text column that predates `entity_address`, and the structured
 * table — line1, line2, po_box, postal_code, city, region, country_code, with a
 * REGISTERED type and a primary flag — has existed, been CRUD-wired under
 * `/entities/:id/addresses` and been editable on the entity dossier all along.
 * The documents were the only surface still reading the blob, so an operator
 * could fill the address in properly and watch the PDF ignore it.
 *
 * Same for the identifiers: `entity_registration` and
 * `entity_tax_registration` hold what each jurisdiction requires, so a French
 * entity's document carries SIREN and TVA where a Cameroonian one carries NIU
 * and RCCM — instead of the two hardcoded labels the foot used to print.
 *
 * `entity-letterhead.service` owns both derivations and is the same function
 * the entity dossier previews with, so what the designer shows is what prints.
 * The legacy columns stay as its fallback; nothing here re-implements them.
 */
async function resolveEntity(client, entityId, { language = "en" } = {}) {
  const q = entityId
    ? await client.query("SELECT * FROM corporate_entity WHERE entity_id = $1", [entityId])
    : await client.query("SELECT * FROM corporate_entity ORDER BY created_at LIMIT 1");
  const entity = q.rows[0] || {};
  const ref = entity.logo_light_ref || (await brandingLogoRef(client));

  if (entity.entity_id) {
    // Best-effort: a document must still render for a tenant whose dossier
    // tables are empty or unreadable. Each derivation falls back to the legacy
    // column on its own, so a partial failure loses one line, not the header.
    const [addresses, registrations, taxRegistrations] = await Promise.all([
      client.query("SELECT * FROM entity_address WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
      client.query("SELECT * FROM entity_registration WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
      client.query("SELECT * FROM entity_tax_registration WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
    ]);
    // EMP-08: the numbers and registered office every template prints as
    // `entity.niu`, `.rccm`, `.address` come from Registrations and Addresses,
    // their one home, never the retired columns.
    Object.assign(entity, require("../../master/entity-facts").printedFacts(registrations, addresses));
    entity.identifiers = letterhead.identifiers(entity, registrations, taxRegistrations);
    /*
     * THE LETTERHEAD ROW, AND WHY IT IS FETCHED HERE.
     *
     * `entity_letterhead` has existed since 0516 and until now this function
     * never read it. The designer wrote it, the dossier drew its own preview
     * from it, and the RENDERER took a different road entirely — the settings
     * store — so every toggle on that tab was a dead end: a tenant could switch
     * the share capital off, watch the preview obey, and keep printing it.
     *
     * The same best-effort rule as the derivations above: a document must still
     * render for a tenant whose dossier tables are empty or unreadable, so each
     * of these falls back on its own and a partial failure costs one block, not
     * the header.
     *
     * WHAT THE `.catch` DOES AND DOES NOT COVER. `req.tenantDb` hands out a
     * PINNED connection, not an open transaction (see middleware/tenant-context
     * — there is no BEGIN), so a failing query here is an autocommit error and
     * the ones beside it still succeed. It would NOT survive being called from
     * inside someone else's transaction, where the first error aborts the whole
     * thing regardless of who catches it. That is the same exposure every other
     * read in this function already has, and the reason it is acceptable is the
     * repo's migration discipline: 12760 ships with this code, so
     * `entity_letterhead_line` exists by the time anything renders.
     */
    const [lhRow, lhLines, treasury, establishments] = await Promise.all([
      client.query("SELECT * FROM entity_letterhead WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows[0] || null).catch(() => null),
      client.query(
        `SELECT * FROM entity_letterhead_line
           WHERE entity_id = $1 AND is_active
           ORDER BY zone, sort_order, created_at`, [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
      client.query("SELECT * FROM treasury_account WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
      client.query("SELECT * FROM entity_establishment WHERE entity_id = $1", [entity.entity_id])
        .then((r) => r.rows).catch(() => []),
    ]);
    // After the letterhead row, because the row names WHICH address prints
    // (meeting 5) — the same resolver the dossier preview runs.
    entity.address_lines = letterhead.addressLines(entity, addresses, { countryName, language, config: lhRow });
    entity.letterhead_row = lhRow;
    entity.letterhead_lines = lhLines;
    entity.letterhead_sources = { addresses, treasuryAccounts: treasury, establishments };
  } else {
    entity.address_lines = letterhead.addressLines(entity, [], { countryName, language });
    entity.identifiers = letterhead.identifiers(entity, [], []);
    entity.letterhead_row = null;
    entity.letterhead_lines = [];
    entity.letterhead_sources = { addresses: [], treasuryAccounts: [], establishments: [] };
  }

  // The company primary is the accent's floor (audit X-05), under the letterhead and the studio.
  return { entity, brand: { logo_url: await resolveLogo(ref), accent: await brandLogo.brandingPrimary(client) } };
}

/*
 * ── THE ENTITY OWNS ITS IDENTITY AND ITS BRAND ─────────────────────────────
 *
 * The knobs below existed in TWO places under two different names: the entity's
 * Letterhead tab (`paper_size`, `logo_position`, `brand_color`, `accent_color`,
 * `footer_note_*`) and the Document Studio's per-docType config (`paper`,
 * `logo.align`, `accent`, `footer_text`). Only the Studio's reached the page.
 *
 * Precedence is now: brand default → ENTITY LETTERHEAD → Studio tenant default
 * → Studio per-entity override → the caller's per-render override. The entity
 * sits below the Studio deliberately: the Studio's remaining knobs are
 * per-DOCUMENT (a watermark on a proforma, a terms block on a quotation), and a
 * setting made for one document type should still win for that document type.
 * What changed is that the entity's values are no longer ignored — they are the
 * floor every document starts from, so setting the accent once on the dossier
 * colours every sheet the tenant prints.
 *
 * A colour is validated, not trusted. These land in a stylesheet that themes
 * every document, and the row is tenant-writable; anything that is not a plain
 * hex triple is dropped rather than interpolated.
 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
// Expanded to six digits: several print styles append an alpha pair to the
// accent (`${accent}0d`), and a stored "#000" would become "#0000d" there.
// Values saved before 14140 could be three-digit; new ones are normalised by
// the shared `colourInput`.
const hex = (v) => {
  if (typeof v !== "string" || !HEX.test(v.trim())) return null;
  const t = v.trim().toLowerCase();
  return t.length === 4 ? `#${t.slice(1).split("").map((c) => c + c).join("")}` : t;
};

function entityLetterheadCfg(entity) {
  const row = entity.letterhead_row;
  if (!row) return {};
  const out = {};
  if (hex(row.brand_color)) out.accent = hex(row.brand_color);
  if (hex(row.accent_color)) out.rule = hex(row.accent_color);
  if (row.paper_size === "A4" || row.paper_size === "LETTER") {
    out.paper = row.paper_size === "LETTER" ? "Letter" : "A4";
  }
  const align = { LEFT: "left", CENTER: "center", RIGHT: "right" }[row.logo_position];
  if (align) out.logo = { align };
  const mm = Number(row.logo_height_mm);
  if (Number.isFinite(mm) && mm > 0) out.logo = { ...(out.logo || {}), height_mm: Math.min(60, Math.max(4, mm)) };
  return out;
}

/** entity override merged over the tenant default (entity_id = null). */
async function savedConfig(client, docType, entityId) {
  const def = await safeGet(client, keyOf(docType, null));
  const ov = entityId ? await safeGet(client, keyOf(docType, entityId)) : null;
  return { ...(def && def.value ? def.value : {}), ...(ov && ov.value ? ov.value : {}) };
}

/**
 * The language ONE render comes out in — always a single language, never both.
 *
 * What the company allows comes first (LAN-01, owner decision D6): when the
 * admin console allows one language for this paper's family, that is the
 * language, and only a record written in its own (`recordLanguageFor`) keeps
 * it. `allowed` is services/documents/paper-language.js's answer. With both
 * allowed, or none given, the order below decides, as it always has.
 *
 * Resolution order, and it is deliberately short:
 *   1. what the operator picked at print time (`language`, from the request)
 *   2. what the tenant configured for this doc type in the Document Studio
 *   3. the entity's `default_language` (passed in by the caller)
 *   4. 'en' as a last resort, so a render never emits nothing
 *
 * The operator's pick wins because they are the one looking at the client's
 * file while they press Download — a tenant-wide default cannot know that this
 * particular consignee reads English.
 *
 * ── Why "bilingual" is not on the list ─────────────────────────────────────
 * `asLang` from mail/signature/language.js accepts only 'fr'/'en'. That is the
 * shape this product prints its documents in: one language per sheet, whichever
 * language its reader is going to be reading. A bilingual A4 pairs every label
 * with a slash and its translation — "Total estimé (TTC) / Total estimate
 * (TTC)" — and the sheet stops looking like a document and starts looking like
 * a form. Any saved 'bilingual' from a legacy Studio config falls through the
 * `asLang` filter and lands on the entity's default_language, exactly the same
 * as an unconfigured template.
 */
/*
 * Doc types whose default language is fixed, ahead of the Studio's saved
 * language and the entity's default. The operator's pick at print time still
 * wins — a costing CAN be printed in French — but nobody gets French by
 * accident because the company's default is French (owner decision, 28 Sep
 * 2026: "the default language should always be English" for costings).
 */
const DOC_DEFAULT_LANGUAGE = { COSTING: "en" };

function resolveDocLanguage(picked, saved, entityDefault, docType = null, recordLanguage = null, readerLanguage = null, allowed = null) {
  return (
    asLang(recordLanguage)
    // One language allowed for this family of papers (LAN-01): nobody chooses.
    || paperLanguages.onlyLanguage(allowed)
    || asLang(picked)
    || (docType && DOC_DEFAULT_LANGUAGE[docType])
    || asLang(readerLanguage)
    || asLang(saved && saved.language)
    || asLang(entityDefault)
    || "en"
  );
}

/**
 * A sheet printed in a language the kit does not speak (German, for the
 * Account Opening Form, 15620): its letterhead and registered office are then
 * composed in that language, while the kit's own words stay in the language
 * `recordLanguageFor` gives. Null for every other document.
 */
function sheetLanguageFor(docType, data) {
  return docType === "ACCOUNT_OPENING" && data && data.language === "de" ? "de" : null;
}

/**
 * The language a RECORD fixes for itself, ahead of everything including the
 * operator's pick at print time (14402).
 *
 * Three doc types do this, and the reason is specific to them. An invoice is a
 * statement OF something: re-rendering it in French for a
 * francophone consignee changes the labels and not one fact, which is why the
 * operator's pick wins everywhere else. A contract is not a statement of
 * anything. Its body IS the agreement, drafted and stored in one language
 * (`hr_contract.language`), and the clauses do not translate themselves when
 * somebody downloads it again. Letting the picker win would print French
 * chrome over English articles, which is exactly the document the tenant was
 * holding when they said "no english/french, only english or french" — and it
 * would do it under the same document number and the same verification code.
 *
 * Null for a contract issued before 14402, which has no recorded language and
 * falls through to the ordinary chain, exactly as it does today.
 *
 * A quotation is written in its one language too: its notes and terms are typed
 * in it (`quotation.language`). Printed without a language named, a French one
 * reached its signer on an English sheet and replaced the stored French copy
 * (22/12/2026). Its pro forma carries the same lines, so the same language.
 */
function recordLanguageFor(docType, data) {
  // An account opening application prints in the language it was signed in
  // (15620); its sheet carries its own German words, the kit only English and
  // French, so German reaches the kit as English and the sheet speaks German.
  if (docType === "ACCOUNT_OPENING") return data && data.language === "fr" ? "fr" : (data && data.language ? "en" : null);
  if (docType !== "EMPLOYMENT_CONTRACT" && docType !== "QUOTATION" && docType !== "PRO_FORMA") return null;
  return (data && data.language) || null;
}

/**
 * The language the document's READER reads, as a default the operator's pick
 * still overrides (14790).
 *
 * A payslip is addressed to one person, and the owner's decision (2 Dec 2026)
 * is that it prints in the language of that employee's current contract,
 * falling back to the entity's default. It is a statement of figures, like an
 * invoice, so unlike a contract the operator may still print it in the other
 * language on request; it just never comes out in English for a francophone
 * driver because the HR officer's screen is in English.
 */
function readerLanguageFor(docType, data) {
  // The salary advance agreement (14810) is the same case: one employee reads
  // it, so it prints in their contract's language before the entity's.
  if (docType !== "PAYSLIP" && docType !== "SALARY_ADVANCE_AGREEMENT") return null;
  return (data && data.reader_language) || null;
}

/**
 * `entity.default_language`, in isolation, before the full entity load.
 *
 * The full `resolveEntity` reads the corporate_entity row and every related
 * dossier table (addresses, registrations, tax IDs, letterhead sources) and
 * renders them into `address_lines` and `identifiers` USING the language it is
 * given. So the language has to be decided before that call, and one of the
 * inputs to that decision — after the operator's pick and the tenant's saved
 * doc-type language — is the entity's own default_language. A one-column peek
 * gives us that without loading the rest twice.
 *
 * Returns undefined for a missing entity or an unreadable row; the resolver
 * treats that the same as no preference set and falls through to the final
 * 'en' floor.
 */
async function peekEntityDefaultLanguage(client, entityId) {
  try {
    const q = entityId
      ? await client.query("SELECT default_language FROM corporate_entity WHERE entity_id = $1", [entityId])
      : await client.query("SELECT default_language FROM corporate_entity ORDER BY created_at LIMIT 1");
    return q.rows[0] && q.rows[0].default_language;
  } catch {
    /* @silent:storage — an unreadable entity must not fail the render; the
       caller falls back to 'en'. */
    return undefined;
  }
}

/** `hr.timezone`, the one company time zone setting; Douala when unset or unreadable. */
async function companyTimeZone(client) {
  try {
    return await require("../../dashboard/workspace/workspace.time").timezoneOf(client);
  } catch {
    /* @silent:storage — an unreadable setting must not fail the render. */
    return kit.DEFAULT_TIME_ZONE;
  }
}

/** Build inside the company's time zone; the kit reads it while the build runs. */
const buildIn = (cfg, fn) => kit.withTimeZone(cfg && cfg.time_zone, fn);

async function resolveCfg(client, docType, entityId, override, { language = null, recordLanguage = null, readerLanguage = null, sheetLanguage = null, skipSaved = false } = {}) {
  const saved = skipSaved ? {} : await savedConfig(client, docType, entityId);
  // Language, decided BEFORE the entity, in one call rather than two: operator's
  // pick, then the Studio's saved doc-type language, then the entity's own
  // default_language, then 'en'. The entity is then resolved IN that language,
  // so address_lines and identifiers come out matching the sheet they print on.
  const entityDefault = await peekEntityDefaultLanguage(client, entityId);
  // The Studio previews what it has not saved yet: its language choice ranks
  // where the saved one will, so a record's own language still wins (E2E-71).
  const studio = { ...saved, ...(asLang(override && override.language) ? { language: override.language } : {}) };
  const picked = resolveDocLanguage(language, studio, entityDefault, docType, recordLanguage, readerLanguage, await paperLanguage.allowed(client, docType));
  const { entity, brand } = await resolveEntity(client, entityId, { language: sheetLanguage || picked });
  const fromEntity = entityLetterheadCfg(entity);
  // `language` is forced onto the merged cfg (rather than spread conditionally
  // as before) so a legacy Studio config carrying language:'bilingual' cannot
  // reach the kit, see resolveDocLanguage. The kit prints English for anything
  // but 'fr' in any case (LNG-01).
  const cfg = kit.mergeCfg(brand, {
    ...fromEntity, ...saved, ...(override || {}), language: picked,
    // `logo` is nested, so a spread would let the Studio's {show:true} erase the
    // entity's height_mm and align. Merged key-wise instead, entity underneath.
    logo: { ...(fromEntity.logo || {}), ...(saved.logo || {}), ...((override || {}).logo || {}) },
  });
  /*
   * The company cachet, inlined the same way the letterhead logo is.
   *
   * It was configurable (`signature.image_url` has been in `kit.defaults`
   * since the kit existed) and it was never RESOLVED, so a tenant that set one
   * got a bare storage key in an <img src> — which loads in the preview iframe,
   * where there is an origin, and silently nothing in the PDF, where there is
   * not. Same failure the logo had, same fix.
   */
  if (cfg.signature && cfg.signature.image_url) {
    cfg.signature = { ...cfg.signature, image_url: await resolveLogo(cfg.signature.image_url) };
  }
  // Which signature boxes this paper prints, ours and the others' (SIG-08).
  cfg.boxes = await paperBoxes.of(client, docType, cfg.show);
  cfg.show = { ...cfg.show, signature: cfg.boxes.ours || cfg.boxes.theirs };
  // Currency catalogue + the entity's default currency, so templates render the
  // symbol ("FCFA") and correct decimals, and fall back to the entity's base
  // currency (not a hardcoded XAF) when a document has no currency column.
  cfg.currencies = await currencyCatalog(client);
  cfg.base_currency = (entity.default_currency || "").trim() || "XAF";
  // The company's time zone, so a timestamp prints the day it was there (DT-05).
  cfg.time_zone = await companyTimeZone(client);

  /*
   * Compose the shell ONCE, here, and hand it to the kit on `cfg`.
   *
   * `kit.standardHead` can compose for itself and does when this is absent —
   * that is what keeps an unmigrated caller rendering. But composing here is
   * what lets it see the entity's ADDRESS ROWS, TREASURY ACCOUNTS and
   * ESTABLISHMENTS, which the kit has no way to fetch and no business fetching.
   * The alternative is a letterhead that silently drops the payment block on
   * every real render and shows it in every preview.
   */
  const src = entity.letterhead_sources || {};
  cfg.letterhead = letterheadBlocks.compose({
    entity,
    config: entity.letterhead_row || {},
    layout: (entity.letterhead_row && entity.letterhead_row.layout) || null,
    customLines: entity.letterhead_lines || [],
    addresses: src.addresses || [],
    treasuryAccounts: src.treasuryAccounts || [],
    establishments: src.establishments || [],
    logo_url: (cfg.logo && cfg.logo.show !== false && cfg.logo.url) || null,
    logo_height_mm: (cfg.logo && cfg.logo.height_mm) || null,
  }, sheetLanguage || (cfg.language === "fr" ? "fr" : "en"));

  return { cfg, entity };
}

/*
 * The doc types whose language the Studio's Language setting does not decide,
 * said on the screen beside it (DT-17). Same facts as resolveDocLanguage.
 */
const LANGUAGE_RULE = {
  COSTING: "english_default",
  PAYSLIP: "employee_contract",
  SALARY_ADVANCE_AGREEMENT: "employee_contract",
  EMPLOYMENT_CONTRACT: "contract_language",
};

async function getConfig(client, { docType, entityId }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  const def = await safeGet(client, keyOf(docType, null));
  const ov = entityId ? await safeGet(client, keyOf(docType, entityId)) : null;
  const { entity } = await resolveEntity(client, entityId);
  /*
   * What prints today (DT-08). The controls showed fixed values (#F5821F, A4,
   * Left) whatever the entity's letterhead or the company's colours said, so
   * an operator "changing" the accent was often changing it away from a value
   * they had never seen. `inherited` is everything below the Studio's own
   * setting for this scope: brand, entity letterhead, and for an entity the
   * tenant default. The screen shows it until the operator sets a value.
   */
  const inheritedOverride = entityId ? ((def && def.value) || {}) : {};
  let inherited = null;
  try {
    const { cfg } = await resolveCfgWithout(client, docType, entityId, inheritedOverride);
    inherited = {
      accent: cfg.accent, paper: cfg.paper, margin_mm: cfg.margin_mm, language: null,
      logo: { show: cfg.logo ? cfg.logo.show !== false : true },
      show: cfg.show || {},
    };
  } catch (err) {
    logger.warn({ err: err && err.message, doc_type: docType }, "[documents] studio config read without its inherited values");
  }
  return {
    docType, entity_id: entityId || null, title: tpl.title, fields: tpl.fields || [],
    tenant_default: (def && def.value) || {},
    entity_override: ov ? ov.value : null,
    entity: { entity_id: entity.entity_id || null, legal_name: entity.legal_name || null },
    inherited,
    language_rule: LANGUAGE_RULE[docType] || null,
    defaults: kit.defaults({
      logo_url: await resolveLogo(entity.logo_light_ref || (await brandingLogoRef(client))),
      accent: await brandLogo.brandingPrimary(client),
    }),
  };
}

/** resolveCfg with none of the Studio's saved config, only `override` on top. */
async function resolveCfgWithout(client, docType, entityId, override) {
  return resolveCfg(client, docType, entityId, override, { skipSaved: true });
}

/**
 * What an entity's settings change from the tenant default, and nothing else
 * (DT-07). The screen loads the merged settings and saved them back whole, so
 * every value became the entity's own and a later change to the default never
 * reached it. Nested groups (logo, show, signature) are compared key by key.
 */
function overrideOnly(config, base) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const out = {};
  for (const [key, val] of Object.entries(config || {})) {
    const from = base ? base[key] : undefined;
    if (val && typeof val === "object" && !Array.isArray(val) && from && typeof from === "object") {
      const inner = {};
      for (const [k2, v2] of Object.entries(val)) if (!same(v2, from[k2])) inner[k2] = v2;
      if (Object.keys(inner).length) out[key] = inner;
    } else if (!same(val, from)) {
      out[key] = val;
    }
  }
  return out;
}

async function setConfig(client, { docType, entityId, config, actor }) {
  if (!registry.get(docType)) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  let value = config || {};
  if (entityId) {
    const def = await safeGet(client, keyOf(docType, null));
    value = overrideOnly(value, (def && def.value) || {});
  }
  // An empty override is "use the default": nothing of the entity's own.
  await settings.put(client, { section: SECTION, key: keyOf(docType, entityId), value, actor });
  return { ok: true, docType, entity_id: entityId || null, config: value };
}

/* ── record loading (real records for the preview picker / generate) ────────── */
const INVOICE_TYPE = { FINAL_INVOICE: "FINAL", CREDIT_NOTE: "CREDIT_NOTE" };
// docTypes with their own head table (label column for the picker).
const SIMPLE = {
  DEPOSIT_INVOICE: { table: "deposit_invoice", pk: "deposit_invoice_id", label: "doc_number" },
  PROFORMA_ADVANCE: { table: "advance", pk: "advance_id", label: null },
  QUOTATION: { table: "quotation", pk: "quotation_id", label: "doc_number" },
  PAYMENT_RECEIPT: { table: "payment_receipt", pk: "receipt_id", label: null },
  SUPPLIER_INVOICE: { table: "supplier_invoice", pk: "supplier_invoice_id", label: "doc_number" },
  PURCHASE_ORDER: { table: "purchase_order", pk: "po_id", label: "doc_number" },
  PURCHASE_REQUEST: { table: "purchase_request", pk: "pr_id", label: "doc_number" },
  CASH_REQUEST: { table: "cash_request", pk: "cash_request_id", label: "doc_number" },
  CASH_PAYMENT_RECEIPT: { table: "cash_request_payment", pk: "cash_request_payment_id", label: null },
  COSTING: { table: "costing", pk: "costing_id", label: "doc_number" },
  REGIE_ADVANCE: { table: "regie_advance", pk: "regie_advance_id", label: "doc_number" },
  WORK_ORDER: { table: "work_order", pk: "work_order_id", label: "doc_number" },
  EXTRA_CHARGE_SIMULATION: { table: "extra_charge_simulation", pk: "extra_charge_simulation_id", label: null },
  EMPLOYMENT_CONTRACT: { table: "hr_contract", pk: "hr_contract_id", label: "doc_number" },
  SALARY_ADVANCE_AGREEMENT: { table: "salary_advance_request", pk: "salary_advance_request_id", label: "doc_number" },
  SOP_DOCUMENT: { table: "sop_document", pk: "sop_document_id", label: "title" },
  DELIVERY_NOTE: { table: "delivery_note", pk: "delivery_note_id", label: "doc_number" },
  TRANSIT_ORDER: { table: "transit_order", pk: "transit_order_id", label: "ot_number" },
  GRN: { table: "grn_inbound", pk: "grn_inbound_id", label: "doc_number" },
  GOODS_RECEIVED: { table: "goods_received_note", pk: "grn_id", label: "doc_number" },
  CYCLE_COUNT_SHEET: { table: "cycle_count", pk: "cycle_count_id", label: "doc_number" },
  TRIP_SHEET: { table: "fleet_dispatch", pk: "fleet_dispatch_id", label: "doc_number" },
};
const clientLines = (r) => [r.client_niu && `NIU ${r.client_niu}`, r.client_rccm && `RCCM ${r.client_rccm}`].filter(Boolean);
/**
 * A client's printed address, in a query that names it `cm`: its primary active
 * row, billing and registered ahead of the rest, with its PO box (13841). A
 * client with no row keeps the address typed on its own record.
 */
const CLIENT_ADDRESS_COLUMNS = `cm.address AS client_address, cm.city AS client_city, cm.country_code AS client_country,
              ca.line1 AS ca_line1, ca.city AS ca_city, ca.po_box AS ca_po_box, ca.country_code AS ca_country`;
const CLIENT_ADDRESS_JOIN = `LEFT JOIN LATERAL (
           SELECT a.line1, a.city, a.po_box, a.country_code
             FROM client_address a
            WHERE a.client_id = cm.client_id AND a.is_active
            ORDER BY a.is_primary DESC, (a.type IN ('BILLING','REGISTERED')) DESC, a.created_at
            LIMIT 1
         ) ca ON true`;
function clientAddress(r) {
  const country = r.ca_country || r.client_country || null;
  return {
    address: [r.ca_line1 || r.client_address, r.ca_city || r.client_city].filter(Boolean).join(", ") || null,
    // A pair, so the sheet names the country in its own language: never "CM".
    country: country ? { en: countryName(country, "en") || country, fr: countryName(country, "fr") || country } : null,
    po_box: r.ca_po_box || null,
  };
}
/** What `shipmentOf` reads, in a query that names the operations file `d` and its service `st`. */
const SHIPMENT_COLUMNS = `d.ref AS file_ref, d.bl_mawb, ${routeFrom("d")} AS route_from, ${routeTo("d")} AS route_to,
              st.name_en AS service_name_en, st.name_fr AS service_name_fr`;
/**
 * What a client's paper says of the shipment it belongs to: the file, and the
 * block of its facts as they stood when it was `issued` (BIL-14). One issued
 * before it kept them has no block, and says in its header what it always did:
 * the service and its route in both languages, and the bill of lading or air
 * waybill under the name the file's own form gives it. It prints beside what a
 * signature covers, so none of it goes under a name canonical.js reads.
 */
async function shipmentOf(client, r, { issued }) {
  if (!r.file_ref) return { file_ref: null };
  const facts = await require("../../operations/_shared/file-facts")
    .forDocument(client, { snapshot: r.shipment_details_snapshot, dossierId: r.dossier_id, issued, what: "client paper" });
  const said = (service, language) => subjectInWords({ service, from: r.route_from, to: r.route_to }, language);
  const subject = { fr: said(r.service_name_fr || r.service_name_en, "fr"), en: said(r.service_name_en || r.service_name_fr, "en") };
  return {
    file_ref: r.file_ref,
    shipment: facts.shipment,
    subject: subject.en ? subject : null,
    transport_ref: facts.value("TRANSPORT_REF") || r.bl_mawb || null,
    transport_ref_label: facts.label("TRANSPORT_REF"),
  };
}
/**
 * The costing's client block, as rows the template lays out. Every row is
 * optional and a missing one is dropped rather than printed as a dash.
 * Language-neutral on purpose: labels are the template's, values are data.
 */
function costingClientBlock(r) {
  const phone = r.client_phone || r.attn_phone || null;
  const email = r.client_email || r.attn_email || null;
  return {
    code: r.client_code || null,
    niu: r.client_niu || null,
    rccm: r.client_rccm || null,
    ...clientAddress(r),
    phone,
    email,
    attn: r.attn_name ? [r.attn_name, r.attn_title].filter(Boolean).join(" · ") : null,
  };
}
/** The same block for a costing priced on a request: who asked, and how to reach them (E2E-24). */
function costingRequestClient(r) {
  return {
    name: r.company_name || null,
    phone: r.requester_phone || null,
    email: r.requester_email || null,
    attn: r.requester_name && r.requester_name !== r.company_name ? r.requester_name : null,
  };
}
const RECEIPT_METHOD = {
  BANK: { fr: "Virement bancaire", en: "Bank Transfer" }, CASH: { fr: "Espèces", en: "Cash" },
  MOBILE_MONEY: { fr: "Mobile money", en: "Mobile Money" }, CHEQUE: { fr: "Chèque", en: "Cheque" },
};
/** What a payment recorded without a number of its own has always printed: the start of its id. */
const idSlice = (id) => String(id).slice(0, 8);
/** Where something stands in the warehouse, from its zone down to its bin. */
const SLOT = (alias) => `NULLIF(concat_ws(' · ', ${["zone", "aisle", "rack", "bin"].map((c) => `NULLIF(${alias}.${c}, '')`).join(", ")}), '')`;
/** What was paid in the currency of the account it reached, on one that is not kept in francs (15850). */
const paidIn = (r) => (Number(r.account_amount) > 0 && r.account_currency && r.account_currency !== "XAF"
  ? { amount: Number(r.account_amount), currency: r.account_currency } : null);

async function records(client, docType) {
  // Defensive: a missing/renamed table (or a schema behind on migrations) must
  // degrade the picker to "no records", never 500 the Studio.
  try {
    if (INVOICE_TYPE[docType]) {
      const { rows } = await client.query(
        "SELECT invoice_id AS id, COALESCE(doc_number, LEFT(invoice_id::text, 8)) AS label FROM invoice WHERE type = $1 ORDER BY created_at DESC LIMIT 25",
        [INVOICE_TYPE[docType]],
      );
      return rows;
    }
    if (docType === "DELIVERY_SUMMARY") {
      // The files whose every container is signed for: the only ones that have one.
      const { rows } = await client.query(
        "SELECT dn.dossier_id AS id, d.ref AS label FROM delivery_note dn JOIN dossier_visible d ON d.dossier_id = dn.dossier_id " +
          "GROUP BY dn.dossier_id, d.ref HAVING bool_and(dn.status IN ('DELIVERED', 'CANCELLED')) AND bool_or(dn.status = 'DELIVERED') " +
          "ORDER BY max(dn.received_at) DESC NULLS LAST LIMIT 25",
      );
      return rows;
    }
    if (docType === "PRO_FORMA") {
      // The accepted ones: no other quotation has one.
      const { rows } = await client.query(
        "SELECT quotation_id AS id, doc_number AS label FROM quotation WHERE status IN ('ACCEPTED', 'CONVERTED') ORDER BY answered_at DESC NULLS LAST LIMIT 25",
      );
      return rows;
    }
    if (docType === "PAYSLIP") {
      const { rows } = await client.query(
        "SELECT i.payroll_run_item_id AS id, COALESCE(e.full_name, LEFT(i.payroll_run_item_id::text, 8)) || ' · ' || r.period_code AS label " +
          "FROM payroll_run_item i JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id LEFT JOIN staff_seen e ON e.employee_id = i.employee_id " +
          "ORDER BY r.period_code DESC LIMIT 25",
      );
      return rows;
    }
    const s = SIMPLE[docType];
    if (s) {
      const lbl = s.label ? `COALESCE(${s.label}, LEFT(${s.pk}::text, 8))` : `LEFT(${s.pk}::text, 8)`;
      const { rows } = await client.query(`SELECT ${s.pk} AS id, ${lbl} AS label FROM ${s.table} ORDER BY created_at DESC LIMIT 25`);
      return rows;
    }
  } catch {
    return [];
  }
  return [];
}

/** The container a charge was priced for, in words, in both languages. For the
 *  page only: no signature hashes it. */
const boxOf = (l) => {
  const any = l.container_type_en || l.container_type_fr || l.container_type_code;
  return any ? { en: l.container_type_en || any, fr: l.container_type_fr || any } : null;
};

/**
 * What a client document needs to print a line under its family (14130): the
 * line's own override, the catalogue's heading, the line's nature, and the
 * supplier's VAT its amount includes. NOT part of the signed payload —
 * canonical.js `priceLines` picks label/qty/unit/tax/amount only — so adding
 * them changes no existing signature.
 */
const headingFields = (l) => ({
  is_disbursement: l.is_disbursement === true,
  supplier_vat: lineMoney.supplierVatOf(l, 2),
  client_heading: l.client_heading || null,
  client_heading_code: l.client_heading_code || null,
  client_heading_fr: l.client_heading_fr || null,
  client_heading_en: l.client_heading_en || null,
  client_heading_sort: l.client_heading_sort ?? null,
});

/**
 * The VAT rate a quotation or invoice line is really taxed at, which its VAT
 * in money is worked out from (templates/vat-amounts.js): none on a
 * disbursement (pass-through, never taxed, KB §23.5) and none where no tax
 * code applies, because the document's own total charges nothing there. Not
 * signed: see registry.displayLines for why the signed `tax` is left as it was.
 */
function lineTaxRate(l) {
  if (l.is_disbursement || l.tax_rate_percent === null || l.tax_rate_percent === undefined) return null;
  return Number(l.tax_rate_percent);
}

/**
 * What a quoted line comes to: the amount it was saved with (15810). One saved
 * before that keeps the very figure its signature covers, cents included.
 */
function quotedAmount(l) {
  const cents = [l.line_ht, l.supplier_vat_amount].every((v) => v === null || v === undefined);
  return cents ? Number(l.qty) * Number(l.unit_price) : lineMoney.lineAmount(l, 2);
}

/**
 * An invoice's totals. They are stored when it is posted; until then they are
 * worked out from its lines, so a draft shows what it will charge, not zeros.
 */
function totalsOfInvoice(i, lines, decimals) {
  if (i.entry_id || !lines.length) {
    return { service_ht: Number(i.service_ht), disbursement_total: Number(i.disbursement_total), vat_total: Number(i.vat_total), total_ttc: Number(i.total_ttc) };
  }
  return invoiceTotals(lines.map((l) => ({ amount: Number(l.line_ht), isDisbursement: l.is_disbursement === true, taxRate: lineTaxRate(l) })), decimals);
}

/** The CLIENT_HEADING registry, for resolving a line's text override to a
 *  proper bilingual heading at print time (templates/client-headings.js). */

async function clientHeadingRegistry(client) {
  const { rows } = await client.query(
    "SELECT code, name_fr AS fr, name_en AS en, sort_order AS sort FROM dictionary_ref WHERE kind = 'CLIENT_HEADING'",
  );
  return rows;
}

/**
 * A record as its paper prints it. The paper of what has already happened also
 * says where its approval stands (vault/document_signature/fact-papers.js).
 */
async function loadRecord(client, docType, recordId, opts = {}) {
  const record = await readRecord(client, docType, recordId, opts);
  return require("../../vault/document_signature/fact-papers").onto(client, docType, recordId, record);
}

async function readRecord(client, docType, recordId, opts) {
  // The Account Opening Form B2B (15620): its module owns the projection, the
  // one the signature is hashed over (client_application.document.js).
  if (docType === "ACCOUNT_OPENING") {
    return require("../../master/client_application/client_application.document").record(client, recordId);
  }
  if (INVOICE_TYPE[docType]) {
    const { rows } = await client.query(
      `SELECT i.*, cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm, ${CLIENT_ADDRESS_COLUMNS},
              COALESCE(je.entry_date, (SELECT company_today()))::text AS taxed_on, je.entry_date AS posted_on, orig.doc_number AS original_number,
              orig.family_order AS original_family_order, ${SHIPMENT_COLUMNS}
         FROM invoice i
         LEFT JOIN client_master cm ON cm.client_id = i.client_id
         ${CLIENT_ADDRESS_JOIN}
         LEFT JOIN invoice orig ON orig.invoice_id = i.reverses_invoice_id
         LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id
         LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
         LEFT JOIN journal_entry je ON je.entry_id = i.entry_id
        WHERE i.invoice_id = $1`,
      [recordId],
    );
    const i = rows[0];
    if (!i) return null;
    // The catalogue's client heading rides beside each line (14130) so the
    // printed invoice can group by family. Grouping happens at render time
    // (templates/client-headings.js) — these lines stay the signed detail.
    // A line that says nothing of its VAT is taxed by its charge's own sale rule,
    // in force on the day it was posted: that is what the ledger charges.
    const lr = await client.query(
      `SELECT il.*, ${LINE_RATE_SQL} AS tax_rate_percent, di.label_en AS dictionary_label_en, di.label_fr AS dictionary_label_fr,
              dr.code AS container_type_code, dr.name_en AS container_type_en, dr.name_fr AS container_type_fr, ${CLIENT_HEADING_COLUMNS}
         FROM invoice_line il
         LEFT JOIN dictionary_item di ON di.dictionary_item_id = il.dictionary_item_id
         LEFT JOIN dictionary_ref dr ON dr.ref_id = il.container_type_ref_id
         LEFT JOIN tax_code tc ON tc.tax_code_id = il.tax_code_id
         ${saleVatJoin("di", { day: "$2" })}
         ${clientHeadingJoin("di")}
        WHERE il.invoice_id = $1 ORDER BY il.line_no`,
      [recordId, i.taxed_on],
    );
    const totals = totalsOfInvoice(i, lr.rows, await decimalsOf(client, i.currency));
    const deposits = await require("../../finance/final_invoice/final_invoice.repo").depositsOn(client, i.invoice_id);
    return {
      entity_id: i.entity_id,
      data: {
        // Numbered when it is posted: until then it prints "Draft", never a
        // slice of its id, and is not sent (E2E-92).
        number: i.doc_number || null, draft: !i.doc_number, date: i.issued_on, due: i.payment_due_on, status: i.status,
        // One posted before it kept its own date (15770) prints the day it was
        // posted. Beside `date`, which a signature covers and which was empty
        // when that invoice was signed.
        posted_on: i.issued_on ? undefined : i.posted_on,
        original_ref: docType === "CREDIT_NOTE" ? i.original_number : undefined,
        party: { name: i.client_name || "—", lines: clientLines(i) }, party_ref: i.client_id,
        // `label` and `tax` stay as signed (canonical v1). Beside them, the
        // charge's names for the sheet to print in its own language, and the
        // true rate the printed VAT is worked out from.
        lines: lr.rows.map((l) => ({ label: l.label, qty: Number(l.qty), unit: lineMoney.unitBilled(l, l.line_ht), tax: l.is_disbursement ? null : 19.25, tax_rate: lineTaxRate(l), amount: Number(l.line_ht), dictionary_label_en: l.dictionary_label_en || null, dictionary_label_fr: l.dictionary_label_fr || null, container: boxOf(l), ...headingFields(l) })),
        client_headings: await clientHeadingRegistry(client),
        // G2: the family order the client accepted on the quotation; a credit
        // note's is its invoice's. Render only — canonical.js hashes `lines`, so
        // the order never moves a hash.
        family_order: [i.family_order, i.original_family_order].find(Array.isArray) || null,
        // As many of each family as the client accepted (16620). Never on a
        // credit note: it corrects a part, which is not that many.
        ...(docType === "FINAL_INVOICE" && i.family_units ? { family_units: i.family_units } : {}),
        // Beside the totals, which a signature covers: the advance deducted when
        // it was posted, so the paper says what is left to pay (INV-08).
        // And what the client had paid on an invoice of the file credited since (16320).
        advance_received: (Number(i.advance_applied) || 0) + deposits.reduce((n, r) => n + (r.kind === "RECEIPT" ? r.amount : 0), 0),
        // The VAT in it, declared when the money arrived (BIL-03).
        ...(Number(i.advance_vat) > 0 ? { advance_vat: Number(i.advance_vat) } : {}),
        // Each deposit in it, by its number (BIL-02).
        ...(deposits.length ? { deposits } : {}),
        // The client's address (CGI 2022, art. 150), beside `party`: a signature
        // covers that one, and it was signed without an address.
        party_address: clientAddress(i),
        // Not `dossier_ref`, the name a signature covers: it was never given, so
        // naming the file there would make every signed invoice read as changed.
        ...(await shipmentOf(client, i, { issued: Boolean(i.doc_number) })),
        totals,
        // The account it prints: the one it kept when it was issued, or, issued
        // before invoices kept it, the one it always printed. None on a draft,
        // which prints the company's account of today. No signature covers it.
        ...(docType === "FINAL_INVOICE" && i.doc_number ? { pay_to: i.pay_to_account || { before: true } } : {}),
        // What was billed, whatever an advance leaves to pay.
        amount_in_words: totals.total_ttc > 0 ? totals.total_ttc : null,
        currency: i.currency,
      },
    };
  }

  if (docType === "QUOTATION") {
    const { rows } = await client.query("SELECT * FROM quotation WHERE quotation_id = $1", [recordId]);
    const q = rows[0];
    if (!q) return null;
    const lr = await client.query(
      `SELECT ql.*, tc.rate_percent AS tax_rate_percent, di.label_en AS dictionary_label_en, di.label_fr AS dictionary_label_fr,
              dr.code AS container_type_code, dr.name_en AS container_type_en, dr.name_fr AS container_type_fr, ${CLIENT_HEADING_COLUMNS}
         FROM quotation_line ql
         LEFT JOIN dictionary_item di ON di.dictionary_item_id = ql.dictionary_item_id
         LEFT JOIN dictionary_ref dr ON dr.ref_id = ql.container_type_ref_id
         LEFT JOIN tax_code tc ON tc.tax_code_id = ql.tax_code_id
         ${clientHeadingJoin("di")}
        WHERE ql.quotation_id = $1 ORDER BY ql.line_no`,
      [recordId],
    );
    // One rule for who it is addressed to: a quotation that went out keeps the
    // name it went out with, so no signed party moves (15730).
    const quotationDoc = require("../../commercial/quotation/quotation.document");
    const party = await quotationDoc.partyOf(client, q);
    return {
      entity_id: q.entity_id,
      data: {
        // A draft has no number yet: it prints "Draft", never a slice of its id (E2E-24).
        number: q.doc_number || null, date: q.created_at, valid_until: q.valid_until,
        language: q.language,
        // The prospect first: accepting makes a client of the same company.
        party, party_ref: q.lead_id || q.client_id,
        // The dictionary's names travel beside the stored label, which is what a
        // signature hashes: the sheet prints the client-facing one (E2E-49).
        lines: lr.rows.map((l) => ({ label: l.label, qty: Number(l.qty), unit: lineMoney.unitBilled(l, quotedAmount(l)), tax: 19.25, tax_rate: lineTaxRate(l), amount: quotedAmount(l), dictionary_label_en: l.dictionary_label_en || null, dictionary_label_fr: l.dictionary_label_fr || null, container: boxOf(l), ...headingFields(l) })),
        client_headings: await clientHeadingRegistry(client),
        // G2: this quotation's own family order. Render only, like the grouping.
        family_order: Array.isArray(q.family_order) ? q.family_order : null,
        totals: { service_ht: Number(q.total_ht), vat_total: Number(q.total_ttc) - Number(q.total_ht), total_ttc: Number(q.total_ttc) },
        currency: q.currency,
        // The document's own fields (notes, terms, family billing): render
        // only, never hashed (canonical.js reads the fields above).
        ...(await quotationDoc.extras(client, q, opts.variant || {})),
      },
    };
  }

  if (docType === "PRO_FORMA") {
    const offer = await loadRecord(client, "QUOTATION", recordId, opts);
    if (!offer) return null;
    // Who pays, as they are today: accepting made a client of the prospect the quotation was written to.
    const { rows } = await client.query(
      `SELECT cm.name, cm.niu AS client_niu, cm.rccm AS client_rccm, ${CLIENT_ADDRESS_COLUMNS}
         FROM quotation q JOIN client_master cm ON cm.client_id = q.client_id ${CLIENT_ADDRESS_JOIN}
        WHERE q.quotation_id = $1`, [recordId]);
    const payer = rows[0] ? { party: { name: rows[0].name, lines: clientLines(rows[0]) }, party_address: clientAddress(rows[0]) } : {};
    const own = await require("../../commercial/quotation/quotation.pro-forma").paper(client, recordId);
    return { entity_id: offer.entity_id, data: { ...offer.data, ...payer, ...own } };
  }

  if (docType === "PAYMENT_RECEIPT") {
    // The entity (DT-03): the account the money landed in, else the invoice it pays.
    const { rows } = await client.query(
      `SELECT r.*, cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm, ${CLIENT_ADDRESS_COLUMNS},
              ta.currency AS account_currency,
              COALESCE(ta.entity_id, (SELECT i.entity_id FROM payment_allocation a JOIN invoice i ON i.invoice_id = a.invoice_id
                                       WHERE a.receipt_id = r.receipt_id AND i.entity_id IS NOT NULL ORDER BY a.allocation_id LIMIT 1)) AS doc_entity_id
         FROM payment_receipt r
         LEFT JOIN client_master cm ON cm.client_id = r.client_id
         ${CLIENT_ADDRESS_JOIN}
         LEFT JOIN treasury_account ta ON ta.treasury_account_id = r.treasury_account_id
        WHERE r.receipt_id = $1`, [recordId]);
    const r = rows[0];
    if (!r) return null;
    // What the receipt pays: allocations onto invoices, oldest invoice first.
    const al = await client.query(
      `SELECT a.amount, i.doc_number, a.invoice_id, i.dossier_id, i.shipment_details_snapshot, d.ref AS file_ref
         FROM payment_allocation a
         LEFT JOIN invoice i ON i.invoice_id = a.invoice_id
         LEFT JOIN dossier_visible d ON d.dossier_id = i.dossier_id
        WHERE a.receipt_id = $1 AND a.amount > 0 ORDER BY i.issued_on, i.doc_number, a.allocation_id`,
      [recordId],
    );
    const allocations = al.rows.map((a) => ({ label: a.doc_number || idSlice(a.invoice_id), amount: Number(a.amount) }));
    // The shipment is its invoices': as the first of them kept it, when they all
    // belong to one file. A payment of several files names its invoices only.
    const [first] = al.rows;
    const oneFile = first && first.file_ref && al.rows.every((a) => a.dossier_id === first.dossier_id);
    const { shipment } = await require("../../operations/_shared/file-facts").forDocument(client, { snapshot: oneFile ? first.shipment_details_snapshot : null });
    return {
      entity_id: r.doc_entity_id || null,
      data: {
        // Numbered when it is posted. One posted before receipts kept their
        // number (DN-04) prints the start of its id, as it always did.
        number: r.doc_number || (r.status === "DRAFT" ? null : idSlice(r.receipt_id)), draft: r.status === "DRAFT",
        date: r.received_on || r.created_at, method: r.method, method_words: RECEIPT_METHOD[r.method] || null,
        amount: Number(r.amount), paid: paidIn(r),
        party: { name: r.client_name || "—", lines: clientLines(r) }, party_address: clientAddress(r),
        allocations, invoice_ref: allocations.map((a) => a.label).join(", ") || null,
        ...(shipment ? { file_ref: first.file_ref, shipment } : {}),
        lines: allocations.length ? allocations.map((a) => ({ label: a.label, amount: a.amount })) : undefined,
        currency: null,
      },
    };
  }

  if (docType === "DEPOSIT_INVOICE") {
    const { rows } = await client.query(
      `SELECT di.*, cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm, ${CLIENT_ADDRESS_COLUMNS}, ${SHIPMENT_COLUMNS}, q.doc_number AS quotation_ref
         FROM deposit_invoice di
         JOIN client_master cm ON cm.client_id = di.client_id
         ${CLIENT_ADDRESS_JOIN}
         LEFT JOIN dossier_visible d ON d.dossier_id = di.dossier_id
         LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
         LEFT JOIN quotation q ON q.quotation_id = di.quotation_id
        WHERE di.deposit_invoice_id = $1`, [recordId]);
    const di = rows[0];
    if (!di) return null;
    const amount = Number(di.amount);
    const [disbursement, service] = [Number(di.disbursement_amount), Number(di.service_amount)];
    return {
      entity_id: di.entity_id,
      data: {
        number: di.doc_number, date: di.issued_on, currency: null, quotation_ref: di.quotation_ref,
        cancelled: !!di.cancelled_at, status: di.cancelled_at ? "CANCELLED" : "ISSUED",
        party: { name: di.client_name || "—", lines: clientLines(di) }, party_ref: di.client_id, party_address: clientAddress(di),
        ...(await shipmentOf(client, di, { issued: true })),
        amount, amount_in_words: amount, pay_to: di.pay_to_account,
        payments: await require("../../finance/deposit_invoice/deposit_invoice.repo").paymentsOn(client, recordId),
        // Nothing when no accepted quotation could say it the day it was issued.
        ...(disbursement + service > 0 ? { covers: { disbursement, service, beyond: amount - disbursement - service, counted: di.vat_counted } } : {}),
        totals: { service_ht: amount, vat_total: 0, total_ttc: amount },
      },
    };
  }

  if (docType === "PROFORMA_ADVANCE") {
    const { rows } = await client.query(
      `SELECT a.*, cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm, ${CLIENT_ADDRESS_COLUMNS}, ${SHIPMENT_COLUMNS},
              COALESCE(je.entity_id, d.entity_id) AS doc_entity_id, ta.currency AS account_currency
         FROM advance a
         LEFT JOIN client_master cm ON cm.client_id = a.client_id
         ${CLIENT_ADDRESS_JOIN}
         LEFT JOIN dossier_visible d ON d.dossier_id = a.dossier_id
         LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
         LEFT JOIN journal_entry je ON je.entry_id = a.entry_id
         -- The account it reached is on its entry, not on the advance.
         LEFT JOIN LATERAL (
           SELECT t.currency FROM journal_line jl JOIN treasury_account t ON t.coa_code = jl.account_code AND t.entity_id = je.entity_id
            WHERE jl.entry_id = a.entry_id AND jl.debit > 0 ORDER BY jl.line_no LIMIT 1
         ) ta ON true
        WHERE a.advance_id = $1`, [recordId]);
    const a = rows[0];
    if (!a) return null;
    const amount = Number(a.amount);
    return {
      entity_id: a.doc_entity_id || null,
      data: {
        number: a.doc_number || idSlice(a.advance_id), date: a.received_on || a.created_at,
        party: { name: a.client_name || "—", lines: clientLines(a) }, party_ref: a.client_id, party_address: clientAddress(a),
        ...(await shipmentOf(client, a, { issued: true })),
        amount, paid: paidIn(a), currency: null,
        ...(Number(a.disbursement_amount) + Number(a.service_amount) > 0 ? { covers: {
          disbursement: Number(a.disbursement_amount), service_ht: Number(a.service_amount) - Number(a.vat_amount), vat: Number(a.vat_amount),
          beyond: amount - Number(a.disbursement_amount) - Number(a.service_amount),
        } } : {}),
        totals: { service_ht: amount, vat_total: 0, total_ttc: amount },
        // As a signature made before 26/12/2026 covers it (canonical.js, v1).
        signed_before: { number: idSlice(a.advance_id), party: { name: a.client_name || "—", lines: [] }, lines: [{ label: "Acompte / Advance payment", qty: 1, unit: amount, amount }] },
      },
    };
  }

  if (docType === "SUPPLIER_INVOICE") {
    const { rows } = await client.query(
      `SELECT si.*, sm.name AS supplier_name, sm.niu AS supplier_niu, sm.address AS supplier_address, sm.city AS supplier_city,
              po.doc_number AS po_doc_number,
              COALESCE(e_p.signatory_name, au_p.full_name) AS posted_by_name,
              e_p.job_title AS posted_by_title,
              c.decimals AS currency_decimals
         FROM supplier_invoice si
         LEFT JOIN supplier_master sm ON sm.supplier_id = si.supplier_id
         LEFT JOIN purchase_order po ON po.po_id = si.po_id
         LEFT JOIN journal_entry je ON je.entry_id = si.entry_id
         LEFT JOIN person_seen au_p ON au_p.user_id = je.created_by
         LEFT JOIN staff_seen e_p ON e_p.employee_id = au_p.employee_id
         LEFT JOIN currency c ON c.code = si.currency
        WHERE si.supplier_invoice_id = $1`,
      [recordId],
    );
    const si = rows[0];
    if (!si) return null;
    const lr = await client.query(
      `SELECT sil.*, tc.rate_percent AS tax_rate_percent
         FROM supplier_invoice_line sil LEFT JOIN tax_code tc ON tc.tax_code_id = sil.tax_code_id
        WHERE sil.supplier_invoice_id = $1 ORDER BY sil.line_no, sil.supplier_invoice_line_id`,
      [recordId],
    );
    const decimals = await decimalsSettling(client, si.currency, Number(si.amount_ttc || 0));
    // Each line's VAT as the bill was entered and posted (15781), and what the
    // supplier receives: the same rules as the ledger, so the paper adds up. One
    // not posted yet says the same totals as after: its approver reads them (INV-35).
    const billRules = require("../../procurement/supplier_invoice/supplier_invoice.rules");
    const vats = billRules.vatByLine(lr.rows, si.vat_total, decimals);
    const worth = billRules.totalsOf(si, lr.rows, decimals);
    const coded = lr.rows.some((l) => l.tax_rate_percent !== null && l.tax_rate_percent !== undefined);
    const toPay = billRules.netPayable(worth);
    return {
      entity_id: si.entity_id,
      data: {
        number: si.doc_number || null, draft: !si.doc_number, date: si.invoice_date || si.created_at, status: si.status, supplier_ref: si.supplier_ref,
        due: si.due_on, po_ref: si.po_doc_number,
        // A bill with no order says why (15973), to whoever approves it from its paper.
        no_po: si.no_po_reason ? { fr: billWithoutOrder.said(si.no_po_reason, si.no_po_note, "fr"), en: billWithoutOrder.said(si.no_po_reason, si.no_po_note, "en") } : null,
        party: { name: si.supplier_name || "—", lines: [si.supplier_address, si.supplier_city, si.supplier_niu && `NIU ${si.supplier_niu}`].filter(Boolean) },
        lines: lr.rows.map((l, i) => ({ label: l.label, qty: Number(l.qty), unit: Number(l.unit_price), amount: billRules.lineHt(l, decimals), vat_amount: vats[i], ...(coded ? { tax_rate: lineTaxRate(l) } : {}) })),
        totals: { service_ht: worth.amount_ht, vat_total: worth.vat_total, wht_total: worth.wht_total, total_ttc: worth.amount_ttc, net_payable: toPay },
        amount_in_words: toPay,
        currency: si.currency || "XAF",
        posted_by_name: si.posted_by_name || null,
        posted_by_title: si.posted_by_title || null,
        currency_decimals: si.currency_decimals !== null && si.currency_decimals !== undefined ? Number(si.currency_decimals) : undefined,
      },
    };
  }

  if (docType === "PURCHASE_ORDER") {
    const { rows } = await client.query(
      `SELECT po.*,
              COALESCE(po.supplier_name, sm.name) AS supplier_name,
              COALESCE(po.supplier_niu, sm.niu) AS supplier_niu,
              COALESCE(po.supplier_address, sm.address) AS supplier_address,
              COALESCE(po.supplier_city, sm.city) AS supplier_city,
              COALESCE(e_i.signatory_name, au_i.full_name) AS issuer_name,
              e_i.job_title AS issuer_title,
              COALESCE(e_a.signatory_name, au_a.full_name) AS approver_name,
              e_a.job_title AS approver_title,
              c.decimals AS currency_decimals
         FROM purchase_order po
         LEFT JOIN supplier_master sm ON sm.supplier_id = po.supplier_id
         LEFT JOIN person_seen au_i ON au_i.user_id = po.issuer_id
         LEFT JOIN staff_seen e_i ON e_i.employee_id = au_i.employee_id
         LEFT JOIN person_seen au_a ON au_a.user_id = po.approver_id
         LEFT JOIN staff_seen e_a ON e_a.employee_id = au_a.employee_id
         LEFT JOIN currency c ON c.code = po.currency
        WHERE po.po_id = $1`,
      [recordId],
    );
    const po = rows[0];
    if (!po) return null;
    // Per-line VAT resolved through the line's tax code, so the printed column
    // and the printed totals agree with what the PO was priced at (10720).
    const lr = await client.query(
      `SELECT poi.*, tc.rate_percent AS vat_rate
         FROM purchase_order_item poi
         LEFT JOIN tax_code tc ON tc.tax_code_id = poi.tax_code_id
        WHERE poi.po_id = $1 ORDER BY poi.line_no NULLS FIRST, poi.po_item_id`,
      [recordId],
    );
    const decimals = await decimalsSettling(client, po.currency, po.total_ttc);
    const amountOf = (l) => round(Number(l.qty) * Number(l.unit_price), decimals);
    const ht = lr.rows.reduce((s2, l) => s2 + amountOf(l), 0);
    const ttc = Number(po.total_ttc) || ht;
    const vat = Number(po.total_vat) || Math.max(0, ttc - ht);
    const withholding = percentOf(ht, po.air_rate, decimals);
    const net = po.net_payable !== null && po.net_payable !== undefined ? Number(po.net_payable) : Math.round((ttc - withholding - Number(po.adv_paid || 0)) * 100) / 100;
    return {
      entity_id: po.entity_id || null,
      data: {
        number: po.doc_number || String(po.po_id).slice(0, 8), draft: !po.doc_number, date: po.created_at, status: po.status,
        currency: po.currency || "XAF",
        delivery_on: po.delivery_on, due_on: po.due_on, delivery_location: po.delivery_location,
        payment_means: po.payment_means, pay_days: Number(po.pay_days || 0),
        air_rate: Number(po.air_rate || 0), adv_paid: Number(po.adv_paid || 0), remarks: po.remarks,
        party: { name: po.supplier_name || "—", lines: [po.supplier_address, po.supplier_city, po.supplier_niu && `NIU ${po.supplier_niu}`].filter(Boolean) }, party_ref: po.supplier_id,
        lines: lr.rows.map((l) => ({ label: l.label, qty: Number(l.qty), unit: Number(l.unit_price), tax: l.vat_rate !== null && l.vat_rate !== undefined ? String(l.vat_rate) : "", amount: amountOf(l) })),
        totals: { service_ht: ht, vat_total: vat, total_ttc: ttc, withholding, net_payable: net },
        amount_in_words: net,
        issuer_name: po.issuer_name || null,
        issuer_title: po.issuer_title || null,
        approver_name: po.approver_name || null,
        approver_title: po.approver_title || null,
        currency_decimals: po.currency_decimals !== null && po.currency_decimals !== undefined ? Number(po.currency_decimals) : undefined,
      },
    };
  }

  if (docType === "PURCHASE_REQUEST") {
    const { rows } = await client.query(
      `SELECT pr.*, u.full_name AS requester,
              COALESCE(e.signatory_name, u.full_name) AS requester_name,
              e.job_title AS requester_title, e.entity_id AS doc_entity_id,
              COALESCE(ea.signatory_name, ua.full_name) AS approver_name, ea.job_title AS approver_title
         FROM purchase_request pr
         LEFT JOIN person_seen u ON u.user_id = pr.requested_by
         LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
         -- Whoever answered last on an approved one: the request keeps no approver of its own.
         LEFT JOIN LATERAL (
           SELECT t.acted_by FROM approval_task t
            WHERE t.entity_ref = 'purchase_request:' || pr.pr_id AND t.status = 'APPROVED' AND pr.status IN ('APPROVED', 'ORDERED')
            ORDER BY t.acted_at DESC NULLS LAST LIMIT 1
         ) done ON true
         LEFT JOIN person_seen ua ON ua.user_id = done.acted_by
         LEFT JOIN staff_seen ea ON ea.employee_id = ua.employee_id
        WHERE pr.pr_id = $1`,
      [recordId],
    );
    const pr = rows[0];
    if (!pr) return null;
    const lr = await client.query("SELECT label, qty, unit_price FROM purchase_request_line WHERE pr_id = $1 ORDER BY line_no NULLS FIRST, purchase_request_line_id", [recordId]);
    const decimals = await decimalsOf(client, null);
    const lines = lr.rows.map((l) => ({ label: l.label, qty: Number(l.qty), unit: Number(l.unit_price), amount: round(Number(l.qty) * Number(l.unit_price), decimals) }));
    const total = lines.reduce((s2, l) => s2 + l.amount, 0);
    return {
      // The requester's employing entity (DT-03): a request has no file.
      entity_id: pr.doc_entity_id || null,
      data: {
        number: pr.doc_number || String(pr.pr_id).slice(0, 8), draft: !pr.doc_number, date: pr.created_at, status: pr.status, department: pr.department,
        party: { name: pr.requester || pr.department || "—", lines: [pr.department].filter(Boolean) }, party_ref: pr.requested_by,
        reason: pr.justification || undefined, lines, totals: { total_ttc: total }, currency: null,
        requester_name: pr.requester_name || null,
        requester_title: pr.requester_title || null,
        approver_name: pr.approver_name || null,
        approver_title: pr.approver_title || null,
      },
    };
  }

  /*
   * §3.5 / owner Q16 — the cash request voucher, at costing parity.
   *
   * WHAT THIS PROJECTION USED TO LEAVE OFF THE PAGE, and why each mattered.
   *
   * `entity_id: null`, exactly the defect the costing had: `resolveEntity`
   * answers null with the FIRST corporate entity by created_at, so on a
   * multi-entity tenant every voucher printed the letterhead, address and tax
   * identifiers of whichever company was created first. It comes from the FILE
   * now, which is the entity whose treasury is paying.
   *
   * NO BUDGET. A voucher is a DRAW against an approved costing (12771), and
   * the page showed the claim with no sight of the budget it consumes — so the
   * approving authority signed "2 650 000" with no way to know whether the
   * file had it. The per-line Budget / Claimed / This request / Remaining set
   * is the same one the worksheet shows on screen, for the same reason.
   *
   * NO REQUISITIONER. The legacy voucher's grid — name, matricule, department,
   * job title — is one of the few parts of that screen worth copying: a cashier
   * at a window matches a face to a row, and "Jean Mballa" alone does not do
   * that. `signatory_name` and `staff_no` come from `employee`, the join every
   * other projection here already makes.
   *
   * NO PAYMENTS. A request paid in two tranches printed as though nothing had
   * moved, so the copy in the file disagreed with the ledger the moment the
   * first franc left.
   *
   * NOTHING SEALED. The three signature boxes were ruled lines, and the three
   * decisions (raised, approved, disbursed) are recorded in the database. They
   * print as seals now, with the ruled boxes kept as the fallback for a voucher
   * nobody has signed yet.
   */
  if (docType === "CASH_REQUEST") {
    const { rows } = await client.query(
      `SELECT cr.*, u.full_name AS requester_login_name, u.email AS requester_email,
              d.ref AS dossier_ref, d.entity_id,
              COALESCE(e_r.signatory_name, u.full_name) AS requester_name,
              e_r.job_title AS requester_title, e_r.department AS requester_department,
              e_r.staff_no AS requester_staff_no,
              co.doc_number AS costing_ref,
              COALESCE(e_v.signatory_name, au_v.full_name) AS validated_by_name,
              e_v.job_title AS validated_by_title,
              COALESCE(e_a.signatory_name, au_a.full_name) AS approved_by_name,
              e_a.job_title AS approved_by_title
         FROM cash_request cr
         LEFT JOIN person_seen u ON u.user_id = cr.requested_by
         LEFT JOIN staff_seen e_r ON e_r.employee_id = u.employee_id
         LEFT JOIN dossier d ON d.dossier_id = cr.dossier_id
         LEFT JOIN costing co ON co.costing_id = cr.costing_id
         LEFT JOIN person_seen au_v ON au_v.user_id = cr.validated_by
         LEFT JOIN staff_seen e_v ON e_v.employee_id = au_v.employee_id
         LEFT JOIN person_seen au_a ON au_a.user_id = cr.approver_id
         LEFT JOIN staff_seen e_a ON e_a.employee_id = au_a.employee_id
        WHERE cr.cash_request_id = $1`,
      [recordId],
    );
    const cr = rows[0];
    if (!cr) return null;

    // The line reader the worksheet itself uses, in `line_no` order — the same
    // rule the costing branch below follows, and for the same reason: a second
    // hand-rolled copy of an existing query is the copy that drifts.
    const crRepo = require("../../costing/cash_request/cash_request.repo");
    const crLines = await crRepo.listLines(client, recordId);
    const payments = await crRepo.listPayments(client, recordId);

    // §3.5 — the voucher footer: Subtotal / VAT / TOTAL PAYABLE, same rule the
    // service applies (lazy require: see the transit-order branch note).
    const crRules = require("../../costing/cash_request/cash_request.rules");
    const decimals = await decimalsSettling(client, cr.currency, cr.amount);
    const totals = crRules.computeTotals(crLines, decimals);

    /*
     * The budget each line draws on, joined by `costing_line_id`.
     *
     * Best-effort and EXCLUDING THIS REQUEST, exactly as the screen reads it:
     * a request must be measured against the budget it is claiming from, not
     * against one that already counts its own claim. A costing that has been
     * deleted, or a ledger read that fails, prints a voucher without the budget
     * columns rather than no voucher at all.
     *
     * These figures are deliberately NOT in the canonical payload (see
     * canonical.js CASH_REQUEST): what a file has left changes as other
     * requests are approved, and hashing a moving number would report an
     * untouched voucher as amended.
     */
    let budgetByLine = new Map();
    let budgetTotals = null;
    // How many times the sheet has been approved. NOT a column on `costing` —
    // it is the count of `costing_approval_snapshot` rows, which is why it is
    // read from the ledger rather than joined for above.
    let liveRevision = null;
    if (cr.costing_id) {
      try {
        const costingService = require("../../costing/costing/costing.service");
        const ledger = await costingService.budget(client, cr.costing_id, { excludeCashRequestId: recordId });
        budgetByLine = new Map((ledger.lines || []).map((l) => [l.costing_line_id, l]));
        budgetTotals = ledger.totals || null;
        liveRevision = ledger.revision;
      } catch (err) {
        logger.warn({ err, cash_request_id: recordId }, "[documents] cash request printed without its budget columns");
      }
    }

    const lines = crLines.map((l) => {
      const b = l.costing_line_id ? budgetByLine.get(l.costing_line_id) : null;
      const claim = crRules.lineClaim(l, decimals);
      return {
        label: l.label,
        costing_line_id: l.costing_line_id || null,
        qty: Number(l.qty || 1),
        unit: Number(l.unit_cost !== null && l.unit_cost !== undefined ? l.unit_cost : l.budget_amount),
        tax: l.vat_percent !== null && l.vat_percent !== undefined ? Number(l.vat_percent) : null,
        is_disbursement: l.is_disbursement === true,
        // Q17: the obligation this line puts on whoever takes the cash. It IS
        // attested — clearing it after approval would erase a duty somebody
        // signed for.
        justification_required: l.justification_required === true,
        amount: Number(l.budget_amount || 0),
        // The claim in the money the voucher is actually paid in (TTC), which
        // is what the budget columns below are measured against.
        claim,
        // Live, never hashed. `null` when there is no budget to read.
        budget: b
          ? {
            approved: Number(b.budget || 0),
            committed: Number(b.committed_elsewhere || 0),
            remaining: Number(b.remaining || 0),
            after: Math.round((Number(b.remaining || 0) - claim) * 100) / 100,
          }
          : null,
      };
    });

    /*
     * The payments, and the balance after each one. Running rather than final,
     * because a voucher paid in tranches is read to answer "how much is left",
     * and a reader should not have to subtract down a column to find out.
     */
    const requested = Number(cr.amount || 0);
    let running = 0;
    const paymentRows = payments.map((p, i) => {
      running = Math.round((running + Number(p.amount || 0)) * 100) / 100;
      return {
        no: i + 1,
        paid_on: p.paid_on || p.created_at,
        amount: Number(p.amount || 0),
        balance: Math.round((requested - running) * 100) / 100,
        memo: p.memo || null,
        received_at: p.received_at || null,
        received_ack_kind: p.received_ack_kind || null,
      };
    });

    return {
      // From the FILE, so a multi-entity tenant prints the right letterhead.
      // An overhead request has no file and falls back to the tenant default.
      entity_id: cr.entity_id || null,
      data: {
        // Numbered when it is approved: until then the page says Draft, not the piece of its id its first signature was made on.
        number: cr.doc_number || idSlice(cr.cash_request_id), draft: !cr.doc_number && !cr.approved_at, unnumbered: { number: idSlice(cr.cash_request_id) }, date: cr.created_at, status: cr.status,
        // A PAIR, never a pre-joined bilingual string — the costing's lesson:
        // a projection that joins the two halves leaves `cfg.language` nothing
        // to decide, and an enum must never reach a person.
        status_words: crRules.statusWords(cr.status),
        amount: requested, dossier_ref: cr.dossier_ref,
        beneficiary: cr.beneficiary, category: cr.category, cost_center: cr.cost_center,
        overhead_justification: cr.overhead_justification, remarks: cr.remarks,
        method: cr.disbursement_method || null,
        method_details: cr.disbursement_details || {},
        // The budget this claim draws on, so the approver can open the sheet
        // the figures came from.
        costing_id: cr.costing_id || null,
        costing_ref: cr.costing_ref || null,
        // The revision it was APPROVED against, falling back to the sheet's
        // current one for a voucher not yet approved.
        // The revision it was APPROVED against, stamped on the request at
        // approval (12771). A voucher not yet approved falls back to the
        // sheet's current one, so the reader always knows which version of the
        // budget the figures in front of them came from.
        costing_revision: cr.costing_revision !== null && cr.costing_revision !== undefined
          ? Number(cr.costing_revision)
          : liveRevision,
        lines,
        totals,
        budget_totals: budgetTotals,
        payments: paymentRows,
        paid_total: running,
        balance: Math.round((requested - running) * 100) / 100,
        party: { name: cr.requester_name || cr.requester_login_name || "—", lines: [cr.requester_email].filter(Boolean) }, party_ref: cr.requested_by,
        // The legacy's requisitioner grid (analysis §1.4) — the part of that
        // screen worth copying.
        requisitioner: {
          name: cr.requester_name || cr.requester_login_name || null,
          staff_no: cr.requester_staff_no || null,
          department: cr.requester_department || null,
          job_title: cr.requester_title || null,
          email: cr.requester_email || null,
        },
        validated_by_name: cr.validated_by_name || null,
        validated_by_title: cr.validated_by_title || null,
        validated_at: cr.validated_at || null,
        approved_by_name: cr.approved_by_name || null,
        approved_by_title: cr.approved_by_title || null,
        approved_at: cr.approved_at || null,
        rejection_reason: cr.rejection_reason || null,
        over_budget_reason: cr.over_budget_reason || null,
        settlement_reason: cr.settlement_reason || null,
        received_by_name: cr.beneficiary || null,
        amount_in_words: totals.total_payable,
        currency: cr.currency || null,
      },
    };
  }

  /*
   * Owner Q16 C — the receipt for ONE instalment.
   *
   * A separate document from the voucher because it records a different fact:
   * the voucher says what was approved, the receipt says what was actually
   * handed over, on a date, and what is still to run. Signed by TWO — the
   * disbursing authority who released it and the person who took it — where
   * the voucher is signed by three.
   *
   * Keyed on the PAYMENT, so a request paid in three tranches produces three
   * receipts with three refs, three seals and three balances. The legacy's
   * single `disbursed_time` on the header is precisely the shape that cannot
   * express this.
   */
  if (docType === "CASH_PAYMENT_RECEIPT") {
    const { rows } = await client.query(
      `SELECT p.*, cr.cash_request_id, cr.doc_number AS request_number, cr.amount AS request_amount,
              cr.currency, cr.beneficiary, cr.approved_at AS request_approved_at,
              cr.disbursement_method, cr.requested_by,
              d.ref AS dossier_ref, d.entity_id,
              COALESCE(e_h.signatory_name, u_h.full_name) AS received_by_name,
              e_h.job_title AS received_by_title, e_h.staff_no AS received_by_staff_no,
              COALESCE(e_p.signatory_name, u_p.full_name) AS paid_by_name,
              e_p.job_title AS paid_by_title,
              COALESCE(e_a.signatory_name, u_a.full_name) AS approved_by_name,
              e_a.job_title AS approved_by_title,
              ta.label AS treasury_account_name
         FROM cash_request_payment p
         JOIN cash_request cr ON cr.cash_request_id = p.cash_request_id
         LEFT JOIN dossier d ON d.dossier_id = cr.dossier_id
         LEFT JOIN person_seen u_h ON u_h.user_id = COALESCE(p.received_by, cr.requested_by)
         LEFT JOIN staff_seen e_h ON e_h.employee_id = u_h.employee_id
         LEFT JOIN person_seen u_p ON u_p.user_id = p.created_by
         LEFT JOIN staff_seen e_p ON e_p.employee_id = u_p.employee_id
         LEFT JOIN person_seen u_a ON u_a.user_id = cr.approver_id
         LEFT JOIN staff_seen e_a ON e_a.employee_id = u_a.employee_id
         LEFT JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id
        WHERE p.cash_request_payment_id = $1`,
      [recordId],
    );
    const p = rows[0];
    if (!p) return null;

    /*
     * Where this instalment sits in the request: everything paid UP TO AND
     * INCLUDING it, and what was still outstanding after it.
     *
     * The order of `cash_request.repo.listPayments`, not `paid_on` alone: two
     * instalments released on one day would otherwise order arbitrarily, and
     * the second could take the number and the balance of a receipt already
     * handed over.
     */
    const { rows: siblings } = await client.query(
      `SELECT cash_request_payment_id, amount
         FROM cash_request_payment
        WHERE cash_request_id = $1
        ORDER BY paid_on, created_at, cash_request_payment_id`,
      [p.cash_request_id],
    );
    let paidToDate = 0;
    let instalmentNo = 0;
    for (let i = 0; i < siblings.length; i += 1) {
      paidToDate = Math.round((paidToDate + Number(siblings[i].amount || 0)) * 100) / 100;
      // Compared against the row's OWN id, not against `recordId`: the latter
      // arrives from a route param, and a uuid typed in upper case matches the
      // `WHERE` above (Postgres compares uuids by value) but would never match
      // a lower-case sibling here — leaving the receipt numbered R1 with a
      // balance summed over every instalment.
      if (siblings[i].cash_request_payment_id === p.cash_request_payment_id) { instalmentNo = i + 1; break; }
    }
    const requestTotal = Number(p.request_amount || 0);

    return {
      entity_id: p.entity_id || null,
      data: {
        // Derived from the request's own reference so the two documents read as
        // one file: DF-2026-0007 / R2. There is no separate counter to keep in
        // step, and a receipt can always be traced back by eye.
        number: `${p.request_number || idSlice(p.cash_request_id)} / R${instalmentNo || 1}`,
        // Paid before its request had a number, as this could happen until 31/12/2026.
        unnumbered: { number: `${idSlice(p.cash_request_id)} / R${instalmentNo || 1}`, request_number: idSlice(p.cash_request_id) },
        instalment_no: instalmentNo || 1,
        instalment_count: siblings.length,
        date: p.paid_on || p.created_at,
        request_id: p.cash_request_id,
        request_number: p.request_number || idSlice(p.cash_request_id),
        request_approved_at: p.request_approved_at || null,
        dossier_ref: p.dossier_ref || null,
        amount: Number(p.amount || 0),
        request_total: requestTotal,
        paid_to_date: paidToDate,
        balance: Math.round((requestTotal - paidToDate) * 100) / 100,
        method: p.disbursement_method || null,
        treasury_account: p.treasury_account_name || null,
        beneficiary: p.beneficiary || null,
        memo: p.memo || null,
        // The counterparty of this movement — whoever took the cash. `party` is
        // the shape canonical.js hashes and the verification portal reads.
        party: {
          name: p.received_by_name || "—",
          lines: [p.received_by_staff_no, p.received_by_title].filter(Boolean),
        },
        party_ref: p.received_by || p.requested_by,
        received_by_name: p.received_by_name || null,
        received_by_title: p.received_by_title || null,
        received_at: p.received_at || null,
        received_ack_kind: p.received_ack_kind || null,
        paid_by_name: p.paid_by_name || null,
        paid_by_title: p.paid_by_title || null,
        approved_by_name: p.approved_by_name || null,
        approved_by_title: p.approved_by_title || null,
        amount_in_words: Number(p.amount || 0),
        currency: p.currency || null,
      },
    };
  }

  /*
   * §3.3 — the costing worksheet.
   *
   * WHAT THIS PROJECTION USED TO GET WRONG, and why each mattered.
   *
   * `entity_id: null`. Every other document that belongs to a corporate entity
   * passes one; this passed null, and `resolveEntity` answers null with
   * `SELECT * FROM corporate_entity ORDER BY created_at LIMIT 1`. So on a
   * multi-entity tenant — which is the shape this product is sold in — the
   * costing printed the letterhead, the address and the tax identifiers of
   * whichever company was created first. It comes from the FILE now, which is
   * the entity whose paper this is.
   *
   * NO COUNTERPARTY. `party` is the shape `canonical.js` hashes and the
   * verification portal reads. Without it a signed costing attested to
   * `party: { name: "" }`, so the one field that says whose file this is was
   * absent from the very payload meant to prove the sheet had not changed.
   *
   * NO SHIPMENT FACTS. A pricer prices the SHIPMENT — a vessel, a route, a
   * B/L, a container count — and the sheet showed a table of charges with none
   * of it. The snapshot comes first for the same reason the transit order's
   * does: an approved sheet must keep citing what it was approved WITH.
   *
   * TOTALS WERE RECOMPUTED. `computeCosting` at print time answers with
   * today's tax rates, so reprinting a sheet approved before a VAT change
   * printed a different total than the copy in the file. 12766 persisted the
   * totals as columns precisely so the stored figures are what prints; the
   * recompute stays only as the fallback for a pre-12766 row that has none.
   *
   * NO VAT OF OURS (16640). The sheet says the planned cost: a service before
   * VAT, a débours with the VAT its supplier charges (12768), which is ours to
   * spend. The VAT a supplier charges on a service of ours is recovered, so it is
   * named apart, with the cash it takes to pay everybody.
   *
   * A sheet submitted before that keeps the figures it was signed with
   * (`paper_totals`): `with_our_vat` prints it as it was, and its seals verify.
   */
  if (docType === "COSTING") {
    const { rows } = await client.query(
      `SELECT c.*,
              d.ref AS dossier_ref, d.entity_id, d.bl_mawb, d.pol, d.pod, d.eta, d.incoterm,
              cm.name AS client_name, cm.niu AS client_niu, cm.rccm AS client_rccm,
              cm.client_id AS party_id, cm.ref AS client_code, ${CLIENT_ADDRESS_COLUMNS},
              cm.phone AS client_phone, cm.email AS client_email,
              cc.name AS attn_name, cc.title AS attn_title, cc.phone AS attn_phone, cc.email AS attn_email,
              st.name_en AS service_name_en, st.name_fr AS service_name_fr,
              rp.name AS rate_provider_name,
              COALESCE(e_v.signatory_name, v.full_name) AS validator_name, e_v.job_title AS validator_title,
              COALESCE(e_vb.signatory_name, vb.full_name) AS validated_by_name, e_vb.job_title AS validated_by_title,
              COALESCE(e_a.signatory_name, ap.full_name) AS approver_name, e_a.job_title AS approver_title,
              cur.decimals AS currency_decimals
         FROM costing c
         LEFT JOIN currency cur ON cur.code = c.currency
         LEFT JOIN dossier d ON d.dossier_id = c.dossier_id
         LEFT JOIN client_master cm ON cm.client_id = d.client_id
         ${CLIENT_ADDRESS_JOIN}
         -- "Attn:" — the client's primary active contact.
         LEFT JOIN LATERAL (
           SELECT k.name, k.title, k.phone, k.email
             FROM client_contact k
            WHERE k.client_id = cm.client_id AND k.is_active
            ORDER BY k.is_primary DESC, k.created_at
            LIMIT 1
         ) cc ON true
         LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
         LEFT JOIN rate_provider rp ON rp.rate_provider_id = d.rate_provider_id
         LEFT JOIN person_seen v  ON v.user_id  = c.validator_id
         LEFT JOIN person_seen vb ON vb.user_id = c.validated_by
         LEFT JOIN person_seen ap ON ap.user_id = c.approver_id
         -- The title is on employee, not on app_user — the join every other
         -- projection in this file makes (CASH_REQUEST, PURCHASE_REQUEST, the
         -- invoice pair). signatory_name is the name a person wants ON PAPER,
         -- which is not always the one they log in under.
         LEFT JOIN staff_seen e_v  ON e_v.employee_id  = v.employee_id
         LEFT JOIN staff_seen e_vb ON e_vb.employee_id = vb.employee_id
         LEFT JOIN staff_seen e_a  ON e_a.employee_id  = ap.employee_id
        WHERE c.costing_id = $1`,
      [recordId],
    );
    const c = rows[0];
    if (!c) return null;

    // The line reader the worksheet itself uses — container type, item code,
    // the line's own VAT rate and its pass-through nature, in `line_no` order.
    // Reading `costing_line` directly here would be a second, poorer copy of a
    // query that already exists, and it is the copy that would drift.
    const costingRepo = require("../../costing/costing/costing.repo");
    const lines = await costingRepo.listLines(client, recordId);

    // Frozen for an approved sheet, live for one still being worked on — the
    // rule the transit order follows above, for the same reason.
    let details = c.shipment_details_snapshot || null;
    // E2E-24: a costing priced for a request has no file yet, so its client and
    // its shipment are the request's. They ride beside `party`, never inside
    // it: `party` is what a seal covers, and a sheet sealed without a client
    // must go on verifying.
    let request = null;
    if (!c.dossier_id && c.quote_request_id) {
      request = await require("../../sales/quote_request/quote_request.facts").load(client, c.quote_request_id);
      if (request && !details) details = await require("../../sales/quote_request/quote_request.paper").shipment(client, request);
    }
    if (!details && c.dossier_id) {
      try {
        const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
        details = await shipmentDetails.forDossier(client, c.dossier_id, { bothLanguages: true });
      } catch (err) {
        // A file whose service type has lost its field set must still PRINT.
        logger.warn({ err, costing_id: recordId }, "[documents] costing printed without shipment details");
      }
    }

    // Lazy require (the transit-order branch's pattern): pulling the costing
    // rules at module load would force every test that mocks this service's
    // collaborators to know about them.
    const rules = require("../../costing/costing/costing.rules");
    const decimals = await decimalsOf(client, c.currency);
    const computed = rules.computeCosting(lines, decimals);
    const before = c.status === "DRAFT" ? null : c.paper_totals || null;
    // 12766 persisted these. The recompute is the fallback for a row written
    // before it, never the preference — see the header.
    const said = before || (c.total_ttc !== null && c.total_ttc !== undefined ? c : null);
    const totals = said
      ? {
        total_ht: Number(said.total_ht || 0),
        vat_total: Number(said.total_vat || 0),
        total_ttc: Number(said.total_ttc || 0),
        disbursement_total: lines.reduce((a, l) => a + (l.is_disbursement ? Number(l.qty) * Number(l.unit_cost) : 0), 0),
        upstream_vat_total: lines.reduce((a, l) => a + (l.is_disbursement || l.vat_not_recovered ? Number(l.upstream_vat_amount || 0) : 0), 0),
      }
      : {
        total_ht: computed.total_ht,
        vat_total: computed.vat_total,
        total_ttc: computed.total_ttc,
        disbursement_total: computed.disbursement_total,
        upstream_vat_total: computed.upstream_vat_total,
      };
    // Beside the totals, never in the seal of a sheet that has none.
    if (!before && computed.recoverable_vat > 0) Object.assign(totals, { recoverable_vat: computed.recoverable_vat, cash_budget: computed.cash_budget });

    // Best-effort, like every other derivation on this path: a sheet whose
    // snapshot cannot be read must still PRINT.
    let amendment = null;
    try {
      const snapshot = await costingRepo.latestSnapshot(client, recordId);
      if (snapshot) {
        const diff = rules.diffLines(snapshot.lines || [], lines, decimals);
        if (diff.has_changes) {
          amendment = { ...diff, since_revision: snapshot.revision, approved_at: snapshot.approved_at };
        }
      }
    } catch (err) {
      logger.warn({ err, costing_id: recordId }, "[documents] costing printed without its amendment summary");
    }

    // Who prepared it and who approves it (CST-08). Read by the module that owns
    // the chain; the moments are said in the company's time, as a seal says its own.
    const { prepared_by: preparedBy, approvals } = await require("../../costing/costing/costing.service").signatories(client, c);
    const timezone = await getSetting(client, "locale", "timezone", "Africa/Douala").catch(() => "Africa/Douala");
    const moment = (at) => (at ? { fr: sealView.stampedAt(at, timezone, "fr"), en: sealView.stampedAt(at, timezone, "en") } : null);

    return {
      entity_id: c.entity_id || null,
      data: {
        // Numbered at its approval (D1, 31/12/2026): until then the page says
        // Draft, and the seal of whoever submitted it covers no number. One that
        // was approved without a number keeps the piece of its id its seals cover.
        number: c.doc_number || (["APPROVED_LOCKED", "UNLOCK_REQUESTED"].includes(c.status) ? String(c.costing_id).slice(0, 8) : null),
        draft: !c.doc_number,
        date: c.created_at,
        status: c.status,
        prepared_by: preparedBy,
        approvals: approvals.map((b) => ({ ...b, at: moment(b.at) })),
        // A PAIR, never a pre-joined bilingual string — the transit order's
        // lesson: a projection that joins the two halves leaves `cfg.language`
        // nothing to decide.
        status_words: rules.statusWords(c.status),
        dossier_ref: c.dossier_ref,
        service: request
          ? { fr: request.service_fr || "", en: request.service_en || "" }
          : { fr: c.service_name_fr || c.service_name_en || "", en: c.service_name_en || c.service_name_fr || "" },
        carrier: c.rate_provider_name || null,
        incoterm: c.incoterm || null,
        bl_mawb: c.bl_mawb || null,
        pol: c.pol || null,
        pod: c.pod || null,
        eta: c.eta || null,
        // The counterparty, in the shape canonical.js hashes and the portal reads.
        party: {
          name: c.client_name || "—",
          lines: clientLines(c),
        },
        // The request first: the file opened from it later is the same shipment.
        party_ref: c.quote_request_id || c.party_id,
        // The fuller client block the costing prints (owner decision, 28 Sep
        // 2026): code, identifiers, address, how to reach them, and who to.
        // Kept OFF `party` — that is the shape canonical.js hashes, and adding
        // to it would change the content hash of every sheet already sealed.
        client_block: request ? costingRequestClient(request) : costingClientBlock(c),
        client: c.client_name || (request && request.company_name) || "",
        request_ref: (request && request.public_ref) || null,
        shipment: details || null,
        validator: c.validator_name,
        validator_title: c.validator_title || null,
        validated_by_name: c.validated_by_name || null,
        validated_by_title: c.validated_by_title || null,
        validated_at: c.validated_at || null,
        approved_by_name: c.approver_name || null,
        approved_by_title: c.approver_title || null,
        approved_at: c.approved_at || null,
        remarks: c.remarks,
        // What moved since the last approval. On paper for the same reason it
        // is on screen: after an unlock somebody is asked to approve the sheet
        // a second time, and three changed lines are a shorter read than
        // fourteen unchanged ones. Derived, never attested — it is deliberately
        // NOT in the canonical payload, because it describes the diff rather
        // than the commitment.
        amendment,
        exchange_rate: Number(c.exchange_rate_to_xaf),
        lines: lines.map((l) => ({
          // `label` is what the line was saved with, and it is what the seal
          // hashes — left exactly as it is. The Dictionary's names ride beside
          // it for the template to print in the sheet's own language.
          label: l.label,
          label_i18n: l.item_label_en || l.item_label_fr
            ? { en: l.item_label_en || null, fr: l.item_label_fr || null }
            : null,
          item_code: l.item_code || null,
          // D10: the equipment a per-container charge was priced FOR. A sheet
          // with "Demurrage" twice and no box named is unreadable — and
          // demurrage IS one line per container type.
          // The code is what a seal hashes, so it stays the code; the name a
          // reader knows rides beside it.
          container_type: l.container_type_code || null,
          container: boxOf(l),
          qty: Number(l.qty),
          unit: Number(l.unit_cost),
          // Nobody has priced it yet (15842): the paper says so in the place of a 0.
          ...(l.price_missing ? { price_missing: true } : {}),
          // The rate the service is sold at. The quotation adds it: it is printed
          // only on a sheet signed when the costing did (`with_our_vat`), and it
          // stays in the seal of every one.
          tax: l.is_disbursement ? null : (l.tax_rate_percent !== null && l.tax_rate_percent !== undefined ? Number(l.tax_rate_percent) : null),
          is_disbursement: l.is_disbursement === true,
          // The VAT its supplier charges us, as an amount. What it does to the
          // cost is the line's nature (costing.rules `lineAmounts`), but for a
          // company that recovers no VAT, whose lines say so (16642). A sheet
          // signed before had it on a débours alone.
          ...(l.vat_not_recovered && Number(l.upstream_vat_amount) > 0 ? { vat_in_cost: true } : {}),
          upstream_vat: (l.is_disbursement || !before) && l.upstream_vat_amount !== null && l.upstream_vat_amount !== undefined
            ? Number(l.upstream_vat_amount)
            : null,
          amount: Number(l.qty) * Number(l.unit_cost),
        })),
        totals,
        ...(before ? { with_our_vat: true } : {}),
        amount_in_words: totals.total_ttc,
        currency: c.currency,
        // The words are in the SHEET's currency, so its minor units decide
        // whether they end "… ET 00/100" (EUR) or not (XAF).
        currency_decimals: c.currency_decimals !== null && c.currency_decimals !== undefined ? Number(c.currency_decimals) : undefined,
      },
    };
  }

  if (docType === "REGIE_ADVANCE") {
    // One payment of a cash request made to somebody who accounts for it: the
    // request, the file and the account come from that payment.
    const { rows } = await client.query(
      `SELECT ra.*, (ra.issued_on + ra.policy_window_days) AS due_on,
              COALESCE(e.signatory_name, u.full_name) AS holder_name, e.staff_no, e.job_title,
              cr.doc_number AS request_number, p.memo, d.ref AS dossier_ref, d.entity_id AS file_entity_id,
              ta.label AS treasury_account_name
         FROM regie_advance ra
         LEFT JOIN person_seen u ON u.user_id = ra.holder_user_id
         LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
         LEFT JOIN cash_request_payment p ON p.regie_advance_id = ra.regie_advance_id
         LEFT JOIN cash_request cr ON cr.cash_request_id = p.cash_request_id
         LEFT JOIN dossier_visible d ON d.dossier_id = cr.dossier_id
         LEFT JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id
        WHERE ra.regie_advance_id = $1`,
      [recordId],
    );
    const ra = rows[0];
    if (!ra) return null;
    const [amount, justified, returned] = [ra.amount, ra.justified_amount, ra.returned_amount].map((v) => Number(v) || 0);
    return {
      entity_id: ra.entity_id || ra.file_entity_id || null,
      data: {
        number: ra.doc_number || idSlice(ra.regie_advance_id), date: ra.issued_on || ra.created_at, due_on: ra.due_on, status: ra.state,
        amount, justified, returned, left: Math.max(sumOf([amount, -justified, -returned], 2), 0), currency: ra.currency || null,
        party: { name: ra.holder_name || "—", lines: [ra.staff_no, ra.job_title].filter(Boolean) }, party_ref: ra.holder_user_id,
        dossier_ref: ra.dossier_ref || null, request_number: ra.request_number || null, treasury_account: ra.treasury_account_name || null, purpose: ra.memo || null,
      },
    };
  }

  if (docType === "WORK_ORDER") {
    const { rows } = await client.query(
      `SELECT wo.*, v.registration, eq.label AS equipment, COALESCE(d.entity_id, v.entity_id) AS doc_entity_id
         FROM work_order wo
         LEFT JOIN vehicle v ON v.vehicle_id = wo.vehicle_id
         LEFT JOIN wms_equipment eq ON eq.wms_equipment_id = wo.wms_equipment_id
         LEFT JOIN dossier d ON d.dossier_id = wo.dossier_id
        WHERE wo.work_order_id = $1`,
      [recordId],
    );
    const wo = rows[0];
    if (!wo) return null;
    const lr = await client.query("SELECT * FROM work_order_part WHERE work_order_id = $1 ORDER BY line_no NULLS FIRST, work_order_part_id", [recordId]);
    const parts = lr.rows.map((p) => ({ label: p.label, qty: Number(p.qty), unit_cost: Number(p.unit_cost) }));
    const cost = wo.cost !== null && wo.cost !== undefined ? Number(wo.cost) : parts.reduce((s2, p) => s2 + p.qty * p.unit_cost, 0);
    return {
      entity_id: wo.doc_entity_id || null,
      data: {
        number: wo.doc_number || idSlice(wo.work_order_id), date: wo.opened_on || wo.created_at, closed_on: wo.closed_on, kind: wo.kind, status: wo.status,
        vehicle: wo.registration || wo.equipment || "—", description: wo.description, parts, cost, currency: null,
      },
    };
  }

  if (docType === "SOP_DOCUMENT") {
    const { rows } = await client.query("SELECT * FROM sop_document WHERE sop_document_id = $1", [recordId]);
    const d = rows[0];
    if (!d) return null;
    /*
     * `sections` is cut from `body_md` at its `##` headings by the SAME helper
     * the contract renderer uses, and for the same reason: what a person edited
     * on screen must be what the printed document is divided into. An SOP with
     * no body renders as a letterhead and a sign-off block with nothing between
     * them — which is exactly the defect 0700 found in contracts, so the screen
     * refuses to render a PDF for an SOP that has no text rather than producing
     * a convincing empty procedure.
     */
    return {
      entity_id: null,
      data: {
        number: d.doc_number || idSlice(d.sop_document_id),
        // Only one in force that says something is signed.
        status: !d.is_active ? "REPLACED" : String(d.body_md || "").trim() ? "IN_FORCE" : "NOT_WRITTEN",
        title: d.title,
        scope: d.scope,
        department: d.department,
        version: d.version_no,
        effective_on: d.effective_on,
        review_on: d.review_on,
        sections: contractArticles(d.body_md).map((a) => ({ ...a, html: plainMd.toHtml(plainMd.spaced(a.body)) })),
        currency: null,
      },
    };
  }

  if (docType === "EMPLOYMENT_CONTRACT") {
    /*
     * The contract engine (14830) composes the document: the contract's own
     * wording, its fields resolved (live while a draft, frozen from issue),
     * merged and rendered to the shape employment-contract.js draws. Required
     * here rather than at the top: the engine reaches back into the HR module,
     * and the template service is loaded by far more than contracts.
     */
    const engine = require("../../hr/hr_contract/hr_contract.engine");
    const loaded = await engine.documentData(client, recordId, { mode: "final" });
    if (!loaded) return null;
    return { entity_id: loaded.entity_id, data: loaded.data };
  }

  // A file's two papers: their facts, and what a signature covers, live beside
  // their modules.
  if (docType === "DELIVERY_NOTE") return require("../../operations/delivery_note/delivery_note.document").data(client, recordId);
  // One file's signed notes in one list: its record is the file (DEL-10).
  if (docType === "DELIVERY_SUMMARY") return require("../../operations/delivery_note/delivery_summary.document").data(client, recordId);
  // The papers of a closed month, and of a file Finance settled.
  if (docType === "BANK_RECONCILIATION") return require("../../master/reconciliation/reconciliation.document").bankReconciliation(client, recordId);
  if (docType === "CASH_COUNT_SHEET") return require("../../master/reconciliation/reconciliation.document").cashCount(client, recordId);
  if (docType === "RECONCILIATION_STATEMENT") return require("../../costing/dossier_reconciliation/dossier_reconciliation.statement").record(client, recordId);
  if (docType === "BANK_AUTHORISATION" || docType === "DUNNING_LETTER") return require("../../../services/documents/company-letter").record(client, docType, recordId);
  if (docType === "TRANSIT_ORDER") return require("../../operations/transit_order/transit_order.document").data(client, recordId);
  if (docType === "EXTRA_CHARGES") return require("../../commercial/extra_charge_simulation/extra_charge_simulation.document").ofFile(client, recordId);
  if (docType === "EXTRA_CHARGE_SIMULATION") return require("../../commercial/extra_charge_simulation/extra_charge_simulation.document").ofSimulation(client, recordId);

  if (docType === "GRN") {
    // The order and the supplier come from the receipt procurement made, when
    // the goods came in on one.
    const { rows } = await client.query(
      `SELECT g.*, d.entity_id AS doc_entity_id, f.ref AS file_ref, c.name AS client_name,
              po.doc_number AS po_number, sm.name AS supplier_name, r.note, ${SLOT("wl")} AS location
         FROM grn_inbound g
         LEFT JOIN dossier d ON d.dossier_id = g.dossier_id
         LEFT JOIN dossier_visible f ON f.dossier_id = g.dossier_id
         LEFT JOIN client_master c ON c.client_id = f.client_id
         LEFT JOIN goods_received_note r ON r.grn_id = g.source_grn_id
         LEFT JOIN purchase_order po ON po.po_id = COALESCE(g.po_id, r.po_id)
         LEFT JOIN supplier_master sm ON sm.supplier_id = po.supplier_id
         LEFT JOIN warehouse_location wl ON wl.location_id = g.putaway_location
        WHERE g.grn_inbound_id = $1`,
      [recordId],
    );
    const g = rows[0];
    if (!g) return null;
    const lr = await client.query("SELECT item, ordered, received, condition FROM grn_line WHERE grn_inbound_id = $1 ORDER BY line_no NULLS FIRST, grn_line_id", [recordId]);
    return {
      entity_id: g.doc_entity_id || null,
      data: {
        number: g.doc_number || idSlice(g.grn_inbound_id), date: g.created_at, po_ref: g.po_number || null, file_ref: g.file_ref || null, client: g.client_name || null,
        qa_status: g.qa_status, supplier: g.supplier_name || null, location: g.location || null, note: g.note || null,
        lines: lr.rows.map((l) => ({ item: l.item, ordered: Number(l.ordered), received: Number(l.received), condition: l.condition || "" })), currency: null,
      },
    };
  }

  if (docType === "GOODS_RECEIVED") {
    const { rows } = await client.query(
      `SELECT grn.*, po.doc_number AS po_doc_number, po.currency AS po_currency,
              sm.name AS supplier_name, sm.address AS supplier_address, sm.city AS supplier_city, sm.niu AS supplier_niu,
              COALESCE(e_r.signatory_name, au_r.full_name) AS received_by_name,
              e_r.job_title AS received_by_title
         FROM goods_received_note grn
         LEFT JOIN purchase_order po ON po.po_id = grn.po_id
         LEFT JOIN supplier_master sm ON sm.supplier_id = po.supplier_id
         LEFT JOIN person_seen au_r ON au_r.user_id = grn.received_by
         LEFT JOIN staff_seen e_r ON e_r.employee_id = au_r.employee_id
        WHERE grn.grn_id = $1`,
      [recordId],
    );
    const g = rows[0];
    if (!g) return null;
    const lr = await client.query("SELECT * FROM goods_received_line WHERE grn_id = $1 ORDER BY line_no NULLS FIRST, grn_line_id", [recordId]);
    return {
      entity_id: g.entity_id || null,
      data: {
        number: g.doc_number || String(g.grn_id).slice(0, 8),
        date: g.received_on || g.created_at,
        po_ref: g.po_doc_number || (g.po_id ? String(g.po_id).slice(0, 8) : null),
        supplier_invoice_ref: g.supplier_invoice_ref,
        supplier: g.supplier_name || "—",
        supplier_lines: [g.supplier_address, g.supplier_city, g.supplier_niu && `NIU ${g.supplier_niu}`].filter(Boolean),
        note: g.note,
        received_by_name: g.received_by_name || null,
        received_by_title: g.received_by_title || null,
        lines: lr.rows.map((l) => ({ item: l.label, ordered: Number(l.ordered), received: Number(l.received), condition: l.condition || "" })),
        currency: g.po_currency || "XAF",
      },
    };
  }

  if (docType === "CYCLE_COUNT_SHEET") {
    const { rows } = await client.query(
      `SELECT cc.*, e.entity_id AS doc_entity_id, COALESCE(e.signatory_name, u.full_name) AS counted_by_name, ${SLOT("wl")} AS location
         FROM cycle_count cc
         LEFT JOIN person_seen u ON u.user_id = cc.counted_by
         LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
         LEFT JOIN warehouse_location wl ON wl.location_id = cc.location_id
        WHERE cc.cycle_count_id = $1`,
      [recordId],
    );
    const cc = rows[0];
    if (!cc) return null;
    const raw = cc.discrepancy;
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.lines) ? raw.lines : []);
    // Discrepancy lines carry inventory_item_id; resolve to a human sku/description.
    const ids = arr.map((l) => l.inventory_item_id).filter(Boolean);
    const nameById = {};
    if (ids.length) {
      const im = await client.query("SELECT inventory_item_id, sku, description FROM inventory_item WHERE inventory_item_id = ANY($1)", [ids]);
      for (const r of im.rows) nameById[r.inventory_item_id] = r.description || r.sku || String(r.inventory_item_id).slice(0, 8);
    }
    const lines = arr.map((l) => ({
      item: l.item || l.label || nameById[l.inventory_item_id] || (l.inventory_item_id ? String(l.inventory_item_id).slice(0, 8) : "—"),
      expected: String(l.expected ?? ""), counted: String(l.counted ?? ""),
      variance: String(l.variance ?? (Number(l.counted || 0) - Number(l.expected || 0))),
    }));
    return { entity_id: cc.doc_entity_id || null, data: { number: cc.doc_number || idSlice(cc.cycle_count_id), date: cc.created_at, location: cc.location || "—", counted_by: cc.counted_by_name || null, lines, currency: null } };
  }

  if (docType === "TRIP_SHEET") {
    const { rows } = await client.query(
      `SELECT d.*, v.registration, COALESCE(e.signatory_name, e.full_name) AS driver_name, COALESCE(dos.entity_id, v.entity_id, e.entity_id) AS doc_entity_id,
              f.ref AS file_ref, c.name AS client_name, ${routeFrom("f")} AS route_from, ${routeTo("f")} AS route_to
         FROM fleet_dispatch d
         LEFT JOIN vehicle v ON v.vehicle_id = d.vehicle_id
         LEFT JOIN staff_seen e ON e.employee_id = d.driver_employee_id
         LEFT JOIN dossier dos ON dos.dossier_id = d.dossier_id
         LEFT JOIN dossier_visible f ON f.dossier_id = d.dossier_id
         LEFT JOIN client_master c ON c.client_id = f.client_id
        WHERE d.fleet_dispatch_id = $1`,
      [recordId],
    );
    const d = rows[0];
    if (!d) return null;
    const read = (v) => (v === null || v === undefined ? null : Number(v));
    const [out, back] = [read(d.odometer_out), read(d.odometer_in)];
    return {
      entity_id: d.doc_entity_id || null,
      data: {
        number: d.doc_number || idSlice(d.fleet_dispatch_id), date: d.check_out_at || d.created_at, returned_on: d.check_in_at,
        vehicle: d.registration || "—", driver: d.driver_name || "—", client: d.client_name || null, file_ref: d.file_ref || null,
        origin: d.route_from || null, destination: d.route_to || null,
        odometer_out: out, odometer_in: back, distance: out === null || back === null ? null : back - out, currency: null,
      },
    };
  }

  if (docType === "PAYSLIP") {
    // Everything the bulletin must state, from one place (14790).
    return require("../../hr/payroll/payslip.document").payslipData(client, recordId);
  }

  if (docType === "SALARY_ADVANCE_AGREEMENT") {
    // The employee's own advance request (14810). The same projection the
    // canonical payload hashes, so the page and the seal cannot disagree.
    return require("../../hr/payroll/advance_request.document").agreementData(client, recordId);
  }

  return null;
}

// A prospect's quotation names a company row and no client: it goes to that company's address.
const QUOTED_TO_SQL = "SELECT CASE WHEN q.client_id IS NULL THEN l.email ELSE cm.email END AS email FROM quotation q LEFT JOIN client_master cm ON cm.client_id = q.client_id LEFT JOIN lead l ON l.lead_id = q.lead_id WHERE q.quotation_id = $1";

// Each sendable docType → the SQL that yields its recipient email from the
// party master (client/supplier/employee) or a CRM lead. $1 is the record id.
const RECIPIENT_SQL = {
  FINAL_INVOICE: "SELECT cm.email FROM invoice i JOIN client_master cm ON cm.client_id = i.client_id WHERE i.invoice_id = $1",
  CREDIT_NOTE: "SELECT cm.email FROM invoice i JOIN client_master cm ON cm.client_id = i.client_id WHERE i.invoice_id = $1",
  QUOTATION: QUOTED_TO_SQL,
  PRO_FORMA: QUOTED_TO_SQL,
  PAYMENT_RECEIPT: "SELECT cm.email FROM payment_receipt r JOIN client_master cm ON cm.client_id = r.client_id WHERE r.receipt_id = $1",
  DEPOSIT_INVOICE: "SELECT cm.email FROM deposit_invoice di JOIN client_master cm ON cm.client_id = di.client_id WHERE di.deposit_invoice_id = $1",
  PROFORMA_ADVANCE: "SELECT cm.email FROM advance a JOIN client_master cm ON cm.client_id = a.client_id WHERE a.advance_id = $1",
  DUNNING_LETTER: "SELECT cm.email FROM company_letter l JOIN client_master cm ON cm.client_id = l.client_id WHERE l.letter_id = $1",
  EXTRA_CHARGES: "SELECT cm.email FROM dossier d JOIN client_master cm ON cm.client_id = d.client_id WHERE d.dossier_id = $1",
  EXTRA_CHARGE_SIMULATION: "SELECT cm.email FROM extra_charge_simulation s JOIN dossier d ON d.dossier_id = s.dossier_id JOIN client_master cm ON cm.client_id = d.client_id WHERE s.extra_charge_simulation_id = $1",
  PURCHASE_ORDER: "SELECT sm.email FROM purchase_order po JOIN supplier_master sm ON sm.supplier_id = po.supplier_id WHERE po.po_id = $1",
  SUPPLIER_INVOICE: "SELECT sm.email FROM supplier_invoice si JOIN supplier_master sm ON sm.supplier_id = si.supplier_id WHERE si.supplier_invoice_id = $1",
  EMPLOYMENT_CONTRACT: "SELECT e.email FROM hr_contract c JOIN employee e ON e.employee_id = c.employee_id WHERE c.hr_contract_id = $1",
  PAYSLIP: "SELECT e.email FROM payroll_run_item i JOIN employee e ON e.employee_id = i.employee_id WHERE i.payroll_run_item_id = $1",
  // Consignee/carrier aren't emailable masters, so resolve to the dossier's
  // client (the served party); the Send prompt stays editable for a different one.
  DELIVERY_NOTE: "SELECT cm.email FROM delivery_note dn JOIN dossier d ON d.dossier_id = dn.dossier_id JOIN client_master cm ON cm.client_id = d.client_id WHERE dn.delivery_note_id = $1",
  DELIVERY_SUMMARY: "SELECT cm.email FROM dossier d JOIN client_master cm ON cm.client_id = d.client_id WHERE d.dossier_id = $1",
  TRANSIT_ORDER: "SELECT cm.email FROM transit_order t JOIN dossier d ON d.dossier_id = t.dossier_id JOIN client_master cm ON cm.client_id = d.client_id WHERE t.transit_order_id = $1",
};

/** Best-effort recipient email for a record, resolved from the party master
 *  (client/supplier/employee) or a CRM lead. Returns null when none is stored →
 *  the caller falls back to a manually-supplied address. */
async function resolveRecipient(client, docType, recordId) {
  if (!recordId || !RECIPIENT_SQL[docType]) return null;
  try {
    const { rows } = await client.query(RECIPIENT_SQL[docType], [recordId]);
    return (rows[0] && rows[0].email) || null;
  } catch { /* @silent:parse — resolving a recipient is a convenience lookup over a
    per-doc-type SQL map; a missing table or a renamed column must degrade to
    "caller supplies `to`", never fail the send. The caller already handles null
    by requiring an explicit recipient. */ }
  return null;
}

/**
 * The signatures a rendered document should carry a QR for, newest first.
 *
 * Revoked rows are excluded: the portal keeps answering "revoked" for a PDF
 * printed before the revocation (that is the whole point of not deleting the
 * row), but a document rendered AFTER it must not advertise a credential the
 * tenant has withdrawn.
 */
async function activeSignatures(client, entityRef) {
  if (!entityRef) return [];
  try {
    const sigRepo = require("../../vault/document_signature/document_signature.repo");
    const rows = await sigRepo.listByRef(client, entityRef);
    return rows.filter((r) => !r.revoked_at);
  } catch (err) {
    // Best-effort by design: a document must still render when the signature
    // table cannot be read. It renders WITHOUT a QR, which is honest — an
    // unverifiable document showing no verification block is correct, and is
    // the failure this whole chapter exists to stop pretending otherwise.
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "could not resolve signatures for render");
    return [];
  }
}

/**
 * The verification block for a document, or null when it carries no signature.
 *
 * An UNSIGNED document gets no QR. That is deliberate and it is the honest
 * answer: there is nothing to verify, so printing a symbol that resolves to a
 * 404 would teach readers that the tenant's QRs do not work — which costs more
 * than the blank space saves.
 */
async function wetPrintBlockFor(client, { entityRef }) {
  if (!entityRef) return null;
  try {
    const { rows: flagRows } = await client.query(
      "SELECT 1 FROM feature_state WHERE feature_key = 'signatures.wet' AND state = 'on' LIMIT 1",
    );
    if (!flagRows[0]) return null;
    const wetRepo = require("../../vault/signature_wet/signature_wet.repo");
    const barcode = require("../../../services/signatures/barcode");
    const job = await wetRepo.openJobForEntity(client, entityRef);
    if (!job) return null;
    return {
      code: job.print_code,
      svg: await barcode.generateSvg(job.print_code),
      reprintNo: job.reprint_no,
    };
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "wet-signature barcode could not be rendered");
    return null;
  }
}

/**
 * The seals a rendered document should carry, in print order.
 *
 * Handed to the template as `data.seals`. A template that does not know about
 * seals simply ignores the key, which is why this can be resolved once here
 * rather than per doc type — the placement decision the guide's delivery table
 * deferred is the TEMPLATE's, and there is now one template making it.
 *
 * Best-effort, like everything else on this path: no seals is the same page a
 * tenant with no signatures gets.
 *
 * A seal goes with its box: one the company does not print (`cfg.boxes`) keeps
 * its seal off the page too. The signature stands, and its code prints at the
 * foot (`verifyBlockFor`).
 */
/**
 * A costing carries ONE seal per decision (submitted, approved) and never more
 * (14190). The service supersedes on unlock and on re-sign, and a unique index
 * forbids a second live seal per decision; this is the last line, so a row that
 * got past both still cannot reach the page. How many boxes print is the
 * approval chain's to say, not the seals' (costing-document, CST-08). Newest
 * wins: `listByRef` returns newest first. Other documents are untouched: two parties
 * can sign one of them for the same reason.
 */
function onePerStep(entityRef, rows) {
  if (!String(entityRef || "").startsWith("costing:")) return rows;
  const seen = new Set();
  return rows
    .slice()
    .sort((a, b) => new Date(b.signed_at) - new Date(a.signed_at))
    .filter((r) => {
      const step = r.sign_reason || r.signature_id;
      if (seen.has(step)) return false;
      seen.add(step);
      return true;
    });
}

async function sealsFor(client, { entityRef, entity, data, cfg, origin = null, signatures = null, env = "live" }) {
  if (!entityRef || !cfg || !cfg.show || !cfg.show.signature) return [];
  try {
    const rows = onePerStep(entityRef, signatures || (await activeSignatures(client, entityRef)))
      .filter((r) => !cfg.boxes || cfg.boxes[paperBoxes.sideOf(r)]);
    if (!rows.length) return [];
    return await sealView.build(client, rows, {
      entity,
      docRef: (data && data.number) || "",
      // The document prints in one language now (never bilingual): the seal
      // takes the same language as the sheet it sits on.
      language: cfg.language === "en" ? "en" : "fr",
      origin,
      // The env this render was minted in. Baked into the seal's QR URL so a
      // sandbox-signed document verifies against sandbox rather than 404ing
      // against live.
      env,
    });
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "seals could not be resolved for render");
    return [];
  }
}

/** Which version it is, once a signed one was corrected: printed under its number, unless the paper says it itself. */
async function versionFor(client, docType, entityRef) {
  const rule = entityRef && paperRules.ruleOf(docType);
  return rule && !rule.says ? require("../../vault/document_signature/signed_paper.repo").version(client, entityRef) : 1;
}

async function verifyBlockFor(client, { entityRef, origin = null, signatures = null, env = "live" }) {
  const rows = signatures || (await activeSignatures(client, entityRef));
  if (!rows.length) return null;
  try {
    return await verifyLink.verifyContext(client, { code: rows[0].verify_code, origin, env });
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "verification block could not be rendered");
    return null;
  }
}

/** Live preview → HTML (no PDF). Real record when recordId + a loader exist, else sample. */
async function preview(client, { docType, entityId, recordId, config, origin = null, language = null, env = "live", variant = null, record = null, sampleMark = false }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  let data = tpl.sampleData;
  let ent = entityId;
  let recEntity = null;
  let real = false;
  /*
   * The ref the verification block is looked up under.
   *
   * Set INSIDE the `if (rec)` — that is, only once a real record has come back
   * from the database — rather than derived from `recordId` at the call site.
   *
   * The first version read `real && recordId ? await verifyBlockFor(…) : null`,
   * and CodeQL was right about it (js/user-controlled-bypass, High): whether a
   * verification block renders is a security-relevant decision, and that
   * expression let a request-body value be the thing deciding it. Hanging the
   * ref off the loaded record inverts it — the guard is now a database result,
   * and `recordId` is only ever part of a VALUE. A null ref returns no block,
   * because `activeSignatures` finds nothing to look up.
   *
   * The behaviour it protects is unchanged and worth stating: a preview that
   * fell back to SAMPLE data must not carry a real document's QR, because the
   * figures on the page would not be the figures that were signed.
   */
  let signedRef = null;
  /*
   * `record`: data a server-side caller has ALREADY composed for a record it
   * loaded itself, never anything from a request body. The contract editor's
   * live preview is the one caller: it renders unsaved wording over the saved
   * contract, so the seals and verify block are the saved record's and the
   * text is the operator's. `record.id` is the id the caller loaded.
   */
  if (record && record.id && record.data) {
    data = record.data;
    ent = record.entity_id || ent;
    recEntity = record.entity_id || null;
    real = true;
    signedRef = `${docType.toLowerCase()}:${record.id}`;
  } else if (record && record.data) {
    data = record.data;
    ent = record.entity_id || ent;
    recEntity = record.entity_id || null;
  } else if (recordId) {
    // `variant`: which printing of a record (a quotation's Full or Extract).
    const rec = await loadRecord(client, docType, recordId, { variant });
    if (rec) {
      data = rec.data;
      // A real record prints on ITS entity's letterhead. The Studio's entity
      // pick used to win, and the PDF of a real invoice came out under another
      // company's name (DT-01). The pick applies to a sample, or to a record
      // that names no entity.
      ent = rec.entity_id || ent;
      recEntity = rec.entity_id || null;
      real = true;
      signedRef = `${docType.toLowerCase()}:${recordId}`;
    }
  }
  // A sample has no language of its own: it is read in the preview's.
  const example = data === tpl.sampleData;
  const { cfg, entity } = await resolveCfg(client, docType, ent, config, { language, recordLanguage: example ? null : recordLanguageFor(docType, data), readerLanguage: readerLanguageFor(docType, data), sheetLanguage: sheetLanguageFor(docType, data) });
  if (example) data = sampleIn(data, cfg.language, entity.legal_name);
  // G2, as `documentSheet` below: a TEST record is marked TEST SANDBOX when it prints,
  // so its preview is too.
  if (real) cfg.watermark = kit.watermarkFor(client, cfg.watermark);
  else if (sampleMark) cfg.watermark = SAMPLE_MARK;
  cfg.wet_print = await wetPrintBlockFor(client, { entityRef: signedRef });
  cfg.version = await versionFor(client, docType, signedRef);
  const verify = await verifyBlockFor(client, { entityRef: signedRef, origin, env });
  // The preview must show the seal the PDF will carry, or the operator checks
  // one document and sends another.
  const seals = await sealsFor(client, { entityRef: signedRef, entity, data, cfg, origin, env });
  const shown = seals.length ? { ...data, seals } : data;
  return {
    html: buildIn(cfg, () => tpl.build(shown, cfg, entity, verify)),
    sample: !real,
    data: shown, // structured data for the native (app-themed) detail view
    language: cfg.language,
    title: tpl.title,
    entity: { entity_id: entity.entity_id || null, legal_name: entity.legal_name, niu: entity.niu, rccm: entity.rccm },
    // Which entity the sheet shows and why (DT-04): the record's own, the one
    // picked, or the first company because nothing named one.
    entity_source: recEntity ? "record" : (ent ? "picked" : "default"),
    /* `suggested_to` was here, and it is gone: it existed to seed the default
       of `window.prompt("Send document to (email):")`, and the composer now
       resolves the recipient properly — with the party's NAME and their
       contacts, not one bare address (see composePrefill). Every preview was
       paying a party-master lookup for it. */
    report: !!tpl.report,
  };
}

/**
 * The language a record's document comes out in for this request: the same
 * chain `preview` and `generate` resolve (the record's own language for a
 * contract, the operator's pick, the reader's, the Studio's, the entity's).
 * The View page names the file and fills the email in this language.
 */
async function documentLanguage(client, docType, rec, language = null) {
  const data = (rec && rec.data) || {};
  const { cfg } = await resolveCfg(client, docType, (rec && rec.entity_id) || null, null, {
    language, recordLanguage: recordLanguageFor(docType, data), readerLanguage: readerLanguageFor(docType, data), sheetLanguage: sheetLanguageFor(docType, data),
  });
  return cfg.language;
}

const SAMPLE_MARK = "SAMPLE";

const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/** The name and the language a paper's signed file goes under: those it was signed in, else the paper's own. */
async function signedName(client, docType, recordId, signedIn = null) {
  const rec = await loadRecord(client, docType, recordId);
  const language = await documentLanguage(client, docType, rec, signedIn);
  return { language, filename: pdfFileName(docType, (rec && rec.data) || {}, language) };
}

/**
 * A record's document as it is shown, printed or sent: `pdf`, the signed file,
 * once everybody has signed it (SIG-03), else `html`, the sheet to print. Print
 * it with `sheetPdf`.
 *
 * The signed file is the same in every language and every printing: it is the
 * paper that was signed, and there is only one.
 *
 * On its own so that a screen showing the pages can build this on its database
 * connection and print it after giving the connection back (shared/http/
 * send-pdf.js): printing takes a second and an organisation has ten.
 */
async function documentSheet(client, args) {
  const signed = await signedPaper().filed(client, args);
  if (!signed) return drawSheet(client, args);
  return { html: null, pdf: signed.buffer, ...(await signedName(client, args.docType, args.recordId, signed.language)), sample: false };
}

/** What `documentSheet` gave, as a PDF. */
const sheetPdf = (sheet) => (sheet.pdf ? Promise.resolve(sheet.pdf) : renderCached(sheet.html));

/** The paper drawn from its record, whatever is on file: what its signed file is made from. */
async function drawPdf(client, args) {
  return pdf.renderHtml((await drawSheet(client, args)).html);
}

/** A record's document drawn from its record: its HTML, its file name and its language. Nothing is stored. */
async function drawSheet(client, { docType, entityId, recordId, origin = null, language = null, env = "live", variant = null }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  const rec = recordId ? await loadRecord(client, docType, recordId, { variant }) : null;
  // A record that does not load is an error, never a sample stored under its
  // ref (DT-09).
  if (recordId && !rec) throw new AppError("NOT_FOUND", `No ${docType} ${recordId}`, 404);
  let data = rec ? rec.data : tpl.sampleData;
  // The record's own entity first (DT-01): the stored copy, and the signatures'
  // artifact hash written from it, must be of the document as issued.
  const ent = (rec && rec.entity_id) || entityId;
  const { cfg, entity } = await resolveCfg(client, docType, ent, null, { language, recordLanguage: rec ? recordLanguageFor(docType, data) : null, readerLanguage: readerLanguageFor(docType, data), sheetLanguage: sheetLanguageFor(docType, data) });
  if (!rec) data = sampleIn(data, cfg.language, entity.legal_name);
  const entityRef = `${docType.toLowerCase()}:${recordId || "adhoc"}`;
  // G2 — sandbox renders are watermarked TEST SANDBOX regardless of config.
  cfg.watermark = rec ? kit.watermarkFor(client, cfg.watermark) : SAMPLE_MARK;
  const signatures = rec ? await activeSignatures(client, entityRef) : [];
  cfg.wet_print = await wetPrintBlockFor(client, { entityRef });
  cfg.version = await versionFor(client, docType, rec ? entityRef : null);
  const verify = await verifyBlockFor(client, { entityRef, origin, signatures, env });
  const seals = await sealsFor(client, { entityRef, entity, data, cfg, origin, signatures, env });
  const html = buildIn(cfg, () => tpl.build(seals.length ? { ...data, seals } : data, cfg, entity, verify));
  // The name to save it under (DOC-11: Settings › Document Templates downloads
  // what it generated), the same one the composer attaches it as.
  return { html, filename: pdfFileName(docType, data, cfg.language), language: cfg.language, sample: !rec, entityRef };
}

/**
 * The PDF of a record, in the Library.
 *
 * Signed by everybody it asks: the signed file, made the first time and never
 * again (vault/document_signature/signed_paper.service). Otherwise a working
 * copy, which the next print replaces. It carries no signature's fingerprint:
 * until 26/12/2026 every print gave its own to the signatures on the paper, so
 * a paper changed after signing still checked as the exact file that was signed.
 *
 * `origin` is the host the QR should resolve on. The HTTP path passes the
 * request's own host; the worker passes the tenant's. See verify-link.js.
 */
async function generate(client, { docType, entityId, recordId, actor, origin = null, language = null, env = "live", variant = null, store = true }) {
  const signed = await signedPaper().filed(client, { docType, recordId, origin, env, actor });
  if (signed) {
    const own = await signedName(client, docType, recordId, signed.language);
    // A copy that is kept nowhere may be a reading copy in another language.
    if (store || !language || language === own.language) {
      return {
        doc_id: signed.doc_id, key: signed.key, public_url: storage.publicUrl(signed.key), content_hash: signed.content_hash,
        buffer: signed.buffer, size: signed.buffer.length, ...own, sample: false, signed: true,
      };
    }
  }
  const { html, filename, language: printed, sample, entityRef } = await drawSheet(client, {
    docType, entityId, recordId, origin, language, env, variant,
  });
  /*
   * `store: false` renders a COPY and keeps nothing (B-09): a translation of an
   * agreement must not take the place of the agreement in the Library.
   *
   * Sample data is never vaulted: it is a picture of the template, not a
   * document, and it is marked so on the page.
   */
  if (!store || sample) {
    const buffer = await renderCached(html);
    return { buffer, size: buffer.length, language: printed, filename, sample };
  }
  const key = `documents/${docType}/${recordId}-${Date.now()}.pdf`;
  const out = await pdf.renderAndStore(client, { html, key, entityRef, docType, actor });
  return { ...out, language: printed, filename };
}

/**
 * The name a person saves or receives the file under: type, number, who, in
 * the document's language ("Invoice FAC-2026-0042, Client SA.pdf",
 * "Contrat, Jean Mballa.pdf"). It used to be the number, or the doc type code
 * when there was none, so a draft contract went out as EMPLOYMENT_CONTRACT.pdf
 * (owner, 16/12/2026). See templates/document-facts.js.
 */
const pdfFileName = (docType, data, language = "en") => {
  const tpl = registry.get(docType);
  return documentFacts.fileName(docType, data, language, { fallbackTitle: tpl && tpl.title });
};

/**
 * The Studio's own sheet: the preview, to be printed and kept nowhere.
 *
 * Generate PDF went through `generate`, which vaults. So a PDF made to check a
 * layout replaced the record's stored copy, on whichever letterhead had been
 * picked, and rewrote the hash its signatures attest to (DT-01); and on sample
 * data it filed an unmarked FCT-2026-0001 addressed to a real company (DT-09).
 * Here it is exactly what the preview shows, unsaved edits included, a sample
 * comes out marked SAMPLE (not on screen, where the tenant's own watermark is
 * being looked at), and nothing is stored or written back.
 */
async function studioSheet(client, { docType, entityId = null, recordId = null, config = null, origin = null, language = null, env = "live", sampleMark = true }) {
  const shown = await preview(client, { docType, entityId, recordId, config, origin, language, env, sampleMark });
  return { html: shown.html, filename: pdfFileName(docType, recordId ? shown.data : { number: `${docType}-SAMPLE` }, shown.language), sample: shown.sample };
}

/** Render a branded PDF from already-computed data (reports / tax filings, which
 *  are parameterized rather than record-based). Resolves the doc's config +
 *  entity, builds via the registry, and vaults the PDF.
 *  `file` = { key, entityRef }: a paper whose own module worked it out from a
 *  record of its own (a bank reconciliation) is filed under that record, and a
 *  second print replaces the first instead of standing beside it. */
async function renderPdfFromData(client, { docType, data, entityId, actor, file = null }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  const { cfg, entity } = await resolveCfg(client, docType, entityId);
  const stamp = Date.now();
  const { entityRef, key } = file || { entityRef: `${docType.toLowerCase()}:${stamp}`, key: `documents/${docType}/${stamp}.pdf` };
  // G2 — sandbox renders are watermarked TEST SANDBOX regardless of config.
  cfg.watermark = kit.watermarkFor(client, cfg.watermark);
  // No verification block: this path renders from computed data under a
  // timestamped ref that no signature can point at. A report is not a signed
  // document, and printing a QR on one would resolve to nothing.
  const html = buildIn(cfg, () => tpl.build(data, cfg, entity, null));
  return pdf.renderAndStore(client, { html, key, entityRef, docType, actor });
}

/**
 * A Praxis AI report (AI-06) as a file, PDF or Word, in the company's document
 * look: the letterhead and kit tokens `resolveCfg` gives every document, in the
 * report's own language, with the Appearance fonts on top. Both formats are
 * drawn from the ONE layout `ai-report.reportLayout` built, so the design pick
 * for every document (DOC-13) restyles this report in the same place.
 *
 * NOT VAULTED. The owner's decision (10/12/2026) was a reference number and no
 * copy: the person keeps the file they downloaded.
 */
async function reportFile(client, { layout, format, fonts = {} }) {
  const aiReport = require("../../../services/documents/templates/ai-report");
  const { cfg, entity } = await resolveCfg(client, "ai_report", null, null, { language: layout.lang });
  const sheet = { ...cfg, fontBody: fonts.body || null, fontDisplay: fonts.display || null };
  if (format === "docx") return aiReport.toDocx(layout, sheet, entity);
  return pdf.renderHtml(aiReport.toHtml(layout, sheet, entity));
}

/**
 * One person's private note on the company's letterhead (My Notes). Only its
 * HTML: the caller prints it once the connection is back, and nothing is
 * vaulted, because the vault is read by others and a note is not.
 */
async function noteHtml(client, { note, lang }) {
  const { resolveContext } = require("../../../services/spreadsheet");
  const { cfg, entity } = await resolveCfg(client, "my_note", null, null, { language: lang });
  const { tenant } = await resolveContext(client);
  return require("../../../services/documents/templates/note").toHtml(note, cfg, entity, { body: tenant.fontBody, display: tenant.fontDisplay });
}

/**
 * The email a document travels in: the wording the composer opens with
 * (registry.emailCopy), in the letterhead every email wears, with the document's
 * own number on it. A type with no wording of its own says only what is attached.
 */
async function coverLetter(client, { docType, title, lang, data, entity }) {
  const fr = lang === "fr";
  const look = await mailBrand(client);
  const style = look.subjectStyle;
  const copy = registry.emailCopy(docType, data, { language: lang, entity, style })
    || { subject: paperSubject({ paper: title, number: documentFacts.docNumber(data), language: lang, style }), body: fr ? "Bonjour,\n\nVous trouverez le document ci-joint." : "Hello,\n\nPlease find the document attached." };
  const mail = {
    lang,
    heading: title,
    reference: documentFacts.docNumber(data) || "",
    preheader: copy.subject,
    lead: String(copy.body).split(/\n{2,}/).filter((p) => p.trim()),
  };
  return {
    subject: copy.subject,
    html: systemMailHtml({ ...mail, brand: { ...look, name: entity.legal_name || look.name } }),
    text: systemMailText(mail),
  };
}

/** Send a document to a recipient: render it, attach the PDF (falling back to
 *  inline HTML if the render fails), then vault a PDF copy (best-effort) and
 *  audit. `to` is resolved from the record where possible (e.g. a proposal's
 *  lead) and otherwise supplied by the caller. */
async function send(client, { docType, entityId, recordId, to, subject, actor = {}, origin = null, language = null }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  if (recordId) await sendable.assertSendable(client, { docType, recordId, rec: await loadRecord(client, docType, recordId) });
  const recipient = to || (await resolveRecipient(client, docType, recordId));
  if (!recipient) throw new AppError("NO_RECIPIENT", "recipient email 'to' is required", 422);
  const shown = await preview(client, { docType, entityId, recordId, origin, language });
  const { html } = shown;
  const lang = shown.language === "en" ? "en" : "fr";
  const title = (tpl.title && (tpl.title[lang] || tpl.title.en || tpl.title.fr)) || docType;

  // Attach the rendered PDF so the recipient gets a real document, not just an
  // inline HTML body. Best-effort: if Puppeteer fails, still send inline.
  let attachments = null;
  try {
    const buffer = await pdf.renderHtml(html);
    if (buffer && buffer.length) attachments = [{ filename: `${docType.toLowerCase()}.pdf`, content: buffer, contentType: "application/pdf" }];
  } catch (err) { /* @silent:storage — the PDF render needs headless Chrome, which is the
    one dependency that is routinely absent on a fresh deploy (see
    doc/PDF_RENDERING_SETUP.md). The email still goes, with the document inline;
    losing the attachment is strictly better than not sending it. But it is a
    fault (audit 08/12): the recipient got no PDF and nothing was logged. */
    logger.warn({ err, docType }, "document emailed without its PDF: the render failed");
    capture(err, { route: `documents/send/pdf-render`, extra: { doc_type: docType } });
  }

  // With the PDF attached, the email is a letter about it. Only when there is no
  // PDF is the sheet itself the body: then it is the only copy they get.
  const letter = await coverLetter(client, { docType, title, lang, data: shown.data || {}, entity: shown.entity || {} });
  await emailSvc.send(client, {
    to: recipient, subject: subject || letter.subject, attachments, language: lang,
    ...(attachments ? { html: letter.html, text: letter.text } : { html }),
    purpose: "NOTIFICATIONS", moduleKey: "MOD-70",
    // §3.5 — every generated document emailed from its record. This is the send
    // point a group most wants bound PER CORPORATE ENTITY, so each company's
    // paperwork leaves from that company's address; `entityId` is what lets
    // `sendpoint.service` answer at that tier rather than tenant-wide.
    sendPoint: "document.share", entityId: entityId || null,
    // Record the source document on the send-log row (e.g. `invoice:<id>`).
    entityRef: entityId || recordId ? `${String(docType).toLowerCase()}:${entityId || recordId}` : null,
  });
  try { await generate(client, { docType, entityId, recordId, actor, language }); } catch { /* @silent:storage —
    the email has already been sent by this point. Filing a vault copy is
    bookkeeping; failing here would report the send as failed and invite somebody
    to send it twice. */ }
  await audit(client, { actorUserId: actor.user_id || null, action: "document.sent", moduleKey: "MOD-70", entityRef: `${docType.toLowerCase()}:${recordId || "adhoc"}`, after: { to: recipient, docType, attached: !!attachments } });
  return { sent: true, to: recipient, docType, attached: !!attachments };
}


/**
 * Everything the composer needs to open on a document, in one round trip.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠  THIS REPLACES `window.prompt("Send document to (email):")`.
 *
 *    That prompt was the entire send UI: one address, no cc, no subject, no
 *    body, no chance to read what was about to go out, and it fired a
 *    transactional system email that never appeared in the sender's own Sent
 *    folder. A document going to a client is CORRESPONDENCE — it belongs in
 *    the thread with everything else that client was told.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ── Why the PDF is vaulted here rather than attached by the client ─────────
 * The composer attaches from the vault by id (`/mail/attachments/from-vault`),
 * so the file has to exist before the draft can reference it. Rendering it here
 * also means the attachment is the SAME artifact the Download button produces
 * and the same one the signature engine writes its artifact hash against —
 * rather than a second render that could differ from what was signed.
 *
 * ── The language is the operator's, chosen at this moment ─────────────────
 * The document, its subject line and its body all come out in one language,
 * decided by the toggle on the document page when they press Send. A French
 * client gets a French sheet under a French subject; that is one decision, made
 * once, and this is where it is applied.
 *
 * ── The counterparty is offered regardless of the caller's party grants ────
 * `signature_request.candidates` resolves who this document is ABOUT — the
 * client on the file, and their contacts. Those addresses come from THIS
 * RECORD, not from a search, so an operations clerk who may raise a transit
 * order but may not browse the client register can still email it to the client
 * it is addressed to. The recipient PICKER is gated separately and stays gated
 * (see mail.service.searchRecipients); this is the one address the document
 * itself supplies.
 */
async function composePrefill(client, { docType, recordId, entityId = null, actor = {}, origin = null, language = null }) {
  const tpl = registry.get(docType);
  if (!tpl) throw new AppError("UNKNOWN_DOC", `No template '${docType}'`, 404);
  if (!recordId) throw new AppError("VALIDATION_ERROR", "record_id is required", 422);

  const rec = await loadRecord(client, docType, recordId);
  if (!rec) throw new AppError("NOT_FOUND", `No ${docType} ${recordId}`, 404);
  await sendable.assertSendable(client, { docType, recordId, rec });
  const data = rec.data;
  const ent = rec.entity_id || entityId;
  const { cfg, entity } = await resolveCfg(client, docType, ent, null, { language, recordLanguage: recordLanguageFor(docType, data), readerLanguage: readerLanguageFor(docType, data), sheetLanguage: sheetLanguageFor(docType, data) });

  // The artifact, vaulted. Not best-effort: a compose window that opens with
  // nothing attached is worse than an error, because the operator will write
  // the covering note, press send, and only then discover the document is
  // missing — by which time it has gone.
  const artifact = await generate(client, { docType, entityId: ent, recordId, actor, origin, language });

  const { subjectStyle: style } = await mailBrand(client);
  const copy = registry.emailCopy(docType, data, { language: cfg.language, entity, style }) || { subject: "", body: "" };

  let counterparty = null;
  try {
    const candidates = require("../../vault/signature_request/signature_request.candidates");
    counterparty = await candidates.counterpartyFor(client, { docType, entityRef: `${docType.toLowerCase()}:${recordId}` });
  } catch (err) {
    /* @silent:parse — the counterparty is a convenience prefill. Losing it
       opens the composer with an empty To field and the operator types or
       searches, which is exactly what happens for a doc type that has no
       counterparty at all. */
    logger.warn({ err: err && err.message, doc_type: docType }, "[documents] compose prefill without a counterparty");
  }

  // One address in `to`, and every address we hold offered beside it. The
  // primary contact wins over the party's generic mailbox when both exist —
  // `candidates` already orders them that way.
  const suggestions = (counterparty && counterparty.signatories) || [];
  const to = (suggestions[0] && suggestions[0].email)
    || (await resolveRecipient(client, docType, recordId))
    || null;

  return {
    doc_type: docType,
    record_id: recordId,
    language: cfg.language,
    vault_id: artifact.doc_id,
    filename: artifact.filename,
    // The real size, so the composer's chip does not read "0.0 MB" for a file
    // the vault row never measured (it has no size column).
    size: artifact.size || null,
    to,
    subject: copy.subject,
    body: copy.body,
    counterparty: counterparty
      ? {
        party_id: counterparty.party_id,
        party_name: counterparty.party_name,
        // `source_ref` is carried through so a later change can attribute the
        // address the same way a signature request does.
        contacts: suggestions.map((c) => ({
          name: c.full_name, email: c.email, role: c.party_role, source_ref: c.source_ref,
        })),
      }
      : null,
  };
}

/**
 * Split a contract body into the articles the template renders.
 *
 * Cuts on `##` headings — the shape both the AI drafter and the template
 * fallback produce (see hr_contract.draft). Text before the first heading is
 * kept as an untitled preamble rather than dropped: a human editing the body is
 * entitled to write a sentence at the top without it silently vanishing from
 * the PDF.
 */
function contractArticles(bodyMd) {
  if (!bodyMd || !String(bodyMd).trim()) return [];
  const out = [];
  let title = null;
  let buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (title || body) out.push({ title: title || "", body });
    buf = [];
  };
  for (const line of String(bodyMd).split(/\r?\n/)) {
    const h = /^\s*#{2,3}\s+(.*\S)\s*$/.exec(line);
    if (h) {
      flush();
      title = h[1];
      continue;
    }
    buf.push(line);
  }
  flush();
  return out.filter((a) => a.title || a.body);
}

module.exports = {
  // Exported for the test that pins it — see tests/unit/contract-draft.
  contractArticles, onePerStep, overrideOnly, resolveDocLanguage, list, getConfig, setConfig, records, preview, documentSheet, drawSheet, sheetPdf, drawPdf, generate, studioSheet, renderPdfFromData, reportFile, noteHtml, send, composePrefill,
  // resolveCfg + watermark: the documents everything-on-the-letterhead seam.
  // renderPdfFromData stamps a timestamped entity_ref, built for one-shot
  // contract PDFs; the reconciliation statement (MOD-76) vaults under a
  // STABLE ref so a re-render re-ups the same row instead of cloning the
  // vault, and it composes the same kit itself. Same seam, chosen ref.
  resolveCfg,
  // The View page (template.view.js): the language a record prints in, and the
  // name its file goes by.
  documentLanguage, recordLanguageFor, pdfFileName,
  // What an email kept as a paper says the time in (quotation.acceptance.js).
  companyTimeZone,
  // Exported for document_signature.service, which needs the SAME record shape
  // the templates render from — hashing anything else would attest to a
  // projection of the document rather than the document (guide §3.6).
  loadRecord };
