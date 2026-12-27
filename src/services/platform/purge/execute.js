/**
 * Run a plan (PRG-01, PRG-02): remove everything it lists, in ONE transaction
 * the caller opened, and write the tenant's purge_log row in the same commit.
 *
 * ORDER. Rows go children first: documents (and what they hold), then their
 * files, then their journal entries, each group in the reverse of the order
 * the walk found them, which is children before parents. Where a row is still
 * held by one that comes later (an operation file by its own documents or by a
 * journal line), the delete that hits a foreign key is retried after the
 * others, inside a SAVEPOINT so the failed attempt costs nothing. A row that still cannot go
 * after every other row has gone stops the whole purge, and nothing at all is
 * removed: a purge is whole or it did not happen.
 *
 * THE DOOR. `SET LOCAL praxis.purge = 'on'` opens the journal's delete guard
 * for this transaction only (migration 15110), and the guard opens only for a
 * table owner or a superuser and only in an OPEN period.
 *
 * NUMBERS. The freed numbers are worked out again here with the counters
 * locked (FOR UPDATE), so two purges or a purge and a new invoice cannot both
 * believe they hold the last number. A request of several records works them
 * out once for all of them (batch.js) and hands each its own.
 *
 * THE SEALED RECORD keeps every row as it was, except a password, a code or a
 * key: `scrub`.
 *
 * DRY RUN. The same code, and the caller rolls the transaction back. The
 * console's preview runs it, so "this would succeed" is a fact, not a guess.
 */
"use strict";

const crypto = require("crypto");
const { AppError } = require("../../../utils/errors");
const catalogue = require("./catalogue");
const numbers = require("./numbers");
const labels = require("./labels");

const PHASES = ["doc", "file", "journal"];
/** foreign_key_violation, and restrict_violation as newer servers say it. */
const STILL_HELD = new Set(["23503", "23001"]);

// content_hash is a file's fingerprint, not a secret, and is kept.
const SECRET = /password|secret|token|totp|recovery|hmac|(?<!content)_hash$/i;

/** A row as the snapshot keeps it: never a credential. */
function scrub(row) {
  if (!row) return row;
  return Object.fromEntries(Object.entries(row).filter(([k]) => !SECRET.test(k)));
}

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
  let kept = null;
  let pending = PHASES.flatMap((phase) => plan.nodes.filter((n) => n.phase === phase).reverse());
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
        // Nothing left to delete: it went with a row before it (a mark with its target). Still there: something kept it.
        if (!r.rowCount && (await c.query(`SELECT 1 FROM ${catalogue.ident(n.table)} WHERE ${w.sql}`, w.params)).rowCount) kept = n;
        else removed[n.table] = (removed[n.table] || 0) + 1;
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT purge_row");
        if (!STILL_HELD.has(err.code)) throw refusal(n, err);
        lastErr = { n, err };
        retry.push(n);
      }
      if (kept) throw refusal(kept, new Error("the database kept the row"));
    }
    if (retry.length === pending.length) throw refusal(lastErr.n, lastErr.err);
    if (pass > 50) throw refusal(retry[0], new Error("too many passes"));
    pending = retry;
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

/** Clear a link on a row that stays: emptied, replaced, or taken out of a list. */
async function clearLink(c, u) {
  const col = catalogue.ident(u.column);
  const w = catalogue.whereKey(u.pk, u.id);
  const next = `$${w.params.length + 1}`;
  if (u.remove) {
    await c.query(`UPDATE ${catalogue.ident(u.table)} SET ${col} = ARRAY(SELECT x FROM unnest(${col}) x WHERE NOT x = ANY(${next}::uuid[])) WHERE ${w.sql}`, [...w.params, u.remove]);
  } else if (u.set) {
    await c.query(`UPDATE ${catalogue.ident(u.table)} SET ${col} = ${next} WHERE ${w.sql}`, [...w.params, u.set]);
  } else {
    await c.query(`UPDATE ${catalogue.ident(u.table)} SET ${col} = NULL WHERE ${w.sql}`, w.params);
  }
}

/**
 * @param c       a client on the tenant schema, INSIDE a transaction
 * @param plan    a plan built by plan.build() inside this same transaction
 * @param meta    { purge_id, ref, kind, reason, actor: { name, email, ip }, approval }
 * @param opts    { dryRun, numbers }  `numbers`: this record's share of a
 *                request's numbers, already worked out and handed back
 */
async function run(c, plan, meta, opts = {}) {
  if (plan.blockers.length) {
    throw new AppError("PURGE_BLOCKED", plan.blockers.map((b) => b.message).join(" "), 409, { blockers: plan.blockers });
  }
  await c.query("SET LOCAL praxis.purge = 'on'");

  const snapshot = {
    rows: plan.nodes.map((n) => ({ key: n.key, table: n.table, via: n.via, row: scrub(plan.rows.get(n.key)) })),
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
      await clearLink(c, u);
    }
    unlinked.push({ key: u.key, table: u.table, column: u.column, refers_to: u.refers_to });
  }

  const counts = await deleteAll(c, plan);

  let given = opts.numbers;
  if (!given) {
    given = await numbers.planNumbers(c, plan.numbered || [], { lock: true });
    await numbers.apply(c, given.updates);
  }

  const files = plan.files.map((f) => ({ doc_id: f.doc_id, name: f.name, storage_path: f.storage_path, pending: f.pending, ...(f.version_of ? { version_of: f.version_of } : {}) }));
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
        JSON.stringify(meta.approval || {}), JSON.stringify(counts), JSON.stringify([...given]),
        JSON.stringify(journal), JSON.stringify(files), JSON.stringify(unlinked),
        JSON.stringify(snapshot), sha, meta.item || 0,
      ],
    );
  }

  return {
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    numbers: [...given],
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

module.exports = { run, logCovered, canonical, rootLabel, refusal, scrub };
