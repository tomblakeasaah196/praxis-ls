/**
 * The live connection against a REAL socket.io server (field note FN-3,
 * 29/12/2026).
 *
 * The tests beside this one use a fake socket, which does whatever the test
 * believes socket.io does. What it really does after "io server disconnect" is
 * nothing, for ever, and that was found by a company whose pages had stopped
 * ringing. So these run socket.io's own client against socket.io's own server.
 */
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Server } from "socket.io";

vi.mock("./api-client", () => ({ tryRefresh: async () => false }));
vi.mock("./error-reporting", () => ({ reportClientError: () => {} }));

import { tokenStore } from "./token-store";
import type * as CommsSocket from "./comms-socket";

type Node = { http: HttpServer; io: Server; port: number };
let node: Node | null = null;
let lib: typeof CommsSocket;

async function start(port = 0): Promise<Node> {
  const http = createServer();
  const io = new Server(http);
  io.on("connection", (s) => void s.join("person"));
  await new Promise<void>((r) => http.listen(port, "127.0.0.1", r));
  node = { http, io, port: (http.address() as AddressInfo).port };
  return node;
}

/** What a stopping server does (src/shared/http/drain.js). */
async function stop(n: Node) {
  n.io.engine.close();
  await new Promise<void>((r) => n.http.close(() => r()));
}

async function until(ok: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return ok();
}

function page(n: Node) {
  const s = lib.getCommsSocket({ url: `http://127.0.0.1:${n.port}` });
  const rings: unknown[] = [];
  s.on("call:ringing", (p: unknown) => rings.push(p));
  return { s, rings };
}

const ring = (n: Node, id: string) => n.io.to("person").emit("call:ringing", id);

beforeEach(async () => {
  tokenStore.setLocked(false);
  tokenStore.setAccess("access-1");
  tokenStore.setRefresh("refresh-1");
  vi.resetModules();
  lib = await import("./comms-socket");
  // One token store for the page and for this file.
  const { tokenStore: fresh } = await import("./token-store");
  fresh.setAccess("access-1");
});

afterEach(async () => {
  lib.disconnectCommsSocket();
  if (node?.http.listening) await stop(node);
  node = null;
  tokenStore.clear();
});

describe("the live connection comes back", () => {
  it("after the server hung up, in about a second, and hears the next ring", async () => {
    const n = await start();
    const { s, rings } = page(n);
    expect(await until(() => s.connected, 3000)).toBe(true);
    const reasons: string[] = [];
    s.on("disconnect", (r) => reasons.push(r));

    const t = Date.now();
    n.io.disconnectSockets(true);
    expect(await until(() => reasons.length === 1, 1000)).toBe(true);
    expect(reasons).toEqual(["io server disconnect"]);
    expect(await until(() => s.connected, 3000)).toBe(true);
    expect(Date.now() - t).toBeGreaterThan(700);

    ring(n, "c1");
    expect(await until(() => rings.length === 1, 1000)).toBe(true);
  });

  it("but not once the person has signed out", async () => {
    const n = await start();
    const { s } = page(n);
    expect(await until(() => s.connected, 3000)).toBe(true);
    n.io.disconnectSockets(true);
    await until(() => !s.connected, 1000);
    lib.disconnectCommsSocket();
    await new Promise((r) => setTimeout(r, 1500));
    expect(s.connected).toBe(false);
  });

  it.each([
    ["the network is back", () => window.dispatchEvent(new Event("online"))],
    ["the window has the focus again", () => window.dispatchEvent(new Event("focus"))],
    ["the page is back in view", () => document.dispatchEvent(new Event("visibilitychange"))],
  ])("at once when %s, without waiting for the next retry", async (_when, happens) => {
    const n = await start();
    const { s, rings } = page(n);
    expect(await until(() => s.connected, 3000)).toBe(true);
    // A long wait before the next retry, as after a minute without a network.
    s.io.reconnectionDelay(20_000);
    s.io.reconnectionDelayMax(20_000);
    await stop(n);
    expect(await until(() => !s.connected, 1000)).toBe(true);
    const back = await start(n.port);

    await new Promise((r) => setTimeout(r, 400));
    expect(s.connected).toBe(false);
    happens();
    expect(await until(() => s.connected, 1000)).toBe(true);
    ring(back, "c2");
    expect(await until(() => rings.length === 1, 1000)).toBe(true);
  });

  it("after a lock and unlock, with everything that was listening still listening", async () => {
    const n = await start();
    const { s, rings } = page(n);
    expect(await until(() => s.connected, 3000)).toBe(true);

    // The lock: comms-live.tsx closes the connection; the page stays mounted.
    lib.disconnectCommsSocket();
    s.emit("call:mute", { callId: "from before the lock" });
    const { tokenStore: store } = await import("./token-store");
    store.setLocked(true);
    await new Promise((r) => setTimeout(r, 200));
    ring(n, "while locked");
    const heardByServer: string[] = [];
    n.io.on("connection", (c) => c.onAny((e: string) => heardByServer.push(e)));

    store.setLocked(false);
    store.setAccess("access-2");
    const again = lib.getCommsSocket();
    expect(await until(() => again.connected, 3000)).toBe(true);
    ring(n, "after");
    expect(await until(() => rings.length > 0, 1000)).toBe(true);
    expect(rings).toEqual(["after"]);
    // Nothing said while it was closed is replayed on the new connection.
    expect(heardByServer).toEqual([]);
  });

  it("answers whether it is up, for a call about to depend on it", async () => {
    const n = await start();
    const { s } = page(n);
    expect(await lib.commsSocketReady(3000)).toBe(true);
    s.io.reconnectionDelay(20_000);
    s.io.reconnectionDelayMax(20_000);
    await stop(n);
    await until(() => !s.connected, 1000);
    expect(await lib.commsSocketReady(300)).toBe(false);
    await start(n.port);
    expect(await until(() => s.connected, 50)).toBe(false);
    await new Promise((r) => setTimeout(r, 1000));
    expect(await lib.commsSocketReady(3000)).toBe(true);
  });
});
