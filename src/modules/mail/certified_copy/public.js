/**
 * What the public page says about a certified copy (owner's answers 3 and 5,
 * 24/12/2026): the details of each email, and whether a file is the one issued.
 * NEVER the text of an email. Both functions are reached by a stranger, with a
 * printed code and nothing else (document_verification).
 *
 * The facts are the ones frozen when the copy was issued: the page describes
 * the copy in the reader's hand, not the mailbox today.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { audit } = require("../../../shared/events/emit");
const tokens = require("../../../services/signatures/tokens");
const { stampedAt } = require("../../../services/signatures/seal-view");
const { maskIp } = require("../../../services/signatures/mask");
const template = require("../../../services/documents/templates/mail-copy");
const vault = require("../../vault/document_vault/document_vault.service");
const fileCheck = require("./file-check");
const wording = require("./wording");
const repo = require("./certified_copy.repo");

const OPENED = "email.copy.opened";
const CHECKED = "email.copy.checked";

/** What every sentence about a copy names. */
const about = (row, lang) => ({
  company: row.facts.company,
  at: stampedAt(row.issued_at, row.facts.time_zone, lang),
  code: tokens.formatCode(row.verify_code),
});

/**
 * One line in the audit trail for each visit, with the address whole in its own
 * column. A visitor gets their answer even when the line cannot be written.
 */
async function record(client, row, action, { ip, ...after }) {
  try {
    await audit(client, {
      actorUserId: null, action, moduleKey: "MOD-72", entityRef: `email_certified_copy:${row.email_certified_copy_id}`,
      after: { code: tokens.formatCode(row.verify_code), ip: maskIp(ip), ...after }, ip: ip || null,
    });
  } catch (err) {
    logger.warn({ err: err.message, action }, "[mail] a visit to a certified copy's page was not recorded");
  }
}

/** The page of one copy, in words. `row` was found by its code. */
async function view(client, row, { lang, via, ip, issuer }) {
  await record(client, row, OPENED, { ip, via });
  const { facts } = row;
  const when = (v) => stampedAt(v, facts.time_zone, lang);
  const said = about(row, lang);
  const words = wording.pageWords(lang, { ...said, gone: row.withdrawn_at ? when(row.withdrawn_at) : "" });
  const line = (label, value) => (value ? [{ label, value: String(value) }] : []);
  return {
    kind: "mail_copy",
    status: row.withdrawn_at ? "WITHDRAWN" : "ISSUED",
    language: lang,
    words,
    lines: [
      ...line(words.issuedBy, [row.issued_by_name, row.issued_by_title].filter(Boolean).join(", ")),
      ...line(words.issuedOn, said.at),
      ...line(words.mailbox, facts.mailbox),
      ...line(words.pages, row.page_count),
      ...line(words.code, said.code),
    ],
    extent: wording.extent(facts, lang),
    emails: facts.emails.map((e) => ({
      n: e.n,
      title: wording.placeOf(e, facts.total, lang),
      lines: [
        ...line(words.from, e.from), ...line(words.to, e.to), ...line(words.cc, e.cc),
        ...line(e.direction === "OUT" ? words.sent : words.received, when(e.at)),
        ...line(words.subject, e.subject || words.noSubject),
        ...line(words.attachments, e.attachments),
      ],
      checks: wording.checks(e, lang, facts.time_zone),
    })),
    issuer,
  };
}

/** The bytes issued, read while a connection is held: comparing them is not. */
const issuedBytes = async (client, row) => (await vault.fetchBytes(client, row.document_vault_id)).buffer;

/** Compare a file with the copy. Holds no connection. */
async function check(row, { issued, file, lang }) {
  const { facts } = row;
  const found = await fileCheck.check({
    issued, hash: row.artifact_hash, file,
    marks: template.marks({ language: row.language, count: facts.emails.length, company: facts.company, code: row.verify_code, host: facts.host }),
  });
  return { found, answer: wording.answer(found, about(row, lang), lang) };
}

const recordCheck = (client, row, { found, ip }) => record(client, row, CHECKED, { ip, ...found });

module.exports = { find: repo.getByCode, view, issuedBytes, check, recordCheck, OPENED, CHECKED };
