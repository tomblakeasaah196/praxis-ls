"use strict";
/**
 * The admin console sets the languages of a company's papers (LAN-01), and of
 * its website with its client portal (LAN-03).
 *
 *   · it is written in the company's own database, in LIVE, and in one go;
 *   · the families not sent are left alone;
 *   · who changed what, from what, is on record;
 *   · the connection is given back whatever happens, and a database that has
 *     not had the release says what to do.
 */
const mockTenant = { site: ["en", "fr"], rows: [], sql: [], fail: null, ended: 0 };
const mockPlatform = { sql: [] };
jest.mock("../../src/services/platform/migrator", () => ({
  tenantDbName: (slug) => `tenant_${slug}`,
  PLATFORM_DB: "platform",
  client: (name) => ({
    connect: async () => {},
    end: async () => { if (/^tenant_/.test(name)) mockTenant.ended += 1; },
    query: async (sql, params) => {
      if (!/^tenant_/.test(name)) {
        mockPlatform.sql.push({ sql, params });
        if (/FROM platform\.subdomain/.test(sql)) return { rows: [{ host: "Acme.example.test" }, { host: "www.acme.test" }] };
        return { rows: /FROM platform\.tenant/.test(sql) ? (params[0] === "acme" ? [{ tenant_id: "t-1" }] : []) : [] };
      }
      mockTenant.sql.push(sql);
      if (mockTenant.fail && mockTenant.fail.test(sql)) throw Object.assign(new Error("no"), { code: mockTenant.code });
      if (/INSERT INTO live\.paper_language/.test(sql)) {
        mockTenant.rows = [...mockTenant.rows.filter((r) => r.family !== params[0]), { family: params[0], languages: params[1], updated_at: "2027-01-01" }];
      }
      if (/INSERT INTO live\.site_switches/.test(sql)) mockTenant.site = params[0];
      if (/^SELECT allowed_languages/.test(sql)) return { rows: [{ allowed_languages: mockTenant.site }] };
      return { rows: /^SELECT/.test(sql) ? mockTenant.rows.map((r) => ({ ...r })) : [] };
    },
  }),
}));
jest.mock("../../src/services/platform/provisioning.service", () => ({}));
jest.mock("../../src/services/tenant/registry.service", () => ({ invalidateHost: jest.fn() }));
jest.mock("../../src/shared/http/public-head", () => ({ invalidateHost: jest.fn() }));

const service = require("../../src/services/platform/tenant-languages.service");
const { invalidateHost } = require("../../src/shared/http/public-head");

const papers = (out) => Object.fromEntries(out.papers.map((p) => [p.family, p.languages]));
const audits = () => mockPlatform.sql.filter((q) => /platform_audit/.test(q.sql));

beforeEach(() => {
  Object.assign(mockTenant, { site: ["en", "fr"], rows: [], sql: [], fail: null, code: null, ended: 0 });
  mockPlatform.sql = [];
  invalidateHost.mockClear();
});

test("a company nobody has set up is allowed both everywhere", async () => {
  expect(papers(await service.get("acme"))).toEqual({ OFFICIAL: ["en", "fr"], STAFF: ["en", "fr"], BUSINESS: ["en", "fr"], INTERNAL: ["en", "fr"] });
  expect(mockTenant.ended).toBe(1);
});

test("changes the families sent, leaves the rest, and records from what to what", async () => {
  mockTenant.rows = [{ family: "STAFF", languages: ["fr"], updated_at: "2026-12-01" }];
  const out = await service.set("acme", { papers: { BUSINESS: ["en"], INTERNAL: ["fr", "en"] } }, "actor-1");
  expect(papers(out)).toEqual({ OFFICIAL: ["en", "fr"], STAFF: ["fr"], BUSINESS: ["en"], INTERNAL: ["en", "fr"] });
  expect(mockTenant.sql.filter((s) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(s))).toEqual(["BEGIN", "COMMIT"]);
  expect(audits()[0].params).toEqual(["actor-1", "t-1", "tenant.languages_set", "acme", {
    papers: { BUSINESS: { from: ["en", "fr"], to: ["en"] }, INTERNAL: { from: ["en", "fr"], to: ["en", "fr"] } },
  }]);
});

test("the website and the portal have a choice of their own", async () => {
  expect((await service.get("acme")).website).toEqual({ languages: ["en", "fr"] });
  const out = await service.set("acme", { website: ["fr"] }, "actor-1");
  expect(out.website).toEqual({ languages: ["fr"] });
  expect(papers(out).BUSINESS).toEqual(["en", "fr"]);
  expect(mockTenant.sql.join("\n")).not.toContain("INSERT INTO live.paper_language");
  // Every address of the company forgets the pages it had ready in the old language.
  expect(invalidateHost.mock.calls).toEqual([["acme.example.test"], ["www.acme.test"]]);
  expect(audits()[0].params[4]).toEqual({ papers: {}, website: { from: ["en", "fr"], to: ["fr"] } });

  mockTenant.sql = [];
  await service.set("acme", { papers: { BUSINESS: ["en"] } }, "actor-1");
  expect(mockTenant.sql.join("\n")).not.toContain("INSERT INTO live.site_switches");
});

test("a failure halfway changes nothing, records nothing, and gives the connection back", async () => {
  mockTenant.fail = /INSERT/;
  await expect(service.set("acme", { papers: { BUSINESS: ["en"] } }, "actor-1")).rejects.toThrow("no");
  expect(mockTenant.sql).toContain("ROLLBACK");
  expect(audits()).toHaveLength(0);
  expect(mockTenant.ended).toBe(1);
});

test("a database without the table yet says what to do", async () => {
  mockTenant.fail = /paper_language/; mockTenant.code = "42P01";
  await expect(service.get("acme")).rejects.toMatchObject({ code: "NOT_MIGRATED", status: 409, message: expect.stringContaining("Run Migrations") });
  expect(mockTenant.ended).toBe(1);
});

test("a company that does not exist is not found, and no database is opened for it", async () => {
  await expect(service.get("nobody")).rejects.toMatchObject({ status: 404 });
  expect(mockTenant.sql).toHaveLength(0);
});
