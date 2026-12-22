/**
 * Whose folder a stored file belongs in.
 *
 * ── WHAT WENT WRONG ─────────────────────────────────────────────────────────
 *
 * Every vault object is stored under `tenant_<slug>/`, and that prefix is the
 * only thing that keeps one company's files apart from another's in the
 * bucket: copying a company out, erasing it, or counting what it holds is done
 * by folder. `createDocument` took the slug from its caller and used whatever
 * came. A caller that forgot it (a CV attached by hand, the minutes of a
 * training, a file sent through the website) stored its file under the literal
 * `tenant_undefined/`, a folder shared by every company on the server. The
 * files opened, so nobody noticed.
 *
 * ── THE RULE NOW ────────────────────────────────────────────────────────────
 *
 * The connection already knows which company it belongs to. When a caller does
 * not say, the answer is read from there; when it cannot be read either, the
 * upload is refused rather than filed under nobody.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const storage = require("../../../services/storage.service");
const imagePipeline = require("../../../services/image-pipeline.service");

/** Where files landed when nobody said whose they were. */
const LOST_PREFIXES = ["tenant_undefined/", "tenant_null/"];

/** The company slug for a stored file: the caller's, else the connection's own. */
async function folderSlug(client, given) {
  if (given) return String(given);
  // Lazily: the registry reaches the platform database, and most callers name
  // their company themselves.
  const registry = require("../../../services/tenant/registry.service");
  const tenantId = registry.tenantIdOf(client);
  const meta = tenantId ? await registry.resolveById(tenantId) : null;
  if (meta && meta.slug) return meta.slug;
  throw new AppError(
    "STORAGE_FOLDER_UNKNOWN",
    "The file could not be saved: it is not clear which company it belongs to. Nothing was stored.",
    500,
  );
}

const lostRows = (client, limit) =>
  client
    .query(
      `SELECT doc_id, storage_path FROM document_vault
        WHERE storage_path LIKE ANY($1::text[])
        ORDER BY created_at LIMIT $2`,
      [LOST_PREFIXES.map((p) => `${p.replace(/_/g, "\\_")}%`), limit],
    )
    .then((r) => r.rows);

/** The object is not there, as opposed to the store not answering. */
const isMissing = (err) =>
  !!err && (err.code === "ENOENT" || err.name === "NoSuchKey" || err.name === "NotFound"
    || (err.$metadata && err.$metadata.httpStatusCode === 404));

/** Copy one object to its company's folder and point the row at it. */
async function refile(client, row, slug) {
  const from = row.storage_path;
  const prefix = LOST_PREFIXES.find((p) => from.startsWith(p));
  const to = `tenant_${slug}/${from.slice(prefix.length)}`;
  const { contentTypeForPath } = require("./document_vault.mime");
  let bytes = null;
  try {
    bytes = await storage.get(from);
  } catch (err) {
    // No object at all: there is nothing to move, and the row should still stop
    // naming a folder that belongs to nobody. Anything else is for next time.
    if (!isMissing(err)) throw err;
  }
  if (bytes) await storage.put(bytes, { key: to, contentType: contentTypeForPath(to) });
  // Previews are regenerable, so a missing one is not a reason to stop.
  for (const variant of ["thumb", "preview", "full"]) {
    for (const format of ["avif", "webp"]) {
      const dFrom = imagePipeline.derivativeKey(from, variant, format);
      try {
        const small = await storage.get(dFrom);
        await storage.put(small, { key: imagePipeline.derivativeKey(to, variant, format), contentType: `image/${format}` });
        await storage.delete(dFrom);
      } catch {
        /* @silent:storage most files have no derivative; the pipeline makes one on demand */
      }
    }
  }
  // Guarded on the old path: a row somebody else moved meanwhile is left alone.
  await client.query("UPDATE document_vault SET storage_path = $2 WHERE doc_id = $1 AND storage_path = $3", [row.doc_id, to, from]);
  return from;
}

/**
 * Put the files already misfiled back in their own company's folder.
 *
 * Runs with the media sweep, a batch at a time, until there is nothing left;
 * after that it is one indexed-size read that finds nothing. TEST rows are
 * moved too, because the TEST schema may point at the same object as LIVE: the
 * old object is deleted only when neither schema refers to it any more.
 *
 * @param {(env: string, fn: (client) => Promise<any>) => Promise<any>} withEnv
 * @param {{slug: string, envs?: string[], limit?: number}} opts
 */
async function returnLostFiles(withEnv, { slug, envs = ["live"], limit = 50 }) {
  if (!slug) return { refiled: 0 };
  let refiled = 0;
  const left = new Set();
  for (const env of envs) {
    await withEnv(env, async (client) => {
      for (const row of await lostRows(client, limit)) {
        try {
          left.add(await refile(client, row, slug));
          refiled += 1;
        } catch (err) {
          // The row keeps its old path, which still opens. Next pass tries again.
          logger.warn({ err, docId: row.doc_id, env }, "[vault] could not move a file to its company's folder");
        }
      }
    });
  }
  for (const key of left) {
    try {
      let used = false;
      for (const env of envs) {
        await withEnv(env, async (client) => {
          const { rows } = await client.query("SELECT 1 FROM document_vault WHERE storage_path = $1 LIMIT 1", [key]);
          if (rows.length) used = true;
        });
      }
      if (!used) await storage.delete(key);
    } catch (err) {
      logger.warn({ err, key }, "[vault] moved a file but could not remove the old copy");
    }
  }
  if (refiled) logger.info({ slug, refiled }, "[vault] files moved back to their company's folder");
  return { refiled };
}

module.exports = { folderSlug, returnLostFiles, LOST_PREFIXES };
