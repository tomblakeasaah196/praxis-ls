"use strict";
/**
 * A mail server on this machine, for tests that need the real imapflow client
 * talking to a socket: how many times it was signed in to, how many at once,
 * and what happens when it is slow, drops the line or refuses.
 *
 * It speaks just enough IMAP to open a folder, find a message by its
 * Message-ID and hand over its source. Nothing here is a real mailbox.
 */

const net = require("node:net");

class FakeImap {
  /**
   * @param {object} o
   * @param {Record<string, Record<string, string>>} o.folders folder → Message-ID → source
   * @param {number} [o.greetMs] how long it takes to say hello: the cost of a connection
   * @param {(n: number) => boolean} [o.refuses] whether the nth connection (from 1) is refused a sign-in
   * @param {(n: number, connection: number) => boolean} [o.hangsUp] whether the line drops instead of
   *   answering the nth search (from 1) of the whole test
   */
  constructor({ folders, greetMs = 0, refuses = () => false, hangsUp = () => false }) {
    Object.assign(this, { folders, greetMs, refuses, hangsUp });
    this.connections = 0;
    this.open = 0;
    this.mostAtOnce = 0;
    this.searches = 0;
    this.server = net.createServer((socket) => this.session(socket));
  }

  async start() {
    await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    return this.server.address().port;
  }

  async stop() {
    await new Promise((resolve) => this.server.close(resolve));
  }

  session(socket) {
    const n = (this.connections += 1);
    this.open += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.open);
    socket.on("close", () => { this.open -= 1; });
    socket.on("error", () => { /* the client hung up: that is a test */ });
    const say = (line) => { if (!socket.destroyed) socket.write(`${line}\r\n`); };
    let box = null;
    let pending = "";
    const greeting = setTimeout(() => say("* OK [CAPABILITY IMAP4rev1] ready"), this.greetMs);
    socket.on("close", () => clearTimeout(greeting));

    const answer = (line) => {
      const [, tag, rest] = /^(\S+) (.*)$/s.exec(line) || [];
      const command = String(rest || "").toUpperCase();
      const done = (text = "OK done") => say(`${tag} ${text}`);
      if (command.startsWith("CAPABILITY")) { say("* CAPABILITY IMAP4rev1"); return done(); }
      if (command.startsWith("LOGIN")) return done(this.refuses(n) ? "NO [AUTHENTICATIONFAILED] wrong password" : "OK signed in");
      if (command.startsWith("LIST")) {
        const asked = /"([^"]*)"$/.exec(rest)[1];
        if (!asked) say("* LIST (\\Noselect) \"/\" \"\"");
        for (const name of Object.keys(this.folders).filter((f) => f === asked)) say(`* LIST () "/" "${name}"`);
        return done();
      }
      if (command.startsWith("SELECT") || command.startsWith("EXAMINE")) {
        const name = rest.replace(/^\S+\s+/, "").replace(/^"|"$/g, "");
        if (!this.folders[name]) return done("NO no such folder");
        box = Object.entries(this.folders[name]);
        say(`* ${box.length} EXISTS`);
        say("* OK [UIDVALIDITY 7] ids");
        say(`* OK [UIDNEXT ${box.length + 1}] next`);
        say("* FLAGS (\\Seen)");
        return done("OK [READ-WRITE] open");
      }
      if (command.startsWith("UID SEARCH")) {
        this.searches += 1;
        if (this.hangsUp(this.searches, n)) return socket.destroy();
        const at = box.findIndex(([id]) => rest.includes(id));
        say(at < 0 ? "* SEARCH" : `* SEARCH ${at + 1}`);
        return done();
      }
      if (command.startsWith("UID FETCH")) {
        const uid = Number(/^UID FETCH (\d+)/i.exec(rest)[1]);
        const source = box[uid - 1][1];
        say(`* ${uid} FETCH (UID ${uid} FLAGS (\\Seen) BODY[] {${Buffer.byteLength(source)}}\r\n${source})`);
        return done();
      }
      if (command.startsWith("LOGOUT")) { say("* BYE see you"); done(); return socket.end(); }
      return done();
    };

    socket.on("data", (chunk) => {
      pending += chunk.toString("latin1");
      for (let at = pending.indexOf("\r\n"); at >= 0; at = pending.indexOf("\r\n")) {
        const line = pending.slice(0, at);
        pending = pending.slice(at + 2);
        answer(line);
      }
    });
  }
}

module.exports = { FakeImap };
