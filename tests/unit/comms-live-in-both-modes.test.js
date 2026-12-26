"use strict";

/**
 * Chat, Calls and Mail are the same, real ones in LIVE and in TEST.
 *
 * Owner decision, 08/12/2026 (src/modules/smartcomm/smartcomm.env.js): people
 * talking are real people talking, so a colleague's message must not vanish
 * because somebody switched to TEST. TEST changes business records only.
 *
 * What it replaced: a person in TEST asked the sandbox schema for a channel
 * that lived only in live, was refused, and asked again every 8 seconds. The
 * audit counted 1,091 refused requests in two days.
 *
 * Each block below pins one door that decision has to hold shut.
 */

const fs = require("fs");
const path = require("path");

const CONN_ENV = Symbol.for("praxis.conn.env");
const CONN_SCHEMA = Symbol.for("praxis.conn.schema");

/** A connection the request pointed at TEST, recording what it was asked. */
function sandboxClient(answer = () => ({ rows: [], rowCount: 0 })) {
  const seen = [];
  const client = {
    seen,
    [CONN_ENV]: "sandbox",
    [CONN_SCHEMA]: "sandbox",
    async query(text, params) {
      seen.push({ text, params, schema: client[CONN_SCHEMA] });
      return answer(text, params);
    },
  };
  return client;
}
function liveClient(answer = () => ({ rows: [], rowCount: 0 })) {
  const c = sandboxClient(answer);
  c[CONN_ENV] = "live";
  c[CONN_SCHEMA] = "live";
  return c;
}

const env = require("../../src/modules/smartcomm/smartcomm.env");

describe("onLive: an environment client is moved to live for comms work, then put back", () => {
  it("points a TEST connection at live for the work and restores it after", async () => {
    const c = sandboxClient();
    let during;
    await env.onLive(c, async (lc) => {
      during = { env: lc[CONN_ENV], schema: lc[CONN_SCHEMA] };
      await lc.query("SELECT 1");
    });
    expect(during).toEqual({ env: "live", schema: "live" });
    expect(c.seen.map((q) => q.text)).toEqual([
      "SET search_path = live, public",
      "SELECT 1",
      "SET search_path = sandbox, public",
    ]);
    expect(c[CONN_ENV]).toBe("sandbox");
    expect(c[CONN_SCHEMA]).toBe("sandbox");
  });

  it("restores TEST even when the work fails, so the rest of the request is not silently on live", async () => {
    const c = sandboxClient();
    await expect(env.onLive(c, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(c.seen.at(-1).text).toBe("SET search_path = sandbox, public");
    expect(c[CONN_ENV]).toBe("sandbox");
  });

  it("leaves a live connection exactly as it is", async () => {
    const c = liveClient();
    await env.onLive(c, async () => {});
    expect(c.seen).toEqual([]);
  });

  it("refuses to restore a schema name it could not safely put in SQL", async () => {
    const c = sandboxClient();
    c[CONN_SCHEMA] = "sandbox; DROP SCHEMA live";
    await expect(env.onLive(c, async () => {})).rejects.toThrow(/invalid schema name/);
    expect(c.seen).toEqual([]);
  });
});

describe("nothing done in TEST is posted into the real chat", () => {
  const service = require("../../src/modules/smartcomm/smartcomm.service");

  it.each([
    ["createChannel", () => service.createChannel(sandboxClient(), { data: { name: "Practice" }, actor: { user_id: "u1" } })],
    ["postMessage", () => service.postMessage(sandboxClient(), { groupId: "g1", body: "hi", actor: { user_id: "u1" } })],
    ["writeMessage", () => service.writeMessage(sandboxClient(), { groupId: "g1", body: "hi", actor: { user_id: "u1" } })],
  ])("%s on a TEST connection is refused out loud, before any row is written", async (_name, call) => {
    await expect(call()).rejects.toMatchObject({ code: "COMMS_LIVE_ONLY", status: 409 });
  });

  it("the refusal says so in one plain sentence, naming the mode as the badge does", () => {
    try {
      env.assertNotSandbox(sandboxClient());
      throw new Error("expected a refusal");
    } catch (e) {
      expect(e.message).toContain("TEST");
      expect(e.message).not.toMatch(/[–—]|--/);
    }
  });

  it("a TEST dossier statement is not sent to chat, and nothing is rendered first", async () => {
    const statement = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.statement");
    const c = sandboxClient();
    await expect(statement.sendStatement(c, { dossierId: "d1", actor: { user_id: "u1" } }))
      .rejects.toMatchObject({ code: "COMMS_LIVE_ONLY" });
    expect(c.seen).toEqual([]);
  });

  it("a task blockage raised in TEST checks the mode before it posts to chat", () => {
    // The blockage path is a long transaction; what matters is that the chat
    // loops are guarded by the mode and the response tells the screen so.
    const src = fs.readFileSync(path.join(__dirname, "../../src/modules/dashboard/workspace/tasks.service.js"), "utf8");
    expect(src).toMatch(/const chatInTest = isSandboxClient\(client\)/);
    expect(src).toMatch(/for \(const userId of chatInTest \? \[\] : targets\)/);
    expect(src).toMatch(/for \(const groupId of chatInTest \? \[\] : body\.channel_ids \|\| \[\]\)/);
    expect(src).toMatch(/chat_posted: !chatInTest/);
  });
});

describe("the HTTP handlers: chat on live, setup on the mode on screen", () => {
  const service = require("../../src/modules/smartcomm/smartcomm.service");
  const cfg = require("../../src/modules/smartcomm/smartcomm.config.service");
  const controller = require("../../src/modules/smartcomm/smartcomm.controller");

  const req = () => {
    const live = liveClient();
    const test = sandboxClient();
    return {
      user: { user_id: "u1" },
      params: {},
      query: {},
      body: {},
      env: "sandbox",
      tenant: { slug: "acme" },
      identityDb: jest.fn((fn) => fn(live)),
      tenantDb: jest.fn((fn) => fn(test)),
      live,
      test,
    };
  };
  const res = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
  afterEach(() => jest.restoreAllMocks());

  it("a person in TEST lists the live channels", async () => {
    const spy = jest.spyOn(service, "listChannels").mockResolvedValue([]);
    const r = req();
    await controller.listChannels(r, res(), (e) => { throw e; });
    expect(r.identityDb).toHaveBeenCalled();
    expect(r.tenantDb).not.toHaveBeenCalled();
    expect(spy.mock.calls[0][0]).toBe(r.live);
  });

  it("Comms Setup still reads the settings of the mode it is run in", async () => {
    const spy = jest.spyOn(cfg, "getConfig").mockResolvedValue({});
    const r = req();
    await controller.getCommsConfig(r, res(), (e) => { throw e; });
    expect(r.tenantDb).toHaveBeenCalled();
    expect(r.identityDb).not.toHaveBeenCalled();
    expect(spy.mock.calls[0][0]).toBe(r.test);
  });

  it("a thread is read on live, and its record cards are looked up in the reader's mode", async () => {
    const spy = jest.spyOn(service, "thread").mockImplementation(async (_c, opts) => {
      await opts.erpDb(async () => {});
      return { messages: [] };
    });
    const r = req();
    r.params.id = "g1";
    await controller.thread(r, res(), (e) => { throw e; });
    expect(spy.mock.calls[0][0]).toBe(r.live);
    expect(r.tenantDb).toHaveBeenCalledTimes(1);
  });
});

describe("the assistant's comms tools work on live from TEST", () => {
  const manifest = require("../../src/modules/smartcomm/smartcomm.ai");
  const tools = [...(manifest.reads || []), ...(manifest.writes || [])];

  it("has tools to check", () => {
    expect(tools.length).toBeGreaterThan(3);
  });

  it.each(tools.map((t) => [t.key, t]))("%s moves the connection to live first and back after", async (_key, tool) => {
    // The first real query after the switch is answered with a refusal, so no
    // tool goes further than proving which schema it asked.
    const c = sandboxClient((text) => {
      if (/^SET search_path/.test(text)) return { rows: [] };
      throw new Error("stop here");
    });
    await Promise.resolve(tool.service(c, {}, { user_id: "u1", permissions: {} })).catch(() => {});
    expect(c.seen[0] && c.seen[0].text).toBe("SET search_path = live, public");
    expect(c.seen.at(-1).text).toBe("SET search_path = sandbox, public");
    expect(c.seen.slice(1, -1).every((q) => q.schema === "live")).toBe(true);
  });
});

describe("the TEST bell also rings for chat, calls and answers to the company's tickets", () => {
  const repo = require("../../src/modules/notification/notification.repo");
  const service = require("../../src/modules/notification/notification.service");
  const LIVE_COMMS = "UNION ALL SELECT * FROM live.notification WHERE category IN ('comms', 'support')";

  it("in TEST the list, the figures and the badge include the person's live chat and call rows", async () => {
    const c = sandboxClient(() => ({ rows: [{ n: 0, total: 0, unread: 0, high: 0 }], rowCount: 0 }));
    await repo.mine(c, "u1", {});
    await repo.summary(c, "u1");
    await repo.unreadCount(c, "u1");
    expect(c.seen).toHaveLength(3);
    for (const q of c.seen) expect(q.text).toContain(LIVE_COMMS);
  });

  it("in LIVE nothing is merged: the live table already holds them", async () => {
    const c = liveClient(() => ({ rows: [{ n: 0, total: 0, unread: 0, high: 0 }], rowCount: 0 }));
    await repo.mine(c, "u1", {});
    await repo.summary(c, "u1");
    await repo.unreadCount(c, "u1");
    for (const q of c.seen) expect(q.text).not.toContain("live.notification");
  });

  it("marking a chat row read in TEST marks the live row, and only a row of those kinds", async () => {
    const c = sandboxClient((text) => (/live\.notification/.test(text)
      ? { rows: [{ notification_id: "n1" }], rowCount: 1 }
      : { rows: [], rowCount: 0 }));
    await expect(service.markRead(c, { id: "n1", actor: { user_id: "u1" } }))
      .resolves.toEqual({ read: true, notification_id: "n1" });
    expect(c.seen).toHaveLength(2);
    expect(c.seen[1].text).toMatch(/UPDATE live\.notification .* AND category IN \('comms', 'support'\)/);
    expect(c.seen[1].params).toEqual(["n1", "u1"]);
  });

  it("a TEST row is marked in TEST and live is not touched", async () => {
    const c = sandboxClient(() => ({ rows: [{ notification_id: "n2" }], rowCount: 1 }));
    await service.markRead(c, { id: "n2", actor: { user_id: "u1" } });
    expect(c.seen).toHaveLength(1);
    expect(c.seen[0].text).not.toContain("live.");
  });

  it("a row that is in neither is still not found", async () => {
    const c = sandboxClient(() => ({ rows: [], rowCount: 0 }));
    await expect(service.markRead(c, { id: "nx", actor: { user_id: "u1" } })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("Mark all read in TEST clears both, and counts both", async () => {
    const c = sandboxClient((text) => ({ rows: [], rowCount: /live\.notification/.test(text) ? 2 : 3 }));
    await expect(service.markAllRead(c, { user_id: "u1" })).resolves.toEqual({ marked: 5 });
    expect(c.seen[1].text).toMatch(/UPDATE live\.notification SET read_at = now\(\) WHERE user_id = \$1 AND category IN \('comms', 'support'\)/);
  });

  it("Mark all read in LIVE is one statement, as before", async () => {
    const c = liveClient(() => ({ rows: [], rowCount: 4 }));
    await expect(service.markAllRead(c, { user_id: "u1" })).resolves.toEqual({ marked: 4 });
    expect(c.seen).toHaveLength(1);
  });
});

describe("the migration drops TEST practice chat and nothing in live", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15040_comms_live_in_both_modes.sql"), "utf8");
  const body = sql.slice(sql.indexOf("DO $$"), sql.lastIndexOf("$$;"));

  it("returns at once on every schema but the sandbox", () => {
    const guard = body.indexOf("IF current_schema() IS DISTINCT FROM 'sandbox' THEN");
    expect(guard).toBeGreaterThan(-1);
    expect(body.slice(guard)).toMatch(/^IF current_schema\(\) IS DISTINCT FROM 'sandbox' THEN\s+RETURN;/);
    const firstDelete = body.indexOf("DELETE FROM");
    expect(firstDelete).toBeGreaterThan(guard);
  });

  it("names no schema, so it only ever reaches the one it was run in", () => {
    const statements = sql.split("\n").filter((l) => !l.trim().startsWith("--"));
    expect(statements.join("\n")).not.toMatch(/\blive\./);
    expect(statements.join("\n")).not.toMatch(/\bpublic\./);
  });

  it("removes only chat rows from the TEST bell, never its business notifications", () => {
    expect(body).toMatch(/DELETE FROM notification WHERE category = 'comms';/);
    expect(body).not.toMatch(/DELETE FROM notification;/);
  });
});

describe("the 14-day TEST wipe leaves Chat, Calls and Mail alone", () => {
  // The wipe is DROP SCHEMA sandbox CASCADE and a rebuild. Chat lives in live
  // now, so the wipe must not name live, must not name a comms table, and must
  // rebuild only under the sandbox search path.
  let ops;
  let applied;

  beforeAll(() => {
    jest.resetModules();
    ops = [];
    applied = [];
    const fake = (database) => ({
      database,
      async connect() {},
      async end() {},
      async query(text, params) {
        ops.push({ database, text: String(text), params });
        return { rows: [], rowCount: 0 };
      },
    });
    jest.doMock("../../src/services/platform/migrator", () => ({
      files: { tenantSchema: () => ["s1.sql"], tenantSeeds: () => ["sd1.sql"] },
      client: (database) => fake(database),
      applyTracked: async (cli, files, opts) => {
        applied.push({ database: cli.database, opts });
        return 1;
      },
      tenantDbName: (slug) => `praxis_${slug}`,
      slugOk: () => true,
      MIGRATIONS: "/migrations",
    }));
    jest.doMock("../../src/shared/db/sandbox-user-mirror", () => ({
      mirrorUsersIntoSandbox: async () => ({ mirrored: 1 }),
      mirrorUserBestEffort: async () => {},
    }));
  });
  afterAll(() => {
    jest.dontMock("../../src/services/platform/migrator");
    jest.dontMock("../../src/shared/db/sandbox-user-mirror");
    jest.resetModules();
  });

  it("rebuilds under the sandbox path only and never writes to live or to a comms table", async () => {
    const svc = require("../../src/services/platform/provisioning.service");
    await svc.wipeSandbox({ slug: "acme", source: "console" });
    const tenant = ops.filter((o) => o.database === "praxis_acme");
    expect(tenant.length).toBeGreaterThan(0);

    const drops = tenant.filter((o) => /DROP SCHEMA/i.test(o.text));
    expect(drops.map((o) => o.text)).toEqual(["DROP SCHEMA IF EXISTS sandbox CASCADE"]);

    const writesLive = tenant.filter((o) =>
      /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(\s+TABLE)?|DROP\s+TABLE|ALTER\s+TABLE)\s+live\./i.test(o.text));
    expect(writesLive).toEqual([]);
    expect(tenant.filter((o) => /\bcomms_|\bmail_/i.test(o.text))).toEqual([]);

    const onTenant = applied.filter((a) => a.database === "praxis_acme");
    expect(onTenant).toHaveLength(2);
    for (const a of onTenant) expect(a.opts.searchPath).toBe("sandbox,public");
  });
});
