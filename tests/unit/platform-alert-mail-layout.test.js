"use strict";

/**
 * The branded layout of every email Praxis LS sends its own people about the
 * platform (src/services/platform/alert-mail.js), and the senders that use it
 * on both servers.
 *
 * What these pin, in the order it would hurt:
 *
 *   1. NOTHING A CALLER PASSES REACHES THE HTML UNESCAPED. A fault's message
 *      can be text an outsider posted from a browser without signing in, and
 *      it goes into an email opened by the people who run the platform.
 *   2. Every message has a plain-text part that says the same thing, so a
 *      client that shows only text, and every filter, still gets it all.
 *   3. The ops server's own SMTP clients send a correct multipart body that
 *      decodes back to exactly what was rendered.
 *   4. The layout ships beside the ops server's agents, so both servers send
 *      the same mail; and the logo it points at exists at twice its size.
 *   5. Subjects keep the shape people filter on, and no copy has a dash.
 */

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const layout = require("../../src/services/platform/alert-mail");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const EVIL = `<script>alert("x")</script><img src=x onerror=alert(1)>`;
const DASHES = /[–—]/;

/** The visible words of the HTML: tags out, entities decoded. */
const visible = (html) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#847;|&zwnj;|&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

/** RFC 2045 quoted-printable, decoded, for checking what was encoded. */
function unqp(s) {
  const bytes = [];
  const text = s.replace(/=\r\n/g, "");
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "=" && /^[0-9A-F]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(text[i], "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8").replace(/\r\n/g, "\n");
}

/** The two parts of a multipart/alternative body, decoded. */
function parts(headers, body) {
  const boundary = /boundary="([^"]+)"/.exec(headers.join("\n"))[1];
  return body
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const [head, ...rest] = chunk.replace(/^\r\n/, "").split("\r\n\r\n");
      return { type: /Content-Type: ([^;]+)/.exec(head)[1], cte: /Content-Transfer-Encoding: (\S+)/.exec(head)[1], content: unqp(rest.join("\r\n\r\n").replace(/\r\n$/, "")) };
    });
}

const FULL = {
  tone: "urgent",
  title: "Praxis LS is not answering",
  lead: ["The app did not answer its ready check for two minutes running.", "Organisations cannot use it."],
  facts: [["Since", "03/12/2026, 14:05 Lagos time"], ["Last Answer", "ECONNREFUSED"]],
  items: ["one line", { tag: "down", tone: "bad", text: "Disk: 96% used" }],
  sections: [{ title: "What Happens Next", lead: "You will hear again in an hour.", groups: [{ title: "New", items: [{ tag: "fatal", tone: "bad", text: "boom" }] }] }],
  action: { label: "Open Status", url: "https://admin.praxisls.com/#/ops" },
  event: "monitor.app.down",
};

describe("the layout", () => {
  test("renders the logo, the label, the headline and the button", () => {
    const { html } = layout.render(FULL);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    // A PNG over HTTPS from the console's host, with its size and its name.
    expect(html).toContain('src="https://admin.praxisls.com/email/praxis-ls-logo.png"');
    expect(html).toMatch(/<img [^>]*width="170" height="52" alt="Praxis LS"/);
    expect(html).not.toMatch(/\.(svg|webp)"/);
    // The severity is a WORD, not only a colour.
    expect(visible(html)).toMatch(/\bUrgent\b/);
    expect(visible(html)).toContain("Praxis LS is not answering");
    expect(html).toContain('href="https://admin.praxisls.com/#/ops"');
    expect(visible(html)).toContain("Open Status");
    expect(visible(html)).toContain("monitor.app.down");
    // Email-client safe: tables, inline styles, no scripts, no external CSS.
    expect(html).toContain('role="presentation"');
    expect(html).not.toMatch(/<script|<link /i);
    expect(html).toContain("max-width:600px");
  });

  test("every tone has a word of its own", () => {
    for (const [tone, word] of Object.entries({ urgent: "Urgent", still: "Still Happening", notice: "Notice", clear: "All Clear", summary: "Summary", test: "Test" })) {
      const { html, text } = layout.render({ tone, title: "t" });
      expect(visible(html)).toContain(word);
      expect(text.split("\n")[0]).toBe(word.toUpperCase());
    }
    // A caller's own word wins (the watcher says Still Down).
    expect(layout.render({ tone: "still", label: "Still Down", title: "t" }).text.split("\n")[0]).toBe("STILL DOWN");
  });

  test("the plain-text part says everything the HTML says", () => {
    const { text } = layout.render(FULL);
    for (const s of [
      "URGENT",
      "Praxis LS is not answering",
      "The app did not answer its ready check for two minutes running.",
      "Since: 03/12/2026, 14:05 Lagos time",
      "Last Answer: ECONNREFUSED",
      "DOWN  Disk: 96% used",
      "WHAT HAPPENS NEXT",
      "  FATAL  boom",
      "Open Status: https://admin.praxisls.com/#/ops",
      "[monitor.app.down]",
      "Praxis LS operations",
      "Console, then Integrations, then Ops alerts",
    ]) {
      expect(text).toContain(s);
    }
    expect(text).not.toMatch(/<[a-z]/i);
  });

  test("says who sent it and why: main server, ops server, or a caller's reason", () => {
    expect(layout.render({ title: "t" }).text).toMatch(/your address is on the Praxis LS alert list/);
    const ops = layout.render({ title: "t", sender: "ops" });
    expect(ops.text).toMatch(/Sent by the ops server/);
    expect(visible(ops.html)).toMatch(/Sent by the ops server/);
    expect(layout.render({ title: "t", reason: "Because a rule names you." }).text).toContain("Because a rule names you.");
  });

  test("escapes every value that reaches the HTML", () => {
    const { html, text } = layout.render({
      tone: "notice",
      label: EVIL,
      title: EVIL,
      lead: [EVIL],
      facts: [[EVIL, EVIL]],
      items: [EVIL, { tag: EVIL, text: EVIL }],
      sections: [{ title: EVIL, lead: EVIL, facts: [[EVIL, EVIL]], items: [EVIL], groups: [{ title: EVIL, items: [EVIL] }] }],
      action: { label: EVIL, url: "https://admin.praxisls.com/#/ops?x=\"><script>" },
      event: EVIL,
      reason: EVIL,
      preheader: EVIL,
    });
    expect(html).not.toMatch(/<script|<img src=x/i);
    // Escaped, so a person reads it as the text it was.
    expect(visible(html)).toContain('<script>alert("x")</script>');
    // The text part is text: nothing to escape, nothing lost.
    expect(text).toContain(EVIL);
  });

  test("a link is only a link when it is http(s)", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "/#/ops", "https://ok.example/a b"]) {
      const { html, text } = layout.render({ title: "t", action: { label: "Go", url } });
      expect(html).not.toContain(`href="${url}`);
      expect(html).not.toMatch(/href="(javascript|data):/i);
      expect(text).not.toContain(url);
    }
    // A bad console URL falls back to the real one, for the logo too.
    const { html } = layout.render({ title: "t", consoleUrl: "javascript:alert(1)" });
    expect(html).toContain('src="https://admin.praxisls.com/email/praxis-ls-logo.png"');
  });

  test("no dashes in anything a person reads", () => {
    for (const tone of Object.keys(layout.TONES)) {
      for (const sender of ["main", "ops"]) {
        const { html, text } = layout.render({ ...FULL, tone, sender });
        expect(visible(html)).not.toMatch(DASHES);
        expect(text).not.toMatch(DASHES);
        expect(text).not.toMatch(/(^|\s)--(\s|$)/m);
      }
    }
  });
});

describe("fromDetail: an alert's detail, whatever its shape", () => {
  test("a string: label lines become facts, the console line the button", () => {
    const d = layout.fromDetail("The disk is filling.\nSince: 14:05\nLast answer: refused\nOpen the console: https://admin.praxisls.com/#/ops");
    expect(d.lead).toEqual(["The disk is filling."]);
    expect(d.facts).toEqual([["Since", "14:05"], ["Last answer", "refused"]]);
    expect(d.action).toEqual({ label: "Open the Console", url: "https://admin.praxisls.com/#/ops" });
    // A sentence with a colon is not a label.
    expect(layout.fromDetail("pg_dump: error: connection failed").lead).toEqual(["pg_dump: error: connection failed"]);
    expect(layout.fromDetail("The weekly restore test of backup 20261203T0200Z failed: rows differ").facts).toEqual([]);
  });

  test("an object: values become facts, lists become sections", () => {
    const d = layout.fromDetail({ error: "Row counts differ", set_id: "x", mismatches: [{ database: "platform", table: "users", expected: 5, actual: 4 }], empty: [] });
    expect(d.facts).toEqual([["Error", "Row counts differ"], ["Set ID", "x"]]);
    expect(d.sections).toEqual([{ title: "Mismatches", items: ["Database: platform, Table: users, Expected: 5, Actual: 4"] }]);
  });

  test("a list: one line each, capped", () => {
    const d = layout.fromDetail(Array.from({ length: 45 }, (_, i) => ({ slug: `t${i}`, reasons: ["slow", "late"] })));
    expect(d.items[0]).toBe("Slug: t0, Reasons: slow, late");
    expect(d.items).toHaveLength(41);
    expect(d.items[40]).toBe("and 5 more");
  });

  test("labels are Title Case", () => {
    expect(layout.humanise("last_ok_at")).toBe("Last OK at");
    expect(layout.humanise("rows_checked")).toBe("Rows Checked");
  });
});

describe("MIME for the ops server's SMTP clients", () => {
  test("quoted-printable keeps lines short and decodes back exactly", () => {
    const original = `${"é".repeat(120)} trailing space \n=equals\t\n${"x".repeat(300)}\nFrançais, Lagos ✓`;
    const encoded = layout.qp(original);
    for (const line of encoded.split("\r\n")) expect(line.length).toBeLessThanOrEqual(76);
    expect(encoded).not.toMatch(/[^\x20-\x7e\r\n]/);
    expect(encoded).toMatch(/space=20\r\n/);
    expect(unqp(encoded)).toBe(original);
  });

  test("text and HTML travel as one multipart/alternative body, text first", () => {
    const { html, text } = layout.render(FULL);
    const m = layout.mime({ text, html });
    expect(m.headers[0]).toMatch(/^Content-Type: multipart\/alternative; boundary="praxis-[a-z0-9-]+"$/);
    const [first, second] = parts(m.headers, m.body);
    expect(first).toEqual({ type: "text/plain", cte: "quoted-printable", content: text });
    expect(second).toEqual({ type: "text/html", cte: "quoted-printable", content: html });
    for (const line of m.body.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998);
  });

  test("plain text alone when there is no HTML", () => {
    const m = layout.mime({ text: "hello\n.dot" });
    expect(m.headers).toEqual(["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable"]);
    expect(m.body).toBe("hello\r\n.dot");
  });

  test("a header is encoded only when it is not plain ASCII", () => {
    expect(layout.encodeHeader("[Praxis LS] Urgent: x [a.b]")).toBe("[Praxis LS] Urgent: x [a.b]");
    expect(layout.encodeHeader("Sauvegarde échouée")).toBe(`=?UTF-8?B?${Buffer.from("Sauvegarde échouée").toString("base64")}?=`);
    expect(layout.encodeHeader("a\r\nBcc: x@y.z")).toBe("a Bcc: x@y.z");
  });
});

describe("the logo", () => {
  test("is a PNG at twice the size the layout shows it", () => {
    const png = fs.readFileSync(path.join(ROOT, "platform-console/public/email/praxis-ls-logo.png"));
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(layout.LOGO.width * 2);
    expect(png.readUInt32BE(20)).toBe(layout.LOGO.height * 2);
    expect(layout.LOGO.path).toBe("/email/praxis-ls-logo.png");
  });
});

describe("the layout travels to the ops server", () => {
  test("the bundle puts it beside the watcher and the backup agent", () => {
    const bundle = read("ops-server/deploy/bundle.sh");
    expect(bundle).toMatch(/cp [^\n]*ops\/monitoring\/watcher\/watcher\.js[^\n]*src\/services\/platform\/alert-mail\.js[^\n]*"\$STAGE\/watcher\/"/);
    expect(bundle).toMatch(/cp [^\n]*backup-agent[^\n]*src\/services\/platform\/alert-mail\.js[^\n]*"\$STAGE\/backup-agent\/"/);
  });

  test("each install puts it where the code requires it", () => {
    expect(read("ops/monitoring/watcher/install.sh")).toMatch(/install -m 644 "\$SRC\/alert-mail\.js" "\$DEST\/alert-mail\.js"/);
    expect(read("ops/monitoring/watcher/docker-compose.yml")).toMatch(/- \.\/alert-mail\.js:\/app\/alert-mail\.js:ro/);
    expect(read("ops-server/backup-agent/Dockerfile")).toMatch(/^COPY [^\n]*\balert-mail\.js\b[^\n]* \.\/$/m);
    expect(read("ops-server/backup-agent/install.sh")).toMatch(/cp "\$HERE\/alert-mail\.js" "\$ROOT\/bin\/"/);
  });

  test("it requires nothing, so plain Node with no packages can run it", () => {
    const src = read("src/services/platform/alert-mail.js");
    expect(src.match(/require\(/g)).toBeNull();
  });
});

describe("main server senders", () => {
  beforeEach(() => jest.resetModules());

  test("an alert goes out as HTML and text, the subject unchanged, the tenant escaped", async () => {
    jest.doMock("../../src/services/platform/settings.service", () => ({ resolve: jest.fn(async (_c, key) => (key === "email" ? { value: { to: "a@x.com, b@x.com" } } : null)) }));
    const send = jest.fn(async () => ({ ok: true }));
    jest.doMock("../../src/services/platform/platform-mail.service", () => ({ send }));
    const routing = require("../../src/services/platform/alert-routing.service");
    routing.mailBrake._reset();
    await routing.raise({ event: "backup.failed", subject: "Backup failed: the dump stopped", detail: { error: EVIL }, tenant: "<b>acme</b>" });
    const msg = send.mock.calls[0][0];
    expect(msg.subject).toBe("[Praxis LS] Urgent: Backup failed: the dump stopped (<b>acme</b>) [backup.failed]");
    expect(msg.to).toEqual(["a@x.com", "b@x.com"]);
    expect(msg.html).toContain("praxis-ls-logo.png");
    expect(msg.html).not.toMatch(/<b>acme|<script/);
    expect(visible(msg.html)).toContain("<b>acme</b>");
    expect(msg.html).toContain('href="https://admin.praxisls.com/#/ops/backups"');
    expect(msg.text).toContain("Organisation: <b>acme</b>");
    expect(msg.text).toContain(`Error: ${EVIL}`);
  });

  test("monitoring's All Clear is green and its headline is the plain title", () => {
    const routing = require("../../src/services/platform/alert-routing.service");
    const { html, text } = routing.alertEmail({ event: "monitor.app.down", severity: "notify", subject: "All clear: Praxis LS is answering again", tone: "clear", headline: "Praxis LS is answering again" });
    expect(text.split("\n").slice(0, 2)).toEqual(["ALL CLEAR", "Praxis LS is answering again"]);
    expect(html).toContain(layout.TONES.clear.fg);
  });

  test("the 8am summary is sections with tags, and fault text stays text", () => {
    const monitoring = require("../../src/services/platform/monitoring-alerts.service");
    const model = monitoring.summaryMail(
      {
        status: {
          release: "abcdef1234567890",
          checks_down: 1,
          checks: [
            { name: "Database", state: "up", detail: "3 ms" },
            { name: "Disk", state: "down", detail: "96% used" },
          ],
          faults: { open: 2, new_today: 1, came_back: 0, spiking: 0 },
        },
        perf: null,
        lastDay: { new: [{ level: "fatal", message: EVIL, tenant_slug: "smartls", last_day: 3 }], came_back: [], spiking: [] },
        alerts: [],
      },
      { day: "2026-12-04", consoleUrl: "https://admin.praxisls.com" },
    );
    expect(model.title).toBe("1 check is down");
    const { html, text } = layout.render(model);
    expect(text).toContain("DOWN  Disk: 96% used");
    expect(text).not.toContain("Database");
    expect(text).toContain("Your summary for 04/12/2026");
    expect(text).toContain("None in the last 24 hours.");
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(visible(html)).toContain(EVIL.slice(0, 40));
    expect(visible(html)).not.toMatch(DASHES);
  });

  test("the console's Test sends the branded test, to the whole list in one message", async () => {
    const send = jest.fn(async () => ({ ok: true, message_id: "m1" }));
    jest.doMock("../../src/services/platform/platform-mail.service", () => ({ send }));
    const probes = require("../../src/services/platform/settings.probes");
    await probes.alertEmail({ to: "a@x.com; b@x.com" });
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0];
    expect(msg.subject).toBe("[Praxis LS] Notice: test alert, the alert email works [alert.test]");
    expect(msg.html).toContain("praxis-ls-logo.png");
    expect(msg.text.split("\n")[0]).toBe("TEST");
    expect(msg.text).toContain("Nothing is wrong");
  });

  test("a fault alert escapes the fault's message and keeps a dash-free subject", async () => {
    const escalation = require("../../src/services/platform/error-escalation.service");
    const { html, text } = escalation.renderEmail(
      { error_id: "e1", level: "fatal", module: "shipments", route: "POST /x", message: EVIL, occurrence_count: 1, last_seen: "2026-12-03T13:02:00Z", tenant_slug: null },
      { name: "Fatal, platform-wide" },
    );
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(text).toContain("Last Seen: 03/12/2026, 14:02 Lagos time");
    expect(text).toContain("Occurrences: 1 time");
    expect(text).toContain("Scope: The whole platform");
    expect(html).toContain('href="https://admin.praxisls.com/#/error-center?id=e1"');
    expect(text).toMatch(/fault alert rule names your address/);
    expect(read("src/services/platform/error-escalation.service.js")).toMatch(/subject: `\[PRAXIS-LS\] \[\$\{String\(match\.level\)\.toUpperCase\(\)\}\] \$\{match\.module \|\| "Platform"\}: /);
  });
});

/** A fake SMTP server (AUTH LOGIN) that records every line the client sends. */
async function fakeSmtp(fn) {
  const seen = [];
  const server = net.createServer((sock) => {
    sock.write("220 hi\r\n");
    let data = false;
    let login = null; // "user", then "pass", while AUTH LOGIN is under way
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString("utf8");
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
        if (login === "user") {
          login = "pass";
          sock.write("334 UGFzc3dvcmQ6\r\n");
        } else if (login === "pass") {
          login = null;
          sock.write("235 ok\r\n");
        } else if (/^EHLO/.test(line)) sock.write("250 ok\r\n");
        else if (line === "AUTH LOGIN") {
          login = "user";
          sock.write("334 VXNlcm5hbWU6\r\n");
        } else if (/^(MAIL|RCPT)/.test(line)) sock.write("250 ok\r\n");
        else if (line === "DATA") {
          data = true;
          sock.write("354 go\r\n");
        } else if (line === "QUIT") sock.end("221 bye\r\n");
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(server.address().port);
  } finally {
    server.close();
  }
  return seen;
}

/** The DATA section of a recorded conversation, un-dot-stuffed. */
function dataOf(seen) {
  const start = seen.indexOf("DATA") + 1;
  const end = seen.indexOf(".", start);
  return seen.slice(start, end).map((l) => (l.startsWith("..") ? l.slice(1) : l));
}

describe("ops server senders", () => {
  const watcher = require("../../ops/monitoring/watcher/watcher.js");
  const agentMail = require("../../ops-server/backup-agent/mail.js");

  test("the watcher's alerts and its test are branded, from the ops server", () => {
    const T0 = Date.parse("2026-12-03T13:05:00Z");
    const down = watcher.message({ key: "server", name: "Main Server", host: "main.example", port: 22 }, "urgent", { down_since: new Date(T0).toISOString(), last_detail: EVIL }, T0 + 3 * 60_000);
    expect(down.subject).toBe("Urgent: The main server is not reachable");
    expect(down.html).toContain("praxis-ls-logo.png");
    expect(down.html).not.toMatch(/<script|<img src=x/);
    expect(down.text).toMatch(/Sent by the ops server/);
    expect(down.text).toContain("Not answering since 03/12/2026, 14:05 Lagos time");
    const still = watcher.message({ key: "app", name: "App", url: "https://x" }, "still", { down_since: new Date(T0).toISOString(), last_detail: "503" }, T0 + 70 * 60_000);
    expect(still.text.split("\n")[0]).toBe("STILL DOWN");
    const test = watcher.testMessage([{ name: "App" }, { name: "Main Server" }]);
    expect(test.subject).toBe("Test: the Praxis LS outside watcher can email you");
    expect(test.text).toContain("Main Server");
    expect(test.html).toContain("Watching Every Minute");
  });

  test("the watcher sends text and HTML as one multipart message", async () => {
    const mail = watcher.testMessage([{ name: "App" }]);
    const seen = await fakeSmtp((port) =>
      watcher.sendMail({ host: "127.0.0.1", port, user: "user", pass: "pass", from: "alerts@x.com", to: ["a@x.com"], secure: "plain" }, mail),
    );
    const data = dataOf(seen);
    const headerEnd = data.indexOf("");
    const headers = data.slice(0, headerEnd);
    expect(headers).toContain("MIME-Version: 1.0");
    expect(headers.some((h) => /^Content-Type: multipart\/alternative; boundary="/.test(h))).toBe(true);
    const [text, html] = parts(headers, data.slice(headerEnd + 1).join("\r\n"));
    expect(text.content).toBe(mail.text);
    expect(html.content).toBe(mail.html);
  });

  test("the backup agent's mail is multipart, its subject encoded when it must be", async () => {
    const { html, text } = layout.render({ tone: "urgent", title: "Sauvegarde échouée", sender: "ops" });
    const c = agentMail.content({ subject: "[Praxis LS] Urgent: Sauvegarde échouée [backup.stale]", text, html });
    expect(c.headers[0]).toBe(`Subject: =?UTF-8?B?${Buffer.from("[Praxis LS] Urgent: Sauvegarde échouée [backup.stale]").toString("base64")}?=`);
    const [t, h] = parts(c.headers, c.body);
    expect(t.content).toBe(text);
    expect(h.content).toBe(html);
    // Without HTML it is the plain text it always was.
    const plainOnly = agentMail.content({ subject: "s", text: "line\n.dot" });
    expect(plainOnly.headers).toContain("Content-Type: text/plain; charset=utf-8");
    expect(agentMail.layout).toBe(layout);
  });
});
