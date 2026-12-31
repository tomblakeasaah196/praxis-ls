/**
 * Sensitive master-data changes, decided by the register's approval chain
 * (owner decision D1 of 14/12/2026, doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md).
 *
 * Some changes are too consequential for one person to make alone: a client's
 * or a supplier's status, legal name, credit limit, bank account (BEC fraud) or
 * tax ID; Verify, Block, Unblock and Merge; a corporate entity's status. In
 * LIVE those are written here as a PENDING `party_change_request` and applied
 * only when the register's chain approves them. In TEST they apply at once so
 * training is never blocked.
 *
 * WHO DECIDES. Each register has one approvable event in Control · Approval
 * Chains (`client.change_requested`, `supplier.change_requested`,
 * `corporate_entity.change_requested`, seed 90991), shipped with a one-step
 * chain approved by the CEO that the company edits. Anyone with the register's
 * `edit` grant raises a change; the chain decides. Before D1 the decision took
 * the register's `approve` grant, which no default role held (audit A-03), so
 * every change waited on the CEO with no way to delegate it.
 *
 *   raise()       open the request and start the chain on `party_change:<id>`.
 *                 A company that turned approval off for the register gets the
 *                 change applied at once, as in TEST. A register with no chain
 *                 left (deleted) falls back to a decision on the record, gated
 *                 by the register's `approve` grant, so it is never stuck where
 *                 nobody looks.
 *   on approval   the chain's last step clears, on-approved dispatches
 *                 `party_change`, and `applyApproved` writes the change in the
 *                 approval's own transaction.
 *   on rejection  `markRejected`, with the approver's reason.
 *
 * The request carries `previous` (the values it replaces) and `summary` (what
 * the Approvals list names it: "Client · Probe SARL · Status: Draft to Active"),
 * so the approval says what it changes, from what, to what (audit A-04, A-05).
 *
 * Bank changes additionally emit a HIGH `party.bank_account_changed` event: the
 * out-of-band confirmation signal (§8).
 */
"use strict";
const { insertOne, updateOne } = require("../../../shared/db/query-helpers");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { moneyText } = require("../../../shared/text/figures");
const { demoteOtherPrimaries } = require("./primary");

const KIND = {
  client: { table: "client_master", pk: "client_id", moduleKey: "MOD-03", noun: "Client", url: (id) => `/master/clients?focus=${id}` },
  supplier: { table: "supplier_master", pk: "supplier_id", moduleKey: "MOD-04", noun: "Supplier", url: (id) => `/master/suppliers?focus=${id}` },
  corporate_entity: { table: "corporate_entity", pk: "entity_id", moduleKey: "MOD-01", noun: "Corporate Entity", url: (id) => `/master/corporate-entities/${id}` },
  // D2 (owner, 15/12/2026, money audit): Verify, bank identity, Set Primary
  // and Deactivate on a treasury account, decided by the Treasury chain
  // (`treasury_account.change_requested`, seed 909915).
  treasury_account: { table: "treasury_account", pk: "treasury_account_id", moduleKey: "MOD-09", noun: "Treasury Account", url: (id) => `/master/treasury-accounts/${id}` },
};

/** The register's approvable event (seed 90991). */
const eventFor = (kind) => `${kind}.change_requested`;

// Allow-lists for the apply path, kept in step with _shared/nested.js so an
// approved change writes exactly the columns the direct path would have.
const BANK_COLS = ["beneficiary_name", "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "currency", "momo_network", "momo_number", "is_primary", "is_active"];
const REG_COLS = ["country_code", "kind", "number", "issuing_authority", "issued_on", "expires_on"];
const MASTER_SENSITIVE_COLS = ["legal_name", "name", "credit_limit", "registration_status", "niu", "rccm", "tax_residency_country"];

const cfg = (kind) => {
  const k = KIND[kind];
  if (!k) throw new AppError("BAD_PARTY_KIND", `Unknown kind of record "${kind}"`, 422);
  return k;
};

/** What a change request asks for, in words. */
const CHANGE_LABEL = {
  BANK_CREATE: "New bank account",
  BANK_UPDATE: "Bank account change",
  TAX_REGISTRATION: "Tax ID change",
  LEGAL_NAME: "Legal name change",
  CREDIT_LIMIT: "Credit limit change",
  STATUS: "Status change",
  MERGE: "Merge",
  VERIFY: "Verify",
  BLOCK: "Block",
  UNBLOCK: "Unblock",
  // A treasury account's (D2).
  TREASURY_IDENTITY: "Bank details change",
  SET_PRIMARY: "Set as primary",
  DEACTIVATE: "Deactivate",
};

/** Which change types each kind of record may raise. */
const TREASURY_CHANGES = new Set(["VERIFY", "TREASURY_IDENTITY", "SET_PRIMARY", "DEACTIVATE"]);

/** The treasury identity fields, by the labels the account form shows. */
const IDENTITY_LABEL = {
  bank_name: "Bank Name",
  account_number: "Account Number",
  iban: "IBAN",
  swift_bic: "SWIFT / BIC",
  momo_number: "MoMo Number",
  momo_network: "MoMo Network",
};
/** Numbers a reader of the Approvals list should not read whole. */
const MASKED = new Set(["account_number", "iban", "momo_number"]);

const STATUS_LABEL = {
  DRAFT: "Draft", PENDING_REVIEW: "Pending Review", ACTIVE: "Active", SUSPENDED: "Suspended",
  DEACTIVATED: "Deactivated", ARCHIVED: "Archived", INACTIVE: "Inactive",
};
const statusLabel = (v) => STATUS_LABEL[String(v || "").toUpperCase()] || (v ? String(v) : "None");

/** One request of each of these may wait on a record at a time. */
const ONE_AT_A_TIME = new Set(["LEGAL_NAME", "CREDIT_LIMIT", "STATUS", "MERGE", "VERIFY", "BLOCK", "UNBLOCK", "TREASURY_IDENTITY", "SET_PRIMARY", "DEACTIVATE"]);

/** LIVE routes through the chain; TEST/sandbox applies directly. */
const isGoverned = (env) => env === "live";

/**
 * The environment a connection writes to, for a caller that did not say (the
 * AI's writes pass no `env`, so an AI edit in LIVE used to skip approval).
 * The tenant client's schema IS the environment: `live` or `sandbox`.
 */
async function envOf(c, env) {
  if (env) return env;
  try {
    const { rows } = await c.query("SELECT current_schema() AS s");
    return rows && rows[0] && rows[0].s === "live" ? "live" : "sandbox";
  } catch {
    /* @silent:expected a client that cannot answer is treated as LIVE: governed is the safe side. */
    return "live";
  }
}

/** Lower/trim/collapse, the same dedup key the write path stores (0513). */
const normName = (v) => (String(v || "").toLowerCase().replace(/\s+/g, " ").trim() || null);

const partyName = (row) => (row && (row.legal_name || row.name || row.trading_name || row.label)) || "Unnamed";

const fmtAmount = (v) => {
  if (v === null || v === undefined || v === "") return "None";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("en-GB") : String(v);
};

const mask = (v) => {
  const s = String(v || "").replace(/\s+/g, "");
  return s.length > 4 ? `ending ${s.slice(-4)}` : s || "";
};

/**
 * The same sentence in French, for the Approvals list, Today and the alert
 * (`summary_fr`, 15795). Names and numbers are the ones `describe` uses; only the
 * words around them change, and a figure takes French spacing.
 */
const FR = {
  noun: { client: "Client", supplier: "Fournisseur", corporate_entity: "Entité", treasury_account: "Compte de trésorerie" },
  status: {
    DRAFT: "Brouillon", PENDING_REVIEW: "À vérifier", ACTIVE: "Actif", SUSPENDED: "Suspendu",
    DEACTIVATED: "Désactivé", ARCHIVED: "Archivé", INACTIVE: "Inactif",
  },
  identity: {
    bank_name: "Nom de la banque", account_number: "Numéro de compte", iban: "IBAN", swift_bic: "SWIFT / BIC",
    momo_number: "Numéro MoMo", momo_network: "Réseau MoMo",
  },
};
function describeFr(changeType, payload = {}, previous = {}, extra = {}) {
  const p = payload || {};
  const was = previous || {};
  const blank = (v) => v === null || v === undefined || v === "";
  const amount = (v) => (blank(v) ? "aucun" : Number.isFinite(Number(v)) ? moneyText(v, null, "fr") : String(v));
  const status = (v) => FR.status[String(v || "").toUpperCase()] || (v ? String(v) : "aucun");
  const ending = (v) => mask(v).replace(/^ending /, "finissant par ");
  // The new value first: "de aucun", "de Actif" are not French.
  const move = (label, from, to) => `${label}\u00a0: ${to} (avant\u00a0: ${from})`;
  switch (changeType) {
    case "STATUS":
      return move("Statut", status(was.registration_status), status(p.registration_status));
    case "LEGAL_NAME":
      return move("Raison sociale", (p.legal_name !== undefined ? was.legal_name : was.name) || "aucune", (p.legal_name !== undefined ? p.legal_name : p.name) || "aucune");
    case "CREDIT_LIMIT":
      return move("Plafond de crédit", amount(was.credit_limit), amount(p.credit_limit));
    case "BANK_CREATE":
      return `Nouveau compte bancaire\u00a0: ${[p.bank_name || p.momo_network, ending(p.account_number || p.iban || p.momo_number)].filter(Boolean).join(" ")}`.trim();
    case "BANK_UPDATE":
      return `Compte bancaire modifié\u00a0: ${[was.bank_name || p.bank_name, ending(was.account_number || was.iban || p.account_number)].filter(Boolean).join(" ")}`.trim();
    case "TAX_REGISTRATION":
      return move(p.kind || was.kind ? String(p.kind || was.kind).toUpperCase() : "Identifiant fiscal", was.number || "aucun", p.number || "aucun");
    case "MERGE":
      return `Fusion ${extra.loser_name ? `de ${extra.loser_name}` : "d'un doublon"} dans cette fiche`;
    case "BLOCK":
      return p.reason ? `Blocage\u00a0: ${p.reason}` : "Blocage";
    case "UNBLOCK":
      return "Déblocage";
    case "VERIFY":
      return "Vérification";
    case "TREASURY_IDENTITY": {
      const shown = (k, v) => (blank(v) ? "aucun" : MASKED.has(k) ? ending(v) || "aucun" : String(v));
      const parts = Object.keys(p).filter((k) => FR.identity[k]).map((k) => move(FR.identity[k], shown(k, was[k]), shown(k, p[k])));
      return parts.length ? parts.join("\u00a0; ") : "Coordonnées bancaires modifiées";
    }
    case "SET_PRIMARY":
      return `Compte principal\u00a0: ce compte remplace ${was.primary_label || "aucun autre"}`;
    case "DEACTIVATE":
      if (p.replacement_label) return `Désactivation, avec ${p.replacement_label} comme nouveau compte principal`;
      if (p.was_primary && p.force_clear_primary) return "Désactivation, sans compte principal";
      return "Désactivation";
    default:
      return "Modification";
  }
}

/**
 * The change in words, "what: from to to". Pure, so the 360 and the list read
 * the same sentence. `extra` carries names a payload holds only as ids (the
 * merged record's name).
 */
function describe(changeType, payload = {}, previous = {}, extra = {}) {
  const p = payload || {};
  const was = previous || {};
  switch (changeType) {
    case "STATUS":
      return `Status: ${statusLabel(was.registration_status)} to ${statusLabel(p.registration_status)}`;
    case "LEGAL_NAME": {
      const to = p.legal_name !== undefined ? p.legal_name : p.name;
      const from = p.legal_name !== undefined ? was.legal_name : was.name;
      return `Legal name: ${from || "None"} to ${to || "None"}`;
    }
    case "CREDIT_LIMIT":
      return `Credit limit: ${fmtAmount(was.credit_limit)} to ${fmtAmount(p.credit_limit)}`;
    case "BANK_CREATE":
      return `New bank account: ${[p.bank_name || p.momo_network, mask(p.account_number || p.iban || p.momo_number)].filter(Boolean).join(" ")}`.trim();
    case "BANK_UPDATE":
      return `Bank account change: ${[was.bank_name || p.bank_name, mask(was.account_number || was.iban || p.account_number)].filter(Boolean).join(" ")}`.trim();
    case "TAX_REGISTRATION": {
      const kind = String(p.kind || was.kind || "Tax ID").toUpperCase();
      return `${kind}: ${was.number || "None"} to ${p.number || "None"}`;
    }
    case "MERGE":
      return `Merge ${extra.loser_name || "a duplicate"} into this record`;
    case "BLOCK":
      return p.reason ? `Block: ${p.reason}` : "Block";
    case "UNBLOCK":
      return "Unblock";
    case "VERIFY":
      return "Verify";
    case "TREASURY_IDENTITY": {
      const shown = (k, v) => {
        if (v === null || v === undefined || v === "") return "None";
        return MASKED.has(k) ? mask(v) || "None" : String(v);
      };
      const parts = Object.keys(p)
        .filter((k) => IDENTITY_LABEL[k])
        .map((k) => `${IDENTITY_LABEL[k]}: ${shown(k, was[k])} to ${shown(k, p[k])}`);
      return parts.length ? parts.join("; ") : CHANGE_LABEL.TREASURY_IDENTITY;
    }
    case "SET_PRIMARY":
      return `Primary account: ${was.primary_label || "None"} to this account`;
    case "DEACTIVATE":
      if (p.replacement_label) return `Deactivate, with ${p.replacement_label} as the new primary account`;
      if (p.was_primary && p.force_clear_primary) return "Deactivate, leaving no primary account";
      return "Deactivate";
    default:
      return CHANGE_LABEL[changeType] || "Change";
  }
}

async function loadRecord(c, kind, id) {
  const k = cfg(kind);
  const { rows } = await c.query(`SELECT * FROM ${k.table} WHERE ${k.pk} = $1`, [id]);
  return rows[0] || null;
}

/** The register's approval switch: false only when the company turned it off. */
async function approvalNeeded(c, kind) {
  try {
    const { rows } = await c.query("SELECT approval_needed FROM event_type WHERE key = $1", [eventFor(kind)]);
    return !(rows[0] && rows[0].approval_needed === false);
  } catch {
    /* @silent:expected a schema before 15130 has no approval_needed: approval is needed. */
    return true;
  }
}

/** The values a change replaces, read from the record or the child row. */
async function previousFor(c, { kind, changeType, partyId, targetTable, targetId, payload }) {
  if (kind === "treasury_account") {
    const record = await loadRecord(c, kind, partyId);
    if (changeType === "TREASURY_IDENTITY") {
      const out = {};
      for (const key of Object.keys(payload || {})) out[key] = record ? record[key] ?? null : null;
      return out;
    }
    if (changeType === "SET_PRIMARY" && record) {
      const { rows } = await c.query(
        "SELECT label FROM treasury_account WHERE entity_id = $1 AND is_primary = true AND treasury_account_id <> $2 LIMIT 1",
        [record.entity_id, partyId],
      );
      return { primary_label: rows[0] ? rows[0].label : null };
    }
    return {};
  }
  if (["BANK_UPDATE", "TAX_REGISTRATION"].includes(changeType) && targetTable && targetId) {
    const pkCol = changeType === "BANK_UPDATE" ? "bank_account_id" : "registration_id";
    const { rows } = await c.query(`SELECT * FROM ${targetTable} WHERE ${pkCol} = $1`, [targetId]);
    const row = rows[0] || {};
    const out = {};
    for (const key of Object.keys(payload || {})) out[key] = row[key] === undefined ? null : row[key];
    if (changeType === "BANK_UPDATE") { out.bank_name = row.bank_name || null; out.account_number = row.account_number || null; }
    if (changeType === "TAX_REGISTRATION") { out.kind = row.kind || null; out.number = row.number || null; }
    return out;
  }
  if (["STATUS", "LEGAL_NAME", "CREDIT_LIMIT"].includes(changeType)) {
    const record = await loadRecord(c, kind, partyId);
    const out = {};
    for (const key of Object.keys(payload || {})) out[key] = record ? record[key] ?? null : null;
    return out;
  }
  return {};
}

/**
 * Raise a governed change. In LIVE: the request, its chain and its events, in
 * one transaction; returns the request with `pending: true` so the route
 * answers 202. With approval switched off for the register: applied at once,
 * returning what the direct path returns.
 */
async function raise(c, { kind, partyId, changeType, targetTable = null, targetId = null, payload = {}, reason = null, actor = {} }) {
  const k = cfg(kind);
  // The table's CHECKs were dropped by 15270 (a new CHECK on an existing table
  // breaks provisioning), so this, the only writer, holds the list.
  if (!CHANGE_LABEL[changeType]) throw new AppError("BAD_CHANGE", `Unknown change type: ${changeType}`, 422);
  const fits = kind === "treasury_account"
    ? TREASURY_CHANGES.has(changeType)
    : changeType === "VERIFY" || !TREASURY_CHANGES.has(changeType);
  if (!fits) {
    throw new AppError("BAD_CHANGE", `This change cannot be requested on a ${k.noun.toLowerCase()}.`, 422);
  }
  if (!(await approvalNeeded(c, kind))) {
    return atomically(c, () => applyChange(c, {
      request: { party_kind: kind, party_id: partyId, change_type: changeType, target_table: targetTable, target_id: targetId, payload },
      actor,
    }));
  }
  return atomically(c, async () => {
    const record = await loadRecord(c, kind, partyId);
    if (!record) throw new AppError("NOT_FOUND", `${k.noun} not found`, 404);
    if (ONE_AT_A_TIME.has(changeType) || (changeType === "BANK_UPDATE" && targetId)) {
      const { rows } = await c.query(
        `SELECT change_request_id FROM party_change_request
          WHERE party_kind = $1 AND party_id = $2 AND change_type = $3 AND status = 'PENDING'
            AND ($4::uuid IS NULL OR target_id = $4::uuid) LIMIT 1`,
        [kind, partyId, changeType, changeType === "BANK_UPDATE" ? targetId : null],
      );
      if (rows.length) {
        throw new AppError(
          "CHANGE_ALREADY_PENDING",
          `A ${String(CHANGE_LABEL[changeType] || "change").toLowerCase()} is already waiting for approval on this record.`,
          409,
        );
      }
    }
    const previous = await previousFor(c, { kind, changeType, partyId, targetTable, targetId, payload });
    const extra = {};
    if (changeType === "MERGE" && payload.loser_id) extra.loser_name = partyName(await loadRecord(c, kind, payload.loser_id));
    const summary = `${k.noun} · ${partyName(record)} · ${describe(changeType, payload, previous, extra)}`;
    const summaryFr = `${FR.noun[kind]} · ${partyName(record)} · ${describeFr(changeType, payload, previous, extra)}`;
    const requestedBy = await resolveActorId(c, actor.user_id);
    const row = await insertOne(
      c, "party_change_request",
      { party_kind: kind, party_id: partyId, change_type: changeType, target_table: targetTable, target_id: targetId, payload, previous, summary, summary_fr: summaryFr, reason: reason || (extra.loser_name ? `Merge ${extra.loser_name} into ${partyName(record)}` : null), requested_by: requestedBy },
      "*",
      ["party_kind", "party_id", "change_type", "target_table", "target_id", "payload", "previous", "summary", "summary_fr", "reason", "requested_by"],
    );
    const entityRef = `party_change:${row.change_request_id}`;
    await audit(c, {
      actorUserId: actor.user_id || null, action: `${kind}.change_requested`, moduleKey: k.moduleKey,
      entityRef, isSensitive: true, after: { change_type: changeType, party: `${kind}:${partyId}`, summary },
    });
    // The register's chain decides it (D1). Started explicitly, with the
    // fallback that keeps a register whose chain was deleted on the Approvals
    // list, decided on the record by the register's approve grant.
    const executor = require("../../../services/workflow/executor");
    const started = await executor.start(c, {
      eventTypeKey: eventFor(kind), entityRef, actorUserId: actor.user_id || null,
      fallback: { moduleKey: k.moduleKey, label: summary, url: k.url(partyId) },
    });
    await c.query("UPDATE party_change_request SET approval_task_ref = $2 WHERE change_request_id = $1", [row.change_request_id, entityRef]);
    await emitEvent(c, {
      eventTypeKey: "party.change_requested", moduleKey: k.moduleKey,
      entityRef, actorUserId: actor.user_id || null,
      priority: "HIGH", payload: { change_type: changeType, party: `${kind}:${partyId}` },
    });
    if (changeType === "BANK_CREATE" || changeType === "BANK_UPDATE") {
      await emitEvent(c, {
        eventTypeKey: "party.bank_account_changed", moduleKey: k.moduleKey,
        entityRef: `${kind}:${partyId}`, actorUserId: actor.user_id || null,
        priority: "HIGH", payload: { op: changeType, pending_change_request: row.change_request_id },
      });
    }
    return { ...row, pending: true, via_chain: !started.direct };
  });
}

/** Kept for callers written before D1: same as raise(). */
const open = raise;

/** Apply a change's proposed values. Runs inside the caller's transaction. */
async function applyChange(c, { request, actor = {} }) {
  const kind = request.party_kind;
  const k = cfg(kind);
  const pk = k.pk;
  const partyId = request.party_id;
  const payload = request.payload || {};
  const lifecycle = require("../party-lifecycle.service");

  if (kind === "treasury_account") {
    return require("../treasury_account/treasury_account.service").applyApprovedChange(c, { request, actor });
  }
  if (kind === "corporate_entity") {
    if (request.change_type !== "STATUS") throw new AppError("BAD_CHANGE", "Only a status change is governed on a corporate entity", 422);
    const entities = require("../corporate_entity/corporate_entity.service");
    return entities.applyStatus(c, { id: partyId, status: payload.registration_status, reason: payload.reason || null, actor });
  }
  if (request.change_type === "MERGE") {
    const merge = require("../party_merge/party_merge.service");
    return merge.executeMerge(c, { kind, survivorId: partyId, loserId: payload.loser_id, actor });
  }
  if (request.change_type === "VERIFY") return lifecycle.verify(c, { kind, partyId, actor });
  if (request.change_type === "BLOCK") return lifecycle.block(c, { kind, partyId, reason: payload.reason, actor });
  if (request.change_type === "UNBLOCK") return lifecycle.unblock(c, { kind, partyId, actor });
  if (request.change_type === "BANK_CREATE" || request.change_type === "BANK_UPDATE") {
    const row = request.change_type === "BANK_CREATE"
      ? await insertOne(c, request.target_table, { ...payload, [pk]: partyId }, "*", [...BANK_COLS, pk])
      : await updateOne(c, request.target_table, "bank_account_id", request.target_id, payload, "*", BANK_COLS, { touch: "updated_at" });
    // One primary bank account per party, exactly as the direct (TEST) path in
    // nested.js keeps it: an approved "Set as Primary" demotes the old primary
    // in the approval's own transaction. Only when the change ASKED for primacy.
    if (payload.is_primary === true) {
      await demoteOtherPrimaries(c, { table: request.target_table, pk: "bank_account_id", parentCol: pk, scope: [], touch: true }, row);
    }
    return row;
  }
  if (request.change_type === "TAX_REGISTRATION") {
    const row = request.target_id
      ? await updateOne(c, "party_registration", "registration_id", request.target_id, payload, "*", REG_COLS)
      : await insertOne(c, "party_registration", { ...payload, [pk]: partyId }, "*", [...REG_COLS, pk]);
    // The registration row is the source of truth; NIU and RCCM are mirrored
    // onto the master, which invoices print (F-08).
    await mirrorNiuRccm(c, kind, partyId);
    return row;
  }
  // Master-field change (LEGAL_NAME / CREDIT_LIMIT / STATUS).
  const patch = { ...payload };
  if (patch.registration_status === "ACTIVE") await lifecycle.assertActivatable(c, { kind, partyId });
  if (patch.legal_name !== undefined || patch.name !== undefined) {
    const before = await loadRecord(c, kind, partyId);
    patch.name_norm = normName(patch.legal_name ?? (before && before.legal_name) ?? patch.name ?? (before && before.name));
  }
  const row = await updateOne(c, k.table, pk, partyId, patch, "*", [...MASTER_SENSITIVE_COLS, "name_norm"], { touch: "updated_at" });
  // An approved activation must still allocate the aux account + refresh
  // compliance, exactly as the direct update path does. onActivate is
  // transaction-less, so it is safe inside the approval's open transaction.
  if (row && row.registration_status === "ACTIVE" && !row.coa_aux_account) {
    await lifecycle.onActivate(c, { kind, partyId });
    return updateOne(c, k.table, pk, partyId, {}, "*", null, { touch: "updated_at" });
  }
  return row;
}

/** NIU and RCCM on the master follow the party's registration rows. */
async function mirrorNiuRccm(c, kind, partyId) {
  if (kind === "corporate_entity") return;
  const k = cfg(kind);
  const { rows } = await c.query(
    `SELECT upper(kind) AS kind, number FROM party_registration WHERE ${k.pk} = $1 AND upper(kind) IN ('NIU', 'RCCM') ORDER BY created_at ASC`,
    [partyId],
  );
  const mirror = {};
  for (const r of rows) if (r.number) mirror[r.kind.toLowerCase()] = r.number;
  if (!Object.keys(mirror).length) return;
  await updateOne(c, k.table, k.pk, partyId, mirror, "*", ["niu", "rccm"], { touch: "updated_at" });
}

async function load(c, changeRequestId) {
  const { rows } = await c.query("SELECT * FROM party_change_request WHERE change_request_id = $1", [changeRequestId]);
  return rows[0] || null;
}

/**
 * The chain approved it: apply and mark APPLIED, in the approval's
 * transaction. Registered on on-approved for `party_change`.
 */
async function applyApproved(c, { changeRequestId, actor = {} }) {
  return atomically(c, async () => {
    const request = await load(c, changeRequestId);
    if (!request) throw new AppError("NOT_FOUND", "Change request not found", 404);
    if (request.status !== "PENDING") return { already: request.status };
    const k = cfg(request.party_kind);
    const applied = await applyChange(c, { request, actor });
    const decidedBy = await resolveActorId(c, actor.user_id);
    const appliedId = applied && (applied.bank_account_id || applied.registration_id || applied[k.pk]);
    const appliedRef = appliedId ? `${request.target_table || k.table}:${appliedId}` : null;
    await c.query(
      "UPDATE party_change_request SET status = 'APPLIED', decided_by = $2, decided_at = now(), applied_ref = $3 WHERE change_request_id = $1",
      [changeRequestId, decidedBy, appliedRef],
    );
    await audit(c, {
      actorUserId: actor.user_id || null, action: `${request.party_kind}.change_approved`, moduleKey: k.moduleKey,
      entityRef: `party_change:${changeRequestId}`, partOf: `${request.party_kind.toLowerCase()}:${request.party_id}`,
      isSensitive: true, after: { change_type: request.change_type, applied_ref: appliedRef },
    });
    return { approved: true, change_request_id: changeRequestId, change_type: request.change_type, applied };
  });
}

/** The chain rejected it. Registered on on-approved's reject side. */
async function markRejected(c, { changeRequestId, actor = {} }) {
  const request = await load(c, changeRequestId);
  if (!request || request.status !== "PENDING") return request;
  const k = cfg(request.party_kind);
  const decidedBy = await resolveActorId(c, actor.user_id);
  const { rows: [row] } = await c.query(
    "UPDATE party_change_request SET status = 'REJECTED', decided_by = $2, decided_at = now() WHERE change_request_id = $1 RETURNING *",
    [changeRequestId, decidedBy],
  );
  await audit(c, {
    actorUserId: actor.user_id || null, action: `${request.party_kind}.change_rejected`, moduleKey: k.moduleKey,
    entityRef: `party_change:${changeRequestId}`, isSensitive: true, after: { change_type: request.change_type },
  });
  return row;
}

const onApproved = require("../../../services/workflow/on-approved");
onApproved.register("party_change", (c, { id, actor }) => applyApproved(c, { changeRequestId: id, actor: actor || {} }), { atomic: true });
onApproved.registerReject("party_change", (c, { id, actor }) => markRejected(c, { changeRequestId: id, actor: actor || {} }));

/**
 * The pending approval task for one request: the chain's current step, or the
 * fallback decision. Null when nothing waits.
 */
async function pendingTask(c, changeRequestId) {
  const { rows } = await c.query(
    "SELECT * FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1",
    [`party_change:${changeRequestId}`],
  );
  return rows[0] || null;
}

function assertBelongs(request, kind, partyId) {
  if (!request || request.party_kind !== kind || String(request.party_id) !== String(partyId)) {
    throw new AppError("NOT_FOUND", "Change request not found", 404);
  }
  if (request.status !== "PENDING") {
    throw new AppError("ALREADY_DECIDED", `This change was already ${String(request.status).toLowerCase()}.`, 422);
  }
}

/**
 * The requester does not decide their own request, except the CEO (tracker
 * APR-01): `true` means the CEO is deciding their own change, which the caller
 * logs as an override.
 */
function assertNotRequester(request, actor) {
  if (actor.user_id && request.requested_by && String(request.requested_by) === String(actor.user_id)) {
    if (actor.is_ceo === true) return true;
    throw new AppError("SELF_APPROVAL", "You raised this change, so someone else must approve it.", 403);
  }
  return false;
}

/**
 * Decide a request whose chain was deleted (the fallback decision): the
 * register's approve grant, checked at the route. A request on a chain is
 * decided through the chain (`decide` in actions.js).
 */
// Lazy: decisions.js reaches the executor, which reaches on-approved, which
// requires this file. The fallback decision is settled on the same task the
// chain's start opened.
const decisions = () => require("../../../services/workflow/decisions");

async function approve(c, { kind, partyId, changeRequestId, actor = {} }) {
  const request = await load(c, changeRequestId);
  assertBelongs(request, kind, partyId);
  const override = assertNotRequester(request, actor);
  const k = cfg(kind);
  return atomically(c, async () => {
    if (override) {
      const { logOverride } = require("../../../services/workflow/maker-checker");
      await logOverride(c, { actor, entityRef: `party_change:${changeRequestId}`, moduleKey: k.moduleKey, rule: "SELF_APPROVAL", what: `${kind} ${String(request.change_type || "change").toLowerCase()}` });
    }
    const out = await applyApproved(c, { changeRequestId, actor });
    await decisions().settle(c, `party_change:${changeRequestId}`, { approved: true, actor });
    return out;
  });
}

async function reject(c, { kind, partyId, changeRequestId, note = null, actor = {} }) {
  const request = await load(c, changeRequestId);
  assertBelongs(request, kind, partyId);
  return atomically(c, async () => {
    const row = await markRejected(c, { changeRequestId, actor });
    await decisions().settle(c, `party_change:${changeRequestId}`, { approved: false, actor, note });
    return row;
  });
}

/**
 * What waits on a record, for its 360's Pending Approval card: the change in
 * words, from and to, who raised it and when, and who decides (the chain
 * step's role or named person). Role and user names are identity data.
 *
 * `viewer` (the session's user_id, role_ids, is_ceo) answers, per row, whether
 * this person raised it (`mine`: never offered Approve, audit A-04, unless the
 * CEO, who is asked first and logged) and whether the chain's step is theirs
 * (`chain_decides`). A row with no chain is decided by the register's approve
 * grant, which the screen already knows.
 *
 * The raw payload and previous values are NOT returned: a bank change carries
 * an account number, and the 360 is read by roles that may not see one. The
 * card reads `change`, which masks it.
 */
async function pendingFor(c, { kind, partyId, viewer = null }) {
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const idp = await identityPrefix(c);
  const { rows } = await c.query(
    `SELECT pcr.change_request_id, pcr.change_type, pcr.target_table, pcr.target_id, pcr.payload, pcr.previous,
            pcr.summary, pcr.reason, pcr.status, pcr.requested_by, pcr.requested_at,
            ru.full_name AS requested_by_name,
            t.approval_task_id, (t.workflow_id IS NOT NULL) AS via_chain,
            t.assigned_role_id, t.assigned_user_id,
            ro.name AS decider_role, au.full_name AS decider_name
       FROM party_change_request pcr
       LEFT JOIN LATERAL (
            SELECT * FROM approval_task at
             WHERE at.entity_ref = 'party_change:' || pcr.change_request_id::text AND at.status = 'PENDING'
             ORDER BY at.created_at DESC LIMIT 1) t ON true
       LEFT JOIN ${idp}person_seen ru ON ru.user_id = pcr.requested_by
       LEFT JOIN ${idp}role     ro ON ro.role_id = t.assigned_role_id
       LEFT JOIN ${idp}person_seen au ON au.user_id = t.assigned_user_id
      WHERE pcr.party_kind = $1 AND pcr.party_id = $2 AND pcr.status = 'PENDING'
      ORDER BY pcr.requested_at DESC`,
    [kind, partyId],
  );
  const me = viewer && viewer.user_id ? String(viewer.user_id) : null;
  const held = new Set(((viewer && viewer.role_ids) || []).map(String));
  const ceo = !!(viewer && viewer.is_ceo === true);
  return rows.map(({ payload, previous, ...r }) => {
    const mine = !!(me && r.requested_by && String(r.requested_by) === me);
    const chainDecides = !!r.via_chain && (ceo
      || (r.assigned_user_id ? String(r.assigned_user_id) === me : held.has(String(r.assigned_role_id || ""))));
    return {
      ...r,
      label: CHANGE_LABEL[r.change_type] || "Change",
      change: describe(r.change_type, payload, previous || {}),
      change_fr: describeFr(r.change_type, payload, previous || {}),
      mine,
      can_override: mine && ceo,
      chain_decides: chainDecides,
    };
  });
}

// ── The master edit: which changes are governed ─────────────────────────────

// Master-level sensitive fields (§8). `name` rides with the legal name, so the
// list cannot show a new name while the header waits for its approval (F-04).
const SENSITIVE_MASTER = ["legal_name", "name", "credit_limit", "registration_status"];

const same = (a, b) => {
  const blank = (v) => v === null || v === undefined || v === "";
  if (blank(a) && blank(b)) return true;
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return String(a) === String(b);
};

/**
 * Split the sensitive master fields out of an update patch (MUTATES `patch`,
 * removing them) and group them into one request per kind of change (F-04).
 * Only a field whose value CHANGES is governed; one sent unchanged is dropped,
 * so editing a phone number never opens a legal-name request. The legacy
 * `is_active` tick becomes a status change (F-03).
 *
 * @returns {Array<{changeType, payload}>}
 */
function splitSensitive(patch, before = {}) {
  if (patch.is_active !== undefined) {
    if (patch.registration_status === undefined && Boolean(patch.is_active) !== Boolean(before.is_active)) {
      patch.registration_status = patch.is_active ? "ACTIVE" : "DEACTIVATED";
    }
    delete patch.is_active;
  }
  const changed = {};
  for (const f of SENSITIVE_MASTER) {
    if (patch[f] === undefined) continue;
    if (!same(patch[f], before[f])) changed[f] = patch[f];
    delete patch[f];
  }
  const out = [];
  if (changed.legal_name !== undefined || changed.name !== undefined) {
    out.push({ changeType: "LEGAL_NAME", payload: pick(changed, ["legal_name", "name"]) });
  }
  if (changed.credit_limit !== undefined) out.push({ changeType: "CREDIT_LIMIT", payload: { credit_limit: changed.credit_limit } });
  if (changed.registration_status !== undefined) out.push({ changeType: "STATUS", payload: { registration_status: changed.registration_status } });
  return out;
}

function pick(obj, keys) {
  const out = {};
  for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
}

/**
 * The registration rows an Edit form's NIU / RCCM boxes change (F-08): one
 * writer for both doors. A number typed in Edit upserts the party's
 * registration row of that kind (governed in LIVE as a tax ID change), and the
 * master column follows the row. A legacy `niu` / `rccm` in the patch is read
 * the same way. Removes them from `patch`. A blank box changes nothing: a
 * registration is removed on the Registrations tab.
 */
async function registrationChanges(c, { kind, partyId, patch, registrations, country }) {
  const wanted = new Map();
  for (const r of Array.isArray(registrations) ? registrations : []) {
    const k = String((r && r.kind) || "").trim().toUpperCase();
    const n = String((r && r.number) || "").trim();
    if (k && n) wanted.set(k, { ...r, kind: k, number: n });
  }
  for (const key of ["niu", "rccm"]) {
    if (patch[key] !== undefined) {
      const n = String(patch[key] || "").trim();
      if (n && !wanted.has(key.toUpperCase())) wanted.set(key.toUpperCase(), { kind: key.toUpperCase(), number: n });
      delete patch[key];
    }
  }
  if (!wanted.size) return [];
  const k = cfg(kind);
  const { rows } = await c.query(
    `SELECT registration_id, upper(kind) AS kind, number, country_code FROM party_registration WHERE ${k.pk} = $1 ORDER BY created_at ASC`,
    [partyId],
  );
  const out = [];
  for (const [regKind, reg] of wanted) {
    const existing = rows.find((r) => r.kind === regKind);
    if (existing && same(existing.number, reg.number)) continue;
    const payload = pick({ ...reg, country_code: reg.country_code || (existing && existing.country_code) || country || null }, REG_COLS);
    out.push(existing
      ? { changeType: "TAX_REGISTRATION", targetTable: "party_registration", targetId: existing.registration_id, payload: { number: reg.number } }
      : { changeType: "TAX_REGISTRATION", targetTable: "party_registration", targetId: null, payload });
  }
  return out;
}

/**
 * The governed half of a client's or supplier's Edit save, after the plain
 * fields are written. Each change that is governed in LIVE (status, legal
 * name, credit limit, tax IDs) becomes its own request for the register's
 * chain; in TEST, or with approval off, each applies at once through the same
 * apply path, so the activation check (D2) and the aux account hold either way.
 * Mutates `patch` (removes what it handles). Returns the pending requests.
 */
async function governMasterEdit(c, { kind, partyId, before, patch, registrations }) {
  const changes = [
    ...splitSensitive(patch, before),
    ...(await registrationChanges(c, { kind, partyId, patch, registrations, country: patch.country_code || before.country_code })),
  ];
  return changes;
}

/** Raise or apply the changes governMasterEdit found. */
async function settleMasterEdit(c, { kind, partyId, changes, env, actor = {} }) {
  const pending = [];
  for (const ch of changes) {
    if (isGoverned(env)) {
      // D2: Activate refuses until every "Required to activate" item is in,
      // when it is ASKED for, not only when it is approved: a request the
      // approver could never apply is a request nobody should wait on.
      if (ch.payload && ch.payload.registration_status === "ACTIVE") {
        await require("../party-lifecycle.service").assertActivatable(c, { kind, partyId });
      }
      const r = await raise(c, { kind, partyId, changeType: ch.changeType, targetTable: ch.targetTable || null, targetId: ch.targetId || null, payload: ch.payload, actor });
      if (r && r.pending) pending.push({ change_request_id: r.change_request_id, change_type: r.change_type, summary: r.summary });
    } else {
      await applyChange(c, {
        request: { party_kind: kind, party_id: partyId, change_type: ch.changeType, target_table: ch.targetTable || null, target_id: ch.targetId || null, payload: ch.payload },
        actor,
      });
    }
  }
  return pending;
}

/** Pre-D1 name, kept for its callers and tests: one request for the lot. */
function pickSensitiveMaster(patch) {
  const sensitive = {};
  for (const f of ["legal_name", "credit_limit", "registration_status"]) {
    if (patch[f] !== undefined) { sensitive[f] = patch[f]; delete patch[f]; }
  }
  const changeType = sensitive.legal_name !== undefined ? "LEGAL_NAME"
    : sensitive.credit_limit !== undefined ? "CREDIT_LIMIT"
      : sensitive.registration_status !== undefined ? "STATUS" : null;
  return { sensitive, changeType };
}

module.exports = {
  KIND, BANK_COLS, REG_COLS, MASTER_SENSITIVE_COLS, SENSITIVE_MASTER, CHANGE_LABEL, TREASURY_CHANGES,
  isGoverned, envOf, approvalNeeded, raise, open, applyChange, applyApproved, markRejected,
  approve, reject, pendingFor, pendingTask, splitSensitive, pickSensitiveMaster,
  registrationChanges, governMasterEdit, settleMasterEdit,
  assertNotRequester, describe, describeFr, statusLabel, mirrorNiuRccm, eventFor,
};
