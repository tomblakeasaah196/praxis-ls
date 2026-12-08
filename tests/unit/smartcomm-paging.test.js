"use strict";
/**
 * Paging Smart Comms (8 Dec 2026). A chat showed its latest 50 messages and
 * nothing before them, and the conversation list showed 50 conversations and
 * nothing after them. Both page now; these pin the server half. The client
 * half is client/src/features/comms/chat/thread-pages.test.ts and
 * channel-pages.test.ts.
 */
const repo = require("../../src/modules/smartcomm/smartcomm.repo");
const service = require("../../src/modules/smartcomm/smartcomm.service");

const G = "11111111-1111-4111-8111-111111111111";
const OTHER_G = "22222222-2222-4222-8222-222222222222";
const M = "33333333-3333-4333-8333-333333333333";
const actor = { user_id: "u1" };

function msg(i) {
  return { message_id: `m-${i}`, group_id: G, created_at: new Date(Date.UTC(2026, 11, 8, 9, 0, i)), body: `#${i}` };
}

/** Answers by the shape of the SQL; records every statement it was sent. */
function fakeClient({ pageRows = [], cursorRow = null } = {}) {
  const seen = [];
  return {
    seen,
    query: async (sql, params) => {
      seen.push({ sql, params });
      if (/FROM comms_member WHERE group_id/.test(sql)) return { rows: [{ group_id: G, user_id: "u1" }] };
      if (/^SELECT \* FROM comms_message WHERE group_id/.test(sql)) return { rows: pageRows };
      if (/FROM comms_message WHERE "?message_id"? = \$1/.test(sql)) return { rows: cursorRow ? [cursorRow] : [] };
      return { rows: [] };
    },
  };
}

describe("a page of a conversation", () => {
  test("reads one row past the limit, newest first, and says whether an older page exists", async () => {
    const newestFirst = Array.from({ length: 51 }, (_, i) => msg(51 - i));
    const c = fakeClient({ pageRows: newestFirst });
    const page = await repo.listMessagesPage(c, G, { limit: 50 });
    expect(c.seen[0].params[1]).toBe(51);
    expect(c.seen[0].sql).toMatch(/ORDER BY created_at DESC, message_id DESC LIMIT \$2/);
    expect(page.hasMore).toBe(true);
    expect(page.messages).toHaveLength(50);
    // Chronological, and the 51st (the oldest) is not on the page.
    expect(page.messages[0].message_id).toBe("m-2");
    expect(page.messages[49].message_id).toBe("m-51");
  });

  test("the last page says there is nothing older", async () => {
    const c = fakeClient({ pageRows: [msg(2), msg(1)] });
    const page = await repo.listMessagesPage(c, G, { limit: 50 });
    expect(page.hasMore).toBe(false);
    expect(page.messages.map((m) => m.message_id)).toEqual(["m-1", "m-2"]);
  });

  /* The time a bubble carries has been through JSON (milliseconds), the column
     keeps microseconds, and a forward writes several rows at one now(). Paging
     on the time alone lost messages at a page boundary; the cursor is the
     message, compared on (created_at, message_id) inside SQL. */
  test("pages on the message, at full precision, never on a time read back from JSON", async () => {
    const c = fakeClient();
    await repo.listMessagesPage(c, G, { limit: 50, beforeId: M });
    expect(c.seen[0].sql).toMatch(
      /\(created_at, message_id\) < \(SELECT c\.created_at, c\.message_id FROM comms_message c WHERE c\.message_id = \$3 AND c\.group_id = \$1\)/,
    );
    expect(c.seen[0].params).toEqual([G, 51, M]);
  });

  test("the limit is clamped to 200", async () => {
    const c = fakeClient();
    await repo.listMessagesPage(c, G, { limit: 5000 });
    expect(c.seen[0].params[1]).toBe(201);
  });

  test("listMessages still answers an array, for the export that reads it", async () => {
    const out = await repo.listMessages(fakeClient({ pageRows: [msg(1)] }), G, { limit: 200 });
    expect(Array.isArray(out)).toBe(true);
  });
});

describe("the thread read", () => {
  test("carries has_more", async () => {
    const full = await service.thread(fakeClient({ pageRows: Array.from({ length: 51 }, (_, i) => msg(51 - i)) }), { groupId: G, actor });
    expect(full.has_more).toBe(true);
    expect(full.messages).toHaveLength(50);
    const last = await service.thread(fakeClient({ pageRows: [msg(1)] }), { groupId: G, actor });
    expect(last.has_more).toBe(false);
  });

  test("an older page is read before the message the reader holds", async () => {
    const c = fakeClient({ cursorRow: { ...msg(60), message_id: M } });
    const out = await service.thread(c, { groupId: G, actor, beforeId: M });
    const pageRead = c.seen.find((q) => /^SELECT \* FROM comms_message WHERE group_id/.test(q.sql));
    expect(pageRead.params).toEqual([G, 51, M]);
    // History: no call-summary drafts pinned on an older page.
    expect(out.pending_call_summaries).toEqual([]);
  });

  test("a cursor from another conversation is refused, not answered with an empty page", async () => {
    const c = fakeClient({ cursorRow: { ...msg(1), message_id: M, group_id: OTHER_G } });
    await expect(service.thread(c, { groupId: G, actor, beforeId: M })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });

  test("a cursor that is not a message id is refused before it reaches SQL", async () => {
    const c = fakeClient();
    await expect(service.thread(c, { groupId: G, actor, beforeId: "not-a-uuid" })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    expect(c.seen.some((q) => /FROM comms_message WHERE "?message_id"? = \$1/.test(q.sql))).toBe(false);
  });
});

describe("the conversation list", () => {
  const read = async (q) => {
    const c = fakeClient();
    await repo.listChannelsForUser(c, "u1", q);
    return c.seen[0];
  };

  test("every row carries its place in the order, at microsecond precision", async () => {
    const { sql } = await read({});
    expect(sql).toMatch(/to_char\(GREATEST\(lmt\.created_at, lc\.started_at, g\.created_at\) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS\.US'\)/);
    expect(sql).toMatch(/AS list_cursor/);
  });

  test("?after= starts after that row, whatever moved above it", async () => {
    const { sql, params } = await read({ after: `0|2026-12-08T09:00:00.123456|${G}`, limit: "50" });
    expect(params).toEqual(["u1", 50, 0, 0, "2026-12-08T09:00:00.123456", G]);
    expect(sql).toMatch(/m\.is_pinned::int < \$4 OR \(m\.is_pinned::int = \$4 AND \(GREATEST\(.*\) < \(\$5::timestamp AT TIME ZONE 'UTC'\)/);
    expect(sql).toMatch(/g\.group_id > \$6::uuid/);
  });

  test("a cursor the server did not write is refused", async () => {
    await expect(read({ after: "1|yesterday|x" })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    await expect(read({ after: "0|2026-12-08T09:00:00.123Z|" + G })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });

  test("?q= searches every conversation, folded, with LIKE wildcards escaped", async () => {
    const { sql, params } = await read({ q: "  50%_off\\ " });
    expect(params[3]).toBe("%50\\%\\_off\\\\%");
    expect(sql).toMatch(/search_fold\(g\.name\) LIKE search_fold\(\$4\)/);
    expect(sql).toMatch(/search_fold\(partner\.full_name\) LIKE search_fold\(\$4\)/);
    expect(sql).toMatch(/search_fold\(g\.topic\) LIKE search_fold\(\$4\)/);
  });

  test("a repeated query-string value reads the first", async () => {
    const { params } = await read({ q: ["tim", "x"] });
    expect(params[3]).toBe("%tim%");
  });

  test("no cursor and no term is the first page, as before", async () => {
    const { sql, params } = await read({});
    expect(params).toEqual(["u1", 50, 0]);
    expect(sql).toMatch(/WHERE g\.status = 'ACTIVE' ORDER BY m\.is_pinned DESC/);
  });
});
