/**
 * Fault b871b40a (10/12/2026): "Live connection could not connect: timeout",
 * opened while an update was going live. The live connection's retries land on
 * a server that is restarting, three of them fail within seconds, and it then
 * reconnects by itself. Owner's decision: only a run of failures as long as a
 * real outage is a fault.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const reportMock = vi.fn();
vi.mock("./error-reporting", () => ({ reportClientError: (...a: unknown[]) => reportMock(...a) }));

type Handler = (arg?: unknown) => void;
const handlers = new Map<string, Handler[]>();
const fakeSocket = {
  connected: false,
  active: true,
  io: { opts: {} as { transports?: string[] }, on: () => {} },
  on(event: string, fn: Handler) {
    handlers.set(event, [...(handlers.get(event) || []), fn]);
    return fakeSocket;
  },
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  off: vi.fn(),
};
const ioMock = vi.fn((..._a: unknown[]) => fakeSocket);
vi.mock("socket.io-client", () => ({ io: (...a: unknown[]) => ioMock(...a) }));

const fire = (event: string, arg?: unknown) => (handlers.get(event) || []).forEach((fn) => fn(arg));
const timeout = () => Object.assign(new Error("timeout"), { type: "TransportError" });
/** The server answers one of the page's ordinary requests. */
const ordinaryAnswer = async () => (await import("./connection")).reportReachable();

describe("the live connection failing to connect", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // A fresh module and socket per test: the module remembers it reported.
    vi.resetModules();
    handlers.clear();
    fakeSocket.io.opts = {};
    ioMock.mockClear();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    vi.spyOn(console, "info").mockImplementation(() => {});
    reportMock.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens no fault for an update going live, and one for a real outage", async () => {
    const { getCommsSocket } = await import("./comms-socket");
    getCommsSocket();

    // The restart: three quick failures, then it connects again.
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    fire("connect");
    expect(reportMock).not.toHaveBeenCalled();

    // A real outage: failing for longer than half a minute.
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    expect(reportMock).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 31_000);
    await ordinaryAnswer();
    fire("connect_error", timeout());
    expect(reportMock).toHaveBeenCalledTimes(1);
    expect(reportMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "socket", name: "SocketConnectError" }));
  });

  /**
   * Fault 40de9b7f (came back 11/12 and 14/12/2026): "Live connection could not
   * connect: websocket error" after only 3 attempts. socket.io retries every 1
   * to 5 s, so 3 attempts cannot span 30 s of a page that is awake: the phone
   * slept (or the tab was frozen) between them, and the outage clock kept
   * running through the sleep. Time the page was not running is not an outage.
   */
  it("does not count time the device was asleep between two attempts", async () => {
    const { getCommsSocket } = await import("./comms-socket");
    getCommsSocket();

    const wsError = () => Object.assign(new Error("websocket error"), { type: "TransportError" });
    fire("connect_error", wsError());
    // The screen goes off for ten minutes; nothing runs on the page.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    // It wakes, and its first two attempts land before the network is back.
    fire("connect_error", wsError());
    vi.setSystemTime(Date.now() + 2_000);
    fire("connect_error", wsError());
    expect(reportMock).not.toHaveBeenCalled();

    // A real outage after waking is still reported: retries a few seconds
    // apart for longer than half a minute.
    for (let i = 0; i < 8; i++) {
      vi.setSystemTime(Date.now() + 5_000);
      await ordinaryAnswer();
      fire("connect_error", wsError());
    }
    expect(reportMock).toHaveBeenCalledTimes(1);
    expect(reportMock).toHaveBeenCalledWith(expect.objectContaining({ name: "SocketConnectError" }));
  });

  it("starts the clock again when the app comes back into view", async () => {
    const { getCommsSocket } = await import("./comms-socket");
    getCommsSocket();
    fire("connect_error", timeout());
    vi.setSystemTime(Date.now() + 25_000);
    // Hidden and shown again: whatever ran while hidden is not what the person saw.
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    vi.setSystemTime(Date.now() + 6_000);
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("starts the clock again after a sign-out, so an old run of failures is not counted", async () => {
    const { getCommsSocket, disconnectCommsSocket } = await import("./comms-socket");
    getCommsSocket();
    fire("connect_error", timeout());
    vi.setSystemTime(Date.now() + 60_000);
    disconnectCommsSocket();

    // Signed in again: three quick failures are a restart, not an outage.
    getCommsSocket();
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    fire("connect_error", timeout());
    expect(reportMock).not.toHaveBeenCalled();
  });
});

/**
 * Both faults came back again: b871b40a ("timeout") on 23/12/2026 with three
 * reports in three minutes and no update going live, 40de9b7f ("websocket
 * error") on 22/12/2026. An attempt nobody answers takes 20 s to give up, so
 * three of them always passed the 30 s rule, and nothing asked whose side it
 * was. And the app had only the one way to connect, so a person whose network
 * never answers it stayed without live chat, calls and alerts.
 */
describe("a network that never answers a websocket", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.resetModules();
    handlers.clear();
    fakeSocket.io.opts = {};
    ioMock.mockClear();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    vi.spyOn(console, "info").mockImplementation(() => {});
    reportMock.mockClear();
  });
  afterEach(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** One attempt: 20 s without an answer, then the wait before the next. */
  const attempt = () => {
    vi.setSystemTime(Date.now() + 21_500);
    fire("connect_error", timeout());
  };
  const start = async () => {
    const m = await import("./comms-socket");
    m.getCommsSocket();
    return m;
  };

  it("gets a second way in after two failures, and keeps it after a new sign-in", async () => {
    const { getCommsSocket, disconnectCommsSocket } = await start();
    expect(ioMock.mock.calls[0][1]).toMatchObject({ transports: ["websocket"] });
    attempt();
    expect(fakeSocket.io.opts.transports).toBeUndefined();
    attempt();
    expect(fakeSocket.io.opts.transports).toEqual(["polling", "websocket"]);

    // A page has one socket, closed and opened again, so what it learnt stays.
    disconnectCommsSocket();
    getCommsSocket();
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(fakeSocket.io.opts.transports).toEqual(["polling", "websocket"]);
  });

  it("gives a hidden tab the second way in too: it must still ring", async () => {
    await start();
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    attempt();
    attempt();
    expect(fakeSocket.io.opts.transports).toEqual(["polling", "websocket"]);
  });

  it("does not take a refusal of the token for a network that blocks websockets", async () => {
    await start();
    fakeSocket.active = false;
    for (let i = 0; i < 4; i++) fire("connect_error", new Error("INVALID_TOKEN"));
    fakeSocket.active = true;
    expect(fakeSocket.io.opts.transports).toBeUndefined();
  });

  it("opens no fault when the page's ordinary requests are not getting through either", async () => {
    // As it came back: 20 s attempts, one after the other, page in view.
    await ordinaryAnswer(); // the page loaded, then the network went
    await start();
    for (let i = 0; i < 6; i++) attempt();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("opens no fault for a page nobody is looking at", async () => {
    await start();
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    for (let i = 0; i < 6; i++) {
      attempt();
      await ordinaryAnswer();
    }
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("still opens one when the rest of the app works and both ways keep failing: that is ours", async () => {
    await start();
    attempt();
    attempt();
    await ordinaryAnswer();
    expect(reportMock).not.toHaveBeenCalled(); // the second way has not been tried yet
    attempt();
    await ordinaryAnswer(); // 43 s in, and ordinary requests are answered
    attempt();
    attempt();
    expect(reportMock).toHaveBeenCalledTimes(1);
    expect(reportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "socket",
        name: "SocketConnectError",
        detail: expect.objectContaining({ attempts: 4, failing_ms: 64_500, ways: "polling, websocket" }),
      }),
    );
  });
});
