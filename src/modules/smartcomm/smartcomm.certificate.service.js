/**
 * Print and Authenticate: a conversation, between staff or with a client,
 * certified by the system and printed on the company's letterhead (owner
 * request, 24/12/2026; migration 15800).
 *
 * ── WHAT IS CERTIFIED, AND BY WHOM ─────────────────────────────────────────
 * That the messages printed are the ones this system holds, as they were sent,
 * with every edit and deletion marked, and none left out between the first and
 * the last. THE SYSTEM says so and nobody else does: no person read the
 * messages before it was issued, so no person is named as vouching for them,
 * on the PDF or on the public page (owner decision). Who asked for it is in
 * the audit log only, and nobody is alerted.
 *
 * ── WHEN IT REFUSES ────────────────────────────────────────────────────────
 * The period is compared with its locked history first
 * (smartcomm.certificate.check.js). One message that does not hold is enough:
 * the certificate is not issued, and the person is told which message it was.
 * A period too long for one document is refused with its number, never cut.
 *
 * ── WHO MAY ASK ────────────────────────────────────────────────────────────
 * Somebody in the conversation, and nobody else, the CEO included (owner
 * decision). The callers hand in `sourceFor`, which checks exactly that and
 * answers with the conversation: membership for a staff chat, the Client Inbox
 * permission and the client's own thread for the other. The copy kept in the
 * Vault is read by the person who asked (document_vault.library.js, PRIVATE_PREFIXES).
 *
 * ── THE DATABASE CONNECTION IS NOT HELD WHILE IT PRINTS ────────────────────
 * Everything is read in one snapshot, the connection goes back, then the files
 * are read, the voice notes written out and the pages drawn. An organisation
 * has ten connections and this takes seconds.
 */
"use strict";
const crypto = require("crypto");
const { conversationCertificate } = require("@praxis/shared");
const storage = require("../../services/storage.service");
const imagePipeline = require("../../services/image-pipeline.service");
const transcription = require("../../services/ai/transcription.service");
const pdf = require("../../services/pdf.service");
const paperLanguage = require("../../services/documents/paper-language");
const kit = require("../../services/documents/templates/kit");
const template = require("../../services/documents/templates/conversation-certificate");
const tokens = require("../../services/signatures/tokens");
const { verifyContext } = require("../../services/signatures/verify-link");
const vault = require("../vault/document_vault/document_vault.service");
const templates = require("../documents/template/template.service");
const { atomically } = require("../../shared/db/tx");
const { emitEvent, audit } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const chatRepo = require("./smartcomm.repo");
const repo = require("./smartcomm.certificate.repo");
const events = require("./smartcomm.events");
const { check } = require("./smartcomm.certificate.check");
const { composeChat, composeClient, publicPeople, conversationTitle, excerpt, HAS_BYTES } = require("./smartcomm.certificate.compose");

const { LIMITS } = conversationCertificate;
const DOC_TYPE = "COMMS_CERTIFIED_EXPORT";
/** The environment the pool stamped on this connection (registry.service). */
const CONN_ENV = Symbol.for("praxis.conn.env");
/** A certificate's file is bigger than an upload may be: a hundred photos of a hundred kB. */
const MAX_PDF_BYTES = 60 * 1024 * 1024;
/** Voice notes nobody has had written out yet: all of them together get this long. */
const TRANSCRIBE_MS = 40_000;
const REF = "comms_certificate:";

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

/**
 * The fingerprint of what was certified: every row of the locked history the
 * period covers, in order. The history is insert-only, so the same rows can be
 * read again years later and must give the same answer (`publicView`).
 */
const contentHash = (source, rows) =>
  sha256([`praxis.conversation.v1`, `${source.surface}:${source.key}`, ...rows.map((r) => r.row_hash)].join("\n"));

async function eachOf(list, atOnce, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

/* ── picking the two ends ────────────────────────────────────────────────── */

/** One message as the picker lists it: who, when, and enough of it to be recognised. */
function pickView(m) {
  const files = m.files || [];
  return {
    message_id: m.message_id,
    created_at: m.created_at,
    author: m.sender_name || m.portal_name || m.author_email || null,
    side: m.direction === "CLIENT" ? "CLIENT" : m.sender_portal_access_id ? "AUDITOR" : "STAFF",
    text: m.deleted_at ? null : excerpt(m.body) || null,
    deleted: Boolean(m.deleted_at),
    files: m.deleted_at ? [] : files.map((f) => ({ name: f.name || null, kind: f.voice ? "VOICE" : f.kind || f.type || "FILE" })),
    has_location: m.has_location === true,
  };
}

async function day(client, source, { since, until }) {
  const { rows, more } = await repo.messagesBetween(client, source, { since, until, limit: LIMITS.day });
  const near = rows.length ? null : await repo.nearestDays(client, source, { since, until });
  return { messages: rows.map(pickView), more, nearest_before: near ? near.before : null, nearest_after: near ? near.after : null };
}

/* ── the period, read in one snapshot and held against its history ───────── */

async function readPeriod(client, source, { from_message_id, to_message_id }) {
  return atomically(client, async () => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const from = await repo.endOf(client, source, from_message_id);
    const to = await repo.endOf(client, source, to_message_id);
    if (!from || !to) throw new AppError("MESSAGE_NOT_FOUND", "That message is not in this conversation.", 404);
    if (from.at_us > to.at_us || (from.at_us === to.at_us && from.message_id > to.message_id)) {
      throw new AppError("ENDS_REVERSED", "The last message was sent before the first one. Pick them the other way round.", 422);
    }
    const n = await repo.countBetween(client, source, from, to);
    if (n > LIMITS.messages) throw tooMuch("messages", n);
    const messages = await repo.liveMessages(client, source, from, to);
    const ids = messages.map((m) => m.message_id);
    const files = await repo.liveFiles(client, source, ids);
    const history = await repo.historyOf(client, source, from, to, ids);
    const last = await repo.lastHistory(client, source);
    const { problems, states } = check({ messages, files, history });
    return { source, from, to, messages, files, history, last, problems, states };
  });
}

const WORDS = { messages: "messages", photos: "photos", files: "files", bytes: "megabytes of files" };
const mb = (n) => Math.round(n / (1024 * 1024));
function tooMuch(what, n) {
  const shown = what === "bytes" ? [mb(n), mb(LIMITS.bytes)] : [n, LIMITS[what]];
  // Its numbers are `over`, not `details`: a 422's details are read as the
  // messages of a form's fields.
  return Object.assign(new AppError(
    "PERIOD_TOO_LONG",
    `This period has ${shown[0]} ${WORDS[what]} and one certificate holds ${shown[1]}. Choose a shorter period.`,
    422,
  ), { over: { what, count: shown[0], limit: shown[1] } });
}

/** The limits a period goes past, worst first. */
function overLimits(data) {
  const bytes = data.files.reduce((sum, f) => sum + (f.bytes || 0), 0);
  return [
    data.counts.photos > LIMITS.photos && ["photos", data.counts.photos],
    data.files.length > LIMITS.files && ["files", data.files.length],
    bytes > LIMITS.bytes && ["bytes", bytes],
  ].filter(Boolean);
}

function refuseProblems(problems) {
  if (!problems.length) return;
  throw new AppError(
    "PERIOD_NOT_INTACT",
    problems.length === 1
      ? "One message in this period no longer matches its locked history, so it cannot be certified. Choose a period without it."
      : `${problems.length} messages in this period no longer match their locked history, so it cannot be certified. Choose a period without them.`,
    409, { problems: problems.slice(0, 20) },
  );
}

/* ── the rest of what the page says ──────────────────────────────────────── */

async function gatherChat(client, period) {
  const { source, messages, files, states } = period;
  const { group, members } = await repo.chatFacts(client, source.groupId);
  const since = messages[0].created_at;
  const until = new Date(new Date(messages[messages.length - 1].created_at).getTime() + 1).toISOString();
  const ids = messages.map((m) => m.message_id);

  const calls = await require("./smartcomm.group-call.reads").withPeople(client,
    await chatRepo.listCallsForThread(client, source.groupId, { since, until, limit: LIMITS.messages, groups: true }));
  const changes = await chatRepo.listGroupEventsForThread(client, source.groupId, { since, until, limit: LIMITS.messages });
  const reactions = await chatRepo.listReactionsForMessages(client, ids);
  const marks = await repo.receiptMarks(client, source.groupId, since);
  const here = new Set(ids);
  const outside = [...new Set(messages.map((m) => m.reply_to_message_id).filter((id) => id && !here.has(id)))];
  const quoted = await repo.quotedMessages(client, source.groupId, outside);
  const older = await repo.legacyFiles(client, messages);

  const staff = await repo.staffPeople(client, [
    ...members.map((m) => m.user_id),
    ...messages.flatMap((m) => [m.sender_user_id, m.acknowledged_by]),
    ...quoted.map((m) => m.sender_user_id),
    ...calls.flatMap((c) => [c.caller_id, c.callee_id, ...(c.people || []).map((p) => p.user_id)]),
    ...changes.flatMap((e) => [e.actor_user_id, e.subject_user_id]),
    ...reactions.flatMap((r) => r.users || []),
  ]);
  return composeChat({
    messages, files: [...files, ...older], states, quoted, group, members, staff, reactions, marks, calls, events: changes,
  });
}

/** What each team message's email did, from the portal sender's own record. Nothing is emailed from TEST. */
async function deliveryOf(client, source, messages) {
  if (client[CONN_ENV] === "sandbox") return {};
  try {
    return await require("../portal/portal_notify.service").messageDelivery(client, {
      clientId: source.clientId, thread: source.dossierId || "general", messages,
    });
  } catch (err) {
    // taxonomy: degraded-optional — the messages are what is certified; an
    // email line that cannot be read leaves the page without it.
    logger.warn({ err, clientId: source.clientId }, "certificate: email delivery unavailable");
    return {};
  }
}

async function gatherClient(client, period, language) {
  const { source, messages, files, states } = period;
  const facts = await repo.clientFacts(client, source);
  const cursors = await repo.clientCursors(client, source);
  const quotationIds = messages.map((m) => /^quotation:([0-9a-f-]{36})$/i.exec(String(m.ref_entity || ""))).filter(Boolean).map((x) => x[1]);
  const { stages, quotations } = await repo.clientReferences(client, {
    milestoneIds: [...new Set(messages.map((m) => m.milestone_instance_id).filter(Boolean))],
    quotationIds: [...new Set(quotationIds)],
  });
  const delivery = await deliveryOf(client, source, messages);
  const staff = await repo.staffPeople(client, messages.map((m) => m.author_user_id));
  const portal = await repo.clientPeople(client, {
    ids: [...messages.map((m) => m.portal_user_id), ...cursors.map((c) => c.portal_user_id)],
    emails: [...messages.map((m) => m.author_email), ...Object.values(delivery).flatMap((l) => l.map((d) => d.email))],
  });
  return composeClient({
    messages, files, states, client: facts || {}, dossierId: source.dossierId, staff, portal, stages, quotations, cursors, delivery, language,
  });
}

const gather = (client, period, language) =>
  (period.source.surface === "CHAT" ? gatherChat(client, period) : gatherClient(client, period, language));

/** What the dialog says before anything is printed: what is in the period, and whether it can be certified. */
async function summary(client, source, body) {
  let period;
  try {
    period = await readPeriod(client, source, body);
  } catch (err) {
    // Too many messages to read is an answer here, said before anyone prints.
    if (err.code !== "PERIOD_TOO_LONG") throw err;
    return { counts: null, voice_to_write: 0, problems: [], problem_count: 0, over: [err.over] };
  }
  const data = await gather(client, { ...period, states: statesOf(period) }, "en");
  return {
    from: period.from.created_at,
    to: period.to.created_at,
    counts: data.counts,
    // Written out while it prints, by the transcription provider.
    voice_to_write: data.files.filter((f) => f.kind === "VOICE" && f.transcript_status !== "DONE").length,
    problems: period.problems.slice(0, 20),
    problem_count: period.problems.length,
    over: overLimits(data).map(([what, n]) => tooMuch(what, n).over),
  };
}

/** A message that failed the check still counts in the summary: as it stands. */
function statesOf({ messages, states }) {
  const out = new Map(states);
  for (const m of messages) {
    if (!out.has(m.message_id)) {
      out.set(m.message_id, { baseline: false, edits: m.edited_at ? [m.edited_at] : [], deleted_at: m.deleted_at || null, files: new Map() });
    }
  }
  return out;
}

/* ── the files ───────────────────────────────────────────────────────────── */

/** Read each file back and hold it against the fingerprint taken when it was sent. */
async function readFiles(files) {
  await eachOf(files, 4, async (f) => {
    let buffer = null;
    try {
      if (f.storage_path && !f.storage_path.startsWith("pending://")) buffer = await storage.get(f.storage_path);
    } catch (err) {
      // taxonomy: reported-on-page — the certificate prints that this file could not be read.
      logger.warn({ err, attachment: f.id }, "certificate: a file could not be read");
    }
    if (!buffer || !buffer.length) {
      f.state = "UNREADABLE";
      return;
    }
    const now = sha256(buffer);
    if (!f.sha256) {
      // Uploaded before fingerprints were kept (15800): taken now, and said so.
      f.sha256 = now;
      f.state = "NOW";
    } else if (f.sha256 !== now) {
      f.state = "CHANGED";
      return;
    } else f.state = "OK";
    if (f.kind === "PHOTO") f.image = await imagePipeline.printCopy(buffer);
    if (f.kind === "VOICE" && f.transcript_status !== "DONE") f.audio = buffer;
  });
}

/**
 * Write out the voice notes nobody has had written out yet. A provider that is
 * slow, down or not set up costs the transcript, never the certificate: the
 * page says there is none and still carries the recording's fingerprint.
 */
async function writeOutVoice(files) {
  const waiting = files.filter((f) => f.audio);
  if (!waiting.length) return [];
  const written = [];
  let late = false;
  const work = eachOf(waiting, 3, async (f) => {
    if (late) return;
    try {
      const { text } = await transcription.transcribe({ audio: f.audio, mimeType: f.mime || "audio/webm" });
      if (late) return;
      f.transcript = String(text || "").trim() || null;
      f.transcript_status = "DONE";
      if (f.media_id) written.push({ media_id: f.media_id, transcript: f.transcript });
    } catch (err) {
      // taxonomy: reported-on-page — the certificate prints that this one is not written out.
      logger.warn({ err, attachment: f.id }, "certificate: a voice note was not transcribed");
      if (!late) f.transcript_status = "FAILED";
    }
  });
  let timer;
  await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, TRANSCRIBE_MS); })]);
  clearTimeout(timer);
  late = true;
  for (const f of waiting) delete f.audio;
  return written;
}

/* ── issue ───────────────────────────────────────────────────────────────── */

/** A code no signature and no other certificate carries: one page answers for both. */
async function mintCode(client) {
  const signatures = require("../vault/document_signature/document_signature.repo");
  for (let i = 0; i < 5; i += 1) {
    const code = tokens.mintVerifyCode();
    if (!(await signatures.getByVerifyCode(client, code)) && !(await repo.certificateByCode(client, code))) return code;
  }
  throw new AppError("NO_VERIFY_CODE", "The certificate could not be numbered. Try again.", 503);
}

const FILE_WORDS = { en: "Certified conversation", fr: "Conversation certifiée" };
const fileName = (number, language) => `${FILE_WORDS[language] || FILE_WORDS.en} ${number}.pdf`;

/**
 * @param {object} o
 * @param {(fn: (client) => Promise<any>) => Promise<any>} o.db  a connection on the conversation's own schema,
 *   taken for each call and given back after it
 * @param {(client) => Promise<object>} o.sourceFor  checks the person is in the conversation, answers with it
 */
async function issue({ db, sourceFor, body, actor = {}, slug, origin, env = "live", signal = null }) {
  let { language } = body;
  const ready = await db(async (client) => {
    const source = await sourceFor(client);
    language = (await paperLanguage.fixed(client, DOC_TYPE)) || language;
    const period = await readPeriod(client, source, body);
    refuseProblems(period.problems);
    const data = await gather(client, period, language);
    const over = overLimits(data);
    if (over.length) throw tooMuch(...over[0]);

    const { cfg, entity } = await templates.resolveCfg(client, DOC_TYPE, body.entity_id || null, null, { language });
    if (body.entity_id && entity.entity_id !== body.entity_id) {
      throw new AppError("NOT_FOUND", "That company was not found. Choose another letterhead.", 404);
    }
    cfg.language = language;
    cfg.watermark = kit.watermarkFor(client, cfg.watermark);
    const code = await mintCode(client);
    const verify = await verifyContext(client, { code, origin, slug, sizeMm: 30, env });
    const since = data.counts.older ? await repo.historySince(client) : null;
    return { source, period, data, cfg, entity, code, verify, since };
  });

  const { source, period, data, cfg, entity, code, verify, since } = ready;
  await readFiles(data.files);
  const written = await writeOutVoice(data.files);

  const issuedAt = new Date();
  const year = kit.dateFmt(issuedAt, cfg.time_zone).slice(-4);
  const number = `CONV-${year}-${code.slice(0, 6)}`;
  const content = contentHash(source, period.history);
  const page = {
    ...data, number, issued_at: issuedAt, language,
    period: { from: period.from.created_at, to: period.to.created_at },
    content_hash: content, history_since: since, time_zone: cfg.time_zone,
  };
  const html = kit.withTimeZone(cfg.time_zone, () => template.build(page, cfg, entity, verify));
  const buffer = await pdf.renderHtml(html, { signal });
  const fileHash = sha256(buffer);

  const id = crypto.randomUUID();
  const name = fileName(number, language);
  const row = await db((client) => atomically(client, async () => {
    const doc = await vault.createDocument(client, {
      entityRef: REF + id, docType: DOC_TYPE, slug, actor, originalName: name, maxBytes: MAX_PDF_BYTES, exact: true,
      file: { buffer, mimetype: "application/pdf", originalname: name },
    });
    // The public check compares a file with this fingerprint, so what the
    // Vault kept has to be the bytes that were printed.
    if (doc.content_hash !== fileHash) throw new AppError("CERTIFICATE_NOT_KEPT", "The certificate could not be stored exactly as printed. Try again.", 500);
    // Whose certificate it is, not a reference: comms_certificate has no foreign
    // keys, and in TEST the person exists on the LIVE side alone. Resolved
    // against app_user like an actor stamp it would be empty there, and nobody
    // could download what they had just printed.
    const requester = actor.user_id || null;
    const saved = await repo.insertCertificate(client, {
      certificate_id: id, number, surface: source.surface, conversation_key: source.key,
      conversation_name: conversationTitle(data.conversation), entity_id: entity.entity_id || null, language,
      from_message_id: period.from.message_id, to_message_id: period.to.message_id,
      period_from: `${period.from.at_us}Z`, period_to: `${period.to.at_us}Z`,
      time_zone: cfg.time_zone, message_count: data.counts.messages, counts: data.counts, participants: publicPeople(data.people),
      content_hash: content, file_hash: fileHash, history_hash: period.last ? period.last.row_hash : null,
      doc_id: doc.doc_id, verify_code: code, requested_by: requester,
    });
    await emitEvent(client, { eventTypeKey: events.EXPORTED, moduleKey: events.MODULE, entityRef: REF + id, actorUserId: actor.user_id || null });
    // The one place that says who asked.
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.EXPORTED, moduleKey: events.MODULE, entityRef: REF + id,
      after: {
        number, conversation: saved.conversation_name, surface: source.surface, messages: data.counts.messages,
        period_from: saved.period_from, period_to: saved.period_to, content_hash: content, file_hash: fileHash,
      },
    });
    return saved;
  }));
  // What was written out for this is kept for the next reader, as pressing
  // Transcribe does; losing it costs them another press, not the certificate.
  if (written.length) {
    try {
      await db(async (client) => {
        for (const w of written) await chatRepo.setMediaTranscript(client, w.media_id, { transcript: w.transcript, status: "DONE" });
      });
    } catch (err) {
      // taxonomy: degraded-optional — the certificate is issued; see above.
      logger.warn({ err }, "certificate: transcripts were not kept");
    }
  }
  return certificateView(row);
}

const certificateView = (c) => ({
  certificate_id: c.certificate_id, number: c.number, conversation_name: c.conversation_name, language: c.language,
  period_from: c.period_from, period_to: c.period_to, message_count: c.message_count, created_at: c.created_at,
  file_name: fileName(c.number, c.language),
});

/** What this person has certified of this conversation, to download again, and the letterheads to choose from. */
async function mine(client, source, actor) {
  return {
    certificates: (await repo.certificatesOf(client, source, actor.user_id)).map(certificateView),
    companies: await repo.letterheads(client),
  };
}

/**
 * The stored PDF, byte for byte, for the person who asked for it. The same
 * "not found" whether it does not exist or is somebody else's.
 */
async function file(client, { id, surface, actor }) {
  const cert = await repo.getCertificate(client, id);
  if (!cert || cert.surface !== surface || !actor.user_id || cert.requested_by !== actor.user_id) {
    throw new AppError("NOT_FOUND", "That certificate was not found.", 404);
  }
  const { buffer } = await vault.fetchBytes(client, cert.doc_id);
  if (sha256(buffer) !== cert.file_hash) {
    throw new AppError("CERTIFICATE_CHANGED", "The stored copy no longer matches what was certified. Certify the conversation again.", 409);
  }
  return { buffer, filename: fileName(cert.number, cert.language) };
}

/* ── the public page ─────────────────────────────────────────────────────── */

/**
 * What anybody with the code may read (owner decision: proof only): who took
 * part, the period, how many messages, when. Never a message, never who asked.
 *
 * `intact` is asked again each time: the locked rows this certificate covered
 * are read back, each recomputed, and must give the fingerprint it was issued with.
 */
async function publicView(client, cert) {
  const rows = await repo.coveredRows(client, cert);
  const intact = rows.length > 0 && rows.every((r) => r.sound === true)
    && contentHash({ surface: cert.surface, key: cert.conversation_key }, rows) === cert.content_hash;
  return {
    number: cert.number,
    with_client: cert.surface === "CLIENT",
    participants: cert.participants || [],
    period_from: cert.period_from,
    period_to: cert.period_to,
    time_zone: cert.time_zone,
    message_count: cert.message_count,
    counts: { edited: cert.counts.edited || 0, deleted: cert.counts.deleted || 0, calls: cert.counts.calls || 0 },
    issued_at: cert.created_at,
    language: cert.language,
    file_hash: cert.file_hash,
    content_hash: cert.content_hash,
    intact,
  };
}

/* ── the words before an edit or a deletion ──────────────────────────────── */

/**
 * Everything the locked history holds about one message: for a person in the
 * conversation who also holds Approve on Chat (owner decision: "original words
 * stay in the system for an authorised person"). Nobody holds it until an
 * administrator gives it. Each look is in the audit log.
 */
async function originals(client, { message, actor = {} }) {
  const rows = await repo.messageHistory(client, message.message_id);
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.HISTORY_READ, moduleKey: events.MODULE, isSensitive: true,
    entityRef: `comms_message:${message.message_id}`, after: { group_id: message.group_id },
  });
  return {
    message_id: message.message_id,
    entries: rows
      .filter((r) => r.kind !== "FILE_ADDED")
      .map((r) => ({ kind: r.kind, body: r.body, at: r.happened_at, intact: r.sound === true })),
  };
}

module.exports = {
  chatSource: repo.chatSource, clientSource: repo.clientSource,
  day, summary, issue, mine, file, publicView, originals, contentHash, byCode: repo.certificateByCode,
  DOC_TYPE, HAS_BYTES,
};
