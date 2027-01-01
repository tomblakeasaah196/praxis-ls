/**
 * Corporate entities (MOD-01) — the legal companies a tenant operates. Every
 * dossier, invoice and ledger entry hangs off an entity_id. Code is unique; NIU/
 * RCCM, doc_prefix and fiscal-year-start drive numbering and statutory outputs.
 * All SQL is in the repo; the pure rules are in rules.js.
 *
 * Since 0515 an entity is a dossier rather than a form: statutory identity, group
 * structure, people and shareholding, contacts, addresses and registrations, plus
 * the downstream defaults (currency, payroll country, accounting framework) that
 * HR, payroll and invoicing inherit when a user picks this entity.
 */
"use strict";

const crypto = require("crypto");
const { insertOne } = require("../../../shared/db/query-helpers");
const repo = require("./corporate_entity.repo");
const events = require("./corporate_entity.events");
const rules = require("./corporate_entity.rules");
const renewalRules = require("./corporate_entity.renewals");
const lh = require("../entity-letterhead.service");
const letterheadService = lh;
const letterheadBlocks = require("../../../services/documents/templates/letterhead-blocks");
const dossierService = require("../entity-360.service");
const storage = require("../../../services/storage.service");
const imagePipeline = require("../../../services/image-pipeline.service");
const brandLogo = require("../../../services/brand-logo.service");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const opsRef = require("../../../services/documents/operation-reference");
const { companyToday } = require("../../../services/documents/numbering.service");

const ref = (id) => "corporate_entity:" + id;

// Per-entity document logo upload — mirrors branding.uploadLogo, but keyed per
// entity and gated MOD-01 (branding's own upload is MOD-70, which would force
// settings-admin rights just to set an entity's letterhead logo).
const LOGO_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };
const MAX_LOGO_BYTES = 512 * 1024;

/**
 * Old camelCase argument names -> the column they meant. The pre-fix create()
 * took a hand-picked camelCase object, which is exactly how DATA 2.7 happened:
 * the shared schema validated ~40 snake_case fields, the controller re-mapped
 * 18 of them by hand, and the other twenty were silently dropped on POST while
 * PATCH (driven by repo.WRITABLE) persisted them all — so the edit modal opened
 * half-empty on an entity the user had just filled in completely. The map keeps
 * any straggler caller on the old shape working while the column names are now
 * the one canonical spelling.
 */
const CREATE_CAMEL_ALIASES = {
  legalName: "legal_name", tradingName: "trading_name", countryCode: "country_code",
  bankBlock: "bank_block", docPrefix: "doc_prefix", defaultLanguage: "default_language",
  fiscalYearStartMonth: "fiscal_year_start_month", legalForm: "legal_form",
  incorporationDate: "incorporation_date", accountingFramework: "accounting_framework",
  registrationStatus: "registration_status", parentEntityId: "parent_entity_id",
  relationshipType: "relationship_type",
};

/**
 * Register a corporate entity with optional atomic initial registered address (PR-02).
 *
 * The entity and its initial REGISTERED address must commit or fail together
 * (Decision Q7 / CE-08 / CE-19). The previous client flow POSTed the entity and
 * then issued a second POST for the address, logging only a console warning on
 * failure and leaving the offline outbox unaware of the dependent write. That
 * allowed a successful create to silently lose its address and an offline create
 * to be reported complete before both records existed.
 *
 * This implementation moves the boundary to the server: one transaction owns
 * both rows. If the address payload is present and contains any meaningful
 * content, it is inserted in the same BEGIN/COMMIT block as the entity. Any
 * failure rolls back both — no partial success, no orphaned dependent row.
 *
 * Idempotency: the tenant router's idempotency middleware stores the response
 * against the Idempotency-Key. A replay of the same key returns the original
 * entity response without re-executing this transaction, which prevents duplicate
 * entities and duplicate initial addresses on reconnect (outbox flush).
 */
/**
 * Numbers are unique per company because each company's Document Prefix leads
 * them (audit D4, 15/12/2026). Two companies with one prefix would print the
 * same SLAS-INV-2026-0001 from two counters, so a prefix another company
 * already uses is refused.
 *
 * A NEW company left blank takes the column's default (0100), so that is the
 * value checked for it (23/12/2026): skipped, a second blank company shared the
 * first one's numbers, and its first client was refused for a number in use.
 */
const DEFAULT_DOC_PREFIX = "SLS";

async function assertNewDocPrefix(client, { prefix, code }) {
  if (typeof prefix === "string" && prefix.trim()) return assertDocPrefixFree(client, prefix);
  const owner = await docPrefixOwner(client, DEFAULT_DOC_PREFIX);
  if (!owner) return;
  throw new AppError(
    "DOC_PREFIX_IN_USE",
    `Give this company its own Document Prefix, such as ${code}. Left empty it would be ${DEFAULT_DOC_PREFIX}, which ${owner} already uses, and their document numbers would be the same.`,
    409,
    { doc_prefix: [`Give this company its own, such as ${code}.`] },
  );
}

/** The code of the company that already uses a prefix, else null. */
async function docPrefixOwner(client, prefix, exceptId = null) {
  const { rows } = await client.query(
    "SELECT code FROM corporate_entity WHERE upper(btrim(doc_prefix)) = upper($1) AND ($2::uuid IS NULL OR entity_id <> $2::uuid) LIMIT 1",
    [prefix, exceptId],
  );
  return rows[0] ? rows[0].code : null;
}

async function assertDocPrefixFree(client, prefix, exceptId = null) {
  const p = typeof prefix === "string" ? prefix.trim() : "";
  if (!p) return;
  const owner = await docPrefixOwner(client, p, exceptId);
  if (owner) {
    throw new AppError(
      "DOC_PREFIX_IN_USE",
      `The Document Prefix ${p} is already used by ${owner}. Each company needs its own, or their document numbers would be the same.`,
      409,
      { doc_prefix: [`Already used by ${owner}.`] },
    );
  }
}

async function create(client, input = {}, actorArg = null) {
  const { actor = actorArg || {}, ...body } = input;
  for (const [camel, col] of Object.entries(CREATE_CAMEL_ALIASES)) {
    if (body[camel] !== undefined && body[col] === undefined) body[col] = body[camel];
    delete body[camel];
  }

  // PR-02: initial_address is not a column; it is a dependent child that must be
  // created atomically with the entity. Extract it before building the entity fields.
  const { initial_address: rawInitialAddress, initialAddress, ...entityBody } = body;
  const initialAddressInput = rawInitialAddress || initialAddress || null;

  const code = entityBody.code;
  const existing = await repo.getByCode(client, code);
  if (existing) throw new AppError("DUPLICATE_CODE", `An entity with code ${code} already exists`, 409);
  rules.assertFiscalMonth(entityBody.fiscal_year_start_month);
  await assertNewDocPrefix(client, { prefix: entityBody.doc_prefix, code });

  if (entityBody.parent_entity_id) {
    const parent = await repo.get(client, entityBody.parent_entity_id);
    if (!parent) throw new AppError("NOT_FOUND", "The parent entity does not exist", 404);
  }

  // Column values for the INSERT. Nulls are dropped ON CREATE only: there is no
  // previous value to clear, and omitting the column is what lets the DEFAULTs
  // and the 0515 triggers derive `accounting_framework`, `default_currency`,
  // `payroll_country`, `incorporation_country`, `numbering_reset`, `doc_prefix`,
  // `default_language` and `country_code` — the trigger is the one place that
  // knows how to read country_profile. (PATCH keeps sending explicit nulls,
  // because there a null means "clear this".)
  const fields = { code };
  for (const k of repo.WRITABLE) {
    if (entityBody[k] !== undefined && entityBody[k] !== null) fields[k] = entityBody[k];
  }
  if (fields.bank_block !== undefined) fields.bank_block = JSON.stringify(fields.bank_block || {});
  // Service-owned column, so not in WRITABLE — but the create schema allows
  // starting life as a DRAFT, and the 0515 trigger defaults it to ACTIVE.
  if (entityBody.registration_status) fields.registration_status = entityBody.registration_status;

  await client.query("BEGIN");
  try {
    const row = await repo.insert(client, fields);

    // Atomic initial registered address (PR-02 / CE-08 / CE-19)
    let initialAddressRow = null;
    if (initialAddressInput) {
      const hasContent = (a) => {
        if (!a || typeof a !== "object") return false;
        const keys = ["line1", "line2", "city", "region", "postal_code", "country_code", "po_box"];
        return keys.some((k) => {
          const v = a[k];
          return v !== undefined && v !== null && String(v).trim() !== "";
        });
      };

      if (hasContent(initialAddressInput)) {
        // Force canonical values: REGISTERED type and primary flag, regardless of
        // what the client sent — the initial address is always the registered office.
        const addressData = {
          entity_id: row.entity_id,
          type: "REGISTERED",
          line1: initialAddressInput.line1 ?? null,
          line2: initialAddressInput.line2 ?? null,
          city: initialAddressInput.city ?? null,
          region: initialAddressInput.region ?? null,
          postal_code: initialAddressInput.postal_code ?? null,
          country_code:
            initialAddressInput.country_code ||
            entityBody.country_code ||
            fields.country_code ||
            null,
          po_box: initialAddressInput.po_box ?? null,
          is_primary: true,
          is_active: initialAddressInput.is_active !== undefined ? initialAddressInput.is_active : true,
        };

        // Re-use the same allow-list the nested address endpoint uses, so validation
        // parity is preserved. The parent column is included explicitly.
        const ADDRESS_WRITABLE = [
          "type",
          "line1",
          "line2",
          "city",
          "region",
          "postal_code",
          "country_code",
          "po_box",
          "is_primary",
          "is_active",
        ];
        const ADDRESS_INSERT_ALLOW = [...ADDRESS_WRITABLE, "entity_id"];

        initialAddressRow = await insertOne(client, "entity_address", addressData, "*", ADDRESS_INSERT_ALLOW);

        await audit(client, {
          actorUserId: actor.user_id || null,
          action: "entity_address.created",
          moduleKey: events.MODULE,
          entityRef: "entity_address:" + initialAddressRow.address_id,
          after: initialAddressRow,
        });
      }
    }

    // The two-character marker that leads this entity's OPERATION-file
    // references (`SL` in `SL7Z3K9QW2M4XBSM`) — derived from the name, walked
    // past anything already taken, and persisted once. Assigned here, in the
    // same transaction, rather than lazily on the entity's first dossier: it
    // shows on the entity's own page, and an administrator who wants a
    // different one should see what they are changing before any file has been
    // opened against it.
    const opsPrefix = await opsRef.entityPrefix(client, row.entity_id);
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.entity_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.entity_id), after: row });
    await client.query("COMMIT");
    return { ...row, ops_reference_prefix: opsPrefix, ...(initialAddressRow ? { initial_address: initialAddressRow } : {}) };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Set the entity's operation-reference prefix.
 *
 * ONCE A FILE HAS USED IT, IT IS FROZEN. A reference is a string stored on the
 * dossier row and printed on documents that have left the building; changing
 * the prefix afterwards cannot rewrite them and must not try. It would only
 * mean two prefixes meaning "this entity", with nothing recording when the
 * meaning changed. Before the first file, an administrator is free to pick the
 * initials the business actually uses.
 *
 * The uniqueness itself is `ux_corporate_entity_ops_reference_prefix`; this
 * turns its 23505 into a field error, because a bare 409 from the generic
 * handler does not say which of the entity's forty columns is at fault.
 */
async function setOpsReferencePrefix(client, { id, prefix, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);
  if (before.ops_reference_prefix === prefix) return before;

  if (before.ops_reference_prefix) {
    // `dossier_visible`, so a half-finished wizard draft — which holds a
    // `DRAFT-` placeholder, not a reference built from this prefix — does not
    // freeze the prefix of an entity nobody has actually opened a file against.
    const used = await client.query(
      "SELECT 1 FROM dossier_visible WHERE entity_id = $1 LIMIT 1",
      [id],
    );
    if (used.rowCount) {
      throw new AppError(
        "PREFIX_IN_USE",
        `Operations files already carry the prefix "${before.ops_reference_prefix}". It cannot be changed without renaming references that have been issued.`,
        422,
        { ops_reference_prefix: ["already used by existing operations files"] },
      );
    }
  }

  let row;
  try {
    row = await repo.updateInternal(client, id, { ops_reference_prefix: prefix });
  } catch (err) {
    if (err && err.code === "23505" && /ops_reference_prefix/.test(String(err.constraint || ""))) {
      throw new AppError("PREFIX_TAKEN", `Another entity already uses the prefix "${prefix}"`, 422, {
        ops_reference_prefix: ["already in use"],
      });
    }
    throw err;
  }
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: events.OPS_PREFIX_CHANGED,
    moduleKey: events.MODULE,
    entityRef: ref(id),
    before: { ops_reference_prefix: before.ops_reference_prefix },
    after: { ops_reference_prefix: row.ops_reference_prefix },
  });
  return row;
}

async function update(client, { id, patch = {}, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);

  const fields = {};
  for (const k of repo.WRITABLE) if (patch[k] !== undefined) fields[k] = patch[k];
  if (patch.bank_block !== undefined) fields.bank_block = JSON.stringify(patch.bank_block || {});
  rules.assertFiscalMonth(fields.fiscal_year_start_month);
  if (fields.doc_prefix !== undefined && String(fields.doc_prefix || "").trim() !== String(before.doc_prefix || "").trim()) {
    await assertDocPrefixFree(client, fields.doc_prefix, id);
  }

  // Re-parenting through the generic PATCH goes through the same cycle guard as
  // the dedicated structure endpoint — otherwise the guard is one request away
  // from being bypassed.
  if (fields.parent_entity_id !== undefined && fields.parent_entity_id) {
    const parent = await repo.get(client, fields.parent_entity_id);
    if (!parent) throw new AppError("NOT_FOUND", "The parent entity does not exist", 404);
    rules.assertNoCycle(id, fields.parent_entity_id, await repo.parentMap(client));
  }

  const row = await repo.update(client, id, fields);
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/**
 * Move an entity along the lifecycle ladder.
 *
 * The 0515 trigger keeps `is_active` in step, so nothing else in the codebase
 * needs to learn about the ladder to keep working. Archiving is refused while
 * subsidiaries still point here — orphaning them would leave a group tree with a
 * dangling parent and no way to notice.
 */
async function setStatus(client, { id, status, reason = null, actor = {}, env = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);
  rules.assertTransition(before.registration_status, status);
  rules.assertReasonFor(status, reason);
  if ((before.registration_status || "ACTIVE") === status) return before;
  await assertNoSubsidiaries(client, id, status);
  // D1 (owner, 14/12/2026): in LIVE a status change is decided by the
  // Corporate Entities approval chain (Control · Approval Chains). Checked
  // first, so nobody waits on an approval that could never apply.
  const changeRequest = require("../_shared/change-request.service");
  if (changeRequest.isGoverned(await changeRequest.envOf(client, env))) {
    return changeRequest.raise(client, {
      kind: "corporate_entity", partyId: id, changeType: "STATUS",
      payload: { registration_status: status, ...(reason ? { reason } : {}) }, reason, actor,
    });
  }
  return applyStatus(client, { id, status, reason, actor });
}

async function assertNoSubsidiaries(client, id, status) {
  if (!["ARCHIVED", "DEACTIVATED"].includes(status)) return;
  const { subsidiaries } = await repo.usage(client, id);
  if (subsidiaries > 0) {
    throw new AppError(
      "HAS_SUBSIDIARIES",
      `This entity is still the parent of ${subsidiaries} other ${subsidiaries === 1 ? "entity" : "entities"}. Re-parent or archive them first.`,
      409,
    );
  }
}

/**
 * Write a status move: directly in TEST, or when the chain approved it.
 * `atomically`, so an approval's transaction holds it.
 */
async function applyStatus(client, { id, status, reason = null, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);
  rules.assertTransition(before.registration_status, status);
  rules.assertReasonFor(status, reason);
  await assertNoSubsidiaries(client, id, status);
  // DATA 2.4. `status_changed_by` is REFERENCES app_user(user_id), and identity
  // is pinned to the LIVE schema while this write lands in whichever schema the
  // request selected. `resolveActorId` degrades to NULL rather than losing the
  // operation, the same guard emit.js applies to its own actor columns.
  const actorId = await resolveActorId(client, actor.user_id);
  const { atomically } = require("../../../shared/db/tx");
  return atomically(client, async () => {
    // A reason belongs to a move that needs one (E-18): typing one and then
    // choosing Active must not overwrite the last deactivation's reason.
    const needsReason = ["SUSPENDED", "DEACTIVATED", "ARCHIVED"].includes(status);
    const row = await repo.updateInternal(client, id, {
      registration_status: status,
      status_changed_by: actorId,
      ...(needsReason && reason !== null ? { deactivation_reason: reason } : {}),
    });
    const action = `entity.status.${status.toLowerCase()}`;
    await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { from: before.registration_status, to: status, reason } });
    await audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
    return row;
  });
}

/**
 * Legacy activate/deactivate. Kept because POST /entities/:id/active is a
 * published route and the AI tool `set_entity_active` calls it; it now routes
 * through the ladder so both surfaces agree on what "inactive" means.
 */
async function setActive(client, { id, active, reason = null, actor = {}, env = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);
  const target = active === true ? "ACTIVE" : "DEACTIVATED";
  if (before.registration_status === target) return before;
  return setStatus(client, { id, status: target, reason: reason || (active ? null : "Deactivated"), actor, env });
}

/** Set or clear the group-structure fields. */
async function setStructure(client, { id, patch = {}, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);

  const fields = {};
  for (const k of ["parent_entity_id", "relationship_type", "ownership_percent", "consolidates", "is_group_parent"]) {
    if (patch[k] !== undefined) fields[k] = patch[k];
  }

  if (fields.parent_entity_id) {
    const parent = await repo.get(client, fields.parent_entity_id);
    if (!parent) throw new AppError("NOT_FOUND", "The parent entity does not exist", 404);
    rules.assertNoCycle(id, fields.parent_entity_id, await repo.parentMap(client));
  }

  const row = await repo.update(client, id, fields);
  await audit(client, { actorUserId: actor.user_id || null, action: events.STRUCTURE_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/**
 * Store a per-entity logo (base64 data URL) and persist its public /media URL on
 * the entity. `variant` picks the light or dark letterhead slot. Keys are
 * namespaced per tenant + entity so nothing collides on shared local disk.
 */
async function uploadLogo(client, { id, dataUrl, variant = "light", slug, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Entity not found", 404);

  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = LOGO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", "Unsupported image type: " + contentType, 400);
  const buffer = Buffer.from(m[2], "base64");
  if (!buffer.length) throw new AppError("EMPTY_IMAGE", "Image is empty", 422);
  if (buffer.length > MAX_LOGO_BYTES) throw new AppError("IMAGE_TOO_LARGE", "Logo must be 512 KB or smaller", 413);

  const key = `tenant_${slug}/entity/${id}/logo_${variant}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  // 'brand', not 'photo': this logo is printed on the entity's letterhead and
  // invoices, so its colours have to survive the round trip exactly.
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `logo_${variant}.${ext}` },
    { key, profile: "brand" },
  );
  const column = variant === "dark" ? "logo_dark_ref" : "logo_light_ref";
  const row = await repo.updateInternal(client, id, { [column]: stored.public_url });
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/**
 * Read or update the letterhead configuration, returning the rendered result so
 * the designer's preview always reflects what was actually stored rather than
 * what the client believes it sent.
 *
 * `remittance_account_id` lives on `corporate_entity`, not on the letterhead
 * row, but it is edited from the same panel — so it is accepted here and routed
 * to the right table, with the account verified to belong to this entity first.
 * Without that check an operator could point one entity's payment block at
 * another entity's bank account.
 */
async function saveLetterhead(client, { id, patch = {}, actor = {} }) {
  const entity = await repo.get(client, id);
  if (!entity) throw new AppError("NOT_FOUND", "Entity not found", 404);

  const before = await repo.getLetterhead(client, id);

  if (patch.remittance_account_id !== undefined) {
    const accountId = patch.remittance_account_id;
    if (accountId) {
      const owned = (await repo.treasuryAccounts(client, id))
        .some((t) => String(t.treasury_account_id) === String(accountId));
      if (!owned) {
        throw new AppError("NOT_FOUND", "That treasury account does not belong to this entity", 404);
      }
    }
    await repo.updateInternal(client, id, { remittance_account_id: accountId || null });
  }

  // DATA 2.4, same hazard as setStatus: `entity_letterhead.updated_by` is
  // REFERENCES app_user(user_id). check-actor-fk-guard.js does not flag this one
  // because it looks for the object-literal idiom and here the id arrives as a
  // positional argument — but the 23503 on a SANDBOX write is identical, so it is
  // guarded anyway rather than left to the gate's reach.
  const row = await repo.upsertLetterhead(client, id, patch, await resolveActorId(client, actor.user_id));
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.LETTERHEAD_UPDATED,
    moduleKey: events.MODULE, entityRef: ref(id), before, after: row,
  });
  return letterhead(client, id);
}

/** The stored configuration plus its rendered preview, in one or both languages. */
async function letterhead(client, id, lang = null, { tax = false } = {}) {
  const entity = await repo.get(client, id);
  if (!entity) throw new AppError("NOT_FOUND", "Entity not found", 404);
  const { addresses, registrations, establishments } = await repo.collections(client, id);
  const { letterhead: config } = await repo.documentsAndTax(client, id);
  const treasuryAccounts = await repo.treasuryAccounts(client, id);

  // PR-04 (Decision Q3): this endpoint is an API READ of the letterhead, not a
  // print path, so the registration numbers it composes from are gated on the
  // caller's MOD-01 view capability exactly like the /360 bundle. A caller
  // without it gets the layout with the identifiers absent — the source block,
  // the rendered preview and the composed blocks all degrade together, because
  // they are all fed these same rows. The invoice/quotation RENDERERS keep
  // composing from the raw rows on their own module's authority: a commercial
  // document must carry its statutory mentions (CE-18), and that is a document
  // gate, not this one.
  //
  // PR-10 / A0: the PAYMENT BLOCK is deliberately NOT part of that redaction.
  // The owner's binding decision is that every MOD-01 viewer sees the bank
  // details on the letterhead surface — the preview must show what the
  // document prints, which was the whole point of previewing the renderer's
  // own composition.
  const visibleEntity = dossierService.maskEntityRegistrations(entity, tax);
  const visibleRegistrations = tax ? registrations : registrations.map(dossierService.redactRegistration);

  // Bug #14: registerdAddress() / identifiers() / paymentBlock() inside the
  // block composer read both top-level entity columns (address_line1..city) and
  // the structured children. When an entity has its registered address stored
  // only as a child entity_address row (or its NIU/RCCM only as registrations),
  // the top-level columns are null and the composer falls back through the
  // children. The composer already does that walk; what WAS missing was the
  // `establishments` and `treasuryAccounts` collections being forwarded to
  // compose() — they were pulled above but never passed, which is why the
  // "Legal form & capital" / "Bank" blocks printed empty even when data
  // existed. Passing them through is the fix.

  // The studio draws the logo the papers print: the entity's own, else the main
  // one from Appearance (LAN-05). It showed the name in its place before.
  const { logo: printed, main_logo: mainLogo } = await brandLogo.whichLogo(client, entity);
  const input = { entity: visibleEntity, config, addresses, registrations: visibleRegistrations, treasuryAccounts, establishments, mainLogo };
  const customLines = await repo.letterheadLines(client, id);
  /*
   * The registration rows ride along so `compose()` can build the identifiers
   * block from them — `visibleEntity` is the raw repo row and carries no
   * `identifiers` array, so without these the block fell back to the legacy
   * `niu`/`rccm` columns and printed nothing for any tenant whose NIU/RCCM
   * live in entity_registration rows. The VISIBLE (PR-04-redacted) rows, not
   * the raw ones: a redacted row has no `number`, contributes no identifier,
   * and a caller without MOD-01 tax view keeps getting the layout with the
   * numbers absent — same rule as the rendered preview above.
   */
  const composeInput = {
    entity: visibleEntity, config, addresses, establishments, treasuryAccounts, customLines,
    registrations: visibleRegistrations,
    layout: (config && config.layout) || null,
    logo_url: printed,
  };
  const composeFor = (l) => letterheadBlocks.compose(composeInput, l);

  return {
    config: config || { entity_id: id, ...letterheadService.DEFAULT_CONFIG },
    remittance_account_id: entity.remittance_account_id || null,
    // PR-10 / A0: NOT masked. This endpoint is MOD-01 `view`, and the owner's
    // decision is that the letterhead surface shows a MOD-01 viewer the bank
    // details the document itself prints — bank name, account number, holder.
    // The rows, the rendered previews and the composed blocks all carry the
    // real values; gate 14 keeps applying to the Treasury module's own
    // dossier and the party bank rows, which are different surfaces.
    treasury_accounts: treasuryAccounts,
    // Both languages, always: a French entity that also invoices in English
    // needs to see both, and rendering twice is free (it is a pure function).
    preview: {
      fr: letterheadService.render(input, "fr"),
      en: letterheadService.render(input, "en"),
    },
    blocks: { fr: composeFor("fr"), en: composeFor("en") },
    custom_lines: customLines,
    // The rows the studio offers for "which address prints" (meeting 5) — the
    // active ones only, since the resolver ignores a chosen inactive row.
    addresses: (addresses || [])
      .filter((a) => a && a.is_active !== false)
      .map((a) => ({
        address_id: a.address_id, type: a.type, is_primary: a.is_primary === true,
        line: letterheadService.addressLine(a), po_box: a.po_box || null,
      })),
    // Which rows the resolver actually picked, so the studio can say so when
    // the entity has not chosen one.
    resolved_address_id: (letterheadService.registeredAddressRow(addresses, config) || {}).address_id || null,
    resolved_postal_address_id: (letterheadService.postalAddressRow(addresses, config) || {}).address_id || null,
    // What the editor may ADD, where each block's content comes from, and which
    // dossier tab and field fixes it — the deep link is a property of the
    // catalogue, so the editor never hardcodes a route.
    catalogue: letterheadBlocks.catalogue(lang === "fr" ? "fr" : "en"),
    tokens: letterheadBlocks.tokens(),
    language: lang || entity.default_language || "en",
  };
}

/**
 * Add, edit or remove one tenant-authored letterhead line.
 *
 * Returns the whole letterhead bundle rather than the row, for the same reason
 * `saveLetterhead` does: the editor's canvas must reflect what was STORED, and
 * a line that changed the composed height has just changed the page.
 */
async function saveLetterheadLine(client, { id, lineId = null, patch = {}, remove = false, actor = {} }) {
  const entity = await repo.get(client, id);
  if (!entity) throw new AppError("NOT_FOUND", "Entity not found", 404);
  const actorId = await resolveActorId(client, actor.user_id);
  const before = await repo.letterheadLines(client, id);

  if (remove) {
    // `LINE_REQUIRED`, not a generic `BAD_REQUEST`: doc/ERROR_CODES.md is
    // generated from these and a code a client already switches on cannot be
    // renamed, so a new one is worth naming for what it means. 422 is the
    // repo's status for every other `*_REQUIRED`.
    if (!lineId) throw new AppError("LINE_REQUIRED", "A line id is required to remove a line", 422);
    const gone = await repo.deleteLetterheadLine(client, id, lineId);
    if (!gone) throw new AppError("NOT_FOUND", "That letterhead line does not belong to this entity", 404);
  } else if (lineId) {
    const row = await repo.updateLetterheadLine(client, id, lineId, patch, actorId);
    if (!row) throw new AppError("NOT_FOUND", "That letterhead line does not belong to this entity", 404);
  } else {
    await repo.addLetterheadLine(client, id, patch, actorId);
  }

  await audit(client, {
    actorUserId: actor.user_id || null, action: events.LETTERHEAD_UPDATED,
    moduleKey: events.MODULE, entityRef: ref(id),
    before, after: await repo.letterheadLines(client, id),
  });
  return letterhead(client, id);
}

/**
 * Renewals due across documents, registrations and tax registrations.
 *
 * Documents are redacted for a caller without the governance grant, for the
 * same reason the dossier redacts them — and because a renewal LABEL falls back
 * to `document_number` when a document has neither a title nor a type, which
 * put a redacted field back on the wire through a route gated only at `view`.
 * Deriving the two lists from differently-redacted rows would also have made
 * the dossier's renewals and this route disagree about the same document.
 *
 * PR-04 adds the tax half of the same discipline (Decision Q3): registration
 * and tax labels carry the number itself (`"VAT FR12345678901"`), so the rows
 * are redacted for a caller without MOD-01 view and the label degrades to the
 * kind alone — still enough to act on ("the France VAT registration lapses in
 * March"), without handing over the identifier.
 *
 * `governance` and `tax` both default to FALSE: a caller that has not
 * established the grant gets the redacted list, so a new call site fails
 * closed rather than open.
 */
async function renewals(client, id, asOf = null, { governance = false, tax = false } = {}) {
  const entity = await repo.get(client, id);
  if (!entity) throw new AppError("NOT_FOUND", "Entity not found", 404);
  const { registrations } = await repo.collections(client, id);
  const { documents, tax_registrations: taxRegistrations } = await repo.documentsAndTax(client, id);
  return renewalRules.renewals(
    {
      documents: governance ? documents : documents.map(dossierService.redactDocument),
      registrations: tax ? registrations : registrations.map(dossierService.redactRegistration),
      taxRegistrations: tax ? taxRegistrations : taxRegistrations.map(dossierService.redactTaxRegistration),
    },
    asOf || (await companyToday(client, id)),
  );
}

/** Cap-table reconciliation for one entity, as of a date. Advisory, never throws. */
async function capTable(client, id, asOf = null) {
  const entity = await repo.get(client, id);
  if (!entity) throw new AppError("NOT_FOUND", "Entity not found", 404);
  const { people } = await repo.collections(client, id);
  return rules.reconcileCapTable(people, entity, asOf || (await companyToday(client, id)));
}

const get = (client, id) => repo.get(client, id);

/**
 * One page of entities plus the filter total, for the HTTP layer to surface as
 * `X-Total-Count` (PR-09). The pickers and the entity list page search
 * server-side through `q` + `registration_status`, so a tenant with more
 * entities than `page()`'s 200-row maximum is still fully reachable — and the
 * total is what tells the client there are more pages to offer.
 */
const listPaged = (client, q) => repo.listPaged(client, q);

/**
 * Bare rows — the AI tool registry's `list_entities` contract. See the matching
 * note in the repo: the model is told this returns a list, so it must not start
 * receiving the `{ rows, total }` envelope the paged route sends.
 */
const list = async (client, q) => (await repo.listPaged(client, q)).rows;

module.exports = {
  create, update, setStatus, applyStatus, setActive, setStructure, uploadLogo, capTable,
  letterhead, saveLetterhead, saveLetterheadLine, renewals, get, list, listPaged, setOpsReferencePrefix,
};
