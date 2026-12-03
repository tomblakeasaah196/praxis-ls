/**
 * B-07 / B-11 (meeting 03/12/2026): the live channel that delivers
 * notifications must survive the access token expiring. It used to hold the
 * token of the moment it was created, so the first reconnect after fifteen
 * minutes (a deploy, a wifi blip) was refused and it went silent for good.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type Handler = (...a: unknown[]) => void;
const sockets: Array<{
  opts: { auth: (cb: (a: Record<string, unknown>) => void) => void };
  handlers: Record<string, Handler[]>;
  active: boolean;
  connected: boolean;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  on: (e: string, h: Handler) => void;
  fire: (e: string, ...a: unknown[]) => void;
}> = [];

vi.mock("socket.io-client", () => ({
  io: (_url: string, opts: never) => {
    const s = {
      opts,
      handlers: {} as Record<string, Handler[]>,
      active: false,
      connected: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      on(e: string, h: Handler) {
        (this.handlers[e] ||= []).push(h);
      },
      off() {},
      fire(e: string, ...a: unknown[]) {
        (this.handlers[e] || []).forEach((h) => h(...a));
      },
    };
    sockets.push(s);
    return s;
  },
}));

const tryRefresh = vi.fn(async () => true);
vi.mock("./api-client", () => ({ tryRefresh: () => tryRefresh() }));

import { getCommsSocket, disconnectCommsSocket } from "./comms-socket";
import { tokenStore } from "./token-store";

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  tryRefresh.mockClear();
  tokenStore.setLocked(false);
  tokenStore.setRefresh("refresh-1");
  tokenStore.setAccess("access-1");
});
afterEach(() => {
  disconnectCommsSocket();
  vi.useRealTimers();
});

const authOf = (s: (typeof sockets)[number]) => {
  let out: Record<string, unknown> = {};
  s.opts.auth((a) => {
    out = a;
  });
  return out;
};

describe("comms socket", () => {
  it("sends the CURRENT access token on every connect, not the one it started with", () => {
    getCommsSocket();
    const s = sockets[0];
    expect(authOf(s).token).toBe("access-1");
    tokenStore.setAccess("access-2"); // refreshed fifteen minutes later
    expect(authOf(s).token).toBe("access-2");
  });

  it("refreshes and reconnects when the server refuses a stale token", async () => {
    getCommsSocket();
    const s = sockets[0];
    s.fire("connect_error", new Error("INVALID_TOKEN"));
    await vi.advanceTimersByTimeAsync(2_500);
    expect(tryRefresh).toHaveBeenCalledTimes(1);
    expect(s.connect).toHaveBeenCalledTimes(1);
  });

  it("leaves a network failure to socket.io's own retries", async () => {
    getCommsSocket();
    const s = sockets[0];
    s.active = true;
    s.fire("connect_error", new Error("xhr poll error"));
    await vi.advanceTimersByTimeAsync(70_000);
    expect(tryRefresh).not.toHaveBeenCalled();
  });

  it("does not try while the screen is locked", async () => {
    getCommsSocket();
    const s = sockets[0];
    tokenStore.setLocked(true);
    s.fire("connect_error", new Error("INVALID_TOKEN"));
    await vi.advanceTimersByTimeAsync(70_000);
    expect(tryRefresh).not.toHaveBeenCalled();
  });
});
