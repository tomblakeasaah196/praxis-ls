"use strict";
/**
 * Group Info and "open this message" (owner, 16 Dec 2026), server half.
 *
 *   A shared photo, a reply's quote and a notification each open the message
 *   they are about, however far back it is. The server reads the thread
 *   THROUGH that message in one page (`through_id`), says what each reply
 *   quotes (`reply_to`), lists a conversation's photos and files with the
 *   message each came in, and a notification links to the message itself.
 *
 *   A group's changes are grey lines drawn between its messages, read in the
 *   same window as the page's calls, never messages of their own.
 *
 * The client half is client/src/features/comms/chat/jump-to-message.test.ts
 * and group-info.test.tsx.
 */
const repo = require("../../src/modules/smartcomm/smartcomm.repo");
const service = require("../../src/modules/smartcomm/smartcomm.service");

const G = "11111111-1111-4111-8111-111111111111";
const OTHER_G = "22222222-2222-4222-8222-222222222222";
const TARGET = "33333333-3333-4333-8333-333333333333";
const HELD = "44444444-4444-4444-8444-444444444444";
const actor = { user_id: "u1" };

function fakeClient({ pageRows = [], messages = {}, reach = 0, events = [], previews = [], shared = [] } = {}) {
  const seen = [];
  return {
    seen,
    query: async (sql, params) => {
      seen.push({ sql, params });
      if (/FROM comms_member WHERE group_id/.test(sql)) return { rows: [{ group_id: G, user_id: "u1" }] };
      if (/^SELECT \* FROM comms_message WHERE group_id/.test(sql)) return { rows: pageRows };
      if (/FROM comms_message WHERE "?message_id"? = \$1/.test(sql)) return { rows: messages[params[0]] ? [messages[params[0]]] : [] };
      if (/count\(\*\)::int AS n FROM comms_message m/.test(sql)) return { rows: [{ n: reach }] };
      if (/FROM comms_group_event e/.test(sql)) return { rows: events };
      if (/left\(m\.body, 280\) AS body/.test(sql)) return { rows: previews };
      if (/FROM comms_attachment a\s+JOIN comms_message msg/.test(sql) && /ORDER BY msg\.created_at DESC/.test(sql)) return { rows: shared };
      return { rows: [] };
    },
  };
}

const at = (s) => new Date(Date.UTC(2026, 11, 16, 9, 0, s));

describe("opening a message however far back (through_id)", () => {
  test("the page is made long enough to reach it, plus ten before it, in one read", async () => {
    const c = fakeClient({
      messages: { [TARGET]: { message_id: TARGET, group_id: G, created_at: at(1) }, [HELD]: { message_id: HELD, group_id: G, created_at: at(50) } },
      reach: 340,
    });
    await service.thread(c, { groupId: G, actor, beforeId: HELD, throughId: TARGET });
    const count = c.seen.find((q) => /count\(\*\)::int AS n FROM comms_message m/.test(q.sql));
    expect(count.params).toEqual([G, TARGET, HELD]);
    const pageRead = c.seen.find((q) => /^SELECT \* FROM comms_message WHERE group_id/.test(q.sql));
    // 340 to reach it + 10 for context, one row past to say whether older exists.
    expect(pageRead.params).toEqual([G, 351, HELD]);
  });

  test("a message close by keeps the usual page", async () => {
    const c = fakeClient({ messages: { [TARGET]: { message_id: TARGET, group_id: G, created_at: at(1) } }, reach: 3 });
    await service.thread(c, { groupId: G, actor, throughId: TARGET });
    const pageRead = c.seen.find((q) => /^SELECT \* FROM comms_message WHERE group_id/.test(q.sql));
    expect(pageRead.params[1]).toBe(51);
  });

  test("never more than 2,000 in one read", async () => {
    const c = fakeClient({ messages: { [TARGET]: { message_id: TARGET, group_id: G, created_at: at(1) } }, reach: 90000 });
    await service.thread(c, { groupId: G, actor, throughId: TARGET });
    const pageRead = c.seen.find((q) => /^SELECT \* FROM comms_message WHERE group_id/.test(q.sql));
    expect(pageRead.params[1]).toBe(2001);
  });

  test("a message of another conversation, or not an id, is not found", async () => {
    const c = fakeClient({ messages: { [TARGET]: { message_id: TARGET, group_id: OTHER_G, created_at: at(1) } } });
    await expect(service.thread(c, { groupId: G, actor, throughId: TARGET })).rejects.toMatchObject({ code: "MESSAGE_NOT_FOUND", status: 404 });
    await expect(service.thread(fakeClient(), { groupId: G, actor, throughId: "nope" })).rejects.toMatchObject({ code: "MESSAGE_NOT_FOUND" });
  });

  test("the count is on (created_at, message_id), the order the thread pages in", async () => {
    const c = fakeClient();
    await repo.countMessagesThrough(c, G, TARGET, null);
    expect(c.seen[0].sql).toMatch(/\(m\.created_at, m\.message_id\) >= \(SELECT t\.created_at, t\.message_id FROM comms_message t WHERE t\.message_id = \$2 AND t\.group_id = \$1\)/);
    expect(c.seen[0].params).toEqual([G, TARGET]);
  });
});

describe("what a reply quotes", () => {
  test("every reply on the page carries its quote, from one read", async () => {
    const c = fakeClient({
      pageRows: [{ message_id: "m-2", group_id: G, created_at: at(2), body: "yes", reply_to_message_id: TARGET }],
      previews: [{ message_id: TARGET, body: "Is the BL in?", deleted_at: null, sender_user_id: "u2", sender_name: "Joel Efala", has_attachment: false, attachment_kind: null }],
    });
    const out = await service.thread(c, { groupId: G, actor });
    expect(out.messages[0].reply_to).toEqual({
      message_id: TARGET, body: "Is the BL in?", deleted: false, sender_user_id: "u2", sender_name: "Joel Efala", has_attachment: false, attachment_kind: null,
    });
    const read = c.seen.find((q) => /left\(m\.body, 280\)/.test(q.sql));
    expect(read.params).toEqual([G, [TARGET]]);
  });

  test("a deleted message's words are not quoted", async () => {
    const map = await repo.replyPreviews(fakeClient({ previews: [{ message_id: TARGET, body: "secret", deleted_at: at(3), has_attachment: false }] }), G, [TARGET]);
    expect(map.get(TARGET)).toMatchObject({ body: null, deleted: true });
  });

  test("no reply, no read", async () => {
    const c = fakeClient();
    expect((await repo.replyPreviews(c, G, [null, undefined])).size).toBe(0);
    expect(c.seen).toHaveLength(0);
  });
});

describe("the group's change lines", () => {
  test("ride on the thread, in the page's window, and are never messages", async () => {
    const ev = { event_id: "e1", kind: "MEMBER_ADDED", actor_name: "JBS Praxis", subject_name: "Joel Efala", created_at: at(5) };
    const c = fakeClient({ pageRows: [], events: [ev] });
    const out = await service.thread(c, { groupId: G, actor });
    expect(out.events).toEqual([ev]);
    expect(out.messages).toEqual([]);
  });

  test("an unknown kind is refused before it is written", async () => {
    await expect(repo.insertGroupEvent(fakeClient(), { groupId: G, kind: "HACKED" })).rejects.toThrow(/Unknown group event kind/);
  });
});

describe("a conversation's photos and files", () => {
  test("each with the message it came in, newest first, membership first", async () => {
    const row = { message_id: TARGET, media_id: "md-1", media_kind: "IMAGE", created_at: at(1) };
    const c = fakeClient({ shared: [row] });
    const out = await service.sharedMedia(c, { groupId: G, kind: "photos", actor });
    expect(out).toMatchObject({ kind: "PHOTOS", items: [row], has_more: false });
    expect(c.seen[0].sql).toMatch(/FROM comms_member WHERE group_id/);
    const list = c.seen.find((q) => /ORDER BY msg\.created_at DESC/.test(q.sql));
    expect(list.sql).toMatch(/md\.kind = 'IMAGE'/);
  });

  test("files are the documents, paged on the message", async () => {
    const c = fakeClient();
    await service.sharedMedia(c, { groupId: G, kind: "FILES", beforeId: TARGET, actor });
    const list = c.seen.find((q) => /ORDER BY msg\.created_at DESC/.test(q.sql));
    expect(list.sql).toMatch(/a\.media_id IS NULL AND a\.vault_id IS NOT NULL/);
    expect(list.sql).toMatch(/\(msg\.created_at, msg\.message_id\) < \(SELECT c\.created_at, c\.message_id FROM comms_message c/);
    expect(list.params).toEqual([G, 61, TARGET]);
  });

  test("a cursor that is not an id is refused", async () => {
    await expect(service.sharedMedia(fakeClient(), { groupId: G, beforeId: "x", actor })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });
});

describe("Group Info's members", () => {
  test("the owner, then the admins, then everyone else, each by name", async () => {
    const c = fakeClient();
    await repo.listMembers(c, G);
    expect(c.seen[0].sql).toMatch(/ORDER BY CASE WHEN g\.created_by = m\.user_id OR m\.member_role = 'OWNER' THEN 0 WHEN m\.member_role = 'ADMIN' THEN 1 ELSE 2 END, u\.full_name/);
    expect(c.seen[0].sql).toMatch(/AS is_creator/);
  });
});
