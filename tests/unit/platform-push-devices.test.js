"use strict";

/**
 * The admin console as an installed app (0120): a platform notification now
 * has a third leg, Web Push to every device the recipient installed the
 * console on. The assertions are the ones that matter for an overnight alert:
 * the row is still written first, a push failure cannot lose it, escalations
 * ask for high urgency, and a tap opens the fault itself.
 */

const path = require("path");

const NOTIF = "../../src/services/platform/notifications.service";
const DB = path.join(__dirname, "../../src/services/platform/db");
const PUSH = path.join(__dirname, "../../src/shared/push/push.service");
const REALTIME = path.join(__dirname, "../../src/realtime/platform-ns");

function load({ query, sendToPlatformUser }) {
  jest.resetModules();
  jest.doMock(DB, () => ({ query }));
  jest.doMock(PUSH, () => ({
    sendToPlatformUser,
    currentKeyFingerprint: async () => "fp-1",
    getPublicKey: async () => "BPUBLIC",
  }));
  jest.doMock(REALTIME, () => ({ pushNotification: () => {} }));
  return require(NOTIF);
}

const ROW = {
  id: "n-1",
  to_user_id: "u-1",
  type: "error_escalation",
  title: "Disk almost full",
  body: "Production disk at 95%",
  metadata: { error_id: "e-9" },
};

describe("platform notifications reach installed devices", () => {
  test("writes the row, then pushes to the recipient's devices with a deep link", async () => {
    const calls = [];
    const send = jest.fn(async () => ({ sent: 1 }));
    const n = load({
      query: async (sql) => {
        calls.push(sql);
        return { rows: [ROW] };
      },
      sendToPlatformUser: send,
    });
    const row = await n.create({ toUserId: "u-1", type: "error_escalation", title: ROW.title, body: ROW.body, metadata: ROW.metadata });
    expect(row.id).toBe("n-1");
    expect(calls[0]).toMatch(/INSERT INTO platform\.notification/);
    expect(send).toHaveBeenCalledTimes(1);
    const arg = send.mock.calls[0][0];
    expect(arg.platform_user_id).toBe("u-1");
    expect(arg.urgency).toBe("high");
    expect(arg.url).toBe("/#/error-center?id=e-9");
  });

  test("a push that rejects does not lose the notification", async () => {
    const n = load({
      query: async () => ({ rows: [{ ...ROW, type: "system", metadata: {} }] }),
      sendToPlatformUser: async () => {
        throw new Error("push service down");
      },
    });
    const row = await n.create({ toUserId: "u-1", type: "system", title: "Hello", body: "World" });
    expect(row.id).toBe("n-1");
  });

  test("subscribing upserts the device with the key fingerprint", async () => {
    const seen = [];
    const n = load({
      query: async (sql, params) => {
        seen.push({ sql, params });
        return { rows: [], rowCount: 1 };
      },
      sendToPlatformUser: async () => ({}),
    });
    await n.subscribeDevice("u-1", { endpoint: "https://push.example/abc", keys: { p256dh: "p", auth: "a" } }, "UA");
    expect(seen[0].sql).toMatch(/ON CONFLICT \(endpoint\) DO UPDATE/);
    expect(seen[0].params).toEqual(["https://push.example/abc", "u-1", "p", "a", "fp-1", "UA"]);
  });

  test("unsubscribing only removes the signed-in user's own device", async () => {
    let params;
    const n = load({
      query: async (_sql, p) => {
        params = p;
        return { rows: [], rowCount: 1 };
      },
      sendToPlatformUser: async () => ({}),
    });
    expect(await n.unsubscribeDevice("u-1", "https://push.example/abc")).toEqual({ removed: 1 });
    expect(params).toEqual(["https://push.example/abc", "u-1"]);
  });
});
