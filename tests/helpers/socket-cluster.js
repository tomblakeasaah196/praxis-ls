"use strict";
/**
 * Two real socket.io servers behind one address, for the tests that need to
 * know what a page sees when an update restarts them.
 *
 * In production the two are joined by the Redis adapter and nginx sends each
 * new connection to the primary, or to the standby while the primary is down.
 * The unit job has neither, so here:
 *   - the servers are joined in memory by socket.io's own ClusterAdapter, the
 *     same base the Redis streams adapter is built on: a call on one server
 *     that means "every server" really reaches the other;
 *   - `front` is a TCP relay that tries the servers in order, like nginx with
 *     `backup`.
 * A mocked `io` is what let the fault of 29/12/2026 through (field note FN-3).
 */
const http = require("http");
const net = require("net");
const { Server } = require("socket.io");
const { ClusterAdapter } = require("socket.io-adapter");

/** A bus every adapter made by this factory is on. */
function memoryBus() {
  const members = new Set();
  return class MemoryAdapter extends ClusterAdapter {
    constructor(nsp) {
      super(nsp);
      members.add(this);
    }

    doPublish(message) {
      for (const m of members) if (m !== this) setImmediate(() => m.onMessage(message));
      return Promise.resolve("");
    }

    doPublishResponse(uid, response) {
      for (const m of members) if (m.uid === uid) setImmediate(() => m.onResponse(response));
      return Promise.resolve();
    }

    close() {
      members.delete(this);
      super.close();
    }
  };
}

const listen = (server, port = 0) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });

async function startNode(adapter, onConnection) {
  const server = http.createServer((_req, res) => res.end("ok"));
  const io = new Server(server, { adapter });
  if (onConnection) io.on("connection", onConnection);
  const port = await listen(server);
  return { server, io, port };
}

/** A relay to the first of `ports()` that accepts, in order. */
async function startFront(ports) {
  const open = new Set();
  const front = net.createServer((down) => {
    open.add(down);
    down.on("error", () => down.destroy());
    down.on("close", () => open.delete(down));
    const attempt = ([port, ...rest]) => {
      if (!port) return down.destroy();
      const up = net.connect(port, "127.0.0.1");
      up.once("connect", () => {
        up.removeAllListeners("error");
        up.on("error", () => down.destroy());
        up.on("close", () => down.destroy());
        down.on("close", () => up.destroy());
        down.pipe(up).pipe(down);
      });
      up.once("error", () => attempt(rest));
      return undefined;
    };
    attempt(ports());
  });
  const port = await listen(front);
  return {
    port,
    close: () =>
      new Promise((r) => {
        for (const s of open) s.destroy();
        front.close(() => r());
      }),
  };
}

module.exports = { memoryBus, startNode, startFront };
