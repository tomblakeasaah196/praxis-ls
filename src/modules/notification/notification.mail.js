/**
 * The email of an alert: what it needs, and what it becomes for one reader.
 *
 * TWO HALVES, because they run in two places:
 *
 *   gather()  beside the producer, on ITS connection, where the change being
 *             announced is already visible. The record is read once for the whole
 *             fan-out and travels as plain JSON with the queued delivery, so a
 *             mail cannot describe a later version of the thing than the bell did.
 *   draw()    at delivery, once per reader, because each has their own language.
 *
 * NEITHER THROWS. A record nobody can read is a mail without its facts, never a
 * mail not sent.
 */
"use strict";

const { logger } = require("../../config/logger");
const { systemMailHtml, systemMailText } = require("../../services/mail-layout");
const { mailBrand, contextOrigin, PRODUCT } = require("../../services/mail-brand");
const { organisationLanguage } = require("../../shared/notifications/mail/language");
const { compose, bell, PREFERENCES_PATH } = require("../../shared/notifications/mail/compose");
const { WORDS } = require("../../shared/notifications/mail/words");
const records = require("../../shared/notifications/mail/records");
const { guarded } = require("../../shared/notifications/record-label");
const { timezoneOf } = require("../dashboard/workspace/workspace.time");

/** A name to print: never an address, and never an id. */
const nameOf = (v) => (v && !String(v).includes("@") ? String(v).trim() : "");

/**
 * What the alert's email will need from the database.
 * @param {object} client  the producer's connection
 * @param {{ entityRef?: string|null, about?: object|null }} alert
 * @returns {Promise<{ about: object, record: object|null }>}
 */
async function gather(client, { entityRef = null, about = null }) {
  const said = { ...(about || {}) };
  let record = null;
  try {
    record = await records.read(client, said.ref || entityRef);
    if (said.actorUserId && !said.actor) {
      const repo = require("./notification.repo");
      const names = typeof repo.namesOf === "function"
        ? await guarded(client, () => repo.namesOf(client, [said.actorUserId]))
        : null;
      said.actor = nameOf(names && names[0]);
    }
  } catch (err) {
    logger.warn({ err, entity_ref: entityRef }, "[notify] the alert email goes without its facts"); // taxonomy: degraded-optional
  }
  delete said.actorUserId;
  delete said.ref;
  return { about: said, record };
}

/**
 * What the row, the pop-up and the phone say in French (WSP-03), or nulls when
 * there are no French words and the reader keeps the English.
 *
 * From the words the email uses. A producer whose two lines are somebody's own
 * words (a message, a mail) or that words them itself gives them as `fr`, whole
 * or one of the two.
 *
 * Never throws: an alert that goes out in English is an alert; one that does not
 * go out is not.
 *
 * @param {object} client  the producer's connection
 * @param {object} alert   `{ eventTypeKey, title, body, entityRef }`
 * @param {{ fr?: { title?: string, body?: string|null }|null, facts: () => Promise<{ about: object, record: object|null }> }} from
 */
async function inFrench(client, alert, { fr = null, facts }) {
  const own = fr || {};
  if (own.title && own.body !== undefined) return { titleFr: own.title, bodyFr: own.body };
  let said = null;
  if (WORDS[alert.eventTypeKey]) {
    try {
      const tz = await guarded(client, () => timezoneOf(client));
      said = bell({ alert: { ...alert, ...(await facts()) }, lang: "fr", tz: tz || undefined });
    } catch (err) {
      logger.warn({ err, alert: alert.eventTypeKey }, "[notify] the alert is kept in English only"); // taxonomy: degraded-optional
    }
  }
  const titleFr = own.title || (said && said.title) || null;
  if (!titleFr) return { titleFr: null, bodyFr: null };
  return { titleFr, bodyFr: own.body !== undefined ? own.body : (said && said.body) || null };
}

/** What every mail of one delivery shares: whose it is, where it opens, which clock. */
async function setting(client) {
  const origin = await contextOrigin();
  const [brand, tz, language] = [
    await mailBrand(client, { origin }),
    await timezoneOf(client).catch(() => undefined),
    await organisationLanguage(client),
  ];
  return { origin, brand, tz, language };
}

/** The company, when it has a name of its own. */
const companyOf = (brand) => (brand && brand.name && brand.name !== PRODUCT.name ? brand.name : "");

/**
 * One reader's mail.
 * @returns {{ subject: string, html: string, text: string, language: "en"|"fr" }}
 */
function draw({ notification, person, why, on }) {
  const spec = compose({
    alert: notification,
    // The language this person picked in the app, else the company's.
    lang: (person && person.language) || on.language,
    tz: on.tz,
    origin: on.origin,
    company: companyOf(on.brand),
    why,
  });
  return {
    subject: spec.subject,
    html: systemMailHtml({ brand: on.brand, ...spec }),
    text: systemMailText(spec),
    language: spec.lang,
  };
}

module.exports = { gather, inFrench, setting, draw, companyOf, PREFERENCES_PATH };
