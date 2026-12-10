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
  on(event: string, fn: Handler) {
    handlers.set(event, [...(handlers.get(event) || []), fn]);
    return fakeSocket;
  },
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  off: vi.fn(),
};
vi.mock("socket.io-client", () => ({ io: () => fakeSocket }));

const fire = (event: string, arg?: unknown) => (handlers.get(event) || []).forEach((fn) => fn(arg));
const timeout = () => Object.assign(new Error("timeout"), { type: "TransportError" });

describe("the live connection failing to connect", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // A fresh module and socket per test: the module remembers it reported.
    vi.resetModules();
    handlers.clear();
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
    fire("connect_error", timeout());
    expect(reportMock).toHaveBeenCalledTimes(1);
    expect(reportMock).toHaveBeenCalledWith(expect.objectContaining({ kind: "socket", name: "SocketConnectError" }));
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
