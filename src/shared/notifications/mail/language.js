/**
 * The language a mail is written in: the one its reader uses the app in, and
 * when they have not picked one, the company's own default
 * (`corporate_entity.default_language`), else French, the product's default for
 * a new organisation.
 */
"use strict";

const { identityPrefix } = require("../../db/identity-schema");
const { guarded } = require("../record-label");

const known = (v) => {
  const lang = String(v ?? "").trim().toLowerCase();
  return lang === "en" || lang === "fr" ? lang : null;
};

/** The company's language, or null when it could not be read: a screen then keeps the one it is in. */
const readOrganisationLanguage = (client) =>
  guarded(client, async () => {
    const { rows } = await client.query(
      "SELECT default_language FROM corporate_entity ORDER BY is_active DESC, created_at LIMIT 1",
    );
    return known(rows[0] && rows[0].default_language) || "fr";
  });

/** The same for a mail, which has to be written in one of the two. */
const organisationLanguage = async (client) => (await readOrganisationLanguage(client)) || "fr";

/** The EN/FR switch this member of staff pressed, or null when they never have. */
async function chosenLanguage(client, userId) {
  return userId && await guarded(client, async () => {
    const { rows } = await client.query(
      "SELECT value #>> '{}' AS language FROM user_preference WHERE user_id = $1 AND section = 'language' AND key = 'code'",
      [userId],
    );
    return known(rows[0] && rows[0].language);
  });
}

/** What to write to one member of staff in: the switch they pressed, else the company's. */
async function personLanguage(client, userId) {
  return (await chosenLanguage(client, userId)) || organisationLanguage(client);
}

/**
 * The language the app is in for them, for words read beside the screen rather
 * than in a mail: a bell, a message in Chat. The same answer the screen starts
 * with (preference.service.js, getLanguage): the switch they pressed, else
 * English for whoever used Praxis before it followed the company's language,
 * else the company's.
 */
async function appLanguage(client, userId) {
  const kept = userId && await guarded(client, async () => {
    const at = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT key, value FROM ${at}user_preference WHERE user_id = $1 AND section = $2`,
      [userId, "language"],
    );
    const saved = (key) => known(rows.find((r) => r.key === key)?.value);
    return saved("code") || saved("before");
  });
  return kept || (await readOrganisationLanguage(client)) || "en";
}

module.exports = { organisationLanguage, readOrganisationLanguage, personLanguage, appLanguage, known };
