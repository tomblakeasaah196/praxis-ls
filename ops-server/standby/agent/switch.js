/**
 * The switch: carrying out what controller.js decides (doc/STANDBY_RUNBOOK.md).
 *
 * Built by agent.js with the helpers it already has (databases, Docker, mail),
 * so this file holds only what switching adds:
 *
 *   observers     the outside watcher's last minute, and Cloudflare asked
 *                 through its proxy
 *   switchOver    tell the main server to stand down, (when it still answers)
 *                 wait for its last rows and prove the counts equal, take over,
 *                 route the addresses here, move them in Cloudflare
 *   switchBack    show "saving" here, hand the data back (agent.giveBack proves
 *                 the counts), let the main server start, move the addresses
 *   web server    this server's Caddy: the tenant addresses, with a certificate
 *                 for *.praxisls.com (Let's Encrypt over Cloudflare DNS, the way
 *                 the main server gets its own), answering only Cloudflare
 *   messages      email (the ops mail file) and a push to the admin app
 *   drills        once a month at a quiet hour, after the owner's first go
 */
"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const https = require("https");
const controller = require("./controller");
const cloudflare = require("./cloudflare");

const MIN = 60_000;
const CERTBOT_IMAGE = "certbot/dns-cloudflare:v3.0.1@sha256:ab03399d12b324521ed36f09a9c5c05815e90281804cd19f4a78cab0b67b753f";

/** Cloudflare's published ranges (www.cloudflare.com/ips), refreshed daily; these if that fails. */
const CF_RANGES_FALLBACK = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
  "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22", "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32",
  "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

/**
 * A host name safe to write into the web server's configuration, and not one
 * of the zone's own names (those the wildcard site already answers).
 */
function isOwnDomain(host, zone) {
  const h = String(host || "").toLowerCase();
  if (h.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) return false;
  return h !== zone && !h.endsWith(`.${zone}`);
}

/**
 * The web server's site for the tenant addresses (doc/STANDBY_RUNBOOK.md).
 * The zone's names use the Let's Encrypt wildcard, so Cloudflare can check it
 * (Full, strict). A tenant's own domain gets the web server's internal
 * certificate: its zone runs Full, which encrypts without checking the name,
 * exactly as the main server answers it today. Only Cloudflare may connect.
 */
function siteText(zone, ranges, own = []) {
  const body = (refuse) => `	@notcloudflare not remote_ip ${ranges.join(" ")}
	respond @notcloudflare "${refuse}" 403
	encode zstd gzip
	import /etc/caddy-local/standby-route.caddy
	log {
		output stdout
		format console
	}
`;
  let site = `# Written by the standby agent (doc/STANDBY_RUNBOOK.md). Do not edit.
# The tenant addresses, for when this server stands in. Only Cloudflare may
# connect (the addresses go through its proxy), so its CF-Connecting-IP is the
# visitor's real address and nobody can claim another by coming here directly.
*.${zone}, ${zone} {
	tls /certs/live/${zone}/fullchain.pem /certs/live/${zone}/privkey.pem
${body(`Use https://${zone}`)}}
`;
  const names = own.filter((h) => isOwnDomain(h, zone));
  if (names.length) {
    site += `
# Tenants' own domains, from the copy's platform.subdomain.
${names.join(", ")} {
	tls internal
${body("Not served from here")}}
`;
  }
  return site;
}

function createSwitch(ctx) {
  const { CFG, log, run, compose, writeSecret, mainEnv, localEnv, onLocal, onMain, mail, passes } = ctx;
  const SW = {
    stateFile: path.join(CFG.stateDir, "switch.json"),
    requestsDir: path.join(CFG.root, "requests"),
    watcherFile: process.env.WATCHER_STATUS || "/watcher/status.json",
    edgeLocal: process.env.EDGE_LOCAL || "/edge-local",
    certDir: path.join(CFG.root, "certs"),
    zone: process.env.STANDBY_ZONE || "praxisls.com",
    publicUrl: (process.env.WATCH_PUBLIC_URL || "https://admin.praxisls.com").replace(/\/+$/, ""),
  };

  /* ── secrets kept in the copied platform database ────────────────────── */

  /** AES-256-GCM, as src/services/encryption.service.js writes it. */
  function decrypt(encoded) {
    const e = mainEnv();
    if (!e || !/^[0-9a-fA-F]{64}$/.test(e.ENCRYPTION_KEY || "")) throw new Error("no ENCRYPTION_KEY to open a setting with");
    const buf = Buffer.from(encoded, "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(e.ENCRYPTION_KEY, "hex"), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
  }

  /** The Cloudflare key the owner saved in the console (Integrations, Standby Switch). */
  async function cloudflareToken() {
    const e = mainEnv();
    if (!e) return null;
    const row = await onLocal(e.DB_NAME || "praxislsdata", async (cli) => (await cli.query(
      "SELECT value, secret_enc FROM platform.platform_setting WHERE section = 'standby' AND key = 'cloudflare'")).rows[0]).catch(() => null);
    if (!row || !row.secret_enc) return null;
    return { token: decrypt(row.secret_enc), zone: (row.value && row.value.zone) || SW.zone };
  }

  /* ── the two observers ───────────────────────────────────────────────── */

  /** Observer 1: the outside watcher's direct check of the main server. */
  async function watcherObs() {
    let doc;
    let mtime;
    try {
      const [text, st] = await Promise.all([fsp.readFile(SW.watcherFile, "utf8"), fsp.stat(SW.watcherFile)]);
      doc = JSON.parse(text);
      mtime = st.mtimeMs;
    } catch {
      return { fresh: false, down: false, detail: "the watcher has written nothing" };
    }
    const targets = doc.targets || [];
    // The direct check of the main server's address; the app check otherwise.
    const t = targets.find((x) => x.key === "origin") || targets.find((x) => x.key === "app");
    return {
      fresh: Date.now() - mtime < 3 * MIN,
      down: !!(t && !t.ok && t.down_since),
      detail: t ? `${t.name}: ${t.ok ? "answering" : t.detail || "no answer"}` : "no main-server check",
    };
  }

  /** Observer 2: the same question asked through Cloudflare's proxy. */
  async function edgeObs() {
    try {
      const res = await fetch(`https://${SW.zone}/api/health`, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { "User-Agent": "praxis-standby-agent", "Cache-Control": "no-cache" } });
      await res.arrayBuffer().catch(() => null);
      return { status: res.status, viaCloudflare: Boolean(res.headers.get("cf-ray")) };
    } catch (err) {
      return { error: (err.cause && err.cause.code) || err.name || err.message };
    }
  }

  /** The main server's own address, answered directly (TLS checked against its name). */
  async function originHealth(timeoutMs = 8000) {
    // A test points this at a stand-in; production always asks the address.
    if (process.env.STANDBY_ORIGIN_HEALTH_URL) {
      try {
        const res = await fetch(process.env.STANDBY_ORIGIN_HEALTH_URL, { signal: AbortSignal.timeout(timeoutMs) });
        const j = await res.json().catch(() => ({}));
        return { up: res.status === 200 && j.ok === true, dormant: j.dormant === true, status: res.status };
      } catch (err) {
        return { up: false, error: err.message };
      }
    }
    const ip = localEnv().MAIN_HOST;
    return new Promise((resolve) => {
      if (!ip) return resolve({ up: false, error: "MAIN_HOST is not set" });
      const req = https.get({ host: ip, servername: SW.zone, headers: { Host: SW.zone }, path: "/api/health", timeout: timeoutMs }, (res) => {
        let body = "";
        res.on("data", (d) => (body = (body + d).slice(0, 4000)));
        res.on("end", () => {
          let j = {};
          try {
            j = JSON.parse(body);
          } catch {
            /* not JSON: an nginx page, which is not the app answering */
          }
          resolve({ up: res.statusCode === 200 && j.ok === true, dormant: j.dormant === true, status: res.statusCode });
        });
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (err) => resolve({ up: false, error: err.code || err.message }));
    });
  }

  async function mainReachable() {
    try {
      await onMain("postgres", (cli) => cli.query("SELECT 1"));
      return true;
    } catch {
      return false;
    }
  }

  /* ── requests from the console and the email link ────────────────────── */

  async function takeRequests() {
    let names = [];
    try {
      names = (await fsp.readdir(SW.requestsDir)).filter((n) => /^\d+-[0-9a-f]+\.json$/.test(n)).sort();
    } catch {
      return [];
    }
    const out = [];
    for (const n of names) {
      const file = path.join(SW.requestsDir, n);
      try {
        const r = JSON.parse(await fsp.readFile(file, "utf8"));
        // Ten minutes old is too old to act on: whoever asked has seen nothing happen.
        // "drill" only ever comes from the agent's own command; the watch
        // service accepts nothing but the two switches.
        if (["switch-now", "switch-back-now", "drill"].includes(r.action) && Date.now() - Date.parse(r.at) < 10 * MIN) {
          out.push({ action: r.action, by: String(r.by || "").slice(0, 200), via: r.via || null });
        }
      } catch {
        /* a half-written or foreign file: removed below like any other */
      }
      await fsp.rm(file, { force: true });
    }
    return out;
  }

  /* ── this server's web server ────────────────────────────────────────── */

  async function cfRanges(state) {
    if (state.cfRanges && Date.now() - Date.parse(state.cfRanges.at) < 24 * 60 * MIN) return state.cfRanges.list;
    try {
      const lists = await Promise.all(["ips-v4", "ips-v6"].map(async (f) => (await (await fetch(`https://www.cloudflare.com/${f}`, { signal: AbortSignal.timeout(10_000) })).text())
        .split(/\s+/).filter((l) => /^[0-9a-f.:]+\/\d+$/i.test(l))));
      const list = [...lists[0], ...lists[1]];
      if (list.length > 10) {
        state.cfRanges = { at: new Date().toISOString(), list };
        return list;
      }
    } catch {
      /* the fallback list below */
    }
    return CF_RANGES_FALLBACK;
  }

  const ROUTES = {
    standby: `# Written by the standby agent. This server is the copy: it serves no tenant.
respond "Praxis LS is not served from this server right now." 503
`,
    active: `# Written by the standby agent. This server stands in: the app answers.
reverse_proxy praxis-standby-api:8080 {
	header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
	header_up X-Real-IP {http.request.header.CF-Connecting-IP}
	header_up X-Forwarded-Proto https
}
`,
    saving: `# Written by the standby agent. The data is being handed back to the main server.
header Retry-After 60
header Content-Type "text/html; charset=utf-8"
respond "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><meta http-equiv=refresh content=20><title>Saving</title><body style='font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1b2430'><h1 style='font-size:1.4rem'>Saving your work</h1><p>Praxis LS is moving back to its main server. This takes about a minute. Nothing you entered is lost. Reload this page shortly.</p>" 503
`,
  };

  async function writeIfChanged(file, text) {
    if ((await fsp.readFile(file, "utf8").catch(() => null)) === text) return false;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(`${file}.partial`, text, { mode: 0o644 });
    await fsp.rename(`${file}.partial`, file);
    return true;
  }

  async function reloadCaddy() {
    const r = await run("docker", ["exec", "praxis-edge", "caddy", "reload", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"], { timeoutMs: 60_000 });
    if (r.code !== 0) throw new Error(`the web server did not take the new route: ${r.err.trim().slice(-300)}`);
  }

  /** Point the tenant addresses on this server at `mode` (standby | active | saving). */
  async function route(mode) {
    const changed = await writeIfChanged(path.join(SW.edgeLocal, "standby-route.caddy"), ROUTES[mode]);
    if (changed && fs.existsSync(path.join(SW.edgeLocal, "standby-site.caddy"))) await reloadCaddy();
    return changed;
  }

  function certInfo() {
    try {
      const pem = fs.readFileSync(path.join(SW.certDir, "live", SW.zone, "fullchain.pem"), "utf8");
      const x = new crypto.X509Certificate(pem);
      return { notAfter: new Date(x.validTo), names: x.subjectAltName };
    } catch {
      return null;
    }
  }

  /**
   * *.praxisls.com and praxisls.com from Let's Encrypt, proven over Cloudflare
   * DNS with the owner's key (the same way the main server gets its own), so
   * Cloudflare can check this server's certificate (Full, strict) the moment
   * the addresses move. Renewed from 30 days before it ends.
   */
  async function ensureCertificate(state, cf) {
    const have = certInfo();
    if (have && have.notAfter - Date.now() > 30 * 24 * 60 * MIN) return { ok: true, notAfter: have.notAfter.toISOString() };
    if (!cf) return { ok: Boolean(have), why: "no Cloudflare key saved yet" };
    if (state.certTriedAt && Date.now() - Date.parse(state.certTriedAt) < 6 * 60 * MIN) return { ok: Boolean(have), why: state.certError || "waiting before trying again" };
    state.certTriedAt = new Date().toISOString();
    await fsp.mkdir(SW.certDir, { recursive: true });
    await writeSecret(path.join(CFG.secretsDir, "cloudflare.ini"), `dns_cloudflare_api_token = ${cf.token}\n`);
    const r = await run("docker", ["run", "--rm",
      "-v", `${SW.certDir}:/etc/letsencrypt`,
      "-v", `${path.join(CFG.secretsDir, "cloudflare.ini")}:/cf.ini:ro`,
      CERTBOT_IMAGE, "certonly", "--non-interactive", "--agree-tos", "--register-unsafely-without-email",
      "--dns-cloudflare", "--dns-cloudflare-credentials", "/cf.ini", "--dns-cloudflare-propagation-seconds", "30",
      "--cert-name", SW.zone, "-d", SW.zone, "-d", `*.${SW.zone}`, "--keep-until-expiring"], { timeoutMs: 10 * MIN });
    if (r.code !== 0) {
      state.certError = `certificate not issued: ${(r.err || r.out).trim().split("\n").slice(-3).join(" ").slice(0, 300)}`;
      log("certificate", { error: state.certError });
      return { ok: Boolean(have), why: state.certError };
    }
    state.certError = null;
    log("certificate issued", { notAfter: certInfo() && certInfo().notAfter });
    return { ok: true, issued: true };
  }

  /**
   * Tenants' own domains (smartlsgroup.com and www, 4 Dec 2026): CNAMEs in their
   * own Cloudflare zone to the praxisls.com apex, so they follow a switch
   * without the key needing that zone. Read from the copy; on a failed read
   * the last list is kept rather than dropping a live domain from the site.
   */
  async function ownDomains(state) {
    const e = mainEnv();
    const got = await onLocal((e && e.DB_NAME) || "praxislsdata", async (cli) => (await cli.query(
      "SELECT lower(host::text) AS host FROM platform.subdomain WHERE is_custom_domain ORDER BY 1")).rows.map((r) => r.host))
      .catch((err) => {
        log("own domains", { err: err.message });
        return null;
      });
    if (got) state.ownDomains = got.filter((h) => isOwnDomain(h, SW.zone));
    return state.ownDomains || [];
  }

  /** The tenant addresses' site on this server, once it has a certificate. */
  async function ensureSite(state) {
    if (!certInfo()) return false;
    const site = siteText(SW.zone, await cfRanges(state), await ownDomains(state));
    const routeFile = path.join(SW.edgeLocal, "standby-route.caddy");
    if (!fs.existsSync(routeFile)) await fsp.writeFile(routeFile, ROUTES.standby, { mode: 0o644 });
    if (await writeIfChanged(path.join(SW.edgeLocal, "standby-site.caddy"), site)) await reloadCaddy();
    return true;
  }

  /* ── messages ────────────────────────────────────────────────────────── */

  async function push(msg) {
    // The app's own push code, in the copy's app container (scripts/ops/standby-push.js).
    const r = await run("docker", ["exec", "praxis-standby-api", "node", "scripts/ops/standby-push.js", JSON.stringify(msg)], { timeoutMs: 60_000 });
    if (r.code !== 0) log("push not sent", { err: r.err.trim().slice(-200) });
  }

  function switchLink(incident) {
    const e = ctx.identity();
    if (!e || !passes) return null;
    const ms = Math.max(5 * MIN, Date.parse(incident.deadline) - Date.now() + 5 * MIN);
    const jti = crypto.randomBytes(9).toString("base64url");
    const { pass } = passes.sign(e, { sub: `switch-link:${jti}:${incident.id}`, name: "Switch now link", kind: "switch-link", caps: ["standby:switch-now"], ms });
    return `${SW.publicUrl}/#/ops/server?switch=${pass}`;
  }

  async function tell(state, kind, data) {
    const L = controller.fmtLagos;
    const m = {
      holdoff_start: () => ({
        subject: "Main server down: the standby takes over in " + data.incident.holdMinutes + " minutes unless it comes back",
        text: `The main server has stopped answering, and two independent checks agree (the ops server's watcher, reaching it directly, and Cloudflare, through its own network).\n\nIf it does not come back, the standby server takes over automatically at ${L(new Date(data.incident.deadline))} (${data.incident.holdMinutes} minutes, so a provider restart does not cause a switch). Nothing is needed from you.\n\nIf you already know it will not come back soon, switch now:\n${data.link || "(open Ops Server in the admin console)"}\nThe link works once, until the switch, on a device that has signed in to the console before.`,
        push: { title: "Main server down", body: `Standby takes over at ${L(new Date(data.incident.deadline)).slice(11)} unless it comes back.` },
      }),
      holdoff_tick: () => ({
        subject: `Main server still down: the standby takes over in ${data.minutesLeft} minutes`,
        text: `The main server is still not answering. The standby server takes over at ${L(new Date(data.incident.deadline))}, in ${data.minutesLeft} minutes.\n\nSwitch now instead:\n${data.link || "(open Ops Server in the admin console)"}`,
        push: { title: `Standby takes over in ${data.minutesLeft} min`, body: "The main server is still not answering." },
      }),
      recovered: () => ({
        subject: "Main server back: no switch needed",
        text: `The main server is answering again (${L(new Date(data.recoveredAt))}). The standby server did not take over; nothing changed for users beyond the minutes it was down.`,
        push: { title: "Main server back", body: "No switch was needed." },
      }),
      switched_over: () => ({
        subject: "Praxis LS now runs on the standby server",
        text: `The standby server took over at ${L(new Date(data.at))} (${data.reason}${data.by ? `, by ${data.by}` : ""}).\n\n${data.planned ? `The main server was still reachable, so it handed over its last rows first: every table's count matched (${data.tables} tables).` : `Data entered on the main server in the last ${data.lagSeconds === null ? "few" : Math.max(1, Math.round(data.lagSeconds))} second(s) before it failed may be missing; everything before that is here.`}\n\nThe switch took ${Math.round(data.ms / 1000)} seconds. Users keep the same addresses and stay signed in. When the main server is back and holds everything entered here, the switch back is booked for the next quiet time (22:00 to 05:00 Lagos), and you will be told when.`,
        push: { title: "Running on the standby server", body: `Took over in ${Math.round(data.ms / 1000)} s.` },
      }),
      switch_failed: () => ({
        subject: "URGENT: the switch to the standby server did not complete",
        text: `The standby server could not finish taking over: ${data.error}\n\nSee doc/STANDBY_RUNBOOK.md, "If a switch stops half way". The ops server keeps trying nothing on its own until a person looks.`,
        push: { title: "Switch did not complete", body: String(data.error).slice(0, 100) },
      }),
      return_booked: () => ({
        subject: `Switch back to the main server booked for ${L(new Date(data.at))}`,
        text: `The main server has been back for 30 minutes and holds everything entered on the standby. Praxis LS moves back to it at ${L(new Date(data.at))}; users see a "saving" page for about a minute. To do it sooner, press Switch Back Now on Ops Server.`,
        push: null,
      }),
      return_soon: () => ({ subject: `Switch back to the main server in 30 minutes`, text: `At ${L(new Date(data.at))} Praxis LS moves back to the main server. Users see a "saving" page for about a minute.`, push: null }),
      return_postponed: () => ({ subject: "Switch back postponed", text: "The main server stopped answering, or fell behind the standby, so the booked switch back is off. It is booked again once it holds everything for 30 minutes.", push: null }),
      switch_back_refused: () => ({ subject: "Switch back not done yet", text: `Switch Back Now was pressed, but ${data.why}. It runs as soon as that changes, at the next quiet time, or press it again then.`, push: null }),
      switched_back: () => ({
        subject: "Praxis LS is back on the main server",
        text: `The main server took over again at ${L(new Date(data.at))} (${data.reason}). Before it did, every table was counted on both servers: all ${data.tables} matched, so nothing entered on the standby was lost. The "saving" pause lasted ${Math.round(data.pauseMs / 1000)} seconds. The standby server is the live copy again.`,
        push: { title: "Back on the main server", body: `Saving pause ${Math.round(data.pauseMs / 1000)} s; every table matched.` },
      }),
      switch_back_failed: () => ({
        subject: "URGENT: the switch back did not complete; the standby still serves",
        text: `The switch back stopped: ${data.error}\n\nThe standby server serves users again; nothing was lost. See doc/STANDBY_RUNBOOK.md, "If a switch stops half way".`,
        push: { title: "Switch back did not complete", body: "The standby still serves." },
      }),
      drill_report: () => ({ subject: `Standby drill: switch over ${Math.round(data.overMs / 1000)} s, switch back ${Math.round(data.backMs / 1000)} s, nothing lost`, text: data.text, push: null }),
    }[kind];
    if (!m) return;
    const msg = m();
    log("message", { kind, subject: msg.subject });
    if (mail) {
      // The branded layout every platform email shares, when the agent gives
      // it (agent.js branded); plain text otherwise.
      const tone = /^URGENT/.test(msg.subject) || kind === "holdoff_start" || kind === "holdoff_tick"
        ? "urgent"
        : /^(recovered|switched_back)$/.test(kind) ? "clear" : "notice";
      const lead = String(msg.text).split(/\n\n+/).map((p) => p.trim()).filter(Boolean);
      const message = typeof ctx.branded === "function"
        ? ctx.branded(msg.subject, { tone, title: msg.subject.replace(/^URGENT:\s*/, ""), lead, event: `standby.${kind}` })
        : { subject: `[Praxis LS] ${msg.subject}`, text: msg.text };
      const out = await mail.send(CFG.mailFile, state.mailBrake || {}, message);
      state.mailBrake = out.brake;
      if (!out.sent) log("email not sent", { reason: out.reason });
    }
    if (msg.push) await push({ ...msg.push, url: "/#/ops/server", tag: `standby-${kind}`, requireInteraction: kind.startsWith("holdoff") });
  }

  /* ── switching ───────────────────────────────────────────────────────── */

  async function waitMainQuiet(dbs, ms = 90_000) {
    const until = Date.now() + ms;
    for (;;) {
      const n = await onMain("postgres", async (cli) => (await cli.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE backend_type = 'client backend' AND datname = ANY($1)
            AND application_name NOT IN ('praxis-standby-agent') AND pid <> pg_backend_pid()`, [dbs])).rows[0].n).catch(() => null);
      if (n === 0 || n === null) return n === 0;
      if (Date.now() > until) return false;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /** Every row the main server has, on this server (a heartbeat through each copy). */
  async function waitCaughtUp(dbs, ms = 60_000) {
    for (const db of dbs) {
      const wrote = await onMain(db, async (cli) => (await cli.query(
        `INSERT INTO praxis_standby.beat (id, beat_at, origin) VALUES (1, clock_timestamp(), 'final')
         ON CONFLICT (id) DO UPDATE SET beat_at = EXCLUDED.beat_at, origin = 'final' RETURNING beat_at`)).rows[0].beat_at);
      const until = Date.now() + ms;
      for (;;) {
        const got = await onLocal(db, async (cli) => (await cli.query("SELECT beat_at FROM praxis_standby.beat WHERE id = 1")).rows[0]);
        if (got && got.beat_at >= wrote) break;
        if (Date.now() > until) throw new Error(`${db}: the main server's last rows did not arrive within ${ms / 1000} s`);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  async function switchOver(state, a) {
    const t0 = Date.now();
    const steps = [];
    const step = (name) => steps.push({ name, ms: Date.now() - t0 });
    const cf = await cloudflareToken();
    const ips = { main: localEnv().MAIN_HOST, standby: localEnv().OPS_PUBLIC_IP };
    const st = await ctx.lastStatus();
    const dbs = (st.databases || []).map((d) => d.db).filter(Boolean);
    const lagSeconds = Math.max(0, ...(st.databases || []).map((d) => Number(d.lagSeconds) || 0));
    let tables = null;
    try {
      await ctx.setInCharge("standby");
      step("main server told to stand down");
      if (a.planned) {
        const quiet = await waitMainQuiet(dbs);
        step(quiet ? "main server's app stopped writing" : "main server's app still connected after 90 s (going on)");
        await waitCaughtUp(dbs);
        step("every row of the main server is here");
        let diffs = 0;
        tables = 0;
        for (const db of dbs) {
          const [x, y] = await Promise.all([ctx.countRows(CFG.mainDb, db), ctx.countRows(CFG.localDb, db)]);
          tables += Object.keys(x).length;
          diffs += Object.keys({ ...x, ...y }).filter((k) => x[k] !== y[k]).length;
        }
        if (diffs) throw new Error(`${diffs} table(s) have different row counts on the two servers; not taking over`);
        step(`row counts equal on all ${tables} tables`);
      }
      const pStart = Date.now() - t0;
      const p = await ctx.promote({ reason: a.reason });
      for (const s of p.steps) steps.push({ name: s.name, ms: pStart + s.ms });
      // From here the data lives on this server: a step that fails is reported
      // and the switch carries on, rather than leaving users nowhere.
      try {
        await route("active");
        step("this server's web server routes to the app");
      } catch (err) {
        step(`web server route NOT set (${err.message}); set it by hand (runbook section 7)`);
      }
      if (cf && ips.main && ips.standby) {
        const zone = await cloudflare.zoneId(cf.token, cf.zone);
        const moved = await cloudflare.move(cf.token, zone, { from: ips.main, to: ips.standby });
        state.moved = { zone, ids: moved.moved, names: moved.names };
        step(`addresses moved here in Cloudflare (${moved.names.join(", ")})`);
      } else {
        step("addresses NOT moved: no Cloudflare key saved");
      }
      const report = { event: "switch-over", reason: a.reason, by: a.by || null, planned: !!a.planned, steps, ms: Date.now() - t0, at: new Date().toISOString(), lagSeconds: a.planned ? 0 : lagSeconds, tables };
      await ctx.record(report);
      await tell(state, "switched_over", report);
      return report;
    } catch (err) {
      steps.push({ name: `stopped: ${err.message}`, ms: Date.now() - t0 });
      // Stopped before this server took over: the main server must not be left
      // dormant with nobody serving. Hand the note straight back.
      if ((await ctx.readRole()) !== "active") {
        await ctx.setInCharge("main").catch(() => {});
        steps.push({ name: "main server told to serve again (this server never took over)", ms: Date.now() - t0 });
      }
      await ctx.record({ event: "switch-over-failed", reason: a.reason, steps, error: err.message });
      await tell(state, "switch_failed", { error: err.message });
      throw err;
    }
  }

  async function switchBack(state, a) {
    const t0 = Date.now();
    const steps = [];
    const step = (name) => steps.push({ name, ms: Date.now() - t0 });
    const cf = await cloudflareToken();
    const ips = { main: localEnv().MAIN_HOST, standby: localEnv().OPS_PUBLIC_IP };
    let tables = 0;
    try {
      await route("saving");
      step('"saving" page shown');
      const gStart = Date.now() - t0;
      const g = await ctx.giveBack();
      for (const s of g.steps) steps.push({ name: s.name, ms: gStart + s.ms });
      tables = g.tables || null;
      // The main server's dormant processes restart and start for real.
      const until = Date.now() + 3 * MIN;
      for (;;) {
        const h = await originHealth();
        if (h.up && !h.dormant) break;
        if (Date.now() > until) throw new Error("the main server's app did not start within 3 minutes of being told to serve");
        await new Promise((r) => setTimeout(r, 2000));
      }
      step("main server's app answering");
      if (cf && state.moved && state.moved.ids && state.moved.ids.length) {
        await cloudflare.move(cf.token, state.moved.zone, { from: ips.standby, to: ips.main, only: state.moved.ids });
        step(`addresses moved back in Cloudflare (${state.moved.names.join(", ")})`);
        state.moved = null;
      }
      await route("standby");
      const pauseMs = Date.now() - t0;
      step("this server's web server stops serving the tenant addresses");
      const report = { event: "switch-back", reason: a.reason, by: a.by || null, steps, ms: pauseMs, pauseMs, at: new Date().toISOString(), tables };
      await ctx.record(report);
      await tell(state, "switched_back", report);
      return report;
    } catch (err) {
      steps.push({ name: `stopped: ${err.message}`, ms: Date.now() - t0 });
      // Serve again from here: giveBack only changes the main server once
      // the counts are equal, and the app here starts again as it was.
      if ((await ctx.readRole()) === "active") {
        await compose(["up", "-d", "api"]);
        await compose(["--profile", "active", "up", "-d", "worker"]);
        await route("active").catch(() => {});
      }
      await ctx.record({ event: "switch-back-failed", reason: a.reason, steps, error: err.message });
      await tell(state, "switch_back_failed", { error: err.message });
      throw err;
    }
  }

  /* ── the controller's tick, every loop ───────────────────────────────── */

  async function reverseSummary() {
    try {
      const r = await ctx.returnReadiness();
      if (!r.length || r.every((d) => !d.subscribed)) return "none";
      if (r.some((d) => d.level === "copying")) return "building";
      return r.every((d) => d.level === "ok") ? "in_step" : "behind";
    } catch {
      return "none";
    }
  }

  async function tick(state, status) {
    const s = (state.switch = state.switch || {});
    const now = new Date();
    const role = await ctx.readRole();
    const cf = await cloudflareToken().catch(() => null);

    // The web server and its certificate, once there is a key (cheap when done).
    if (cf || certInfo()) {
      s.cert = await ensureCertificate(s, cf).catch((err) => ({ ok: false, why: err.message }));
      await ensureSite(s).catch((err) => log("web server site", { err: err.message }));
      await route(role === "active" ? "active" : "standby").catch((err) => log("web server route", { err: err.message }));
    }

    // Armed only when the addresses already go through Cloudflare to one of the two servers.
    if (cf && (!s.armedAt || now - Date.parse(s.armedAt) > 5 * MIN)) {
      const ips = { main: localEnv().MAIN_HOST, standby: localEnv().OPS_PUBLIC_IP };
      s.armed = await cloudflare.armed(cf.token, cf.zone, ips).then((x) => ({ armed: x.armed, pointsAt: x.pointsAt, why: x.why })).catch((err) => ({ armed: false, why: err.message }));
      s.armedAt = now.toISOString();
    }
    const auto = Boolean(cf && s.armed && s.armed.armed && s.cert && s.cert.ok);

    // The observers once a minute; requests every loop.
    const requests = await takeRequests();
    if (!s.obsAt || now - Date.parse(s.obsAt) >= MIN || requests.length) {
      s.obs = { watcher: await watcherObs(), edge: await edgeObs(), mainReachable: await mainReachable() };
      s.obsAt = now.toISOString();
    }
    if (role === "active") {
      s.reverse = await reverseSummary();
      if (s.obs.mainReachable) s.mainBackSince = s.mainBackSince || now.toISOString();
      else s.mainBackSince = null;
    }
    // A monthly drill, once the owner has said go: first Sunday, 02:00 Lagos.
    if (s.drills && s.drills.enabled && role !== "active" && !requests.length) {
      const due = s.drills.next ? Date.parse(s.drills.next) : 0;
      if (due && now.getTime() >= due && controller.inQuietWindow(now)) requests.push({ action: "drill", by: "monthly drill" });
    }

    const obs = {
      role,
      auto,
      watcher: s.obs.watcher,
      edge: s.obs.edge,
      mainReachable: s.obs.mainReachable,
      mainBackStable: Boolean(s.mainBackSince && now - Date.parse(s.mainBackSince) >= 30 * MIN),
      reverse: s.reverse || "none",
      requests,
    };
    const r = controller.step(s.ctl || {}, obs, now);
    s.ctl = r.ctl;
    for (const a of r.actions) {
      try {
        if (a.do === "mail") {
          const link = a.kind && a.kind.startsWith("holdoff") ? switchLink(a.incident) : null;
          await tell(state, a.kind, { ...a, link });
        } else if (a.do === "switch_over") {
          const drill = a.reason === "drill";
          const report = await switchOver(s, a);
          s.ctl = { phase: "standing_in", standIn: { since: report.at, reason: a.reason, drill } };
          if (drill) s.drillOver = report;
        } else if (a.do === "reverse_sync") {
          await ctx.reverseSync();
        } else if (a.do === "switch_back") {
          const report = await switchBack(s, a);
          if (s.ctl.standIn && s.ctl.standIn.drill && s.drillOver) {
            const text = [
              `Monthly standby drill, ${controller.fmtLagos(new Date(s.drillOver.at))}.`,
              "",
              `Switch over (planned, main server reachable): ${Math.round(s.drillOver.ms / 1000)} s, row counts equal on all ${s.drillOver.tables} tables before it.`,
              ...s.drillOver.steps.map((x) => `  ${(x.ms / 1000).toFixed(1)} s  ${x.name}`),
              "",
              `Switch back: ${Math.round(report.ms / 1000)} s of "saving" pause, row counts equal on all ${report.tables} tables before it.`,
              ...report.steps.map((x) => `  ${(x.ms / 1000).toFixed(1)} s  ${x.name}`),
            ].join("\n");
            await tell(state, "drill_report", { overMs: s.drillOver.ms, backMs: report.ms, text });
            s.lastDrill = { at: s.drillOver.at, overMs: s.drillOver.ms, backMs: report.ms };
            s.drillOver = null;
            if (s.drills) s.drills.next = nextDrill(now).toISOString();
          }
          s.ctl = { phase: "normal" };
        }
      } catch (err) {
        log("switch action failed", { action: a.do, err: err.message });
        s.lastError = { at: now.toISOString(), action: a.do, error: err.message };
      }
    }

    status.switch = {
      phase: s.ctl.phase,
      armed: auto,
      armedWhy: auto ? null : !cf ? "no Cloudflare key saved yet" : s.armed && s.armed.why ? s.armed.why : s.cert && !s.cert.ok ? s.cert.why : "checking",
      incident: s.ctl.incident ? { deadline: s.ctl.incident.deadline, holdMinutes: s.ctl.incident.holdMinutes, downSince: s.ctl.incident.downSince } : null,
      standIn: s.ctl.standIn ? { since: s.ctl.standIn.since, reason: s.ctl.standIn.reason, returnAt: s.ctl.standIn.returnAt || null, drill: !!s.ctl.standIn.drill } : null,
      reverse: role === "active" ? s.reverse : null,
      observers: { watcher: controller.watcherVerdict(s.obs.watcher), edge: controller.edgeVerdict(s.obs.edge) },
      lastDrill: s.lastDrill || null,
      drills: s.drills ? { enabled: !!s.drills.enabled, next: s.drills.next || null } : { enabled: false, next: null },
      lastError: s.lastError || null,
      certificate: s.cert ? { ok: !!s.cert.ok, notAfter: s.cert.notAfter || null } : null,
    };
  }

  /** First Sunday of next month, 02:00 Lagos (01:00 UTC). */
  function nextDrill(from) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1, 1, 0, 0));
    while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1);
    return d;
  }

  /** The cutover: the apex and the wildcard through Cloudflare's proxy (on) or not (off). */
  async function proxy(on) {
    const cf = await cloudflareToken();
    if (!cf) throw new Error("no Cloudflare key saved (Integrations, Standby Switch)");
    if (on && !certInfo()) throw new Error("this server has no certificate for the addresses yet; wait for the agent to get it");
    return cloudflare.setProxied(cf.token, cf.zone, { main: localEnv().MAIN_HOST, standby: localEnv().OPS_PUBLIC_IP }, on);
  }

  return { tick, switchOver, switchBack, route, ensureCertificate, originHealth, edgeObs, watcherObs, nextDrill, takeRequests, proxy, ROUTES };
}

module.exports = { createSwitch, siteText, isOwnDomain, CF_RANGES_FALLBACK, CERTBOT_IMAGE };
