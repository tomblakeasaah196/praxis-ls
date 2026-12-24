/**
 * Says the titles Praxis writes by itself in the reader's language as an answer
 * leaves: a lead's next step (LED-10, sales/lead/lead.step-words.js), and the
 * tasks and calendar entries other modules make (WSP-02,
 * dashboard/workspace/own-titles.js), and the messages it writes for somebody
 * about a task (LED-09, dashboard/workspace/task-notice.words.js), and what the
 * tasks it gives a team say about their record (team-task.words.js).
 *
 * WHY HERE. A next step is one task row, and it shows on the lead's list, its
 * record and step window, and on every My Workspace screen that lists a task.
 * Each of those reads is its own query; saying it in each is the copy somebody
 * forgets. The routers that answer with one mount this once.
 *
 * WHOSE LANGUAGE. The one saved on the reader's account when they press EN/FR
 * (client lib/language-sync.ts), read from the identity schema, where it is
 * kept for both environments. Nobody who never chose has a French screen, so
 * they read English: not the company's default, which is for emails.
 *
 * It costs nothing where there is nothing to say: the language is looked up
 * only for an answer that carries an automatic title. When that lookup fails the
 * answer goes out as it was stored.
 */
"use strict";
const leadSteps = require("../modules/sales/lead/lead.step-words");
const { TITLES, titlesOn } = require("../modules/dashboard/workspace/own-titles");
const { autoWords } = require("../modules/dashboard/workspace/task-notice.words");
const { wordsFor } = require("../modules/dashboard/workspace/team-task.words");
const { logger } = require("../config/logger");

const isRecord = (v) => v !== null && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v);

/** The words of the titles a task, and a calendar entry, can carry, by the record it is filed on. */
const kinds = new Set(Object.values(TITLES).map((t) => t.on));
const wordsBy = (event) => new Map([...kinds].map((on) => [on, titlesOn(on, { event })]).filter(([, words]) => words));
const ON_TASK = wordsBy(false).set("lead", leadSteps);
const ON_EVENT = wordsBy(true);

/**
 * The titles of one record that may be the app's own, each with its words:
 *   next_step_action   the leads list
 *   action             of a `next_step`, on the lead's record
 *   title              of a task, or of a calendar entry (a step's own title is
 *                      always somebody's)
 *   task_title         of the task a step belongs to
 *   depends_on_title   of a task waiting for one that is
 *   body               of a chat message or a task's note the app wrote for
 *                      somebody (LED-09): kept as `auto`, its kind and facts
 *   description        of a task Praxis gave a team, until somebody rewrites it
 */
function ownTitles(record, name) {
  const fields = { next_step_action: leadSteps };
  if (name === "next_step") fields.action = leadSteps;
  const isEvent = record.kind === "event" || "calendar_event_id" in record;
  const words = (isEvent ? ON_EVENT : ON_TASK).get(record.entity_type);
  if (words) {
    if (record.kind !== "subtask") fields.title = words;
    if (!isEvent) fields.task_title = words;
  }
  if (isRecord(record.auto) && record.auto.kind) fields.body = autoWords(record.auto);
  if (record.auto_kind && isRecord(record.auto_facts)) fields.description = wordsFor(record.auto_kind, record.auto_facts);
  const awaited = ON_TASK.get(record.depends_on_entity_type);
  if (awaited) fields.depends_on_title = awaited;
  return fields;
}

/** The same answer with `change(title, words)` applied to every such title; untouched parts are the same objects. */
function mapSteps(value, change, name = null) {
  if (!isRecord(value)) return value;
  if (Array.isArray(value)) {
    const out = value.map((v) => mapSteps(v, change, name));
    return out.some((v, i) => v !== value[i]) ? out : value;
  }
  const fields = ownTitles(value, name);
  let out = value;
  for (const [key, was] of Object.entries(value)) {
    const now = Object.hasOwn(fields, key) && typeof was === "string" ? change(was, fields[key]) : mapSteps(was, change, key);
    if (now === was) continue;
    if (out === value) out = { ...value };
    out[key] = now;
  }
  return out;
}

function hasStep(body) {
  let found = false;
  mapSteps(body, (title, words) => {
    if (!found && words.read(title)) found = true;
    return title;
  });
  return found;
}

async function languageOf(req) {
  const { rows } = await req.identityDb((client) =>
    client.query(
      "SELECT value #>> '{}' AS language FROM user_preference WHERE user_id = $1 AND section = 'language' AND key = 'code'",
      [req.user.user_id],
    ),
  );
  return rows[0] && rows[0].language === "fr" ? "fr" : "en";
}

function readerSteps(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (!req.identityDb || !req.user || !req.user.user_id || !hasStep(body)) return send(body);
    languageOf(req)
      .then(
        (lang) => mapSteps(body, (title, words) => words.say(title, lang)),
        (err) => {
          logger.warn({ err }, "[reader-steps] the reader's language could not be read; the titles are sent as stored");
          return body;
        },
      )
      .then(send)
      .catch(next);
    return res;
  };
  next();
}

module.exports = { readerSteps, mapSteps, hasStep };
