/**
 * How much memory a restore of one database needs for its index builds
 * (owner, 8 Dec 2026: "size itself").
 *
 * WHY. From 6 Dec 2026 every nightly restore test failed with "memory required
 * is 65 MB, maintenance_work_mem is 64 MB": rebuilding a pgvector IVFFlat
 * index on SmartLS's embeddings, which refuses to build in less memory than
 * its sample needs. PR #755 gave every restore a fixed 512 MB. A company's
 * data grows, so a fixed number only moves the day it fails again; the restore
 * now takes its memory from what it is restoring.
 *
 * THE RULE. The backup measures each database's biggest index and biggest
 * table while it dumps them (backup-set.service dumpDatabase) and writes the
 * answer into the set's manifest, so the ops server never has to guess:
 *
 *   need  = the larger of: the biggest index x 1.25, and the biggest table
 *   given = need rounded up to 64 MB, at least FLOOR_MB, at most CAP_MB
 *
 * An IVFFlat build needs at most the vectors it samples, which are a part of
 * the index it builds, so the index's own size with a quarter on top is a safe
 * ceiling. A btree build on the biggest table sorts in memory when it fits and
 * spills to disk when it does not; it never fails for want of memory, so the
 * table only raises the figure, it never makes it "too big".
 *
 * The cap keeps the ops server's live copy (the standby) fed while a test
 * runs. A database whose biggest INDEX needs more than the cap is said before
 * the test, by name (`over`), rather than discovered when it fails.
 *
 * Pure, no requires: the backup agent on the ops server reads the result from
 * the manifest and only clamps it, so the rule lives here once.
 */
"use strict";

const MB = 1024 * 1024;
const FLOOR_MB = 512;
const CAP_MB = 4096;
const STEP_MB = 64;

/**
 * @param {{ index?: {name, table, bytes}|null, table?: {name, bytes}|null }|null} largest
 * @returns {{ mb: number, need_mb: number, over: null|{table, index, need_mb, cap_mb} }}
 */
function sizeFor(largest, { floorMb = FLOOR_MB, capMb = CAP_MB } = {}) {
  const idx = largest && largest.index ? Number(largest.index.bytes) || 0 : 0;
  const tbl = largest && largest.table ? Number(largest.table.bytes) || 0 : 0;
  const indexNeed = Math.ceil((idx * 1.25) / MB);
  const need = Math.max(indexNeed, Math.ceil(tbl / MB));
  const rounded = Math.ceil(need / STEP_MB) * STEP_MB;
  const mb = Math.min(capMb, Math.max(floorMb, rounded));
  const over =
    indexNeed > capMb
      ? { table: largest.index.table || null, index: largest.index.name || null, need_mb: indexNeed, cap_mb: capMb }
      : null;
  return { mb, need_mb: need, over };
}

module.exports = { sizeFor, FLOOR_MB, CAP_MB, MB };
