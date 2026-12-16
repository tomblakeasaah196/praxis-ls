"use strict";

/**
 * Copying a backup file into the locked bucket (16/12/2026).
 *
 * The bucket's lock rules refuse to overwrite a key and refuse to cancel an
 * unfinished upload. On 09/12 and 16/12 a piece of an upload failed, the upload
 * library tried to cancel, the lock refused, and "The object is locked by the
 * bucket policy" was all anyone saw. These tests hold the copy to three rules:
 * ask the bucket before sending, retry a failed upload, and accept a copy that
 * is already there only when it is provably ours.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");

jest.mock("../../src/services/platform/db", () => ({ query: jest.fn(), opsQuery: jest.fn() }));
jest.mock("../../src/services/platform/backup-storage.service", () => ({
  localFile: jest.fn(),
  localRoot: jest.fn(),
  cloud: {
    configured: jest.fn(),
    head: jest.fn(),
    putStream: jest.fn(),
    openStream: jest.fn(),
  },
}));

const db = require("../../src/services/platform/db");
const store = require("../../src/services/platform/backup-storage.service");
const sets = require("../../src/services/platform/backup-set.service");

const { copyFileToCloud, cloudRetry, recopyCloudStranded } = sets._internal;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-cloud-copy-"));
const BYTES = crypto.randomBytes(200_000);
const SHA = crypto.createHash("sha256").update(BYTES).digest("hex");
const FILE = path.join(TMP, "smartls.dump.age");
fs.writeFileSync(FILE, BYTES);

const KEY = "sets/daily/20261216T0100Z/tenants/smartls.dump.age";
const ours = { path: KEY, sha256: SHA, bytes: BYTES.length };

/** What the real driver does with the stream: read it all, report size and hash. */
async function landed(readable) {
  const parts = [];
  for await (const c of readable) parts.push(c);
  const buf = Buffer.concat(parts);
  return { bytes: buf.length, checksum: crypto.createHash("sha256").update(buf).digest("hex") };
}

beforeAll(() => {
  cloudRetry.delayMs = 1;
});
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));
beforeEach(() => {
  jest.resetAllMocks();
  store.localFile.mockResolvedValue(FILE);
});

describe("a file the bucket does not have yet", () => {
  test("is uploaded once, with its fingerprint on the object", async () => {
    store.cloud.head.mockResolvedValue(null);
    store.cloud.putStream.mockImplementation((src) => landed(src));

    await expect(copyFileToCloud(ours)).resolves.toBe(BYTES.length);
    expect(store.cloud.putStream).toHaveBeenCalledTimes(1);
    expect(store.cloud.putStream.mock.calls[0][1]).toBe(KEY);
    expect(store.cloud.putStream.mock.calls[0][2]).toEqual({ sha256: SHA });
  });

  test("a failed upload is tried again, and the real error is kept when all fail", async () => {
    store.cloud.head.mockResolvedValue(null);
    store.cloud.putStream.mockRejectedValue(new Error("socket hang up"));

    await expect(copyFileToCloud(ours)).rejects.toThrow("socket hang up");
    expect(store.cloud.putStream).toHaveBeenCalledTimes(3);
  });

  test("an attempt that landed though its answer was lost counts, without a second upload", async () => {
    // The first call to head (before sending) says absent; the one after the
    // failure finds our object, put there by the attempt that "failed".
    store.cloud.head.mockResolvedValueOnce(null).mockResolvedValueOnce({ bytes: BYTES.length, sha256: SHA });
    store.cloud.putStream.mockRejectedValue(new Error("Request timed out"));

    await expect(copyFileToCloud(ours)).resolves.toBe(BYTES.length);
    expect(store.cloud.putStream).toHaveBeenCalledTimes(1);
  });

  test("a bucket that cannot be asked is not read as empty", async () => {
    store.cloud.head.mockRejectedValue(new Error("no route to host"));

    await expect(copyFileToCloud(ours)).rejects.toThrow("no route to host");
    expect(store.cloud.putStream).not.toHaveBeenCalled();
  });
});

describe("a file the bucket already holds under our name", () => {
  test("counts when its fingerprint is ours, and nothing is sent", async () => {
    store.cloud.head.mockResolvedValue({ bytes: BYTES.length, sha256: SHA });

    await expect(copyFileToCloud(ours)).resolves.toBe(BYTES.length);
    expect(store.cloud.putStream).not.toHaveBeenCalled();
  });

  test("with no fingerprint on it, it is read back and hashed", async () => {
    store.cloud.head.mockResolvedValue({ bytes: BYTES.length, sha256: null });
    store.cloud.openStream.mockResolvedValue(Readable.from([BYTES]));

    await expect(copyFileToCloud(ours)).resolves.toBe(BYTES.length);
    expect(store.cloud.openStream).toHaveBeenCalledWith(KEY);
  });

  test("of a different size, it is raised, never accepted", async () => {
    store.cloud.head.mockResolvedValue({ bytes: 123, sha256: null });

    await expect(copyFileToCloud(ours)).rejects.toThrow(/different file under this name \(123 bytes/);
    expect(store.cloud.putStream).not.toHaveBeenCalled();
  });

  test("of the same size but other contents, it is raised, never accepted", async () => {
    const other = Buffer.alloc(BYTES.length, 7);
    store.cloud.head.mockResolvedValue({ bytes: BYTES.length, sha256: null });
    store.cloud.openStream.mockResolvedValue(Readable.from([other]));

    await expect(copyFileToCloud(ours)).rejects.toThrow(/same size, different contents/);
  });

  test("a document chunk with no recorded hash is compared with the file on disk", async () => {
    store.cloud.head.mockResolvedValue({ bytes: BYTES.length, sha256: SHA });

    await expect(copyFileToCloud({ path: "documents/docs-x.tar.age", sha256: null, bytes: null })).resolves.toBe(
      BYTES.length,
    );
  });
});

describe("a document chunk the cloud never received", () => {
  test("its documents are copied again and the refusal stops counting as lost", async () => {
    store.cloud.configured.mockResolvedValue(true);
    db.opsQuery
      .mockResolvedValueOnce({ rows: [{ chunk_id: "docs-20261209T0100Z" }] })
      .mockResolvedValueOnce({ rowCount: 46 })
      .mockResolvedValueOnce({ rowCount: 1 });

    await expect(recopyCloudStranded()).resolves.toEqual({ chunks: ["docs-20261209T0100Z"], documents: 46 });

    const [select] = db.opsQuery.mock.calls[0];
    expect(select).toMatch(/removed_local_at IS NOT NULL/);
    expect(select).toMatch(/place = 'cloud' AND c\.status = 'FAILED'/);
    expect(db.opsQuery.mock.calls[1]).toEqual([
      "DELETE FROM platform.backup_document WHERE chunk_id = $1",
      ["docs-20261209T0100Z"],
    ]);
    expect(db.opsQuery.mock.calls[2][0]).toMatch(/DELETE FROM platform\.backup_copy WHERE item_id = \$1 AND place = 'cloud' AND status = 'FAILED'/);
  });

  test("nothing happens without a bucket", async () => {
    store.cloud.configured.mockResolvedValue(false);
    await expect(recopyCloudStranded()).resolves.toEqual({ chunks: [], documents: 0 });
    expect(db.opsQuery).not.toHaveBeenCalled();
  });
});

describe("this server lets go of a backup only once the cloud has it", () => {
  test("with a bucket set up, a chunk the ops server alone holds stays for a week", async () => {
    store.cloud.configured.mockResolvedValue(true);
    store.localRoot.mockResolvedValue(TMP);
    db.opsQuery.mockResolvedValue({ rows: [] });

    await sets.pruneLocal({ now: new Date("2026-12-16T07:00:00Z") });

    const sqls = db.opsQuery.mock.calls.map((c) => c[0]);
    const setSql = sqls.find((q) => /FROM platform\.backup_set s/.test(q));
    const chunkSql = sqls.find((q) => /FROM platform\.backup_document_chunk d/.test(q));
    expect(setSql).toMatch(/c\.place IN \('cloud'\)/);
    expect(chunkSql).toMatch(/c\.place IN \('cloud'\)/);
    expect(chunkSql).toMatch(/created_at < now\(\) - interval '7 days'/);
  });

  test("without a bucket, the ops server's copy is enough, as before", async () => {
    store.cloud.configured.mockResolvedValue(false);
    store.localRoot.mockResolvedValue(TMP);
    db.opsQuery.mockResolvedValue({ rows: [] });

    await sets.pruneLocal({ now: new Date("2026-12-16T07:00:00Z") });

    const setSql = db.opsQuery.mock.calls.map((c) => c[0]).find((q) => /FROM platform\.backup_set s/.test(q));
    expect(setSql).toMatch(/c\.place IN \('ops','cloud'\)/);
  });
});
