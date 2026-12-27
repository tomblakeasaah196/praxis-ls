"use strict";
/**
 * The report of a file (OPS-3) against the real migrated schema: a closed file
 * keeps its closing date, a question asked about a milestone is in it with its
 * answer, and the client's version leaves out what is ours.
 */
const { randomUUID } = require("node:crypto");
const { compose } = require("../../src/modules/operations/operations_file/operations_file.report");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

d("the report of a file", () => {
  let pool;
  let c;
  const tag = randomUUID().slice(0, 8);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
  });
  afterAll(async () => {
    if (!pool) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("for us and for the client", async () => {
    const { client_id: clientId } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Client ${tag}`]);
    const { service_type_id: service } = await one(
      "INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', false) RETURNING service_type_id", [`REP_${tag}`],
    );
    const { dossier_id: id } = await one(
      `INSERT INTO dossier (ref, title, client_id, service_type_id, status, closed_at, closing_reason)
       VALUES ($1, 'Report', $2, $3, 'COMPLETED', '2026-12-22T10:00:00Z', 'Closed by hand for the test.') RETURNING dossier_id`, [`REP-${tag}`, clientId, service],
    );
    const stage = (seq, label, shown) => one(
      `INSERT INTO milestone_instance (dossier_id, code, label, label_en, stage_seq, status, weight, is_client_visible, team_note)
       VALUES ($1, $2, $3, $3, $4, 'PENDING', 50, $5, 'Ours only') RETURNING milestone_instance_id`, [id, `S${seq}`, label, seq, shown],
    );
    const { milestone_instance_id: seen } = await stage(1, "Vessel Seen", true);
    await stage(2, "Duties Hidden", false);
    const { message_id: asked } = await one(
      "INSERT INTO client_message (client_id, dossier_id, direction, body, author_email, milestone_instance_id) VALUES ($1, $2, 'CLIENT', 'Is it in?', $3, $4) RETURNING message_id",
      [clientId, id, `buyer.${tag}@example.test`, seen],
    );
    await c.query("INSERT INTO client_message (client_id, dossier_id, direction, body) VALUES ($1, $2, 'STAFF', 'Yes, today.')", [clientId, id]);
    const { q_ticket_id: ticket } = await one("INSERT INTO q_ticket (dossier_id, subject, body) VALUES ($1, 'Papers', 'Which papers?') RETURNING q_ticket_id", [id]);
    await c.query("INSERT INTO q_ticket_reply (q_ticket_id, body, is_from_client, is_internal) VALUES ($1, 'Ask the agent.', false, true), ($1, 'The invoice.', false, false)", [ticket]);
    expect(asked).toBeTruthy();

    const read = async (reader, whole) => words((await compose(c, { id, reader, lang: "en", whole })).html);
    const ours = await read("us", true);
    for (const said of ["22/12/2026", "Closed by hand for the test.", "Vessel Seen", "Duties Hidden", "Ours only", "Is it in?", "Yes, today.", "Ask the agent.", "The invoice."]) expect(ours).toContain(said);
    const theirs = await read("client", true);
    for (const said of ["22/12/2026", "Vessel Seen", "Is it in?", "Yes, today.", "The invoice."]) expect(theirs).toContain(said);
    for (const kept of ["Closed by hand", "Duties Hidden", "Ours only", "Ask the agent."]) expect(theirs).not.toContain(kept);
    // Without the Client Inbox, what names no milestone stays there.
    const some = await read("us", false);
    expect(some).toContain("Is it in?");
    expect(some).not.toContain("Yes, today.");
  });
});
