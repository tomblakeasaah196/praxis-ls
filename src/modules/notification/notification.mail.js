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
const { compose, PREFERENCES_PATH } = require("../../shared/notifications/mail/compose");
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

/** Whose headline is a person's name and whose line is what they wrote: neither is translated. */
const FROM_SOMEBODY = new Set(["comms.message_posted", "client_message.received", "email.thread.created", "email.thread.replied"]);

/**
 * The same alert on a phone, in French: the headline and the first words of its
 * email. The bell translates the stored English by itself (client
 * lib/server-words.ts); a phone shows what it is sent.
 * @returns {{ title: string, body: string|null }}
 */
function pushInFrench({ notification, tz }) {
  const { title, body = null, eventTypeKey, about: said } = notification;
  const about = said || {};
  if (FROM_SOMEBODY.has(eventTypeKey) && about.variant !== "many") {
    // A photo or a voice note has no words of its own; the producer names it in both languages.
    const sent = about.text ? null : (about.facts || []).find(([label, value]) => label[0] === "Sent" && value && value.say);
    return { title, body: sent ? [about.textBy, sent[1].say[1]].filter(Boolean).join(" : ") : body };
  }
  const spec = compose({ alert: notification, lang: "fr", tz });
  return { title: spec.heading, body: (about.text && spec.hero && spec.hero.text) || spec.preheader || null };
}

module.exports = { gather, setting, draw, pushInFrench, companyOf, PREFERENCES_PATH };
