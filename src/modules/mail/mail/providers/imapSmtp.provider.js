/**
 * ImapSmtpProvider — Phase 1 adapter. Inbound over IMAP (imapflow), outbound over
 * SMTP (nodemailer). Covers any mail host: DTR/cPanel/private servers, and any
 * provider that exposes IMAP/SMTP with an app password.
 *
 * Construction takes a RESOLVED connection: transport settings from
 * email_connection + the decrypted password (never read a secret in here — the
 * engine resolves it from the integration_secret vault and passes it in).
 *
 *   new ImapSmtpProvider({
 *     email_address, from,
 *     imap_host, imap_port, imap_secure,
 *     smtp_host, smtp_port, smtp_secure,
 *     auth_user, password,
 *     smtp_user, smtp_password,     // optional — see _smtpTransport
 *   })
 *
 * `smtp_user` / `smtp_password` are the SENDING leg's own sign-in, for a mailbox
 * that receives on one server and relays through another. They are optional and
 * absent for every mailbox that shares one credential; when they are absent this
 * adapter behaves exactly as it did before they existed.
 *
 * Heavy deps (imapflow, mailparser, nodemailer) are lazy-required so the web
 * process doesn't load an IMAP stack it never uses — matches email.service.
 */
"use strict";

const crypto = require("crypto");
const { baseCapabilities } = require("./provider.interface");
const { config } = require("../../../../config/env");
const { smtpTimeouts } = require("../../../../shared/mail/smtp-timeouts");
const { imapTimeouts } = require("../../../../shared/mail/imap-timeouts");
const { fromParsedMail } = require("../sender");

const SENT_MAILBOX_CANDIDATES = ["Sent", "Sent Items", "Sent Mail", "INBOX.Sent"];

/**
 * The SMTP envelope MAIL FROM must be a BARE address (no display name). Many
 * relays run sender-verification / callback checks against MAIL FROM and reject
 * ("550 Sender verify failed") anything that isn't a plain, resolvable address —
 * a `"Name" <addr>` form or an empty value trips that check. The header `From`
 * still carries the friendly display name; this only governs the envelope.
 */
function bareAddress(value) {
  if (!value) return null;
  const m = String(value).match(/<([^>]+)>/);
  return (m ? m[1] : String(value)).trim() || null;
}

/**
 * How mailparser is asked to read a message.
 *
 * `keepCidLinks`: by default `simpleParser` rewrites every `cid:` image in the
 * HTML into a base64 `data:` URI. That inflated the stored body by the size of
 * every inline image, and then the ingest sanitizer, which did not allow
 * `data:` on images, deleted the `src` outright, so inline images on IMAP
 * mailboxes simply vanished. Keeping the link keeps the image where it is (a
 * stored attachment with its `content_id`) and the body the size of its text.
 */
const PARSE = Object.freeze({ keepCidLinks: true });

/**
 * The most one read of one folder holds in memory: 100 messages or 50 MB,
 * whichever comes first (always at least one). The cursor moves to the last
 * one read and the next sync, a minute later, reads on. Until 17/12/2026 a
 * folder was read in ONE go: four Sync Now presses on a mailbox with a
 * backlog each held every new message, with its attachments, in the API's
 * memory at once, and the server killed the app at 6 GB (faults c96af756 and
 * 188dd4a9).
 */
const BATCH_MESSAGES = 100;
const BATCH_BYTES = 50 * 1024 * 1024;

/** How many drafts one look at the Drafts folder reads in full; see `listDrafts`. */
const DRAFTS_READ = 25;

/** How many times in a row a reader asks a server that will not let it in. */
const MAX_REFUSALS = 3;

/** RFC 2392 Content-ID without its angle brackets, or null. */
function contentIdOf(raw) {
  const v = String(raw || "").trim().replace(/^<|>$/g, "");
  return v || null;
}

class ImapSmtpProvider {
  constructor(conn) {
    this.conn = conn || {};
    this.provider = "imap_smtp";
  }

  capabilities() {
    // SMTP does not file sent copies for us → engine/adapter must APPEND them.
    return {
      ...baseCapabilities(),
      appendSent: true, folders: true, folderMove: true, serverFlags: true,
      serverDelete: true,
    };
  }

  _imapClient() {
     
    const { ImapFlow } = require("imapflow");
    const { watchImapErrors } = require("../imap-errors");
    const c = this.conn;
    // A client with no `error` listener turns a mail server hanging up into
    // an uncaught exception in the worker. See imap-errors.js.
    return watchImapErrors(new ImapFlow({
      host: c.imap_host,
      port: c.imap_port || 993,
      secure: c.imap_secure !== false,
      auth: { user: c.auth_user || c.email_address, pass: c.password },
      logger: false,
      // A server that has stopped answering is reported in seconds, not after
      // imapflow's ninety-second default. See shared/mail/imap-timeouts.
      ...imapTimeouts(),
    }), {
      source: "sync",
      mailbox: c.email_address || null,
      connectionId: c.email_connection_id || null,
      host: c.imap_host,
      port: c.imap_port || 993,
    });
  }

  /**
   * A client that is signed in, or nothing left open: imapflow keeps the line
   * after a refused sign-in, and nobody would be left to close it.
   */
  async _connect() {
    const imap = this._imapClient();
    try {
      await imap.connect();
      return imap;
    } catch (err) {
      try { imap.close(); } catch { /* @silent:teardown already closed: the refusal is the useful error */ }
      throw err;
    }
  }

  /**
   * Open a folder on a connected client, or let the connection go.
   *
   * `connect()` then `getMailboxLock()` with the logout in a `finally` that
   * only starts AFTER the lock left the connection open whenever the folder
   * could not be opened (renamed, removed, or the server hanging up halfway).
   * Nothing ever closed it; the mail server did, minutes later, onto a client
   * nobody was listening to any more.
   */
  async _lock(imap, box) {
    try {
      return await imap.getMailboxLock(box);
    } catch (err) {
      await this._hangUp(imap);
      throw err;
    }
  }

  /** Say goodbye, or just drop the line if the server is already gone. */
  async _hangUp(imap) {
    try {
      await imap.logout();
    } catch {
      /* @silent:teardown the connection is being discarded either way: a
         server that will not take LOGOUT is closed from our side below */
      try { imap.close(); } catch { /* @silent:teardown already closed */ }
    }
  }

  /**
   * Does the SENDING leg sign in as somebody other than the mailbox?
   *
   * The SECRET decides, never the username. `smtp_user` is an ordinary transport
   * setting and can be left behind on a row whose separate credential has since
   * been cleared; a username with no password of its own is not a second
   * sign-in, and pairing it with the IMAP password would send one leg's user
   * with the other leg's secret — a credential combination nobody configured.
   */
  _hasSeparateSmtpAuth() {
    return Boolean(this.conn.smtp_password);
  }

  /**
   * The SMTP sign-in, as one unit.
   *
   * User and password are chosen TOGETHER and never mixed across the two legs.
   * With a separate credential the username falls back through `smtp_user` →
   * `auth_user` → the mailbox address, because a relay that takes an API key as
   * the password often still wants a username and some accept the address.
   */
  _smtpAuth() {
    const c = this.conn;
    if (this._hasSeparateSmtpAuth()) {
      return { user: c.smtp_user || c.auth_user || c.email_address, pass: c.smtp_password };
    }
    return c.auth_user || c.email_address ? { user: c.auth_user || c.email_address, pass: c.password } : undefined;
  }

  _smtpTransport() {

    const nodemailer = require("nodemailer");
    const c = this.conn;
    return nodemailer.createTransport({
      host: c.smtp_host,
      port: c.smtp_port || 587,
      secure: c.smtp_secure === true || c.smtp_port === 465,
      auth: this._smtpAuth(),
      // A send to a server that has stopped answering fails in seconds with a
      // named error, not after nodemailer's two-minute default.
      ...smtpTimeouts("send"),
      // Same HELO rule as the system mailer — see config/env MAIL_HELO_NAME. A
      // user's mail leaves through this transport, so a loopback greeting here
      // costs the TENANT's reputation, not ours.
      ...(config.MAIL_HELO_NAME ? { name: config.MAIL_HELO_NAME } : {}),
    });
  }

  /** Compose a message to a raw RFC822 buffer (no send) — reused for SMTP + APPEND. */
  async _composeRaw(mail) {
     
    const nodemailer = require("nodemailer");
    const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "\r\n" });
    const info = await composer.sendMail(mail);
    return info.message; // Buffer
  }

  /**
   * Live IMAP + SMTP connectivity/auth check. Never throws.
   *
   * BOTH failures name their leg, because the one thing the operator cannot see
   * is which of the two rejected them. `stage` has always been on this result
   * and no surface renders it — the test line shows `error` and nothing else —
   * so a mailbox with two different sign-ins produced "the mail server rejected
   * the credentials" with no way to tell WHICH password was wrong. The sentence
   * has to carry it.
   */
  async verify() {
    try {
      const imap = this._imapClient();
      await imap.connect();
      await imap.logout();
    } catch (err) {
      const { describeImapFailure } = require("../smtp-error.map");
      // The host and port go with it, so "could not reach" can name the server
      // that did not answer rather than repeat imapflow's bare sentence.
      const described = describeImapFailure(err, { host: this.conn.imap_host, port: this.conn.imap_port || 993 });
      return { ok: false, stage: "imap", error: described.message, code: described.code };
    }
    try {
      await this._smtpTransport().verify();
    } catch (err) {
      // Classify the SMTP verdict (550 sender verify, 535 auth, …) so callers
      // can hand the UI a machine code for its fix guide.
      const { mapSmtpError } = require("../smtp-error.map");
      const mapped = mapSmtpError(err, { separateSmtpCredentials: this._hasSeparateSmtpAuth() });
      return { ok: false, stage: "smtp", error: mapped.message, code: mapped.code };
    }
    return { ok: true };
  }

  /** Best-effort APPEND of a raw message to the mailbox's Sent folder. */
  async _appendSent(imap, raw) {
    for (const box of SENT_MAILBOX_CANDIDATES) {
      try {
        if (await imap.mailboxExists(box)) {
          await imap.append(box, raw, ["\\Seen"]);
          return box;
        }
      } catch {
        /* @silent:storage this candidate folder name is not the server's — the
           loop's whole job is to try the next one. A server that fails EVERY
           candidate returns null, and the caller treats that as "no Sent copy",
           which is the honest outcome. */
      }
    }
    return null;
  }

  async sendEmail(msg) {
    const c = this.conn;
    const messageId = msg.messageId || `<${crypto.randomUUID()}@${(c.email_address || "praxisls").split("@").pop()}>`;
    // PR-0: caller-supplied headers ride along — this is how the origin stamp
    // (X-Praxis-*) reaches the wire. Threading headers are set after, so a caller
    // cannot accidentally break threading by passing its own In-Reply-To.
    const headers = { ...(msg.headers || {}) };
    if (msg.inReplyTo) headers["In-Reply-To"] = msg.inReplyTo;
    if (msg.references && msg.references.length) headers.References = msg.references.join(" ");

    const mail = {
      from: msg.from || c.from || c.email_address,
      to: msg.to,
      cc: msg.cc,
      subject: msg.subject,
      html: msg.bodyHtml || msg.html,
      text: msg.bodyText || msg.text,
      inReplyTo: msg.inReplyTo,
      references: msg.references,
      messageId,
      headers,
      ...(msg.attachments && msg.attachments.length ? { attachments: msg.attachments } : {}),
    };

    const raw = await this._composeRaw(mail);
    const smtp = this._smtpTransport();
    // MAIL FROM: the account we authenticated as is the address the relay can
    // actually vouch for during sender verification. Prefer it, fall back to the
    // mailbox/header address, and always strip to a bare address (see bareAddress).
    //
    // DELIBERATELY NOT `smtp_user`. A relay username is frequently not an address
    // at all — SMTP2GO issues one per SMTP user, SES issues an access-key id —
    // and putting a non-address in MAIL FROM is the exact thing bareAddress was
    // written to prevent ("550 Sender verify failed"). The envelope names the
    // MAILBOX; the separate credential only says how we were let in.
    const envelopeFrom = bareAddress(c.auth_user || c.email_address || mail.from);
    // Bcc is a recipient of the envelope and never a header: written into the
    // message it would tell everybody who was copied in secret.
    const envelope = { from: envelopeFrom, to: [].concat(msg.to || [], msg.cc || [], msg.bcc || []) };
    await smtp.sendMail({ envelope, raw });

    // File a copy into Sent (SMTP won't) — best effort, non-fatal.
    let imap;
    try {
      imap = this._imapClient();
      await imap.connect();
      await this._appendSent(imap, raw);
    } catch {
      /* @silent:storage the message HAS BEEN SENT by the time this runs. Failing
         the call here would tell the user their mail did not go out when it
         did — a far worse error than a missing Sent copy, which the next IMAP
         sync reconciles anyway. */
    } finally {
      if (imap) { try { await imap.logout(); } catch { /* @silent:teardown the connection is being discarded either way */ } }
    }

    const threadKey = (msg.references && msg.references[0]) || msg.inReplyTo || messageId;
    return { externalMessageId: messageId, threadKey };
  }

  /** Move a message to another folder, so the user's phone agrees with us. */
  async moveMessage(externalMessageId, destinationPath, fromPath) {
    const imap = this._imapClient();
    await imap.connect();
    const lock = await this._lock(imap, fromPath || "INBOX");
    try {
      await imap.messageMove({ header: { "message-id": externalMessageId } }, destinationPath);
      return { moved: true };
    } finally {
      lock.release();
      try { await imap.logout(); } catch { /* @silent:teardown the move already committed */ }
    }
  }

  /**
   * Expunge a message for good (H-1).
   *
   * `messageDelete` sets \Deleted and expunges in one step. The folder is the
   * one the message is filed in — deleting by Message-ID against the wrong
   * mailbox silently matches nothing, so the caller passes the folder it read
   * the message from rather than assuming INBOX.
   *
   * A message the server no longer has is not an error: the user asked for it
   * to be gone and it is gone. `messageDelete` answers false in that case and
   * this reports it rather than throwing, because the local rows are already
   * removed and a throw here would only produce a scary log for a success.
   */
  async deleteMessage(externalMessageId, fromPath) {
    const imap = this._imapClient();
    await imap.connect();
    const lock = await this._lock(imap, fromPath || "INBOX");
    try {
      const ok = await imap.messageDelete({ header: { "message-id": externalMessageId } });
      return { deleted: ok === true };
    } finally {
      lock.release();
      try { await imap.logout(); } catch { /* @silent:teardown the expunge already committed */ }
    }
  }

  async createReply(externalMessageId, msg) {
    const references = [].concat(msg.references || [], externalMessageId).filter(Boolean);
    return this.sendEmail({ ...msg, inReplyTo: externalMessageId, references });
  }

  /**
   * Fetch messages newer than the cursor. cursor = { uidvalidity, last_uid }.
   * If uidvalidity changed, the mailbox re-numbered → full re-scan (last_uid=0).
   */
  /**
   * Every folder the server advertises, with its RFC 6154 special-use flags.
   *
   * The flags are what make the mapping reliable: a folder called "Éléments
   * envoyés" is Sent, and no list of names is ever finished. Servers that do not
   * advertise them fall back to name matching in folders.js.
   */
  async listFolders() {
    const imap = this._imapClient();
    await imap.connect();
    try {
      const list = await imap.list();
      return (list || []).map((f) => ({
        path: f.path,
        name: f.name,
        delimiter: f.delimiter,
        flags: f.flags ? [...f.flags].map((x) => String(x).toLowerCase()) : [],
        specialUse: f.specialUse || null,
      })).map((f) => (f.specialUse && !f.flags.includes(String(f.specialUse).toLowerCase())
        ? { ...f, flags: [...f.flags, String(f.specialUse).toLowerCase()] } : f));
    } finally {
      try { await imap.logout(); } catch { /* @silent:teardown the listing already succeeded */ }
    }
  }

  /**
   * Every draft in the Drafts folder, as it is now (MAI-33).
   *
   * Not `fetchSince`: a mail program saves a draft by adding a new message and
   * removing the old one, and IMAP reports only what is new. So the whole
   * folder is listed (flags and envelopes, no bodies), and only a save Praxis
   * has not read (`has` says no) is read in full, newest first, up to
   * DRAFTS_READ a time.
   *
   * `complete` is false when the server handed over fewer messages than it said
   * the folder holds: a list with a hole in it must never be read as "that
   * draft is gone".
   *
   * `version` names this very save: the folder's UIDVALIDITY and the UID. The
   * Message-ID cannot: some programs keep one id across saves.
   *
   * @param {string} folderPath
   * @param {{ has?: (externalMessageId: string, version: string) => boolean }} [opts]
   */
  async listDrafts(folderPath, { has = () => false } = {}) {
    const { simpleParser } = require("mailparser");
    const imap = await this._connect();
    const lock = await this._lock(imap, folderPath);
    try {
      const uidValidity = Number(imap.mailbox.uidValidity);
      const exists = Number(imap.mailbox.exists) || 0;
      const listed = [];
      if (exists > 0) {
        for await (const item of imap.fetch("1:*", { uid: true, flags: true, envelope: true })) listed.push(item);
      }
      const byId = new Map();
      for (const item of listed.sort((a, b) => b.uid - a.uid)) {
        if (item.flags && item.flags.has("\\Deleted")) continue;
        const id = String((item.envelope && item.envelope.messageId) || "").trim() || `uid:${item.uid}`;
        // One id twice is a save the program has not cleaned up after: the newer one.
        if (!byId.has(id)) byId.set(id, { externalMessageId: id, draftRef: null, version: `${uidValidity}:${item.uid}`, uid: item.uid });
      }
      const drafts = [...byId.values()];
      const unread = drafts.filter((d) => !has(d.externalMessageId, d.version)).slice(0, DRAFTS_READ);
      const batch = await this._batch(imap, unread.map((d) => d.uid));
      if (batch.length) {
        for await (const item of imap.fetch(batch.join(","), { uid: true, source: true, flags: true, internalDate: true }, { uid: true })) {
          const d = drafts.find((x) => x.uid === item.uid);
          if (d) d.message = { ...this._normalize(await simpleParser(item.source, PARSE), item), externalMessageId: d.externalMessageId };
        }
      }
      return {
        complete: listed.length >= exists,
        drafts: drafts.map(({ externalMessageId, draftRef, version, message = null }) => ({ externalMessageId, draftRef, version, message })),
      };
    } finally {
      lock.release();
      await this._hangUp(imap);
    }
  }

  /**
   * One draft in full, files included, to go on writing it in Praxis: the save
   * the folder holds now, with its `version`. Null when it is not there.
   */
  async getDraft({ externalMessageId }, { folderPath } = {}) {
    const { simpleParser } = require("mailparser");
    const imap = await this._connect();
    const lock = await this._lock(imap, folderPath);
    try {
      const uid = await this._findUid(imap, externalMessageId);
      const item = uid ? await imap.fetchOne(String(uid), { uid: true, source: true, flags: true, internalDate: true }, { uid: true }) : null;
      if (!item || (item.flags && item.flags.has("\\Deleted"))) return null;
      return {
        ...this._normalize(await simpleParser(item.source, PARSE), item),
        externalMessageId, version: `${Number(imap.mailbox.uidValidity)}:${item.uid}`, filesMissing: 0,
      };
    } finally {
      lock.release();
      await this._hangUp(imap);
    }
  }

  /**
   * Move one draft to Trash, if it is still the save that was sent (MAI-33).
   * MISSING when that save is not there any more: it was changed or removed in
   * the other program, and the caller finds out which.
   */
  async trashDraft({ externalMessageId, version }, { folderPath, trashPath }) {
    const [validity, uid] = String(version || "").split(":").map(Number);
    if (!uid || !folderPath || !trashPath) return "MISSING";
    const imap = await this._connect();
    const lock = await this._lock(imap, folderPath);
    try {
      if (Number(imap.mailbox.uidValidity) !== validity) return "MISSING";
      const item = Number(imap.mailbox.exists) > 0
        ? await imap.fetchOne(String(uid), { uid: true, flags: true, envelope: true }, { uid: true }) : null;
      if (!item || (item.flags && item.flags.has("\\Deleted"))) return "MISSING";
      const id = String((item.envelope && item.envelope.messageId) || "").trim() || `uid:${item.uid}`;
      if (id !== externalMessageId) return "MISSING";
      const moved = await imap.messageMove(String(uid), trashPath, { uid: true });
      if (!moved) throw new Error(`the mail server would not move the draft to ${trashPath}`);
      return "TRASHED";
    } finally {
      lock.release();
      await this._hangUp(imap);
    }
  }

  /** The first UIDs, in order, whose bodies together stay under BATCH_BYTES. */
  async _batch(imap, uids) {
    if (uids.length <= 1) return uids;
    const sizes = new Map();
    for await (const item of imap.fetch(uids.join(","), { uid: true, size: true }, { uid: true })) {
      sizes.set(Number(item.uid), Number(item.size) || 0);
    }
    const out = [];
    let bytes = 0;
    for (const uid of uids) {
      const size = sizes.get(uid) || 0;
      if (out.length && bytes + size > BATCH_BYTES) break;
      out.push(uid);
      bytes += size;
    }
    return out;
  }

  async fetchSince(cursor, folderPath) {
     
    const { simpleParser } = require("mailparser");
    const imap = this._imapClient();
    const messages = [];
    let nextCursor = cursor;
    // Per folder, because UIDVALIDITY is per mailbox. Defaults to INBOX so a
    // caller that predates multi-folder sync behaves exactly as it used to.
    const box = folderPath || "INBOX";
    const outbound = /^(sent|outbox)/i.test(box) || /\.sent$/i.test(box);

    await imap.connect();
    const lock = await this._lock(imap, box);
    try {
      const uidValidity = Number(imap.mailbox.uidValidity);
      const prior = cursor || {};
      const sameBox = Number(prior.uidvalidity) === uidValidity;
      const lastUid = sameBox ? Number(prior.last_uid || 0) : 0; // uidvalidity change ⇒ re-scan

      // The UIDs first (numbers only), then their sizes, then the batch's
      // bodies. `n:*` can echo the last uid when none are newer.
      const found = (await imap.search({ uid: `${lastUid + 1}:*` }, { uid: true })) || [];
      const newer = [...new Set(found.map(Number))].filter((u) => u > lastUid).sort((a, b) => a - b);
      const batch = await this._batch(imap, newer.slice(0, BATCH_MESSAGES));
      let maxUid = lastUid;
      if (batch.length) {
        // A UID set, because options.uid = true.
        for await (const item of imap.fetch(batch.join(","), { uid: true, source: true, flags: true }, { uid: true })) {
          if (item.uid <= lastUid) continue;
          const parsed = await simpleParser(item.source, PARSE);
          messages.push({ ...this._normalize(parsed, item), direction: outbound ? "OUT" : "IN" });
        }
        // The batch's last UID, even when a message in it was deleted before
        // its body was read: nothing is read twice, and nothing is skipped.
        maxUid = batch[batch.length - 1];
      }
      nextCursor = { uidvalidity: uidValidity, last_uid: maxUid };
    } finally {
      lock.release();
      await this._hangUp(imap);
    }
    return { messages, nextCursor };
  }

  /**
   * One message by id, looked up in the folder it was synced FROM.
   *
   * This only ever searched INBOX, which was enough while its one caller was a
   * fresh arrival. Repair on open (14410) asks for mail that has since been
   * archived, or that was synced from Sent, and an INBOX-only search answers
   * "no such message" for every one of them. INBOX stays as the fallback for a
   * row stored before `provider_folder` was recorded.
   */
  async getMessage(externalMessageId, { folderPath = null } = {}) {
    const { simpleParser } = require("mailparser");
    const item = await this._fetchSource(externalMessageId, folderPath);
    return item ? this._normalize(await simpleParser(item.source, PARSE), item) : null;
  }

  /** The message exactly as the server holds it, for View source / Download original. */
  async getRawMessage(externalMessageId, { folderPath = null } = {}) {
    const item = await this._fetchSource(externalMessageId, folderPath);
    return item && item.source ? Buffer.from(item.source) : null;
  }

  /**
   * Several originals, one after the other, over ONE connection.
   *
   * Signing in is most of what one message costs: a certified copy of ten
   * emails signed in ten times and took 68 seconds (year-end review, MLB-05).
   * The connection opens at the first read. It is never opened twice at the
   * same time, because a mail server answers a burst by refusing it.
   *
   * What a read answers is what `getRawMessage` would have: a message is only
   * given up on after a connection opened for it. So a line the server dropped
   * between two reads is opened again, once, before the message counts as
   * unreadable.
   *
   * @returns {{ getRawMessage: Function, close: () => Promise<void> }} `close` always, in a finally.
   */
  reader() {
    let imap = null;
    let refusals = 0;
    let refusal = null;

    const close = async () => {
      const was = imap;
      imap = null;
      if (was) await this._hangUp(was);
    };
    const open = async () => {
      // A server that is down, or a password that changed, is not asked again
      // for every email left: that is 15 seconds each, and repeated failed
      // sign-ins are what gets an address blocked.
      if (refusals >= MAX_REFUSALS) throw refusal;
      try {
        imap = await this._connect();
        refusals = 0;
      } catch (err) {
        refusals += 1;
        refusal = err;
        throw err;
      }
    };

    const getRawMessage = async (externalMessageId, { folderPath = null } = {}) => {
      if (!externalMessageId) return null;
      for (;;) {
        const reused = Boolean(imap);
        if (!reused) await open();
        let failure = null;
        try {
          const item = await this._findSource(imap, externalMessageId, folderPath);
          if (item) return item.source ? Buffer.from(item.source) : null;
        } catch (err) {
          failure = err;
        }
        // Not there, said by a server still on the line: that is the answer.
        if (!failure && imap.usable !== false) return null;
        await close();
        if (reused) continue;
        if (failure) throw failure;
        return null;
      }
    };
    return { getRawMessage, close };
  }

  /** One message, over a connection opened for it. */
  async _fetchSource(externalMessageId, folderPath) {
    if (!externalMessageId) return null;
    const imap = await this._connect();
    try {
      return await this._findSource(imap, externalMessageId, folderPath);
    } finally {
      try { await imap.logout(); } catch { /* @silent:teardown the fetch already finished or failed */ }
    }
  }

  /** Find a message by Message-ID (or by `uid:N`) in its folder, then INBOX. */
  async _findSource(imap, externalMessageId, folderPath) {
    for (const box of [...new Set([folderPath || "INBOX", "INBOX"])]) {
      let lock;
      try {
        lock = await imap.getMailboxLock(box);
      } catch {
        // Renamed or removed since it was synced: INBOX is tried next.
        continue;
      }
      try {
        const uid = await this._findUid(imap, externalMessageId);
        if (!uid) continue;
        const item = await imap.fetchOne(String(uid), { uid: true, source: true, flags: true }, { uid: true });
        if (item) return item;
      } finally {
        lock.release();
      }
    }
    return null;
  }

  /**
   * The UID of a message in the locked mailbox. `uid:N` is the id `_normalize`
   * mints for a message that carried no Message-ID; it is only meaningful in
   * the folder it came from, which is the folder searched first.
   */
  async _findUid(imap, externalMessageId) {
    const bare = /^uid:(\d+)$/.exec(String(externalMessageId));
    if (bare) return Number(bare[1]);
    const uids = await imap.search({ header: { "message-id": externalMessageId } }, { uid: true });
    return uids && uids.length ? uids[uids.length - 1] : null;
  }

  async markAsRead(externalMessageId) {
    const imap = this._imapClient();
    await imap.connect();
    const lock = await this._lock(imap, "INBOX");
    try {
      const uid = await imap.search({ header: { "message-id": externalMessageId } }, { uid: true });
      if (uid && uid.length) await imap.messageFlagsAdd(String(uid[uid.length - 1]), ["\\Seen"], { uid: true });
    } finally {
      lock.release();
      await this._hangUp(imap);
    }
  }

  /** RFC822 (mailparser) + IMAP item → NormalizedEmail. */
  _normalize(parsed, item) {
    const addrs = (a) => (a ? (Array.isArray(a) ? a : [a]).flatMap((x) => (x.value || []).map((v) => v.address)) : []);
    const references = parsed.references ? [].concat(parsed.references) : [];
    const externalMessageId = parsed.messageId || (item && `uid:${item.uid}`);
    const threadKey = references[0] || parsed.inReplyTo || externalMessageId;
    // The sender and the display name their client wrote, so the list reads
    // "Angela Lau" and not the left half of an address. Absent is null, not "".
    // Read by sender.js: the first From entry with an address, else Sender,
    // Reply-To, Return-Path (an unquoted "Last, First" used to lose it).
    const { from, fromName } = fromParsedMail(parsed);
    return {
      externalMessageId,
      threadKey,
      direction: "IN",
      from,
      fromName,
      to: addrs(parsed.to),
      cc: addrs(parsed.cc),
      // Only a draft uses it: nobody else is ever told who was copied in secret.
      bcc: addrs(parsed.bcc),
      subject: parsed.subject || null,
      bodyHtml: parsed.html || null,
      bodyText: parsed.text || null,
      // `cid` and `related` are what tie an inline image to the `cid:` in the
      // HTML. Dropping them stored the logo in a signature as a file nobody had
      // attached and left a broken image where the sender had put it.
      attachments: (parsed.attachments || []).map((a) => ({
        filename: a.filename, content_type: a.contentType, size_bytes: a.size, content: a.content,
        content_id: contentIdOf(a.cid || a.contentId),
        disposition: a.related || a.contentDisposition === "inline" ? "inline" : "attachment",
      })),
      inReplyTo: parsed.inReplyTo || null,
      references,
      receivedAt: parsed.date || (item && item.internalDate) || new Date(),
      // When the mailbox took it in. A draft's own Date is when it was begun, in
      // some programs, and its newest save is the one to show.
      savedAt: (item && item.internalDate) || null,
      isRead: item && item.flags ? item.flags.has("\\Seen") : false,
      // The server's own mark on an email nobody has sent yet; see unsent.js.
      isDraft: item && item.flags ? item.flags.has("\\Draft") : null,
      // PR-0: mailparser hands back a Map of every header. Passing it through is
      // what lets the sync tell a message we sent from one the user sent on their
      // phone — the X-Praxis-Origin stamp is only readable here.
      headers: parsed.headers || null,
      messageIdHeader: parsed.messageId || null,
      provider: "imap_smtp",
    };
  }
}

module.exports = { ImapSmtpProvider };
