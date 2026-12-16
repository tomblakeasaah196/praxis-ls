"use strict";
/**
 * The Chat tab audit of 09/12/2026, server half.
 *
 *   K4  the conversation menu: anyone may leave a group; only the person who
 *       made it, and the admins they made (Group Info, 16/12/2026), may rename
 *       it, add or remove people, or archive it. Checked on the SERVER, where
 *       these routes used to check membership alone. There is no Mute
 *       (16/12/2026): everyone is told.
 *   GI  Group Info (16/12/2026): admins, the owner handing over when they
 *       leave, the description, and a grey line for every change.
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
  const rows = new Map(members.map((u, i) => [u, { group_id: G, user_id: u, member_role: u === createdBy ? "OWNER" : "MEMBER", is_pinned: false, joined_at: i }]));
  const seen = [];
  const events = [];
  const client = {
    seen,
    rows,
    group,
    events,
    query: async (sql, params = []) => {
      seen.push({ sql, params });
      if (/^SELECT \* FROM comms_member WHERE group_id = \$1 AND user_id = \$2/.test(sql)) {
        return { rows: rows.has(params[1]) ? [rows.get(params[1])] : [] };
      }
      if (/FROM comms_group WHERE "?group_id"? = \$1/.test(sql)) return { rows: [group] };
      if (/^UPDATE comms_group/.test(sql)) {
        // updateOne: SET "a" = $2, "b" = $3 ... WHERE group_id = $1.
        const cols = [...sql.matchAll(/"?(\w+)"? = \$(\d+)/g)].filter((m) => m[1] !== "group_id");
        for (const [, col, n] of cols) group[col] = params[Number(n) - 1];
        return { rows: [group] };
      }
      if (/^UPDATE comms_member SET member_role/.test(sql)) {
        const row = rows.get(params[1]);
        if (!row) return { rows: [] };
        row.member_role = params[2];
        return { rows: [row] };
      }
      if (/^INSERT INTO comms_group_event/.test(sql)) {
        const ev = { event_id: "e" + events.length, group_id: params[0], kind: params[1], actor_user_id: params[2], subject_user_id: params[3], detail: params[4] };
        events.push(ev);
        return { rows: [ev] };
      }
      if (/FROM comms_member m JOIN app_user u ON u.user_id = m.user_id JOIN comms_group g/.test(sql)) {
        return { rows: [...rows.values()].map((r) => ({ ...r, is_creator: r.user_id === group.created_by })) };
      }
      if (/^SELECT user_id FROM comms_member WHERE group_id = \$1 ORDER BY/.test(sql)) {
        const next = [...rows.values()].sort((a, b) => (a.member_role === "ADMIN" ? 0 : 1) - (b.member_role === "ADMIN" ? 0 : 1) || a.joined_at - b.joined_at)[0];
        return { rows: next ? [{ user_id: next.user_id }] : [] };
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
    const refused = { code: "NOT_GROUP_ADMIN", statusCode: 403, message: "Only the group's admins can change it." };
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

describe("There is no Mute (16/12/2026)", () => {
  test("the notify list is every other member, whatever they once muted", async () => {
    let sql = "";
    const c = { query: async (s) => { sql = s; return { rows: [] }; } };
    await repo.memberUserIds(c, G, CREATOR, { unmutedOnly: true });
    expect(sql).not.toMatch(/is_muted/);
  });

  test("the service has no mute to set", () => {
    expect(service.setMuted).toBeUndefined();
  });
});

describe("GI: admins", () => {
  const ADMIN = OTHER;
  const withAdmin = () => {
    const c = world({ members: [CREATOR, MEMBER, ADMIN] });
    c.rows.get(ADMIN).member_role = "ADMIN";
    return c;
  };

  test("the owner makes a member an admin, and a grey line says so", async () => {
    const c = world();
    await service.setMemberRole(c, { groupId: G, userId: MEMBER, memberRole: "ADMIN", actor: as(CREATOR) });
    expect(c.rows.get(MEMBER).member_role).toBe("ADMIN");
    expect(c.events.map((e) => [e.kind, e.actor_user_id, e.subject_user_id])).toEqual([["ADMIN_GRANTED", CREATOR, MEMBER]]);
    await service.setMemberRole(c, { groupId: G, userId: MEMBER, memberRole: "MEMBER", actor: as(CREATOR) });
    expect(c.rows.get(MEMBER).member_role).toBe("MEMBER");
    expect(c.events[1].kind).toBe("ADMIN_REVOKED");
  });

  test("an admin changes the group and adds and removes members", async () => {
    const c = withAdmin();
    await expect(service.renameChannel(c, { id: G, name: "Ops", actor: as(ADMIN) })).resolves.toMatchObject({ name: "Ops" });
    const NEW = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    await service.addMember(c, { groupId: G, userId: NEW, actor: as(ADMIN) });
    await expect(service.removeMember(c, { groupId: G, userId: MEMBER, actor: as(ADMIN) })).resolves.toEqual({ removed: true });
    expect(c.events.map((e) => e.kind)).toEqual(["RENAMED", "MEMBER_ADDED", "MEMBER_REMOVED"]);
  });

  test("an admin makes no admins, and joins nobody as one", async () => {
    const c = withAdmin();
    await expect(service.setMemberRole(c, { groupId: G, userId: MEMBER, memberRole: "ADMIN", actor: as(ADMIN) }))
      .rejects.toMatchObject({ code: "NOT_GROUP_OWNER" });
    const NEW = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    await service.addMember(c, { groupId: G, userId: NEW, memberRole: "ADMIN", actor: as(ADMIN) });
    expect(c.rows.get(NEW).member_role).toBe("MEMBER");
  });

  test("nobody joins as OWNER, not even through the owner", async () => {
    const c = world();
    await service.addMember(c, { groupId: G, userId: OTHER, memberRole: "OWNER", actor: as(CREATOR) });
    expect(c.rows.get(OTHER).member_role).toBe("MEMBER");
  });

  test("an admin removes no admin and never the owner; the owner removes an admin", async () => {
    const c = withAdmin();
    c.rows.get(MEMBER).member_role = "ADMIN";
    await expect(service.removeMember(c, { groupId: G, userId: MEMBER, actor: as(ADMIN) })).rejects.toMatchObject({ code: "NOT_GROUP_OWNER" });
    await expect(service.removeMember(c, { groupId: G, userId: CREATOR, actor: as(ADMIN) })).rejects.toMatchObject({ code: "GROUP_OWNER" });
    await expect(service.removeMember(c, { groupId: G, userId: MEMBER, actor: as(CREATOR) })).resolves.toEqual({ removed: true });
  });

  test("the owner's own role does not change", async () => {
    const c = world();
    await expect(service.setMemberRole(c, { groupId: G, userId: CREATOR, memberRole: "MEMBER", actor: as(CREATOR) }))
      .rejects.toMatchObject({ code: "GROUP_OWNER" });
  });

  test("the conversation's read says who may manage it and who may make admins", async () => {
    const c = withAdmin();
    const a = await repo.getChannelEnriched(c, G, ADMIN);
    expect([a.can_manage, a.can_manage_admins]).toEqual([true, false]);
    const o = await repo.getChannelEnriched(c, G, CREATOR);
    expect([o.can_manage, o.can_manage_admins]).toEqual([true, true]);
  });
});

describe("GI: the owner leaves", () => {
  test("the group passes to its longest-standing admin", async () => {
    const c = world({ members: [CREATOR, MEMBER, OTHER] });
    c.rows.get(OTHER).member_role = "ADMIN";
    await service.leaveChannel(c, { groupId: G, actor: as(CREATOR) });
    expect(c.rows.get(OTHER).member_role).toBe("OWNER");
    expect(c.events.map((e) => [e.kind, e.subject_user_id])).toEqual([["MEMBER_LEFT", CREATOR], ["OWNER_HANDED", OTHER]]);
  });

  test("with no admin, to its longest-standing member", async () => {
    const c = world({ members: [CREATOR, MEMBER, OTHER] });
    await service.leaveChannel(c, { groupId: G, actor: as(CREATOR) });
    expect(c.rows.get(MEMBER).member_role).toBe("OWNER");
  });

  test("a member leaving hands nothing over", async () => {
    const c = world();
    await service.leaveChannel(c, { groupId: G, actor: as(MEMBER) });
    expect(c.events.map((e) => e.kind)).toEqual(["MEMBER_LEFT"]);
    expect(c.rows.get(CREATOR).member_role).toBe("OWNER");
  });
});

describe("GI: the description", () => {
  test("is set, cleared, and a change only when it changes", async () => {
    const c = world();
    await service.updateGroupInfo(c, { id: G, description: "  Daily ops for the corridor ", actor: as(CREATOR) });
    expect(c.group.topic).toBe("Daily ops for the corridor");
    await service.updateGroupInfo(c, { id: G, description: "Daily ops for the corridor", actor: as(CREATOR) });
    await service.updateGroupInfo(c, { id: G, description: "", actor: as(CREATOR) });
    expect(c.group.topic).toBeNull();
    expect(c.events.map((e) => [e.kind, JSON.parse(e.detail).cleared])).toEqual([["DESCRIPTION_CHANGED", false], ["DESCRIPTION_CHANGED", true]]);
  });

  test("a member may not change it", async () => {
    await expect(service.updateGroupInfo(world(), { id: G, description: "x", actor: as(MEMBER) })).rejects.toMatchObject({ code: "NOT_GROUP_ADMIN" });
  });
});

describe("GI: the group photo", () => {
  test("only an image, and only from an admin", async () => {
    const file = { buffer: Buffer.from("x"), mimetype: "application/pdf" };
    await expect(service.setGroupPhoto(world(), { groupId: G, file, actor: as(CREATOR) })).rejects.toMatchObject({ code: "UNSUPPORTED_IMAGE" });
    await expect(service.setGroupPhoto(world(), { groupId: G, file: { ...file, mimetype: "image/png" }, actor: as(MEMBER) }))
      .rejects.toMatchObject({ code: "NOT_GROUP_ADMIN" });
  });

  test("removing it clears it and draws a line; with none it does nothing", async () => {
    const c = world();
    c.group.avatar_ref = "/media/tenant_t/avatars/group_x.png";
    await service.removeGroupPhoto(c, { groupId: G, actor: as(CREATOR) });
    expect(c.group.avatar_ref).toBeNull();
    await service.removeGroupPhoto(c, { groupId: G, actor: as(CREATOR) });
    expect(c.events.map((e) => e.kind)).toEqual(["PHOTO_REMOVED"]);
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
