/**
 * Signature resolution, rendering and cache.
 *
 * Send-time: compute source_hash over the live inputs; cache hit when it
 * matches; otherwise render and store. Invalidation is event-driven
 * (employee.updated, entity.updated) — never a manual flush, never a rewrite
 * of an already-sent email_message.body_html.
 */
"use strict";

const crypto = require("crypto");
const repo = require("./signature.repo");
const resolveMod = require("./signature.resolve");
const paletteMod = require("./signature.palette");
const gapsMod = require("./signature.gaps");
const zipMod = require("./signature.zip");
const htmlMod = require("./signature.html");
const pngMod = require("./signature.png");
const statutory = require("./signature.statutory");
const { resolveLanguage, writtenLanguage, WITH_GERMAN } = require("./language");
const { authoredText } = require("../assist/assist.language");
const { formatSignerName } = require("../../../services/signatures/names");
const events = require("./signature.events");
const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const brandLogo = require("../../../services/brand-logo.service");
const storage = require("../../../services/storage.service");
// For the tenant stamped on the connection — see `tenantMeta`. The notification
// service reaches for the registry from a module the same way.
const registry = require("../../../services/tenant/registry.service");
const { config } = require("../../../config/env");
const { logger } = require("../../../config/logger");
const metrics = require("../../../shared/observability/metrics");

/**
 * The name a signature prints for this person.
 *
 * `employee.signatory_name` is the name HR typed for paper ("Joel EFALA"),
 * which is not always the full name on the staff record ("ESSAMA EFALA Joel
 * Raphael"). Sealed PDFs, purchase orders and cash requests already prefer it;
 * an email signature is the same person signing, so it prefers it too and
 * falls back to the full name, then the login name. A blank or whitespace-only
 * signatory name counts as none.
 */
function nameOf(person) {
  if (!person) return null;
  const signatory = String(person.signatory_name || "").trim();
  return signatory || person.employee_full_name || person.user_full_name || null;
}

/**
 * The employee fields the renderer reads, projected out of `loadPerson`'s row.
 *
 * Shared by `inputsFor` and `modelFrom` because they must agree: a field the
 * model renders but the hash does not cover is a field whose change never
 * invalidates the cache, so the signature keeps showing the old value until
 * something unrelated happens to move. They were two separate object literals
 * and the phone columns would have been added to one of them.
 */
function employeeOf(person) {
  if (!person) return null;
  return {
    // Not rendered on any card — carried so `signature.gaps` can link a missing
    // job title to THIS person's dossier instead of to a list of everyone. It
    // joins the hash rather than being added to the model alone, because this
    // shape is deliberately the single definition both sides read (above).
    employee_id: person.employee_id || null,
    full_name: nameOf(person),
    job_title: person.job_title,
    department: person.department,
    email: person.employee_email || person.user_email || null,
    phone_desk: person.employee_phone_desk || null,
    phone_mobile: person.employee_phone_mobile || null,
  };
}

/**
 * The logo the card inlines, no bigger than the card ever draws it.
 *
 * The stored logo is the tenant's original (Smart LS's is 1920 px wide), and it
 * was inlined as-is into every preview and every screenshot: the preview a
 * phone downloaded carried the full file as base64 every time it opened. The
 * card draws the logo at most 205 px wide, 615 px in a 3x PNG, so 640 px is
 * every pixel any render can use.
 *
 * Resized only, and lossless: a brand logo is never tone-corrected or
 * re-quantised (the `brand` profile rule), so the colours stay the tenant's.
 * Memoised per logo, because the same logo is drawn on every signature.
 */
const LOGO_MAX_PX = 640;
const logoMemo = new Map();

async function cardLogo(dataUri) {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/i.exec(String(dataUri || ""));
  if (!m) return dataUri; // SVG scales on its own; a URL is not ours to fetch
  const key = crypto.createHash("sha1").update(m[2]).digest("hex");
  if (logoMemo.has(key)) return logoMemo.get(key);
  let out = dataUri;
  try {
    const sharp = require("sharp");
    const img = sharp(Buffer.from(m[2], "base64"));
    const meta = await img.metadata();
    if ((meta.width || 0) > LOGO_MAX_PX || (meta.height || 0) > LOGO_MAX_PX) {
      const buf = await img
        .resize({ width: LOGO_MAX_PX, height: LOGO_MAX_PX, fit: "inside", withoutEnlargement: true })
        .webp({ lossless: true })
        .toBuffer();
      out = `data:image/webp;base64,${buf.toString("base64")}`;
    }
  } catch (err) {
    // The original logo is still the right logo, only heavier: draw it and say so.
    logger.warn({ err: err && err.message }, "signature: card logo could not be resized; using the original");
  }
  if (logoMemo.size > 32) logoMemo.clear();
  logoMemo.set(key, out);
  return out;
}

/**
 * Bump this when the RENDERER changes what it produces from unchanged data.
 *
 * `source_hash` covers the inputs — employee, entity, template, branding — and
 * nothing about the code. That is correct for data staleness and silently wrong
 * for everything else: a signature rendered while the card PNG was failing was
 * cached as HTML with no <img>, and because none of its inputs changed, every
 * subsequent send returned that same broken HTML from the cache. Shipping a fix
 * did nothing. Two rounds of "why is it still not working" were this.
 *
 * So the renderer's own version is an input. Changing it invalidates every
 * cached render at once, which is exactly what a render-behaviour fix needs and
 * costs one re-render per person on their next send.
 *
 *   1 — card + text fallback (#288)
 *   2 — servable storage key, branded fallback (#289)
 *   3 — chromium resolved by probe, screenshot coerced to Buffer
 *   4 — the card is addressed at the TENANT's host and namespaced by the
 *       tenant's own slug, instead of the platform apex and whichever tenant
 *       happened to render first. Both live in the cached HTML, and neither is
 *       an input to `source_hash`, so without this bump every signature already
 *       in `signature_render` would keep the broken `<img>` until something
 *       unrelated moved — which is the exact "shipping a fix did nothing"
 *       failure this constant was introduced for. It costs one re-render per
 *       person on their next send.
 *   5 — the card carries every office ticked for the signature, grows to fit
 *       them, prints the notices under the image and drops pronouns.
 *   6 — the name is the employee's signatory name when HR typed one, and it
 *       prints as typed with the surname in capitals instead of all in
 *       capitals. A person with no signatory name has the same inputs as
 *       before and a different picture, so the cache must not survive this.
 *   7 — the picture's alt text joins name, role and company with commas.
 *       The alt lives in the cached HTML and is not an input either, so a send
 *       after that change still carried the old text from the cache (MBX-06).
 *   8 — a signature shrinks to a phone. It was a fixed 650px, which stretched
 *       every system mail that carried one to nearly twice a phone's width.
 *       And a company signature's alt text names the company once.
 */
const RENDERER_VERSION = 8;

function inputsFor(person, entity, profile, template, mailbox, language, identity, system, branding, team = null) {
  return {
    renderer: RENDERER_VERSION,
    employee_updated: person && (person.employee_id || person.job_title || person.department),
    employee: employeeOf(person),
    entity_id: entity && entity.entity_id,
    entity_updated: entity && entity.updated_at,
    profile_updated: profile && profile.updated_at,
    template_id: template && template.signature_template_id,
    template_updated: template && template.updated_at,
    logo: entity && (entity.logo_url || entity.logo_light_ref),
    language,
    mailbox: mailbox && mailbox.email_address,
    identity: identity && identity.purpose,
    document: Boolean(identity && identity.document),
    system: Boolean(system),
    // The team label and the "Sent by" name ARE the render for a shared
    // mailbox, so they belong in the hash like every other rendered input.
    team: team || null,
    // The card's colours and fonts come from tenant branding, so branding IS an
    // input to the render. Leaving it out would mean a tenant changing their
    // brand colour saw the old palette on every cached signature until something
    // else happened to change — the exact staleness `source_hash` exists to stop.
    branding: branding || null,
    // Ticking an address for the signature, or renaming its label, writes
    // `entity_address`, which moves no `updated_at` above. The offices are
    // what the card prints, so they are hashed as they are.
    offices: (entity && entity.offices) || null,
    // Its own legal line is not drawn. The line that replaces it is added after
    // the cache (`underLaw`), so its facts are never stale and are not hashed.
    ...(entity && entity.statutory ? { statutory: true } : {}),
  };
}

function modelFrom(person, entity, profile, template, mailbox, language, identity, system, extras = {}) {
  const model = resolveMod.resolve({
    team: extras.team || null,
    employee: employeeOf(person),
    user: person && { full_name: person.user_full_name },
    entity,
    profile,
    template,
    mailbox,
    identity,
    system,
    logo: extras.logo || null,
  }, language);

  // The card renderer reads its palette and families off the model, so both are
  // resolved once here rather than at each of the three call sites (preview,
  // PNG, send) that would otherwise each have to remember to do it.
  const layout = (template && template.layout) || {};
  model.palette = paletteMod.resolve(extras.branding || {}, layout);
  model.fonts = paletteMod.fonts(layout);
  return model;
}

async function pickTemplate(client, { profile, person, templateId }) {
  if (templateId) {
    const t = await repo.getTemplate(client, templateId);
    if (t && t.is_active) return t;
  }
  if (profile && profile.signature_template_id) {
    const t = await repo.getTemplate(client, profile.signature_template_id);
    if (t && t.is_active) return t;
  }
  return repo.defaultTemplate(client, {
    department: person && person.department,
    entityId: person && person.entity_id,
  });
}

/**
 * The team a SHARED mailbox signs as, or null when this is not a team render.
 *
 * `signAs` is the sender's per-message choice: "TEAM" (the default) names
 * nobody, "TEAM_AND_ME" adds a "Sent by <name>" line under the team label.
 * Anything else is read as the default, so an old client that never sends the
 * field gets the private behaviour, not the personal one.
 */
function teamOf(mailbox, { system, language, signAs, person }) {
  if (system || !mailbox || mailbox.kind !== "SHARED") return null;
  const label = (language === "fr" ? mailbox.label_fr : mailbox.label_en)
    || mailbox.label_en
    || mailbox.department
    || mailbox.display_name
    || null;
  // No label at all still signs as the team: resolve() puts the company's name
  // in that slot. Falling back to the PERSONAL signature here would hand the
  // sender's mobile to everyone writing to a generic address.
  const name = nameOf(person);
  return {
    label,
    signed_by: signAs === "TEAM_AND_ME" && name ? formatSignerName(String(name).trim()) : null,
    department: mailbox.catalogue_department || mailbox.department || null,
  };
}

/**
 * Resolve the signature that should go on a message being sent NOW.
 *
 * A company the law makes print its particulars (signature.statutory) carries
 * them under whatever this returns, on their own when there is no signature:
 * the person switched theirs off, or the caller asked for `legalOnly`.
 * `writtenText` is the message itself, which decides the language of that line.
 *
 * @returns {{ html, text, model, language, cached }}
 */
async function resolveFor(client, {
  userId = null,
  connectionId = null,
  language: langHint = null,
  partyLanguage = null,
  repliedMessageLanguage = null,
  senderUiLanguage = null,
  tenantDefault = null,
  identity = null,
  system = false,
  signAs = "TEAM",
  format = "HTML",
  scale = 1,
  tenantSlug = null,
  legalOnly = false,
  writtenText = null,
} = {}) {
  const languages = {
    explicit: langHint,
    partyLanguage,
    repliedMessageLanguage,
    senderUiLanguage,
    tenantDefault,
  };
  const language = resolveLanguage(languages);

  /*
   * The mailbox it is going out from, read FIRST, because it decides what kind
   * of signature this is. A SHARED mailbox signs as its team (see TEAM renders
   * in signature.resolve): the mailbox's catalogue label in the sender's
   * language, then its department, then its display name.
   */
  let mailbox = null;
  if (connectionId) {
    const { rows } = await client.query(
      `SELECT c.email_address, c.display_name, c.kind, c.department,
              k.label_en, k.label_fr, k.department AS catalogue_department
         FROM email_connection c
         LEFT JOIN mail_shared_catalogue k ON k.catalogue_key = c.catalogue_key
        WHERE c.email_connection_id = $1`,
      [connectionId],
    );
    mailbox = rows[0] || null;
  }

  const person = userId && !system ? await repo.loadPerson(client, userId) : null;
  // Whatever was asked for: a mailbox both companies work in names nobody (ACC-09).
  const named = signAs === "TEAM_AND_ME" && !system && mailbox && mailbox.kind === "SHARED"
    && !(await repo.sharedAcrossTheWall(client, connectionId));
  const team = teamOf(mailbox, { system, language, signAs: named ? signAs : "TEAM", person });
  const profile = userId && !system ? await repo.getProfile(client, userId) : null;
  /*
   * WHICH COMPANY IS THIS SIGNATURE FROM?
   *
   * In a group with several legal entities the answer is NOT "the primary one"
   * — there is no such column on `corporate_entity`, and there should not be.
   * A signature carries the address of the entity that EMPLOYS the sender: if
   * you work for the Douala subsidiary, your mail must show Douala's
   * registered address, not the group flagship's.
   *
   * So, in order:
   *   employee — the entity on the sender's own staff record. The right answer.
   *   mailbox  — the entity bound to the identity being sent from. Correct for
   *              a shared box like ops@ that belongs to one entity.
   *   fallback — `loadEntity(null)` takes the OLDEST ACTIVE entity. That is a
   *              guess, and it is silent, and on a one-entity tenant it happens
   *              to be right every time, which is exactly why it went unnoticed.
   *
   * The provenance is carried rather than discarded because the third case is a
   * data gap worth telling someone about: the card prints a company the sender
   * is not recorded as working for. `signature.gaps` turns it into a link to
   * the staff record that would settle it.
   */
  // A DOCUMENT sent to a client signs with the entity ON THE DOCUMENT
  // (E2E-26): a quotation of the Douala company signed with the Mannheim one
  // told the client the wrong company. That entity outranks the sender's own.
  const documentEntityId = identity && identity.document === true && identity.entity_id ? identity.entity_id : null;
  const entitySource = documentEntityId
    ? "document"
    : (person && person.entity_id)
      ? "employee"
      : ((identity && identity.entity_id) ? "mailbox" : "fallback");
  const entity = await repo.loadEntity(client, documentEntityId || (person && person.entity_id) || (identity && identity.entity_id) || null);
  const facts = (entity && entity.statutory) || null;
  const underLaw = (r) => withLegalLine(r, facts, writtenLanguage(authoredText(writtenText)) || resolveLanguage(languages, WITH_GERMAN));
  // A person switching THEIR signature off does not switch off the team's: the
  // signature on a shared mailbox belongs to the mailbox. Nor the company's
  // line, which is not theirs to switch off.
  const off = Boolean(profile && profile.is_enabled === false && !system && !team);
  if (off || legalOnly) {
    const none = { html: "", text: "", model: null, language, cached: false };
    return facts ? underLaw({ ...none, legal_only: true }) : { ...none, disabled: true };
  }
  // A team render takes the company's template for the MAILBOX's department,
  // never the sender's personal pick: every message from info@ looks the same.
  const template = team
    ? await pickTemplate(client, {
      profile: null,
      person: { department: team.department, entity_id: person && person.entity_id },
    })
    : await pickTemplate(client, {
      profile,
      person,
      templateId: profile && profile.signature_template_id,
    });
  if (!template) {
    return underLaw({ html: "", text: "", model: null, language, cached: false, legal_only: true });
  }

  const branding = await repo.loadBranding(client);
  // Bytes, not a reference: the card renders in headless Chromium, which cannot
  // resolve a relative /media URL. See services/brand-logo.service.js.
  const logo = await cardLogo(await brandLogo.entityLogo(client, entity));

  const hash = resolveMod.sourceHash(
    inputsFor(person, entity, profile, template, mailbox, language, identity, system, branding, team),
  );
  // A team render is cached apart from the same person's own signature, per
  // mailbox and per choice, so answering info@ between two personal messages
  // does not throw away (and re-screenshot) either one.
  // A document render is cached apart from the sender's everyday signature,
  // per entity, so sending a quotation does not throw away (and re-render)
  // the card on their ordinary mail.
  //
  // A row belongs to a person OR to a key, never both: the table refuses the
  // pair (`ck_signature_render_subject`). A document render used to pass both,
  // the insert failed, and every quotation since 17/12/2026 left unsigned. So
  // the person is named inside the key.
  const identityKey = system
    ? `system:${(identity && identity.purpose) || "NOTIFICATIONS"}`
    : (team
      ? `team:${connectionId}:${userId || "anon"}:${team.signed_by ? "me" : "team"}`
      : (documentEntityId ? repo.documentKey(documentEntityId, userId) : null));
  const cacheUser = identityKey ? null : userId;
  const extras = { branding, logo, team };
  const cached = await repo.getCached(client, {
    userId: cacheUser,
    identityKey,
    language,
    format,
    scale,
  });
  if (cached && cached.source_hash === hash) {
    const model = modelFrom(person, entity, profile, template, mailbox, language, identity, system, extras);
    model.entity_source = entitySource;
    // The template that produced this render — the motto is authored on it, so
    // a missing-motto gap needs its id to link anywhere at all.
    model.template_id = template.signature_template_id || null;
    model.card_png_url = cached.storage_path
      ? mediaUrl(await tenantMediaOrigin(client), cached.storage_path)
      : null;
    return underLaw({
      html: format === "HTML" ? cached.content : htmlMod.render(model),
      text: resolveMod.textContent(model),
      model,
      language,
      cached: true,
      source_hash: hash,
    });
  }

  const model = modelFrom(person, entity, profile, template, mailbox, language, identity, system, extras);
  model.entity_source = entitySource;
  // The template that produced this render — the motto is authored on it, so
  // a missing-motto gap needs its id to link anywhere at all.
  model.template_id = template.signature_template_id || null;
  const text = resolveMod.textContent(model);

  if (format === "HTML") {
    // A card's email body is an <img> plus the text fallback, so the PNG has to
    // EXIST before the HTML that points at it is cached. Rendering it here — on
    // the miss, not on every send — is what makes that ordering hold without a
    // second pass. A failure to screenshot degrades to the text half rather than
    // failing the send: an email that goes out with a plain signature is a far
    // better outcome than one that does not go out.
    if (model.kind === "card") {
      model.card_png_url = await ensureCardPng(client, {
        model, userId, identityKey, language, hash, tenantSlug,
      });
    }
    const html = htmlMod.render(model);
    await repo.putCached(client, {
      user_id: cacheUser,
      identity_key: identityKey,
      language, format, scale, content: html, source_hash: hash,
      storage_path: model.card_png_url ? storagePathOf(model.card_png_url) : null,
    });
    return underLaw({ html, text, model, language, cached: false, source_hash: hash });
  }

  return underLaw({ html: htmlMod.render(model), text, model, language, cached: false, source_hash: hash });
}

/** The company's particulars under a signature, or alone where there is none. */
function withLegalLine(r, facts, lang) {
  const line = statutory.line(facts, lang);
  if (!line) return r;
  return {
    ...r,
    html: `${r.html || ""}${htmlMod.legalHtml(line, lang, (r.model && r.model.width_px) || undefined)}`,
    text: [r.text, line].filter(Boolean).join("\n"),
    legal_line: line,
    legal_language: lang,
    legal_facts: facts,
  };
}

/**
 * The absolute URL an email client can fetch the card from.
 *
 * `storage.publicUrl` returns `/media/<key>` — correct for the app's own pages
 * and useless in an email, where there is no page origin to resolve against. The
 * tenant's own host is the right base: a signature on mail from
 * smartls.praxisls.com should load from smartls.praxisls.com.
 *
 * IT DID NOT. This built `https://${config.APP_BASE_DOMAIN}/media/…` — the
 * APEX — which the comment above has always said was the wrong host and which
 * `middleware/host-tenent-resolver.js` lists in `PLATFORM_HOSTS`: it is the
 * platform's own domain, not any tenant's workspace. Every card that has gone
 * out points a recipient's mail client at a host that belongs to us, serves the
 * marketing site on most deployments, and is not where that tenant's media
 * lives. The symptom is the one this whole module is built to avoid — a broken
 * image in the signature, with the text fallback beneath it and nothing
 * anywhere saying why.
 *
 * So the origin is now passed IN, resolved once per render from the tenant on
 * the connection (`tenantMediaOrigin`), and this function only joins it to a
 * key.
 */
function mediaUrl(origin, key) {
  const k = String(key || "").replace(/^\/media\//, "").replace(/^\/+/, "");
  if (!k) return null;
  if (/^https?:/i.test(k)) return k;
  const base = String(origin || "").replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/media/${k}`;
}

const storagePathOf = (url) => String(url || "").replace(/^https?:\/\/[^/]+\/media\//i, "") || null;

/**
 * Render the card at 2× and put it in storage, returning its absolute URL.
 *
 * 2× because the image is displayed at 650 CSS px and a 1× copy is visibly soft
 * on the retina and HiDPI screens most people now read mail on; 3× would triple
 * the bytes on every message for no visible gain at this size.
 *
 * PUBLIC key prefix, deliberately: this image is embedded in outbound email and
 * has to be fetchable by a recipient who has no session here. It carries a
 * person's name, title and work contact details — the same things the signature
 * itself publishes to that recipient — and nothing else.
 */
/**
 * WHO THIS CONNECTION BELONGS TO — slug and asset origin, memoised.
 *
 * THE BUG THIS REPLACES, because it is worth being exact about. The previous
 * version derived the namespace from `current_database()` and memoised it in
 * ONE module-level variable:
 *
 *     let namespaceCache = null;
 *
 * One Node process serves every tenant — `registry.acquire` hands out a
 * connection per tenant from pools keyed by database name — so that variable is
 * shared by all of them. The first tenant to render a signature card filled it
 * in, and every tenant after that wrote its cards under THE FIRST TENANT'S
 * prefix: `tenant_<someone else>/signatures/…`. The slug parameter that would
 * have avoided it is never passed — neither `outbox.attachSignature` nor
 * `email.attachSystemSignature` carries one, which is precisely what the old
 * comment here said and then worked around instead of fixing.
 *
 * THE ANSWER WAS ALREADY ON THE CLIENT. `registry.acquire` stamps the tenant id
 * on every connection it hands out, for exactly this: *"anything holding a
 * tenant client can resolve its tenant, and 'the caller forgot to pass it' stops
 * being reachable."* So nothing has to be threaded through the send path after
 * all — the connection knows.
 *
 * Memoised per TENANT with a short TTL rather than forever: a tenant's host can
 * change (a custom domain is verified, a subdomain is re-pointed), and a
 * process that has been up for a week should not still be addressing the old
 * one. Sixty seconds matches the registry's own host cache.
 */
const TENANT_META_TTL_MS = 60_000;
const tenantMetaCache = new Map(); // tenant_id -> { expires, slug, origin }

const cleanSegment = (v) => String(v || "").toLowerCase().replace(/[^\w-]/g, "");

async function tenantMeta(client) {
  const tenantId = registry.tenantIdOf(client);
  if (!tenantId) return { slug: null, origin: null };

  const hit = tenantMetaCache.get(tenantId);
  if (hit && hit.expires > Date.now()) return hit;

  let meta = { slug: null, origin: null };
  try {
    meta = (await registry.workspaceOrigin(tenantId)) || meta;
  } catch (err) {
    // NOT silent: an unreadable registry means every card this process renders
    // is addressed at a guess, and the whole point of this file's history is
    // that a signature failing quietly costs weeks.
    logger.warn({ err: err.message, tenant_id: tenantId }, "signature: tenant host lookup failed");
  }
  const row = { ...meta, expires: Date.now() + TENANT_META_TTL_MS };
  tenantMetaCache.set(tenantId, row);
  return row;
}

/**
 * The tenant namespace for a storage key — `tenant_<this>/signatures/…`.
 *
 * The slug, now that the connection can supply it, because that is what every
 * OTHER storage caller uses (`req.tenant.slug`) and a second shape for the same
 * namespace is a key that reads as another tenant's. The database name is kept
 * as the last resort for a connection with no tenant stamped on it — a test
 * double, or a script holding a raw pool — where a wrong-but-stable namespace
 * still beats an empty one.
 */
async function tenantNamespace(client, tenantSlug) {
  if (tenantSlug) return cleanSegment(tenantSlug) || "unknown";

  const { slug } = await tenantMeta(client);
  if (slug) return cleanSegment(slug) || "unknown";

  try {
    const { rows } = await client.query("SELECT current_database() AS db");
    return cleanSegment(rows[0] && rows[0].db) || "unknown";
  } catch {
    /* @silent:storage a namespace we cannot read is not a reason to skip the
       render — "unknown" still produces a servable, correctly-shaped key. */
    return "unknown";
  }
}

/**
 * The origin a recipient's mail client fetches this tenant's card from.
 *
 * Three steps down, and each one is a worse answer than the last:
 *
 *   1. the tenant's registered workspace host — the right answer, and the one
 *      the platform provisions a certificate for;
 *   2. `<slug>.<APP_BASE_DOMAIN>` — the conventional shape, for a tenant whose
 *      registry row has no subdomain yet;
 *   3. the apex, which is what this always did and is very likely wrong.
 *
 * Step 3 is kept rather than returning null so that no deployment is made worse
 * by this change: a single-host install where the apex IS the app keeps working
 * exactly as before (and in fact reaches step 1, because its subdomain row says
 * so). It carries a warning, because reaching it means we are about to put a
 * platform host in a tenant's outbound mail and nobody would otherwise know.
 */
async function tenantMediaOrigin(client) {
  const { slug, origin } = await tenantMeta(client);
  if (origin) return origin;
  if (slug) return `https://${cleanSegment(slug)}.${config.APP_BASE_DOMAIN}`;
  logger.warn(
    { base: config.APP_BASE_DOMAIN },
    "signature: no tenant host resolved — the card will be addressed at the platform apex",
  );
  return `https://${config.APP_BASE_DOMAIN}`;
}

async function ensureCardPng(client, { model, userId, identityKey, language, hash, tenantSlug }) {
  const who = String(userId || identityKey || "system").replace(/[^\w-]/g, "");
  // `tenant_<slug>/signatures/...` — the shape every other storage caller uses,
  // and the ONLY shape /media will serve. The first version of this wrote
  // `public/signatures/...`, which reads as though it says "public" and does the
  // opposite: media-guard takes the SECOND segment as the visibility class, so
  // that key resolved to the segment "signatures" under a tenant called
  // "public", failed `isPublicStorageKey`, and produced a URL the mount refuses.
  // Every card rendered under it was a 403 in the recipient's mail client.
  const slug = await tenantNamespace(client, tenantSlug);
  const key = `tenant_${slug}/signatures/${who}-${language}-${hash.slice(0, 12)}.png`;

  try {
    const png = await pngMod.render(model, 2);
    const stored = await storage.put(png.buffer, { key, contentType: "image/png" });
    const url = mediaUrl(await tenantMediaOrigin(client), stored.key || key);
    logger.debug({ user_id: userId, key: stored.key || key, bytes: png.buffer.length }, "signature card rendered");
    return url;
  } catch (err) {
    // NOT a silent catch. The first version swallowed this entirely, and the
    // failure mode it hid is the whole feature quietly not working: the send
    // still succeeds, the text fallback still renders, and the recipient gets a
    // plain block where the card should be — with nothing anywhere saying why.
    // That is exactly the class doc/ERROR_HANDLING.md exists to stop being
    // invisible. Degrading is still right; degrading in silence was not.
    logger.error(
      { err: err.message, user_id: userId, identity_key: identityKey, key },
      "signature card render failed — the email will carry the text fallback only",
    );
    metrics.inc(
      "praxis_signature_card_render_failures_total", {}, 1,
      "Signature card PNG renders that failed and fell back to text-only.",
    );
    return null;
  }
}

async function renderPng(client, { userId, language = "en", scale = 1, shot = undefined }) {
  const r = await resolveFor(client, { userId, language, format: "PNG", scale });
  if (!r.model) throw new AppError("NOT_FOUND", "No signature to render", 404);
  const png = await pngMod.render(r.model, scale, shot);
  await repo.putCached(client, {
    user_id: userId,
    identity_key: null,
    language: r.language,
    format: "PNG",
    scale: png.scale,
    content: null,
    storage_path: null,
    source_hash: r.source_hash,
  });
  return png;
}

/**
 * Render one PNG per selected member of staff and return them as one ZIP.
 *
 * WHY SEQUENTIALLY. `signature.png.js` keeps ONE Chromium and opens a page per
 * shot. Rendering a 40-person team in parallel would open 40 pages against that
 * single browser and spike memory on a box that is also serving requests; the
 * screenshots are ~200 ms each, so a team completes in seconds either way. This
 * is a manager clicking a button, not a hot path.
 *
 * WHY A PARTIAL RESULT IS RETURNED RATHER THAN AN ERROR. One person with no
 * employee row, or a logo the storage backend cannot hand back, must not cost
 * the other thirty-nine their signatures. Failures come back in `skipped` so the
 * caller can say which, rather than being swallowed.
 */
async function renderBatch(client, { userIds = [], language = "en", scale = 2, shot = undefined } = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) throw new AppError("VALIDATION_ERROR", "Select at least one member of staff", 422);
  if (ids.length > 200) throw new AppError("VALIDATION_ERROR", "Batch is limited to 200 people at a time", 422);

  const files = [];
  const skipped = [];

  for (const userId of ids) {
    try {
      const r = await resolveFor(client, { userId, language, format: "PNG", scale });
      if (!r.model) { skipped.push({ user_id: userId, reason: "no_signature" }); continue; }
      const png = await pngMod.render(r.model, scale, shot);
      const who = (r.model.person && r.model.person.full_name) || userId;
      files.push({ name: `Signature_${String(who).trim().replace(/\s+/g, "_")}.png`, data: png.buffer });
    } catch (err) {
      skipped.push({ user_id: userId, reason: err && err.code ? err.code : "render_failed" });
    }
  }

  if (!files.length) throw new AppError("NOT_FOUND", "No signature could be rendered for the selected staff", 404);
  return { buffer: zipMod.build(files), count: files.length, skipped };
}

/**
 * The card document, for the on-screen preview.
 *
 * Returns the SAME document `signature.png.js` screenshots, fonts and all, so
 * the preview is not a reimplementation of the card in React that can drift
 * from it — it is the card. The client renders it in a sandboxed iframe, which
 * is also what keeps the card's own CSS (bare `.card`, `.person-name`) from
 * leaking into the app's stylesheet.
 *
 * The embedded fonts make this ~270 kB. That is a real cost, paid on a preview
 * the user explicitly opened, and it buys the one guarantee the screen exists
 * to give: what you approve is what is sent.
 */
async function cardPreview(client, { userId, language = "en", can = {} } = {}) {
  const r = await resolveFor(client, { userId, language, format: "PREVIEW" });
  if (!r.model) throw new AppError("NOT_FOUND", "No signature to preview", 404);
  if (r.model.kind !== "card") {
    return {
      kind: r.model.kind, document: null, html: r.html,
      width: r.model.width_px, height: r.model.height_px,
      gaps: gapsMod.gaps(r.model, can),
      legal_line: r.legal_line || null, legal_language: r.legal_language || null,
    };
  }
  const fontsCss = require("./signature.fonts").fontFaceCss();
  const cardMod = require("./signature.card");
  return {
    kind: "card",
    document: cardMod.document(r.model, r.model.palette, r.model.fonts, fontsCss),
    width: cardMod.size(r.model).width,
    height: cardMod.size(r.model).height,
    palette: r.model.palette,
    fonts: r.model.fonts,
    language: r.language,
    gaps: gapsMod.gaps(r.model, can),
    // Text under the card in the email, so it is not in the card's document.
    legal_line: r.legal_line || null,
    legal_language: r.legal_language || null,
  };
}

/**
 * THE CARD'S COLOUR ROLES — which of the tenant's brand colours paints what.
 *
 * WHY THIS EXISTS, given that the templates screen says in so many words that
 * the card's colours are not editable there. It still says it, and it is still
 * true: nothing here sets a colour. What this pair of endpoints moves is a
 * ROLE — "the name is painted with Accent deep" becomes "the name is painted
 * with Secondary" — and the only values it accepts are the five brand colours
 * Appearance already stores. A tenant whose deep accent is their orange and
 * whose secondary is their blue could not previously get a blue name without
 * editing the brand itself, which would have moved that colour everywhere else
 * in the product too. That is the gap: not a missing colour picker, a missing
 * mapping.
 *
 * So the brand stays set in one place, and the card says which parts of itself
 * each brand colour paints. Change the blue in Appearance and the name follows,
 * because what is stored here is the NAME of the colour and never its hex.
 *
 * ON THE TEMPLATE, NOT THE PERSON. The mapping lives in `signature_template.
 * layout`, so it is MOD-70 and it moves everyone on that template at once. A
 * per-person override would let a company's outbound mail arrive in as many
 * colourways as it has staff, which is the opposite of what a white-label
 * product is for.
 */
function paletteFor(template, branding) {
  const layout = (template && template.layout) || {};
  return {
    template: {
      signature_template_id: template.signature_template_id,
      name: template.name,
      kind: layout.kind || "classic",
      is_system: Boolean(template.is_system),
      is_default: Boolean(template.is_default),
      scope_kind: template.scope_kind,
      scope_value: template.scope_value,
    },
    // Only the card paints with these. A tenant still on `smartls_classic` gets
    // the roles and an honest `kind`, so the screen can say the mapping will not
    // show up until they switch rather than offering controls that do nothing.
    brand: paletteMod.swatches(branding),
    roles: paletteMod.roles(branding, layout),
  };
}

/**
 * The mapping as it applies to the CALLER — their own template, not the tenant
 * default, because a person on a department template needs to see the colours
 * their own card is painted with.
 *
 * Deliberately lighter than `resolveFor`: picking the template is the same two
 * reads, and the rest of that function (the entity, the logo bytes, the render
 * cache) exists to draw a card nobody is asking for here.
 */
async function getPalette(client, { userId } = {}) {
  const branding = await repo.loadBranding(client);
  const person = await repo.loadPerson(client, userId);
  const profile = await repo.getProfile(client, userId);
  const template = await pickTemplate(client, {
    profile, person, templateId: profile && profile.signature_template_id,
  });
  if (!template) throw new AppError("NOT_FOUND", "No signature template to colour", 404);
  return paletteFor(template, branding);
}

/**
 * Point one or more roles at a brand colour. `null` clears the re-point and
 * hands the role back to the default mapping — there is no separate reset,
 * because "the default" is a value like any other.
 *
 * The write goes through `updateTemplate` rather than straight to the repo so it
 * picks up the audit row, the template-changed event and — the one that matters
 * — `deleteAllCached`. A recoloured card that nobody sees until their next
 * unrelated edit is the staleness bug `source_hash` was built for, and the cache
 * is keyed on inputs that include `template_updated`, so this is belt and braces
 * rather than either on its own.
 */
async function savePalette(client, templateId, roles = {}, actor = {}) {
  const template = await repo.getTemplate(client, templateId);
  if (!template) throw new AppError("NOT_FOUND", "template not found", 404);

  const layout = { ...(template.layout || {}) };
  const before = JSON.stringify(layout);
  for (const { role } of paletteMod.CARD_ROLES) {
    const next = roles[role];
    if (next === undefined) continue;
    const from = paletteMod.sourceKey(role);
    const pin = paletteMod.pinKey(role);
    const custom = paletteMod.hex(next);
    if (next === null) {
      // Back to the brand default: neither a re-point nor a colour of its own.
      delete layout[from];
      delete layout[pin];
    } else if (custom) {
      // A colour of the signature's own. The re-point outranks a pin, so it has
      // to go or the colour just chosen would never paint.
      delete layout[from];
      layout[pin] = custom;
    } else {
      // A brand colour by name. A pin is left in place under it, so clearing
      // the re-point later is a true undo (the precedence note in
      // signature.palette.js).
      layout[from] = next;
    }
  }
  const changed = JSON.stringify(layout) !== before;

  const branding = await repo.loadBranding(client);
  if (!changed) return paletteFor(template, branding);

  const row = await updateTemplate(client, templateId, { layout }, actor);
  return paletteFor(row, branding);
}

/**
 * THE MOTTO / SLOGAN — the line in the script face across the bottom of the card.
 *
 * WHY IT HAS ITS OWN PAIR OF ENDPOINTS rather than riding on the template PATCH
 * that already accepts `copy_en` / `copy_fr`. Those two columns are opaque JSON
 * blobs holding every piece of authored copy a template carries. Writing the
 * motto through them means the caller must read the blob, merge one key and
 * write the whole thing back — and a client that gets that read-modify-write
 * wrong silently erases the confidentiality notice sitting in the same object.
 * That is not a hypothetical: it is the ordinary outcome of a PATCH that sends
 * `{copy_en: {motto: "..."}}`, which is exactly what the obvious client code
 * does.
 *
 * So the merge lives here, once, on the server, and the wire format is a
 * string per language.
 *
 * PER LANGUAGE, because the card is bilingual and a French motto is not a
 * translation the product can invent.
 */
async function getMotto(client, templateId) {
  const t = await repo.getTemplate(client, templateId);
  if (!t) throw new AppError("NOT_FOUND", "template not found", 404);
  return {
    signature_template_id: t.signature_template_id,
    name: t.name,
    en: (t.copy_en && t.copy_en.motto) || "",
    fr: (t.copy_fr && t.copy_fr.motto) || "",
  };
}

/**
 * Set the motto for one or both languages. Omitting a language leaves it alone;
 * sending an empty string clears it, which is how a motto is removed — there is
 * no separate delete, because "no motto" is a value, not a missing record.
 */
async function saveMotto(client, templateId, { en, fr } = {}, actor = {}) {
  const t = await repo.getTemplate(client, templateId);
  if (!t) throw new AppError("NOT_FOUND", "template not found", 404);

  const fields = {};
  // Spread the EXISTING blob first — the whole point of this endpoint.
  if (en !== undefined) fields.copy_en = { ...(t.copy_en || {}), motto: String(en).trim() };
  if (fr !== undefined) fields.copy_fr = { ...(t.copy_fr || {}), motto: String(fr).trim() };
  if (!Object.keys(fields).length) return getMotto(client, templateId);

  await updateTemplate(client, templateId, fields, actor);
  return getMotto(client, templateId);
}

/**
 * THE TWO NOTICES under the card: a short notice (a change of domain, a move)
 * and the confidentiality notice. Per language, merged into the copy blobs on
 * the server for the reason `saveMotto` gives: a client that writes the whole
 * blob back erases whatever it did not send.
 */
async function getNotices(client, templateId) {
  const t = await repo.getTemplate(client, templateId);
  if (!t) throw new AppError("NOT_FOUND", "template not found", 404);
  const en = t.copy_en || {};
  const fr = t.copy_fr || {};
  return {
    signature_template_id: t.signature_template_id,
    notice: { en: en.notice || "", fr: fr.notice || "" },
    confidentiality: { en: en.confidentiality || "", fr: fr.confidentiality || "" },
  };
}

async function saveNotices(client, templateId, body = {}, actor = {}) {
  const t = await repo.getTemplate(client, templateId);
  if (!t) throw new AppError("NOT_FOUND", "template not found", 404);
  const next = { copy_en: { ...(t.copy_en || {}) }, copy_fr: { ...(t.copy_fr || {}) } };
  for (const key of ["notice", "confidentiality"]) {
    const v = body[key];
    if (!v) continue;
    if (v.en !== undefined) next.copy_en[key] = String(v.en).trim();
    if (v.fr !== undefined) next.copy_fr[key] = String(v.fr).trim();
  }
  await updateTemplate(client, templateId, next, actor);
  return getNotices(client, templateId);
}

/**
 * WHICH ADDRESSES THE SIGNATURE SHOWS. They are the entity's own rows,
 * pulled from it rather than typed here, so the signature cannot drift from
 * the company record. What this screen owns is the choice and the label.
 *
 * The entity is the caller's (their staff record's), else the company's first.
 * When nothing has been ticked yet, the canonical row reads as ticked, because
 * that is what the card shows: saving then writes the choice out explicitly.
 */
async function getAddresses(client, { userId, entityId = null } = {}) {
  const person = entityId ? null : await repo.loadPerson(client, userId);
  const entity = await repo.loadEntity(client, entityId || (person && person.entity_id) || null);
  if (!entity) throw new AppError("NOT_FOUND", "No company entity to take addresses from", 404);
  const rows = await repo.listAddresses(client, entity.entity_id);
  const anyTicked = rows.some((a) => a.on_signature);
  return {
    entity: { entity_id: entity.entity_id, name: entity.legal_name || entity.trading_name || null },
    addresses: rows.map((a, i) => ({
      address_id: a.address_id,
      type: a.type,
      text: resolveMod.officesOf({ offices: [{ ...a, country: a.country_code }] }, "en")
        .map((o) => o.lines.join(", ")).join(""),
      on_signature: anyTicked ? Boolean(a.on_signature) : i === 0,
      label_en: a.label_en || "",
      label_fr: a.label_fr || "",
    })),
  };
}

async function saveAddresses(client, { entity_id: entityId, addresses = [] } = {}, actor = {}) {
  const known = new Set((await repo.listAddresses(client, entityId)).map((a) => a.address_id));
  const marks = addresses.filter((a) => known.has(a.address_id));
  if (!marks.length) throw new AppError("NOT_FOUND", "None of those addresses belong to this entity", 404);
  await repo.saveAddressMarks(client, entityId, marks);
  await repo.deleteAllCached(client);
  await emitEvent(client, {
    eventTypeKey: events.CACHE_INVALIDATED, moduleKey: events.ADMIN_MODULE,
    entityRef: `corporate_entity:${entityId}`, actorUserId: actor.user_id || null,
    payload: { reason: "signature.addresses", shown: marks.filter((m) => m.on_signature).length },
  }).catch(() => { /* @silent:storage the marks are saved; the audit row is best effort */ });
  return getAddresses(client, { entityId });
}

/**
 * THE WHOLE SIGNATURE, FOR USE OUTSIDE PRAXIS.
 *
 * A downloaded PNG is the card alone, so a signature pasted into Outlook from
 * it lost the domain notice and the confidentiality notice, which are live text
 * under the card (tenant, 1 Dec 2026). This is the exact HTML Praxis bakes into
 * sent mail: the card image, hosted on the tenant's own host, with both notices
 * beneath it as text. Pasted into Outlook's or Gmail's signature settings it is
 * the same signature mail from Praxis carries.
 */
async function signatureForUse(client, { userId, language = "en" } = {}) {
  // Through module.exports so a test can stand in for the full render.
  const r = await module.exports.resolveFor(client, { userId, language, format: "HTML" });
  if (!r || r.disabled || r.legal_only || !r.html) {
    throw new AppError("NOT_FOUND", "There is no signature for this person yet", 404);
  }
  return { html: r.html, text: r.text, language: r.language };
}

const SEND_COPY = {
  en: {
    subject: "Your email signature",
    hello: (n) => (n ? `Hello ${n},` : "Hello,"),
    lead: "Here is your email signature, ready for Outlook or Gmail:",
    steps: [
      "Select everything between the two lines below and copy it.",
      "Outlook: File, Options, Mail, Signatures, New, then paste. Outlook on the web: Settings, Mail, Compose and reply. Gmail: Settings, See all settings, Signature, Create new.",
      "Save it, and choose it for new messages and for replies.",
    ],
  },
  fr: {
    subject: "Votre signature e-mail",
    hello: (n) => (n ? `Bonjour ${n},` : "Bonjour,"),
    lead: "Voici votre signature e-mail, prête pour Outlook ou Gmail :",
    steps: [
      "Sélectionnez tout ce qui se trouve entre les deux lignes ci-dessous et copiez-le.",
      "Outlook : Fichier, Options, Courrier, Signatures, Nouveau, puis collez. Outlook sur le web : Paramètres, Courrier, Composer et répondre. Gmail : Paramètres, Voir tous les paramètres, Signature, Créer.",
      "Enregistrez-la et choisissez-la pour les nouveaux messages et les réponses.",
    ],
  },
};

/**
 * Email a member of staff their own complete signature, from the sender's own
 * mailbox, so they install it themselves. The sender's signature is left off:
 * a message whose whole point is somebody else's signature must not end with a
 * second one.
 */
async function sendSignatureTo(client, { userId, language = "en" } = {}, actor = {}) {
  const person = await repo.loadPerson(client, userId);
  const to = person && (person.employee_email || person.user_email);
  if (!to) throw new AppError("NOT_FOUND", "This person has no email address to send to", 404);

  const mailboxes = await require("../mail/mailbox.service").listForUser(client, actor.user_id);
  const from = (mailboxes || []).find((m) => m.kind === "PERSONAL");
  if (!from) {
    throw new AppError("NO_MAILBOX", "Connect your own mailbox under My Mailbox to send from it", 422);
  }

  const sig = await module.exports.signatureForUse(client, { userId, language });
  const copy = SEND_COPY[sig.language === "fr" ? "fr" : "en"];
  // The signatory name's first word ("Joel EFALA" -> "Joel"): the full name
  // is often surname-first here, and "Hello ESSAMA" greets nobody.
  const first = String(nameOf(person) || "").trim().split(/\s+/)[0] || "";
  const rule = '<hr style="border:0;border-top:1px solid #cbd5e1;margin:16px 0">';
  const html = `<div style="font-family:sans-serif;font-size:14px;line-height:20px;color:#1e293b">`
    + `<p>${htmlMod.esc(copy.hello(first))}</p><p>${htmlMod.esc(copy.lead)}</p>`
    + `<ol>${copy.steps.map((s) => `<li>${htmlMod.esc(s)}</li>`).join("")}</ol></div>`
    + `${rule}${sig.html}${rule}`;
  const text = [copy.hello(first), "", copy.lead, ...copy.steps.map((s, i) => `${i + 1}. ${s}`), "", "----", sig.text, "----"].join("\n");

  const queued = await require("../mail/outbox.service").send(client, actor, {
    connectionId: from.email_connection_id,
    to: [to],
    subject: copy.subject,
    html,
    text,
    no_signature: true,
  });
  return { to, from: from.email_address, ...queued };
}

async function listStaff(client, query) {
  return repo.listSignatureStaff(client, query || {});
}

async function getOwnProfile(client, userId) {
  const person = await repo.loadPerson(client, userId);
  const profile = await repo.getProfile(client, userId);
  const preview = await resolveFor(client, { userId, language: (profile && profile.language) || "en" });
  // `signature_name` is the name the card prints, formatted the way the card
  // formats it, so Your Details reads the same as the Live Preview beside it.
  const signatureName = person && nameOf(person);
  return {
    person: person && { ...person, signature_name: signatureName ? formatSignerName(signatureName) : null },
    profile,
    preview,
  };
}

async function saveOwnProfile(client, userId, fields, actor = {}) {
  const row = await repo.upsertProfile(client, userId, fields);
  await repo.deleteCachedForUser(client, userId);
  await emitEvent(client, {
    eventTypeKey: events.PROFILE_CHANGED, moduleKey: events.MODULE,
    entityRef: events.profileRef(userId), actorUserId: actor.user_id || userId,
    payload: { fields: Object.keys(fields || {}) },
  }).catch(() => { /* @silent:storage the profile row is the outcome */ });
  return row;
}

async function listTemplates(client, q) {
  return repo.listTemplates(client, q);
}

async function updateTemplate(client, id, fields, actor = {}) {
  const before = await repo.getTemplate(client, id);
  if (!before) throw new AppError("NOT_FOUND", "template not found", 404);
  if (fields.is_active === false && before.is_system) {
    throw new AppError("SYSTEM_TEMPLATE", "A seeded template can be edited but not deactivated or deleted.", 422);
  }
  let row;
  if (fields.is_default === true && !before.is_default) {
    /* Choosing the company layout. Not a field update: the previous default
     * has to be cleared in the same transaction (see `setCompanyDefault`), and
     * the company's motto goes with the company, not with the layout it
     * happened to be typed on. Without the carry-over, switching layout would
     * silently drop the motto from every signature. */
    const previous = await repo.defaultTemplate(client, {});
    await repo.setCompanyDefault(client, id);
    // The motto and both notices are the company's words, not the layout's.
    const carried = {};
    for (const k of ["copy_en", "copy_fr"]) {
      const from = (previous && previous[k]) || {};
      const words = {};
      for (const w of ["motto", "notice", "confidentiality"]) if (from[w]) words[w] = from[w];
      if (Object.keys(words).length) carried[k] = { ...(before[k] || {}), ...words };
    }
    // eslint-disable-next-line no-unused-vars -- taken out: the swap above owns them
    const { is_default, scope_kind, scope_value, ...rest } = fields;
    row = await repo.updateTemplate(client, id, { ...carried, ...rest });
  } else {
    row = await repo.updateTemplate(client, id, fields);
  }
  await repo.deleteAllCached(client);
  await emitEvent(client, {
    eventTypeKey: events.TEMPLATE_CHANGED, moduleKey: events.ADMIN_MODULE,
    entityRef: events.ref(id), actorUserId: actor.user_id || null,
    payload: { key: row.key },
  }).catch(() => { /* @silent:storage the template row is the outcome */ });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "signature.template.changed",
    moduleKey: events.ADMIN_MODULE, entityRef: events.ref(id),
    before, after: row,
  }).catch(() => { /* @silent:storage */ });
  return row;
}

async function invalidateForUser(client, userId) {
  await repo.deleteCachedForUser(client, userId);
  await emitEvent(client, {
    eventTypeKey: events.CACHE_INVALIDATED, moduleKey: events.MODULE,
    entityRef: events.profileRef(userId), payload: { reason: "employee.updated" },
  }).catch(() => { /* @silent:storage invalidation is the delete */ });
  return { user_id: userId, invalidated: true };
}

/**
 * Everything derived from the company: staff renders AND the system blocks.
 *
 * The staff half was here. The SYSTEM half was not, and on an entity change it
 * is the half that matters most: the corporate block on an OTP, a notification
 * or an invoice mail is derived entirely from `corporate_entity` — legal name,
 * address, P.O. Box, RCCM, NIU, share capital. Those renders are keyed by
 * `identity_key` rather than by a user, so `deleteCachedForUser` never reached
 * them; `signature_render` has no TTL; and a company that changed office would
 * have gone on printing its old address on system mail indefinitely.
 * `deleteCachedForIdentity` existed for exactly this and had no caller.
 *
 * Every identity is dropped rather than a computed subset: they all render the
 * same corporate block from the same entity, so there is no identity that an
 * entity change leaves correct, and the cost is one re-render on next send.
 */
async function invalidateForEntity(client, entityId) {
  const users = await repo.usersForEntity(client, entityId);
  await repo.deleteCachedForEntity(client, entityId);
  const identities = await repo.deleteAllIdentityCached(client);
  await emitEvent(client, {
    eventTypeKey: events.CACHE_INVALIDATED, moduleKey: events.MODULE,
    entityRef: `corporate_entity:${entityId}`,
    payload: { reason: "entity.updated", users: users.length, identities },
  }).catch(() => { /* @silent:storage */ });
  return { entity_id: entityId, users: users.length, identities };
}

/**
 * Attach a resolved signature to already-serialized body parts.
 * Never rewrites a stored email_message — callers pass the HTML they are
 * about to queue.
 */
function bake(html, text, resolved) {
  if (!resolved || resolved.disabled || !resolved.html) return { html, text };
  return {
    html: htmlMod.appendToHtml(html, resolved.html),
    text: htmlMod.appendToText(text, resolved.text),
  };
}

module.exports = {
  RENDERER_VERSION,
  tenantNamespace, tenantMediaOrigin,
  resolveFor, teamOf, renderPng, renderBatch, listStaff, cardPreview, getOwnProfile, saveOwnProfile,
  listTemplates, updateTemplate, getMotto, saveMotto, getPalette, savePalette,
  getNotices, saveNotices, getAddresses, saveAddresses, signatureForUse, sendSignatureTo,
  invalidateForUser, invalidateForEntity, bake, cardLogo,
};
