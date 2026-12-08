"use strict";
/**
 * Audit of 08/12/2026:
 *
 *   Q8  The platform's own hosts served the staff app, which then asked for
 *       branding with no tenant and got 400 WRONG_HOST. Now the apex shows a
 *       small static page, www redirects to it, api.* serves only /api, and
 *       /api keeps working on every host.
 *   Gap 3  The global rate limiter ran before the host resolver, so its key was
 *       always the IP: an office behind one address shared 600 requests a
 *       minute. It is now keyed per signed-in person, and never limits the
 *       health checks or session refresh.
 */
const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const { config } = require("../../src/config/env");
const { platformHostGate } = require("../../src/shared/http/platform-host");
const { apiKey, apiLimiter } = require("../../src/shared/http/rate-limit");

const BASE = "praxisls.com";

function app() {
  const a = express();
  a.use(platformHostGate({ baseDomain: BASE, consoleHost: `admin.${BASE}` }));
  a.get("/api/health/monitor", (_req, res) => res.json({ ok: true }));
  a.get("/api/mail/oauth/google/callback", (_req, res) => res.json({ ok: "oauth" }));
  a.post("/api/auth/passkey/options", (_req, res) => res.json({ ok: "passkey" }));
  a.get("/.well-known/assetlinks.json", (_req, res) => res.json([]));
  // Whatever served the staff app before.
  a.get("*", (_req, res) => res.send("STAFF APP"));
  return a;
}

describe("the platform's own hosts", () => {
  test("the apex shows the static page, in English and French, with no app and no dash", async () => {
    const r = await request(app()).get("/").set("Host", BASE);
    expect(r.status).toBe(200);
    expect(r.text).toContain("Sign in at your company's own Praxis address.");
    expect(r.text).toContain('lang="fr"');
    expect(r.text).not.toMatch(/<script/i);
    expect(r.text).not.toMatch(/—|–|--/);
    expect(r.headers["content-security-policy"]).toMatch(/default-src 'none'/);
  });

  test("an app path on the apex comes back to the page", async () => {
    const r = await request(app()).get("/login").set("Host", BASE);
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe("/");
  });

  test("www redirects to the apex, path kept", async () => {
    const r = await request(app()).get("/login?x=1").set("Host", `www.${BASE}`);
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe(`https://${BASE}/login?x=1`);
  });

  test("api.* serves only /api", async () => {
    expect((await request(app()).get("/").set("Host", `api.${BASE}`)).status).toBe(404);
    expect((await request(app()).get("/api/health/monitor").set("Host", `api.${BASE}`)).status).toBe(200);
  });

  test.each([
    [BASE, "/api/health/monitor"],
    [BASE, "/api/mail/oauth/google/callback"],
    [`www.${BASE}`, "/api/health/monitor"],
    [`main-server.${BASE}`, "/api/health/monitor"],
    [`smartls.${BASE}`, "/api/health/monitor"],
    ["smartlsgroup.com", "/api/health/monitor"],
    [BASE, "/.well-known/assetlinks.json"],
  ])("%s%s keeps answering as before", async (host, path) => {
    const r = await request(app()).get(path).set("Host", host);
    expect(r.status).toBe(200);
  });

  test("passkeys on the apex still reach the API", async () => {
    const r = await request(app()).post("/api/auth/passkey/options").set("Host", BASE);
    expect(r.body).toEqual({ ok: "passkey" });
  });

  test.each([`smartls.${BASE}`, "smartlsgroup.com", `admin.${BASE}`, `main-server.${BASE}`])(
    "%s is unchanged",
    async (host) => {
      const r = await request(app()).get("/login").set("Host", host);
      expect(r.text).toBe("STAFF APP");
    },
  );
});

describe("the global rate limit", () => {
  const token = (sub, typ = "access") => jwt.sign({ sub, typ }, config.JWT_ACCESS_SECRET, { expiresIn: 60 });
  const req = (auth, host = `smartls.${BASE}`, ip = "41.202.1.1") => ({
    headers: { host, ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    ip,
  });

  test("two colleagues behind one office address are counted apart", () => {
    expect(apiKey(req(token("u-1")))).not.toBe(apiKey(req(token("u-2"))));
    expect(apiKey(req(token("u-1")))).toBe(`user:smartls.${BASE}:u-1`);
  });

  test("an anonymous, expired or non-access token is counted by address", () => {
    expect(apiKey(req(null))).toBe("ip:41.202.1.1");
    expect(apiKey(req("not-a-token"))).toBe("ip:41.202.1.1");
    expect(apiKey(req(token("u-1", "refresh")))).toBe("ip:41.202.1.1");
  });

  test("health checks and session refresh are never limited", async () => {
    const a = express();
    let hits = 0;
    a.use("/api", (_r, _res, next) => {
      hits += 1;
      next();
    });
    a.use("/api", apiLimiter);
    a.get("/api/health/ready", (_q, r) => r.json({}));
    a.post("/api/tenant/auth/refresh", (_q, r) => r.json({}));
    const max = apiLimiter.praxisRateLimitMax;
    for (let i = 0; i < max + 2; i += 1) {
      const r = await request(a).get("/api/health/ready");
      expect(r.status).toBe(200);
    }
    const r = await request(a).post("/api/tenant/auth/refresh");
    expect(r.status).toBe(200);
    expect(hits).toBe(max + 3);
  }, 60000);
});
