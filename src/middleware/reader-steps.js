/**
 * Says a lead's automatic next step in the reader's language as an answer
 * leaves (LED-10). The sentences are in sales/lead/lead.step-words.js.
 *
 * WHY HERE. A next step is one task row, and it shows on the lead's list, its
 * record and step window, and on every My Workspace screen that lists a task.
 * Each of those reads is its own query; saying it in each is the copy somebody
 * forgets. The two routers that answer with a next step mount this once.
 *
 * WHOSE LANGUAGE. The one saved on the reader's account when they press EN/FR
 * (client lib/language-sync.ts), read from the identity schema, where it is
 * kept for both environments. Nobody who never chose has a French screen, so
 * they read English: not the company's default, which is for emails.
 *
 * It costs nothing where there is nothing to say: the language is looked up
 * only for an answer that carries an automatic step. When that lookup fails the
 * answer goes out as it was stored.
 */
"use strict";
const words = require("../modules/sales/lead/lead.step-words");
const { logger } = require("../config/logger");

const isRecord = (v) => v !== null && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v);

/**
 * The titles of one record that are a lead's next step:
 *   next_step_action   the leads list
 *   action             of a `next_step`, on the lead's record
 *   title, task_title  of a task filed on a lead (a subtask's and an event's
 *                      own title is always somebody's)
 *   depends_on_title   of a task waiting for one that is
 */
function stepFields(record, name) {
  const fields = ["next_step_action"];
  if (name === "next_step") fields.push("action");
  if (record.entity_type === "lead") {
    fields.push("task_title");
    if (record.kind !== "subtask" && record.kind !== "event") fields.push("title");
  }
  if (record.depends_on_entity_type === "lead") fields.push("depends_on_title");
  return fields;
}

/** The same answer with `change` applied to every next step in it; untouched parts are the same objects. */
function mapSteps(value, change, name = null) {
  if (!isRecord(value)) return value;
  if (Array.isArray(value)) {
    const out = value.map((v) => mapSteps(v, change, name));
    return out.some((v, i) => v !== value[i]) ? out : value;
  }
  const fields = stepFields(value, name);
  let out = value;
  for (const [key, was] of Object.entries(value)) {
    const now = fields.includes(key) && typeof was === "string" ? change(was) : mapSteps(was, change, key);
    if (now === was) continue;
    if (out === value) out = { ...value };
    out[key] = now;
  }
  return out;
}

function hasStep(body) {
  let found = false;
  mapSteps(body, (title) => {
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
        (lang) => mapSteps(body, (title) => words.say(title, lang)),
        (err) => {
          logger.warn({ err }, "[reader-steps] the reader's language could not be read; the step is sent as stored");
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
