#!/usr/bin/env node
"use strict";
/**
 * A mail server for the filming copy that delivers nothing (doc/TRAINING_VIDEOS.md §6.37).
 *
 *   node scripts/video/mail-sink.js [folder]      folder defaults to <tmp>/praxis-mail
 *
 * Accepts every message on 127.0.0.1, ports 2525 and 587, and writes each to `<folder>/<time>.eml`.
 * Nothing leaves the machine. With no mail server, every invitation sent on camera ("Create User",
 * "Send Invitation", "Add Auditor") fails, and the screen shows the failure instead of the step.
 * Point the copy's `.env` at it: SMTP_HOST=127.0.0.1, SMTP_PORT=2525, SMTP_USER and SMTP_PASS empty.
 * 587 is listened on too, because a tenant's own mail settings can still name it.
 */
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DIR = process.argv[2] || path.join(os.tmpdir(), "praxis-mail");
fs.mkdirSync(DIR, { recursive: true });

function session(socket) {
  let inData = false;
  let buf = "";
  let msg = "";
  socket.write("220 praxis-mail-sink ESMTP\r\n");
  socket.on("data", (chunk) => {
    buf += chunk.toString("binary");
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (inData) {
        if (line === ".") {
          inData = false;
          fs.writeFileSync(path.join(DIR, `${Date.now()}.eml`), msg, "binary");
          msg = "";
          socket.write("250 OK queued\r\n");
        } else {
          msg += (line.startsWith("..") ? line.slice(1) : line) + "\r\n";
        }
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") socket.write("250-praxis-mail-sink\r\n250 8BITMIME\r\n");
      else if (cmd === "HELO") socket.write("250 praxis-mail-sink\r\n");
      else if (cmd === "DATA") { inData = true; socket.write("354 go ahead\r\n"); }
      else if (cmd === "QUIT") { socket.write("221 bye\r\n"); socket.end(); }
      else socket.write("250 OK\r\n");
    }
  });
  socket.on("error", () => {});
}

for (const port of [2525, 587]) {
  net.createServer(session).listen(port, "127.0.0.1", () => console.warn(`mail sink on 127.0.0.1:${port}, writing to ${DIR}`));
}
