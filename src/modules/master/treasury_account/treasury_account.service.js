/**
 * Treasury accounts (MOD-09, KB §7) — bank / cash / MoMo / petty accounts, one
 * per treasury_category, each mapped to an auto-minted class-5 GL leaf. Used
 * by invoicing, receipts, costing and disbursal.
 *
 * WHAT CHANGED IN THE 0519 REVAMP
 *
 *   – `category_id` is the new dimension. `kind` is kept, denormalised from
 *     `category.legacy_kind`, so pre-revamp consumers (finance/hub, entity-360,
 *     payment_receipt.method mapping) keep working.
 *
 *   – The CoA leaf is AUTO-MINTED on create. The service picks the parent
 *     from the category, asks the repo for existing children under it, hands
 *     them to rules.nextLeafCode, and inserts the leaf in the same tenant
 *     transaction as the treasury row. `label_fr` / `label_en` on the leaf
 *     track the treasury_account's `label`; the leaf survives deletion
 *     because journal history references it, but its is_active follows the
 *     treasury account's.
 *
 *   – Full banking / cash / MoMo identity is captured on create and update.
 *     Verification is a separate action (POST /:id/verify) that stamps
 *     verified_by + verified_at so "someone typed this in" and "we checked it
 *     against a bank letter" are distinguishable.
 *
 *   – "Set primary" is an atomic swap inside the entity (PR-10 / A1: one
 *     primary per ENTITY, not per (entity, category) — the letterhead payment
 *     block and the entity Banking tab read it, and they need one answer).
 */
"use strict";

const repo = require("./treasury_account.repo");
const events = require("./treasury_account.events");
const rules = require("./treasury_account.rules");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { atomically } = require("../../../shared/db/tx");
const fx = require("../../../shared/finance/foreign-currency");
const numbering = require("../../../services/documents/numbering.service");
const companyLetter = require("../../../services/documents/company-letter");

const ref = (id) => "treasury_account:" + id;

/**
 * D2 (owner, 15/12/2026): in LIVE, Verify, a bank identity change, Set Primary
 * and Deactivate are decided by the Treasury chain in Control · Approval
 * Chains (event `treasury_account.change_requested`, seed 909915), the same
 * engine group 1 built for clients and suppliers (`_shared/change-request`).
 * TEST applies them at once. The environment is the connection's schema when
 * the caller does not say, so an AI write in LIVE is governed too.
 */
const CHANGE_KIND = "treasury_account";
const changeRequests = () => require("../_shared/change-request.service");
async function isGovernedHere(client, env) {
  const cr = changeRequests();
  return cr.isGoverned(await cr.envOf(client, env));
}

/** The bank identity a change to which waits for the chain in LIVE (D2). */
const GOVERNED_IDENTITY = ["bank_name", "account_number", "iban", "swift_bic", "momo_number", "momo_network"];

const blank = (v) => v === null || v === undefined || v === "";
const same = (a, b) => (blank(a) && blank(b)) || String(a ?? "") === String(b ?? "");

/** Fields a caller can pass on the create body — everything else the service
 *  computes (kind from category.legacy_kind, coa_code from the allocator,
 *  is_verified false, etc.). */
const CREATE_FIELDS = [
  "label", "currency",
  "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "holder_name",
  "opening_balance", "opening_date", "statement_day",
  "custodian_user_id", "location", "float_limit",
  "momo_number", "momo_till", "momo_agent", "momo_network", "momo_fee_account",
];

/** Fields a caller can PATCH — no category, no coa_code, no verification stamps. */
const UPDATE_FIELDS = [
  "label", "currency",
  "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "holder_name",
  "opening_balance", "opening_date", "statement_day",
  "custodian_user_id", "location", "float_limit",
  "momo_number", "momo_till", "momo_agent", "momo_network", "momo_fee_account",
];

/**
 * Create a treasury account. Two writes in one transaction:
 *   1. mint the CoA leaf under `category.coa_parent_code`,
 *   2. insert the treasury_account row referencing that leaf.
 * The transaction guarantees neither the leaf nor the account can be left
 * orphaned by a mid-write crash.
 */
async function create(client, { entityId, categoryId, actor = {}, ...body }) {
  const category = await repo.getCategory(client, categoryId);
  rules.assertCreate({
    category,
    custodianUserId: body.custodian_user_id,
    coaCode: body.coa_code,   // must be undefined; assertCreate rejects otherwise
    momoNetwork: body.momo_network,
  });
  rules.assertMomoFeeAccount(body.momo_fee_account);

  await client.query("BEGIN");
  try {
    // Assert and lock the parent CoA row FOR UPDATE to prevent allocation race conditions (#31, #32)
    const parentCoa = await repo.lockParentCoa(client, category.coa_parent_code);
    rules.assertCoaParent(parentCoa);

    // Allocate the next 6-digit leaf under the category's parent.
    const existing = await repo.existingLeavesUnder(client, category.coa_parent_code);
    const leafCode = rules.nextLeafCode(category.coa_parent_code, existing);
    await repo.insertLeafCoa(client, {
      code: leafCode,
      parentCode: category.coa_parent_code,
      label: body.label,
      entityId,
    });

    // Build the row from the allow-list; drop anything else the body carried.
    const data = { entity_id: entityId, category_id: categoryId, kind: category.legacy_kind, coa_code: leafCode };
    for (const k of CREATE_FIELDS) if (body[k] !== undefined) data[k] = body[k];
    // `created_by` FKs to app_user(user_id), which lives in the LIVE schema.
    // In SANDBOX a raw actor.user_id 23503-fails; resolveActorId returns null
    // instead so the row lands (attribution is lost but the operation stands).
    // DATA 2.4 — enforced by scripts/check-actor-fk-guard.js.
    data.created_by = await resolveActorId(client, actor.user_id);

    const row = await repo.insert(client, data);
    await emitEvent(client, {
      eventTypeKey: events.CREATED, moduleKey: events.MODULE,
      entityRef: ref(row.treasury_account_id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE,
      entityRef: ref(row.treasury_account_id), after: row,
    });
    await client.query("COMMIT");
    // Return the joined shape so the client can render immediately.
    return repo.getWithCategory(client, row.treasury_account_id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

const SENSITIVE_FIELDS = [
  "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "holder_name",
  "opening_balance", "opening_date", "statement_day",
  "custodian_user_id", "location", "float_limit",
  "momo_number", "momo_till", "momo_agent", "momo_network", "momo_fee_account",
];

/**
 * Patch an account. category_id and coa_code are ignored (managed elsewhere);
 * kind stays in sync with category so nothing needs to be done there. Renaming
 * the account renames its CoA leaf too, so the trial balance stays legible.
 *
 * `is_primary` is NOT patchable (it is not in UPDATE_FIELDS): the flag changes
 * only through POST /:id/primary or a deactivation-with-replacement, both of
 * which clear the other primaries FOR THE ENTITY in one transaction
 * (PR-10 / A1) — the generic write path cannot reintroduce the six-primaries
 * defect the dedicated endpoints just fixed.
 */
async function update(client, { id, patch = {}, actor = {}, env = null }) {
  return atomically(client, async () => {
    const before = await repo.get(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
    const direct = { ...patch };
    const identity = {};
    if (await isGovernedHere(client, env)) {
      // Only a value that CHANGES is governed: the form sends every field it
      // shows, and an unchanged bank name must not open a request.
      for (const k of GOVERNED_IDENTITY) {
        if (direct[k] === undefined) continue;
        if (!same(direct[k], before[k])) identity[k] = direct[k];
        delete direct[k];
      }
    }
    const row = await writeUpdate(client, { id, before, patch: direct, intended: patch, actor });
    if (!Object.keys(identity).length) return row;
    const r = await changeRequests().raise(client, {
      kind: CHANGE_KIND, partyId: id, changeType: "TREASURY_IDENTITY", payload: identity, actor,
    });
    if (!r || !r.pending) return repo.getWithCategory(client, id);
    return {
      ...row,
      pending_changes: [{ change_request_id: r.change_request_id, change_type: r.change_type, summary: r.summary }],
    };
  });
}

/**
 * D8 (owner, 15/12/2026): a category may be picked ONCE, on an account that
 * has none (the TEST accounts, anything older than 0519). After that it is
 * fixed: the category chose the ledger parent. The category must be of the
 * account's own kind, so a bank account cannot become a cash float here.
 */
async function categoryFields(client, { before, patch, intended = patch }) {
  if (patch.category_id === undefined || patch.category_id === null || patch.category_id === "") return {};
  if (before.category_id) {
    if (String(patch.category_id) === String(before.category_id)) return {};
    throw new AppError("CATEGORY_FIXED", "The category of this account is fixed once it is set.", 422);
  }
  const category = await repo.getCategory(client, patch.category_id);
  rules.assertCreate({
    category,
    custodianUserId: intended.custodian_user_id !== undefined ? intended.custodian_user_id : before.custodian_user_id,
    momoNetwork: intended.momo_network !== undefined ? intended.momo_network : before.momo_network,
  });
  if (before.kind && category.legacy_kind && before.kind !== category.legacy_kind) {
    throw new AppError(
      "CATEGORY_KIND_MISMATCH",
      `Pick a category of the same kind as this account (${KIND_WORD[before.kind]}).`,
      422,
    );
  }
  return { category_id: category.treasury_category_id, kind: category.legacy_kind };
}

const KIND_WORD = { BANK: "Bank", CASH: "Cash", MOMO: "Mobile Money" };

/** Whether money has been recorded on this account. */
async function hasMoved(client, account) {
  if (!account.coa_code) return false;
  const { rows } = await client.query("SELECT 1 FROM journal_line WHERE account_code = $1 LIMIT 1", [account.coa_code]);
  return rows.length > 0;
}

/** The direct write of an edit: TEST, the plain fields in LIVE, an approved change. */
async function writeUpdate(client, { id, before, patch = {}, intended = patch, actor = {} }) {
  const fields = await categoryFields(client, { before, patch, intended });
  for (const k of UPDATE_FIELDS) if (patch[k] !== undefined) fields[k] = patch[k];
  rules.assertMomoFeeAccount(fields.momo_fee_account);

  // If the category requires a custodian, updating cannot clear it.
  if (patch.custodian_user_id === null && before.category_id) {
    const cat = await repo.getCategory(client, before.category_id);
    if (cat && cat.requires_custodian) {
      throw new AppError(
        "NO_CUSTODIAN",
        "A " + (cat.label || cat.code) + " account needs a Custodian, so it cannot be cleared.",
        422,
      );
    }
  }

  // Its entries are amounts of the currency it had (E2E-95).
  if (patch.currency !== undefined && patch.currency !== before.currency) {
    rules.assertCurrencyChange({ moved: await hasMoved(client, before), from: before.currency, to: patch.currency });
  }

  // Audit #13: Controlled opening balance correction
  if (
    patch.opening_balance !== undefined &&
    before.opening_balance !== null &&
    Number(patch.opening_balance) !== Number(before.opening_balance)
  ) {
    rules.assertOpeningBalanceCorrection({
      hasJournals: await hasMoved(client, before),
      reason: patch.opening_balance_reason,
    });
  }

  // Audit #8: Invalidate verification after sensitive account edits
  let sensitiveChanged = false;
  if (before.is_verified) {
    for (const k of SENSITIVE_FIELDS) {
      if (patch[k] !== undefined && String(patch[k] ?? "") !== String(before[k] ?? "")) {
        sensitiveChanged = true;
        break;
      }
    }
    if (sensitiveChanged) {
      fields.is_verified = false;
      fields.verified_by = null;
      fields.verified_at = null;
    }
  }

  // `updated_by` FKs to app_user(user_id) — same LIVE-vs-SANDBOX story as
  // `created_by` in create(). DATA 2.4.
  fields.updated_by = await resolveActorId(client, actor.user_id);

  const row = await repo.update(client, id, fields);
  if (patch.label && patch.label !== before.label && before.coa_code) {
    // Keep the CoA leaf's label in sync with the treasury account's.
    await repo.renameLeaf(client, before.coa_code, patch.label);
  }
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE,
    entityRef: ref(id), before, after: row,
    // TF-01: why the opening balance was corrected, kept with the change.
    ...(patch.opening_balance_reason ? { metadata: { opening_balance_reason: patch.opening_balance_reason } } : {}),
  });

  if (sensitiveChanged) {
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: "treasury_account.verification_invalidated",
      moduleKey: events.MODULE,
      entityRef: ref(id),
      before: { is_verified: true, verified_by: before.verified_by, verified_at: before.verified_at },
      after: { is_verified: false, verified_by: null, verified_at: null },
    });
  }

  return repo.getWithCategory(client, id);
}

/**
 * Audit #12: the primary account is not deactivated without saying what
 * becomes of the primary flag: a replacement (an active account in the same
 * category) or an explicit "none". Checked when a deactivation is ASKED for
 * too (D2), so nobody waits on an approval that could never apply.
 */
async function assertPrimaryHandover(client, { before, active, forceClearPrimary, replacementAccountId }) {
  if (active !== false || before.is_primary !== true) return null;
  if (replacementAccountId) {
    const rep = await repo.get(client, replacementAccountId);
    if (!rep || !rep.is_active || rep.category_id !== before.category_id
      || String(rep.treasury_account_id) === String(before.treasury_account_id)) {
      throw new AppError("BAD_REPLACEMENT", "The new primary account must be another active account in the same category.", 422);
    }
    return rep;
  }
  if (forceClearPrimary === true) return null;
  throw new AppError(
    "PRIMARY_DEACTIVATION_BLOCKED",
    "This is the primary account. Choose the account that becomes primary, or confirm that there will be none.",
    422,
  );
}

async function setActive(client, { id, active, forceClearPrimary = false, replacementAccountId = null, actor = {}, env = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  if (active === false && before.is_active !== false && await isGovernedHere(client, env)) {
    const rep = await assertPrimaryHandover(client, { before, active, forceClearPrimary, replacementAccountId });
    return changeRequests().raise(client, {
      kind: CHANGE_KIND, partyId: id, changeType: "DEACTIVATE",
      payload: {
        active: false,
        force_clear_primary: forceClearPrimary === true,
        replacement_account_id: rep ? rep.treasury_account_id : null,
        replacement_label: rep ? rep.label : null,
        was_primary: before.is_primary === true,
      },
      actor,
    });
  }
  await client.query("BEGIN");
  try {
    const out = await writeSetActive(client, { id, before, active, forceClearPrimary, replacementAccountId, actor });
    await client.query("COMMIT");
    // PR-10 / A1: a deliberate clear (forceClearPrimary) may leave the entity
    // with no primary — legal, but say so rather than let the letterhead's
    // "No primary account selected" state arrive as a surprise.
    if (active === false && before.is_primary === true && forceClearPrimary === true) {
      await warnIfNoPrimary(client, before.entity_id);
    }
    return out;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/** The write of Activate / Deactivate, inside the caller's transaction. */
async function writeSetActive(client, { id, before = null, active, forceClearPrimary = false, replacementAccountId = null, actor = {} }) {
  const was = before || await repo.get(client, id);
  if (!was) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  const rep = await assertPrimaryHandover(client, { before: was, active, forceClearPrimary, replacementAccountId });
  if (rep) {
    // PR-10 / A1: entity-wide clearing — the replacement becomes THE
    // primary, so no other account anywhere in the entity keeps a stale
    // flag beside it.
    await repo.clearPrimaryForEntity(client, {
      entityId: rep.entity_id, exceptId: rep.treasury_account_id,
    });
    await repo.update(client, rep.treasury_account_id, { is_primary: true });
  } else if (active === false && was.is_primary === true) {
    await repo.update(client, id, { is_primary: false });
  }
  const row = await repo.update(client, id, { is_active: active === true });
  // Follow-through on the CoA leaf so nobody can post to a deactivated
  // account by hand-writing a journal.
  if (was.coa_code) await repo.setLeafActive(client, was.coa_code, active === true);
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: active ? "treasury_account.activated" : "treasury_account.deactivated",
    moduleKey: events.MODULE, entityRef: ref(id), after: row,
  });
  return repo.getWithCategory(client, id);
}

/**
 * PR-10 / A1 — warn, never fail, when a change leaves an entity with no
 * primary account at all.
 *
 * "No primary" is a legal state (a brand-new tenant, a deliberate clear), but
 * it is the state the entity's letterhead payment block and Banking & treasury
 * tab render as an explicit "No primary account selected" hint — and the state
 * the primary-account resolver reports as `unset`. A WARNING makes the
 * operator's next save the fix, without blocking a legitimate clear the way
 * the deactivation guard (Audit #12) blocks a deliberate removal.
 */
async function warnIfNoPrimary(client, entityId) {
  try {
    const n = await repo.countPrimaries(client, entityId);
    if (n === 0) {
      logger.warn(
        { entity_id: entityId },
        "treasury_account: entity has no primary account — the letterhead payment block and the entity Banking tab will show their 'No primary account selected' state",
      );
    }
  } catch (err) {
    /* @silent:metrics — the warning is advisory; a broken count must not fail a committed change */
    logger.debug({ err, entity_id: entityId }, "treasury_account: primary-count check skipped");
  }
}

/**
 * POST /:id/primary — atomic swap. Clears every OTHER primary FOR THE ENTITY
 * (PR-10 / A1 — this used to clear only the same (entity_id, category_id), so
 * an entity could accumulate one "primary" per category and the letterhead
 * could not say which account an invoice should be paid into), then flips this
 * one on. No-op if the row is already primary.
 */
async function setPrimary(client, { id, actor = {}, env = null }) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  if (!row.category_id) {
    throw new AppError("NO_CATEGORY", "Pick a category for this account in Edit before making it the primary account.", 422);
  }
  if (row.is_active === false) {
    throw new AppError("ACCOUNT_INACTIVE", "An inactive account cannot be the primary account. Activate it first.", 422);
  }
  if (await isGovernedHere(client, env)) {
    if (row.is_primary === true) return repo.getWithCategory(client, id);
    return changeRequests().raise(client, {
      kind: CHANGE_KIND, partyId: id, changeType: "SET_PRIMARY", payload: { is_primary: true }, actor,
    });
  }
  await client.query("BEGIN");
  try {
    await writeSetPrimary(client, { row, actor });
    await client.query("COMMIT");
    return repo.getWithCategory(client, id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/** The write of Set Primary, inside the caller's transaction. */
async function writeSetPrimary(client, { row, actor = {} }) {
  const id = row.treasury_account_id;
  await repo.clearPrimaryForEntity(client, {
    entityId: row.entity_id, exceptId: id,
  });
  const next = await repo.update(client, id, { is_primary: true });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.primary_set",
    moduleKey: events.MODULE, entityRef: ref(id), after: next,
  });
  return repo.getWithCategory(client, id);
}

/**
 * POST /:id/verify — stamps verified_by + verified_at. The two exist as a
 * pair (constraint chk_treasury_verified_stamped) so an account is either
 * cleanly verified or cleanly unverified.
 *
 * The prerequisites are checked when Verify is ASKED for, in LIVE too, so
 * nobody approves an account that has no number (TD-02), and again when the
 * approved change applies.
 */
async function verify(client, { id, actor = {}, env = null }) {
  const row = await repo.getWithCategory(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Treasury account not found", 404);

  // Audit #7: Enforce complete banking/MoMo/petty identity before verifying
  rules.assertVerificationPrerequisites(row);

  if (await isGovernedHere(client, env)) {
    if (row.is_verified === true) return row;
    return changeRequests().raise(client, {
      kind: CHANGE_KIND, partyId: id, changeType: "VERIFY", actor,
    });
  }
  return writeVerify(client, { id, actor });
}

/** The write of Verify: TEST, or an approved request. */
async function writeVerify(client, { id, actor = {} }) {
  // `verified_by` FKs to app_user(user_id) — LIVE only. Resolve through the
  // sandbox guard rather than storing a raw actor id; DATA 2.4.
  const verifiedBy = await resolveActorId(client, actor.user_id);
  const next = await repo.update(client, id, {
    is_verified: true,
    verified_by: verifiedBy,
    verified_at: new Date(),
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.verified",
    moduleKey: events.MODULE, entityRef: ref(id), after: next,
  });
  return repo.getWithCategory(client, id);
}

/**
 * Apply a change the Treasury chain approved (D2). Called by
 * `_shared/change-request.service` inside the approval's own transaction, so
 * none of these open one. The checks run again: an account edited while the
 * request waited is judged as it is now.
 */
async function applyApprovedChange(client, { request, actor = {} }) {
  const id = request.party_id;
  const payload = request.payload || {};
  switch (request.change_type) {
    case "VERIFY": {
      const row = await repo.getWithCategory(client, id);
      if (!row) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
      rules.assertVerificationPrerequisites(row);
      return writeVerify(client, { id, actor });
    }
    case "TREASURY_IDENTITY": {
      const before = await repo.get(client, id);
      if (!before) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
      const patch = {};
      for (const k of GOVERNED_IDENTITY) if (payload[k] !== undefined) patch[k] = payload[k];
      return writeUpdate(client, { id, before, patch, actor });
    }
    case "SET_PRIMARY": {
      const row = await repo.get(client, id);
      if (!row) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
      return writeSetPrimary(client, { row, actor });
    }
    case "DEACTIVATE":
      return writeSetActive(client, {
        id, active: false,
        forceClearPrimary: payload.force_clear_primary === true,
        replacementAccountId: payload.replacement_account_id || null,
        actor,
      });
    default:
      throw new AppError("BAD_CHANGE", "This change cannot be made to a treasury account.", 422);
  }
}

async function unverify(client, { id, actor = {} }) {
  const row = await repo.get(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  const next = await repo.update(client, id, {
    is_verified: false, verified_by: null, verified_at: null,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.unverified",
    moduleKey: events.MODULE, entityRef: ref(id), after: next,
  });
  return repo.getWithCategory(client, id);
}

const get  = (client, id) => repo.getWithCategory(client, id);
const list = (client, q)  => repo.list(client, q);
const summary = (client) => repo.summary(client);

/** Reverse a validated journal entry on this treasury account (PR-06, Audit #5). */
async function reverseEntry(client, { accountId, entryId, reason, actor = {} }) {
  const account = await repo.get(client, accountId);
  if (!account) throw new AppError("NOT_FOUND", "Treasury account not found", 404);

  const { rows } = await client.query(
    "SELECT jl.line_id, je.status FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE jl.entry_id = $1 AND jl.account_code = $2 LIMIT 1",
    [entryId, account.coa_code],
  );
  if (!rows.length) {
    throw new AppError("ENTRY_NOT_ON_ACCOUNT", "Journal entry does not belong to this treasury account", 400);
  }

  const journalService = require("../../finance/journal_entry/journal_entry.service");
  return journalService.reverse(client, { entryId, reason, actor });
}

// ── Documents (PR-03, Audit #1, #2) ──
async function listDocuments(client, accountId) {
  return repo.listDocuments(client, accountId);
}

async function addDocument(client, { accountId, actor = {}, ...body }) {
  const acc = await repo.get(client, accountId);
  if (!acc) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  const createdBy = await resolveActorId(client, actor.user_id);
  const row = await repo.insertDocument(client, {
    treasury_account_id: accountId,
    created_by: createdBy,
    ...body,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.document_added",
    moduleKey: events.MODULE, entityRef: ref(accountId), after: row,
  });
  return row;
}

async function removeDocument(client, { accountId, documentId, actor = {} }) {
  const doc = await repo.getDocument(client, documentId);
  if (!doc || doc.treasury_account_id !== accountId) {
    throw new AppError("NOT_FOUND", "Treasury document not found", 404);
  }
  // TD-09: a document with a file keeps it in the Library Trash for 30 days,
  // with a snapshot of the record so Restore puts it back (the same path a
  // corporate entity's document takes, audit E-01). Paper only: deleted.
  const trash = require("../../vault/document_vault/document_vault.trash");
  return atomically(client, async () => {
    const trashed = doc.vault_id
      ? await trash.moveToTrash(client, { kind: "treasury", partyId: accountId, row: doc, actor })
      : null;
    await repo.deleteDocument(client, documentId);
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: trashed ? "treasury_account.document_trashed" : "treasury_account.document_removed",
      moduleKey: events.MODULE, entityRef: ref(accountId), before: doc,
    });
    return { deleted: true, trashed: Boolean(trashed), vault_id: trashed ? doc.vault_id : null };
  });
}

/**
 * Link an uploaded scan to a document record — the second of the two calls
 * every master-data attachment makes (see client components/scan-attachment).
 * The vault row must exist and must have been filed against THIS account, so a
 * caller cannot point a treasury record at somebody else's file.
 */
async function attachDocumentScan(client, { accountId, documentId, actor = {}, ...body }) {
  const doc = await repo.getDocument(client, documentId);
  if (!doc || doc.treasury_account_id !== accountId) {
    throw new AppError("NOT_FOUND", "Treasury document not found", 404);
  }
  const { rows: [vaulted] } = await client.query(
    "SELECT doc_id, entity_ref, original_name FROM document_vault WHERE doc_id = $1",
    [body.vault_id],
  );
  if (!vaulted) throw new AppError("VAULT_DOC_NOT_FOUND", "The uploaded file was not found in the vault.", 422);
  const owners = [`treasury_account:${accountId}`, `treasury_account_document:${documentId}`];
  if (vaulted.entity_ref && !owners.includes(vaulted.entity_ref)) {
    throw new AppError("VAULT_DOC_FOREIGN", "That file belongs to another record.", 422);
  }
  const row = await repo.attachDocumentScan(client, documentId, {
    vault_id: vaulted.doc_id,
    file_name: body.file_name || vaulted.original_name || null,
    file_size: body.file_size ?? null,
    mime_type: body.mime_type || null,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.document_scan_attached",
    moduleKey: events.MODULE, entityRef: ref(accountId), before: doc, after: row,
  });
  return row;
}

/**
 * Write the letter to the bank naming who may sign on this account (meeting 5),
 * from the account and its signatories in force today. It goes to its approver
 * (SIG-08, services/documents/company-letter.js): approved, it is numbered,
 * signed, and filed under the account's documents beside the RIB, so the next
 * person to ask "what did we send the bank?" finds it.
 *
 * Refuses an account with no active signatory: a letter authorising nobody is
 * not something to hand a bank.
 */
async function authorisationLetter(client, { accountId, actor = {}, signedBy = null }) {
  const acc = await repo.getWithCategory(client, accountId);
  if (!acc) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  const today = await numbering.companyToday(client, acc.entity_id);
  const iso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
  const signatories = (await repo.listSignatories(client, accountId)).filter((s) =>
    s.is_active !== false
    && (!s.effective_from || iso(s.effective_from) <= today)
    && (!s.effective_to || iso(s.effective_to) >= today));
  if (!signatories.length) {
    throw new AppError("NO_SIGNATORIES", "Add at least one active signatory before generating the authorisation letter.", 422);
  }
  assertInSight(...signatories);
  return companyLetter.write(client, {
    kind: "BANK_AUTHORISATION", entityId: acc.entity_id, about: { treasury_account_id: accountId }, actor,
    content: {
      bank_name: acc.bank_name || acc.label,
      branch: acc.branch || null,
      account_label: acc.label,
      account_number: acc.account_number || null,
      iban: acc.iban || null,
      swift_bic: acc.swift_bic || null,
      currency: acc.currency,
      holder: acc.holder_name || null,
      signed_by: signedBy,
      signatories: signatories.map((s) => ({
        full_name: s.full_name, role_title: s.role_title, rule_type: s.rule_type,
        limit_amount: s.limit_amount, currency: s.currency, effective_from: iso(s.effective_from),
      })),
    },
  });
}

/** Approved: the letter is one of the account's documents, as a mandate the bank was given. */
companyLetter.whenIssued("BANK_AUTHORISATION", { done: async (client, letter, { actor }) => {
  const day = letter.written_on;
  const count = letter.content.signatories.length;
  const row = await repo.insertDocument(client, {
    treasury_account_id: letter.treasury_account_id,
    letter_id: letter.letter_id,
    document_type: "BANK_MANDATE",
    title: `Signatory authorisation letter, ${day.split("-").reverse().join("/")}`,
    document_number: letter.doc_number,
    issue_date: day,
    created_by: letter.created_by,
    notes: `Generated from ${count} active signator${count === 1 ? "y" : "ies"}.`,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.authorisation_letter_generated",
    moduleKey: events.MODULE, entityRef: ref(letter.treasury_account_id), after: row,
  });
} });

async function verifyDocument(client, { accountId, documentId, actor = {} }) {
  const doc = await repo.getDocument(client, documentId);
  if (!doc || doc.treasury_account_id !== accountId) {
    throw new AppError("NOT_FOUND", "Treasury document not found", 404);
  }
  const verifiedBy = await resolveActorId(client, actor.user_id);
  const next = await repo.verifyDocument(client, documentId, verifiedBy);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.document_verified",
    moduleKey: events.MODULE, entityRef: ref(accountId), after: next,
  });
  return next;
}

// ── Signatories (PR-03, Audit #3) ──

/** TF-07: a mandate cannot end before it starts. */
function assertSignatoryDates(from, to) {
  const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
  const f = day(from);
  const t = day(to);
  if (f && t && t < f) {
    throw new AppError("BAD_DATES", "Effective To cannot be before Effective From.", 422);
  }
}

async function listSignatories(client, accountId) {
  return repo.listSignatories(client, accountId);
}

async function addSignatory(client, { accountId, actor = {}, ...body }) {
  const acc = await repo.get(client, accountId);
  if (!acc) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  assertSignatoryDates(body.effective_from, body.effective_to);
  const createdBy = await resolveActorId(client, actor.user_id);
  const row = await repo.insertSignatory(client, {
    treasury_account_id: accountId,
    created_by: createdBy,
    ...body,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.signatory_added",
    moduleKey: events.MODULE, entityRef: ref(accountId), after: row,
  });
  return row;
}

/** Behind the company wall, somebody of the other company is a CEO's to change, or to put on a letter. */
function assertInSight(...signatories) {
  if (!signatories.some((s) => s.behind_wall)) return;
  throw new AppError("CEO_ONLY", "A signatory of this account belongs to your other company. Somebody with the CEO role can do this.", 403);
}

async function updateSignatory(client, { accountId, signatoryId, patch = {}, actor = {} }) {
  const sig = await repo.getSignatory(client, signatoryId);
  if (!sig || sig.treasury_account_id !== accountId) {
    throw new AppError("NOT_FOUND", "Signatory not found", 404);
  }
  assertInSight(sig);
  assertSignatoryDates(
    patch.effective_from !== undefined ? patch.effective_from : sig.effective_from,
    patch.effective_to !== undefined ? patch.effective_to : sig.effective_to,
  );
  const next = await repo.updateSignatory(client, signatoryId, patch);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.signatory_updated",
    moduleKey: events.MODULE, entityRef: ref(accountId), before: sig, after: next,
  });
  return next;
}

async function removeSignatory(client, { accountId, signatoryId, actor = {} }) {
  const sig = await repo.getSignatory(client, signatoryId);
  if (!sig || sig.treasury_account_id !== accountId) {
    throw new AppError("NOT_FOUND", "Signatory not found", 404);
  }
  assertInSight(sig);
  await repo.deleteSignatory(client, signatoryId);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "treasury_account.signatory_removed",
    moduleKey: events.MODULE, entityRef: ref(accountId), before: sig,
  });
  return { deleted: true };
}

/**
 * What an amount in one currency is on this account, or the other way round,
 * at the day's rate (E2E-95): a window that records money shows both before
 * anything is posted. Rates only, never what the account holds, so it is open
 * to whoever may record the payment or the receipt.
 */
async function exchange(client, { id, currency = null, amount = null, accountAmount = null, date = null }) {
  const account = await repo.get(client, id);
  if (!account) throw new AppError("NOT_FOUND", "Treasury account not found", 404);
  const on = date || (await numbering.companyToday(client, account.entity_id));
  const paper = currency || fx.BASE;
  if (amount !== null) {
    const m = await fx.exchange(client, { amount, currency: paper, accountCurrency: account.currency, accountAmount, date: on });
    return { on, amount: m.amount, currency: m.currency, rate: m.rate, account_amount: m.account_amount, account_currency: m.account_currency, account_rate: m.account_rate, worth: m.worth };
  }
  const m = await fx.exchange(client, { amount: accountAmount, currency: account.currency, accountCurrency: paper, date: on });
  return { on, amount: m.account_amount, currency: m.account_currency, rate: m.account_rate, account_amount: m.amount, account_currency: m.currency, account_rate: m.rate, worth: m.worth };
}

module.exports = {
  exchange,
  create, update, setActive, setPrimary, verify, unverify, get, list, summary, reverseEntry,
  applyApprovedChange, writeUpdate, writeSetActive, writeSetPrimary, writeVerify,
  GOVERNED_IDENTITY, CHANGE_KIND,
  listDocuments, addDocument, removeDocument, verifyDocument, attachDocumentScan, authorisationLetter,
  listSignatories, addSignatory, updateSignatory, removeSignatory,
};
