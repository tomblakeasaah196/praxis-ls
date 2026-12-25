/**
 * Somebody wrote a note: who hears of it, and how (owner, 25/12/2026: "of what
 * importance is having a feature to add notes and nobody gets notified").
 *
 * Until then a note on a task, a lead, a meeting or a training was saved and
 * told nobody, and one on a candidate told only the people it named. Every place
 * that keeps notes now ends here, so the answers are the same everywhere:
 *
 *   WHO   the people on the record, whom the caller names (`on`), everybody who
 *         wrote on it before included; and whoever the note names with an @.
 *         Never its writer. Never somebody who cannot open the record: the
 *         alert carries the note's own words, and a bell must not show what the
 *         screen would refuse (readers.js).
 *   HOW   the bell and the phone, for everybody. An email for the people named.
 *         That is what the two categories' defaults say, and each person can
 *         change either in Preferences: "Notes & Activity" (email off until asked
 *         for) and "Mentions in Notes" (email on). See categories.js.
 *   ONCE  somebody who is both on the record and named hears that they were
 *         named, and nothing else.
 *
 * A BURST IS ONE EMAIL per record in fifteen minutes; for the people named, per
 * writer too, so a second colleague asking something else still gets through.
 * The bell and the phone stay one per note, and a phone shows one line per
 * record.
 *
 * BEST EFFORT. The note is saved whatever happens here: each step runs in a
 * savepoint, and nothing throws into the save. Delivery waits for the save to
 * commit (`confirmCommitted`).
 *
 * The title is not written here twice: both languages come from
 * mail/words.js ("record_note.added", "record_note.mentioned"), as the email's do.
 */
"use strict";

const { mentionDetect } = require("@praxis/shared");
const { guarded } = require("./record-label");
const { readersOf } = require("../people/readers");
const { bell } = require("./mail/compose");

const ADDED = "record_note.added";
const MENTIONED = "record_note.mentioned";
const EMAIL_WINDOW_SECONDS = 15 * 60;

/** What the bell and the phone show of a note. The email quotes more of it. */
const BELL_CHARS = 300;
const EMAIL_CHARS = 2000;

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const unique = (ids) => [...new Set((ids || []).filter(Boolean).map(String))];

/**
 * The people `text` names with an @, among those who can open the record.
 * Never throws: a name that cannot be read is a note nobody was named in.
 * @returns {Promise<string[]>} user ids
 */
async function namedIn(client, { moduleKey, text }) {
  if (!String(text || "").includes("@")) return [];
  const people = await guarded(client, () => readersOf(client, moduleKey));
  return mentionDetect.mentionTargets(text, people || [], { allowAll: false }).user_ids;
}

/**
 * What an alert that carries somebody's own words says, in both languages: the
 * title from words.js, and the words themselves as the line under it whoever
 * reads it. Without any, the line is what words.js says there is to read.
 * @returns {Promise<{ title: string, body: string|null, fr: object, about: object }>} for notifyMany
 */
async function worded(client, { key, entityRef, about, text = "" }) {
  const { gather } = require("../../modules/notification/notification.mail");
  const facts = await gather(client, { entityRef, about });
  const told = { ...facts.about, ...(text ? { text: cut(text, EMAIL_CHARS), textBy: facts.about.actor || facts.about.by || null } : {}) };
  const line = (lang) => bell({ alert: { eventTypeKey: key, entityRef, record: facts.record, about: told }, lang });
  const [en, fr] = [line("en"), line("fr")];
  const words = text ? cut(text, BELL_CHARS) : null;
  return { title: en.title, body: words || en.body, fr: { title: fr.title, body: words || fr.body }, about: told };
}

/**
 * @param {object} client  the connection the note was saved on
 * @param {object} o
 * @param {string|string[]} o.moduleKey  whoever may view it (them all) may be told
 * @param {string} o.entityRef  the record: what the email lays out
 * @param {string|null} [o.url] where a tap lands, when the record has no address of its own
 * @param {string} o.title      what a person calls the record
 * @param {string|null} o.text  the note, in plain words; null when the alert only says there is something to read
 * @param {string|null} o.actorId    who wrote it
 * @param {string|null} [o.actorName]
 * @param {string[]} [o.on]     the people on the record
 * @param {boolean} [o.everyone] everybody who may view the module, as well
 * @param {string[]|null} [o.named]  who it names; read from `text` when left out
 * @param {string[]} [o.admitted]    people let into this one record without the module's grant
 * @param {string[]} [o.except] already told of the same thing by another message
 * @param {string|null} [o.variant]  which telling of "record_note.added" (words.js)
 * @returns {Promise<{ named: string[], told: string[] }>}
 */
async function tellNote(client, {
  moduleKey, entityRef, url = null, title, text = null, actorId = null, actorName = null,
  on = [], everyone = false, named = null, admitted = [], except = [], variant = null,
}) {
  const nobody = { named: [], told: [] };
  const said = String(text || "").trim();
  const names = unique(named === null ? await namedIn(client, { moduleKey, text: said }) : named);
  const out = await guarded(client, async () => {
    const wanted = unique([...on, ...names]);
    const readers = await readersOf(client, moduleKey, { ids: everyone ? null : wanted });
    const may = new Set([...readers.map((r) => String(r.user_id)), ...unique(admitted)]);
    const skip = new Set(unique([actorId]));
    const already = new Set(unique(except));
    const toNamed = names.filter((u) => may.has(u) && !skip.has(u));
    const toOthers = unique(everyone ? [...readers.map((r) => r.user_id), ...wanted] : wanted)
      .filter((u) => may.has(u) && !skip.has(u) && !already.has(u) && !toNamed.includes(u));
    if (!toNamed.length && !toOthers.length) return nobody;

    const about = { actorUserId: actorId, ...(actorName ? { actor: actorName } : {}), title };
    const send = async (userIds, key, { variant: telling = null, category, urgency, window }) =>
      require("../../modules/notification/notification.service").notifyMany(client, userIds, {
        eventTypeKey: key,
        ...(await worded(client, { key, entityRef, about: { ...about, ...(telling ? { variant: telling } : {}) }, text: said })),
        entityRef, url, category, urgency,
        pushTag: `note:${entityRef}`,
        renotify: true,
        confirmCommitted: true,
        emailOnceEvery: { key: window, seconds: EMAIL_WINDOW_SECONDS },
      });
    if (toNamed.length) {
      await send(toNamed, MENTIONED, { category: "mentions", urgency: "high", window: `mention:${entityRef}:${actorId || ""}` });
    }
    if (toOthers.length) {
      await send(toOthers, ADDED, { category: "notes", urgency: "normal", variant, window: `note:${entityRef}` });
    }
    return { named: toNamed, told: [...toNamed, ...toOthers] };
  });
  return out || nobody;
}

module.exports = { tellNote, namedIn, worded, ADDED, MENTIONED, EMAIL_WINDOW_SECONDS };
