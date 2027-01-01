/**
 * The last look at an alert's words, whoever wrote them (APP-55).
 *
 * The bell, the pop-up, the phone and the email carry one title and one line.
 * Two things went wrong in them again and again, each time in another module:
 *
 *   - the start of an id, "Cash request 467b08f1", where the record had no number
 *     when the alert was written, or nobody had given its kind a name;
 *   - the title said twice, "Costing approved: Costing approved: SLS-CST-2027-0019".
 *
 * `plainly` puts both right as an alert is written, for every producer at once
 * (notification.service.js). `reread` puts the id right in the alerts that were
 * written before, when somebody reads them: the line then says the number the
 * record has by now. Nothing is changed in the table.
 */
"use strict";

const { resolve, parseRef, describe, kindOf, nounOf, UUID } = require("./record-label");

/** A message shows what somebody wrote, and nobody's words are changed. */
const SOMEBODYS = /^(comms|client_message|client_chat|email|mail)\./;

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const raw = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Costing approved", "Costing approved: SLS-CST-2027-0019" → "SLS-CST-2027-0019". French puts a space before the colon. */
function saidOnce(title, body) {
  const head = String(title || "").trim();
  const line = String(body || "").trim();
  if (!head || !line.startsWith(head)) return body;
  const rest = line.slice(head.length);
  if (/^[.!]?$/.test(rest)) return null;
  const after = /^\s?: +([^]+)$/.exec(rest);
  return after ? after[1] : body;
}

/** The start of the record's id, as alerts used to show it, or null for a reference that is no id. */
function shortId(entityRef) {
  const parsed = parseRef(entityRef);
  return parsed && UUID.test(parsed.id) ? { type: parsed.type, id: parsed.id.slice(0, 8) } : null;
}
const carriesId = (entityRef, ...texts) => {
  const short = shortId(entityRef);
  return Boolean(short) && texts.some((t) => String(t || "").toLowerCase().includes(short.id.toLowerCase()));
};

/** What stands in the place of an id, in each language: the record's kind and name, or its kind alone. */
function inPlace(entityRef, record) {
  const kind = { en: (record && record.noun) || kindOf(entityRef) };
  const noun = nounOf(entityRef);
  kind.fr = noun ? noun.a[1].replace(/^une? /, "") : "";
  const which = describe(record);
  return { en: { kind: kind.en, which }, fr: { kind: kind.fr, which: (record && record.label_fr) || (record && record.draft ? "" : which) } };
}

/** One text with the record's name where its id was. */
function renamed(text, entityRef, { kind, which }) {
  if (!carriesId(entityRef, text)) return text;
  const { type, id } = shortId(entityRef);
  const whole = `${raw(id)}(?:-[0-9a-f-]{4,})?`;
  const asStored = raw(type.replace(/_/g, " "));
  return String(text)
    // "Ref." in brackets says nothing more than the id it holds.
    .replace(new RegExp(` ?\\((?:réf|ref)\\.? ${whole}\\)`, "gi"), "")
    .replace(new RegExp(`\\b(${asStored}|${raw(kind || asStored)}) ${whole}\\b`, "gi"), (_, said) =>
      [/^\p{Lu}/u.test(said) ? kind || said : lower(kind || said), which].filter(Boolean).join(" "))
    .replace(new RegExp(`\\b${whole}\\b`, "gi"), which || lower(kind))
    .replace(/ {2,}/g, " ").trim();
}

/** An alert about to be written: no id in it, and its title said once. `fr` is the producer's own French, when it gave any. */
async function plainly(client, notice) {
  if (!notice || SOMEBODYS.test(String(notice.eventTypeKey || ""))) return notice;
  const { entityRef, fr } = notice;
  const said = { ...notice };
  if (carriesId(entityRef, notice.title, notice.body, fr && fr.title, fr && fr.body)) {
    const words = inPlace(entityRef, await resolve(client, entityRef));
    said.title = renamed(notice.title, entityRef, words.en);
    said.body = renamed(notice.body, entityRef, words.en);
    if (fr) said.fr = { ...fr, title: renamed(fr.title, entityRef, words.fr), body: renamed(fr.body, entityRef, words.fr) };
  }
  said.body = saidOnce(said.title, said.body);
  if (said.fr && said.fr.title && said.fr.body) said.fr = { ...said.fr, body: saidOnce(said.fr.title, said.fr.body) };
  return said;
}

/** Alerts somebody is reading, each with its record's name where an older one has the start of its id. */
async function reread(client, rows) {
  for (const row of rows || []) {
    if (!carriesId(row.entity_ref, row.title, row.body, row.title_fr, row.body_fr)) continue;
    const words = inPlace(row.entity_ref, await resolve(client, row.entity_ref));
    for (const field of ["title", "body"]) {
      row[field] = renamed(row[field], row.entity_ref, words.en);
      if (row[`${field}_fr`]) row[`${field}_fr`] = renamed(row[`${field}_fr`], row.entity_ref, words.fr);
    }
  }
  return rows;
}

module.exports = { plainly, reread, saidOnce, carriesId };
