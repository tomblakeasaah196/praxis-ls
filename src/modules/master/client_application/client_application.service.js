/**
 * The Account Opening Form B2B (owner, 18/12/2026; migration 15620).
 *
 * A company applies to become a client through its supplier's link, signs
 * with a code sent to its email, and the Clients approval chain decides.
 *
 *   form        one per corporate entity: its general link and its settings
 *               (the declaration and payment line in three languages, who
 *               else is emailed, the SEPA creditor ID, the terms page), and
 *               since 15750 what the form asks: fields taken off or renamed,
 *               the documents, its own questions, by the client's country
 *               (packages/shared/rules/account-opening-form.js).
 *   create      a stranger saves the answers: AWAITING_SIGNATURE, with a
 *               private follow-up link only they hold.
 *   documents   they attach the papers section 4 asks for.
 *   sign        the signature programme's code and mark (the same as a
 *               quotation's), over the hash of the answers and the papers.
 *   submitted   the company becomes a client in PENDING_REVIEW, its papers
 *               are filed on it, the clients it resembles are noted, and the
 *               `client.account_opening` chain starts (CEO by default).
 *   approved    the client is ACTIVE, its papers verified, its IBAN filed,
 *               and its signatory invited to the client portal.
 *   returned    back to the applicant with a reason, to correct and sign again.
 *   rejected    the pending client is removed (or deactivated, if anything
 *               was already raised against it) and the applicant is told.
 *
 * Every email goes out after the change commits, from the worker
 * (client_application.mail.js), stamped as it leaves so a retry never sends
 * twice; a mail failure never costs an application.
 *
 * THE PUBLIC CALLS ARE PINNED TO LIVE by their routes. Every refusal a
 * stranger can provoke with a token is the same 404, so nothing can be
 * enumerated.
 */
"use strict";

const crypto = require("crypto");
const { clientApplication: shared } = require("@praxis/shared");
const legalForms = require("@praxis/shared/data/legal-forms");
const countries = require("@praxis/shared/data/countries");
const repo = require("./client_application.repo");
const rules = require("./client_application.rules");
const document = require("./client_application.document");
const events = require("./client_application.events");
const alerts = require("./client_application.alerts");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const paperLanguage = require("../../../services/documents/paper-language");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");
const { config } = require("../../../config/env");

const notFound = () => new AppError("NOT_FOUND", "This link is no longer active. Please ask for a new one.", 404);

/* ── The follow-up link ───────────────────────────────────────────────────────
 *
 * The applicant's private link is DERIVED, not random: an HMAC of the
 * application's id under the server's secret. Only its SHA-256 is stored, as
 * the careers and papers links store theirs, so a database read alone opens
 * nothing; and the worker can put the same link in every later email (sent
 * back, approved) without ever having kept the plaintext.
 */
function followToken(applicationId) {
  const secret = String(config.JWT_ACCESS_SECRET || "");
  if (secret.length < 16) throw new AppError("SERVER_MISCONFIGURED", "The server cannot issue links right now.", 503);
  return crypto.createHmac("sha256", secret).update(`account-opening:${applicationId}`).digest("base64url");
}

/* ── The form (staff) ─────────────────────────────────────────────────────── */

/** Every company the form can speak for, with its form's settings when it has one. */
async function companies(client) {
  const rows = await repo.companies(client);
  const named = await repo.people(client, rows.flatMap((r) => r.notify_user_ids || []));
  const who = new Map(named.map((p) => [String(p.user_id), p]));
  return rows.map((r) => ({
    entity_id: r.entity_id,
    code: r.code,
    legal_name: r.legal_name,
    trading_name: r.trading_name,
    country_code: r.country_code,
    default_language: r.default_language,
    has_form: Boolean(r.link_token),
    link_token: r.link_token || null,
    is_enabled: r.link_token ? r.is_enabled !== false : null,
    customised: r.customised === true,
    notify_people: (r.notify_user_ids || []).map((id) => who.get(String(id))).filter(Boolean),
    settings: r.link_token
      ? {
        declaration_eu: r.declaration_eu || {},
        declaration_other: r.declaration_other || {},
        payment_note: r.payment_note || {},
        notify_emails: r.notify_emails || [],
        notify_user_ids: r.notify_user_ids || [],
        sepa_creditor_id: r.sepa_creditor_id || null,
        terms_doc_key: r.terms_doc_key || null,
      }
      : null,
  }));
}

/** The company's form, made on first use with a fresh link. */
async function ensureForm(client, { entityId, actor = {} }) {
  const existing = await repo.form(client, entityId);
  if (existing) return existing;
  const { rows } = await client.query("SELECT entity_id FROM corporate_entity WHERE entity_id = $1", [entityId]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "Company not found", 404);
  const row = await repo.insertForm(client, {
    entity_id: entityId,
    link_token: rules.newLinkToken(),
    updated_by: await resolveActorId(client, actor.user_id),
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.FORM_CREATED, moduleKey: events.MODULE, entityRef: `corporate_entity:${entityId}`, after: { link: "created" } });
  return row;
}

/** Save a company's settings. The wording is the company's; the defaults fill what it leaves out. */
async function updateForm(client, { entityId, data, actor = {} }) {
  return atomically(client, async () => {
    const before = await ensureForm(client, { entityId, actor });
    const patch = { updated_by: await resolveActorId(client, actor.user_id) };
    for (const key of ["is_enabled", "declaration_eu", "declaration_other", "payment_note", "notify_emails", "sepa_creditor_id", "terms_doc_key"]) {
      if (data[key] !== undefined) patch[key] = data[key];
    }
    if (data.notify_user_ids !== undefined) {
      patch.notify_user_ids = [...new Set(data.notify_user_ids.map(String))];
      const added = patch.notify_user_ids.filter((id) => !(before.notify_user_ids || []).map(String).includes(id));
      // Somebody who left since they were named stays until taken off; nobody
      // who cannot be told is added.
      if ((await repo.people(client, added)).filter((p) => p.reachable).length !== added.length) {
        throw new AppError("ALSO_NOTIFY_INACTIVE", "Choose people with an active login: anyone else could not be told.", 422, { notify_user_ids: ["Choose people with an active login."] });
      }
    }
    const row = await repo.updateForm(client, entityId, patch);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.FORM_UPDATED, moduleKey: events.MODULE, entityRef: `corporate_entity:${entityId}`,
      before: { ...before, link_token: undefined }, after: { ...row, link_token: undefined },
    });
    return row;
  });
}

/* ── What the form asks (15750) ───────────────────────────────────────────── */

/** Everything the editor needs for one company: what it changed, and the documents it can ask for. */
async function formEditor(client, { entityId, actor = {} }) {
  const row = await ensureForm(client, { entityId, actor });
  const { rows } = await client.query("SELECT legal_name, trading_name, country_code FROM corporate_entity WHERE entity_id = $1", [entityId]);
  const [by] = await repo.people(client, [row.layout_updated_by]);
  return {
    entity_id: entityId,
    company: rows[0] || null,
    layout: row.layout || {},
    version: row.layout_version || 1,
    sepa: Boolean(row.sepa_creditor_id),
    updated_at: row.layout_updated_at || null,
    updated_by: by ? by.name : null,
    document_types: await repo.documentTypes(client),
  };
}

/**
 * Publish a company's form: the link asks it from now on. Applications already
 * started keep the form they were filled on until their answers are saved again.
 * The version it was edited from must still be the live one, so two people
 * editing at once never undo each other without being told.
 */
async function publishForm(client, { entityId, layout, version, actor = {} }) {
  return atomically(client, async () => {
    await ensureForm(client, { entityId, actor });
    const { rows } = await client.query("SELECT * FROM client_application_form WHERE entity_id = $1 FOR UPDATE", [entityId]);
    const before = rows[0];
    if (Number(before.layout_version || 1) !== Number(version)) {
      throw new AppError("FORM_CHANGED", "Someone else published this form while you were editing it. Reload to see their version, then make your change again.", 409);
    }
    const actorId = await resolveActorId(client, actor.user_id);
    await repo.updateForm(client, entityId, {
      layout, layout_version: Number(before.layout_version || 1) + 1, layout_updated_at: new Date(), layout_updated_by: actorId, updated_by: actorId,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.FORM_PUBLISHED, moduleKey: events.MODULE, entityRef: `corporate_entity:${entityId}`,
      before: { version: before.layout_version || 1, layout: before.layout || {} }, after: { version: Number(before.layout_version || 1) + 1, layout },
    });
    return formEditor(client, { entityId, actor });
  });
}

/** A new link: every copy of the old one stops working at once. */
async function rotateLink(client, { entityId, actor = {} }) {
  return atomically(client, async () => {
    await ensureForm(client, { entityId, actor });
    const row = await repo.updateForm(client, entityId, { link_token: rules.newLinkToken(), updated_by: await resolveActorId(client, actor.user_id) });
    await audit(client, { actorUserId: actor.user_id || null, action: events.LINK_ROTATED, moduleKey: events.MODULE, entityRef: `corporate_entity:${entityId}`, after: { link: "rotated" } });
    return row;
  });
}

/* ── The public form ──────────────────────────────────────────────────────── */

/** The form a public link opens, or the uniform 404 (unknown, switched off, company gone). */
async function openForm(client, token) {
  if (!rules.LINK_RE.test(String(token || ""))) throw notFound();
  const form = await repo.formByToken(client, token);
  if (!form || form.is_enabled === false || form.entity_active === false) throw notFound();
  return form;
}

/**
 * What the website needs to draw the form: the company it speaks for (its
 * letterhead is the company's own, fetched by the page), the words in each
 * language, which payment methods are offered, the countries with their
 * calling codes, and where the terms are. An allow-list: nothing else of the
 * form row leaves the server.
 */
async function publicConfig(client, { token }) {
  return configOf(await openForm(client, token), await formLanguages(client));
}

/**
 * The languages the form is offered in: English, French and German, or the one
 * the company allows for its business papers (LAN-01). The page is where the
 * paper is written and signed, so it speaks the paper's language.
 */
async function formLanguages(client) {
  const only = await paperLanguage.fixed(client, "ACCOUNT_OPENING");
  return only ? [only] : rules.LANGS;
}

/** The same configuration for an application's own page (a returned one may be corrected even if the link was switched off). */
async function configForEntity(client, entityId) {
  const { rows } = await client.query(
    `SELECT f.*, e.legal_name AS entity_name, e.trading_name AS entity_trading_name, e.country_code AS entity_country,
            e.default_language AS entity_language
       FROM corporate_entity e LEFT JOIN client_application_form f ON f.entity_id = e.entity_id
      WHERE e.entity_id = $1`,
    [entityId],
  );
  return rows[0] ? configOf(rows[0], await formLanguages(client)) : null;
}

/**
 * The companies whose form is open, for the website's "Open an Account"
 * button: their names and their (public) links, nothing else.
 */
async function openForms(client) {
  const { rows } = await client.query(
    `SELECT f.link_token, e.legal_name, e.trading_name, e.country_code
       FROM client_application_form f
       JOIN corporate_entity e ON e.entity_id = f.entity_id
      WHERE f.is_enabled AND e.is_active IS NOT FALSE
      ORDER BY e.legal_name`,
  );
  const languages = await formLanguages(client);
  return rows.map((r) => ({ token: r.link_token, name: r.trading_name || r.legal_name, legal_name: r.legal_name, country_code: r.country_code, languages }));
}

function configOf(form, languages) {
  const words = (fn) => Object.fromEntries(rules.LANGS.map((l) => [l, fn(l)]));
  return {
    company: {
      name: form.entity_trading_name || form.entity_name,
      legal_name: form.entity_name,
      country_code: form.entity_country,
      default_language: languages.length === 1 ? languages[0] : rules.langOf(form.entity_language),
    },
    languages,
    // Before a country is chosen; the country's own comes with its rules.
    form: rules.resolvedForm(form, null),
    form_version: form.layout_version || 1,
    payment_methods: rules.methodsFor(form),
    max_terms_days: shared.MAX_TERMS_DAYS,
    payment_note: words((l) => rules.paymentNoteFor(form, l)),
    declaration: {
      eu: words((l) => rules.pick(form.declaration_eu, shared.DEFAULT_DECLARATION_EU, l)),
      other: words((l) => rules.pick(form.declaration_other, shared.DEFAULT_DECLARATION_OTHER, l)),
    },
    sepa: form.sepa_creditor_id ? { creditor_id: form.sepa_creditor_id, mandate: words((l) => sepaMandateText(form.entity_name, form.sepa_creditor_id, l)) } : null,
    terms_doc_key: form.terms_doc_key || null,
    countries: countries.CATALOGUE.map((c) => ({ code: c.code, phone: c.phone, eu: shared.isEu(c.code) })),
    documents: { max_bytes: shared.DOCUMENT_MAX_BYTES, types: shared.DOCUMENT_TYPES, stamp_max_bytes: shared.STAMP_MAX_BYTES },
  };
}

/** The register and tax fields for one country, its legal forms, and what the company asks there. */
async function countryRules(client, { token, country }) {
  return askedIn(await openForm(client, token), country);
}

/** The same, for an application's own page: the company's form as it is now. */
async function followCountryRules(client, { token, country }) {
  const app = await byFollow(client, token);
  return askedIn(await repo.form(client, app.entity_id), country);
}

const askedIn = (row, country) => {
  const r = rulesFor(country);
  return { ...r, form: rules.resolvedForm(row, r.country), form_version: (row && row.layout_version) || 1 };
};

/**
 * The legal forms people actually use, per country, listed first and under
 * their short name (QA 18/12/2026: France offered 255 forms, alphabetically,
 * starting with "(Autre) Collectivité territoriale"). Each is the short name
 * shown and saved, and how to find it in the catalogue: its abbreviation or
 * alias, or a pattern on its name where the catalogue has only the long one.
 */
const OHADA = ["CM", "CF", "TD", "CG", "GA", "GQ", "BJ", "BF", "CI", "KM", "CD", "GW", "GN", "ML", "NE", "SN", "TG"];
const OHADA_COMMON = [["SARL"], ["SARLU"], ["SA"], ["SAS"], ["SASU"], ["SNC"], ["GIE"]];
const COMMON_FORMS = {
  FR: [["SAS"], ["SARL", /^Société à responsabilité limitée \(sans/i], ["SA"], ["SNC", /^Société en nom collectif$/i], ["EI", /^Entrepreneur individuel$/i]],
  DE: [["GmbH"], ["UG"], ["AG"], ["KG"], ["OHG"], ["e.K."], ["GbR"]],
  GB: [["Ltd", /^Private Limited Company$/i], ["PLC", /^Public Limited Company$/i], ["LLP"], ["LP"]],
  BE: [["SRL"], ["SA"], ["SNC"]],
  NL: [["BV"], ["NV"], ["VOF"]],
  ...Object.fromEntries(OHADA.map((c) => [c, OHADA_COMMON])),
};

function orderedForms(code) {
  const all = legalForms.forCountry(code);
  const common = [];
  const seen = new Set();
  for (const [short, pattern] of COMMON_FORMS[code] || []) {
    const f = pattern ? all.find((x) => pattern.test(x.name)) : legalForms.matchStored(code, short);
    if (!f || seen.has(f.key)) continue;
    seen.add(f.key);
    common.push({ key: f.key, abbreviation: short, name: f.name, common: true });
  }
  const rest = all
    .filter((f) => !seen.has(f.key))
    .map((f) => ({ key: f.key, abbreviation: f.abbreviation || null, name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
  // Never cut short: by name, a cut takes the end of the alphabet with it (the
  // United States lost every "Limited Partnership" at 400 of its 729).
  return [...common, ...rest];
}

function rulesFor(country) {
  const code = String(country || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) throw new AppError("VALIDATION_ERROR", "Choose a country", 422, { country: ["Choose a country"] });
  const r = shared.registerRules(code);
  return {
    country: code,
    eu: r.eu,
    register: r.register,
    tax: r.tax[0],
    legal_forms: orderedForms(code),
  };
}

/**
 * The SEPA Core mandate wording (EPC's), signed with the form when the
 * applicant chooses direct debit: the mandate section 4 of the paper form
 * asked them to send separately is part of what they sign here.
 */
function sepaMandateText(creditor, creditorId, lang) {
  const l = rules.langOf(lang);
  if (l === "fr") {
    return `En signant ce formulaire de mandat, vous autorisez ${creditor} (identifiant créancier SEPA ${creditorId}) à envoyer des instructions à votre banque pour débiter votre compte, et votre banque à débiter votre compte conformément aux instructions de ${creditor}. Vous bénéficiez du droit d'être remboursé par votre banque selon les conditions décrites dans la convention que vous avez passée avec elle. Une demande de remboursement doit être présentée dans les 8 semaines suivant la date de débit de votre compte.`;
  }
  if (l === "de") {
    return `Ich ermächtige ${creditor} (Gläubiger-Identifikationsnummer ${creditorId}), Zahlungen von meinem Konto mittels Lastschrift einzuziehen. Zugleich weise ich mein Kreditinstitut an, die von ${creditor} auf mein Konto gezogenen Lastschriften einzulösen. Hinweis: Ich kann innerhalb von acht Wochen, beginnend mit dem Belastungsdatum, die Erstattung des belasteten Betrages verlangen. Es gelten dabei die mit meinem Kreditinstitut vereinbarten Bedingungen.`;
  }
  return `By signing this mandate form, you authorise ${creditor} (SEPA creditor identifier ${creditorId}) to send instructions to your bank to debit your account, and your bank to debit your account in accordance with the instructions from ${creditor}. As part of your rights, you are entitled to a refund from your bank under the terms and conditions of your agreement with your bank. A refund must be claimed within 8 weeks starting from the date on which your account was debited.`;
}

/** The wording frozen on an application when its answers are saved. */
function frozenWords(form, answers) {
  const lang = answers.language;
  let declaration = rules.declarationFor(form, answers.company.country_code, lang);
  if (answers.payment && answers.payment.method === "SEPA_DEBIT" && form.sepa_creditor_id) {
    declaration = `${declaration}\n\n${sepaMandateText(form.entity_name, form.sepa_creditor_id, lang)}`;
  }
  return {
    supplier_name: form.entity_name,
    declaration_text: declaration.slice(0, 2000),
    payment_note_text: rules.paymentNoteFor(form, lang).slice(0, 1000),
  };
}

/**
 * The answers as they are filed, checked against what this company asks in this
 * country, with anything it does not ask left out; and the form they were given
 * on, frozen with them.
 *
 * `version` is the form the applicant had on their screen. When it is not the
 * company's form any more and something is missing, that is the form's doing
 * and not theirs: the website fetches the new one and shows what is new.
 */
function acceptAnswers(form, answers, version = null) {
  const resolved = rules.resolvedForm(form, answers.company.country_code);
  const a = shared.pruneAnswers(resolved, shared.normalizeAnswers(answers));
  const issues = shared.checkAnswers(resolved, a);
  if (issues.length) {
    const fields = {};
    for (const i of issues) (fields[i.path.join(".")] ||= []).push(i.message);
    if (version && Number(version) !== Number(form.layout_version || 1)) {
      throw new AppError("FORM_CHANGED", "This form was updated while you were filling it in. Your answers are kept: please check what is new.", 409, fields);
    }
    throw new AppError("VALIDATION_ERROR", "Some answers need another look", 422, fields);
  }
  return { a, snapshot: rules.snapshotOf(resolved, a, form.layout_version) };
}

/** A stranger saves the answers: a new application, waiting for its signature. */
async function create(client, { token, answers, formVersion = null }) {
  const form = await openForm(client, token);
  const { a, snapshot } = acceptAnswers(form, answers, formVersion);
  a.language = (await paperLanguage.fixed(client, "ACCOUNT_OPENING")) || a.language;
  return atomically(client, async () => {
    const id = crypto.randomUUID();
    const link = followToken(id);
    const row = await repo.insert(client, {
      // The id the follow link is derived from, chosen here so the link and the row agree.
      client_application_id: id,
      ref: await repo.nextRef(client),
      entity_id: form.entity_id,
      status: "AWAITING_SIGNATURE",
      language: a.language,
      answers: a,
      form_snapshot: snapshot,
      company_name: a.company.legal_name,
      country_code: a.company.country_code,
      signatory_name: a.signatory.full_name,
      signatory_email: a.signatory.email,
      follow_token_hash: rules.hashToken(link),
      ...frozenWords(form, a),
    });
    await emitEvent(client, { eventTypeKey: events.STARTED, moduleKey: events.MODULE, entityRef: rules.entityRef(id), actorUserId: null });
    await audit(client, { actorUserId: null, action: events.STARTED, moduleKey: events.MODULE, entityRef: rules.entityRef(id), after: { ref: row.ref, company: a.company.legal_name, entity_id: form.entity_id } });
    return { reference: row.ref, follow_token: link, status: "AWAITING_SIGNATURE" };
  });
}

/** The application a follow-up link opens, or the uniform 404. */
async function byFollow(client, token) {
  if (!rules.FOLLOW_RE.test(String(token || ""))) throw notFound();
  const app = await repo.byFollowHash(client, rules.hashToken(token));
  if (!app) throw notFound();
  return app;
}

/**
 * What the applicant's own page shows: an allow-list. Their answers come back
 * only while they may still change them; after that the page shows where the
 * application stands, the signed copy, and the portal once approved.
 */
async function followView(client, { token }) {
  const app = await byFollow(client, token);
  const docs = await repo.documents(client, app.client_application_id);
  const editable = rules.EDITABLE.has(app.status);
  return {
    reference: app.ref,
    status: app.status,
    language: app.language,
    // One begun in another language than the company's one keeps its own.
    languages: (await paperLanguage.fixed(client, "ACCOUNT_OPENING")) ? [app.language] : rules.LANGS,
    revision: app.revision,
    company_name: app.company_name,
    supplier_name: app.supplier_name,
    signatory_email: app.signatory_email,
    answers: editable ? app.answers : null,
    documents: docs.map((d) => ({ id: d.application_document_id, kind: d.kind, name: d.original_name, size: d.byte_size })),
    returned_reason: app.status === "RETURNED" ? app.returned_reason : null,
    created_at: app.created_at,
    signed_at: app.signed_at,
    submitted_at: app.submitted_at,
    returned_at: app.returned_at,
    decided_at: app.decided_at,
    can_edit: editable,
    can_download: Boolean(app.signed_at),
    // What the form needs to be corrected or finished here.
    config: editable ? await configForEntity(client, app.entity_id) : null,
  };
}

/** The applicant corrects their answers (before signing, or after we sent it back). */
async function updateAnswers(client, { token, answers, formVersion = null }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application has been signed and can no longer be changed.", 409);
  // The company's current settings, under the name it had when the application began.
  const formRow = { ...((await repo.form(client, app.entity_id)) || {}), entity_name: app.supplier_name };
  const { a, snapshot } = acceptAnswers(formRow, answers, formVersion);
  if (await paperLanguage.fixed(client, "ACCOUNT_OPENING")) a.language = app.language;
  const frozen = frozenWords(formRow, a);
  // A paper the form no longer asks for is not kept: they would not see it here.
  await repo.dropDocumentsNotIn(client, app.client_application_id, [...snapshot.form.documents.map((d) => d.key), "SEPA_MANDATE"]);
  await repo.update(client, app.client_application_id, {
    answers: a,
    form_snapshot: snapshot,
    language: a.language,
    company_name: a.company.legal_name,
    country_code: a.company.country_code,
    signatory_name: a.signatory.full_name,
    signatory_email: a.signatory.email,
    ...frozen,
  });
  return followView(client, { token });
}

/** One paper for section 4. Filed in the vault at once, PENDING until we have looked. */
async function addDocument(client, { token, kind, filename, dataUrl, slug }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application has been signed and can no longer be changed.", 409);
  if (kind !== "SEPA_MANDATE" && !rules.formOf(app).documents.some((d) => d.key === kind)) {
    throw new AppError("VALIDATION_ERROR", "This form does not ask for that document.", 422, { kind: ["This form does not ask for that document."] });
  }
  const vault = require("../../vault/document_vault/document_vault.service");
  return atomically(client, async () => {
    const stored = await vault.createDocument(client, {
      dataUrl, docType: "ACCOUNT_OPENING_DOCUMENT", entityRef: rules.entityRef(app.client_application_id),
      originalName: String(filename || "").slice(0, 200) || null, maxBytes: shared.DOCUMENT_MAX_BYTES,
      allowedTypes: shared.DOCUMENT_TYPES, sniff: true, status: "PENDING", slug, actor: { user_id: null },
    });
    const row = await repo.addDocument(client, {
      applicationId: app.client_application_id, kind, docId: stored.doc_id, originalName: filename,
      contentType: stored.content_type || null, byteSize: stored.byte_size || null,
    });
    return { id: row.application_document_id, kind: row.kind, name: row.original_name };
  });
}

async function removeDocument(client, { token, documentId }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application has been signed and can no longer be changed.", 409);
  if (!/^[0-9a-f-]{36}$/i.test(String(documentId || ""))) throw notFound();
  const removed = await repo.removeDocument(client, { applicationId: app.client_application_id, documentId });
  if (!removed) throw notFound();
  return { removed: true };
}

/** Which of the papers the application's form requires are still missing. */
function missingPapers(app, docs) {
  const have = new Set(docs.map((d) => d.kind));
  return rules.requiredPapers(app).filter((k) => !have.has(k));
}

/* ── Signing ──────────────────────────────────────────────────────────────── */

let kitOnce = null;
function kit() {
  if (!kitOnce) {
    const { signingKit } = require("../../portal/portal_signing");
    kitOnce = signingKit({
      docType: "ACCOUNT_OPENING",
      refOf: rules.docRef,
      senderOf: async (c, row) => {
        const id = await repo.senderFor(c, row.entity_id);
        if (!id) throw new AppError("NO_SENDER", "Online signing is not available right now. Please contact us by email.", 409);
        return id;
      },
    });
  }
  return kitOnce;
}

/** The signatory as the signature programme sees them: their name, their own email. */
const signerOf = (app) => ({ email: String(app.signatory_email), full_name: String(app.signatory_name).slice(0, 200), portal_user_id: null });

/** Signing, step 1: every paper the answers call for is attached, then the code goes out. */
async function signStart(client, { token, tenantName = "" }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application is already signed.", 409);
  const missing = missingPapers(app, await repo.documents(client, app.client_application_id));
  if (missing.length) {
    throw new AppError("DOCUMENTS_MISSING", "Attach the documents the form asks for before signing.", 422, { documents: missing });
  }
  const out = await kit().start(client, {
    row: app, id: app.client_application_id, me: signerOf(app), lang: app.language, tenantName,
    sourceRef: `account_opening_signatory:${app.client_application_id}`,
  });
  await audit(client, { actorUserId: null, action: events.SIGN_STARTED, moduleKey: events.MODULE, entityRef: rules.entityRef(app.client_application_id), after: { by: app.signatory_email, revision: app.revision } });
  return out;
}

async function signResend(client, { token, tenantName = "" }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application is already signed.", 409);
  return kit().resend(client, { id: app.client_application_id, me: { email: String(app.signatory_email) }, lang: app.language, tenantName });
}

/**
 * Signing, step 2: the stamp (optional), the code and the mark. Signed, the
 * application is SUBMITTED and the client is made (`afterSigned`).
 */
async function signComplete(client, opts) {
  const app = await byFollow(client, opts.token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application is already signed.", 409);
  // Before the transaction: a wrong code is counted even though nothing else is kept (SIG-35).
  await kit().check(client, { id: app.client_application_id, me: signerOf(app), code: opts.code, ip: opts.ip, userAgent: opts.userAgent });
  // The signature and the submission are one fact: neither commits without the other.
  return atomically(client, () => signCompleteIn(client, opts));
}

async function signCompleteIn(client, { token, code, presetCode, markImageB64 = null, stampImageB64 = null, ip = null, userAgent = null, origin = null, slug = null }) {
  const app = await byFollow(client, token);
  if (!rules.EDITABLE.has(app.status)) throw new AppError("APPLICATION_LOCKED", "This application is already signed.", 409);
  if (stampImageB64) {
    const vault = require("../../vault/document_vault/document_vault.service");
    const dataUrl = String(stampImageB64).startsWith("data:") ? stampImageB64 : `data:image/png;base64,${stampImageB64}`;
    const stored = await vault.createDocument(client, {
      dataUrl, docType: "ACCOUNT_OPENING_DOCUMENT", entityRef: rules.entityRef(app.client_application_id),
      originalName: "stamp.png", maxBytes: shared.STAMP_MAX_BYTES, allowedTypes: ["image/png", "image/jpeg", "image/webp"],
      sniff: true, status: "PENDING", slug, actor: { user_id: null },
    });
    await repo.update(client, app.client_application_id, { stamp_doc_id: stored.doc_id });
  }
  const signed = await kit().sign(client, {
    id: app.client_application_id, me: signerOf(app), code, presetCode, fullName: app.signatory_name,
    partyRole: app.answers && app.answers.signatory ? app.answers.signatory.role : null,
    markImageB64, ip, userAgent, lang: app.language, origin, slug,
  });
  const after = await afterSigned(client, { applicationId: app.client_application_id, verifyCode: signed.verify_code || null });
  return { signed: true, reference: after.ref, status: after.status };
}

/* ── After signing: the client, the papers, the chain ─────────────────────── */

/** The client record an application makes, as client_master.create takes it. */
function clientData(app) {
  const a = app.answers;
  const c = a.company;
  const office = c.registered_address;
  return {
    entity_id: app.entity_id,
    name: c.trade_name || c.legal_name,
    legal_name: c.legal_name,
    trading_name: c.trade_name || null,
    country_code: c.country_code,
    tax_residency_country: c.country_code,
    // Whichever the form asked for; the signatory's is always there.
    email: c.email || a.invoice_email || a.signatory.email,
    phone: c.phone || null,
    website: c.website || null,
    address: [office.line1, office.line2].filter(Boolean).join(", "),
    city: office.city,
    default_language: a.language === "fr" ? "fr" : "en",
    // The one the portal, its emails and the quotations read: they write to
    // this client in the language it applied in.
    preferred_language: a.language === "fr" ? "fr" : "en",
    notes: rules.clientNotes(app),
    registration_status: "PENDING_REVIEW",
    registrations: rules.registrationsOf(a),
    primary_contact: {
      name: a.signatory.full_name,
      title: a.signatory.role,
      email: a.signatory.email,
      phone: a.signatory.phone || null,
      role_tags: ["PORTAL_ADMIN", ...(a.signatory.is_legal_representative ? ["LEGAL"] : [])],
      language: a.language === "fr" ? "fr" : "en",
    },
    primary_address: { line1: office.line1, line2: office.line2 || null, city: office.city, postal_code: office.postal_code || null, country_code: office.country_code, type: "REGISTERED" },
  };
}

/** The contacts and addresses beyond the primary ones, each where the 360 shows it. */
async function writeExtras(client, clientId, app) {
  const a = app.answers;
  const lang = a.language === "fr" ? "fr" : "en";
  const addContact = (name, title, email, phone, tags) => client.query(
    `INSERT INTO client_contact (client_id, name, title, email, phone, role_tags, language, is_primary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false)`,
    [clientId, name, title, email || null, phone || null, tags, lang],
  );
  // A company may not ask for either contact, nor for the representative (15750).
  const acc = (a.contacts && a.contacts.accounting) || null;
  const ops = (a.contacts && a.contacts.operations) || null;
  const lower = (x) => String(x || "").toLowerCase();
  if (acc) await addContact(acc.name, "Accounting", acc.email, acc.phone, ["BILLING", "ACCOUNTS_PAYABLE"]);
  if (ops && (!acc || lower(ops.email) !== lower(acc.email) || ops.name !== acc.name)) {
    await addContact(ops.name, "Operations", ops.email, ops.phone, ["OPERATIONS"]);
  }
  if (a.invoice_email && ![acc, ops].some((x) => x && lower(x.email) === lower(a.invoice_email))) {
    await addContact("Invoices", "Invoice mailbox", a.invoice_email, null, ["BILLING"]);
  }
  const rep = a.company.legal_representative || {};
  const repName = [rep.first_name, rep.last_name].filter(Boolean).join(" ");
  if (!a.signatory.is_legal_representative && repName) await addContact(repName, rep.role, null, null, ["LEGAL"]);
  const addAddress = (x, type) => client.query(
    `INSERT INTO client_address (client_id, line1, line2, city, postal_code, country_code, type, is_primary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, false)`,
    [clientId, x.line1, x.line2 || null, x.city, x.postal_code || null, x.country_code, type],
  );
  if (a.billing && !a.billing.same_as_registered && a.billing.address) await addAddress(a.billing.address, "BILLING");
  if (a.delivery && !a.delivery.same_as_registered && a.delivery.address) await addAddress(a.delivery.address, "DELIVERY");
}

/** Section 4's papers, filed on the client's Documents, waiting for their check. */
// The register extract is the client-side "Business Licence / RCCM" (a K-bis,
// a Handelsregisterauszug, an RCCM): the type the register's activation rule
// asks for. TRADE_REGISTER is the same paper for one of OUR companies.
const PAPER_TYPE = { REGISTER_EXTRACT: "BUSINESS_LICENSE", REPRESENTATIVE_ID: "IDENTIFICATION", TAX_COMPLIANCE: "FISCAL_COMPLIANCE", POWER_OF_ATTORNEY: "POWER_OF_ATTORNEY", SEPA_MANDATE: "OTHER", OTHER: "OTHER" };
async function filePapers(client, clientId, docs, app) {
  const asked = new Map(rules.formOf(app).documents.map((d) => [d.key, d]));
  for (const d of docs) {
    // The entry of the document list the company tied it to, when it still has it.
    const own = asked.get(d.kind);
    const typeId = (own && (await repo.activeTypeId(client, own.type_id)))
      || (await repo.documentTypeId(client, PAPER_TYPE[d.kind] || "OTHER"));
    await client.query(
      `INSERT INTO client_document (client_id, document_type_id, vault_id, scan_status, verification_status, content_hash)
       VALUES ($1, $2, $3, 'SCANNED', 'PENDING', $4)`,
      [clientId, typeId, d.doc_id, d.content_hash || null],
    );
  }
}

/**
 * The pending client of an application that is being signed again: removed
 * when nothing was raised against it yet (a corrected application makes a
 * fresh one), otherwise kept and left for the approver to reconcile.
 */
async function retirePendingClient(client, clientId) {
  const discardRepo = require("../client_master/client_master.discard.repo");
  const counts = await discardRepo.history(client, clientId);
  const busy = Object.values(counts).some((n) => Number(n) > 0);
  if (busy) return false;
  const { rows } = await client.query("SELECT registration_status FROM client_master WHERE client_id = $1", [clientId]);
  if (!rows[0]) return true;
  if (rows[0].registration_status !== "PENDING_REVIEW" && rows[0].registration_status !== "DRAFT") return false;
  // The register's own discard takes DRAFT only, and snapshots everything it removes.
  await client.query("UPDATE client_master SET registration_status = 'DRAFT' WHERE client_id = $1", [clientId]);
  await require("../client_master/client_master.service").discard(client, { id: clientId, actor: {} });
  return true;
}

async function afterSigned(client, { applicationId, verifyCode = null }) {
  return atomically(client, async () => {
    const app = await repo.lock(client, applicationId);
    if (!app || !rules.canMove(app.status, "SUBMITTED")) throw new AppError("APPLICATION_LOCKED", "This application is already signed.", 409);
    const docs = await repo.documents(client, applicationId);
    const data = clientData(app);

    // Who it resembles, before it exists (so it cannot resemble itself).
    let matches = [];
    try {
      const dedup = require("../_shared/dedup.service");
      const out = await dedup.findDuplicates(client, {
        kind: "client",
        input: { name: data.name, legal_name: data.legal_name, email: data.email, phone: data.phone, registrations: data.registrations },
        excludeId: app.client_id || null,
      });
      matches = out.candidates || [];
    } catch (err) {
      logger.warn({ err: err && err.message, applicationId }, "[account-opening] duplicate check failed; the approver is not shown matches");
    }

    let clientId = app.client_id;
    if (clientId && !(await retirePendingClient(client, clientId))) {
      // Kept: something was raised against it while it was back with the applicant.
    } else {
      const created = await require("../client_master/client_master.service").create(client, { data, actor: {}, enforceRequired: false });
      clientId = created.client_id;
      await writeExtras(client, clientId, app);
      await filePapers(client, clientId, docs, app);
    }

    const updated = await repo.update(client, applicationId, {
      status: "SUBMITTED",
      signed_at: new Date(),
      submitted_at: new Date(),
      client_id: clientId,
      possible_matches: matches,
      returned_reason: null,
      // A new signature is a new set of emails.
      signed_copy_sent_at: null,
      team_notified_at: null,
      decision_mail_sent_at: null,
      // And a new wait: two days undecided counts from this signature.
      undecided_alerted_at: null,
    });

    const ref = rules.entityRef(applicationId);
    await emitEvent(client, { eventTypeKey: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref, actorUserId: null, payload: { client_id: clientId } });
    await audit(client, {
      actorUserId: null, outsider: true, action: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref,
      after: { ref: app.ref, client_id: clientId, revision: app.revision, verify_code: verifyCode, possible_matches: matches.length },
    });
    await startDecision(client, updated);
    await alerts.onSigned(client, updated);
    return updated;
  });
}

/**
 * The decision: the company's `client.account_opening` chain (CEO by
 * default). A company that turned approval off for it gets the client at
 * once; one whose chain is gone gets a decision on the record, gated by the
 * Clients `approve` grant, so it never waits where nobody looks.
 */
async function startDecision(client, app) {
  const ref = rules.entityRef(app.client_application_id);
  const { rows } = await client.query("SELECT approval_needed FROM event_type WHERE key = $1", [events.APPROVAL_EVENT]);
  if (rows[0] && rows[0].approval_needed === false) {
    await approve(client, { id: app.client_application_id, actor: {} });
    return;
  }
  const executor = require("../../../services/workflow/executor");
  await executor.start(client, {
    eventTypeKey: events.APPROVAL_EVENT, entityRef: ref, actorUserId: null,
    fallback: { moduleKey: events.MODULE, action: "approve", label: `Account opening ${app.ref}` },
  });
  // Open takes the decider to the application, on its company's Clients page.
  await client.query(
    "UPDATE approval_task SET open_url = $2 WHERE entity_ref = $1 AND status = 'PENDING' AND open_url IS NULL",
    [ref, `/master/clients?application=${app.client_application_id}`],
  );
}

/* ── The decisions ────────────────────────────────────────────────────────── */

const isLiveConnection = (client) => client && client[Symbol.for("praxis.conn.env")] !== "sandbox";

/**
 * Approved: the client is ACTIVE with its papers verified (approving the
 * application is the check of the papers it carried), its IBAN filed, and its
 * signatory given the client portal.
 *
 * THE FORM DECIDES (owner, 23/12/2026). The register's own activation list used
 * to refuse here, and could refuse for a paper the form never asked for: every
 * Cameroonian applicant was stopped by the tax compliance certificate. What the
 * company wants before it opens an account it puts on its form; anything else on
 * the list stays on the client as still to collect, and the reviewer is shown it
 * before they decide (`stillToCollect`).
 */
async function approve(client, { id, actor = {} }) {
  return atomically(client, async () => {
    const app = await repo.lock(client, id);
    if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
    if (!rules.canMove(app.status, "APPROVED")) throw new AppError("APPLICATION_NOT_SUBMITTED", "Only a signed application waiting for its decision can be approved.", 409);
    if (!app.client_id) throw new AppError("APPLICATION_HAS_NO_CLIENT", "This application has no client to activate.", 409);
    const actorId = await resolveActorId(client, actor.user_id);
    const docs = await repo.documents(client, id);
    const docIds = docs.map((d) => d.doc_id);
    if (docIds.length) {
      await client.query(
        `UPDATE client_document SET verification_status = 'VERIFIED', scan_status = 'VERIFIED', verified_by = $2, verified_at = now(), updated_at = now()
          WHERE client_id = $1 AND vault_id = ANY($3::uuid[]) AND verification_status = 'PENDING'`,
        [app.client_id, actorId, docIds],
      );
      await client.query("UPDATE document_vault SET status = 'VERIFIED', verified_by = $2, updated_at = now() WHERE doc_id = ANY($1::uuid[]) AND status = 'PENDING'", [docIds, actorId]);
    }
    const collect = await stillToCollect(client, app);
    const lifecycle = require("../party-lifecycle.service");
    await client.query("UPDATE client_master SET registration_status = 'ACTIVE', is_active = true, updated_at = now() WHERE client_id = $1", [app.client_id]);
    await lifecycle.onActivate(client, { kind: "client", partyId: app.client_id });

    const p = app.answers.payment || {};
    if (p.iban) {
      await client.query(
        `INSERT INTO client_bank_account (client_id, beneficiary_name, bank_name, iban, swift_bic, is_primary, created_by)
         VALUES ($1, $2, $3, $4, $5, true, $6)`,
        [app.client_id, app.answers.company.legal_name, p.bank_name || null, p.iban, p.bic || null, actorId],
      );
      await emitEvent(client, { eventTypeKey: "party.bank_account_changed", moduleKey: events.MODULE, entityRef: `client:${app.client_id}`, actorUserId: actorId, priority: "HIGH", payload: { source: "account_opening", application: app.ref } });
    }

    let portal = "SKIPPED";
    const { rows: flag } = await client.query("SELECT 1 FROM feature_state WHERE feature_key = 'portal.client' AND state = 'on' LIMIT 1");
    if (flag[0]) {
      try {
        await require("../../portal/portal_admin.service").addPerson(client, {
          clientId: app.client_id, email: String(app.signatory_email), isClientAdmin: true, actor: { user_id: actorId },
        });
        portal = "GRANTED";
      } catch (err) {
        if (!err || !["ALREADY_HAS_ACCESS", "OTHER_COMPANY"].includes(err.code)) throw err;
        portal = err.code;
      }
    }

    const row = await repo.update(client, id, { status: "APPROVED", decided_at: new Date(), decided_note: null, decision_mail_sent_at: null });
    const ref = rules.entityRef(id);
    await emitEvent(client, { eventTypeKey: events.APPROVED, moduleKey: events.MODULE, entityRef: ref, actorUserId: actorId, payload: { client_id: app.client_id } });
    await audit(client, { actorUserId: actorId, action: events.APPROVED, moduleKey: events.MODULE, entityRef: ref, after: { client_id: app.client_id, portal, bank: Boolean(p.iban), still_to_collect: collect.map((d) => d.name) } });
    queueMail(client, id, { invite: portal === "GRANTED" && isLiveConnection(client) });
    await alerts.onDecided(client, row, { actorId, collect });
    return row;
  });
}

/**
 * Declined, with the approver's reason. The pending client goes with it, or
 * is deactivated when something was raised against it meanwhile.
 */
async function reject(client, { id, actor = {}, note = null }) {
  return atomically(client, async () => {
    const app = await repo.lock(client, id);
    if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
    if (!rules.canMove(app.status, "REJECTED")) throw new AppError("APPLICATION_NOT_SUBMITTED", "Only a signed application waiting for its decision can be declined.", 409);
    const ref = rules.entityRef(id);
    const reason = note || (await repo.lastRejectionNote(client, ref)) || null;
    let clientOutcome = null;
    if (app.client_id) {
      if (await retirePendingClient(client, app.client_id)) clientOutcome = "REMOVED";
      else {
        await client.query(
          "UPDATE client_master SET registration_status = 'DEACTIVATED', is_active = false, deactivation_reason = $2, updated_at = now() WHERE client_id = $1 AND registration_status = 'PENDING_REVIEW'",
          [app.client_id, `Account opening ${app.ref} declined`],
        );
        clientOutcome = "DEACTIVATED";
      }
    }
    const actorId = await resolveActorId(client, actor.user_id);
    const row = await repo.update(client, id, {
      status: "REJECTED", decided_at: new Date(), decided_note: reason, decision_mail_sent_at: null,
      client_id: clientOutcome === "REMOVED" ? null : app.client_id,
    });
    await emitEvent(client, { eventTypeKey: events.REJECTED, moduleKey: events.MODULE, entityRef: ref, actorUserId: actorId });
    await audit(client, { actorUserId: actorId, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref, after: { reason, client: clientOutcome } });
    queueMail(client, id);
    await alerts.onDecided(client, row, { actorId, note: reason });
    return row;
  });
}

/**
 * Back to the applicant to correct, with what to correct. The pending
 * approval closes (a corrected application is signed again and decided
 * again), and the signature on the version sent back is retired.
 */
async function returnForCorrections(client, { id, reason, actor = {} }) {
  return atomically(client, async () => {
    const app = await repo.lock(client, id);
    if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
    if (!rules.canMove(app.status, "RETURNED")) throw new AppError("APPLICATION_NOT_SUBMITTED", "Only a signed application waiting for its decision can be sent back.", 409);
    const ref = rules.entityRef(id);
    const executor = require("../../../services/workflow/executor");
    await executor.closeForEntity(client, ref, { note: `Sent back to the applicant: ${String(reason).slice(0, 300)}` });
    const actorId = await resolveActorId(client, actor.user_id);
    // What they signed is the version before; they sign the corrected one again (SIG-01).
    await require("../../vault/document_signature/signed_paper.service").end(client, {
      entityRef: rules.docRef(id), reason: String(reason).slice(0, 300), actor,
    });
    const row = await repo.update(client, id, {
      status: "RETURNED", returned_reason: reason, returned_at: new Date(), returned_by: actorId,
      revision: Number(app.revision) + 1, decision_mail_sent_at: null,
      // Back with them: a day unsigned is counted again from here.
      unsigned_reminded_at: null, unsigned_mail_sent_at: null,
    });
    // The event carries no actor on purpose: the approval chain reads the
    // earliest actor on a record as the person who RAISED it, and the reviewer
    // who sent it back must stay free to decide it when it comes back signed.
    // Who sent it back is in the audit line below.
    await emitEvent(client, { eventTypeKey: events.RETURNED, moduleKey: events.MODULE, entityRef: ref, actorUserId: null });
    await audit(client, { actorUserId: actorId, action: events.RETURNED, moduleKey: events.MODULE, entityRef: ref, after: { reason, revision: row.revision } });
    queueMail(client, id);
    await alerts.onDecided(client, row, { actorId, note: reason });
    return row;
  });
}

/**
 * Hand the application's emails to the worker. A short delay lets the
 * decision's transaction commit first; the job reads the status itself, so a
 * decision that rolled back sends nothing, and each email's stamp keeps a
 * retry from sending it twice.
 *
 * When the line itself cannot be joined, nothing will retry: the reason is kept
 * on the application, whose screen says so and offers to send them again
 * (POR-13). It was only a line in the log, and nobody read it.
 */
function queueMail(client, applicationId, { invite = false } = {}) {
  // Read off the connection NOW: by the time the job is queued it is back in
  // the pool, and may be lent to another tenant.
  const registry = require("../../../services/tenant/registry.service");
  let tenantId = null;
  try {
    tenantId = registry.tenantIdOf(client);
  } catch {
    // @silent:parse a connection that names no tenant (a test double) queues nothing
  }
  const env = client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live";
  if (!tenantId) return;
  setImmediate(async () => {
    let tenantMeta = null;
    try {
      tenantMeta = await registry.resolveById(tenantId);
      if (!tenantMeta) return;
      const { enqueue } = require("../../../jobs/queue-producer");
      await enqueue("client-application-mail", "deliver", { tenantMeta, env, applicationId, invite }, {
        delay: 3000, jobId: `client-application-mail-${tenantMeta.slug}-${applicationId}-${Date.now()}`,
      });
    } catch (err) {
      logger.error({ err, applicationId }, "[account-opening] the emails could not be queued; the application says so");
      if (!tenantMeta) return;
      try {
        await registry.withTenantConnection(tenantMeta, env, (c) =>
          repo.update(c, applicationId, { mail_error: `queue: ${(err && err.message) || "unavailable"}`.slice(0, 2000) }));
      } catch (e) {
        logger.error({ err: e, applicationId }, "[account-opening] and that could not be written on the application");
      }
    }
  });
}

/**
 * Send what this application still owes, asked for from its screen after a
 * failure. Only what never left goes: every email has its own stamp. The
 * portal invitation goes too when the access is there and it never went.
 */
async function sendEmails(client, { id }) {
  const app = await repo.get(client, id);
  if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
  let invite = false;
  if (app.status === "APPROVED" && app.client_id && !app.portal_invited_at && isLiveConnection(client)) {
    const grant = await require("../../portal/portal.repo").liveClientGrantFor(client, String(app.signatory_email));
    invite = Boolean(grant) && String(grant.client_id) === String(app.client_id);
  }
  await repo.update(client, id, { mail_error: null });
  queueMail(client, id, { invite });
  return { queued: true };
}

/**
 * What the company's activation list asks of this client and it does not have:
 * shown to the reviewer before they decide, kept on the client afterwards.
 * Never a refusal (see `approve`).
 */
async function stillToCollect(client, app) {
  if (!app.client_id) return [];
  try {
    const wanted = await require("../compliance/compliance.service").activationDocTypes(client, { kind: "client", partyId: app.client_id });
    const have = await repo.typesOnFile(client, app.client_id);
    return wanted.filter((t) => !have.has(String(t.document_type_id))).map((t) => ({ document_type_id: t.document_type_id, code: t.code, name: t.name }));
  } catch (err) {
    logger.warn({ err: err && err.message, applicationId: app.client_application_id }, "[account-opening] could not work out what is still to collect");
    return [];
  }
}

/* ── Staff reads ──────────────────────────────────────────────────────────── */

const list = (client, q = {}) => repo.list(client, { status: q.status || null, entityId: q.entity_id || null, sort: q.sort });

/** One application for the reviewer: the answers, the papers, the matches, the pending decision. */
async function get(client, { id, viewer = null }) {
  const app = await repo.get(client, id);
  if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
  const docs = await repo.documents(client, id);
  const task = await repo.pendingTask(client, rules.entityRef(id));
  const { follow_token_hash: _hidden, ...rest } = app;
  const iban = app.answers && app.answers.payment ? app.answers.payment.iban : null;
  return {
    ...rest,
    answers: iban ? { ...app.answers, payment: { ...app.answers.payment, iban: rules.maskIban(iban) } } : app.answers,
    documents: docs.map((d) => ({ id: d.application_document_id, kind: d.kind, doc_id: d.doc_id, name: d.original_name, size: d.byte_size, content_type: d.content_type })),
    pending_task: task ? {
      approval_task_id: task.approval_task_id, on_chain: Boolean(task.workflow_id), assigned_role_id: task.assigned_role_id,
      assigned_user_id: task.assigned_user_id, created_at: task.created_at,
    } : null,
    labels: rules.labelsFor(app.country_code, "en"),
    form: rules.formOf(app),
    extras: rules.extrasOf(app),
    form_snapshot: undefined,
    still_to_collect: app.status === "SUBMITTED" || app.status === "APPROVED" ? await stillToCollect(client, app) : [],
    emails_owed: require("./client_application.mail").owesEmails(app),
    viewer_is_ceo: Boolean(viewer && viewer.is_ceo),
  };
}

/** The application's sheet: the signed copy when it is signed, else a preview. Never stored here. */
async function pdf(client, { id, origin = null }) {
  const templates = require("../../documents/template/template.service");
  const app = await repo.get(client, id);
  if (!app) throw new AppError("NOT_FOUND", "Application not found", 404);
  return templates.generate(client, { docType: "ACCOUNT_OPENING", recordId: id, actor: {}, origin, store: false });
}

/** The blank form, on the company's letterhead, in the language asked for. */
async function blankPdf(client, { entityId, language = "en", link = null }) {
  const form = (await repo.form(client, entityId)) || {};
  const { rows } = await client.query("SELECT legal_name FROM corporate_entity WHERE entity_id = $1", [entityId]);
  if (!rows[0]) throw notFound();
  const lang = (await paperLanguage.fixed(client, "ACCOUNT_OPENING")) || rules.langOf(language);
  const ao = require("../../../services/documents/templates/account-opening");
  const data = ao.blankData({
    language: lang, link,
    paymentNote: rules.paymentNoteFor(form, lang),
    declaration: rules.pick(form.declaration_eu, shared.DEFAULT_DECLARATION_EU, lang),
    // Nobody has said where they are registered: everything the form could ask,
    // each limited line saying which countries it is for.
    form: document.formOnSheet(rules.resolvedForm(form, null), lang),
    methods: rules.resolvedForm(form, null).payment_methods,
  });
  const templates = require("../../documents/template/template.service");
  const shown = await templates.preview(client, { docType: "ACCOUNT_OPENING", record: { data, entity_id: entityId }, language: lang === "fr" ? "fr" : "en" });
  const pdfService = require("../../../services/pdf.service");
  const buffer = await pdfService.renderHtml(shown.html);
  const name = { en: "Account Opening Form", fr: "Fiche d'ouverture de compte", de: "Kundenstammdatenblatt" }[lang];
  return { buffer, filename: `${name} ${rows[0].legal_name}.pdf`.replace(/[\\/:*?"<>|]+/g, " ") };
}

/** The applicant's own copy of what they signed. */
async function followPdf(client, { token, origin = null }) {
  const app = await byFollow(client, token);
  if (!app.signed_at) throw notFound();
  return pdf(client, { id: app.client_application_id, origin });
}

/** The applicant's blank form, from the public link. */
async function publicBlankPdf(client, { token, language, link = null }) {
  const form = await openForm(client, token);
  return blankPdf(client, { entityId: form.entity_id, language, link });
}

/** Applications waiting for somebody, for the Clients page's To Review count. */
async function openCount(client) {
  const { rows } = await client.query("SELECT count(*)::int AS n FROM client_application WHERE status = 'SUBMITTED'");
  return rows[0] ? rows[0].n : 0;
}

/* ── The chain's handlers ─────────────────────────────────────────────────── */

const onApproved = require("../../../services/workflow/on-approved");
onApproved.register(rules.REF, (c, { id, actor }) => approve(c, { id, actor: actor || {} }), { atomic: true });
onApproved.registerReject(rules.REF, (c, { id, actor }) => reject(c, { id, actor: actor || {} }));

module.exports = {
  followToken,
  companies, ensureForm, updateForm, formEditor, publishForm, rotateLink,
  publicConfig, configForEntity, openForms, countryRules, followCountryRules, rulesFor, create, followView, updateAnswers, addDocument, removeDocument,
  signStart, signResend, signComplete, afterSigned, missingPapers, acceptAnswers, clientData, sepaMandateText,
  approve, reject, returnForCorrections, stillToCollect, queueMail, sendEmails,
  list, get, pdf, blankPdf, followPdf, publicBlankPdf, openCount,
};
