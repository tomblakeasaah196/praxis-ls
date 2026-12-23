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

async function organisationLanguage(client) {
  const found = await guarded(client, async () => {
    const { rows } = await client.query(
      "SELECT default_language FROM corporate_entity ORDER BY is_active DESC, created_at LIMIT 1",
    );
    return known(rows[0] && rows[0].default_language);
  });
  return found || "fr";
}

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

module.exports = { organisationLanguage, personLanguage, known };
