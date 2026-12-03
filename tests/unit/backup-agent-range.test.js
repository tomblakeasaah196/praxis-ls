/**
 * The main server's backup file endpoint passes Range on to R2
 * (3 Dec 2026: a 2 GB chunk streamed from R2 was cut off at 96%, and without
 * Range every retry would have started from zero).
 */
"use strict";

const { Readable } = require("stream");

jest.mock("../../src/services/platform/backup-agent.service", () => ({
  authenticate: jest.fn(async () => ({ ok: true })),
  resolveFile: jest.fn(async () => ({ cloud: "documents/docs-20261203T1602Z.tar.age" })),
  catalogue: jest.fn(),
  recordReport: jest.fn(),
}));
jest.mock("../../src/services/platform/backup-storage.service", () => ({
  cloud: { openForDownload: jest.fn() },
}));

const express = require("express");
const request = require("supertest");
const store = require("../../src/services/platform/backup-storage.service");

function app() {
  const a = express();
  a.use("/api/platform/backup-agent", require("../../src/modules/platform/ops/backup-agent.routes"));
  return a;
}

beforeEach(() => jest.clearAllMocks());

test("a Range request is passed to R2 and answered 206 with Content-Range", async () => {
  store.cloud.openForDownload.mockResolvedValue({
    body: Readable.from([Buffer.from("tail")]),
    contentLength: 4,
    contentRange: "bytes 96-99/100",
    totalSize: 100,
  });
  const res = await request(app())
    .get("/api/platform/backup-agent/file")
    .query({ path: "documents/docs-20261203T1602Z.tar.age" })
    .set("Authorization", "Bearer t")
    .set("Range", "bytes=96-")
    .expect(206);
  expect(store.cloud.openForDownload).toHaveBeenCalledWith("documents/docs-20261203T1602Z.tar.age", "bytes=96-");
  expect(res.headers["content-range"]).toBe("bytes 96-99/100");
  expect(res.headers["content-length"]).toBe("4");
  expect(res.headers["x-accel-buffering"]).toBe("no");
});

test("no Range, or a Range it does not understand, gets the whole file (200)", async () => {
  store.cloud.openForDownload.mockResolvedValue({
    body: Readable.from([Buffer.from("whole")]),
    contentLength: 5,
    contentRange: null,
    totalSize: 5,
  });
  await request(app())
    .get("/api/platform/backup-agent/file")
    .query({ path: "documents/docs-20261203T1602Z.tar.age" })
    .set("Authorization", "Bearer t")
    .set("Range", "bytes=0-10,20-30")
    .expect(200);
  expect(store.cloud.openForDownload).toHaveBeenCalledWith("documents/docs-20261203T1602Z.tar.age", null);
});

test("a range past the end is a 416, so the agent starts again", async () => {
  const err = Object.assign(new Error("InvalidRange"), { name: "InvalidRange" });
  store.cloud.openForDownload.mockRejectedValue(err);
  await request(app())
    .get("/api/platform/backup-agent/file")
    .query({ path: "documents/docs-20261203T1602Z.tar.age" })
    .set("Authorization", "Bearer t")
    .set("Range", "bytes=999-")
    .expect(416);
});
