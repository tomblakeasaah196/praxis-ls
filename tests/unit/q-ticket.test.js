"use strict";
/**
 * Q tickets (MOD-31) — the rules that keep a client's query in the system and
 * inside their own file.
 *
 * Three things here are security, not features, and each has a way of being got
 * wrong that no reviewer would notice: a client raising a ticket against
 * someone else's dossier, a client posting what the UI called an internal note,
 * and a resolved ticket staying resolved after the client says it is not.
 */
const service = require("../../src/modules/operations/q_ticket/q_ticket.service");

/**
 * A fake tenant client. Records what was inserted and answers the handful of
 * queries the service makes, so the rules can be driven without a database.
 */
function fakeClient({ owns = true, ticket = null } = {}) {
  const inserted = [];
  return {
    inserted,
    async query(sql, params) {
      const text = String(sql);
      // `dossier_visible` (0671), not `dossier`: the ownership check reads the
      // view so a client cannot reach a DRAFT file even by id.
      if (/FROM dossier_visible WHERE dossier_id/.test(text))
        return { rows: owns ? [{ "?column?": 1 }] : [] };
      if (/FROM milestone_instance WHERE milestone_instance_id/.test(text)) {
        return {
          rows: [
            {
              code: "CUSTOMS_RELEASED",
              dossier_id: params[0] === "bad-ms" ? "other-dossier" : "d1",
            },
          ],
        };
      }
      if (
        /^\s*SELECT \* FROM q_ticket WHERE/i.test(text) ||
        /FROM q_ticket\b/.test(text)
      ) {
        return { rows: ticket ? [ticket] : [] };
      }
      if (/INSERT INTO "?q_ticket_reply"?/i.test(text)) {
        inserted.push({ table: "q_ticket_reply", sql: text, params });
        return {
          rows: [
            {
              q_ticket_reply_id: "r1",
              is_internal: /true/.test(String(params)),
            },
          ],
        };
      }
      if (/INSERT INTO "?q_ticket"?/i.test(text)) {
        inserted.push({ table: "q_ticket", sql: text, params });
        return {
          rows: [{ q_ticket_id: "t1", dossier_id: "d1", status: "OPEN" }],
        };
      }
      if (/UPDATE q_ticket SET status/.test(text)) {
        inserted.push({ table: "status", params });
        return { rows: [{ q_ticket_id: "t1", status: params[1] }] };
      }
      return { rows: [] };
    },
  };
}

// The service emits events and audits through the shared helper; neither is
// under test here and both need a real schema.
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => null),
}));

describe("raising a ticket", () => {
  it("refuses a dossier that is not the client's", async () => {
    const c = fakeClient({ owns: false });
    await expect(
      service.raise(c, {
        dossierId: "d1",
        subject: "Nosy",
        clientId: "someone-else",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(c.inserted).toHaveLength(0);
  });

  it("gives the same NOT_FOUND as a missing file, so existence is not disclosed", async () => {
    const c = fakeClient({ owns: false });
    // A distinct FORBIDDEN here would tell an outsider that the id is real.
    await expect(
      service.raise(c, { dossierId: "d1", subject: "x", clientId: "x" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("allows a staff-raised ticket, which carries no clientId", async () => {
    const c = fakeClient();
    const row = await service.raise(c, {
      dossierId: "d1",
      subject: "Phoned in",
    });
    expect(row.q_ticket_id).toBe("t1");
  });

  it("refuses a milestone that belongs to a different file", async () => {
    const c = fakeClient();
    await expect(
      service.raise(c, {
        dossierId: "d1",
        milestoneInstanceId: "bad-ms",
        subject: "x",
      }),
    ).rejects.toMatchObject({ code: "MILESTONE_MISMATCH" });
  });
});

describe("the thread", () => {
  it("never lets a client post an internal note, whatever the payload says", async () => {
    const c = fakeClient({
      ticket: { q_ticket_id: "t1", dossier_id: "d1", status: "OPEN" },
    });
    await service.reply(c, {
      ticketId: "t1",
      body: "hello",
      fromClient: true,
      internal: true,
      clientId: "c1",
    });
    const reply = c.inserted.find((i) => i.table === "q_ticket_reply");
    // params order follows the insert: [ticket, body, is_from_client, is_internal, ...]
    expect(reply.params[2]).toBe(true); // from the client
    expect(reply.params[3]).toBe(false); // internal forced off
  });

  it("moves an OPEN ticket to IN_PROGRESS when we answer", async () => {
    const c = fakeClient({
      ticket: { q_ticket_id: "t1", dossier_id: "d1", status: "OPEN" },
    });
    await service.reply(c, { ticketId: "t1", body: "on it" });
    expect(c.inserted.find((i) => i.table === "status").params[1]).toBe(
      "IN_PROGRESS",
    );
  });

  it("reopens a RESOLVED ticket when the client replies to it", async () => {
    const c = fakeClient({
      ticket: { q_ticket_id: "t1", dossier_id: "d1", status: "RESOLVED" },
    });
    await service.reply(c, {
      ticketId: "t1",
      body: "still not released",
      fromClient: true,
      clientId: "c1",
    });
    // Closing a query the client does not consider closed is how a ticket
    // system stops reflecting reality.
    expect(c.inserted.find((i) => i.table === "status").params[1]).toBe("OPEN");
  });

  it("leaves a RESOLVED ticket alone when WE add a closing note", async () => {
    const c = fakeClient({
      ticket: { q_ticket_id: "t1", dossier_id: "d1", status: "RESOLVED" },
    });
    await service.reply(c, {
      ticketId: "t1",
      body: "for the record",
      internal: true,
    });
    expect(c.inserted.find((i) => i.table === "status")).toBeUndefined();
  });
});

describe("reading a ticket", () => {
  const ticket = { q_ticket_id: "t1", dossier_id: "d1", status: "OPEN" };

  it("hides internal notes from the client's view", async () => {
    const c = fakeClient({ ticket });
    c.query = async (sql) => {
      if (/FROM q_ticket_reply/.test(String(sql))) {
        return {
          rows: [
            { q_ticket_reply_id: "r1", body: "public", is_internal: false, author_name: "A Colleague" },
            {
              q_ticket_reply_id: "r2",
              body: "red channel, do not tell them",
              is_internal: true,
            },
          ],
        };
      }
      if (/FROM dossier WHERE dossier_id/.test(String(sql)))
        return { rows: [{ ok: 1 }] };
      return { rows: [ticket] };
    };
    const forClient = await service.detail(c, {
      ticketId: "t1",
      clientId: "c1",
      forClient: true,
    });
    const forStaff = await service.detail(c, { ticketId: "t1" });
    expect(forClient.replies.map((r) => r.body)).toEqual(["public"]);
    expect(forStaff.replies).toHaveLength(2);
    // Who answered is for the desk: the client reads the company's reply.
    expect(forStaff.replies[0].author_name).toBe("A Colleague");
    expect(forClient.replies[0]).not.toHaveProperty("author_name");
  });

  it("reads the file and the stage with the ticket, so its window can name them", async () => {
    const seen = [];
    const c = {
      query: async (sql) => {
        seen.push(String(sql));
        return /FROM q_ticket_reply/.test(String(sql))
          ? { rows: [] }
          : { rows: [{ ...ticket, dossier_ref: "FILE-1", milestone_label: "Dédouanement", milestone_label_en: "Customs clearance" }] };
      },
    };
    const { ticket: read } = await service.detail(c, { ticketId: "t1" });
    expect(read).toMatchObject({ dossier_ref: "FILE-1", milestone_label_en: "Customs clearance" });
    expect(seen[0]).toMatch(/dossier_visible/);
  });
});

describe("the list", () => {
  const sqlFor = async (q) => {
    const seen = [];
    await service.list({ query: async (sql) => (seen.push(String(sql)), { rows: [] }) }, q);
    return seen[0];
  };

  it("leaves answered queries out of the queue", async () => {
    expect(await sqlFor({})).toMatch(/t\.status <> 'RESOLVED'/);
    // `?include_resolved=false` arrives as a string, and a string is true.
    expect(await sqlFor({ include_resolved: "false" })).toMatch(/t\.status <> 'RESOLVED'/);
  });

  it("keeps them on a file that asks for them, after the ones still open", async () => {
    const sql = await sqlFor({ dossier_id: "d1", include_resolved: "true" });
    expect(sql).not.toMatch(/t\.status <> 'RESOLVED'/);
    expect(sql).toMatch(/ORDER BY \(t\.status = 'RESOLVED'\), t\.created_at DESC/);
  });
});

describe("what a client asks about a stage from the portal", () => {
  const D = "11111111-1111-4111-8111-111111111111";
  const M = "22222222-2222-4222-8222-222222222222";
  const asked = (over = {}) => ({
    dossier_id: D, milestone_instance_id: M, client_id: "c1", message_id: "m1", body: "When is customs done?",
    created_at: "2026-12-26T10:00:00Z", raised_by_email: "buyer@example.test", dossier_ref: "PRX-1",
    milestone_label: "Mainlevée", milestone_label_en: "Customs release", milestone_code: "CUSTOMS", stage_off: false, answered: false, ...over,
  });
  /** A tenant database holding these questions and these logged queries. */
  const db = ({ questions = [], tickets = [], rows = [] } = {}) => {
    const seen = [];
    return {
      seen,
      async query(sql, params) {
        const text = String(sql);
        seen.push({ text, params });
        if (/DISTINCT ON \(m\.dossier_id, m\.milestone_instance_id\)/.test(text)) {
          return { rows: questions.filter((q) => params[2] || !q.answered) };
        }
        if (/COUNT\(\*\)::int AS count/.test(text)) return { rows: [{ count: tickets.length, open: tickets.filter((t) => t.status !== "RESOLVED").length }] };
        if (/FROM q_ticket t/.test(text)) return { rows: tickets };
        if (/FROM client_message m/.test(text)) return { rows };
        return { rows: [] };
      },
    };
  };

  it("is in the file's list with the stage's name, before what is closed", async () => {
    const closed = { q_ticket_id: "t1", status: "RESOLVED", subject: "Invoice copy", created_at: "2026-12-27T10:00:00Z" };
    const list = await service.list(db({ questions: [asked()], tickets: [closed] }), { dossier_id: D, include_resolved: "true" });
    expect(list.map((r) => r.subject)).toEqual(["When is customs done?", "Invoice copy"]);
    expect(list[0]).toMatchObject({ q_ticket_id: null, milestone_instance_id: M, milestone_label_en: "Customs release", status: "OPEN", raised_by: "buyer@example.test" });
  });

  it("leaves the queue across the files once it is answered, and stays on its file", async () => {
    const answered = db({ questions: [asked({ answered: true })] });
    expect(await service.list(answered, {})).toEqual([]);
    expect((await service.list(answered, { dossier_id: D, include_resolved: "true" }))[0].status).toBe("ANSWERED");
  });

  it("keeps the question of a stage taken off the file, named as it was", async () => {
    const c = db({ questions: [asked({ stage_off: true })] });
    const [row] = await service.list(c, { dossier_id: D, include_resolved: "true" });
    expect(row).toMatchObject({ stage_off: true, milestone_label: "Mainlevée" });
    // The name comes from the stages taken off, and the stage is not required to exist.
    const sql = c.seen.find((q) => /DISTINCT ON/.test(q.text)).text;
    expect(sql).toMatch(/LEFT JOIN milestone_instance mi/);
    expect(sql).toMatch(/LEFT JOIN milestone_taken_off o/);
  });

  it("counts on the file and before it closes, beside the logged queries", async () => {
    const repo = require("../../src/modules/operations/q_ticket/q_ticket.repo");
    const c = db({ questions: [asked(), asked({ answered: true })], tickets: [{ status: "RESOLVED" }] });
    expect(await repo.countOn(c, D)).toEqual({ count: 3, open: 1 });
  });

  it("answers only a stage a client asked about", async () => {
    await expect(service.stageThread(db(), { dossierId: D, milestoneId: M })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.stageReply(db(), { dossierId: D, milestoneId: M, body: "Tomorrow" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("opens that stage's messages alone, and says when the answer is elsewhere in the conversation", async () => {
    const message = { message_id: "m1", direction: "CLIENT", body: "When is customs done?", milestone_instance_id: M, milestone_label: "Mainlevée" };
    const c = db({ questions: [asked({ answered: true })], rows: [message] });
    const thread = await service.stageThread(c, { dossierId: D, milestoneId: M });
    expect(thread.messages).toHaveLength(1);
    expect(thread.answered_elsewhere).toBe(true);
    const read = c.seen.find((q) => /FROM client_message m/.test(q.text) && !/DISTINCT ON/.test(q.text));
    expect(read.text).toMatch(/m\.milestone_instance_id = \$/);
    expect(read.params).toContain(M);
  });
});
