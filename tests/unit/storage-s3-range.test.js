"use strict";
/**
 * The S3 driver's ranged read and multipart upload (Help Center PR 2, doc/HELP_CENTER.md §7.3), with
 * the SDK stood in: what matters is the request each one sends, which is what R2 answers.
 */
const mockSent = [];
jest.mock("@aws-sdk/client-s3", () => {
  const cmd = (name) => class { constructor(input) { this.name = name; this.input = input; } };
  return {
    S3Client: class {
      async send(c) {
        mockSent.push(c);
        if (c.name === "GetObject") return { Body: Buffer.from("range-bytes") };
        if (c.name === "CreateMultipartUpload") return { UploadId: "up-1" };
        if (c.name === "UploadPart") return { ETag: `"etag-${c.input.PartNumber}"` };
        if (c.name === "HeadObject") return { ContentLength: 11, ETag: '"x"' };
        if (c.name === "AbortMultipartUpload") {
          const e = new Error("gone");
          e.name = "NoSuchUpload";
          throw e;
        }
        return {};
      }
    },
    GetObjectCommand: cmd("GetObject"),
    HeadObjectCommand: cmd("HeadObject"),
    CreateMultipartUploadCommand: cmd("CreateMultipartUpload"),
    UploadPartCommand: cmd("UploadPart"),
    CompleteMultipartUploadCommand: cmd("CompleteMultipartUpload"),
    AbortMultipartUploadCommand: cmd("AbortMultipartUpload"),
  };
});

let storage;
beforeAll(() => {
  process.env.STORAGE_DRIVER = "s3";
  process.env.S3_BUCKET = "praxis-test";
  jest.isolateModules(() => {
    storage = require("../../src/services/storage.service");
  });
});
afterAll(() => {
  delete process.env.STORAGE_DRIVER;
  delete process.env.S3_BUCKET;
});
beforeEach(() => (mockSent.length = 0));

describe("the S3 driver, for help videos", () => {
  it("is the S3 driver", () => expect(storage.driver).toBe("s3"));

  it("asks for exactly the range, inclusive, as an HTTP Range", async () => {
    const body = await storage.getRange("help-videos/a/r/a.mp4", 100, 199);
    expect(body.toString()).toBe("range-bytes");
    expect(mockSent[0].input).toMatchObject({ Bucket: "praxis-test", Key: "help-videos/a/r/a.mp4", Range: "bytes=100-199" });
  });

  it("uploads in parts and completes them in their order", async () => {
    const id = await storage.multipart.create("help-videos/a/r/a.mp4", "video/mp4");
    expect(id).toBe("up-1");
    const p2 = await storage.multipart.putPart("help-videos/a/r/a.mp4", id, 2, Buffer.from("b"));
    const p1 = await storage.multipart.putPart("help-videos/a/r/a.mp4", id, 1, Buffer.from("a"));
    const out = await storage.multipart.complete("help-videos/a/r/a.mp4", id, [{ n: 2, etag: p2.etag }, { n: 1, etag: p1.etag }]);
    expect(out).toEqual({ size: 11 });
    const complete = mockSent.find((c) => c.name === "CompleteMultipartUpload");
    expect(complete.input.MultipartUpload.Parts).toEqual([{ PartNumber: 1, ETag: '"etag-1"' }, { PartNumber: 2, ETag: '"etag-2"' }]);
  });

  it("refuses a traversal and treats an upload already gone as aborted", async () => {
    await expect(storage.getRange("../x", 0, 1)).rejects.toMatchObject({ code: "BAD_STORAGE_KEY" });
    await expect(storage.multipart.putPart("a/b", "up-1", 0, Buffer.from("x"))).rejects.toMatchObject({ code: "BAD_STORAGE_PART" });
    await expect(storage.multipart.abort("a/b", "up-1")).resolves.toBeUndefined();
  });
});
