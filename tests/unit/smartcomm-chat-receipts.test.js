"use strict";
/**
 * Smart Comms chat receipts (15030, owner decisions of 8 Dec 2026), the
 * service and socket wiring. The SQL itself runs on the real schema in
 * tests/integration/smartcomm-chat-receipts.test.js.
 */
const mockPublish = jest.fn();
const mockOnline = { value: {} };
jest.mock("../../src/realtime", () => ({
  publish: (...a) => mockPublish(...a),
  publishToUser: jest.fn(),
}));
jest.mock("../../src/config/request-context", () => ({
  getTenant: () => "acme",
  getEnv: () => "sandbox",
}));
jest.mock("../../src/config/redis", () => ({ getClient: () => ({}) }));
jest.mock("../../src/modules/smartcomm/smartcomm.presence", () => ({
  onlineMap: jest.fn(async () => mockOnline.value),
}));

const receipts = require("../../src/modules/smartcomm/smartcomm.receipts");
const service = require("../../src/modules/smartcomm/smartcomm.service");
const presence = require("../../src/modules/smartcomm/smartcomm.presence");

beforeEach(() => {
  mockPublish.mockClear();
  mockOnline.value = {};
});

const T = (min) => new Date(Date.UTC(2026, 11, 8, 11, 0) + min * 60000).toISOString();

describe("deriveDelivery: the ticks on a page", () => {
  const msg = (over) => ({ message_id: "m1", sender_user_id: "me", created_at: T(0), ...over });
  const member = (user_id, over = {}) => ({ user_id, joined_at: T(-100), last_delivered_at: null, last_read_at: null, ...over });

  test("only the viewer's own messages get a state", () => {
    const theirs = msg({ sender_user_id: "tim" });
    const [out] = receipts.deriveDelivery([theirs], [member("me"), member("tim")], "me");
    expect(out).toBe(theirs);
  });

  test("sent, delivered, read: read implies delivered", () => {
    const one = (tim) => receipts.deriveDelivery([msg()], [member("me"), member("tim", tim)], "me")[0].delivery;
    expect(one({})).toBe("SENT");
    expect(one({ last_delivered_at: T(-1) })).toBe("SENT"); // delivered BEFORE the message: not this one
    expect(one({ last_delivered_at: T(1) })).toBe("DELIVERED");
    expect(one({ last_read_at: T(2) })).toBe("READ");
  });

  test("a group needs everyone who was there when it was sent", () => {
    const members = [
      member("me"),
      member("a", { last_read_at: T(1) }),
      member("b", { last_delivered_at: T(1) }),
      member("late", { joined_at: T(5) }),
    ];
    expect(receipts.deriveDelivery([msg()], members, "me")[0].delivery).toBe("DELIVERED");
    members[2].last_read_at = T(3);
    expect(receipts.deriveDelivery([msg()], members, "me")[0].delivery).toBe("READ");
  });

  test("alone in a conversation, stored is all there is", () => {
    expect(receipts.deriveDelivery([msg()], [member("me")], "me")[0].delivery).toBe("SENT");
  });
});

describe("delivered: online recipients at send, everyone else on connect", () => {
  test("only the recipients whose device is reachable are marked, and only moved ones are announced", async () => {
    mockOnline.value = { tim: true, joel: false, ana: true };
    const updates = [];
    const client = {
      query: async (sql, params) => {
        if (/^UPDATE comms_member m SET last_delivered_at/.test(sql)) {
          updates.push(params);
          // Ana already had everything: nothing moves for her.
          return { rows: params[0] === "tim" ? [{ group_id: "g1" }] : [] };
        }
        return { rows: [] };
      },
    };
    const reached = await receipts.deliverToOnline(client, {
      groupId: "g1", recipients: ["tim", "joel", "ana"], slug: "acme", env: "live", publish: mockPublish,
    });
    expect(presence.onlineMap).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ slug: "acme", env: "live", userIds: ["tim", "joel", "ana"] }));
    expect(updates.map((p) => p[0])).toEqual(["tim", "ana"]);
    expect(updates[0]).toEqual(["tim", "g1"]);
    expect(reached).toEqual(["tim"]);
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockPublish).toHaveBeenCalledWith("g1", "comms:receipt", { group_id: "g1", user_id: "tim", kind: "DELIVERED" });
  });

  test("presence being away costs the tick, never the send", async () => {
    presence.onlineMap.mockRejectedValueOnce(new Error("redis down"));
    const out = await receipts.deliverToOnline({ query: jest.fn() }, {
      groupId: "g1", recipients: ["tim"], slug: "acme", env: "live", publish: mockPublish,
    });
    expect(out).toEqual([]);
    expect(mockPublish).not.toHaveBeenCalled();
  });

  test("on connect, every conversation that moved is told", async () => {
    const client = { query: async (sql) => (/^UPDATE comms_member m/.test(sql) ? { rows: [{ group_id: "g1" }, { group_id: "g2" }] } : { rows: [] }) };
    await receipts.deliverAll(client, { userId: "tim", publish: mockPublish });
    expect(mockPublish.mock.calls.map((c) => c[0])).toEqual(["g1", "g2"]);
  });
});

describe("read: published only when it changed something", () => {
  function readClient(advanced) {
    const seen = [];
    return {
      seen,
      query: async (sql) => {
        seen.push(sql);
        if (/FROM comms_member WHERE group_id = \$1 AND user_id = \$2/.test(sql)) return { rows: [{ group_id: "g1", user_id: "tim" }] };
        if (/AS advanced FROM comms_member m/.test(sql)) return { rows: [{ advanced }] };
        return { rows: [] };
      },
    };
  }

  test("a read that moves past an unread message turns the sender's ticks", async () => {
    const c = readClient(true);
    await service.markRead(c, { groupId: "g1", actor: { user_id: "tim" } });
    const events = mockPublish.mock.calls.map((x) => x[3]);
    expect(events).toEqual(["comms:read", "comms:receipt"]);
    // The ambient context says TEST, and the receipt still goes to the LIVE
    // room: chat is real in both modes (smartcomm.env.js), so the sender's
    // ticks turn whichever mode either person has on screen.
    expect(mockPublish).toHaveBeenLastCalledWith("acme", "live", "g1", "comms:receipt", { group_id: "g1", user_id: "tim", kind: "READ" });
    expect(c.seen.some((s) => /INSERT INTO comms_receipt_mark .* 'READ'/.test(s))).toBe(true);
  });

  test("a read with nothing new logs nothing and turns nothing", async () => {
    const c = readClient(false);
    await service.markRead(c, { groupId: "g1", actor: { user_id: "tim" } });
    expect(mockPublish.mock.calls.map((x) => x[3])).toEqual(["comms:read"]);
    expect(c.seen.some((s) => /comms_receipt_mark/.test(s))).toBe(false);
  });
});

describe("Message Info", () => {
  const client = (sender) => ({
    query: async (sql) => {
      if (/FROM comms_message WHERE "?message_id"? = \$1/.test(sql)) return { rows: [{ message_id: "m1", group_id: "g1", sender_user_id: sender, created_at: T(0) }] };
      if (/FROM comms_member WHERE group_id = \$1 AND user_id = \$2/.test(sql)) return { rows: [{ group_id: "g1" }] };
      if (/FROM comms_member m JOIN app_user u/.test(sql)) {
        return { rows: [
          { user_id: "a", full_name: "Alice", is_delivered: true, is_read: true, delivered_at: T(1), read_at: T(2) },
          { user_id: "b", full_name: "Bob", is_delivered: false, is_read: false, delivered_at: null, read_at: null },
        ] };
      }
      return { rows: [] };
    },
  });

  test("is for the sender only", async () => {
    await expect(service.messageInfo(client("someone-else"), { messageId: "m1", actor: { user_id: "me" } }))
      .rejects.toMatchObject({ code: "NOT_YOURS" });
  });

  test("lists who has it and who has read it", async () => {
    const out = await service.messageInfo(client("me"), { messageId: "m1", actor: { user_id: "me" } });
    expect(out.members).toEqual([
      expect.objectContaining({ user_id: "a", delivered: true, read: true, read_at: T(2) }),
      expect.objectContaining({ user_id: "b", delivered: false, read: false, delivered_at: null, read_at: null }),
    ]);
  });
});

describe("idempotent send", () => {
  test("a retried client_ref returns the stored message and writes nothing", async () => {
    const seen = [];
    const stored = { message_id: "m1", group_id: "g1", client_ref: "r1" };
    const c = {
      query: async (sql) => {
        seen.push(sql);
        if (/WHERE sender_user_id = \$1 AND client_ref = \$2/.test(sql)) return { rows: [stored] };
        return { rows: [] };
      },
    };
    const out = await service.postMessage(c, { groupId: "g1", body: "hi", clientRef: "r1", actor: { user_id: "me" } });
    expect(out).toBe(stored);
    expect(seen.some((s) => /BEGIN|INSERT INTO comms_message/.test(s))).toBe(false);
  });

  test("a ref from another conversation is refused rather than answered", async () => {
    const c = { query: async (sql) => (/client_ref = \$2/.test(sql) ? { rows: [{ message_id: "m1", group_id: "other" }] } : { rows: [] }) };
    await expect(service.postMessage(c, { groupId: "g1", body: "hi", clientRef: "r1", actor: { user_id: "me" } }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
