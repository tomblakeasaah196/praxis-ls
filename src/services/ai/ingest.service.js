/**
 * Ingestion — embed knowledge and upsert it into a corpus. Idempotent: unchanged
 * content is not embedded again. Two targets:
 *   ingestGlobal(items)              → platform.ai_* (the shared knowledge base: documents)
 *   ingestTenantCards(client, cards) → <tenant>.ai_* (the company memory)
 * See doc/AI_KNOWLEDGE.md §4.
 *
 * Tenant ingestion HONOURS the per-tenant `ai.vectorization` toggle
 * (AI_READINESS Rule 4): a company whose memory is off is never embedded.
 * `refreshTenantMemory` is what keeps the memory current: one pass compares
 * the cards the records give today with what is stored, embeds only what
 * changed and removes what is gone. The worker runs it every fifteen minutes
 * for every company and environment (jobs/handlers/ai-memory-refresh).
 */
"use strict";

const platformDb = require("../platform/db");
const { chunkText, sha256 } = require("./chunker");
const embeddings = require("./embeddings.service");
const entityCards = require("./knowledge/entity-cards");
const { guarded } = require("../../shared/db/savepoint");
const { isVectorizationOn } = require("./memory-access");
const { logger } = require("../../config/logger");

const toVec = (arr) => `[${arr.join(",")}]`;

/**
 * The chunks with their vectors, or null when the vendor did not return one
 * for every chunk (down, paused, not configured). Null, not a throw and not a
 * half answer: the caller keeps what it has and tries again another time.
 */
async function embedChunks(client, chunks) {
  if (chunks.length === 0) return [];
  const vecs = await embeddings.embedBatch(client, chunks.map((c) => c.content));
  if (!Array.isArray(vecs) || vecs.length !== chunks.length || !vecs.every((v) => Array.isArray(v) && v.length > 0)) return null;
  return chunks.map((c, i) => ({ ...c, vec: toVec(vecs[i]) }));
}

/** Postgres text cannot hold a NUL byte, and a source file may (a sentinel typed into a string). */
const storable = (s) => String(s === null || s === undefined ? "" : s).split("\u0000").join("");

/**
 * Store one source of the global corpus. → "changed" | "unchanged" | "not-embedded"
 *
 * The source's fingerprint (`content_hash`) says "this content is stored,
 * whole", and nothing else. It used to be written with the row, before the
 * first passage: a run stopped while a NEW document was being written (the
 * deploy's time limit, a restart) left some of its passages under a
 * fingerprint that matched, and every later run read that as unchanged. It is
 * now empty on a new row, taken off before a stored copy is touched, and
 * written last.
 */
async function ingestGlobalItem(pf, it) {
  const content = storable(it.content);
  const title = storable(it.title || it.ref);
  const hash = sha256(content);
  const src = await pf.query(
    `INSERT INTO platform.ai_source (kind, ref, title)
     VALUES ($1,$2,$3)
     ON CONFLICT (kind, ref) DO UPDATE SET title=EXCLUDED.title
     RETURNING ai_source_id, content_hash`,
    [it.kind, it.ref, title],
  );
  const row = src.rows[0];
  if (row.content_hash === hash) {
    // hash matched an already-indexed source → nothing to do
    const existing = await pf.query(
      "SELECT count(*)::int AS n FROM platform.ai_document WHERE ai_source_id=$1",
      [row.ai_source_id],
    );
    if (existing.rows[0].n > 0) return "unchanged";
  }
  // Embedded BEFORE the old copy is removed: with the vendor down this used
  // to delete the document and then fail on the vector it did not get.
  const chunks = await embedChunks(null, chunkText(content));
  if (!chunks) return "not-embedded";
  await pf.query("UPDATE platform.ai_source SET content_hash=NULL WHERE ai_source_id=$1", [row.ai_source_id]);
  await pf.query("DELETE FROM platform.ai_document WHERE ai_source_id=$1", [row.ai_source_id]);
  const doc = await pf.query(
    `INSERT INTO platform.ai_document (ai_source_id, kind, ref, title)
     VALUES ($1,$2,$3,$4) RETURNING ai_document_id`,
    [row.ai_source_id, it.kind, it.ref, title],
  );
  const docId = doc.rows[0].ai_document_id;
  for (const c of chunks) {
    await pf.query(
      `INSERT INTO platform.ai_chunk (ai_document_id, chunk_no, content, content_hash, embedding, token_count)
       VALUES ($1,$2,$3,$4,$5::vector,$6)`,
      [docId, c.chunk_no, c.content, c.content_hash, c.vec, c.token_count],
    );
  }
  await pf.query("UPDATE platform.ai_source SET content_hash=$2, last_indexed_at=now() WHERE ai_source_id=$1", [row.ai_source_id, hash]);
  return "changed";
}

/**
 * Global corpus (platform DB). items: { kind, ref, title, content }.
 *
 * One source that cannot be stored never stops the ones after it: it is
 * logged, listed in `failed`, and tried again on the next run. Found on
 * 24/12/2026: one source file holds a NUL byte, Postgres refused it, and the
 * run ended there, 2,593 sources into 4,951 and before the first page of
 * `doc/`, so a re-index of the knowledge base stored no knowledge at all.
 *
 * `opts.prune` removes every stored source that does not BELONG, with its
 * documents and vectors. That is how the source code, the screen sources and
 * the table structure an older re-index stored are removed
 * (knowledge/documents.js), and how a document taken off the list leaves.
 *
 * What belongs is NOT "what this run found". The production image carries the
 * Help chapters and none of the other documents, so a run inside it finds
 * forty of eighty-six; pruning to what was found removed the rest (caught
 * before any such run, 24/12/2026). A source belongs when this run stored it,
 * when it is named in `opts.keep` ("kind:ref": every listed document, whether
 * or not its file is here), or when it is a `doc` whose ref matches
 * `opts.keepPattern` (the chapters, where their folder could not be read).
 * Asked with nothing to store, it removes nothing at all.
 *
 * @returns {{ total: number, changed: number, notEmbedded: number, removed: number, failed: Array<{ref, reason}> }}
 */
async function ingestGlobal(items, { prune = false, keep = [], keepPattern = null } = {}) {
  const pf = platformDb.getPool();
  let changed = 0;
  let notEmbedded = 0;
  const failed = [];
  for (const it of items) {
    try {
      const outcome = await ingestGlobalItem(pf, it);
      if (outcome === "changed") changed += 1;
      else if (outcome === "not-embedded") notEmbedded += 1;
    } catch (err) {
      failed.push({ ref: `${it.kind}:${it.ref}`, reason: err && err.message ? err.message : String(err) });
      // One line each, without the stack: a whole kind can fail for one reason,
      // and the caller prints them grouped (scripts/ai/reindex.js).
      logger.warn({ kind: it.kind, ref: it.ref, reason: failed[failed.length - 1].reason }, "[ai-knowledge] a source could not be stored; the others carried on");
    }
  }
  let removed = 0;
  if (prune && items.length) {
    const belongs = [...new Set([...items.map((it) => `${it.kind}:${it.ref}`), ...keep])];
    const gone = await pf.query(
      `DELETE FROM platform.ai_source
        WHERE NOT ((kind || ':' || ref) = ANY($1::text[]))
          AND NOT ($2::text IS NOT NULL AND kind = 'doc' AND ref ~ $2::text)`,
      [belongs, keepPattern],
    );
    removed = gone.rowCount || 0;
  }
  logger.info({ items: items.length, changed, notEmbedded, removed, failed: failed.length }, "global corpus ingested");
  return { total: items.length, changed, notEmbedded, removed, failed };
}

/** What a card is stored as: its chunks, and one fingerprint of them. */
const SEP = "\u001e";
function shapeOf(card) {
  const chunks = chunkText(card.text);
  return { chunks, hash: sha256(chunks.map((c) => c.content).join(SEP)) };
}

/** The most texts sent to the embeddings vendor in one call. */
const EMBED_BATCH = 64;

/**
 * What is stored for these refs: ref → { title, confidentiality, hash, embedded, docs }.
 * The fingerprint is computed by the database over the stored chunks, in the
 * same shape `shapeOf` computes it for a card, so "unchanged" costs one query
 * and no column of its own. `embedded` is false while any chunk has no vector
 * (the vendor was down when it was written), which makes the card due again.
 */
async function storedFor(client, refs) {
  const out = new Map();
  if (!refs.length) return out;
  const { rows } = await client.query(
    `SELECT d.source_ref,
            min(d.title) AS title,
            min(d.confidentiality) AS confidentiality,
            count(DISTINCT d.ai_document_id)::int AS docs,
            encode(sha256(convert_to(coalesce(string_agg(c.content, E'\\x1e' ORDER BY c.chunk_no), ''), 'UTF8')), 'hex') AS hash,
            coalesce(bool_and(c.embedding IS NOT NULL), false) AS embedded
       FROM ai_document d
       LEFT JOIN ai_chunk c ON c.ai_document_id = d.ai_document_id
      WHERE d.source_ref = ANY($1::text[])
      GROUP BY d.source_ref`,
    [refs],
  );
  for (const r of rows) out.set(r.source_ref, r);
  return out;
}

/** Store one card whose vectors are in hand: the new copy first, then the old one goes. */
async function writeCard(client, card, chunks, vecs) {
  await guarded(client, async () => {
    const doc = await client.query(
      `INSERT INTO ai_document (source_kind, source_ref, title, confidentiality)
       VALUES ($1,$2,$3,$4) RETURNING ai_document_id`,
      [card.ref.split(":")[0], card.ref, card.title || card.ref, card.confidentiality || "normal"],
    );
    const docId = doc.rows[0].ai_document_id;
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        await client.query(
          `INSERT INTO ai_chunk (ai_document_id, chunk_no, content, embedding, token_count)
           VALUES ($1,$2,$3,$4::vector,$5)`,
          [docId, chunks[i].chunk_no, chunks[i].content, toVec(vecs[i]), chunks[i].token_count],
        );
      }
    } catch (err) {
      // Outside a transaction nothing rolls the half-written copy back, and it
      // must not stand beside the good one. (Inside one, `guarded` already has.)
      await client.query("DELETE FROM ai_document WHERE ai_document_id = $1", [docId]).catch(() => {
        /* @silent:teardown the write already failed and is reported; a transaction's rollback removes the row instead */
      });
      throw err;
    }
    await client.query("DELETE FROM ai_document WHERE source_ref = $1 AND ai_document_id <> $2", [card.ref, docId]);
  });
}

/**
 * Tenant corpus. `client` is a connection already bound to the tenant schema
 * (search_path=live|sandbox). cards: { ref, title, text, confidentiality }.
 * One stored document per ref. Skips entirely when the tenant's
 * `ai.vectorization` flag is off (no embedding for an AI-disabled tenant).
 *
 * ── ONLY WHAT CHANGED IS EMBEDDED, AND NOTHING IS LOST TO A BAD DAY ─────────
 *
 * This used to delete each card, insert it again and embed it, every run,
 * whether or not a word had changed: the whole memory was paid for on every
 * re-index. And it deleted FIRST. With the embeddings vendor down, paused or
 * not configured, `embedBatch` returns nothing, the next line read a vector
 * that was not there and threw, and the card that had just been deleted was
 * gone, with every card after it never reached.
 *
 * Now a card whose stored copy says the same thing is left alone, a changed
 * card is embedded BEFORE anything is touched, and one that could not be
 * embedded or written keeps its old copy and is counted in `failed`, to be
 * tried again on the next pass.
 *
 * @returns {{ cards: number, unchanged: number, failed: Array<{ref, reason}>, tokens: number, skipped?: string }}
 *   `cards` is how many were written; `tokens` the (estimated) tokens embedded for them.
 */
async function ingestTenantCards(client, cards, { force = false } = {}) {
  if (!force && !(await isVectorizationOn(client))) {
    return { cards: 0, unchanged: 0, failed: [], tokens: 0, skipped: "ai.vectorization off" };
  }
  const stored = await storedFor(client, cards.map((c) => c.ref));
  const due = [];
  let unchanged = 0;
  for (const card of cards) {
    const shape = shapeOf(card);
    const have = stored.get(card.ref);
    const same = have && have.docs === 1 && have.embedded && have.hash === shape.hash
      && have.title === (card.title || card.ref)
      && have.confidentiality === (card.confidentiality || "normal");
    if (same) unchanged += 1;
    else due.push({ card, chunks: shape.chunks });
  }

  let written = 0;
  let tokens = 0;
  const failed = [];
  // Whole cards per vendor call, up to EMBED_BATCH chunks (one long card may exceed it alone).
  for (let i = 0; i < due.length;) {
    const batch = [];
    let size = 0;
    while (i < due.length && (batch.length === 0 || size + due[i].chunks.length <= EMBED_BATCH)) {
      size += due[i].chunks.length;
      batch.push(due[i]);
      i += 1;
    }
    const texts = batch.flatMap((d) => d.chunks.map((c) => c.content));
    const vecs = await embeddings.embedBatch(client, texts);
    const complete = Array.isArray(vecs) && vecs.length === texts.length && vecs.every((v) => Array.isArray(v) && v.length > 0);
    let at = 0;
    for (const d of batch) {
      const mine = complete ? vecs.slice(at, at + d.chunks.length) : null;
      at += d.chunks.length;
      if (!mine) {
        failed.push({ ref: d.card.ref, reason: "not embedded: the embeddings service returned no vector" });
        continue;
      }
      if (!d.chunks.length) {
        failed.push({ ref: d.card.ref, reason: "no text to store" });
        continue;
      }
      try {
        await writeCard(client, d.card, d.chunks, mine);
        written += 1;
        tokens += d.chunks.reduce((n, c) => n + c.token_count, 0);
      } catch (err) {
        failed.push({ ref: d.card.ref, reason: err && err.message ? err.message : String(err) });
        logger.warn({ err, ref: d.card.ref }, "[ai-memory] a card could not be stored; its old copy stays");
      }
    }
  }
  return { cards: written, unchanged, failed, tokens };
}

/**
 * One pass over one company and environment: make the stored cards say what
 * the records say now. `client` is bound to that tenant's live or sandbox
 * schema, so TEST's memory is built from TEST's records and LIVE's from
 * LIVE's, in their own tables, and neither can reach the other.
 *
 *   1. Off for the company → nothing is read, embedded, written or removed.
 *   2. Every lookup runs; one that fails is reported and the rest carry on.
 *   3. Only new and changed cards are embedded (`ingestTenantCards`).
 *   4. Cards whose record is gone are removed, and so is every card of a
 *      retired kind. A kind whose lookup FAILED is left exactly as it is: not
 *      knowing what should be there is no reason to delete what is.
 *
 * Never throws for a lookup or a card: the account it returns names each one.
 * It throws only when the pass itself cannot run (the connection is gone).
 *
 * @returns {{ skipped?: string, lookups?: object[], cards?: number, written?: number,
 *             unchanged?: number, removed?: number, tokens?: number, failed?: object[] }}
 */
async function refreshTenantMemory(client, opts = {}) {
  if (!(await isVectorizationOn(client))) return { skipped: "ai.vectorization off" };
  const { cards, lookups } = await entityCards.buildEntityCards(client, opts);
  const stored = await ingestTenantCards(client, cards, { force: true });

  const failedKinds = new Set(lookups.filter((l) => l.status === "failed").map((l) => l.kind));
  const prunable = [...new Set([...entityCards.KINDS, ...entityCards.RETIRED_KINDS])].filter((k) => !failedKinds.has(k));
  const gone = await client.query(
    `DELETE FROM ai_document
      WHERE source_kind = ANY($1::text[])
        AND NOT (source_ref = ANY($2::text[]))`,
    [prunable, cards.map((c) => c.ref)],
  );

  return {
    lookups,
    cards: cards.length,
    written: stored.cards,
    unchanged: stored.unchanged,
    removed: gone.rowCount || 0,
    tokens: stored.tokens,
    failed: stored.failed,
  };
}

module.exports = { ingestGlobal, ingestTenantCards, refreshTenantMemory, isVectorizationOn };
