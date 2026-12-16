"use strict";

/**
 * A mail server hanging up on us is a dropped connection, not a crash.
 *
 * No imapflow client had an `error` listener, and an EventEmitter that emits
 * `error` with nobody listening throws. So every late error imapflow raised
 * (after `connect()` had already settled) surfaced in the worker as an
 * uncaughtException or an unhandledRejection: on 3 Dec 2026 that was four
 * fault groups and about 1,240 rows for one tenant ("Connection not
 * available", "Already logged out", "Socket timeout", "read ETIMEDOUT").
 *
 *   1. Against a REAL local server that hangs up while the session is starting,
 *      the late "Already logged out" reaches our listener and is logged, instead
 *      of escaping as an unhandled rejection.
 *   2. Every client the mailbox adapter builds has the listener.
 *   3. A refused sign-in still says it was refused: the owner's rule is that
 *      wrong passwords say wrong passwords, never something vaguer.
 *   4. A folder that cannot be opened no longer leaves the connection open.
 *   5. The IDLE worker attaches the same listener.
 */

const net = require("net");
const fs = require("fs");
const path = require("path");

const mockWarn = jest.fn();
jest.mock("../../src/config/logger", () => ({
  logger: { info() {}, warn: (...a) => mockWarn(...a), error() {}, debug() {} },
}));

const { ImapSmtpProvider } = require("../../src/modules/mail/mail/providers/imapSmtp.provider");

/** A server that greets, then hangs up as soon as the client asks CAPABILITY. */
function hangUpServer() {
  return new Promise((resolve) => {
    const sockets = new Set();
    const srv = net.createServer((s) => {
      sockets.add(s);
      s.on("error", () => {});
      s.write("* OK ready\r\n");
      s.on("data", (d) => {
        if (/CAPABILITY/i.test(String(d))) s.end();
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({
      port: srv.address().port,
      close: () => new Promise((r) => { sockets.forEach((s) => s.destroy()); srv.close(r); }),
    }));
  });
}

function provider(over = {}) {
  return new ImapSmtpProvider({
    email_connection_id: "c1",
    email_address: "ops@example.cm",
    imap_host: "127.0.0.1",
    imap_port: 993,
    imap_secure: false,
    password: "p",
    ...over,
  });
}

const warned = () => mockWarn.mock.calls.map((c) => String(c[1] || "")).join("\n");

beforeEach(() => mockWarn.mockClear());

describe("imapflow late errors", () => {
  test("a server that hangs up mid-start is logged, not an unhandled rejection", async () => {
    const server = await hangUpServer();
    const escaped = [];
    const onUnhandled = (r) => escaped.push(r);
    process.on("unhandledRejection", onUnhandled);
    try {
      const result = await provider({ imap_port: server.port }).verify();
      // The operation that owned the connection fails on its own, and says so.
      expect(result.ok).toBe(false);
      expect(result.stage).toBe("imap");
      // imapflow raises the late error on its next tick.
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      process.removeListener("unhandledRejection", onUnhandled);
      await server.close();
    }
    expect(escaped.map((e) => e && e.message)).toEqual([]);
    expect(warned()).toMatch(/connection to the mail server ended: Already logged out/);
    // The server hung up before LOGIN: the password was never tried, so this
    // must not read as a refused sign-in (nor stop the sync brake retrying).
    expect(warned()).not.toMatch(/rejected this mailbox's sign-in/);
  });

  test("a hang-up before sign-in is not a wrong password", () => {
    const { isImapAuthFailure, describeImapFailure } = require("../../src/modules/mail/mail/smtp-error.map");
    // imapflow's own shape: AuthenticationFailure, flag set, for a hang-up.
    const hungUp = Object.assign(new Error("Already logged out"), { authenticationFailed: true });
    expect(isImapAuthFailure(hungUp)).toBe(false);
    expect(describeImapFailure(hungUp, null).code).toBeNull();
    // A real refusal is still a refusal.
    const refused = Object.assign(new Error("Command failed"), { authenticationFailed: true });
    expect(isImapAuthFailure(refused)).toBe(true);
  });

  test("a line that dropped during sign-in is not a wrong password either (MBX-06)", () => {
    const { isImapAuthFailure, describeImapFailure } = require("../../src/modules/mail/mail/smtp-error.map");
    const dropped = Object.assign(new Error("Connection not available"), { authenticationFailed: true });
    expect(isImapAuthFailure(dropped)).toBe(false);
    expect(describeImapFailure(dropped, null).message).not.toMatch(/rejected this mailbox's sign-in/);
  });

  test("every client the adapter builds listens for errors", () => {
    const imap = provider()._imapClient();
    expect(imap.listenerCount("error")).toBeGreaterThanOrEqual(1);
    // With the listener, emitting does not throw; without one it would.
    expect(() => imap.emit("error", Object.assign(new Error("read ETIMEDOUT"), { code: "ETIMEDOUT" }))).not.toThrow();
    expect(warned()).toMatch(/read ETIMEDOUT/);
    const meta = mockWarn.mock.calls[0][0];
    expect(meta).toMatchObject({ source: "sync", mailbox: "ops@example.cm", connection: "c1" });
  });

  test("a refused sign-in is still called a refused sign-in", () => {
    const imap = provider()._imapClient();
    imap.emit("error", Object.assign(new Error("Command failed"), {
      authenticationFailed: true,
      response: "NO [AUTHENTICATIONFAILED] Invalid credentials",
    }));
    expect(warned()).toMatch(/rejected this mailbox's sign-in/);
    expect(mockWarn.mock.calls[0][0].code).toBe("IMAP_AUTH_FAILED");
  });
});

describe("a folder that cannot be opened", () => {
  test("hangs up instead of leaving the connection open", async () => {
    const p = provider();
    const calls = [];
    const imap = {
      getMailboxLock: async () => { throw new Error("Mailbox doesn't exist"); },
      logout: async () => { calls.push("logout"); },
      close: () => calls.push("close"),
    };
    await expect(p._lock(imap, "Archive")).rejects.toThrow("Mailbox doesn't exist");
    expect(calls).toEqual(["logout"]);
  });

  test("closes from our side when the server will not take LOGOUT", async () => {
    const calls = [];
    await provider()._hangUp({
      logout: async () => { throw new Error("Connection not available"); },
      close: () => calls.push("close"),
    });
    expect(calls).toEqual(["close"]);
  });
});

test("the IDLE worker attaches the same listener", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/jobs/mail-idle.js"), "utf8");
  expect(src).toMatch(/watchImapErrors\(imap,/);
});
