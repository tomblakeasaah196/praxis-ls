"use strict";
/**
 * Fault 28cd5916 (26/12/2026): the staff app's page, opened on an address that
 * belongs to no organisation, said its script would not load. The origin rule
 * refuses that script on purpose, so it is not a fault. On a real address a
 * missing script still is.
 */
const mockReport = jest.fn(async () => ({}));
jest.mock("../../src/shared/observability/error-reporter", () => ({ report: (...a) => mockReport(...a) }));
const mockResolve = jest.fn();
jest.mock("../../src/services/tenant/registry.service", () => ({ resolveByHost: (...a) => mockResolve(...a) }));

process.env.APP_BASE_DOMAIN = "praxis.example";
process.env.CORS_ORIGINS = "https://partner.example.org";

const express = require("express");
const request = require("supertest");
const app = express().use(require("../../src/routes/client-errors").router);

// Documentation addresses only (RFC 5737): never a real server's.
const NOBODY = "https://203.0.113.7/";
const boot = (url) => ({ kind: "boot", surface: "tenant-app", severity: "error", name: "BootScriptLoadError", message: "An app script failed to load: /assets/index-AAAAAAAA.js", route: "/", url });

async function filed(body) {
  mockReport.mockClear();
  await request(app).post("/client-errors").send(body).expect(204);
  await new Promise((r) => setTimeout(r, 40));
  return mockReport.mock.calls.length;
}

beforeEach(() => mockResolve.mockReset().mockResolvedValue(null));

describe("a page that did not start", () => {
  test("on an address that belongs to nobody is not a fault", async () => {
    expect(await filed(boot(NOBODY))).toBe(0);
    expect(mockResolve).toHaveBeenCalledWith("203.0.113.7");
    expect(await filed({ ...boot(NOBODY), name: "BootBlank", severity: "warning" })).toBe(0);
  });

  test("on one of our own addresses is a fault, and nobody is asked", async () => {
    expect(await filed(boot("https://acme.praxis.example/finance"))).toBe(1);
    expect(await filed(boot("https://partner.example.org/"))).toBe(1);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  test("on an organisation's own domain is a fault", async () => {
    mockResolve.mockResolvedValue({ slug: "acme", surface: "public" });
    expect(await filed(boot("https://www.acme.example.net/"))).toBe(1);
  });

  test("is a fault whenever nothing can be shown: the registry fails, or no address", async () => {
    mockResolve.mockRejectedValue(new Error("database away"));
    expect(await filed(boot(NOBODY))).toBe(1);
    expect(await filed(boot(undefined))).toBe(1);
    expect(await filed(boot("not an address"))).toBe(1);
  });

  test("any other report is filed as it arrives, with no question asked", async () => {
    expect(await filed({ ...boot(NOBODY), kind: "window", name: "TypeError", message: "x is undefined" })).toBe(1);
    expect(mockResolve).not.toHaveBeenCalled();
  });
});
