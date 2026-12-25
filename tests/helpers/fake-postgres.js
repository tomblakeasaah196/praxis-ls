"use strict";

/**
 * A Postgres that can be restarted from a unit test.
 *
 * It speaks just enough of the wire protocol for the REAL `pg` driver and the
 * REAL pg-pool to connect, query, and be disconnected the way a restarting
 * server does it: FATAL 57P01 to every session, then the line goes dead, then
 * nobody listens on the port until it is started again. The faults of
 * 24/12/2026 were in how our code meets exactly that, so a stubbed client could
 * not have shown them.
 *
 * `rows(sql)` answers a query; a query containing `pg_sleep` never finishes.
 * `mute` takes a line and never says a word on it; `lines` counts those taken.
 */

const net = require("net");

const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const int16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const str = (s) => Buffer.from(`${s}\0`);
const msg = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
};
const READY = msg("Z", Buffer.from("I"));
const said = (type, severity, code, text) =>
  msg(type, str(`S${severity}`), str(`V${severity}`), str(`C${code}`), str(`M${text}`), Buffer.from([0]));

function answer(rows) {
  const out = [];
  if (rows.length) {
    const names = Object.keys(rows[0]);
    out.push(msg("T", int16(names.length), ...names.map((n) => Buffer.concat([str(n), int32(0), int16(0), int32(25), int16(-1), int32(-1), int16(0)]))));
    for (const r of rows) {
      out.push(msg("D", int16(names.length), ...names.map((n) => {
        if (r[n] === null || r[n] === undefined) return int32(-1);
        const v = Buffer.from(String(r[n]));
        return Buffer.concat([int32(v.length), v]);
      })));
    }
  } else out.push(msg("n"));
  out.push(msg("C", str(`SELECT ${rows.length}`)));
  return out;
}

class FakePostgres {
  constructor(rows = () => []) {
    this.rows = rows;
    this.port = 0;
    this.sessions = new Set();
    this.server = null;
    this.seen = [];
    this.mute = false;
    this.lines = 0;
  }

  async start() {
    this.server = net.createServer((s) => this.session(s));
    await new Promise((ok, no) => this.server.once("error", no).listen(this.port, "127.0.0.1", ok));
    this.port = this.server.address().port;
    return this;
  }

  /** What `docker compose restart postgres` does to everyone connected. */
  async stop() {
    const closed = new Promise((r) => this.server.close(r));
    for (const s of this.sessions) s.end(said("E", "FATAL", "57P01", "terminating connection due to administrator command"));
    await closed;
  }

  /** The end of a test: gone, with nothing said. */
  async close() {
    const closed = this.server.listening ? new Promise((r) => this.server.close(r)) : null;
    this.dropLines();
    await closed;
  }

  /** One of its processes dies: it says so in a NOTICE, hangs up, and is soon back. */
  crash() {
    for (const s of this.sessions) s.end(said("N", "WARNING", "57P02", "terminating connection because of crash of another server process"));
  }

  /** The network loses the lines; the server never went anywhere. */
  dropLines() {
    for (const s of this.sessions) s.destroy();
  }

  session(s) {
    this.sessions.add(s);
    this.lines += 1;
    s.on("close", () => this.sessions.delete(s));
    s.on("error", () => {});
    if (this.mute) return;
    let buf = Buffer.alloc(0);
    let started = false;
    let sql = "";
    s.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const head = started ? 1 : 0;
        if (buf.length < head + 4) return;
        const len = buf.readInt32BE(head);
        if (buf.length < head + len) return;
        const type = started ? String.fromCharCode(buf[0]) : "startup";
        const body = buf.subarray(head + 4, head + len);
        buf = buf.subarray(head + len);
        if (type === "startup") {
          started = true;
          s.write(Buffer.concat([msg("R", int32(0)), READY]));
        } else if (type === "Q") {
          sql = body.toString("utf8").replace(/\0$/, "");
          this.reply(s, sql, []);
        } else if (type === "P") {
          sql = body.subarray(body.indexOf(0) + 1).toString("utf8").split("\0")[0];
        } else if (type === "S") {
          this.reply(s, sql, [msg("1"), msg("2")]);
        } else if (type === "X") s.end();
      }
    });
  }

  reply(s, sql, before) {
    this.seen.push(sql);
    if (/pg_sleep/.test(sql)) return;
    s.write(Buffer.concat([...before, ...answer(this.rows(sql) || []), READY]));
  }
}

module.exports = { FakePostgres };
