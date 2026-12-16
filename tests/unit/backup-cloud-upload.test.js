"use strict";

/**
 * The bucket upload itself (16/12/2026): a failed piece must not make the
 * upload library try to cancel, because the bucket's lock refuses the cancel
 * and that refusal then hides the real error. And the object carries its
 * sha256, so a later run can recognise it from a HEAD alone.
 */

const { Readable } = require("stream");

const mockUploads = [];
jest.mock("@aws-sdk/lib-storage", () => ({
  Upload: jest.fn().mockImplementation((opts) => {
    mockUploads.push(opts);
    return {
      done: async () => {
        // Drain, so the counter sees the bytes.
        await new Promise((resolve) => opts.params.Body.on("end", resolve).resume());
      },
    };
  }),
}));

const mockSent = [];
jest.mock("@aws-sdk/client-s3", () => {
  class Cmd {
    constructor(input) {
      this.input = input;
      this.kind = this.constructor.name;
    }
  }
  class HeadObjectCommand extends Cmd {}
  return {
    HeadObjectCommand,
    S3Client: jest.fn().mockImplementation(() => ({
      send: jest.fn(async (cmd) => {
        mockSent.push(cmd);
        if (cmd.input.Key === "missing/key.age") {
          throw Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
        }
        if (cmd.input.Key === "unreachable/key.age") throw new Error("connect ETIMEDOUT");
        return { ContentLength: 5, LastModified: new Date(0), Metadata: { sha256: "abc" } };
      }),
    })),
  };
});

jest.mock("../../src/services/platform/runtime-config.service", () => ({
  backupStorage: jest.fn(async () => ({
    driver: "local",
    localPath: require("os").tmpdir(),
    s3: { bucket: "b", endpoint: "https://r2.example.test", region: "auto", accessKey: "a", secretKey: "s", forcePathStyle: true },
  })),
}));

const store = require("../../src/services/platform/backup-storage.service");

beforeEach(() => {
  mockUploads.length = 0;
  mockSent.length = 0;
});

test("a failed piece leaves the upload for the bucket's own clean-up rather than cancelling into the lock", async () => {
  await store.cloud.putStream(Readable.from([Buffer.from("hello")]), "sets/daily/x/a.age", { sha256: "abc" });
  expect(mockUploads).toHaveLength(1);
  expect(mockUploads[0].leavePartsOnError).toBe(true);
  expect(mockUploads[0].params.Metadata).toEqual({ sha256: "abc" });
});

test("no fingerprint given, no metadata sent", async () => {
  await store.cloud.putStream(Readable.from([Buffer.from("hello")]), "sets/daily/x/b.age");
  expect(mockUploads[0].params.Metadata).toBeUndefined();
});

test("head reads the fingerprint, says null only for a missing key, and throws when it cannot ask", async () => {
  await expect(store.cloud.head("sets/daily/x/a.age")).resolves.toEqual({
    bytes: 5,
    modified: new Date(0),
    sha256: "abc",
  });
  await expect(store.cloud.head("missing/key.age")).resolves.toBeNull();
  await expect(store.cloud.head("unreachable/key.age")).rejects.toThrow("ETIMEDOUT");
});
