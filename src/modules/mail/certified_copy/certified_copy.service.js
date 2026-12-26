/**
 * Certified copies of emails: one email, several, or a whole conversation, as
 * a PDF anybody can check (owner's request and answers, 24/12/2026).
 *
 * ── THE SHAPE OF IT ─────────────────────────────────────────────────────────
 *
 *   request   the person picks emails and a language. The row is written, with
 *             its code, and the work goes in a line: reading each original back
 *             from the mail server and checking signatures takes a second or so
 *             an email, which is a job, not a request.
 *   prepare   the job. Reads the emails, checks what can be proved about each
 *             (evidence.js), prints (print.js), files the PDF in the vault and
 *             freezes what the public page will say.
 *   withdraw  the code still answers, and says the copy was withdrawn.
 *
 * A connection is held while reading and while writing, never while printing.
 *
 * ── WHAT IT NEVER DOES ──────────────────────────────────────────────────────
 *
 * Hide part of an email (owner's answer 7: whole emails only), print a Bcc, a
 * note or a comment of ours, or claim more than was checked.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");
const storage = require("../../../services/storage.service");
const tokens = require("../../../services/signatures/tokens");
const verifyLink = require("../../../services/signatures/verify-link");
const { stampedAt } = require("../../../services/signatures/seal-view");
const vault = require("../../vault/document_vault/document_vault.service");
const template = require("../../../services/documents/templates/mail-copy");
const pdf = require("../../../services/pdf.service");
const paperLanguage = require("../../../services/documents/paper-language");
const { MAX_EMAILS } = require("@praxis/shared").mailCopy;
const { MAX_UPLOAD_BYTES } = require("../../../shared/http/upload.middleware");
const decorative = require("../mail/decorative");
const wording = require("./wording");
const repo = require("./certified_copy.repo");

const MODULE = "MOD-72";
const DOC_TYPE = "MAIL_CERTIFIED_COPY";
const EVENTS = { ISSUED: "email.copy.issued", DOWNLOADED: "email.copy.downloaded", WITHDRAWN: "email.copy.withdrawn" };
const ref = (id) => `email_certified_copy:${id}`;

/** A copy still being prepared after this long is not coming: its worker stopped. */
const GIVEN_UP_MS = 20 * 60 * 1000;
/** Pictures inside the emails: past this the PDF would not travel by email. */
const PICTURE_BYTES = 5 * 1024 * 1024;
const PICTURES_BYTES = 12 * 1024 * 1024;
const PICTURE_TYPES = /^image\/(png|jpe?g|gif|webp)$/i;

const FAILED = "This copy could not be prepared. Try again in a few minutes.";
const notFound = () => new AppError("NOT_FOUND", "certified copy not found", 404);

/* ── What the screen reads ────────────────────────────────────────────────── */

/** A copy as the Mail screen shows it. The code goes with it: it is printed on the PDF anyway. */
function shape(row) {
  const stuck = row.status === "PREPARING" && Date.now() - new Date(row.issued_at).getTime() > GIVEN_UP_MS;
  return {
    email_certified_copy_id: row.email_certified_copy_id,
    code: tokens.formatCode(row.verify_code),
    status: stuck ? "FAILED" : row.status,
    failure: stuck ? FAILED : row.failure,
    language: row.language,
    emails: row.message_ids.length,
    emails_total: row.emails_total,
    page_count: row.page_count,
    document_vault_id: row.document_vault_id,
    issued_by_name: row.issued_by_name,
    issued_at: row.issued_at,
    withdrawn_at: row.withdrawn_at,
    withdrawn_reason: row.withdrawn_reason,
  };
}

const list = async (client, threadId) => (await repo.listForThread(client, threadId)).map(shape);

async function get(client, threadId, id) {
  const row = await repo.getInThread(client, threadId, id);
  if (!row) throw notFound();
  return shape(row);
}

/* ── Asking for one ───────────────────────────────────────────────────────── */

/**
 * Write the row. The conversation was already found readable by this person
 * (requireVisibleThread); the emails are checked to belong to it here.
 */
async function request(client, { thread, messageIds, language, actor }) {
  if (!(await repo.featureOn(client, "signatures.portal"))) {
    throw new AppError("COPY_PORTAL_OFF",
      "The page where anyone can check a document is switched off for your company, so nobody could check this copy. Ask Praxis support to switch it on.", 422);
  }
  const all = await repo.emailIds(client, thread.email_thread_id);
  const wanted = new Set(messageIds);
  const chosen = all.filter((id) => wanted.has(id));
  if (chosen.length !== wanted.size) {
    throw new AppError("COPY_EMAIL_NOT_IN_CONVERSATION", "One of these emails is a draft, or is no longer in this conversation. Reload the conversation and choose again.", 422);
  }
  if (chosen.length > MAX_EMAILS) throw new AppError("COPY_TOO_LONG", `A copy holds ${MAX_EMAILS} emails at most.`, 422);
  const issuer = await repo.issuer(client, actor.user_id);
  const row = await repo.insert(client, {
    verify_code: tokens.mintVerifyCode(),
    email_thread_id: thread.email_thread_id,
    message_ids: chosen,
    emails_total: all.length,
    subject: thread.subject,
    language: (await paperLanguage.fixed(client, DOC_TYPE)) || language,
    issued_by: await resolveActorId(client, actor.user_id),
    issued_by_name: (issuer && issuer.name) || actor.full_name || actor.email,
    issued_by_title: issuer && issuer.title,
  });
  return shape(row);
}

/**
 * Put the copy in the line. `inline` prepares it here, for a server with no
 * line to join (no Redis), as Sync Now does.
 */
async function enqueue(meta, copyId, { inline }) {
  if (meta && meta.db_name) {
    try {
      await require("../../../jobs/queue-producer").enqueue("mail-certified-copy", "prepare", { tenantMeta: meta, env: "live", copyId }, {
        jobId: `mailcopy:${meta.db_name}:${copyId}`, attempts: 1,
        removeOnComplete: true, removeOnFail: true,
      });
      return;
    } catch (err) {
      logger.warn({ err, copyId }, "[mail] a certified copy could not join the line; preparing it here");
    }
  }
  await inline();
}

/* ── Preparing it ─────────────────────────────────────────────────────────── */

/** Pictures that came WITH the emails, as data URIs by content id. */
async function pictures(files) {
  const out = new Map();
  let room = PICTURES_BYTES;
  for (const f of files) {
    const size = Number(f.size_bytes) || 0;
    if (!f.content_id || !f.storage_path || !PICTURE_TYPES.test(f.content_type || "") || size > PICTURE_BYTES || size > room) continue;
    try {
      const bytes = await storage.get(f.storage_path);
      room -= bytes.length;
      out.set(f.content_id.toLowerCase(), `data:${f.content_type.toLowerCase()};base64,${bytes.toString("base64")}`);
    } catch (err) {
      logger.warn({ err, attachment: f.filename }, "[mail] a picture inside an email could not be read for its certified copy");
    }
  }
  return out;
}

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What prints for one email: its cleaned HTML with its own pictures in it, else its text. */
function printable(m, images) {
  if (m.body_html) {
    return m.body_html.replace(/(\bsrc\s*=\s*["'])cid:([^"']+)(["'])/gi, (whole, before, cid, after) => {
      let id = cid;
      try { id = decodeURIComponent(cid); } catch { /* @silent:parse a stray percent sign: the id is used as it is written */ }
      const data = images.get(id.replace(/&amp;/g, "&").toLowerCase());
      return data ? `${before}${data}${after}` : whole;
    });
  }
  return m.body_text && m.body_text.trim() ? `<pre>${escapeHtml(m.body_text)}</pre>` : "";
}

/** The files a person attached. A logo in a signature is part of how the email looks, not a file. */
const listed = (files) => files.filter((f) => !decorative.isDecorative(f));

/** A file's fingerprint, worked out now when it was stored without one. */
async function fingerprint(file) {
  if (file.checksum_sha256) return file.checksum_sha256;
  if (!file.storage_path) return null;
  try {
    return pdf.contentHash(await storage.get(file.storage_path));
  } catch (err) {
    logger.warn({ err, attachment: file.filename }, "[mail] an attachment's fingerprint could not be worked out");
    return null;
  }
}

const WARNED = new Set(["SUSPICIOUS", "LIKELY_IMPERSONATION"]);

/**
 * Prepare one copy: the whole of the job.
 *
 * @param {string} copyId
 * @param {{ run: (fn: (client: object) => Promise<any>) => Promise<any>, slug?: string,
 *           original?: Function, signature?: Function, print?: Function }} ctx
 *   `run` lends a connection for as long as one step needs it.
 */
async function prepare(copyId, ctx) {
  const { run, slug = null } = ctx;
  const row = await run((c) => repo.get(c, copyId));
  if (!row || row.status !== "PREPARING") return null;
  try {
    return await build(row, { ...ctx, slug });
  } catch (err) {
    logger.error({ err, copyId }, "[mail] a certified copy could not be prepared");
    const words = err instanceof AppError && (err.code === "PDF_TIMEOUT" || err.code === "COPY_TOO_HEAVY")
      ? "These emails are too long to print as one copy. Choose fewer of them and try again."
      : FAILED;
    await run((c) => repo.markFailed(c, copyId, words));
    throw err;
  }
}

async function build(row, { run, slug, original = readOriginal, signature = null, print = null }) {
  const evidence = require("./evidence");
  const { lang, at, look, read } = await run((c) => gather(c, row, slug));
  if (read.emails.length !== row.message_ids.length) {
    throw new AppError("COPY_EMAILS_GONE", "some of the emails chosen are no longer in the mailbox", 409);
  }
  const images = await pictures(read.files);
  const answered = new Map(read.answers.map((a) => [a.email_message_id, a]));
  const check = signature || evidence.senderSignature;

  const emails = [];
  const bodies = {};
  for (const [i, m] of read.emails.entries()) {
    const files = listed(read.files.filter((f) => f.email_message_id === m.email_message_id));
    // One after the other: each reads the mailbox, and a mail server answers a
    // burst of connections by refusing them.
    const sender = m.direction === "OUT" ? null : await check(m, await original(run, m));
    const answer = answered.get(m.email_message_id);
    const known = {
      n: i + 1,
      place: read.order.indexOf(m.email_message_id) + 1,
      direction: m.direction,
      from: wording.person(m.from_name, m.from_address),
      to: (m.to_address || []).join(", "),
      cc: (m.cc_address || []).join(", "),
      at: m.received_at,
      subject: m.subject || "",
      attachments: files.length,
      seal: evidence.sealOf(m, m.seal),
      sender,
      answered: answer ? { who: wording.person(answer.from_name, answer.from_address), at: answer.received_at } : null,
      warned: WARNED.has(m.auth_verdict),
    };
    const html = printable(m, images);
    if (html) bodies[known.n] = { html, notice: lang === "en" ? "Picture not included" : "Image non incluse" };
    emails.push({ known, empty: !html, files: await Promise.all(files.map(async (f) => ({ name: f.filename || "-", size: f.size_bytes, sha256: await fingerprint(f) }))) });
  }

  const host = look.verify.url.replace(/^https?:\/\//i, "").split("/")[0];
  const facts = {
    emails: emails.map((e) => e.known), total: read.order.length, mailbox: read.mailbox, time_zone: look.timeZone,
    // As they print: the file check looks for them in the PDF, whatever they become later.
    company: look.company, host,
  };
  const html = look.compose({
    subject: row.subject,
    mailbox: read.mailbox,
    issuer: { name: row.issued_by_name, title: row.issued_by_title },
    issued_at: at(row.issued_at),
    extent: wording.extent(facts, lang),
    total: facts.total,
    emails: emails.map((e) => ({
      ...e.known, date: at(e.known.at), empty: e.empty, files: e.files, checks: wording.checks(e.known, lang, look.timeZone),
    })),
    verify: look.verify,
    host,
  });
  const { buffer, pages } = await (print || require("./print").printCopy)(html, bodies);

  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new AppError("COPY_TOO_HEAVY", "the copy is larger than the public page can take back", 422);
  }
  const hash = pdf.contentHash(buffer);
  const key = `${slug ? `tenant_${slug}/` : ""}documents/${DOC_TYPE}/${row.email_certified_copy_id}.pdf`;
  const stored = await storage.put(buffer, { key, contentType: "application/pdf" });
  return run(async (c) => {
    const actor = { user_id: row.issued_by };
    const doc = await vault.capture(c, {
      entityRef: ref(row.email_certified_copy_id), docType: DOC_TYPE, storagePath: stored.key, contentHash: hash, status: "VERIFIED", actor,
    });
    const ready = await repo.markReady(c, row.email_certified_copy_id, { facts, artifactHash: hash, pageCount: pages, docId: doc.doc_id });
    const about = { eventTypeKey: EVENTS.ISSUED, moduleKey: MODULE, entityRef: ref(row.email_certified_copy_id), actorUserId: row.issued_by };
    await audit(c, {
      ...about, action: EVENTS.ISSUED,
      after: {
        code: tokens.formatCode(row.verify_code), email_thread_id: row.email_thread_id, subject: row.subject,
        emails: row.message_ids.length, emails_total: facts.total, message_ids: row.message_ids, content_hash: hash,
      },
    });
    await emitEvent(c, { ...about, payload: { emails: row.message_ids.length, emails_total: facts.total } });
    return ready;
  });
}

/** Everything read in one go: the emails, and how the company's documents look. */
async function gather(c, row, slug) {
  const lang = row.language;
  const [emails, files, answers, order] = [
    await repo.emails(c, row.message_ids), await repo.attachments(c, row.message_ids),
    await repo.answers(c, row.message_ids), await repo.emailIds(c, row.email_thread_id),
  ];
  const { rows: [box] } = await c.query(
    `SELECT c.email_address::text AS email_address FROM email_thread t JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.email_thread_id = $1`, [row.email_thread_id]);
  const { cfg, entity } = await require("../../documents/template/template.service").resolveCfg(c, DOC_TYPE, null, null, { language: lang });
  const timeZone = await getSetting(c, "locale", "timezone", "Africa/Douala");
  const verify = await verifyLink.verifyContext(c, { code: row.verify_code, slug, sizeMm: 32 });
  // 14 mm margins and room at the foot of each page for its own line.
  const sheet = { ...cfg, language: lang, margin_mm: 14, watermark: "" };
  return {
    lang,
    at: (v) => stampedAt(v, timeZone, lang),
    look: { timeZone, verify, company: template.companyOf(entity), compose: (d) => template.build(d, sheet, entity) },
    read: { emails, files, answers, order, mailbox: box ? box.email_address : "" },
  };
}

/** The original, as the mail server holds it, or null when it no longer does. */
async function readOriginal(run, m) {
  try {
    return (await run((c) => require("../mail/body.service").getSource(c, m.email_message_id))).buffer;
  } catch (err) {
    if (err && err.code === "MAIL_SOURCE_UNAVAILABLE") return null;
    throw err;
  }
}

/* ── After it is issued ───────────────────────────────────────────────────── */

/** The PDF again. The bytes are the ones issued: they are never printed twice. */
async function download(client, threadId, id, actor) {
  const row = await repo.getInThread(client, threadId, id);
  if (!row) throw notFound();
  if (row.status !== "READY" || !row.document_vault_id) throw new AppError("COPY_NOT_READY", "This copy is still being prepared.", 409);
  const { buffer } = await vault.fetchBytes(client, row.document_vault_id);
  await audit(client, {
    actorUserId: actor.user_id, action: EVENTS.DOWNLOADED, moduleKey: MODULE, entityRef: ref(id), after: { code: tokens.formatCode(row.verify_code) },
  });
  return { buffer, filename: `${row.language === "en" ? "Certified Copy" : "Copie certifiée"} ${tokens.formatCode(row.verify_code)}.pdf` };
}

async function withdraw(client, threadId, id, { reason, actor }) {
  const before = await repo.getInThread(client, threadId, id);
  if (!before) throw notFound();
  const row = await repo.withdraw(client, id, { reason, userId: actor.user_id });
  if (!row) throw new AppError("COPY_NOT_WITHDRAWABLE", before.withdrawn_at ? "This copy was already withdrawn." : "This copy is not ready yet.", 409);
  await audit(client, {
    actorUserId: actor.user_id, action: EVENTS.WITHDRAWN, moduleKey: MODULE, entityRef: ref(id),
    before: { withdrawn_at: null }, after: { code: tokens.formatCode(row.verify_code), withdrawn_at: row.withdrawn_at, reason },
  });
  await emitEvent(client, { eventTypeKey: EVENTS.WITHDRAWN, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id });
  return shape(row);
}

module.exports = { DOC_TYPE, list, get, request, enqueue, prepare, download, withdraw, printable, shape };
