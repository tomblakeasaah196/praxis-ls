"use strict";
/**
 * Outside watching (doc/OPS_PLATFORM_PLAN.md PR 2): the ops server's watcher
 * and the GitHub probe. Their rules decide whether a person is woken up, so
 * they are tested without the network.
 */
const net = require("node:net");
const watcher = require("../../ops/monitoring/watcher/watcher");
const probe = require("../../scripts/ops/outside-probe");

const T0 = Date.parse("2026-12-03T10:00:00Z");
const fail = { ok: false, detail: "ECONNREFUSED" };
const ok = { ok: true, detail: "answered 200" };

describe("outside watcher", () => {
  test("down only after two failed checks, then urgent, one reminder a day, and an All Clear (owner, 8 Dec 2026)", () => {
    const MIN = 60_000;
    const DAY = 24 * 60 * MIN;
    let r = watcher.step(null, fail, T0);
    expect(r.send).toBeNull();
    r = watcher.step(r.state, fail, T0 + MIN);
    expect(r.send).toBe("urgent");
    expect(r.state.down_since).toBe(new Date(T0).toISOString());
    r.state = watcher.sent(r.state, T0 + MIN);
    // Checked every minute for most of a day: not one more email.
    let sends = 0;
    for (let m = 2; m < 24 * 60 - 10; m += 1) {
      r = watcher.step(r.state, fail, T0 + m * MIN);
      if (r.send) sends += 1;
    }
    expect(sends).toBe(0);
    r = watcher.step(r.state, fail, T0 + MIN + DAY);
    expect(r.send).toBe("still");
    r.state = watcher.sent(r.state, T0 + MIN + DAY);
    r = watcher.step(r.state, fail, T0 + 2 * MIN + DAY);
    expect(r.send).toBeNull();
    r = watcher.step(r.state, ok, T0 + 70 * MIN + DAY);
    expect(r.send).toBe("clear");
    expect(r.state.down_since).toBeNull();
    expect(watcher.REPEAT_MS).toBe(DAY - 5 * MIN);
  });

  test("the All Clear says how long it was down", () => {
    let r = watcher.step(null, fail, T0);
    r = watcher.step(r.state, fail, T0 + 60_000);
    r.state = watcher.sent(r.state, T0 + 60_000);
    r = watcher.step(r.state, ok, T0 + 70 * 60_000);
    const mail = watcher.message({ key: "app", name: "App", url: "https://praxisls.com/api/health/ready" }, "clear", r.state, T0 + 70 * 60_000);
    expect(mail.subject).toBe("All clear: App is back");
    expect(mail.text).toMatch(/down for about 70 minutes/);
  });

  test("an Urgent that never went out is tried again, and no All Clear follows silence", () => {
    let r = watcher.step(null, fail, T0);
    r = watcher.step(r.state, fail, T0 + 60_000);
    expect(r.send).toBe("urgent");
    // The email failed or mail is off: nothing recorded, so it stays Urgent.
    r = watcher.step(r.state, fail, T0 + 120_000);
    expect(r.send).toBe("urgent");
    r = watcher.step(r.state, ok, T0 + 180_000);
    expect(r.send).toBeNull();
  });

  test("a mail server that hangs up without replying fails the send instead of hanging", async () => {
    const server = net.createServer((sock) => sock.end());
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    try {
      await expect(
        watcher.sendMail(
          { host: "127.0.0.1", port: server.address().port, user: "u", pass: "p", from: "a@x.com", to: ["b@x.com"], secure: "plain" },
          { subject: "s", text: "t" },
        ),
      ).rejects.toThrow(/closed the connection/);
      // And one that never answers at all is abandoned at the deadline.
      const silent = net.createServer(() => {});
      await new Promise((res) => silent.listen(0, "127.0.0.1", res));
      try {
        await expect(
          watcher.sendMail(
            { host: "127.0.0.1", port: silent.address().port, user: "u", pass: "p", from: "a@x.com", to: ["b@x.com"], secure: "plain", deadlineMs: 300 },
            { subject: "s", text: "t" },
          ),
        ).rejects.toThrow(/took too long/);
      } finally {
        silent.close();
      }
    } finally {
      server.close();
    }
  });

  test("one blip is not news", () => {
    let r = watcher.step(null, fail, T0);
    r = watcher.step(r.state, ok, T0 + 60_000);
    expect(r.send).toBeNull();
    expect(r.state.fails).toBe(0);
  });

  test("the server and the app are told apart, and no dash punctuation", () => {
    const state = { down_since: new Date(T0).toISOString(), last_detail: "no answer" };
    const server = watcher.message({ key: "server", name: "Main Server", host: "main.example", port: 22 }, "urgent", state, T0 + 120_000);
    expect(server.subject).toBe("Urgent: The main server is not reachable");
    const app = watcher.message({ key: "app", name: "App", url: "https://x" }, "still", state, T0 + 120_000);
    expect(app.subject).toBe("Still down: App is not answering");
    for (const m of [server, app]) expect(`${m.subject}\n${m.text}`).not.toMatch(/[—–]|--/);
  });

  test("mail settings are all or nothing, and an empty password is not configured", () => {
    expect(watcher.mailSettings({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p" })).toBeNull();
    expect(watcher.mailSettings({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "", ALERT_TO: "a@x.com" })).toBeNull();
    const s = watcher.mailSettings({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p", SMTP_PORT: "587", ALERT_TO: "a@x.com; b@x.com" });
    expect(s).toMatchObject({ port: 587, secure: "starttls", from: "u", to: ["a@x.com", "b@x.com"] });
    // The shared /opt/praxis-ops/alerts.env spelling.
    const shared = watcher.mailSettings({ SMTP_HOST: "h", SMTP_PORT: "465", SMTP_SECURE: "true", SMTP_USER: "u", SMTP_PASS: "p", SMTP_FROM: "Praxis LS Ops <ops@x.com>", ALERT_TO: "a@x.com" });
    expect(shared).toMatchObject({ secure: "tls", from: "ops@x.com", fromHeader: "Praxis LS Ops <ops@x.com>" });
  });

  test("a refused sign-in stops mail until the password changes; other failures back off", () => {
    const settings = { pass: "one" };
    let brake = watcher.afterAttempt(null, settings, Object.assign(new Error("SMTP said 535"), { auth: true }), T0);
    expect(watcher.mayMail(brake, settings, T0 + 86_400_000).ok).toBe(false);
    expect(watcher.mayMail(brake, { pass: "two" }, T0 + 60_000).ok).toBe(true);
    brake = watcher.afterAttempt(null, settings, new Error("ETIMEDOUT"), T0);
    expect(watcher.mayMail(brake, settings, T0 + 4 * 60_000).ok).toBe(false);
    expect(watcher.mayMail(brake, settings, T0 + 6 * 60_000).ok).toBe(true);
    brake = watcher.afterAttempt(brake, settings, new Error("ETIMEDOUT"), T0);
    expect(brake.next_try_at).toBe(new Date(T0 + 15 * 60_000).toISOString());
    expect(watcher.afterAttempt(brake, settings, null, T0)).toMatchObject({ failures: 0, refused: false, next_try_at: null });
    expect(watcher.mayMail(null, null, T0).ok).toBe(false);
  });

  test("a failed email is not retried the next minute", async () => {
    const state = { app: { fails: 1, down_since: null, last_sent_at: null } };
    let tries = 0;
    const send = async () => {
      tries += 1;
      throw new Error("ETIMEDOUT");
    };
    const settings = { pass: "p", to: ["a@x.com"] };
    const prev = process.env.WATCH_TARGETS;
    process.env.WATCH_TARGETS = JSON.stringify([{ key: "app", name: "App", kind: "tcp", host: "127.0.0.1", port: 9 }]);
    try {
      await watcher.round(state, { settings, send });
      await watcher.round(state, { settings, send });
      await watcher.round(state, { settings, send });
    } finally {
      if (prev === undefined) delete process.env.WATCH_TARGETS;
      else process.env.WATCH_TARGETS = prev;
    }
    expect(tries).toBe(1);
    expect(state.__mail.failures).toBe(1);
  });

  test("sends a whole message through an SMTP conversation", async () => {
    const seen = [];
    const server = net.createServer((sock) => {
      let data = false;
      let buf = "";
      sock.write("220 test ready\r\n");
      sock.on("data", (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf("\r\n")) !== -1) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          seen.push(line);
          if (data) {
            if (line === ".") {
              data = false;
              sock.write("250 queued\r\n");
            }
            continue;
          }
          if (/^EHLO/.test(line)) sock.write("250-test\r\n250 AUTH LOGIN\r\n");
          else if (line === "AUTH LOGIN") sock.write("334 VXNlcm5hbWU6\r\n");
          else if (line === Buffer.from("user").toString("base64")) sock.write("334 UGFzc3dvcmQ6\r\n");
          else if (line === Buffer.from("pass").toString("base64")) sock.write("235 ok\r\n");
          else if (/^(MAIL|RCPT)/.test(line)) sock.write("250 ok\r\n");
          else if (line === "DATA") {
            data = true;
            sock.write("354 go\r\n");
          } else if (line === "QUIT") sock.end("221 bye\r\n");
        }
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    try {
      await watcher.sendMail(
        { host: "127.0.0.1", port, user: "user", pass: "pass", from: "alerts@x.com", to: ["a@x.com", "b@x.com"], secure: "plain" },
        { subject: "Urgent: App is not answering", text: "line one\n.starts with a dot" },
      );
    } finally {
      server.close();
    }
    expect(seen.filter((l) => l.startsWith("RCPT TO"))).toEqual(["RCPT TO:<a@x.com>", "RCPT TO:<b@x.com>"]);
    expect(seen).toContain("..starts with a dot");
    expect(seen.some((l) => l.startsWith("Subject: =?UTF-8?B?"))).toBe(true);
  });
});

describe("GitHub probe", () => {
  test("watches both servers, the ops server only by its secret address", () => {
    expect(probe.targets({ OPS_SERVER_HOST: "ops.example" }).map((t) => t.key)).toEqual(["app", "monitor", "tenants", "admin", "server", "ops", "ops-watch", "standby"]);
    expect(probe.targets({ OPS_SERVER_HOST: "ops.example" }).find((t) => t.key === "ops-watch")).toMatchObject({ url: "http://ops.example/watch/health", status: 204 });
    expect(probe.targets({}).map((t) => t.key)).toEqual(["app", "monitor", "tenants", "admin", "server"]);
    // No address is written into this public repository's probe.
    expect(JSON.stringify(probe.targets({}))).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });

  test("the main server is knocked on by its DNS-only name, never through the proxy", () => {
    // praxisls.com goes through Cloudflare since 4 Dec 2026, and Cloudflare
    // does not carry SSH: checking port 22 there reported the server down
    // while it was serving everyone.
    const server = probe.targets({}).find((t) => t.key === "server");
    expect(server).toMatchObject({ kind: "tcp", host: "main-server.praxisls.com", port: 22, expect: "SSH-" });
    for (const t of probe.targets({ OPS_SERVER_HOST: "ops.example" })) {
      if (t.kind === "tcp") expect(t.host).not.toMatch(/^(\*\.)?praxisls\.com$/);
    }
  });

  test("public issue text names what and when, nothing else", () => {
    const ops = probe.targets({ OPS_SERVER_HOST: "10.1.2.3" }).find((t) => t.key === "ops");
    const texts = [
      probe.publicText(ops, "open", { now: T0, notify: "@owner" }),
      probe.publicText(ops, "comment", { now: T0 }),
      probe.publicText(ops, "close", { now: T0 + 30 * 60_000, downSince: new Date(T0).toISOString() }),
    ];
    expect(texts[0]).toBe("Ops Server (the ops server) was not answering at 2026-12-03 10:00 UTC, checked from GitHub.\n\n@owner");
    expect(texts[2]).toBe("All clear: answering again at 2026-12-03 10:30 UTC, about 30 minutes after this issue opened.");
    const dashes = [0x2013, 0x2014].map((c) => String.fromCharCode(c));
    for (const t of texts) {
      expect(t).not.toMatch(/10\.1\.2\.3|ECONN/);
      for (const d of dashes) expect(t.includes(d)).toBe(false);
    }
  });

  test("opens an issue, comments at most once a day, closes on recovery (owner, 8 Dec 2026)", () => {
    expect(probe.decide(fail, null, T0)).toBe("open");
    const issue = { created_at: new Date(T0).toISOString(), last_comment_at: null };
    expect(probe.decide(fail, issue, T0 + 30 * 60_000)).toBeNull();
    expect(probe.decide(fail, issue, T0 + 61 * 60_000)).toBeNull();
    expect(probe.decide(fail, issue, T0 + 23 * 3_600_000)).toBeNull();
    expect(probe.decide(fail, issue, T0 + 24 * 3_600_000)).toBe("comment");
    const commented = { ...issue, last_comment_at: new Date(T0 + 24 * 3_600_000).toISOString() };
    expect(probe.decide(fail, commented, T0 + 30 * 3_600_000)).toBeNull();
    expect(probe.decide(ok, issue, T0 + 70 * 60_000)).toBe("close");
    expect(probe.decide(ok, null, T0)).toBeNull();
  });
});
