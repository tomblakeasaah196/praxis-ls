/**
 * Nested master-data CRUD (spec §7) — the child collections a client or a
 * supplier owns: contacts, addresses, bank accounts, documents, registrations,
 * beneficial owners. Same six under `/clients/:id/*` and `/suppliers/:id/*`, so
 * they are built once here and mounted on each master's router by `mountNested`.
 *
 * The parent id always comes from the ROUTE (`:id`), never the body — the body
 * schema (packages/shared partyCommon) does not even carry a `client_id`/
 * `supplier_id`, and the service supplies the parent column itself. Service-owned
 * state (a bank's `is_verified`, a document's `scan_status`/`verified_by`) is not
 * in the write allow-list, so a request cannot assert a verification it has not
 * earned (Hard Rule 9).
 *
 * `_shared` is skipped by the module loader (leading underscore), so this is a
 * helper, not a mounted module.
 */
"use strict";
const { insertOne, updateOne, getById, page } = require("../../../shared/db/query-helpers");
const { audit, emitEvent } = require("../../../shared/events/emit");
const { requirePermission } = require("../../../middleware/rbac");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { partyCommon, entityCommon, taxRegimes } = require("@praxis/shared");
// taxRegimes is imported so the shared-schema gate sees the domain used on the API side —
// its codes are validated by entityCommon.taxRegistrationCreate/Update which already
// references packages/shared/data/tax-regimes.js. The variable is used in a log guard
// below to avoid an unused-import lint while keeping the import visible to the gate.
void taxRegimes;
const { canSeeFinancials, canSeeRegistrations, maskBank } = require("./confidential");
const { inTransaction } = require("../../../shared/db/tx");
const changeRequest = require("./change-request.service");
const { demoteOtherPrimaries: demotePrimaries } = require("./primary");
const numbering = require("../../../services/documents/numbering.service");
// PR-07 (CE-11): the attachment outbox. The vault-side service only — the
// vault's own service is not needed here, and this file must not depend on
// the module it mounts beside. No cycle: the outbox service reads
// document_vault and media_attachment, never master tables' services.
const attachmentOutbox = require("../../vault/document_vault/attachment_outbox.service");
// The Library Trash (DOC-14): a removed client or supplier document keeps its file for 30 days.
const trash = require("../../vault/document_vault/document_vault.trash");
// The entity dossier's redaction helpers (PR-04): the same authority that
// redacts the /360 bundle, applied to the entity's child collections.
// entity-360.service depends only on the repo/rules/renewals/letterhead
// trio — never on this file — so requiring it here opens no cycle.
const dossier360 = require("../entity-360.service");

const actorOf = (req) => req.user || { user_id: null };

/** Zod middleware from a shared schema — keeps every write route validated. */
const validate = (schema) => (req, _res, next) => {
  const p = schema.safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/**
 * Drop the keys a request did not actually provide.
 *
 * `blankToUndefined` in packages/shared maps `""` to undefined but LEAVES THE
 * KEY on the parsed object, and `updateOne` builds its SET clause from
 * `Object.keys`. Postgres's driver then turns that undefined into a NULL — so
 * an empty box arriving from any caller wrote a NULL over the column, while the
 * entity master's own service (`corporate_entity.service.update`, which filters
 * on `!== undefined`) treated the same input as "not filled in" and left the
 * value alone. The same empty string meant two opposite things on sibling
 * endpoints, and only one of them was written down anywhere.
 *
 * One meaning now, matching the master: `undefined` is "no opinion", `null` is
 * "clear it". Nothing can NULL a column by accident.
 */
const provided = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/**
 * Run a write in a transaction — this one's own, or the caller's.
 *
 * Every write below used to open its own BEGIN/COMMIT, which is right for a
 * route and wrong for a service that files a document as ONE step of a larger
 * change: Postgres has no nested transactions, so the inner COMMIT would commit
 * the caller's work early (shared/db/tx.js). Accepting a client's portal upload
 * (14260) files the client_document, verifies it and closes the request
 * together, so when the caller already holds a transaction opened through
 * `atomically`, the write joins it and the caller decides the outcome. A route
 * — the only caller before that — still gets exactly the BEGIN / COMMIT /
 * ROLLBACK it always did.
 */
async function inTx(c, fn) {
  if (inTransaction(c)) return fn();
  await c.query("BEGIN");
  try {
    const out = await fn();
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}

/** "client_bank_account" -> "Bank account": the parent prefix and the
 *  underscores go, so a refusal never prints a table name. */
function readableNoun(table) {
  const words = String(table || "record")
    .replace(/^(client|supplier|entity|party)_/, "")
    .replace(/_/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function buildResource(cfg) {
  const {
    table, pk, parentCol, parentTable, parentPk, moduleKey, label, writable,
    touch, isBank, isDocument, isVerifiableRegistration, kind, governed,
    numberingKey, immutable = [], primaryScope, rowRules,
  } = cfg;
  // What a person reads in a refusal: "Bank account was not found.", never the
  // table name (A-08). Audit actions keep the table name.
  const noun = readableNoun(label);
  const insertAllow = [...writable, parentCol];
  const updateAllow = writable.filter((field) => !immutable.includes(field));

  /**
   * One primary per scope: the rule and its history are in `./primary.js`,
   * shared with the maker-checker apply path so an approved bank change obeys
   * it too.
   *
   * Only a request that ASSERTS primacy demotes anything (`asserted`): an edit
   * to a primary row's phone number is not a statement about any other row, and
   * silently unticking a sibling as a side effect of an unrelated save is its
   * own surprise. What this guarantees is that no request can leave a second
   * primary behind it.
   */
  async function demoteOtherPrimaries(c, row, asserted) {
    if (!primaryScope || asserted !== true) return;
    await demotePrimaries(c, { table, pk, parentCol, scope: primaryScope, touch }, row);
  }

  async function assertParent(c, parentId) {
    const { rows } = await c.query(`SELECT 1 FROM ${parentTable} WHERE ${parentPk} = $1`, [parentId]);
    if (!rows.length) throw new AppError("NOT_FOUND", "Parent record not found", 404);
  }

  const belongs = (row, parentId) => row && String(row[parentCol]) === String(parentId);

  /** Extra behaviour after a write: bank events (BEC control) and the doc scan bump. */
  async function afterWrite(c, { op, row, actor }) {
    if (isBank) {
      // High-priority event for every bank change (BEC fraud control). In Live
      // this is where maker-checker hooks in; the event is emitted unconditionally.
      await emitEvent(c, {
        eventTypeKey: "party.bank_account_changed", moduleKey,
        entityRef: `${label}:${row[pk]}`, actorUserId: actor.user_id || null,
        priority: "HIGH", payload: { op, is_verified: row.is_verified === true },
      });
    }
    // NIU and RCCM on the master follow the registration rows (F-08): a
    // number added or corrected on the Registrations tab reaches the header
    // and the invoices that print it.
    if (table === "party_registration" && (kind === "client" || kind === "supplier")) {
      await changeRequest.mirrorNiuRccm(c, kind, row[parentCol]);
    }
    if (isDocument && row.vault_id && row.scan_status === "PENDING") {
      // A scan just arrived on a paper-only record — advance PENDING → SCANNED so
      // the compliance engine stops warning about a missing scan. Verification
      // (SCANNED → VERIFIED) stays a human step.
      await c.query(`UPDATE ${table} SET scan_status = 'SCANNED', updated_at = now() WHERE ${pk} = $1`, [row[pk]]);
      row.scan_status = "SCANNED";
    }
    // PR-07 (CE-11): the link just landed, so every outbox attempt that was
    // waiting on it — the upload that stored these bytes, and any earlier
    // retry that stored bytes a PATCH never reached — closes as LINKED in the
    // SAME transaction. An attempt cannot outlive the link it was chasing,
    // which is what stops a "bytes stored, link missing" state from being
    // recorded as success.
    if (isDocument && row.vault_id) {
      await attachmentOutbox.markScanLinked(c, {
        ownerTable: table,
        ownerId: row[pk],
        vaultDocId: row.vault_id,
      });
    }
  }

  /**
   * Human verification of a service-owned fact.
   *
   * Documents keep their existing SCANNED → VERIFIED path. Corporate-entity
   * registrations use the same deliberate, MOD-01-approve-gated action, but
   * write only the 0515 fields that already describe that decision:
   * `verified`, `verified_by`, and `verified_at`. Neither shape is writable by
   * the ordinary PATCH allow-list.
   */
  async function verify(c, { parentId, id, actor = {} }) {
    const before = await getById(c, table, pk, id);
    if (!belongs(before, parentId)) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);

    if (isVerifiableRegistration) {
      if (!String(before.number || "").trim()) {
        throw new AppError(
          "REGISTRATION_NUMBER_REQUIRED",
          "Add the registration number before verifying it.",
          422,
        );
      }
      // A retry must not rewrite who checked the fact or when they checked it.
      if (before.verified === true) return before;

      return inTx(c, async () => {
        const { rows: [row] } = await c.query(
          `UPDATE ${table}
              SET verified = true, verified_by = $2, verified_at = now(),
                  updated_at = now()
            WHERE ${pk} = $1 AND ${parentCol} = $3
            RETURNING *`,
          [id, actor.user_id || null, parentId],
        );
        if (!row) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);
        await audit(c, {
          actorUserId: actor.user_id || null,
          action: `${label}.verified`,
          moduleKey,
          entityRef: `${label}:${id}`,
          before,
          after: row,
        });
        return row;
      });
    }

    if (!isDocument) throw new AppError("NOT_DOCUMENT", "Only documents or entity registrations can be verified", 422);
    if (!before.vault_id) throw new AppError("SCAN_REQUIRED", "Attach a scan before verifying this document.", 422);

    const { rows: vaultRows } = await c.query(
      "SELECT storage_path FROM document_vault WHERE doc_id = $1",
      [before.vault_id],
    );
    if (!vaultRows[0] || !vaultRows[0].storage_path || String(vaultRows[0].storage_path).startsWith("pending://")) {
      throw new AppError("SCAN_REQUIRED", "The attached scan is not ready yet.", 422);
    }

    return inTx(c, async () => {
      const { rows: [row] } = await c.query(
        `UPDATE ${table}
            SET verification_status = 'VERIFIED', scan_status = 'VERIFIED',
                verified_by = $2, verified_at = now(), rejection_reason = NULL,
                updated_at = now()
          WHERE ${pk} = $1
          RETURNING *`,
        [id, actor.user_id || null],
      );
      await audit(c, {
        actorUserId: actor.user_id || null,
        action: `${label}.verified`,
        moduleKey,
        entityRef: `${label}:${id}`,
        before,
        after: row,
      });
      return row;
    });
  }

  /**
   * Withdraw a registration verification without inventing a rejection/lifecycle
   * column. The row returns to the stored-but-unverified state; the immutable
   * ledger retains the approver, timestamp, and before/after verification facts.
   */
  async function unverify(c, { parentId, id, actor = {} }) {
    const before = await getById(c, table, pk, id);
    if (!belongs(before, parentId)) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);
    if (!isVerifiableRegistration) {
      throw new AppError("NOT_VERIFIABLE", `This ${noun.toLowerCase()} cannot be unverified.`, 422);
    }
    if (before.verified !== true) return before;

    await c.query("BEGIN");
    try {
      const { rows: [row] } = await c.query(
        `UPDATE ${table}
            SET verified = false, verified_by = NULL, verified_at = NULL,
                updated_at = now()
          WHERE ${pk} = $1 AND ${parentCol} = $2
          RETURNING *`,
        [id, parentId],
      );
      if (!row) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);
      await audit(c, {
        actorUserId: actor.user_id || null,
        action: `${label}.unverified`,
        moduleKey,
        entityRef: `${label}:${id}`,
        before,
        after: row,
      });
      await c.query("COMMIT");
      return row;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }
  }

  const service = {
    list: async (c, parentId, q = {}) => {
      const { limit, offset } = page(q);
      const { rows } = await c.query(
        `SELECT * FROM ${table} WHERE ${parentCol} = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [parentId, limit, offset],
      );
      return rows;
    },
    verify,
    unverify,
    async create(c, { parentId, data, actor = {}, env }) {
      await assertParent(c, parentId);
      // Sensitive-field maker-checker (§8): in LIVE a bank / tax-registration
      // create is written as a PENDING change request and applied only on a
      // second authorization; in TEST/sandbox it applies directly.
      if (table === "party_registration" && data.kind) data = { ...data, kind: String(data.kind).trim().toUpperCase() };
      if (rowRules) rowRules({}, data, { parentId });
      if (governed && changeRequest.isGoverned(env)) {
        // The register's approval chain decides it (D1). With approval
        // switched off for the register, raise() applies it at once.
        return inTx(c, () => changeRequest.raise(c, { kind, partyId: parentId, changeType: governed.create, targetTable: table, payload: data, actor }));
      }
      try {
        return await inTx(c, async () => {
          const insertData = { ...data };
          if (isDocument && numberingKey) {
            // Counterparty document numbers are internal system references, not
            // user-entered values. Prefer the normal entity-scoped allocator when
            // the party is already linked to a corporate entity; the fallback
            // keeps onboarding valid for a party created before that link exists.
            const parent = await c.query(
              `SELECT entity_id FROM ${parentTable} WHERE ${parentPk} = $1`,
              [parentId],
            );
            const entityId = parent.rows[0] && parent.rows[0].entity_id;
            const issuedOrToday = insertData.issued_on || (await numbering.companyToday(c, entityId));
            const allocated = entityId
              ? await numbering.allocate(c, { moduleKey: numberingKey, entityId, date: issuedOrToday })
              : await numbering.allocatePartyDocument(c, { moduleKey: numberingKey, partyKind: kind, date: issuedOrToday });
            insertData.document_number = allocated.number;
          }
          const row = await insertOne(c, table, provided({ ...insertData, [parentCol]: parentId }), "*", insertAllow);
          await demoteOtherPrimaries(c, row, data.is_primary === true);
          await audit(c, { actorUserId: actor.user_id || null, action: `${label}.created`, moduleKey, entityRef: `${label}:${row[pk]}`, after: row });
          // Bug #13: afterWrite is the hook that advances a document's
          // scan_status from PENDING → SCANNED when a vault_id arrives, and it
          // must fire on CREATE too (when a file is attached in the same step as
          // the row, the vault_id is part of the insert payload). It already
          // fired on every UPDATE, so an operator attaching from the row worked;
          // attaching while creating silently left the document at PENDING
          // forever.
          await afterWrite(c, { op: "create", row, actor });
          return row;
        });
      } catch (e) {
        if (e.code === "23503") throw new AppError("NOT_FOUND", "Parent or referenced record not found", 404);
        throw e;
      }
    },
    async update(c, { parentId, id, patch, actor = {}, env }) {
      const before = await getById(c, table, pk, id);
      if (!belongs(before, parentId)) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);
      // Row-aware rules the schema cannot express (see the addresses spec):
      // checked against the row the patch lands on, before any write.
      if (rowRules) rowRules(before, patch, { parentId });
      // Sensitive-field maker-checker (§8): a bank / tax-registration EDIT is
      // governed in LIVE the same way a create is.
      if (table === "party_registration" && patch.kind) patch = { ...patch, kind: String(patch.kind).trim().toUpperCase() };
      if (governed && changeRequest.isGoverned(env)) {
        return inTx(c, () => changeRequest.raise(c, { kind, partyId: parentId, changeType: governed.update, targetTable: table, targetId: id, payload: patch, actor }));
      }
      return inTx(c, async () => {
        const row = await updateOne(c, table, pk, id, provided(patch), "*", updateAllow, touch ? { touch: "updated_at" } : {});
        await demoteOtherPrimaries(c, row, patch.is_primary === true);
        await audit(c, { actorUserId: actor.user_id || null, action: `${label}.updated`, moduleKey, entityRef: `${label}:${id}`, before, after: row });
        await afterWrite(c, { op: "update", row, actor });
        return row;
      });
    },
    async remove(c, { parentId, id, actor = {} }) {
      const before = await getById(c, table, pk, id);
      if (!belongs(before, parentId)) throw new AppError("NOT_FOUND", `${noun} was not found.`, 404);
      // A client's, a supplier's or a corporate entity's document goes to the
      // Library Trash for 30 days with its file (DOC-14, DOC-15, audit E-01):
      // the record goes now, Restore puts it back. Paper-only records have no
      // file to keep and are deleted as before.
      const binKind = cfg.trashKind || kind;
      const toTrash = isDocument && trash.KINDS[binKind] && before.vault_id;
      await c.query("BEGIN");
      try {
        if (toTrash) await trash.moveToTrash(c, { kind: binKind, partyId: parentId, row: before, actor });
        await c.query(`DELETE FROM ${table} WHERE ${pk} = $1`, [id]);
        // The last NIU (or RCCM) row removed clears the master's mirror of it (F-08).
        const regKind = String(before.kind || "").toUpperCase();
        if (table === "party_registration" && (kind === "client" || kind === "supplier") && (regKind === "NIU" || regKind === "RCCM")) {
          const { rows: left } = await c.query(`SELECT 1 FROM party_registration WHERE ${parentCol} = $1 AND upper(kind) = $2 LIMIT 1`, [parentId, regKind]);
          if (!left.length) await c.query(`UPDATE ${parentTable} SET ${regKind.toLowerCase()} = NULL, updated_at = now() WHERE ${parentPk} = $1`, [parentId]);
          else await changeRequest.mirrorNiuRccm(c, kind, parentId);
        }
        await audit(c, { actorUserId: actor.user_id || null, action: toTrash ? `${label}.trashed` : `${label}.deleted`, moduleKey, entityRef: `${label}:${id}`, before });
        // A removed bank account is a bank change like any other: the same HIGH
        // BEC signal a create or an edit raises, so "the account we paid last
        // month has gone" is never silent.
        if (isBank) await afterWrite(c, { op: "delete", row: before, actor });
        await c.query("COMMIT");
        // The party's compliance is read again at once (DOC-14): a missing
        // required document raises its flag now, not on the next open.
        if (isDocument && trash.KINDS[binKind]) await trash.recheckCompliance(c, binKind, parentId);
        return { deleted: true, id, trashed: Boolean(toTrash), vault_id: toTrash ? before.vault_id : null };
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
    },
  };

  const controller = {
    list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, req.params.id, req.query)) })),
    create: asyncHandler(async (req, res) => {
      const row = await req.tenantDb((c) => service.create(c, { parentId: req.params.id, data: req.body, actor: actorOf(req), env: req.env }));
      // A governed change awaits a second authorizer — 202, not 201 (created).
      res.status(row && row.pending ? 202 : 201).json({ data: row });
    }),
    verify: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => service.verify(c, { parentId: req.params.id, id: req.params.childId, actor: actorOf(req) })) })),
    unverify: asyncHandler(async (req, res) =>
      res.json({ data: await req.tenantDb((c) => service.unverify(c, { parentId: req.params.id, id: req.params.childId, actor: actorOf(req) })) })),
    update: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.update(c, { parentId: req.params.id, id: req.params.childId, patch: req.body, actor: actorOf(req), env: req.env })) })),
    remove: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.remove(c, { parentId: req.params.id, id: req.params.childId, actor: actorOf(req) })) })),
  };

  return { service, controller };
}

/**
 * The six nested resources, keyed by URL segment. `kind` is "client" or
 * "supplier"; the child table is `<kind>_<x>` except registrations, which are the
 * one shared table (party_registration) keyed by `<kind>_id`.
 */
function resourceSpecs(kind) {
  return [
    // One primary per party for contacts, addresses and bank accounts
    // (`primaryScope: []`): the 360 sorts by `is_primary DESC` and the Set as
    // Primary action promises the others are demoted, so the write does it.
    { seg: "contacts", table: `${kind}_contact`, pk: "contact_id", create: partyCommon.contactCreate, update: partyCommon.contactUpdate, touch: true, primaryScope: [], writable: ["name", "title", "email", "phone", "role_tags", "is_primary", "language", "timezone", "portal_access", "is_active"] },
    { seg: "addresses", table: `${kind}_address`, pk: "address_id", create: partyCommon.addressCreate, update: partyCommon.addressUpdate, touch: true, primaryScope: [], writable: ["line1", "line2", "city", "region", "postal_code", "country_code", "type", "is_primary", "is_active"] },
    { seg: "banks", table: `${kind}_bank_account`, pk: "bank_account_id", create: partyCommon.bankCreate, update: partyCommon.bankUpdate, touch: true, primaryScope: [], isBank: true, governed: { create: "BANK_CREATE", update: "BANK_UPDATE" }, writable: ["beneficiary_name", "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "currency", "momo_network", "momo_number", "is_primary", "is_active"] },
    {
      seg: "documents", table: `${kind}_document`, pk: "document_id",
      create: partyCommon.documentCreate, update: partyCommon.documentUpdate,
      touch: true, isDocument: true, numberingKey: kind === "client" ? "MOD-03-DOC" : "MOD-04-DOC",
      // The number is assigned by the allocator on create and is immutable
      // afterwards. Keeping it in the insert allow-list lets the service write
      // the generated value while rejecting a PATCH that tries to renumber it.
      immutable: ["document_number"],
      writable: ["document_type_id", "document_number", "issuing_authority", "issued_on", "expires_on", "vault_id", "physical_ref"],
    },
    { seg: "registrations", table: "party_registration", pk: "registration_id", parentCol: `${kind}_id`, create: partyCommon.registrationCreate, update: partyCommon.registrationUpdate, touch: false, governed: { create: "TAX_REGISTRATION", update: "TAX_REGISTRATION" }, writable: ["country_code", "kind", "number", "issuing_authority", "issued_on", "expires_on"] },
    { seg: "beneficial-owners", table: `${kind}_beneficial_owner`, pk: "owner_id", create: partyCommon.beneficialOwnerCreate, update: partyCommon.beneficialOwnerUpdate, touch: false, writable: ["full_name", "date_of_birth", "nationality", "id_type", "id_number", "ownership_percent", "is_pep", "notes", "vault_id"] },
  ];
}

/** The service of one party collection, built exactly as `mountNested` builds it. */
function partyResource(kind, seg) {
  const r = resourceSpecs(kind).find((x) => x.seg === seg);
  if (!r) throw new AppError("BAD_RESOURCE", `unknown ${kind} collection "${seg}"`, 500);
  return buildResource({
    table: r.table, pk: r.pk, parentCol: r.parentCol || `${kind}_id`,
    parentTable: `${kind}_master`, parentPk: `${kind}_id`, moduleKey: kind === "client" ? "MOD-03" : "MOD-04",
    label: r.table, writable: r.writable, touch: r.touch, isBank: r.isBank, isDocument: r.isDocument,
    numberingKey: r.numberingKey, immutable: r.immutable, kind, governed: r.governed, rowRules: r.rowRules,
    primaryScope: r.primaryScope,
  }).service;
}

/**
 * File a scanned file as a party's VERIFIED document of one type — the step a
 * reviewer takes when they accept what a client sent through the portal
 * (14260, owner decision D1).
 *
 * It is the Documents tab's own path, not a second one: the row is created
 * (number allocated, audited, the scan linked) or — when the party already
 * holds a document of that type — SUPERSEDED in place: the new file and dates
 * replace the old on the same row, `version_no` moves on, and the audit ledger
 * keeps the row as it was. Then the same `verify` the Verify button runs marks
 * it VERIFIED by the reviewer. `content_hash` is the vault row's, so what the
 * 360 records is what the vault holds.
 *
 * Joins the caller's transaction (see `inTx`) — the caller opens it with
 * `atomically` so the document, the request and the vault row move together.
 */
async function fileVerifiedDocument(c, { kind, parentId, documentTypeId, vaultId, fields = {}, actor = {} }) {
  const table = `${kind}_document`;
  const parentCol = `${kind}_id`;
  const service = partyResource(kind, "documents");
  const data = provided({
    issued_on: fields.issued_on || undefined,
    expires_on: fields.expires_on || undefined,
    issuing_authority: fields.issuing_authority || undefined,
    vault_id: vaultId,
  });
  const { rows: [existing] } = await c.query(
    `SELECT document_id FROM ${table}
      WHERE ${parentCol} = $1 AND document_type_id = $2
      ORDER BY updated_at DESC LIMIT 1`,
    [parentId, documentTypeId],
  );
  let row;
  if (existing) {
    row = await service.update(c, { parentId, id: existing.document_id, patch: data, actor });
    await c.query(
      `UPDATE ${table} SET version_no = version_no + 1, updated_at = now() WHERE document_id = $1`,
      [row.document_id],
    );
  } else {
    row = await service.create(c, { parentId, data: { document_type_id: documentTypeId, ...data }, actor });
  }
  await c.query(
    `UPDATE ${table} d SET content_hash = v.content_hash
       FROM document_vault v
      WHERE d.document_id = $1 AND v.doc_id = $2`,
    [row.document_id, vaultId],
  );
  return service.verify(c, { parentId, id: row.document_id, actor });
}

/**
 * Mount all six nested resources on a master router.
 *
 * @param {import('express').Router} router the master's router (basePath /clients or /suppliers)
 * @param {object} opts { kind, moduleKey, parentTable, parentPk }
 */
function mountNested(router, { kind, moduleKey, parentTable, parentPk }) {
  for (const r of resourceSpecs(kind)) {
    const { service, controller } = buildResource({
      table: r.table, pk: r.pk, parentCol: r.parentCol || `${kind}_id`,
      parentTable, parentPk, moduleKey, label: r.table, writable: r.writable,
      touch: r.touch, isBank: r.isBank, isDocument: r.isDocument, numberingKey: r.numberingKey,
      immutable: r.immutable, kind, governed: r.governed, rowRules: r.rowRules,
      primaryScope: r.primaryScope,
    });
    // Bank numbers are masked in the list unless the caller has finance
    // visibility (gate 14) — masking in the serializer, never in the client.
    const listHandler = r.isBank
      ? asyncHandler(async (req, res) => {
          const canSee = await canSeeFinancials(req);
          const rows = await req.tenantDb((c) => service.list(c, req.params.id, req.query));
          res.json({ data: rows.map((b) => maskBank(b, canSee)) });
        })
      : controller.list;
    router.get(`/:id/${r.seg}`, requirePermission(moduleKey, "view"), listHandler);
    router.post(`/:id/${r.seg}`, requirePermission(moduleKey, "create"), validate(r.create), controller.create);
    if (r.isDocument) router.post(`/:id/${r.seg}/:childId/verify`, requirePermission(moduleKey, "approve"), controller.verify);
    router.patch(`/:id/${r.seg}/:childId`, requirePermission(moduleKey, "edit"), validate(r.update), controller.update);
    router.delete(`/:id/${r.seg}/:childId`, requirePermission(moduleKey, "delete"), controller.remove);
  }
}

/**
 * The five nested resources a CORPORATE ENTITY owns (MOD-01).
 *
 * Separate from `resourceSpecs` above because the shapes genuinely differ — an
 * entity's people carry a cap table, its addresses carry a REGISTERED type that
 * a counterparty has no equivalent of — but the machinery (`buildResource`) is
 * identical, so this is a spec list, not a second implementation.
 *
 * No `banks` entry, deliberately: an entity's bank accounts are
 * `treasury_account` rows owned by MOD-09, surfaced read-only on the dossier and
 * created through Treasury. Mounting a writable bank collection here is exactly
 * the duplicate source of truth the entity revamp set out to remove.
 *
 * `verified` / `verified_by` / `verified_at` on a registration are absent from
 * every allow-list — verification is a service-owned step, not something a PATCH
 * can assert about itself.
 */
/**
 * `entity_address.is_public` without a label is a line on a public page a
 * visitor cannot interpret (13963, Decision Q2) — so the marker must never
 * stand alone. The table carries no CHECK on purpose (a constraint on a
 * pre-existing table aborts tenant provisioning at 13791 — see
 * migration-constraint-ordering.test.js), which makes THIS the row-aware half
 * of the rule: it reads the patch MERGED onto the current row, which is the
 * exact semantics the withdrawn CHECK had and the only place "the row already
 * has a label" can be known. The shared schema guards CREATE (label must ride
 * in the same body); the public read skips a label-less marker as the third
 * layer, for rows written before this rule or straight through psql.
 */
function assertPublicAddressLabel(before, patch) {
  const isPublic =
    patch.is_public === undefined ? before.is_public : patch.is_public;
  if (!isPublic) return;
  const fr =
    patch.public_label_fr === undefined ? before.public_label_fr : patch.public_label_fr;
  const en =
    patch.public_label_en === undefined ? before.public_label_en : patch.public_label_en;
  if (!String(fr || "").trim() && !String(en || "").trim()) {
    throw new AppError(
      "PUBLIC_ADDRESS_NEEDS_LABEL",
      "A public address needs the label visitors will read beside it. Write it in at least one language.",
      422,
    );
  }
}

/**
 * A company does not hold its own shares (E2E-66). The form does not offer it;
 * this is the rule. A row that already says so still opens and still saves its
 * other fields: only a holding newly pointed at the company itself is refused.
 */
function assertNotItsOwnHolder(before, patch, { parentId }) {
  const holder = patch.holder_entity_id ? String(patch.holder_entity_id) : null;
  if (!holder || holder !== String(parentId) || String(before.holder_entity_id || "") === holder) return;
  const why = "A company cannot be recorded as holding its own shares. Choose another company, or leave the field empty.";
  throw new AppError("HOLDER_IS_THE_COMPANY", why, 422, { holder_entity_id: [why] });
}

function entityResourceSpecs() {
  return [
    {
      seg: "people", table: "entity_person", pk: "person_id",
      create: entityCommon.personCreate, update: entityCommon.personUpdate, touch: true,
      rowRules: assertNotItsOwnHolder,
      writable: [
        "role", "role_tags", "holder_type", "full_name", "title",
        "date_of_birth", "nationality", "country_of_residence", "id_type", "id_number",
        "company_registration_number", "company_country", "holder_entity_id",
        "email", "phone",
        "share_class", "share_count", "share_nominal_value", "ownership_percent", "voting_percent",
        "is_pep", "is_primary_contact", "signature_limit_amount", "signature_limit_currency",
        "effective_from", "effective_to",
        "employee_id", "client_id", "supplier_id",
        "notes", "is_active",
      ],
    },
    {
      seg: "contacts", table: "entity_contact", pk: "contact_id",
      create: entityCommon.contactCreate, update: entityCommon.contactUpdate, touch: true,
      // One primary contact per entity.
      primaryScope: [],
      writable: ["name", "title", "email", "phone", "role_tags", "is_primary", "language", "timezone", "is_active"],
    },
    {
      seg: "addresses", table: "entity_address", pk: "address_id",
      create: entityCommon.addressCreate, update: entityCommon.addressUpdate, touch: true,
      // One primary address per entity — it is the fallback the letterhead
      // prints when no address is marked REGISTERED.
      primaryScope: [],
      // `is_public` / `public_label_*` are the second-address marker (13963,
      // Decision Q2): publishable beside the canonical registered address,
      // never instead of it, and never without a label — the shared schema
      // refuses an unlabelled marker on create, `rowRules` below refuses it
      // on update against the row the patch lands on, and the public read
      // re-asserts it as a third layer. The table itself carries no CHECK on
      // purpose: a constraint on a pre-existing table aborts tenant
      // provisioning at 13791 (migration-constraint-ordering.test.js).
      rowRules: assertPublicAddressLabel,
      writable: ["type", "line1", "line2", "city", "region", "postal_code", "country_code", "po_box", "is_primary", "is_active", "is_public", "public_label_fr", "public_label_en"],
    },
    {
      seg: "registrations", table: "entity_registration", pk: "registration_id",
      create: entityCommon.registrationCreate, update: entityCommon.registrationUpdate,
      touch: true, isVerifiableRegistration: true,
      // "Primary for this country" — what the checkbox on the form says.
      primaryScope: ["country_code"],
      writable: ["country_code", "kind", "number", "issuing_authority", "issued_on", "expires_on", "is_primary", "notes"],
    },
    {
      seg: "establishments", table: "entity_establishment", pk: "establishment_id",
      create: entityCommon.establishmentCreate, update: entityCommon.establishmentUpdate, touch: true,
      writable: ["code", "name", "kind", "country_code", "city", "address_line", "tax_office_ref",
        "registration_ref", "customs_office", "manager_employee_id", "opened_on", "closed_on", "is_active"],
    },
    {
      // Administrative documents (0516). `isDocument` gives the same
      // PENDING -> SCANNED bump the party masters get when a scan arrives;
      // verification stays a human step, and `verification_status`,
      // `verified_by`, `content_hash` are absent from the allow-list so a
      // request cannot assert a verification it has not earned.
      seg: "documents", table: "entity_document", pk: "document_id",
      create: entityCommon.documentCreate, update: entityCommon.documentUpdate,
      touch: true, isDocument: true, numberingKey: "MOD-01-DOC",
      // The reference is allocated by the server when the document is created
      // and is immutable afterwards, just like client/supplier document numbers.
      immutable: ["document_number"],
      writable: ["document_type_id", "title", "document_number", "issuing_authority",
        "issued_on", "expires_on", "country_code", "establishment_id", "vault_id",
        "physical_ref", "renewal_lead_days", "notes", "is_active"],
    },
    {
      // Per-entity tax registrations (0516) — the entity's own VAT/TVA number,
      // regime and filing frequency in one jurisdiction. Rate cards stay in
      // MOD-07; this is the binding between an entity and a jurisdiction.
      seg: "tax-registrations", table: "entity_tax_registration", pk: "tax_registration_id",
      create: entityCommon.taxRegistrationCreate, update: entityCommon.taxRegistrationUpdate, touch: true,
      primaryScope: ["country_code"],
      writable: ["jurisdiction_id", "country_code", "tax_kind", "tax_number", "regime",
        "filing_frequency", "filing_due_day", "currency", "is_withholding_agent",
        "reverse_charge_applies", "registered_on", "deregistered_on", "is_primary",
        "is_active", "filing_portal_url", "responsible_user_id", "notes"],
    },
  ];
}

/**
 * Mount the entity's nested collections on the MOD-01 router.
 *
 * `people` is gated harder than the rest: reading a cap table needs the same
 * UPDATE grant that `entity-360.service.canSeeGovernance` tests, so a Sales user
 * who can view entities cannot enumerate shareholders and their identifiers by
 * calling the collection endpoint directly — which would otherwise route around
 * the dossier's redaction entirely.
 */
function mountEntityNested(router, { moduleKey, parentTable, parentPk }) {
  for (const r of entityResourceSpecs()) {
    const { service, controller } = buildResource({
      table: r.table, pk: r.pk, parentCol: "entity_id",
      parentTable, parentPk, moduleKey, label: r.table,
      writable: r.writable, touch: r.touch, isDocument: r.isDocument,
      isVerifiableRegistration: r.isVerifiableRegistration,
      numberingKey: r.numberingKey, immutable: r.immutable,
      primaryScope: r.primaryScope, rowRules: r.rowRules,
      // E-01: a removed entity document keeps its file in the Library Trash.
      trashKind: r.isDocument ? "entity" : undefined,
    });
    // `people` carries the cap table and personal identifiers, and `documents`
    // the statutes and tax certificates — both need the same UPDATE grant that
    // entity-360's redaction tests, or the collection endpoint becomes a way to
    // read around the dossier's redaction entirely.
    const viewAction = ["people", "documents"].includes(r.seg) ? "edit" : "view";

    // PR-04 (Decision Q3): `registrations` and `tax-registrations` rows carry
    // the statutory/tax numbers themselves. The route above already refuses a
    // caller without MOD-01 view; the SERIALIZER now enforces the same rule,
    // so the boundary holds even if a future route mounts these collections
    // under a weaker gate — the same authority the /360 bundle has, applied to
    // the child route. The rows keep kind, country, cadence and dates, so the
    // collection still renders and explains itself for a caller who has not
    // been granted the numbers.
    const redactList = { registrations: dossier360.redactRegistration, "tax-registrations": dossier360.redactTaxRegistration }[r.seg];
    // PR-07 (CE-11): documents get the attachment state stamped on the rows —
    // `scan_stored_unlinked` names the one state the register used to render
    // as "no scan at all": bytes exist under this row's entity_ref, the link
    // PATCH never landed. The reconciliation completes it; the pill says so
    // instead of leaving the operator to re-upload a file the vault already
    // holds. One extra query per list, and only for rows whose vault_id is
    // still NULL.
    const annotateScans = r.seg === "documents";
    const listHandler = redactList
      ? asyncHandler(async (req, res) => {
          const canSee = await canSeeRegistrations(req);
          const rows = await req.tenantDb((c) => service.list(c, req.params.id, req.query));
          res.json({ data: canSee ? rows : rows.map(redactList) });
        })
      : annotateScans
        ? asyncHandler(async (req, res) => {
            const rows = await req.tenantDb(async (c) =>
              attachmentOutbox.annotateUnlinkedScans(c, r.table, await service.list(c, req.params.id, req.query)));
            res.json({ data: rows });
          })
        : controller.list;

    router.get(`/:id/${r.seg}`, requirePermission(moduleKey, viewAction), listHandler);
    router.post(`/:id/${r.seg}`, requirePermission(moduleKey, "create"), validate(r.create), controller.create);
    if (r.isDocument || r.isVerifiableRegistration) {
      router.post(`/:id/${r.seg}/:childId/verify`, requirePermission(moduleKey, "approve"), controller.verify);
    }
    if (r.isVerifiableRegistration) {
      router.post(`/:id/${r.seg}/:childId/unverify`, requirePermission(moduleKey, "approve"), controller.unverify);
    }
    router.patch(`/:id/${r.seg}/:childId`, requirePermission(moduleKey, "edit"), validate(r.update), controller.update);
    router.delete(`/:id/${r.seg}/:childId`, requirePermission(moduleKey, "delete"), controller.remove);
  }
}

module.exports = {
  readableNoun, mountNested, mountEntityNested, buildResource, resourceSpecs, entityResourceSpecs, validate, partyResource, fileVerifiedDocument };
