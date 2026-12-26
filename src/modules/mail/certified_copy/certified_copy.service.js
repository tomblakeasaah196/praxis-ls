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
 *             freezes what the public page will say. It counts the emails as it
 *             goes, for the window that is waiting.
 *   retry     a copy that could not be prepared goes back in the line, with the
 *             same emails and the same code: nobody was ever given that code.
 *   withdraw  the code still answers, and says the copy was withdrawn.
 *
 * A database connection is held while reading and while writing, never while a
 * mail server is answering and never while printing. The mail server is signed
 * in to once for the whole copy (body.service, `sourceReader`).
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
/** Trying the same emails again would end the same way: the window does not offer it. */
const TOO_LONG = "These emails are too long to print as one copy. Choose fewer of them and try again.";
const NOT_HERE = "One of these emails is a draft, or is no longer in this conversation. Reload the conversation and choose again.";
const WORDS = { PDF_TIMEOUT: TOO_LONG, COPY_TOO_HEAVY: TOO_LONG, COPY_EMAILS_GONE: NOT_HERE };
const notFound = () => new AppError("NOT_FOUND", "certified copy not found", 404);

/* ── What the screen reads ────────────────────────────────────────────────── */

/** A copy as the Mail screen shows it. The code goes with it: it is printed on the PDF anyway. */
function shape(row) {
  const stuck = row.status === "PREPARING" && Date.now() - new Date(row.issued_at).getTime() > GIVEN_UP_MS;
  const status = stuck ? "FAILED" : row.status;
  const failure = stuck ? FAILED : row.failure;
  return {
    email_certified_copy_id: row.email_certified_copy_id,
    code: tokens.formatCode(row.verify_code),
    status,
    failure,
    can_retry: status === "FAILED" && failure === FAILED,
    language: row.language,
    emails: row.message_ids.length,
    emails_done: row.emails_done,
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

/** The emails asked for, in the order sent, once it is sure a copy of them can be made. */
async function choose(client, threadId, messageIds) {
  if (!(await repo.featureOn(client, "signatures.portal"))) {
    throw new AppError("COPY_PORTAL_OFF",
      "The page where anyone can check a document is switched off for your company, so nobody could check this copy. Ask Praxis support to switch it on.", 422);
  }
  const all = await repo.emailIds(client, threadId);
  const wanted = new Set(messageIds);
  const chosen = all.filter((id) => wanted.has(id));
  if (chosen.length !== wanted.size) {
    throw new AppError("COPY_EMAIL_NOT_IN_CONVERSATION", NOT_HERE, 422);
  }
  if (chosen.length > MAX_EMAILS) throw new AppError("COPY_TOO_LONG", `A copy holds ${MAX_EMAILS} emails at most.`, 422);
  return { message_ids: chosen, emails_total: all.length };
}

/** Whose name the copy carries: the person asking. */
async function issuedBy(client, actor) {
  const issuer = await repo.issuer(client, actor.user_id);
  return {
    issued_by: await resolveActorId(client, actor.user_id),
    issued_by_name: (issuer && issuer.name) || actor.full_name || actor.email,
    issued_by_title: issuer && issuer.title,
  };
}

/**
 * Write the row. The conversation was already found readable by this person
 * (requireVisibleThread); the emails are checked to belong to it here.
 */
async function request(client, { thread, messageIds, language, actor }) {
  const row = await repo.insert(client, {
    ...(await choose(client, thread.email_thread_id, messageIds)),
    ...(await issuedBy(client, actor)),
    verify_code: tokens.mintVerifyCode(),
    email_thread_id: thread.email_thread_id,
    subject: thread.subject,
    language: (await paperLanguage.fixed(client, DOC_TYPE)) || language,
  });
  return shape(row);
}

/**
 * Put a copy that could not be prepared back at the start. It carries the name
 * of whoever asks this time, which is not always who asked first. One that is
 * ready, or that somebody else has just started again, is left alone.
 */
async function retry(client, threadId, id, actor) {
  const before = await repo.getInThread(client, threadId, id);
  if (!before) throw notFound();
  const again = shape(before).can_retry && await repo.restart(client, before, {
    ...(await choose(client, threadId, before.message_ids)),
    ...(await issuedBy(client, actor)),
  });
  if (!again) throw new AppError("COPY_NOT_RETRYABLE", "This copy cannot be tried again. Reload the conversation to see where it stands.", 409);
  return shape(again);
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
 *           originals?: { read: Function, close: Function }, signature?: Function, print?: Function }} ctx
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
    await run((c) => repo.markFailed(c, copyId, (err instanceof AppError && WORDS[err.code]) || FAILED));
    throw err;
  }
}

/**
 * What the sender's own signature proves about each email we received, by id.
 * Read one after the other, over one connection: a mail server answers a burst
 * of connections by refusing them.
 */
async function checkSenders(row, emails, { run, originals, signature }) {
  const reader = originals || require("../mail/body.service").sourceReader(run);
  const check = signature || require("./evidence").senderSignature;
  const found = new Map();
  try {
    for (const [i, m] of emails.entries()) {
      if (m.direction !== "OUT") found.set(m.email_message_id, await check(m, await reader.read(m.email_message_id)));
      await run((c) => repo.markProgress(c, row.email_certified_copy_id, i + 1));
    }
  } finally {
    await reader.close();
  }
  return found;
}

async function build(row, { run, slug, originals = null, signature = null, print = null }) {
  const evidence = require("./evidence");
  const started = Date.now();
  const { lang, at, look, read } = await run((c) => gather(c, row, slug));
  if (read.emails.length !== row.message_ids.length) {
    throw new AppError("COPY_EMAILS_GONE", NOT_HERE, 409);
  }
  const senders = await checkSenders(row, read.emails, { run, originals, signature });
  const checked = Date.now();
  const images = await pictures(read.files);
  const answered = new Map(read.answers.map((a) => [a.email_message_id, a]));

  const emails = [];
  const bodies = {};
  for (const [i, m] of read.emails.entries()) {
    const files = listed(read.files.filter((f) => f.email_message_id === m.email_message_id));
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
      sender: senders.get(m.email_message_id) || null,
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
  // Where the time went, for the next "it takes too long".
  logger.info({ copyId: row.email_certified_copy_id, emails: emails.length, check_ms: checked - started, print_ms: Date.now() - checked }, "[mail] certified copy prepared");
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

module.exports = { DOC_TYPE, list, get, request, retry, enqueue, prepare, download, withdraw, printable, shape };
