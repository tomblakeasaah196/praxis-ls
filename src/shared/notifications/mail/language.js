/**
 * The language a mail is written in: the one its reader uses the app in, and
 * when they have not picked one, the company's own default
 * (`corporate_entity.default_language`), else French, the product's default for
 * a new organisation.
 */
"use strict";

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

/** One member of staff's language: the EN/FR switch they pressed, else the company's. */
async function personLanguage(client, userId) {
  const own = userId && await guarded(client, async () => {
    const { rows } = await client.query(
      "SELECT value #>> '{}' AS language FROM user_preference WHERE user_id = $1 AND section = 'language' AND key = 'code'",
      [userId],
    );
    return known(rows[0] && rows[0].language);
  });
  return own || organisationLanguage(client);
}

module.exports = { organisationLanguage, readOrganisationLanguage, personLanguage, known };
