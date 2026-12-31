"use strict";
/**
 * The company wall with a year of work behind it: thousands of alerts and papers
 * about emails. What is hidden from a reader (mailboxes, talks, trainings,
 * departments) is worked out once for a question, never once for each row.
 *
 * On 30/12/2026 it was once for each row, and the bell of one person took 40
 * seconds. A clock would pass or fail with the machine, so this counts the calls
 * instead (`pg_stat_xact_user_functions`), and prints the time for whoever reads.
 *
 * Everything runs in one transaction that is rolled back; self-skips without
 * DATABASE_URL.
 */
const { ensureRole, world, turn, reader } = require("./helpers/company-wall");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const LISTS = ["company_wall_hidden_mailboxes", "company_wall_hidden_groups", "company_wall_hidden_trainings", "company_wall_hidden_scopes"];
const ALERTS = 5000;
const PAPERS = 3000;
const BOXES = 40;

d("The company wall over a lot of rows", () => {
  let pool;
  let su;
  let w;
  let kinds;

  /** The lists worked out so far in this transaction, by name. */
  const calls = async (schema) => {
    const { rows } = await su.query(
      "SELECT funcname, calls::int AS n FROM pg_stat_xact_user_functions WHERE schemaname = $1 AND funcname = ANY($2)", [schema, LISTS]);
    return Object.fromEntries(LISTS.map((f) => [f, (rows.find((r) => r.funcname === f) || { n: 0 }).n]));
  };
  /** Ask as `person`: the rows, and how often each list was worked out for them. */
  const ask = async (person, sql, params, schema = "live") => {
    const before = await calls(schema);
    const from = process.hrtime.bigint();
    const rows = await reader(su, { schema }).rows(person, sql, params);
    const ms = Number(process.hrtime.bigint() - from) / 1e6;
    const after = await calls(schema);
    if (process.env.WALL_TIMES) process.stderr.write(`${String(Math.round(ms)).padStart(7)} ms  ${sql.replace(/\s+/g, " ").slice(0, 110)}\n`);
    return { rows, most: Math.max(...LISTS.map((f) => after[f] - before[f])), all: LISTS.reduce((n, f) => n + after[f] - before[f], 0) };
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    su = await pool.connect();
    await ensureRole(su);
    await su.query("BEGIN");
    await su.query("SET LOCAL track_functions = 'all'");
    w = await world(su, "V1");
    await turn(su, false, { inTransaction: true });
    for (const schema of ["live", "sandbox"]) {
      await su.query(`SET LOCAL search_path = ${schema}, public`);
      if (schema === "sandbox") {
        // TEST keeps its own copy of the people its rows point at.
        for (const [t, key, of] of [["corporate_entity", "entity_id", "id"], ["employee", "employee_id", "staff"], ["app_user", "user_id", "user"]]) {
          const wanted = of === "id" ? [w.north.id, w.south.id] : [w.ann, w.abe, w.sue, w.sam, w.ceo].map((p) => p[of]);
          await su.query(`INSERT INTO sandbox.${t} SELECT * FROM live.${t} x WHERE x.${key} = ANY($1::uuid[]) ON CONFLICT DO NOTHING`, [wanted]);
        }
      }
      // Every other mailbox is worked in by North, the rest by South.
      await su.query(
        `INSERT INTO email_connection (email_address, provider, kind, display_name)
         SELECT 'desk' || i || '.v1@example.test', 'imap_smtp', 'SHARED', 'Desk ' || i FROM generate_series(1, ${BOXES}) i`);
      await su.query(
        `INSERT INTO email_connection_member (email_connection_id, user_id)
         SELECT c.email_connection_id, p FROM (SELECT email_connection_id, row_number() OVER (ORDER BY email_address) AS i
                  FROM email_connection WHERE email_address::text LIKE 'desk%.v1@example.test') c
          CROSS JOIN LATERAL unnest(CASE WHEN c.i % 2 = 0 THEN $1::uuid[] ELSE $2::uuid[] END) p`,
        [[w.ann.user, w.abe.user], [w.sue.user, w.sam.user]]);
      await su.query(
        `INSERT INTO email_thread (email_connection_id, thread_key)
         SELECT c.email_connection_id, 'v1-' || c.email_connection_id || '-' || i
           FROM email_connection c, generate_series(1, 5) i WHERE c.email_address::text LIKE 'desk%.v1@example.test'`);
      await su.query(
        `INSERT INTO email_message (email_connection_id, email_thread_id, direction, from_address, message_id_header)
         SELECT t.email_connection_id, t.email_thread_id, 'IN', 'client@example.test', '<v1-' || t.email_thread_id || '-' || i || '@example.test>'
           FROM email_thread t, generate_series(1, 5) i WHERE t.thread_key LIKE 'v1-%'`);
      const mail = `(SELECT email_message_id, email_thread_id, row_number() OVER (ORDER BY email_message_id) - 1 AS i, count(*) OVER () AS of
                       FROM email_message WHERE message_id_header LIKE '<v1-%')`;
      await su.query(
        `INSERT INTO document_vault (storage_path, title, entity_ref)
         SELECT 'v1/' || n, 'Paper ' || n, CASE WHEN n % 3 = 0 THEN 'invoice:' || gen_random_uuid() ELSE 'email_message:' || m.email_message_id END
           FROM generate_series(1, ${PAPERS}) n JOIN ${mail} m ON m.i = n % m.of`);
      await su.query(
        `INSERT INTO notification (user_id, title, entity_ref)
         SELECT $1, 'Alert ' || n, CASE WHEN n % 50 = 0 THEN 'document_vault:' || (SELECT doc_id FROM document_vault WHERE storage_path = 'v1/' || n)
                  WHEN n % 2 = 0 THEN 'email_message:' || m.email_message_id ELSE 'email_thread:' || m.email_thread_id END
           FROM generate_series(1, ${ALERTS}) n JOIN ${mail} m ON m.i = n % m.of`, [w.ann.user]);
      // Three alerts of every kind the wall knows, and three hundred that are only business.
      const { rows: [{ src }] } = await su.query("SELECT pg_get_functiondef('live.company_wall_about_ok'::regproc) AS src");
      kinds = [...new Set([...src.split("NOT IN (")[1].split(")")[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]))];
      await su.query("INSERT INTO notification (user_id, title, entity_ref) SELECT $1, k, k || ':' || gen_random_uuid() FROM unnest($2::text[]) k, generate_series(1, 3)", [w.abe.user, kinds]);
      await su.query("INSERT INTO notification (user_id, title, entity_ref) SELECT $1, 'Invoice', 'invoice:' || gen_random_uuid() FROM generate_series(1, 300)", [w.sue.user]);
      await su.query("INSERT INTO event_log (event_type_key, entity_ref) SELECT 'wall.speed', entity_ref FROM notification WHERE user_id = ANY($1::uuid[]) LIMIT 1500", [[w.ann.user, w.abe.user]]);
      await su.query("ANALYZE notification, document_vault, email_message, email_thread, email_connection, email_connection_member");
    }
    await su.query("SET LOCAL search_path = live, public");
    await turn(su, true, { inTransaction: true });
  }, 120_000);
  afterAll(async () => {
    if (su) {
      await su.query("ROLLBACK");
      su.release();
    }
    if (pool) await pool.end();
  });

  const UNREAD = "SELECT count(*)::int AS n FROM notification WHERE user_id = $1 AND read_at IS NULL";
  const NEWEST = "SELECT * FROM notification WHERE user_id = $1 AND read_at IS NULL ORDER BY created_at DESC LIMIT 50";

  it.each(["live", "sandbox"])("counts and lists somebody's alerts, and the vault, asking once what is hidden (%s)", async (schema) => {
    // What a superuser counts with the rule written out by hand: only mailboxes North works in.
    await su.query(`SET LOCAL search_path = ${schema}, public`);
    const ours = `(SELECT 'email_message:' || email_message_id FROM email_message m JOIN email_connection_member b USING (email_connection_id) WHERE b.user_id = $1
                   UNION ALL SELECT 'email_thread:' || email_thread_id FROM email_thread t JOIN email_connection_member b USING (email_connection_id) WHERE b.user_id = $1)`;
    const papers = `SELECT count(*)::int AS n FROM document_vault WHERE storage_path LIKE 'v1/%' AND (entity_ref LIKE 'invoice:%' OR entity_ref IN ${ours})`;
    const { rows: [{ n: expected }] } = await su.query(papers, [w.ann.user]);
    expect(expected).toBeGreaterThan(PAPERS / 3);
    expect(expected).toBeLessThan(PAPERS);

    const count = await ask(w.ann, UNREAD, [w.ann.user], schema);
    expect(count.rows[0].n).toBeGreaterThan(1000);
    expect(count.rows[0].n).toBeLessThan(ALERTS);
    const vault = await ask(w.ann, "SELECT count(*)::int AS n FROM document_vault WHERE storage_path LIKE 'v1/%'", [], schema);
    expect(vault.rows[0].n).toBe(expected);
    const newest = await ask(w.ann, NEWEST, [w.ann.user], schema);
    expect(newest.rows).toHaveLength(50);
    // The vault has two rules (16610), and each asks once, however many papers there are.
    expect({ count: count.most, vault: vault.most, newest: newest.most }).toEqual({ count: 1, vault: 2, newest: 1 });
  }, 120_000);

  it("is given the list for every kind of record the wall knows, and works out none for business alone", async () => {
    expect(kinds.length).toBeGreaterThan(35);
    const all = await ask(w.abe, UNREAD, [w.abe.user]);
    expect(all.most).toBe(1);
    const business = await ask(w.sue, UNREAD, [w.sue.user]);
    expect([business.rows[0].n, business.all]).toEqual([300, 0]);
  });

  it("reads the history the same way", async () => {
    const seen = await ask(w.ann, "SELECT count(*)::int AS n FROM event_seen", []);
    expect(seen.rows[0].n).toBeGreaterThan(500);
    expect(seen.most).toBe(1);
    const ledger = await ask(w.ann, "SELECT count(*)::int AS n FROM ledger_seen", []);
    expect(ledger.most).toBeLessThanOrEqual(1);
  });

  it("finds no rule and no view that asks the function which works the lists out for one answer", async () => {
    const { rows } = await su.query(
      `SELECT schemaname || '.' || tablename AS name FROM pg_policies WHERE concat(qual, with_check) LIKE '%company_wall_ref_ok(%'
       UNION ALL SELECT schemaname || '.' || viewname FROM pg_views WHERE definition LIKE '%company_wall_ref_ok(%'`);
    expect(rows).toEqual([]);
  });

  it("answers for the reader of this question, not for the one before on the same connection", async () => {
    // Two readers in turn, one prepared question: a list kept from the first would show here.
    const sql = { name: "wall-turns", text: "SELECT count(*)::int AS n FROM document_vault WHERE storage_path LIKE 'v1/%' AND entity_ref LIKE 'email%'" };
    const read = async (p) => (await reader(su).as(p, () => su.query(sql))).rows[0].n;
    const of = async (p) => (await su.query(`SELECT count(*)::int AS n FROM live.document_vault v JOIN live.email_message m ON v.entity_ref = 'email_message:' || m.email_message_id
       JOIN live.email_connection_member b ON b.email_connection_id = m.email_connection_id AND b.user_id = $1 WHERE v.storage_path LIKE 'v1/%'`, [p.user])).rows[0].n;
    const [north, south] = [await of(w.ann), await of(w.sue)];
    expect(north + south).toBe(2000);
    for (let i = 0; i < 8; i += 1) expect([await read(w.ann), await read(w.sue), await read(null)]).toEqual([north, south, 0]);
    expect(await read(w.ceo)).toBe(2000);
  });
});
