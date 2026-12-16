"use strict";

/**
 * One website for Praxis AI too (D9, WP-01). The assistant holds one connection
 * in the session's environment, so in TEST its website reads and writes went to
 * the emptied sandbox copy while the screens showed the live site. The manifests
 * now run through `inLiveWebsite`, and the reads of the site's switches made
 * from TEST business records (a service type's web profile, an entity's Public
 * Story) read the live switches.
 */

const registry = require("../../src/services/tenant/registry.service");
const { inLiveWebsite, liveSiteSwitches } = require("../../src/modules/site/one-website");

/** A fake pooled client: records every query and the env it ran under. */
function fakeClient(env, { failOn = null } = {}) {
  const c = {
    path: env === "sandbox" ? "sandbox, public" : "live, public",
    log: [],
    async query(text) {
      const sql = String(text);
      c.log.push({ sql, env: c[registry.ENV] });
      if (failOn && sql.includes(failOn)) throw new Error("current transaction is aborted");
      if (/^SHOW search_path/.test(sql)) return { rows: [{ search_path: c.path }] };
      const set = sql.match(/^SET search_path = (.*)$/);
      if (set) c.path = set[1];
      return { rows: [] };
    },
  };
  c[registry.ENV] = env;
  c[registry.SCHEMA] = env;
  c[registry.TENANT_ID] = "t-1";
  return c;
}

beforeEach(() => {
  jest.spyOn(registry, "resolveById").mockResolvedValue({ tenant_id: "t-1", live_schema: "live" });
});
afterEach(() => jest.restoreAllMocks());

describe("inLiveWebsite", () => {
  it("runs a TEST connection's website work in the live schema, then puts the pin back", async () => {
    const c = fakeClient("sandbox");
    const seen = await inLiveWebsite(c, async (lc) => ({ env: lc[registry.ENV], path: lc.path }));
    expect(seen).toEqual({ env: "live", path: "live, public" });
    expect(c.path).toBe("sandbox, public");
    expect(c[registry.ENV]).toBe("sandbox");
    expect(c[registry.SCHEMA]).toBe("sandbox");
  });

  it("puts the pin back when the work throws", async () => {
    const c = fakeClient("sandbox");
    await expect(inLiveWebsite(c, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(c.path).toBe("sandbox, public");
    expect(c[registry.ENV]).toBe("sandbox");
  });

  it("keeps the original error when the restore cannot run in an aborted transaction", async () => {
    const c = fakeClient("sandbox", { failOn: "SET search_path = sandbox" });
    await expect(inLiveWebsite(c, async () => { throw new Error("the real one"); })).rejects.toThrow("the real one");
    expect(c[registry.ENV]).toBe("sandbox");
  });

  it("touches nothing on a LIVE connection", async () => {
    const c = fakeClient("live");
    await inLiveWebsite(c, async () => null);
    expect(c.log).toEqual([]);
  });

  it("refuses a live schema name it would not put into SQL", async () => {
    registry.resolveById.mockResolvedValue({ live_schema: "live; DROP TABLE x" });
    await expect(inLiveWebsite(fakeClient("sandbox"), async () => null)).rejects.toThrow(/Unsafe/);
  });
});

describe("liveSiteSwitches", () => {
  it("reads the live table by name from TEST, without moving the search_path", async () => {
    const c = fakeClient("sandbox");
    await liveSiteSwitches(c);
    expect(c.log.map((q) => q.sql)).toEqual(["SELECT * FROM live.site_switches LIMIT 1"]);
    expect(c.path).toBe("sandbox, public");
  });

  it("reads the plain table on LIVE", async () => {
    const c = fakeClient("live");
    await liveSiteSwitches(c);
    expect(c.log.map((q) => q.sql)).toEqual(["SELECT * FROM site_switches LIMIT 1"]);
  });

  it("is what service_type_web and the entity Public Story read", () => {
    const fs = require("fs");
    const path = require("path");
    const root = path.resolve(__dirname, "../..");
    const stw = fs.readFileSync(path.join(root, "src/modules/operations/service_type_web/service_type_web.service.js"), "utf8");
    expect(stw).not.toMatch(/siteSwitches\.load\(/);
    expect((stw.match(/liveSiteSwitches\(client\)/g) || []).length).toBe(3);
    const ss = fs.readFileSync(path.join(root, "src/modules/site/site_settings/site_settings.service.js"), "utf8");
    const story = ss.slice(ss.indexOf("async function getEntityStory"), ss.indexOf("function assertStoryLanguage"));
    expect(story).toMatch(/liveSiteSwitches\(client\)/);
    const update = ss.slice(ss.indexOf("async function updateEntityStory"));
    expect(update.slice(0, 400)).toMatch(/liveSiteSwitches\(client\)/);
  });
});

describe("the website AI manifests run on the live site", () => {
  const cases = [
    ["site_settings", "../../src/modules/site/site_settings/site_settings.ai", "../../src/modules/site/site_settings/site_settings.service", {
      get_site_ai_profile: "getAiProfile",
      update_site_ai_profile: "updateAiProfile",
    }],
    ["insight", "../../src/modules/content/insight/insight.ai", "../../src/modules/content/insight/insight.service", {
      list_insight_articles: "list",
      get_insight_article: "get",
      create_insight_draft: "create",
    }],
  ];

  for (const [name, manifestPath, servicePath, map] of cases) {
    it(`${name}: every read and write sees the live schema from a TEST connection`, async () => {
      const manifest = require(manifestPath);
      const service = require(servicePath);
      const entries = [...manifest.reads, ...(manifest.writes || [])];
      expect(entries.map((e) => e.key).sort()).toEqual(Object.keys(map).sort());
      for (const entry of entries) {
        const c = fakeClient("sandbox");
        let envAtCall = null;
        jest.spyOn(service, map[entry.key]).mockImplementation(async (lc) => {
          envAtCall = [lc[registry.ENV], lc.path];
          return {};
        });
        await entry.service(c, { id: "x" }, { user_id: "u-1" });
        expect([entry.key, envAtCall]).toEqual([entry.key, ["live", "live, public"]]);
        expect([entry.key, c.path]).toEqual([entry.key, "sandbox, public"]);
      }
    });
  }
});
