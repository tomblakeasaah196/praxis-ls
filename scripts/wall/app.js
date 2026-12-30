/**
 * The real app, started in this process, with everything that would leave it
 * caught instead: emails, phone alerts, jobs, and any call to the network.
 *
 * Papers are not drawn by a browser here. The page a browser would be given is
 * answered as it is, so every word of a PDF is searched, the check needs no
 * browser, and a thousand papers take seconds.
 */
"use strict";

const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const fs = require("fs");

const PAPER = "%PDF-WALL ";

/** What left the app, in order. `take()` empties the list and returns it. */
function box() {
  let list = [];
  return { add: (x) => list.push(x), take: () => { const out = list; list = []; return out; } };
}

const sent = { mail: box(), push: box(), jobs: box(), refused: box(), prompts: box(), model: null };

/** Before anything of the app is loaded: its settings read the environment once. */
function prepare() {
  const set = (k, v) => { process.env[k] = v; };
  set("PRAXIS_SKIP_DOTENV", "1");
  process.env.NODE_ENV ||= "test";
  process.env.LOG_LEVEL ||= "silent";
  set("RATE_LIMIT_API_PER_MIN", "100000000");
  set("JWT_ACCESS_TTL", "3h");
  set("STORAGE_LOCAL_PATH", fs.mkdtempSync(path.join(os.tmpdir(), "wall-files-")));
  // Long enough for the app to make private links with; they open nothing that lives.
  for (const k of ["JWT_ACCESS_SECRET", "SIGNATURE_TOKEN_PEPPER"]) if ((process.env[k] || "").length < 32) set(k, require("crypto").randomBytes(32).toString("hex"));
  set("ENABLE_WORKERS", "false");
  set("SMTP_HOST", "mail.wallcheck.test");
  set("SMTP_USER", "wallcheck");
  set("SMTP_PASS", "not-a-secret");
  // Phone alerts need a pair of keys; this one is made for the run and signs nothing.
  const keys = require("web-push").generateVAPIDKeys();
  set("VAPID_PUBLIC_KEY", keys.publicKey);
  set("VAPID_PRIVATE_KEY", keys.privateKey);
  for (const k of ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ALERT_WEBHOOK_URL", "ALERT_EMAIL"]) set(k, "");
}

/** Only this machine's own database, Redis and server may be spoken to. */
function closeNetwork(allowed) {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guarded(...args) {
    const o = Array.isArray(args[0]) ? args[0][0] : args[0];
    const port = Number(o && typeof o === "object" ? o.port : o);
    const host = String((o && o.host) || "localhost");
    if ((o && o.path) || allowed.has(port)) return connect.apply(this, args);
    sent.refused.add({ host, port });
    process.nextTick(() => this.destroy(Object.assign(new Error(`wall check: no network (${host}:${port})`), { code: "ECONNREFUSED" })));
    return this;
  };
}

function catchWhatLeaves() {
  const nodemailer = require("nodemailer");
  const create = nodemailer.createTransport;
  nodemailer.createTransport = (o, ...rest) => {
    if (o && o.streamTransport) return create(o, ...rest);
    return {
      sendMail: async (m) => { sent.mail.add(m); return { messageId: `<${Date.now()}@wallcheck.test>`, accepted: [].concat(m.to || []), rejected: [] }; },
      verify: async () => true, close() {}, on() {},
    };
  };
  const webpush = require("web-push");
  webpush.sendNotification = async (sub, payload) => { sent.push.add({ endpoint: sub.endpoint, payload: String(payload) }); return { statusCode: 201 }; };

  const producer = require("../../src/jobs/queue-producer");
  producer.enqueue = async (queue, name, data, opts) => { sent.jobs.add({ queue, name, data, opts }); return { id: "wall" }; };

  // A nightly job goes through every organisation of the server. Here it stays on the
  // copies this process made: another part of the check may be at work on the others.
  const registry = require("../../src/services/tenant/registry.service");
  const every = registry.listActiveTenants;
  registry.listActiveTenants = async (...a) => { const { isMine } = require("./databases"); return (await every(...a)).filter((t) => isMine(t.slug)); };

  // Praxis AI: what the model would be told is kept, and a stand-in answers.
  const llm = require("../../src/services/ai/llm.service");
  const answer = (o) => {
    sent.prompts.add({ messages: global.structuredClone(o.messages), tools: (o.tools || []).map((t) => t.function && t.function.name) });
    const said = sent.model ? sent.model(o) : { text: "Wall check answer.", toolCalls: [] };
    return { provider: "anthropic", model: "wall-check", usage: { prompt_tokens: 1, completion_tokens: 1 }, health: [], ...said };
  };
  llm.chat = async (o) => answer(o);
  llm.chatStream = async function* stream(o) { const r = answer(o); yield { delta: r.text }; yield { done: true, ...r }; };

  // Before anything takes its own copy of these functions.
  const browser = require("../../src/services/print-browser");
  const newPage = () => {
    let html = "";
    const place = async () => ({ x: 0, y: 0, width: 600, height: 200 });
    const shot = async () => Buffer.from(PAPER + html);
    const part = () => ({ screenshot: shot, boundingBox: place, first: part, waitFor: async () => {}, evaluate: async () => ({ width: 600, height: 200 }) });
    const page = {
      setContent: async (h) => { html = String(h); }, screenshot: shot, pdf: shot, locator: part, $: async () => part(),
      evaluate: async () => ({ width: 600, height: 200 }), close: async () => {},
    };
    return new Proxy(page, { get: (o, k) => o[k] || (k === "then" ? undefined : async () => undefined) });
  };
  browser.withPage = async (draw) => draw(newPage());
  // The email signature opens a browser of its own.
  require("playwright-core").chromium.launch = async () => ({ on() {}, newPage: async () => newPage(), close: async () => {} });
  const pdf = require("../../src/services/pdf.service");
  const paper = async (html) => Buffer.from(PAPER + html);
  const store = pdf.renderAndStore;
  pdf.renderHtml = paper;
  pdf.renderAndStore = (client, doc) => store(client, { ...doc, render: doc.render || paper });
  const cache = require("../../src/services/pdf-cache");
  cache.renderCached = paper;
  cache.picturesCached = async (html) => ({ pages: [{ words: html }] });

  // A file nobody stored is answered with a stand-in, so a download is judged
  // by who may have it and by its name, not by a missing file.
  const storage = require("../../src/services/storage.service");
  const get = storage.get;
  storage.get = async (key) => { try { return await get(key); } catch { /* @silent:probe the invented rows name files that were never uploaded */ return Buffer.from("wall check file"); } };
}

/** Start it. `socket: true` also attaches the live updates (chat, calls, mail). */
async function start({ socket = false } = {}) {
  const { config } = require("../../src/config/env");
  const redisPort = Number(new URL(config.REDIS_URL).port || 6379);
  const allowed = new Set([config.DB_PORT, config.TENANT_DB_PORT_DEFAULT, redisPort].map(Number));
  closeNetwork(allowed);
  catchWhatLeaves();
  const redis = require("../../src/config/redis");
  const { buildApp } = require("../../src/server");
  await redis.initRedis();
  await redis.getClient().flushdb();
  const server = http.createServer(buildApp());
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const port = server.address().port;
  allowed.add(port);
  if (socket) require("../../src/realtime").initSocket(server);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  return {
    port, server,
    ask: (o) => ask({ port, agent, ...o }),
    stop: async () => {
      agent.destroy();
      server.closeAllConnections();
      await new Promise((r) => { server.close(r); });
      await require("../../src/services/tenant/registry.service").closeAll();
      await redis.closeRedis();
    },
  };
}

/** One request, answered as { status, headers, body: Buffer, ms }. Never throws. */
function ask({ port, agent, host, method = "GET", path: url, token, body, headers = {}, timeout = 30000, hangUpAfter = 0 }) {
  return new Promise((resolve) => {
    const at = Date.now();
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: "127.0.0.1", port, agent, method, path: url,
      headers: {
        host, accept: "*/*", "x-no-compression": "1",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(data ? { "content-type": "application/json", "content-length": data.length } : {}),
        ...headers,
      },
    }, (res) => {
      const parts = [];
      // A stream of events never ends by itself: what it said so far is the answer.
      const stream = /event-stream/.test(String(res.headers["content-type"]));
      const done = () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts), ms: Date.now() - at });
      if (stream) setTimeout(() => { done(); req.destroy(); }, 1500);
      res.on("data", (c) => parts.push(c));
      res.on("end", done);
      res.on("error", done);
    });
    req.setTimeout(timeout, () => req.destroy(new Error("no answer")));
    req.on("error", (err) => resolve({ status: 0, headers: {}, body: Buffer.from(String(err.message)), ms: Date.now() - at, failed: true }));
    if (data) req.write(data);
    req.end();
    if (hangUpAfter) setTimeout(() => req.destroy(new Error("hung up")), hangUpAfter);
  });
}

module.exports = { prepare, start, sent, PAPER };
