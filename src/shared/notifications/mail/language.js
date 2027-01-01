/**
 * The language a mail is written in: the one its reader works in, and when that
 * is not known, the company's own default (`corporate_entity.default_language`),
 * else English: where nothing was chosen, the app speaks English and never
 * French (owner, 31/12/2026).
 *
 * ONE ANSWER for the screen, the phone and the email (EML-07, 31/12/2026).
 * Somebody who used Praxis before it followed the company's language kept their
 * screens in English, and their emails still came in French.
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
    return known(rows[0] && rows[0].default_language) || "en";
  });

/** The same for a mail, which has to be written in one of the two. */
const organisationLanguage = async (client) => (await readOrganisationLanguage(client)) || "en";

/** The switch they pressed, else the language the app was in for them before it followed the company's (migration 15765). */
const saidBy = (rows) => {
  const saved = (key) => known(rows.find((r) => r.key === key)?.value);
  return saved("code") || saved("before");
};

/** Read where the people are: the practice copy keeps nobody's choice. Nothing when it cannot be read. */
const languageRows = async (client, userIds) => (await guarded(client, async () => {
  const at = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, key, value FROM ${at}user_preference
      WHERE user_id = ANY($1::uuid[]) AND section = $2 AND key IN ('code', 'before')`,
    [userIds, "language"],
  );
  return rows;
})) || [];

/** The language this person works in, or null when it is not known. */
const languageOf = async (client, userId) => (userId ? saidBy(await languageRows(client, [userId])) : null);

/** The same for many people at once, for whoever it is known of. @returns {Promise<Map<string, "en"|"fr">>} */
async function languagesOf(client, userIds) {
  const rows = userIds && userIds.length ? await languageRows(client, userIds) : [];
  const found = [...new Set(rows.map((r) => r.user_id))].map((id) => [id, saidBy(rows.filter((r) => r.user_id === id))]);
  return new Map(found.filter(([, lang]) => lang));
}

/** What to write to one member of staff in: the language they work in, else the company's. */
async function personLanguage(client, userId) {
  return (await languageOf(client, userId)) || organisationLanguage(client);
}

/**
 * The language the app is in for them, for words read beside the screen rather
 * than in a mail: a bell, a message in Chat. The same answer the screen starts
 * with (preference.service.js, getLanguage). English when nothing can be read.
 */
async function appLanguage(client, userId) {
  return (await languageOf(client, userId)) || (await readOrganisationLanguage(client)) || "en";
}

module.exports = { organisationLanguage, readOrganisationLanguage, languagesOf, languageOf, personLanguage, appLanguage, known };
