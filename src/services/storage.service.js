/**
 * File storage abstraction. Two interchangeable drivers behind a stable
 * interface, selected by STORAGE_DRIVER (config/env.js):
 *
 *   'local' (default) — filesystem under STORAGE_LOCAL_PATH, served by Express
 *                       at /media/<key> for public assets.
 *   's3'              — any S3-compatible object store (AWS S3, MinIO, Wasabi,
 *                       Backblaze B2, Cloudflare R2). Config: S3_ENDPOINT,
 *                       S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY,
 *                       S3_FORCE_PATH_STYLE, optional CDN_BASE_URL.
 *
 * Modules only ever call put/get/delete/publicUrl/signedUrl — swapping the
 * driver never touches a module.
 *
 * NOTE: the S3 driver lazily requires '@aws-sdk/client-s3' (and, for
 * signedUrl, '@aws-sdk/s3-request-presigner') so local deployments don't need
 * those packages installed. Install them when STORAGE_DRIVER=s3.
 *
 * Interface:
 *   put(buffer, { key, contentType })  → { key, public_url, size, content_type }
 *   get(key)                            → Buffer
 *   delete(key)                         → void
 *   publicUrl(key)                      → string
 *   signedUrl(key, ttlSeconds)          → Promise<string>  (temporary access)
 *   stat(key)                           → { size } | null
 *   getRange(key, start, end)           → Readable of bytes start..end INCLUSIVE (an HTTP Range)
 *   multipart.create(key, contentType)  → uploadId        a file sent in pieces (help videos):
 *   multipart.putPart(key, id, n, buf)  → { etag }        every piece but the last the same size,
 *   multipart.complete(key, id, parts)  → { size }        as R2 requires; nothing is readable at
 *   multipart.abort(key, id)            → void            `key` until complete()
 */

"use strict";

const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { config } = require("../config/env");
const { isPublicStorageKey } = require("../shared/http/media-guard");
const { AppError } = require("../utils/errors");

const DRIVER = config.STORAGE_DRIVER || "local";

/** Per-object size cap for the local driver (and enforced before any write).
 *  Upload paths apply their own tighter limits; this is the storage floor so a
 *  hostile buffer can never grow a file without bound. */
const MAX_BYTES = 25 * 1024 * 1024;

/* ── shared ────────────────────────────────────────────────────────────── */

// S3 credentials are DEPLOY-WIDE and resolve from the platform_setting store
// ('storage'/'s3', root-admin managed) first, then env. Resolved config + the
// built client are cached; resetCache() drops both after a Platform Console
// change so new creds take effect without a restart.
let _s3cfg = null;
let _s3 = null;

function resetCache() {
  _s3 = null;
  _s3cfg = null;
}

/** Synchronous best-effort view (used by publicUrl); env until resolveS3 ran. */
function s3View() {
  const c = _s3cfg || {};
  return {
    endpoint: c.endpoint || config.S3_ENDPOINT || "",
    bucket: c.bucket || config.S3_BUCKET || "",
    cdnBaseUrl: c.cdnBaseUrl || config.CDN_BASE_URL || "",
  };
}

async function resolveS3() {
  if (_s3cfg) return _s3cfg;
  let value = {};
  let secret = null;
  try {
     
    const platformSettings = require("./platform/settings.service");
    const r = await platformSettings.resolve("storage", "s3");
    if (r) { value = r.value || {}; secret = r.secret; }
  } catch {
     /* @silent:storage|parse|teardown */
    // platform store unavailable (e.g. tests / no DB) → fall back to env
  }
  _s3cfg = {
    endpoint: value.endpoint || config.S3_ENDPOINT || "",
    bucket: value.bucket || config.S3_BUCKET || "",
    region: value.region || config.S3_REGION || "us-east-1",
    accessKey: value.access_key || config.S3_ACCESS_KEY || "",
    secretKey: secret || config.S3_SECRET_KEY || "",
    forcePathStyle: value.force_path_style !== undefined ? value.force_path_style : config.S3_FORCE_PATH_STYLE,
    cdnBaseUrl: value.cdn_base_url || config.CDN_BASE_URL || "",
  };
  return _s3cfg;
}

/**
 * The URL to persist for a stored object.
 *
 * REWRITTEN 2026-08-02. This used to return a direct path-style bucket URL under
 * `s3` for ANY key — including vault artefacts, since `pdf.service.renderAndStore`
 * passes every rendered PDF through here. Persisting that URL is precisely how a
 * confidential document acquires a shareable link that bypasses
 * `GET /documents/:id/download` and its `requirePermission`. It was the same hole
 * the flat `/media` mount had, one layer along, and it would have opened the day
 * the S3 driver was switched on.
 *
 * Now: **a private key never gets a direct object URL.** Everything resolves to
 * the app's own `/media/<key>`, which applies the allow-list (see
 * shared/http/media-guard.js) and, under s3, reads a PERMITTED key from the
 * bucket and sends it (shared/http/media-delivery.js). Two consequences worth having:
 *   - the value is driver-independent, so a stored URL keeps working across a
 *     local→s3 migration (a bucket URL in the database would not), and
 *   - the bucket needs no public-read at all.
 *
 * CDN_BASE_URL is honoured only for public keys — caching a private artefact at
 * an edge would put it back outside the app's control.
 */
function publicUrl(key) {
  const v = s3View();
  if (v.cdnBaseUrl && isPublicStorageKey(key)) return `${v.cdnBaseUrl}/${key}`;
  return `/media/${key}`;
}

/* ── local driver ──────────────────────────────────────────────────────── */

/**
 * Storage keys are composed by CALLERS out of request data — an entity id from a
 * route parameter, a tenant slug, a document id — and then joined onto
 * STORAGE_LOCAL_PATH. `path.join(base, "../../etc/crontab")` resolves happily
 * outside the base, so a key that was never checked is a path traversal with a
 * file write on the end of it.
 *
 * Nothing was checking. Every caller was individually careful (uuids, hex,
 * fixed extensions) and one of them being careless is all it takes — so the
 * guard belongs HERE, at the one place every driver funnels through, not in
 * fifteen call sites that each have to remember.
 *
 * Two independent checks, because either alone has a gap:
 *   1. a charset allow-list — letters, digits, `_ - . /` — which rejects `..`
 *      by rejecting the traversal that needs it, plus null bytes, backslashes
 *      (Windows separators) and absolute paths;
 *   2. a resolved-path containment check, which is the actual invariant and
 *      holds even if the charset rule is later loosened.
 */
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/;

function assertSafeKey(key) {
  const k = key === null || key === undefined ? "" : String(key);
  if (!KEY_RE.test(k) || k.includes("..") || k.includes("//")) {
    throw new AppError("BAD_STORAGE_KEY", "Invalid storage key", 400);
  }
  return k;
}

/** The absolute path for a key, proven to sit inside the storage root. */
function localPath(key) {
  const safe = assertSafeKey(key);
  const base = path.resolve(config.STORAGE_LOCAL_PATH);
  const full = path.resolve(base, safe);
  // `startsWith(base)` alone would accept a sibling directory whose name merely
  // begins with the base ("/data/storage-evil" vs "/data/storage"), so the
  // separator is part of the test.
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new AppError("BAD_STORAGE_KEY", "Invalid storage key", 400);
  }
  return full;
}

/**
 * Normalise storable bytes to a Buffer, or return null if this is not binary.
 *
 * WHY THIS EXISTS. `put` used to demand `Buffer.isBuffer` and nothing else.
 * That is the right INTENT — a caller handing us a string has skipped every
 * size check upstream — but it was implemented as an identity test against one
 * concrete class, and the ecosystem moved: Puppeteer 23 began returning a
 * `Uint8Array` from `page.pdf()`, and every generated document in the product
 * started failing at this line with a 400 (BAD_STORAGE_BUFFER) despite being
 * perfectly good bytes.
 *
 * A Uint8Array IS binary, has a real byteLength, and cannot smuggle a string
 * past the size cap — which is everything the guard was actually protecting.
 * So the test is now "is this binary?" rather than "is this the exact class
 * Node happened to give us in 2024", while a string is still refused outright.
 *
 * Strings stay rejected on purpose: `Buffer.from("...")` would silently succeed
 * and write a text file, which is the failure this guard was written to stop.
 */
function toStorageBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  // Any typed-array view (Uint8Array from page.pdf, sharp, fetch, …).
  // NOT `value.buffer` — a view may cover part of a larger ArrayBuffer, and
  // taking the backing store would write the slack bytes too. `Buffer.from` on
  // the view copies exactly the view's own bytes.
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  return null;
}

/** A multipart upload id as the local driver makes them; anything else never reaches a path. */
function assertUploadId(id) {
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(String(id || ""))) throw new AppError("BAD_STORAGE_KEY", "Invalid upload id", 400);
  return String(id);
}

/** A piece number, 1 to 10000 (S3's range), as a sortable file name. */
function partName(n) {
  const k = Number(n);
  if (!Number.isInteger(k) || k < 1 || k > 10000) throw new AppError("BAD_STORAGE_PART", "Invalid piece number", 400);
  return String(k).padStart(5, "0");
}

const local = {
  // `maxBytes`: a file this app put together itself, from pieces that were each
  // checked on their way in, may be larger than what anybody can send it.
  async put(input, { key, contentType, maxBytes = MAX_BYTES }) {
    // The buffer is network-supplied (uploads, PDF renders). The KEY is the
    // attacker-controlled half and is fully validated below; the BYTES are
    // bounded here so a hostile upload can never grow a file on disk without
    // limit, and the write itself is confined to the storage root by
    // `localPath` (charset allow-list + resolved-path containment). A Buffer
    // is required — a caller handing us a string would have skipped every
    // size check upstream.
    const buffer = toStorageBuffer(input);
    if (!buffer) {
      throw new AppError(
        "BAD_STORAGE_BUFFER",
        `Only binary buffers can be stored (received ${input === null ? "null" : typeof input === "object" ? (input.constructor && input.constructor.name) || "object" : typeof input})`,
        400,
      );
    }
    // Size is checked on the NORMALISED buffer, so a typed array cannot arrive
    // by a route that skips the cap.
    if (buffer.length > maxBytes) {
      throw new AppError("STORAGE_LIMIT", `File exceeds the ${maxBytes} byte storage limit`, 413);
    }
    const finalKey = assertSafeKey(key || crypto.randomBytes(16).toString("hex"));
    const filePath = localPath(finalKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    // The bytes ARE network-supplied — this is a storage boundary, which is
    // the one place untrusted bytes are allowed to reach disk. What must be
    // safe is the PATH, and it is: `localPath` proves containment inside the
    // storage root (charset allow-list + resolved-path check) and the buffer
    // is type-checked and size-capped above.
    // codeql[js/http-to-file-access]
    await fs.writeFile(filePath, buffer);
    return { key: finalKey, public_url: publicUrl(finalKey), size: buffer.length, content_type: contentType };
  },
  async get(key) {
    return fs.readFile(localPath(key));
  },
  async delete(key) {
    await fs.unlink(localPath(key));
  },
  async signedUrl(key) {
    // No signing for the local driver — it is served by the /media route (public
    // assets) or gated by an authenticated download route (sensitive docs).
    return publicUrl(key);
  },
  async stat(key) {
    try {
      const st = await fs.stat(localPath(key));
      return st.isFile() ? { size: st.size } : null;
    } catch (err) {
      if (err && err.code === "ENOENT") return null;
      throw err;
    }
  },
  async getRange(key, start, end) {
    const fsSync = require("fs");
    return fsSync.createReadStream(localPath(key), { start, end });
  },
  multipart: {
    // Pieces wait under multipart/<id>/ (not a public prefix, so /media never
    // serves one) and are joined into `key` by complete(). The id is ours, random
    // hex, so the staging path is as safe as any key.
    async create(key) {
      assertSafeKey(key);
      const id = crypto.randomBytes(16).toString("hex");
      await fs.mkdir(localPath(`multipart/${id}`), { recursive: true });
      return id;
    },
    async putPart(key, id, n, input) {
      const buffer = toStorageBuffer(input);
      if (!buffer) throw new AppError("BAD_STORAGE_BUFFER", "Only binary buffers can be stored", 400);
      if (buffer.length > MAX_BYTES) throw new AppError("STORAGE_LIMIT", `A piece exceeds the ${MAX_BYTES} byte storage limit`, 413);
      const file = localPath(`multipart/${assertUploadId(id)}/${partName(n)}`);
      // codeql[js/http-to-file-access] — same boundary as put(): the path is proven inside the root.
      await fs.writeFile(file, buffer);
      return { etag: crypto.createHash("md5").update(buffer).digest("hex") };
    },
    async complete(key, id, parts) {
      const target = localPath(key);
      const dir = localPath(`multipart/${assertUploadId(id)}`);
      await fs.mkdir(path.dirname(target), { recursive: true });
      // Written beside the target and renamed, so a reader never meets half a file.
      const tmp = `${target}.joining-${id}`;
      const handle = await fs.open(tmp, "w");
      try {
        for (const p of [...parts].sort((a, b) => a.n - b.n)) {
          // One piece at a time (5 MB), never the whole file in memory.
          await handle.write(await fs.readFile(path.join(dir, partName(p.n))));
        }
        await handle.close();
        await fs.rename(tmp, target);
      } catch (err) {
        await handle.close().catch(() => null);
        await fs.rm(tmp, { force: true });
        throw err;
      }
      await fs.rm(dir, { recursive: true, force: true });
      const st = await fs.stat(target);
      return { size: st.size };
    },
    async abort(key, id) {
      await fs.rm(localPath(`multipart/${assertUploadId(id)}`), { recursive: true, force: true });
    },
  },
};

/* ── s3 driver (lazy client) ───────────────────────────────────────────── */

async function s3Client() {
  if (_s3) return _s3;
   
  const { S3Client } = require("@aws-sdk/client-s3");
  const cfg = await resolveS3();
  if (!cfg.bucket) throw new Error("S3 bucket is not configured (Platform Console → Integrations, or S3_BUCKET)");
  _s3 = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,
    credentials:
      cfg.accessKey && cfg.secretKey
        ? { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey }
        : undefined, // fall back to the AWS default credential chain (IAM role, env)
  });
  return _s3;
}

async function streamToBuffer(body) {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body.transformToByteArray === "function") return Buffer.from(await body.transformToByteArray());
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

const s3 = {
  async put(input, { key, contentType }) {
    // Normalised for the same reason as the local driver, and so `size` below
    // is the real byte count whatever shape the caller passed. The S3 SDK
    // accepts a typed array, so S3 tenants never saw the BAD_STORAGE_BUFFER
    // failure — which is exactly why both drivers should agree here rather
    // than differing by which one happens to be tolerant.
    const buffer = toStorageBuffer(input);
    if (!buffer) throw new AppError("BAD_STORAGE_BUFFER", "Only binary buffers can be stored", 400);
     
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    // Same key discipline as the local driver: one rule, both back-ends, so a
    // deployment does not become traversable by switching STORAGE_DRIVER.
    const finalKey = assertSafeKey(key || crypto.randomBytes(16).toString("hex"));
    await client.send(
      new PutObjectCommand({ Bucket: cfg.bucket, Key: finalKey, Body: buffer, ContentType: contentType }),
    );
    return { key: finalKey, public_url: publicUrl(finalKey), size: buffer.length, content_type: contentType };
  },
  async get(key) {
     
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    const out = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
    return streamToBuffer(out.Body);
  },
  async delete(key) {
     
    const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
  },
  async signedUrl(key, ttlSeconds = 900) {
     
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
     
    const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
    const cfg = await resolveS3();
    const client = await s3Client();
    return getSignedUrl(client, new GetObjectCommand({ Bucket: cfg.bucket, Key: key }), {
      expiresIn: ttlSeconds,
    });
  },
  async stat(key) {
    return bucket.head(key).then((h) => (h ? { size: h.size } : null));
  },
  async getRange(key, start, end) {
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    const out = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key), Range: `bytes=${start}-${end}` }));
    return out.Body;
  },
  multipart: {
    async create(key, contentType) {
      const { CreateMultipartUploadCommand } = require("@aws-sdk/client-s3");
      const cfg = await resolveS3();
      const client = await s3Client();
      const out = await client.send(new CreateMultipartUploadCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key), ContentType: contentType }));
      return out.UploadId;
    },
    async putPart(key, id, n, input) {
      const buffer = toStorageBuffer(input);
      if (!buffer) throw new AppError("BAD_STORAGE_BUFFER", "Only binary buffers can be stored", 400);
      partName(n);
      const { UploadPartCommand } = require("@aws-sdk/client-s3");
      const cfg = await resolveS3();
      const client = await s3Client();
      const out = await client.send(new UploadPartCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key), UploadId: id, PartNumber: Number(n), Body: buffer }));
      return { etag: String(out.ETag || "") };
    },
    async complete(key, id, parts) {
      const { CompleteMultipartUploadCommand } = require("@aws-sdk/client-s3");
      const cfg = await resolveS3();
      const client = await s3Client();
      await client.send(new CompleteMultipartUploadCommand({
        Bucket: cfg.bucket,
        Key: assertSafeKey(key),
        UploadId: id,
        MultipartUpload: { Parts: [...parts].sort((a, b) => a.n - b.n).map((p) => ({ PartNumber: p.n, ETag: p.etag })) },
      }));
      const head = await bucket.head(key);
      return { size: head ? head.size : null };
    },
    async abort(key, id) {
      const { AbortMultipartUploadCommand } = require("@aws-sdk/client-s3");
      const cfg = await resolveS3();
      const client = await s3Client();
      try {
        await client.send(new AbortMultipartUploadCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key), UploadId: id }));
      } catch (err) {
        // Already completed, aborted or expired: nothing is left to remove.
        if (!(err && (err.name === "NoSuchUpload" || (err.$metadata && err.$metadata.httpStatusCode === 404)))) throw err;
      }
    },
  },
};

/* ── the bucket itself, whatever the driver ─────────────────────────────── */

/**
 * Bucket operations the request path never needs but two jobs do, and both
 * must work while the driver is still `local`:
 *
 *   - the one-time move of the documents into the bucket
 *     (scripts/ops/documents-to-r2.js), which runs BEFORE the switch;
 *   - the 6-hour backup sets, which keep carrying every new or changed
 *     document to the ops server and Google Drive after the switch, so a
 *     suspended bucket (a declined card, say) loses nothing
 *     (backup-set.service.js, doc/STANDBY.md).
 *
 * Same configuration as the s3 driver (the console's Document Storage, else
 * S3_*), so they always talk to the bucket the app writes to.
 */
const bucket = {
  async config() {
    const cfg = await resolveS3();
    return { bucket: cfg.bucket, endpoint: cfg.endpoint };
  },
  /** Every object: { key, size, lastModified (ms), etag }. */
  async *list(prefix = undefined) {
    const { ListObjectsV2Command } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    let token;
    do {
      const out = await client.send(new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of out.Contents || []) {
        yield { key: o.Key, size: Number(o.Size), lastModified: new Date(o.LastModified).getTime(), etag: String(o.ETag || "").replace(/"/g, "") };
      }
      token = out.IsTruncated ? out.NextContinuationToken : undefined;
    } while (token);
  },
  /** { size, etag, metadata } or null when the object is not there. */
  async head(key) {
    const { HeadObjectCommand } = require("@aws-sdk/client-s3");
    const cfg = await resolveS3();
    const client = await s3Client();
    try {
      const out = await client.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key) }));
      return { size: Number(out.ContentLength), etag: String(out.ETag || "").replace(/"/g, ""), metadata: out.Metadata || {} };
    } catch (err) {
      if (err && (err.name === "NotFound" || (err.$metadata && err.$metadata.httpStatusCode === 404))) return null;
      throw err;
    }
  },
  /** Upload a local file under `key`, returning the ETag the bucket computed. */
  async putFile(key, file, { contentType, metadata } = {}) {
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    const fsSync = require("fs");
    const cfg = await resolveS3();
    const client = await s3Client();
    const st = await fs.stat(file);
    const out = await client.send(new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: assertSafeKey(key),
      Body: fsSync.createReadStream(file),
      ContentLength: st.size,
      ContentType: contentType,
      Metadata: metadata,
    }));
    return { etag: String(out.ETag || "").replace(/"/g, "") };
  },
  /** Download `key` to `file` (its folders made as needed). */
  async downloadTo(key, file) {
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    const fsSync = require("fs");
    const { pipeline } = require("stream/promises");
    const cfg = await resolveS3();
    const client = await s3Client();
    const out = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: assertSafeKey(key) }));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await pipeline(out.Body, fsSync.createWriteStream(file));
  },
};

/* ── driver selection ──────────────────────────────────────────────────── */

const impl = DRIVER === "s3" ? s3 : local;

module.exports = {
  put: impl.put,
  // Exported for the regression test: the guard that broke every generated
  // document deserves one that pins the CONTRACT (binary in, Buffer out)
  // rather than one concrete class.
  toStorageBuffer,
  get: impl.get,
  delete: impl.delete,
  signedUrl: impl.signedUrl,
  stat: impl.stat,
  getRange: impl.getRange,
  multipart: impl.multipart,
  publicUrl,
  driver: DRIVER,
  resetCache,
  bucket,
  assertSafeKey,
};
