/**
 * `/media` under the s3 driver sends the bytes from this origin, never a 302.
 *
 * The redirect to a presigned bucket URL is what broke a changed avatar on
 * every device after the R2 switch (7 Dec 2026): the service worker answers
 * same-origin images and may not follow a hop to the bucket. These tests pin
 * the delivery half of the route (src/shared/http/media-delivery.js); the gate
 * half is media-guard.test.js.
 */
"use strict";

const express = require("express");
const request = require("supertest");
const { sendStoredMedia, keyFromMediaPath } = require("../../src/shared/http/media-delivery");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function appWith(storage, logger) {
  const app = express();
  const serve = sendStoredMedia(storage, logger);
  app.use("/media", (req, res, next) => serve(req, res).catch(next));
  return app;
}

describe("media delivery (s3 driver)", () => {
  test("a stored avatar is sent as image bytes with a 200, not redirected", async () => {
    const get = jest.fn(async () => PNG);
    const res = await request(appWith({ get })).get("/media/tenant_smart/avatars/u1_ab12cd34ef.png");

    expect(res.status).toBe(200);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["cache-control"]).toBe("public, max-age=3600");
    expect(Buffer.compare(res.body, PNG)).toBe(0);
    expect(get).toHaveBeenCalledWith("tenant_smart/avatars/u1_ab12cd34ef.png");
  });

  test("the content type follows the extension, webp included", async () => {
    const res = await request(appWith({ get: async () => PNG })).get("/media/tenant_smart/avatars/u1_ab.webp");
    expect(res.headers["content-type"]).toBe("image/webp");
  });

  test("a repeat request with the ETag costs a 304 and no body", async () => {
    const app = appWith({ get: async () => PNG });
    const first = await request(app).get("/media/tenant_smart/branding/logo_1.png");
    const again = await request(app)
      .get("/media/tenant_smart/branding/logo_1.png")
      .set("If-None-Match", first.headers.etag);
    expect(again.status).toBe(304);
  });

  test("a missing object is a quiet 404", async () => {
    const logger = { warn: jest.fn() };
    const err = Object.assign(new Error("gone"), { name: "NoSuchKey" });
    const res = await request(appWith({ get: async () => { throw err; } }, logger))
      .get("/media/tenant_smart/avatars/u1_gone.png");
    expect(res.status).toBe(404);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test("a bucket fault is counted and answered with the calm SERVICE_PAUSED, not a 404 (audit 08/12)", async () => {
    const health = require("../../src/services/platform/service-health.service");
    const failure = jest.spyOn(health, "failure").mockResolvedValue({ kind: "provider" });
    const logger = { warn: jest.fn() };
    const res = await request(appWith({ get: async () => { throw new Error("socket hang up"); } }, logger))
      .get("/media/tenant_smart/avatars/u1_x.png");
    expect(res.status).toBe(424);
    expect(res.headers["retry-after"]).toBe("900");
    expect(res.body.error).toEqual({
      code: "SERVICE_PAUSED",
      message: "Temporarily unavailable, we're on it.",
      details: { service: "storage", retryable: true, retry_after_s: 900 },
    });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledWith("storage", expect.any(Error), { what: "media-read" });
    failure.mockRestore();
  });

  test("an empty object is a 404, not an empty 200 the <img> would draw as broken", async () => {
    const res = await request(appWith({ get: async () => Buffer.alloc(0) })).get("/media/tenant_smart/avatars/u1_e.png");
    expect(res.status).toBe(404);
  });

  test("malformed percent-encoding is refused, not guessed at", () => {
    expect(keyFromMediaPath("/tenant_smart/avatars/%E0%A4%A.png")).toBeNull();
    expect(keyFromMediaPath("/tenant_smart/avatars/a%20b.png")).toBe("tenant_smart/avatars/a b.png");
  });
});

describe("server.js wiring", () => {
  const fs = require("fs");
  const path = require("path");
  const server = fs.readFileSync(path.join(__dirname, "../../src/server.js"), "utf8");

  test("/media never answers a public key with a redirect to the bucket", () => {
    // The redirect is the defect. A future "keep bytes off Node" change must
    // first make the service worker able to follow it (sw.js's connect-src).
    const mount = server.slice(server.indexOf('app.use("/media"'));
    const body = mount.slice(0, mount.indexOf("\n  }\n"));
    expect(body).not.toMatch(/res\.redirect/);
    expect(body).not.toMatch(/signedUrl/);
    expect(body).toMatch(/serveStoredMedia\(req, res\)/);
  });
});
