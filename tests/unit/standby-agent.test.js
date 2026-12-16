"use strict";

/**
 * The live copy's standby agent (doc/STANDBY.md): what it decides, without a
 * database. The replication itself is proven against real Postgres in the
 * `standby-replication` CI job (scripts/ci/standby-replication.sh).
 */

const plan = require("../../ops-server/standby/agent/plan");
const objects = require("../../src/services/platform/standby/objects");

describe("standby agent: the copy's app settings", () => {
  const main = "DB_HOST=localhost\nREDIS_PASSWORD=r3d1s # inline note\nENCRYPTION_KEY='k'\nTURN_HOST=turn.example\n";
  const local = { STANDBY_TURN_HOST: "turn2.example", MAIN_TURN_HOST: "turn.example", OPS_PUBLIC_IP: "203.0.113.9", OPS_PRIVATE_IP: "10.0.0.9" };

  test("keeps the main server's settings and puts this server's values last", () => {
    const text = plan.buildAppEnv(main, local);
    expect(text).toContain("ENCRYPTION_KEY='k'");
    const env = plan.parseEnv(text);
    // A later line wins in an env file, so the overrides are what the app sees.
    expect(env.DB_HOST).toBe("postgres");
    expect(env.TENANT_DB_HOST_DEFAULT).toBe("postgres");
    expect(env.REDIS_URL).toBe("redis://:r3d1s@redis:6379");
    expect(env.TURN_HOST_OVERRIDE).toBe("turn2.example");
    expect(env.TURN_HOST_BACKUP).toBe("turn.example");
    expect(env.TURN_EXTERNAL_IP).toBe("203.0.113.9/10.0.0.9");
    // Main's own line for a key the agent sets is left out: one value per key.
    expect(text).not.toContain("DB_HOST=localhost");
    expect(text.match(/^DB_HOST=/gm)).toHaveLength(1);
  });

  test("the copy's app never reads the role note, or it stands down when this server takes over", () => {
    const withNote = ["STANDBY_ROLE_URL=https://admin.example/watch/role", "ENCRYPTION_KEY='k'", ""].join("\n");
    for (const active of [false, true]) {
      const text = plan.buildAppEnv(withNote, {}, { active });
      expect(plan.parseEnv(text).STANDBY_ROLE_URL).toBe("");
      expect(text).not.toContain("admin.example/watch/role");
    }
  });

  test("as the copy: read-only connections and no jobs; standing in: neither", () => {
    const copy = plan.parseEnv(plan.buildAppEnv(main, local, { active: false }));
    expect(copy.STANDBY_MODE).toBe("true");
    expect(copy.PGOPTIONS).toBe("-c default_transaction_read_only=on");
    const active = plan.parseEnv(plan.buildAppEnv(main, local, { active: true }));
    expect(active.STANDBY_MODE).toBe("false");
    expect(active.PGOPTIONS).toBe("");
    // Only the main server prepares databases to be copied.
    expect(copy.STANDBY_PUBLISH).toBe("false");
    expect(active.STANDBY_PUBLISH).toBe("false");
  });

  test("parseEnv reads quotes, inline comments and skips comment lines", () => {
    expect(plan.parseEnv("# c\nA=1 # note\nB=\"two words\"\nC='x#y'\n=bad\n")).toEqual({ A: "1", B: "two words", C: "x#y" });
  });
});

describe("standby agent: tables and health", () => {
  test("a published table the copy has is added; one it lacks is reported", () => {
    const g = plan.tableGaps(["live.a", "live.b", "live.c"], ["live.a"], ["live.a", "live.b"]);
    expect(g).toEqual({ toAdd: ["live.b"], absent: ["live.c"] });
  });

  test("health reads first copy, stopped, behind and in step", () => {
    expect(plan.dbHealth({ exists: false }).level).toBe("copying");
    expect(plan.dbHealth({ exists: true, subscribed: false }).level).toBe("broken");
    expect(plan.dbHealth({ exists: true, subscribed: true, tablesTotal: 10, tablesReady: 4 }).says).toBe("first copy: 4 of 10 tables");
    expect(plan.dbHealth({ exists: true, subscribed: true, tablesTotal: 2, tablesReady: 2, running: false, error: "x" }).level).toBe("broken");
    expect(plan.dbHealth({ exists: true, subscribed: true, tablesTotal: 2, tablesReady: 2, running: true, lagSeconds: 90 }).level).toBe("behind");
    expect(plan.dbHealth({ exists: true, subscribed: true, tablesTotal: 2, tablesReady: 2, running: true, lagSeconds: 0.4, deferred: 0 })).toEqual({
      level: "ok",
      says: "up to the second",
    });
  });
});

describe("standby agent: when it emails", () => {
  const t0 = Date.parse("2026-12-04T10:00:00Z");
  const min = 60_000;

  test("nothing for a problem shorter than three minutes", () => {
    let s = plan.alertStep({}, ["a: behind"], t0);
    expect(s.send).toBeNull();
    s = plan.alertStep(s.next, ["a: behind"], t0 + 2 * min);
    expect(s.send).toBeNull();
    s = plan.alertStep(s.next, [], t0 + 2.5 * min);
    expect(s.send).toBeNull();
  });

  // Owner, 8 Dec 2026: one email when it starts, at most one a day, one All Clear.
  test("once at three minutes, nothing more that day, one reminder a day later, then an all clear", () => {
    let s = plan.alertStep({}, ["a: behind"], t0);
    s = plan.alertStep(s.next, ["a: behind"], t0 + 3 * min);
    expect(s.send).toBe("first");
    for (const m of [30, 64, 6 * 60, 23 * 60]) {
      s = plan.alertStep(s.next, ["a: behind"], t0 + m * min);
      expect(s.send).toBeNull();
    }
    s = plan.alertStep(s.next, ["a: behind"], t0 + (3 + 24 * 60) * min);
    expect(s.send).toBe("repeat");
    s = plan.alertStep(s.next, ["a: behind"], t0 + (4 + 24 * 60) * min);
    expect(s.send).toBeNull();
    s = plan.alertStep(s.next, [], t0 + (30 + 24 * 60) * min);
    expect(s.send).toBe("clear");
    expect(s.next).toEqual({});
  });

  test("the saved record carries across a restart: no second first email", () => {
    let s = plan.alertStep({}, ["a: behind"], t0);
    s = plan.alertStep(s.next, ["a: behind"], t0 + 3 * min);
    expect(s.send).toBe("first");
    // The agent writes state.alert to disk; a restarted agent reads it back.
    const reread = JSON.parse(JSON.stringify(s.next));
    s = plan.alertStep(reread, ["a: behind"], t0 + 10 * min);
    expect(s.send).toBeNull();
  });
});

describe("standby agent: sequences, counts, names", () => {
  test("taking over sets each sequence exactly past its column; the copy keeps them far ahead", () => {
    expect(plan.sequenceTarget(41)).toEqual({ value: 41, isCalled: true });
    expect(plan.sequenceTarget(null)).toEqual({ value: 1, isCalled: false });
    expect(plan.sequenceTarget(41, { margin: 1_000_000 })).toEqual({ value: 1_000_041, isCalled: true });
  });

  test("row counts that differ are listed, and only those", () => {
    expect(plan.countDiff({ "live.a": 3, "live.b": 5 }, { "live.a": 3, "live.b": 4, "live.c": 1 })).toEqual([
      { table: "live.b", a: 5, b: 4 },
      { table: "live.c", a: null, b: 1 },
    ]);
  });

  test("only plain names reach SQL unquoted", () => {
    expect(plan.plainIdent("tenant_smartls")).toBe(true);
    expect(plan.plainIdent("praxislsdata")).toBe(true);
    expect(plan.plainIdent("x; DROP")).toBe(false);
    expect(plan.plainIdent("Tenant")).toBe(false);
    expect(plan.subName("tenant_smartls")).toBe("praxis_standby_tenant_smartls");
    expect(plan.backName("tenant_smartls")).toBe("praxis_back_tenant_smartls");
  });

  test("Lagos time is UTC+1", () => {
    expect(plan.lagosParts(new Date("2026-12-04T21:30:00Z"))).toMatchObject({ hour: 22, minute: 30 });
  });
});

describe("standby objects: the safety properties of the SQL", () => {
  const sql = objects.COMMON_SQL;

  test("setting the objects up is never itself recorded", () => {
    expect(sql.trimStart().startsWith("SET LOCAL praxis.no_capture = 'on';")).toBe(true);
    expect(objects.GRANTS_SQL.trimStart().startsWith("SET LOCAL praxis.no_capture = 'on';")).toBe(true);
  });

  test("the backups' read grant goes to the tenant's own role only, never to PUBLIC", () => {
    // ddl_log.query is the whole statement a client sent, so it may carry a
    // data change's values: only the role that already reads the tenant's data.
    const grant = objects.readGrantSql(["praxis_acme"]);
    expect(grant).toContain("rolname IN ('praxis_acme')");
    expect(grant).not.toMatch(/\bPUBLIC\b/);
    expect(objects.GRANTS_SQL).not.toMatch(/\bTO\s+PUBLIC\b/);
    // A role this server lacks is skipped, not an error (never stops a copy).
    expect(grant).toContain("FROM pg_roles WHERE rolname IN");
    // Nothing to grant, nothing run; a name that could break out is dropped.
    expect(objects.readGrantSql([])).toBe("");
    expect(objects.readGrantSql(["x'); DROP TABLE t; --"])).toBe("");
    expect(objects.DUMP_ROLES_SQL).toContain("FROM platform.tenant_database");
  });

  test("the read grant is never replayed, on the main server or the copies", () => {
    const read = (file) => require("fs").readFileSync(require("path").join(__dirname, "../..", file), "utf8");
    // The publisher: inside the same transaction, after capture is switched off.
    const pub = read("src/services/platform/standby/publisher.js");
    const at = pub.indexOf("objects.readGrantSql(roles)");
    expect(at).toBeGreaterThan(0);
    expect(pub.slice(at, at + 200)).toContain("SET LOCAL praxis.no_capture = 'on'");
    // The agent: wherever it adds guards (every copy, and the main server's
    // databases when a switch back rebuilds them), capture off.
    const agentSrc = read("ops-server/standby/agent/agent.js");
    const from = agentSrc.indexOf("async function addGuards");
    const addGuards = agentSrc.slice(from, agentSrc.indexOf("UNGUARDED_TABLES_SQL", from));
    expect(addGuards).toContain("objects.readGrantSql(roles)");
    expect(addGuards).toContain("SET LOCAL praxis.no_capture = 'on'; ${read}");
  });

  test("capture never blocks a schema change and skips the copy's own", () => {
    const capture = sql.slice(sql.indexOf("FUNCTION praxis_standby.capture_ddl"), sql.indexOf("-- Keeps a replayed change"));
    expect(capture).toMatch(/EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
    expect(capture).toContain("current_setting('session_replication_role') = 'replica'");
    expect(capture).toContain("s.subenabled");
    expect(capture).toMatch(/NOT LIKE 'pg\\_temp%'/);
  });

  test("replay acts only inside an apply worker, and only after the copy's schema dump", () => {
    const replay = sql.slice(sql.indexOf("FUNCTION praxis_standby.replay_ddl"));
    expect(replay).toContain("IF current_setting('session_replication_role') <> 'replica' THEN");
    expect(replay).toContain("praxis.replay_after");
    expect(sql).toContain("ALTER TABLE praxis_standby.ddl_log ENABLE ALWAYS TRIGGER replay");
  });

  test("only a rule that waits for rows is deferred; anything else stops the stream", () => {
    const replay = sql.slice(sql.indexOf("FUNCTION praxis_standby.replay_ddl"));
    expect(replay).toContain("IF SQLSTATE LIKE '23%' THEN");
    expect(replay).toMatch(/ELSE\s+RAISE;/);
  });

  test("guards act only while a change is replayed", () => {
    expect(sql).toMatch(/IF mode = 'strict' OR \(mode = 'lenient' AND TG_OP = 'INSERT'\) THEN\s+RETURN NULL;/);
    expect(objects.guardSql("live.t")).toEqual([
      "CREATE TRIGGER praxis_standby_guard BEFORE INSERT OR UPDATE OR DELETE ON live.t FOR EACH ROW EXECUTE FUNCTION praxis_standby.guard()",
      "CREATE TRIGGER praxis_standby_guard_after AFTER INSERT ON live.t FOR EACH ROW EXECUTE FUNCTION praxis_standby.guard_after()",
      "ALTER TABLE live.t ENABLE ALWAYS TRIGGER praxis_standby_guard",
      "ALTER TABLE live.t ENABLE ALWAYS TRIGGER praxis_standby_guard_after",
    ]);
  });

  test("guards go on one table per transaction, and a table dropped meanwhile is skipped", () => {
    // Added while the stream may still replay migrations: one transaction for
    // every table deadlocked with the replay, and a table a later migration
    // dropped failed the whole batch (standby-replication CI, Dec 2026).
    const batch = objects.guardsSql(["live.a", 'sandbox."user"']).split("\n");
    expect(batch).toHaveLength(2);
    for (const [i, rel] of [[0, "live.a"], [1, 'sandbox."user"']]) {
      expect(batch[i]).toMatch(/^BEGIN; SET LOCAL praxis\.no_capture = 'on'; DO \$guard\$ BEGIN /);
      expect(batch[i]).toContain(objects.guardSql(rel).join("; "));
      // Only "does not exist" is skipped; any other error still stops it.
      expect(batch[i]).toMatch(/EXCEPTION WHEN undefined_table THEN NULL; END \$guard\$; COMMIT;$/);
      expect(batch[i]).not.toMatch(/WHEN OTHERS/);
    }
    expect(objects.guardsSql([])).toBe("");
  });

  test("a table left without a primary key is given a full replica identity, on both sides", () => {
    // Otherwise the publication refuses UPDATE and DELETE on it, on the MAIN
    // server (10771 makes such a table for a moment; a sandbox reset replays it).
    expect(sql).toContain("EXECUTE format('ALTER TABLE %s REPLICA IDENTITY FULL', r.rel)");
    const capture = sql.slice(sql.indexOf("FUNCTION praxis_standby.capture_ddl"), sql.indexOf("-- Keeps a replayed change"));
    expect(capture).toContain("PERFORM praxis_standby.fix_identities()");
    const apply = sql.slice(sql.indexOf("FUNCTION praxis_standby.apply_change"), sql.indexOf("CREATE TABLE IF NOT EXISTS praxis_standby.deferred"));
    expect(apply).toContain("PERFORM praxis_standby.fix_identities()");
    // The fixer's own ALTER is not recorded, and recording is restored after it.
    const fix = sql.slice(sql.indexOf("FUNCTION praxis_standby.fix_identities"), sql.indexOf("-- Never lets a schema change fail"));
    expect(fix).toMatch(/set_config\('praxis\.no_capture', 'on', true\);\s+EXECUTE[^;]+;\s+PERFORM set_config\('praxis\.no_capture', saved, true\)/);
  });

  test("one publication for every table", () => {
    expect(sql).toContain("CREATE PUBLICATION praxis_standby FOR ALL TABLES");
  });
});

describe("the app image: pulled from GitHub when published for ARM, built here otherwise", () => {
  const REPO = "ghcr.io/tomblakeasaah196/praxis-ls-runtime";
  const FULL = "3d7ab7c05bd761f086a19d1d848c922c6d8a4eb0";

  test("the tag is the FULL commit id the deploy named", () => {
    expect(plan.appImageRef(REPO, `${FULL}\n`, "3d7ab7c05bd7")).toBe(`${REPO}:${FULL}`);
  });

  test("no full id, or one that disagrees with the short one, means build from source", () => {
    expect(plan.appImageRef(REPO, "", "3d7ab7c05bd7")).toBeNull();
    expect(plan.appImageRef(REPO, FULL, "79ff5b108b33")).toBeNull();
    expect(plan.appImageRef(REPO, "3d7ab7c05bd7", "3d7ab7c05bd7")).toBeNull();
    expect(plan.appImageRef("bad repo;rm", FULL, "3d7ab7c05bd7")).toBeNull();
  });

  test("only an ARM image labelled with that exact commit is run", () => {
    expect(plan.pulledImageOk(`${FULL} arm64\n`, FULL)).toBe(true);
    expect(plan.pulledImageOk(`${FULL} amd64`, FULL)).toBe(false);
    expect(plan.pulledImageOk(" arm64", FULL)).toBe(false);
    expect(plan.pulledImageOk(`79ff5b108b33aaaa arm64`, FULL)).toBe(false);
  });

  test("the agent never prunes volumes: the copy's data lives in one", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../ops-server/standby/agent/agent.js"), "utf8");
    expect(src).not.toMatch(/volume["',\s]+prune|system["',\s]+prune/);
  });
});

describe("the live copy's alert email (owner, 8 Dec 2026)", () => {
  const agent = require("../../ops-server/standby/agent/agent.js");
  const mail = require("../../ops-server/backup-agent/mail.js");
  let real;
  let sent;
  let answer;
  beforeEach(() => {
    real = mail.send;
    sent = [];
    answer = { sent: true };
    mail.send = async (_file, brake, message) => {
      sent.push(message);
      return { ...answer, brake };
    };
  });
  afterEach(() => {
    mail.send = real;
  });
  const behind = { databases: [{ db: "smartls", level: "behind", says: "6 minutes behind" }], main: { reachable: true } };
  const fine = { databases: [{ db: "smartls", level: "ok", says: "in step" }], main: { reachable: true } };
  const since = (min) => ({ since: new Date(Date.now() - min * 60_000).toISOString(), mailed: null });

  test("is branded, names the databases, and sends its All Clear once", async () => {
    const state = { alert: since(5) };
    await agent.alerts(state, behind);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toMatch(/Urgent: The live copy is falling behind/);
    expect(sent[0].text).toMatch(/smartls: 6 minutes behind/);
    if (sent[0].html) expect(sent[0].html).toMatch(/Open Ops Server/);
    await agent.alerts(state, behind);
    expect(sent).toHaveLength(1);
    await agent.alerts(state, fine);
    await agent.alerts(state, fine);
    expect(sent).toHaveLength(2);
    expect(sent[1].subject).toMatch(/All clear: The live copy is back in step/);
  });

  test("an email that did not go is tried again on the next pass, not a day later", async () => {
    const state = { alert: since(5) };
    answer = { sent: false, reason: "connection refused" };
    await agent.alerts(state, behind);
    expect(state.alert.mailed).toBeNull();
    answer = { sent: true };
    await agent.alerts(state, behind);
    expect(sent).toHaveLength(2);
    expect(state.alert.mailed).toBeTruthy();
    answer = { sent: false, reason: "connection refused" };
    await agent.alerts(state, fine);
    answer = { sent: true };
    await agent.alerts(state, fine);
    expect(sent.map((m) => (/All clear/.test(m.subject) ? "clear" : /Urgent/.test(m.subject) ? "urgent" : "other"))).toEqual(["urgent", "urgent", "clear", "clear"]);
  });
});
