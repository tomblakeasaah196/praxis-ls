"use strict";
/**
 * The Chat tab audit of 09/12/2026, server half.
 *
 *   K4  the conversation menu: anyone may leave a group; only the person who
 *       made it may rename it, add or remove people, or archive it. Checked on
 *       the SERVER, where these routes used to check membership alone.
 *       Mute stops the notifications it promises to stop.
 *   K1  a document sent in chat is downloaded through chat by anyone in a
 *       conversation that carries it, Vault or not; a person cannot attach a
 *       document chat never showed them (which would make that download a way
 *       into the Vault).
 *   K2  colleagues are searched on the server, the reader is not among them
 *       (K3), and a thread names its senders from its own payload.
 *   K18 the words a person reads.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
  resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  fetchBytes: jest.fn(async (_c, id) => ({ doc: { doc_id: id, storage_path: "x/a.pdf" }, buffer: Buffer.from("%PDF") })),
  createDocument: jest.fn(),
}));

const service = require("../../src/modules/smartcomm/smartcomm.service");
const repo = require("../../src/modules/smartcomm/smartcomm.repo");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");

const G = "11111111-1111-4111-8111-111111111111";
const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DOC = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

/** A conversation in memory, answered by the shape of the SQL. */
function world({ kind = "DEPARTMENT", createdBy = CREATOR, members = [CREATOR, MEMBER], reachable = true } = {}) {
  const group = { group_id: G, kind, name: "Douala corridor", created_by: createdBy, status: "ACTIVE" };
  const rows = new Map(members.map((u) => [u, { group_id: G, user_id: u, member_role: u === createdBy ? "OWNER" : "MEMBER", is_pinned: false, is_muted: false }]));
  const seen = [];
  const client = {
    seen,
    rows,
    group,
    query: async (sql, params = []) => {
      seen.push({ sql, params });
      if (/^SELECT \* FROM comms_member WHERE group_id = \$1 AND user_id = \$2/.test(sql)) {
        return { rows: rows.has(params[1]) ? [rows.get(params[1])] : [] };
      }
      if (/FROM comms_group WHERE "?group_id"? = \$1/.test(sql)) return { rows: [group] };
      if (/^UPDATE comms_group/.test(sql)) {
        Object.assign(group, { name: params.find((p) => typeof p === "string" && p !== G) || group.name });
        return { rows: [group] };
      }
      if (/^DELETE FROM comms_member/.test(sql)) {
        const had = rows.delete(params[1]);
        return { rows: [], rowCount: had ? 1 : 0 };
      }
      if (/^INSERT INTO comms_member/.test(sql)) {
        const row = { group_id: G, user_id: params[1], member_role: params[2] };
        rows.set(params[1], row);
        return { rows: [row] };
      }
      if (/COUNT\(\*\)::int AS members/.test(sql)) return { rows: [{ members: rows.size }] };
      if (/COUNT\(\*\)::int AS messages/.test(sql)) return { rows: [{ messages: 0 }] };
      if (/FROM document_vault d/.test(sql)) return { rows: reachable ? [{ doc_id: params[0], filename: "BL 2026-114.pdf" }] : [] };
      return { rows: [] };
    },
  };
  return client;
}
const as = (user_id) => ({ user_id });

describe("K4: who may change a group", () => {
  test("the person who made it may rename it", async () => {
    const c = world();
    const g = await service.renameChannel(c, { id: G, name: "  Douala ops  ", actor: as(CREATOR) });
    expect(g.name).toBe("Douala ops");
  });

  test("anyone else in it may not rename it, add, remove or archive", async () => {
    const c = world();
    const refused = { code: "NOT_GROUP_OWNER", statusCode: 403, message: "Only the person who made this group can change it." };
    await expect(service.renameChannel(c, { id: G, name: "Mine now", actor: as(MEMBER) })).rejects.toMatchObject({ code: refused.code });
    await expect(service.addMember(c, { groupId: G, userId: OTHER, actor: as(MEMBER) })).rejects.toMatchObject({ code: refused.code });
    await expect(service.removeMember(c, { groupId: G, userId: CREATOR, actor: as(MEMBER) })).rejects.toMatchObject({ code: refused.code });
    await expect(service.setArchived(c, { id: G, archived: true, actor: as(MEMBER) })).rejects.toMatchObject({ code: refused.code });
    await expect(service.renameChannel(c, { id: G, name: "x", actor: as(MEMBER) })).rejects.toThrow(refused.message);
    expect(c.rows.has(CREATOR)).toBe(true);
  });

  test("someone outside it is told plainly", async () => {
    const c = world();
    await expect(service.addMember(c, { groupId: G, userId: OTHER, actor: as(OTHER) })).rejects.toThrow("You are not in this conversation.");
  });

  test("the creator adds and removes people", async () => {
    const c = world();
    await service.addMember(c, { groupId: G, userId: OTHER, actor: as(CREATOR) });
    expect(c.rows.get(OTHER).member_role).toBe("MEMBER");
    const out = await service.removeMember(c, { groupId: G, userId: MEMBER, actor: as(CREATOR) });
    expect(out).toEqual({ removed: true });
    expect(c.rows.has(MEMBER)).toBe(false);
  });

  test("adding someone already in it does not demote them", async () => {
    const c = world();
    await service.addMember(c, { groupId: G, userId: CREATOR, actor: as(CREATOR) });
    expect(c.rows.get(CREATOR).member_role).toBe("OWNER");
    expect(c.seen.some((q) => /^INSERT INTO comms_member/.test(q.sql))).toBe(false);
  });

  test("a group the system opened is managed by its OWNER member", async () => {
    const c = world({ createdBy: null });
    c.rows.get(MEMBER).member_role = "OWNER";
    await expect(service.renameChannel(c, { id: G, name: "Ops", actor: as(MEMBER) })).resolves.toBeTruthy();
  });

  test("a direct conversation has no name to change and no third person", async () => {
    const c = world({ kind: "DIRECT" });
    await expect(service.renameChannel(c, { id: G, name: "x", actor: as(CREATOR) })).rejects.toMatchObject({ code: "DIRECT_CONVERSATION" });
    await expect(service.addMember(c, { groupId: G, userId: OTHER, actor: as(CREATOR) })).rejects.toMatchObject({ code: "DIRECT_CONVERSATION" });
  });
});

describe("K4: anyone may leave a group", () => {
  test("a member leaves", async () => {
    const c = world();
    await expect(service.leaveChannel(c, { groupId: G, actor: as(MEMBER) })).resolves.toEqual({ left: true });
    expect(c.rows.has(MEMBER)).toBe(false);
  });

  test("removing yourself is leaving, and needs no creator", async () => {
    const c = world();
    await expect(service.removeMember(c, { groupId: G, userId: MEMBER, actor: as(MEMBER) })).resolves.toEqual({ left: true });
  });

  test("not a direct conversation", async () => {
    const c = world({ kind: "DIRECT" });
    await expect(service.leaveChannel(c, { groupId: G, actor: as(MEMBER) })).rejects.toMatchObject({ code: "DIRECT_CONVERSATION" });
    expect(c.rows.has(MEMBER)).toBe(true);
  });
});

describe("K4: the conversation's own read says who may manage it", () => {
  test("can_manage for the creator, not for a member, never on a direct one", async () => {
    expect((await repo.getChannelEnriched(world(), G, CREATOR)).can_manage).toBe(true);
    expect((await repo.getChannelEnriched(world(), G, MEMBER)).can_manage).toBe(false);
    expect((await repo.getChannelEnriched(world({ kind: "DIRECT" }), G, CREATOR)).can_manage).toBe(false);
  });
});

describe("K4: Mute stops the notifications", () => {
  test("the notify list leaves out members who muted; the delivery list does not", async () => {
    let sql = "";
    const c = { query: async (s) => { sql = s; return { rows: [] }; } };
    await repo.memberUserIds(c, G, CREATOR, { unmutedOnly: true });
    expect(sql).toMatch(/is_muted IS NOT TRUE/);
    await repo.memberUserIds(c, G, CREATOR);
    expect(sql).not.toMatch(/is_muted/);
  });
});

describe("K1: a conversation's files, Vault or not", () => {
  beforeEach(() => vault.fetchBytes.mockClear());

  test("someone a conversation showed the file to gets its bytes and its name", async () => {
    const out = await service.chatFile(world(), { vaultId: DOC, actor: as(MEMBER) });
    expect(vault.fetchBytes).toHaveBeenCalledWith(expect.anything(), DOC);
    expect(out.filename).toBe("BL 2026-114.pdf");
    expect(out.buffer.toString()).toBe("%PDF");
  });

  test("anyone else gets nothing, and is told so", async () => {
    await expect(service.chatFile(world({ reachable: false }), { vaultId: DOC, actor: as(OTHER) }))
      .rejects.toMatchObject({ code: "NOT_FOUND", message: "That file is not in a conversation you are in." });
    expect(vault.fetchBytes).not.toHaveBeenCalled();
  });

  test("reach is a message carrying it in a conversation the person is in, or its home conversation", async () => {
    let seen = null;
    await repo.chatFileFor({ query: async (sql, params) => { seen = { sql, params }; return { rows: [] }; } }, DOC, MEMBER);
    expect(seen.params).toEqual([DOC, MEMBER]);
    expect(seen.sql).toMatch(/comms_attachment a\s+JOIN comms_message m ON m\.message_id = a\.message_id AND m\.deleted_at IS NULL/);
    expect(seen.sql).toMatch(/JOIN comms_member cm ON cm\.group_id = m\.group_id AND cm\.user_id = \$2/);
    expect(seen.sql).toMatch(/d\.entity_ref = 'comms_group:' \|\| cm\.group_id::text/);
  });

  test("a person cannot attach a document chat never showed them", async () => {
    const c = world({ reachable: false });
    await expect(service.postMessage(c, {
      groupId: G, body: "here", actor: as(MEMBER), fromPerson: true,
      attachments: [{ attachment_kind: "VAULT", vault_id: DOC }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "That file is not in a conversation you are in." });
    expect(c.seen.some((q) => /INSERT INTO comms_message/.test(q.sql))).toBe(false);
  });
});

describe("K2/K3: colleagues are searched on the server", () => {
  test("the search and the reader's own exclusion are in the SQL", async () => {
    let seen = null;
    await repo.listColleagues({ query: async (sql, params) => { seen = { sql, params }; return { rows: [] }; } }, { q: "awa", limit: "20" }, { excludeUserId: MEMBER });
    expect(seen.params).toEqual([20, 0, MEMBER, "%awa%"]);
    expect(seen.sql).toMatch(/u\.user_id <> \$3/);
    expect(seen.sql).toMatch(/search_fold\(u\.full_name\) LIKE search_fold\(\$4\)/);
  });

  test("the service passes the reader to leave out", async () => {
    let seen = null;
    await service.colleagues({ query: async (sql, params) => { seen = params; return { rows: [] }; } }, {}, as(MEMBER));
    expect(seen).toContain(MEMBER);
  });

  test("a thread names every sender from its own payload", async () => {
    const msg = { message_id: "m-1", group_id: G, sender_user_id: OTHER, body: "hello", created_at: new Date() };
    const c = {
      query: async (sql) => {
        if (/FROM comms_member WHERE group_id = \$1 AND user_id = \$2/.test(sql)) return { rows: [{ group_id: G, user_id: MEMBER }] };
        if (/^SELECT \* FROM comms_message WHERE group_id/.test(sql)) return { rows: [msg] };
        if (/FROM app_user WHERE user_id = ANY/.test(sql)) return { rows: [{ user_id: OTHER, full_name: "Awa Ndiaye" }] };
        return { rows: [] };
      },
    };
    const page = await service.thread(c, { groupId: G, actor: as(MEMBER) });
    expect(page.messages[0].sender_name).toBe("Awa Ndiaye");
  });
});
