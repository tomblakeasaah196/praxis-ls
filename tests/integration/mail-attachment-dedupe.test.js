"use strict";

/**
 * ONE stored copy of each mail attachment (owner decision 10/12/2026): the
 * clean-up statement of scripts/ops/dedupe-mail-attachments.js against the
 * real migrated schema, inside one transaction that is rolled back.
 *
 * Four emails carried the same invoice, each stored its own copy. One copy is
 * also named by a newer version of a document, so something other than mail
 * still points at it. After the run every attachment points at the OLDEST
 * copy, the two copies nothing names are gone, the named one stays, the
 * logo group is folded separately, and a second run finds nothing to do.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("dedupe-mail-attachments: one stored copy of each file", () => {
  let pool;
  let c;
  const script = require("../../scripts/ops/dedupe-mail-attachments");
  const ids = {};
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  const copy = (ref, ageDays, path) =>
    one(
      `INSERT INTO document_vault (doc_type, entity_ref, storage_path, status, original_name, created_at)
       VALUES ('MAIL_ATTACHMENT', $1, $2, 'VERIFIED', 'Invoice 9.pdf', now() - ($3 || ' days')::interval) RETURNING doc_id`,
      [ref, path, String(ageDays)],
    ).then((r) => r.doc_id);
  const attach = (messageId, vaultId, sha, inline = false) =>
    one(
      `INSERT INTO email_attachment (email_message_id, direction, vault_id, filename, content_type, size_bytes, disposition, content_id, checksum_sha256)
       VALUES ($1, 'IN', $2, $3, $4, $5, $6, $7, $8) RETURNING email_attachment_id`,
      [messageId, vaultId, inline ? "image001.png" : "Invoice 9.pdf", inline ? "image/png" : "application/pdf",
        inline ? 3000 : 90000, inline ? "inline" : "attachment", inline ? `logo-${Math.random()}@t` : null, sha],
    ).then((r) => r.email_attachment_id);

  const run = async (apply) => {
    const refs = await script.referencingColumns(c);
    const { rows } = await c.query(script.batchSql(refs, apply), ["", false, 100, script.MAIL_OWNED]);
    return rows[0];
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    // Only this test's rows: everything else in the schema is left out of the plan.
    await c.query("UPDATE email_attachment SET checksum_sha256 = NULL WHERE direction = 'IN'");

    const conn = await one("INSERT INTO email_connection (email_address, owner_user_id) VALUES ($1, NULL) RETURNING email_connection_id", [`dedupe.${Date.now()}@example.org`]);
    const thread = await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility) VALUES ($1, $2, 'Invoice 9', 'TEAM') RETURNING email_thread_id",
      [conn.email_connection_id, `dd-${Date.now()}`],
    );
    const msgs = [];
    for (let i = 0; i < 4; i += 1) {
      msgs.push((await one(
        "INSERT INTO email_message (email_thread_id, email_connection_id, direction, from_address, subject) VALUES ($1, $2, 'IN', 'agent@example.org', 'Invoice 9') RETURNING email_message_id",
        [thread.email_thread_id, conn.email_connection_id],
      )).email_message_id);
    }
    ids.oldest = await copy(`email_message:${msgs[0]}`, 30, "vault/test/a.pdf");
    ids.second = await copy(`email_message:${msgs[1]}`, 20, "vault/test/b.pdf");
    ids.named = await copy(`email_message:${msgs[2]}`, 10, "vault/test/c.pdf");
    ids.third = await copy(`email_message:${msgs[3]}`, 5, "vault/test/d.pdf");
    // A newer version names `named`: something other than mail points at it.
    ids.newer = await one(
      "INSERT INTO document_vault (doc_type, entity_ref, storage_path, status, replaces_doc_id, version_no) VALUES ('MAIL_ATTACHMENT', NULL, 'vault/test/e.pdf', 'VERIFIED', $1, 2) RETURNING doc_id",
      [ids.named],
    ).then((r) => r.doc_id);
    ids.att = [];
    ids.att.push(await attach(msgs[0], ids.oldest, "sha-inv-9"));
    ids.att.push(await attach(msgs[1], ids.second, "sha-inv-9"));
    ids.att.push(await attach(msgs[2], ids.named, "sha-inv-9"));
    ids.att.push(await attach(msgs[3], ids.third, "sha-inv-9"));
    // The same signature logo, stored twice: folded as a picture, never with the invoice.
    ids.logo1 = await copy(`email_message:${msgs[0]}`, 30, "vault/test/l1.png");
    ids.logo2 = await copy(`email_message:${msgs[1]}`, 20, "vault/test/l2.png");
    ids.logoAtt = [await attach(msgs[0], ids.logo1, "sha-logo", true), await attach(msgs[1], ids.logo2, "sha-logo", true)];
  });

  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  test("a dry run counts and changes nothing", async () => {
    const r = await run(false);
    expect(r).toMatchObject({ groups: 2, moved: 4, freed: 3 });
    expect(Number(r.bytes)).toBe(90000 * 2 + 3000);
    const { rows } = await c.query("SELECT count(*)::int AS n FROM email_attachment WHERE vault_id = $1", [ids.oldest]);
    expect(rows[0].n).toBe(1);
  });

  test("the real run points every attachment at the oldest copy and deletes only what nothing names", async () => {
    const r = await run(true);
    expect(r).toMatchObject({ groups: 2, moved: 4, freed: 3, moved_done: 4 });
    expect(r.paths.sort()).toEqual(["vault/test/b.pdf", "vault/test/d.pdf", "vault/test/l2.png"]);

    const { rows: atts } = await c.query(
      "SELECT email_attachment_id, vault_id FROM email_attachment WHERE email_attachment_id = ANY($1::uuid[])",
      [[...ids.att, ...ids.logoAtt]],
    );
    const at = new Map(atts.map((a) => [String(a.email_attachment_id), String(a.vault_id)]));
    for (const id of ids.att) expect(at.get(String(id))).toBe(String(ids.oldest));
    for (const id of ids.logoAtt) expect(at.get(String(id))).toBe(String(ids.logo1));

    const { rows: left } = await c.query("SELECT doc_id FROM document_vault WHERE doc_id = ANY($1::uuid[])",
      [[ids.oldest, ids.second, ids.named, ids.third, ids.logo1, ids.logo2]]);
    expect(left.map((x) => String(x.doc_id)).sort()).toEqual([ids.oldest, ids.named, ids.logo1].map(String).sort());
  });

  test("running it again finds nothing to do", async () => {
    expect(await run(true)).toMatchObject({ groups: 0, moved: 0, freed: 0 });
  });
});
