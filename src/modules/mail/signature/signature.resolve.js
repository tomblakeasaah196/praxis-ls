/**
 * Signature block model — PURE.
 *
 * Modelled on entity-letterhead.service.js: the operator chooses which blocks
 * appear, the CONTENT is derived. A missing P.O. Box must not leave a dangling
 * separator, which is why every join goes through `join()` rather than
 * interpolating fields into a template string.
 *
 * PHONE PRECEDENCE (Q14, resolved). This file used to carry a note saying desk
 * and mobile were typed by the user because `employee` had no phone columns,
 * and that if the gap were ever closed the fix was to prefer `employee.phone_*`
 * and fall back to the profile. `12759` added the columns; this is that fix.
 *
 * The order is PROFILE first, then employee — the opposite of what that note
 * said, and deliberately. The employee row is the master record, but the
 * profile value is an explicit personal override someone typed for their
 * signature specifically: a person whose desk number is the switchboard and
 * whose signature should show their direct line has no other way to say so.
 * Reading employee first would silently overwrite that the moment HR filled a
 * number in. Blank is not an override, so anyone who never typed one simply
 * gets HR's.
 */
"use strict";

const crypto = require("crypto");
const { formatSignerName } = require("../../../services/signatures/names");
const statutory = require("./signature.statutory");

const join = (parts, sep = " · ") =>
  parts.map((p) => (p === null || p === undefined ? "" : String(p).trim())).filter(Boolean).join(sep);

const pick = (lang, fr, en) => (lang === "fr" ? fr || en : en || fr) || "";

const CLASSIC_LAYOUT = {
  kind: "classic",
  width_px: 650,
  height_px: 325,
  brand_color: "#0f4c81",
  accent_color: "#c9a227",
  show_logo: true,
  show_motto_bar: true,
  show_legal: false,
};

function hex(c) {
  const s = String(c || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return null;
}

/**
 * A country as a reader names it. Addresses store an ISO code ("CM"), and a
 * signature reading "Douala, CM" is a form field, not an address. Anything that
 * is not a two-letter code is already a name and is kept as typed.
 */
function countryName(value, lang) {
  const s = String(value || "").trim();
  if (!/^[A-Za-z]{2}$/.test(s)) return s || null;
  try {
    return new Intl.DisplayNames([lang === "fr" ? "fr" : "en"], { type: "region" }).of(s.toUpperCase()) || s;
  } catch {
    /* @silent:parse an unknown region code still reads better as itself than as nothing */
    return s;
  }
}

/** The default label of an office on a signature with more than one. Only the
 *  registered office has one; any other address is named by the tenant. */
const DEFAULT_OFFICE_LABEL = {
  REGISTERED: { en: "Head Office", fr: "Siège social" },
};

/**
 * The offices a signature shows, as display rows.
 *
 * An address with a P.O. Box takes two rows, the street and then the box with
 * the town, as the card always drew them. One without takes a single row. A
 * label is printed only when there is more than one office: a lone address
 * needs no name, and a tenant with one address gets exactly the card it had.
 */
function officesOf(entity, language) {
  const rows = Array.isArray(entity.offices) && entity.offices.length
    ? entity.offices
    : [{
      type: "REGISTERED",
      line1: entity.street_line || entity.address_line,
      po_box: entity.po_box,
      postal_code: entity.postal_code,
      city: entity.city,
      country: entity.country,
    }];
  const many = rows.length > 1;
  return rows.map((a) => {
    const street = join([a.line1, a.line2], ", ");
    const town = join([a.postal_code, a.city], " ");
    const country = countryName(a.country, language);
    const lines = a.po_box
      ? [street, join([a.po_box, town, country], ", ")]
      : [join([street, town, country], ", ")];
    const own = language === "fr" ? (a.label_fr || a.label_en) : (a.label_en || a.label_fr);
    const fallback = (DEFAULT_OFFICE_LABEL[a.type] || {})[language] || null;
    return {
      label: many ? (String(own || "").trim() || fallback) : null,
      lines: lines.filter(Boolean),
    };
  }).filter((o) => o.lines.length);
}

/** Two spellings of one number are one number. */
const digits = (v) => String(v || "").replace(/[^\d]/g, "");

function httpsUrl(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s)) return s;
  return null;
}

/**
 * @param {object} input
 * @param {object} [input.employee]   { full_name, job_title, department }
 * @param {object} [input.user]       { full_name }
 * @param {object} [input.entity]     corporate_entity row + address_line, po_box, phone, website, logo_url
 * @param {object} [input.profile]    user_signature_profile row
 * @param {object} [input.template]   signature_template row
 * @param {object} [input.mailbox]    { email_address }
 * @param {object} [input.identity]   { purpose, from_address } — SYSTEM renders;
 *                                    `document: true` under a document sent to a client
 * @param {object} [input.team]       { label, signed_by }: a SHARED mailbox's render
 * @param {'en'|'fr'} lang
 */
function resolve(input = {}, lang = "en") {
  const language = lang === "fr" ? "fr" : "en";
  const template = input.template || {};
  const layout = { ...CLASSIC_LAYOUT, ...(template.layout || {}) };
  const copy = language === "fr" ? (template.copy_fr || {}) : (template.copy_en || {});
  const employee = input.employee || {};
  const user = input.user || {};
  const profile = input.profile || {};
  const entity = input.entity || {};
  const mailbox = input.mailbox || {};
  const identity = input.identity || {};
  const system = Boolean(input.system);

  /*
   * TEAM renders: mail sent from a SHARED mailbox (info@, operations@).
   *
   * The mailbox speaks, not the person who happened to answer it. Until this
   * existed a message from info@ carried the sender's personal signature with
   * only the email line swapped, so two colleagues answering the same box sent
   * two different signatures and each one handed their mobile and WhatsApp to
   * whoever wrote to the generic address.
   *
   * So a team render takes the SYSTEM render's privacy rules (no person, no
   * personal number of any kind) and puts the mailbox's own label where the
   * name goes. The one personal fact it may carry is a "Sent by" line, and only
   * when the sender chose that for this message (`signed_by`).
   */
  const team = !system && input.team
    ? { label: String(input.team.label || "").trim() || null, signed_by: input.team.signed_by || null }
    : null;
  const impersonal = system || Boolean(team);

  // Printed AS TYPED with the surname in capitals ("Joel EFALA"), the rule
  // sealed documents follow (services/signatures/names.js). A signatory name
  // HR typed that way passes through unchanged; a full name gets the same
  // treatment a seal gives it. The card no longer capitalises the whole line.
  const rawName = impersonal ? null : (employee.full_name || user.full_name || null);
  const fullName = rawName ? (formatSignerName(rawName) || null) : null;
  const sentBy = team && team.signed_by
    ? (language === "fr" ? `Envoyé par ${team.signed_by}` : `Sent by ${team.signed_by}`)
    : null;
  const jobTitle = team ? sentBy : (system ? null : (employee.job_title || null));
  // Under a document sent to a client (E2E-26) the sender's department is
  // the company's internal org chart ("Top Management"), not something the
  // client reads: the name and the job title say who wrote.
  const department = system
    ? departmentLabel(identity.purpose, language)
    : (team || identity.document === true ? null : (employee.department || null));

  // The SENDING MAILBOX wins, and that ordering is load-bearing rather than
  // incidental. `employee.email` is the address HR holds; the mailbox is the
  // address the message is actually going out from. When they differ — someone
  // sending from a shared ops@ or billing@ box — a signature that printed the
  // HR address would contradict the From header the recipient can see, and
  // "reply to the address in the signature" would land somewhere nobody reads.
  // So the employee address is the fallback, not the source: it fills the line
  // in a preview or a batch render, where there is no mailbox to speak of.
  const email = mailbox.email_address
    || employee.email
    || identity.from_address
    || null;

  // A SYSTEM or TEAM render never carries a person's numbers: the company
  // line in the corporate block is the number to call.
  // Override → master → blank; see PHONE PRECEDENCE in the header.
  const phoneDesk = impersonal ? null : (profile.phone_desk || employee.phone_desk || null);
  const mobile = impersonal ? null : (profile.phone_mobile || employee.phone_mobile || null);
  // The same number typed as desk AND mobile printed it twice on one row.
  const same = mobile && phoneDesk && digits(mobile) !== "" && digits(mobile) === digits(phoneDesk);
  const phoneMobile = same ? null : mobile;
  const whatsapp = impersonal ? null : (profile.whatsapp || null);
  const credentials = impersonal ? null : (profile.credentials || null);
  const bookingUrl = impersonal ? null : httpsUrl(profile.booking_url);

  const companyName = entity.legal_name || entity.trading_name || null;
  const addressLine = join(
    [entity.address_line, entity.po_box, join([entity.postal_code, entity.city], " "), countryName(entity.country, language)],
    ", ",
  ) || null;
  // The card gives the street and the P.O. Box their own rows with their own
  // icons, so it needs them apart. `address_line` above stays the single joined
  // string the email table has always rendered — two consumers, two shapes, one
  // set of inputs.
  const streetLine = entity.street_line || entity.address_line || null;
  const poBoxLine = join(
    [entity.po_box, join([entity.postal_code, entity.city], " "), countryName(entity.country, language)],
    ", ",
  ) || null;
  const offices = officesOf(entity, language);
  const companyPhone = entity.phone || null;
  const website = entity.website || null;

  // TWO logo values, deliberately.
  //
  // `logo_url` is what the EMAIL table embeds, and must stay an absolute HTTPS
  // URL: a data URI in an <img src> is stripped by Gmail and blocked by Outlook
  // on the web, so inlining bytes there would replace a working logo with a
  // broken-image icon. `logo_data` is what the CARD renders, where the opposite
  // is true — headless Chromium has no page origin, so only inlined bytes load.
  //
  // The caller resolves the bytes (signature.service, via brand-logo.service)
  // because this module is pure and must not touch storage.
  const logoUrl = httpsUrl(entity.logo_url || entity.logo_light_ref);
  const logoData = input.logo || logoUrl || null;

  // A German company prints its own line under the signature, whatever the
  // template says (signature.statutory). This one would add the share capital,
  // and with it a duty to state the contributions still unpaid.
  const legalLine = layout.show_legal && !entity.statutory
    ? join([
      entity.legal_form,
      entity.share_capital
        ? (language === "fr"
          ? `au capital de ${entity.share_capital} ${entity.share_capital_currency || ""}`.trim()
          : `share capital ${entity.share_capital} ${entity.share_capital_currency || ""}`.trim())
        : null,
      entity.rccm ? `RCCM ${entity.rccm}` : null,
      entity.niu ? `NIU ${entity.niu}` : null,
    ]) || null
    : null;

  const motto = pick(language, copy.motto, copy.motto) || "";
  // The two notices under the card. A language left blank borrows the other
  // one's: a legal notice in English beats no notice on a French email.
  const other = language === "fr" ? (template.copy_en || {}) : (template.copy_fr || {});
  const confidentiality = String(copy.confidentiality || other.confidentiality || "").trim();
  const notice = String(copy.notice || other.notice || "").trim();

  const contactLine = join([
    phoneDesk && (language === "fr" ? `Tél. ${phoneDesk}` : `T ${phoneDesk}`),
    phoneMobile && (language === "fr" ? `Port. ${phoneMobile}` : `M ${phoneMobile}`),
    email,
  ]);

  // What a German company must still fill in, for signature.gaps.
  const lawful = statutory.toFix(entity);

  const personLine = team
    ? (team.label || companyName)
    : join([fullName, credentials]);

  return {
    language,
    system,
    team: Boolean(team),
    // Carried so a "missing P.O. Box" gap can link to THIS entity's dossier
    // rather than to the entity list for the reader to find it again.
    entity_id: entity.entity_id || null,
    ...(lawful ? { statutory: lawful } : {}),
    kind: layout.kind || "classic",
    width_px: Number(layout.width_px) || 650,
    height_px: Number(layout.height_px) || 325,
    brand_color: hex(layout.brand_color) || CLASSIC_LAYOUT.brand_color,
    accent_color: hex(layout.accent_color) || CLASSIC_LAYOUT.accent_color,
    // Either representation counts: the card can show a logo the email table
    // cannot, and gating both on the HTTPS-only value is what made `show_logo`
    // false for every tenant whose logo is a storage key — which is all of them.
    show_logo: layout.show_logo !== false && Boolean(logoData || logoUrl),
    show_motto_bar: layout.show_motto_bar !== false && Boolean(motto),
    show_legal: Boolean(layout.show_legal) && Boolean(legalLine),
    person: {
      // Carried for the same reason `entity_id` is, one field up: a gap in the
      // person's OWN record ("no job title") has to link to that person's
      // dossier, and `/hr/employees` without it is a list of everyone.
      employee_id: employee.employee_id || null,
      full_name: fullName,
      job_title: jobTitle,
      department,
      credentials,
      person_line: personLine || null,
    },
    contact: {
      email,
      phone_desk: phoneDesk,
      phone_mobile: phoneMobile,
      whatsapp,
      booking_url: bookingUrl,
      contact_line: contactLine || null,
    },
    company: {
      // The `entity_address` row the street line and P.O. Box were read from,
      // so a gap in either can open THAT row's modal rather than the tab it
      // sits on. Null when the entity has no address row at all — which is the
      // case where the link means "create one" (signature.gaps).
      address_id: entity.addr_id || null,
      legal_name: companyName,
      address_line: addressLine,
      phone: companyPhone,
      website,
      logo_url: logoUrl,
      logo_data: logoData,
      street_line: streetLine,
      po_box_line: poBoxLine,
      // Every office the signature shows, each with its own rows and, when
      // there is more than one, its label. The card draws these.
      offices,
      legal_line: legalLine,
      motto: motto || null,
      confidentiality: confidentiality || null,
      notice: notice || null,
    },
    empty: [
      !fullName && !impersonal ? "full_name" : null,
      !jobTitle && !impersonal ? "job_title" : null,
      !email ? "email" : null,
      !companyName ? "company" : null,
    ].filter(Boolean),
  };
}

function departmentLabel(purpose, lang) {
  const map = {
    OPERATIONS: { en: "Operations", fr: "Exploitation" },
    BILLING: { en: "Billing", fr: "Facturation" },
    SUPPORT: { en: "Customer Support", fr: "Service client" },
    HR: { en: "Human Resources", fr: "Ressources humaines" },
    DOCUMENTS: { en: "Documents", fr: "Documents" },
    NOTIFICATIONS: { en: null, fr: null },
  };
  const row = map[String(purpose || "").toUpperCase()];
  if (!row) return null;
  return lang === "fr" ? row.fr : row.en;
}

/**
 * Hash of every input the render depends on. A mismatch means the cache is
 * stale. Includes versions/updated_at rather than the rendered text, so a
 * promotion invalidates without anyone having to compare HTML.
 */
function sourceHash(parts) {
  const h = crypto.createHash("sha256");
  h.update(JSON.stringify(parts === null || parts === undefined ? {} : parts));
  return h.digest("hex");
}

/** Plain text of a resolved model — what the PNG parity test compares against. */
function textContent(model) {
  if (!model) return "";
  const p = model.person || {};
  const c = model.contact || {};
  const co = model.company || {};
  return [
    p.person_line,
    p.job_title,
    p.department,
    c.contact_line,
    c.whatsapp && `WhatsApp ${c.whatsapp}`,
    c.booking_url,
    co.legal_name,
    co.address_line,
    co.phone,
    co.website,
    co.legal_line,
    co.motto,
    co.notice,
    co.confidentiality,
  ].map((x) => (x === null || x === undefined ? "" : String(x).trim())).filter(Boolean).join("\n");
}

module.exports = {
  resolve, sourceHash, textContent, join, departmentLabel, countryName, officesOf, CLASSIC_LAYOUT,
};
