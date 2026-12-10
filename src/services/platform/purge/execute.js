/**
 * Run a plan (PRG-01, PRG-02): remove everything it lists, in ONE transaction
 * the caller opened, and write the tenant's purge_log row in the same commit.
 *
 * ORDER. Rows go children first: documents (and what they hold), then their
 * files, then their journal entries, each group in the reverse of the order
 * the walk found them, which is children before parents. Where two rows found
 * on different paths point at each other in an order the walk could not see,
 * the delete that hits a foreign key is retried after the others, inside a
 * SAVEPOINT so the failed attempt costs nothing. A row that still cannot go
 * after every other row has gone stops the whole purge, and nothing at all is
 * removed: a purge is whole or it did not happen.
 *
 * THE DOOR. `SET LOCAL praxis.purge = 'on'` opens the journal's delete guard
 * for this transaction only (migration 15110), and the guard opens only for a
 * table owner or a superuser and only in an OPEN period.
 *
 * NUMBERS. The freed numbers are worked out again here with the sequence rows
 * locked (FOR UPDATE), so two purges or a purge and a new invoice cannot both
 * believe they hold the last number.
 *
 * DRY RUN. The same code, and the caller rolls the transaction back. The
 * console's preview runs it, so "this would succeed" is a fact, not a guess.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const catalogue = require("./catalogue");
const planner = require("./plan");
const labels = require("./labels");

const PHASES = ["doc", "file", "journal"];

/** Canonical JSON (sorted keys), so the snapshot's hash does not depend on key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

async function deleteAll(c, plan) {
  const removed = {};
  // A party's files point at the party itself (document_vault.client_id), so
  // they cannot wait for the documents to go first: one pass takes both, and
  // the retry below finds the order.
  const phases = plan.party ? [["doc", "file"], ["journal"]] : PHASES.map((x) => [x]);
  for (const phase of phases) {
    let pending = plan.nodes.filter((n) => phase.includes(n.phase)).reverse();
    let pass = 0;
    while (pending.length) {
      pass += 1;
      const retry = [];
      let lastErr = null;
      for (const n of pending) {
        await c.query("SAVEPOINT purge_row");
        try {
          const w = catalogue.whereKey(n.pk, n.id);
          const r = await c.query(`DELETE FROM ${catalogue.ident(n.table)} WHERE ${w.sql}`, w.params);
          await c.query("RELEASE SAVEPOINT purge_row");
          if (r.rowCount) removed[n.table] = (removed[n.table] || 0) + r.rowCount;
        } catch (err) {
          await c.query("ROLLBACK TO SAVEPOINT purge_row");
          if (err.code !== "23503") throw refusal(n, err);
          lastErr = { n, err };
          retry.push(n);
        }
      }
      if (retry.length === pending.length) throw refusal(lastErr.n, lastErr.err);
      if (pass > 50) throw refusal(retry[0], new Error("too many passes"));
      pending = retry;
    }
  }
  return removed;
}

/**
 * The database said no. In words the owner reads: what could not go and, when
 * the database names it, what still points at it. The raw answer stays in the
 * error's details for whoever debugs it.
 */
function refusal(n, err) {
  const detail = err.detail || err.message || String(err);
  const name = `${n.what}${n.number ? " " + n.number : ""}`;
  const holder = /referenced from table "([a-z0-9_]+)"/.exec(detail);
  const why = holder ? `: ${labels.words(holder[1])} still point at it` : "";
  return new AppError(
    "PURGE_REFUSED",
    `${name} could not be removed${why}. Nothing was removed.`,
    409,
    { table: n.table, constraint: err.constraint || null, detail },
  );
}

/**
 * @param c       a client on the tenant schema, INSIDE a transaction
 * @param plan    a plan built by plan.build() inside this same transaction
 * @param meta    { purge_id, ref, kind, reason, actor: { name, email, ip }, approval }
 * @param opts    { dryRun }
 */
async function run(c, plan, meta, opts = {}) {
  if (plan.blockers.length) {
    throw new AppError("PURGE_BLOCKED", plan.blockers.map((b) => b.message).join(" "), 409, { blockers: plan.blockers });
  }
  await c.query("SET LOCAL praxis.purge = 'on'");

  const snapshot = {
    rows: plan.nodes.map((n) => ({ key: n.key, table: n.table, via: n.via, row: plan.rows.get(n.key) })),
    unlinked: plan.unlink.map((u) => ({ key: u.key, table: u.table, column: u.column, was: u.value })),
  };

  // Two rows that both go but point at each other (a company that is both
  // client and supplier): one link is cleared first, or neither could go.
  for (const d of plan.detach || []) {
    const w = catalogue.whereKey(d.pk, d.id);
    await c.query(`UPDATE ${catalogue.ident(d.table)} SET ${catalogue.ident(d.column)} = NULL WHERE ${w.sql}`, w.params);
  }

  // Links on records that stay: the database clears SET NULL ones itself.
  const unlinked = [];
  for (const u of plan.unlink) {
    if (u.by === "purge" && u.table === "email_archive") {
      // A sealed message: its archive row stays, with its hashes, and only
      // stops pointing at the message (15170). Only the purge door allows it.
      await c.query(
        `UPDATE email_archive SET email_message_id = NULL, detached_at = now(), detached_by_purge = $2
          WHERE email_archive_id = $1`,
        [u.id, meta.ref],
      );
    } else if (u.by === "purge") {
      const w = catalogue.whereKey(u.pk, u.id);
      await c.query(`UPDATE ${catalogue.ident(u.table)} SET ${catalogue.ident(u.column)} = NULL WHERE ${w.sql}`, w.params);
    }
    unlinked.push({ key: u.key, table: u.table, column: u.column, refers_to: u.refers_to });
  }

  const counts = await deleteAll(c, plan);

  const numbers = await planner.planNumbers(
    c,
    plan.numbers.map((n) => ({ key: n.key, what: n.what, number: n.number, moduleKey: n.module_key, entityId: n.entity_id })),
    { lock: true },
  );
  for (const u of numbers.updates) {
    await c.query(
      "UPDATE doc_sequence SET seq = $5 WHERE module_key = $1 AND entity_id = $2 AND year = $3 AND seq = $4",
      [u.moduleKey, u.entityId, u.year, u.from, u.to],
    );
  }

  const files = plan.files.map((f) => ({ doc_id: f.doc_id, name: f.name, storage_path: f.storage_path, pending: f.pending }));
  const journal = plan.journal;
  const sha = crypto.createHash("sha256").update(canonical(snapshot)).digest("hex");

  if (!opts.dryRun) {
    await c.query(
      `INSERT INTO purge_log
         (purge_id, ref, kind, root_type, root_id, root_label, reason, actor_name, actor_email, actor_ip,
          approval, counts, numbers, journal, files, unlinked, snapshot, snapshot_sha256, item)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        meta.purge_id, meta.ref, meta.kind || "record", plan.root.type, plan.root.id, rootLabel(plan),
        meta.reason, meta.actor.name, meta.actor.email, meta.actor.ip || null,
        JSON.stringify(meta.approval || {}), JSON.stringify(counts), JSON.stringify([...numbers]),
        JSON.stringify(journal), JSON.stringify(files), JSON.stringify(unlinked),
        JSON.stringify(snapshot), sha, meta.item || 0,
      ],
    );
  }

  return {
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    numbers: [...numbers],
    journal,
    files,
    unlinked,
    snapshot,
    snapshot_sha256: sha,
  };
}

function rootLabel(plan) {
  const r = plan.root;
  return `${r.what}${r.number ? " " + r.number : ""}`;
}

/**
 * The log line of an item that another item of the same request already
 * removed (a lead that went with its client): nothing of its own to remove,
 * but it was asked for, so it is logged, and says where it went.
 */
async function logCovered(c, plan, meta, coveredBy) {
  const snapshot = { rows: [], unlinked: [], covered_by: coveredBy };
  const sha = crypto.createHash("sha256").update(canonical(snapshot)).digest("hex");
  await c.query(
    `INSERT INTO purge_log
       (purge_id, ref, kind, root_type, root_id, root_label, reason, actor_name, actor_email, actor_ip,
        approval, counts, numbers, journal, files, unlinked, snapshot, snapshot_sha256, item)
     VALUES ($1,$2,'record',$3,$4,$5,$6,$7,$8,$9,$10,'{}','[]','[]','[]','[]',$11,$12,$13)`,
    [
      meta.purge_id, meta.ref, plan.root.type, plan.root.id, `${rootLabel(plan)} (removed with ${coveredBy})`,
      meta.reason, meta.actor.name, meta.actor.email, meta.actor.ip || null,
      JSON.stringify(meta.approval || {}), JSON.stringify(snapshot), sha, meta.item || 0,
    ],
  );
  return { counts: {}, total: 0, numbers: [], journal: [], files: [], unlinked: [], snapshot, snapshot_sha256: sha };
}

module.exports = { run, logCovered, canonical, rootLabel, refusal };
