"use strict";

/**
 * A mailbox on a mail server, for the tests of the sync and of sending: folders
 * holding messages in the shape the providers hand over, read the way the IMAP
 * adapter reads them (forward from a cursor, the Drafts folder as a whole).
 *
 * `box.save(...)` is what Outlook does to a draft: a new message under a new
 * Message-ID, and the old one removed. Everything in it is invented.
 */

const { parseThreadIndex } = require("../../src/modules/mail/mail/threading");

class FakeMailbox {
  constructor({ address = "sales@example.org", folders = ["INBOX", "Drafts", "Sent", "Trash"] } = {}) {
    this.address = address;
    this.folders = new Map(folders.map((f) => [f, []]));
    this.uid = 0;
    this.sent = [];
    this.calls = [];
    /** folder path → an error its next read throws. */
    this.broken = new Map();
    /** Listing of Drafts reports itself as cut short. */
    this.partial = false;
    this.refusesSend = null;
    this.refusesTrash = null;
  }

  put(folder, m) {
    this.uid += 1;
    const id = m.messageIdHeader || m.externalMessageId || `<m${this.uid}@example.org>`;
    const row = {
      direction: folder === "Sent" ? "OUT" : "IN", from: null, to: [], cc: [], bcc: [], subject: null,
      bodyHtml: null, bodyText: "", attachments: [], headers: {}, inReplyTo: null, references: [],
      receivedAt: new Date("2026-12-20T09:00:00Z"), ...m,
      uid: this.uid, externalMessageId: id, messageIdHeader: id,
    };
    this.folders.get(folder).push(row);
    return row;
  }

  /** An email somebody sent us: a mail server handled it on the way. */
  receive(m) {
    return this.put("INBOX", { from: "client@example.com", to: [this.address], ...m, headers: { received: "from mx.example.com", ...(m.headers || {}) } });
  }

  /** Outlook saves the draft again: new id, no sender, the old save gone unless `keepOld`. */
  save(previous, m = {}, { keepOld = false } = {}) {
    if (previous && !keepOld) this.drop("Drafts", previous);
    return this.put("Drafts", {
      to: ["client@example.com"], isDraft: true, headers: { "x-mailer": "Microsoft Outlook 16.0" },
      ...(previous || {}),
      ...m,
      messageIdHeader: m.messageIdHeader || `<save${this.uid + 1}@example.org>`,
    });
  }

  drop(folder, row) {
    this.folders.set(folder, this.folders.get(folder).filter((r) => r.uid !== row.uid));
  }

  /** The adapter `resolveAdapter` would build. */
  adapter() {
    const box = this;
    const read = (folder) => {
      const err = box.broken.get(folder);
      if (err) throw err;
      if (!box.folders.has(folder)) throw new Error(`no such folder: ${folder}`);
      return box.folders.get(folder);
    };
    const version = (r) => `1:${r.uid}`;
    const copy = (r) => { const m = { ...r }; delete m.uid; return m; };
    const find = (folder, id) => read(folder).find((r) => r.externalMessageId === id);
    return {
      capabilities: () => ({ folderMove: true, serverDelete: true, serverFlags: true, serverThreads: false }),
      listFolders: async () => [...box.folders.keys()].map((path) => ({
        path, name: path, specialUse: { Drafts: "\\Drafts", Sent: "\\Sent", Trash: "\\Trash" }[path] || null,
      })),
      fetchSince: async (cursor, folder) => {
        box.calls.push(["fetchSince", folder]);
        const from = (cursor && cursor.uid) || 0;
        const rows = read(folder).filter((r) => r.uid > from);
        return { messages: rows.map(copy), nextCursor: { uid: box.uid } };
      },
      listDrafts: async (folder, { has = () => false } = {}) => {
        box.calls.push(["listDrafts", folder]);
        const rows = [...read(folder)].sort((a, b) => b.uid - a.uid);
        return {
          complete: !box.partial,
          drafts: rows.slice(0, box.partial ? 1 : undefined).map((r) => ({
            externalMessageId: r.externalMessageId, draftRef: null, version: version(r),
            ...(has(r.externalMessageId, version(r)) ? {} : { message: copy(r) }),
          })),
        };
      },
      getDraft: async ({ externalMessageId }, { folderPath }) => {
        const r = find(folderPath, externalMessageId);
        return r ? { ...copy(r), version: version(r) } : null;
      },
      trashDraft: async ({ externalMessageId, version: v }, { folderPath, trashPath }) => {
        box.calls.push(["trashDraft", externalMessageId]);
        if (box.refusesTrash) throw box.refusesTrash;
        const r = find(folderPath, externalMessageId);
        if (!r || version(r) !== v) return "MISSING";
        box.drop(folderPath, r);
        box.put(trashPath, copy(r));
        return "TRASHED";
      },
      getMessage: async (id, { folderPath }) => { const r = find(folderPath, id); return r ? copy(r) : null; },
      markAsRead: async () => {},
      moveMessage: async () => ({ moved: true }),
      deleteMessage: async (id, folder) => {
        box.folders.set(folder, box.folders.get(folder).filter((r) => r.externalMessageId !== id));
      },
      sendEmail: async (m) => {
        if (box.refusesSend) throw box.refusesSend;
        box.sent.push(m);
        return { externalMessageId: m.messageId, messageIdHeader: m.messageId };
      },
    };
  }

  in(folder) { return this.folders.get(folder).map((r) => r.externalMessageId); }
}

/** An Outlook Thread-Index for conversation `n`, and with `reply` one of an answer in it. */
function threadIndex(n, reply = null) {
  const head = Buffer.alloc(22);
  head[0] = 1;
  head.writeUInt32BE(1000 + n, 1);
  head.writeUInt32BE(n, 10);
  const tail = reply === null ? Buffer.alloc(0) : Buffer.from([0, 0, 0, reply, 7]);
  const value = Buffer.concat([head, tail]).toString("base64");
  return parseThreadIndex(value).value;
}

module.exports = { FakeMailbox, threadIndex };
