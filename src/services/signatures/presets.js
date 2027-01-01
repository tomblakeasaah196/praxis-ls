/**
 * The signature card catalogue and the eligibility funnel
 * (doc/SIGNATURE_ENGINEERING_GUIDE.md §3.3, §3.4).
 *
 * ── The funnel ─────────────────────────────────────────────────────────────
 *
 *   1. DOC-TYPE CEILING    document_vault.types.js — { signable, allowsWet }.
 *                          Code, not tenant-editable. A payslip is never
 *                          wet-signed.
 *          ↓
 *   2. TENANT MENU         setting signature_policy.<DOC_TYPE>
 *                          { allowed: [...], default: "STAMP" }
 *          ↓
 *   3. SENDER, AT DISPATCH one boolean, not a menu:
 *                          allowPaper       → keep or drop PRINT_SIGN
 *          ↓
 *   4. SIGNER CHOICE       the cards the signing page renders.
 *
 * ── Why the sender gets a boolean and not a preset list ────────────────────
 * Every digital card is AES_OTP: STAMP and DRAWN differ in appearance, never in
 * legal weight. A sender picking between them is choosing a LOOK on the
 * signer's behalf — which is precisely the choice the signer was meant to make.
 * The only sender decision that changes the EVIDENCE is whether paper is
 * acceptable. So the control is one checkbox, and the multi-select with its
 * subset validation is gone. (Certified signing through a third-party provider
 * was removed in SET-02 of the Configure review, 10/12/2026: never used.)
 *
 * ⚠ resolveMenu MUST run server-side on every render of the signing page. A
 *   menu resolved once at dispatch and trusted thereafter would keep offering a
 *   card after the tenant turned it off.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { getSetting } = require("../../shared/config/settings");

/**
 * Feature flags that gate individual cards, beyond the tenant menu.
 * Null-prototype: these are indexed by preset_code from the database, and an
 * inherited Object.prototype member would return a FUNCTION rather than the
 * undefined the code expects. Same class as the canonical.js BUILDERS finding.
 */
const CARD_FLAG = Object.assign(Object.create(null), {
  PRINT_SIGN: "signatures.wet",
});

/** Cards a tenant may never enable for a doc type whose ceiling forbids them. */
const CEILING_CARD = Object.assign(Object.create(null), {
  PRINT_SIGN: "allowsWet",
});

async function catalogue(client, { activeOnly = true } = {}) {
  const { rows } = await client.query(
    "SELECT preset_code, label_en, label_fr, blurb_en, blurb_fr, assurance_level, visual_mark, "
      + "assurance_rank, tier_label, is_active, sort_order FROM signature_preset "
      + (activeOnly ? "WHERE is_active " : "")
      + "ORDER BY sort_order, preset_code",
  );
  return rows;
}

async function getPreset(client, code) {
  const { rows } = await client.query("SELECT * FROM signature_preset WHERE preset_code = $1", [code]);
  return rows[0] || null;
}

/**
 * The controlled reason vocabulary, filtered by what it is for.
 *
 * `kind` splits one catalogue into two lists (10784): 'SIGN' is the intent
 * printed on the seal — *Approved for dispatch*, *Goods received* — and
 * 'DECLINE' is why a counterparty refused. One table because it is one
 * settings screen and one place a tenant renames a phrase; two kinds because
 * offering "Goods received" as a decline reason would be nonsense.
 *
 * Defaults to SIGN so every existing caller keeps its meaning: the column was
 * added with `DEFAULT 'SIGN'` and 10772's five rows carry it.
 *
 * `docType`: a kind of paper that has reasons of its own (16740: a quotation is
 * refused for its price or its dates) is offered those alone. Every other kind,
 * and a caller that names none, gets the reasons kept for no kind in particular.
 */
async function reasons(client, { kind = "SIGN", docType = null } = {}) {
  const { rows } = await client.query(
    `SELECT r.reason_code, r.label_en, r.label_fr, r.kind FROM signature_reason r
      WHERE r.is_active AND r.kind = $1
        AND (r.doc_type = $2 OR (r.doc_type IS NULL AND NOT EXISTS (
              SELECT 1 FROM signature_reason own WHERE own.is_active AND own.kind = $1 AND own.doc_type = $2)))
      ORDER BY r.sort_order, r.reason_code`,
    [kind === "DECLINE" ? "DECLINE" : "SIGN", docType],
  );
  return rows;
}

/**
 * Reads back reasons already given: (code, words) => { label_en, label_fr, note }.
 *
 * What is kept is the reason in the language of whoever gave it, then what they
 * typed beside it. Found by its code whatever list it was chosen from and even
 * if it is no longer offered, so a refusal keeps its words when the list
 * changes (QUO-12). Words the list does not know are kept whole, as they are.
 */
async function givenReasons(client) {
  const { rows } = await client.query("SELECT reason_code, label_en, label_fr FROM signature_reason WHERE kind = 'DECLINE'");
  const byCode = new Map(rows.map((r) => [r.reason_code, r]));
  return (code, words) => {
    if (!words) return null;
    const kept = byCode.get(code);
    const stored = kept && [kept.label_en, kept.label_fr].find((label) => words === label || words.startsWith(`${label}: `));
    if (!stored) return { label_en: words, label_fr: words, note: null };
    return { label_en: kept.label_en, label_fr: kept.label_fr, note: words.slice(stored.length + 2) || null };
  };
}

/** Which of `keys` are 'on' for this tenant. One query, not one per flag. */
async function flagsOn(client, keys) {
  if (!keys.length) return new Set();
  const { rows } = await client.query(
    "SELECT feature_key FROM feature_state WHERE feature_key = ANY($1) AND state = 'on'",
    [keys],
  );
  return new Set(rows.map((r) => r.feature_key));
}

/**
 * Resolve the cards a signer may choose from.
 *
 * Returns { cards, default, ceiling, blocked } — `blocked` lists every card that
 * was removed and WHY, for whoever refuses one (`assertAllowed`). No screen
 * shows them: a way to sign that is not available is hidden (SIG-06).
 */
/**
 * Plain language for the evidence a card collects. Never the enum: a document
 * a court reads should not need a glossary (§3.12).
 *
 * A Map, not an object literal: `level` comes off a database row whose value
 * originated in a request body, and `WORDS["constructor"]` on a plain literal
 * is a truthy, callable value that sails past a `|| fallback`.
 */
const ASSURANCE_WORDS = new Map(Object.entries({
  SES: { fr: "Signé depuis votre compte", en: "Signed from your account" },
  AES_OTP: { fr: "Confirmé par un code envoyé à votre e-mail", en: "Confirmed by a code sent to your email" },
  AES_PASSKEY: { fr: "Confirmé par votre empreinte ou votre visage", en: "Confirmed with your fingerprint or face" },
  AES_PASSWORD: { fr: "Confirmé par votre mot de passe", en: "Confirmed with your password" },
  WET: { fr: "Signé à la main, puis rapproché de ce dossier", en: "Signed by hand, then matched back to this record" },
}));

/**
 * Why a card is not on offer, in words.
 *
 * No screen shows a card that is not available (SIG-06); the words travel with
 * the refusal, for whoever has to find out which switch is off.
 *
 * A Map for the same reason as the words above: `reason` is a string that
 * reaches the client from a server-side branch, and a plain literal resolves
 * "constructor" to something truthy.
 */
const BLOCKED_WORDS = new Map(Object.entries({
  NOT_AVAILABLE_FOR_DOC_TYPE: { fr: "Indisponible pour ce type de document", en: "Not available for this kind of document" },
  FEATURE_OFF: { fr: "Pas encore activé pour cet espace de travail", en: "Not switched on for this workspace yet" },
  NOT_ENABLED_BY_TENANT: { fr: "Non proposé pour ce type de document", en: "Not offered for this kind of document" },
  PAPER_NOT_ALLOWED: { fr: "L'expéditeur n'a pas autorisé la signature sur papier", en: "The sender did not allow signing on paper" },
  NOT_IN_MENU: { fr: "Indisponible pour ce document", en: "Not available for this document" },
}));

function blockedWords(reason, language) {
  const pair = BLOCKED_WORDS.get(String(reason || ""));
  if (!pair) return language === "en" ? "Not available" : "Indisponible";
  return language === "en" ? pair.en : pair.fr;
}

function assuranceWords(level, language) {
  const pair = ASSURANCE_WORDS.get(String(level || ""));
  if (!pair) return "";
  return language === "en" ? pair.en : pair.fr;
}

async function resolveMenu(client, { docType, allowPaper = true, language = "en" } = {}) {
  // Required lazily: document_vault.types requires utils/errors, and a top-level
  // cycle through this module would leave AppError undefined at load time.
  const { signaturePolicyFor } = require("../../modules/vault/document_vault/document_vault.types");
  const ceiling = signaturePolicyFor(docType);
  if (!ceiling.signable) {
    throw new AppError("DOC_TYPE_NOT_SIGNABLE", `'${docType}' is not a signable document type.`, 422, { doc_type: docType });
  }

  const all = await catalogue(client);
  const policy = (await getSetting(client, "signature_policy", docType, null)) || {};
  const allowed = Array.isArray(policy.allowed) ? policy.allowed : [];
  const on = await flagsOn(client, Object.values(CARD_FLAG));

  const blocked = [];
  const cards = [];

  /*
   * A blocked entry carries the tenant's OWN label and the reason in words,
   * resolved here. The client used to humanise `preset_code` ("Print sign")
   * and look the reason up in an English-only map — so a tenant that renamed a
   * card saw the rename on the cards it offers and the raw code on the ones it
   * does not, and the French signing page explained itself in English.
   */
  const block = (p, reason, extra = {}) => blocked.push({
    preset_code: p.preset_code,
    label: language === "en" ? p.label_en : p.label_fr,
    reason,
    reason_words: blockedWords(reason, language),
    ...extra,
  });

  for (const p of all) {
    const ceilingKey = CEILING_CARD[p.preset_code];
    if (ceilingKey && !ceiling[ceilingKey]) {
      block(p, "NOT_AVAILABLE_FOR_DOC_TYPE");
      continue;
    }
    const flag = CARD_FLAG[p.preset_code];
    if (flag && !on.has(flag)) {
      block(p, "FEATURE_OFF", { feature: flag });
      continue;
    }
    if (!allowed.includes(p.preset_code)) {
      block(p, "NOT_ENABLED_BY_TENANT");
      continue;
    }
    if (!allowPaper && p.preset_code === "PRINT_SIGN") {
      block(p, "PAPER_NOT_ALLOWED");
      continue;
    }
    cards.push({
      preset_code: p.preset_code,
      label: language === "en" ? p.label_en : p.label_fr,
      blurb: language === "en" ? p.blurb_en : p.blurb_fr,
      tier: p.tier_label,
      assurance_level: p.assurance_level,
      /*
       * The evidence, in words, resolved HERE rather than on the client.
       *
       * The card component's own vocabulary (`signature-vocab.ts`) is the
       * STAFF app's and is English-only — right for a screen behind a login,
       * wrong for the public signing page and the verification portal, where
       * §3.14 requires FR and EN for everything a counterparty reads. The
       * French signing page rendered "Confirmed by a code sent to your email"
       * under "Cachet numérique" until this shipped; caught by rendering it.
       *
       * Sending it with the card means the three surfaces that render this
       * catalogue cannot disagree about the wording, which is the same reason
       * there is one catalogue and not four copies of a label.
       */
      assurance_words: assuranceWords(p.assurance_level, language),
      visual_mark: p.visual_mark,
    });
  }

  // An empty menu is a configuration error the sender must see AT DISPATCH —
  // not a signing link the counterparty opens to find nothing they can do.
  if (!cards.length) {
    throw new AppError(
      "EMPTY_SIGNATURE_MENU",
      `No signature method is available for '${docType}'.`,
      422,
      { doc_type: docType, blocked },
    );
  }

  const preferred = typeof policy.default === "string" ? policy.default : null;
  return {
    cards,
    default: cards.some((c) => c.preset_code === preferred) ? preferred : cards[0].preset_code,
    ceiling,
    blocked,
  };
}

/**
 * Gate a chosen card against the resolved menu. Separate from resolveMenu so a
 * caller cannot accidentally validate against a menu it built itself with
 * different arguments.
 */
function assertAllowed(menu, presetCode) {
  if (!menu.cards.some((c) => c.preset_code === presetCode)) {
    const why = (menu.blocked.find((b) => b.preset_code === presetCode) || {}).reason || "NOT_IN_MENU";
    throw new AppError(
      "PRESET_NOT_ALLOWED",
      `Signature method '${presetCode}' is not available for this document (${why}).`,
      422,
      { preset_code: presetCode, reason: why, available: menu.cards.map((c) => c.preset_code) },
    );
  }
  return menu.cards.find((c) => c.preset_code === presetCode);
}

module.exports = { catalogue, getPreset, reasons, givenReasons, resolveMenu, assertAllowed, assuranceWords, blockedWords, CARD_FLAG, CEILING_CARD };
