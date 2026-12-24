/**
 * Renumbering codes already given (launch review, NUM-02, 22/12/2026).
 *
 * A company that changes how its client codes read (SLAS-CLI-0007 becomes
 * SLAS-CL26-007) may give its past clients codes of the new shape. Only client
 * codes: every other series numbers papers, and an issued paper keeps its
 * number for good.
 *
 * ── WHAT A CODE BECOMES ─────────────────────────────────────────────────────
 *
 * Clients are taken in the order they were created. Each company counts on its
 * own and, when the scheme restarts every year, each year does too, from the
 * series' starting number when it has one, else from 1. So the first client of
 * 2026 is CL26-001 and the first of 2027 is CL27-001.
 *
 * ── WHAT IS REFUSED ─────────────────────────────────────────────────────────
 *
 * A code printed on an issued document stays: the paper would name a code the
 * client no longer has. The costing is the one document that prints it (its
 * client block), so a client with a costing that was approved, or whose PDF was
 * produced, keeps its code and the list says which costing. The number is
 * stepped over, so nobody else is given it. A merged duplicate is history and
 * keeps its code too.
 *
 * ── WHERE A CODE IS STORED ──────────────────────────────────────────────────
 *
 * `client_master.ref`, and the assistant's own card of the client
 * (`ai_document` / `ai_chunk`). Everything else reads the client. The code a
 * client had is kept as a FORMER_CODE in `party_alias`, which the Clients list
 * and the search box read, so an old email still leads to the right client.
 *
 * ── WHAT IS APPLIED IS WHAT WAS READ ────────────────────────────────────────
 *
 * The list carries a fingerprint. Applying recomputes it with the counters
 * locked, and a list that changed in between is refused and shown again.
 */
"use strict";
const crypto = require("crypto");
const numbering = require("../../../services/documents/numbering.service");
const { atomically } = require("../../../shared/db/tx");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const RENUMBERABLE = Object.freeze(["MOD-03"]);
const FORMER_CODE = "FORMER_CODE";
const isRenumberable = (key) => RENUMBERABLE.includes(key);

function assertRenumberable(key) {
  if (isRenumberable(key)) return;
  throw new AppError("NOT_RENUMBERED", "Only client codes can be renumbered. An issued document keeps its number.", 422);
}

/**
 * Every client, oldest first. Records of one import share a creation time, so
 * their old codes, which were given in order, settle it.
 */
async function clientsOf(client) {
  const { rows } = await client.query(
    `SELECT client_id, ref, name, created_at, entity_id, merged_into_id
       FROM client_master
      ORDER BY created_at ASC, length(ref) ASC NULLS LAST, ref ASC, client_id ASC`,
  );
  return rows;
}

/** client_id -> the first issued costing that prints that client's code. */
async function printedOn(client) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (d.client_id) d.client_id, c.doc_number
       FROM costing c
       JOIN dossier d ON d.dossier_id = c.dossier_id
      WHERE d.client_id IS NOT NULL
        AND (c.status IN ('APPROVED_LOCKED', 'UNLOCK_REQUESTED')
             OR EXISTS (SELECT 1 FROM costing_approval_snapshot s WHERE s.costing_id = c.costing_id)
             OR EXISTS (SELECT 1 FROM document_vault v WHERE v.entity_ref = 'costing:' || c.costing_id::text))
      ORDER BY d.client_id, c.created_at ASC`,
  );
  return new Map(rows.map((r) => [r.client_id, r.doc_number || null]));
}

/** The company a client without one is numbered under: the group's, as at creation. */
async function defaultEntity(client) {
  const { rows } = await client.query(
    "SELECT entity_id FROM corporate_entity WHERE is_active IS NOT false ORDER BY is_group_parent DESC, created_at ASC LIMIT 1",
  );
  return rows[0] ? rows[0].entity_id : null;
}

/** Which place in a series a code holds, or null when it is not of that series. */
function seqOf(cfg, year, code) {
  const digits = (/\d+$/.exec(String(code || "")) || [""])[0];
  for (let k = 1; k <= Math.min(digits.length, 10); k += 1) {
    const seq = Number(digits.slice(-k));
    if (seq > 0 && numbering.formatNumber(cfg, { year, seq }) === code) return seq;
  }
  return null;
}

const groupKey = (entityId, year) => `${entityId}|${year}`;

/**
 * The whole list: each client with its code now and the code it would take,
 * and where each counter then stands. Reads only.
 */
async function build(client, key) {
  const [clients, printed, fallbackEntity] = await Promise.all([clientsOf(client), printedOn(client), defaultEntity(client)]);
  const { rows: counters } = await client.query("SELECT entity_id, year, seq, start_seq FROM doc_sequence WHERE module_key = $1", [key]);
  const startOf = new Map(counters.map((r) => [groupKey(r.entity_id, Number(r.year)), r.start_seq]));

  const companies = new Map();
  const companyFor = async (entityId) => {
    if (!companies.has(entityId)) {
      const info = await numbering.entityInfo(client, entityId);
      // Resolved once: the year of a thousand clients is not a thousand reads.
      if (!info.timezone) info.timezone = await numbering.tenantZone(client);
      companies.set(entityId, { info, cfg: await numbering.schemeFor(client, key, entityId, info) });
    }
    return companies.get(entityId);
  };

  const companyOf = (c) => c.entity_id || fallbackEntity;
  // The codes that stay where they are, then each code as it is given.
  const taken = new Set();
  for (const c of clients) {
    if (c.ref && (c.merged_into_id || printed.has(c.client_id) || !companyOf(c))) taken.add(c.ref);
  }

  const groups = new Map();
  const rows = [];
  for (const c of clients) {
    if (c.merged_into_id) continue;
    const row = { client_id: c.client_id, name: c.name, created_at: c.created_at, from: c.ref || null, to: c.ref || null, kept: null };
    rows.push(row);
    const entityId = companyOf(c);
    if (!entityId) {
      row.kept = { reason: "NO_COMPANY" };
      continue;
    }
    const { info, cfg } = await companyFor(entityId);
    const year = cfg.reset === "never" ? 0 : await numbering.yearFor(client, new Date(c.created_at), entityId, info);
    const gk = groupKey(entityId, year);
    if (!groups.has(gk)) groups.set(gk, { entity_id: entityId, year, cfg, last: Number(startOf.get(gk) || 1) - 1 });
    if (printed.has(c.client_id)) {
      row.kept = { reason: "PRINTED", on: printed.get(c.client_id) };
      continue;
    }
    const g = groups.get(gk);
    do {
      g.last += 1;
      row.to = numbering.formatNumber(cfg, { year, seq: g.last });
    } while (taken.has(row.to));
    taken.add(row.to);
  }
  // The next new client must not be given a code that was kept.
  for (const g of groups.values()) {
    for (const code of taken) g.last = Math.max(g.last, seqOf(g.cfg, g.year, code) || 0);
  }

  const plan = crypto.createHash("sha256").update(JSON.stringify(rows.map((r) => [r.client_id, r.from, r.to]))).digest("hex");
  return {
    rows,
    plan,
    counters: [...groups.values()].filter((g) => g.last > 0).map((g) => ({ entity_id: g.entity_id, year: g.year, seq: g.last })),
  };
}

const changesOf = (rows) => rows.filter((r) => r.from !== r.to);

async function preview(client, key) {
  assertRenumberable(key);
  const { rows, plan } = await build(client, key);
  return {
    module_key: key,
    plan,
    rows,
    changes: changesOf(rows).length,
    kept: rows.filter((r) => r.kept).length,
  };
}

/** Hold the series still: a client being created waits, and is then in the list. */
async function lockSeries(client, key) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('numbering_scheme'))");
  const { rows } = await client.query("SELECT entity_id FROM corporate_entity WHERE is_active IS NOT false");
  for (const e of rows) {
    const info = await numbering.entityInfo(client, e.entity_id);
    const cfg = await numbering.schemeFor(client, key, e.entity_id, info);
    const year = cfg.reset === "never" ? 0 : await numbering.yearFor(client, null, e.entity_id, info);
    await client.query(
      "INSERT INTO doc_sequence (module_key, year, entity_id, seq) VALUES ($1, $2, $3, 0) ON CONFLICT (module_key, year, entity_id) DO NOTHING",
      [key, year, e.entity_id],
    );
  }
  await client.query("SELECT seq FROM doc_sequence WHERE module_key = $1 ORDER BY entity_id, year FOR UPDATE", [key]);
}

async function writeCodes(client, changes) {
  const ids = changes.map((r) => r.client_id);
  const olds = changes.map((r) => r.from);
  const news = changes.map((r) => r.to);
  // Two steps: a code may move from one client to another, and `ref` is unique
  // at every moment, not only at the end.
  await client.query("UPDATE client_master SET ref = NULL WHERE client_id = ANY($1::uuid[])", [ids]);
  await client.query(
    `UPDATE client_master c SET ref = m.ref
       FROM unnest($1::uuid[], $2::text[]) AS m(client_id, ref)
      WHERE c.client_id = m.client_id`,
    [ids, news],
  );
  await client.query(
    `INSERT INTO party_alias (party_kind, party_id, alias, alias_norm, kind, source_ref)
     SELECT 'client', m.client_id, m.code, lower(m.code), '${FORMER_CODE}', 'numbering:MOD-03'
       FROM unnest($1::uuid[], $2::text[]) AS m(client_id, code)
      WHERE m.code IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM party_alias a
           WHERE a.party_kind = 'client' AND a.party_id = m.client_id AND a.kind = '${FORMER_CODE}' AND a.alias = m.code)`,
    [ids, olds],
  );
  // Back to a code it once had: that one is current again, not former.
  await client.query(
    `DELETE FROM party_alias a USING client_master c
      WHERE a.party_kind = 'client' AND a.kind = '${FORMER_CODE}'
        AND a.party_id = c.client_id AND a.alias = c.ref AND c.client_id = ANY($1::uuid[])`,
    [ids],
  );
  // The assistant's card of each client is filed under its code and quotes it.
  const moved = changes.filter((r) => r.from);
  const pairs = [moved.map((r) => r.from), moved.map((r) => r.to)];
  await client.query(
    `UPDATE ai_chunk k SET content = replace(k.content, m.old, m.new)
       FROM ai_document d, unnest($1::text[], $2::text[]) AS m(old, new)
      WHERE k.ai_document_id = d.ai_document_id AND d.source_kind = 'client' AND d.source_ref = 'client:' || m.old`,
    pairs,
  );
  await client.query(
    `UPDATE ai_document d SET source_ref = 'client:' || m.new
       FROM unnest($1::text[], $2::text[]) AS m(old, new)
      WHERE d.source_kind = 'client' AND d.source_ref = 'client:' || m.old`,
    pairs,
  );
}

/** Give the codes of the list the person read, in one transaction. */
async function apply(client, { key, plan, actor = {}, ip = null }) {
  assertRenumberable(key);
  return atomically(client, async () => {
    await lockSeries(client, key);
    const now = await build(client, key);
    if (now.plan !== plan) {
      throw new AppError("RENUMBER_CHANGED", "Clients or the numbering changed while you were reading the list. Read it again, then renumber.", 409);
    }
    const changes = changesOf(now.rows);
    if (!changes.length) throw new AppError("NOTHING_TO_RENUMBER", "Every client code already reads this way.", 409);

    await writeCodes(client, changes);
    for (const g of now.counters) {
      await client.query(
        "INSERT INTO doc_sequence (module_key, year, entity_id, seq) VALUES ($1, $2, $3, $4) " +
          "ON CONFLICT (module_key, year, entity_id) DO UPDATE SET seq = EXCLUDED.seq",
        [key, g.year, g.entity_id, g.seq],
      );
    }

    const who = actor.user_id || null;
    // One record per client, so each client's own history shows its old code...
    for (const r of changes) {
      await audit(client, {
        actorUserId: who, action: "client.renumbered", moduleKey: key, entityRef: "client:" + r.client_id,
        before: { ref: r.from }, after: { ref: r.to }, ip,
      });
    }
    // ...and one for the act itself.
    await audit(client, {
      actorUserId: who, action: "numbering.codes.renumbered", moduleKey: "MOD-70", entityRef: "numbering:" + key,
      before: null,
      after: { renumbered: changes.length, kept: now.rows.filter((r) => r.kept).length, first: changes[0].to, last: changes[changes.length - 1].to },
      ip,
    });
    await emitEvent(client, { eventTypeKey: "numbering.codes.renumbered", moduleKey: "MOD-70", entityRef: "numbering:" + key, actorUserId: who });
    return { renumbered: changes.length };
  });
}

module.exports = { isRenumberable, preview, apply, build, seqOf, FORMER_CODE };
