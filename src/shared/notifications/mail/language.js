/**
 * The language of a mail when its reader has not picked one: the company's own
 * default (`corporate_entity.default_language`), else French, the product's
 * default for a new organisation.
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

module.exports = { organisationLanguage, known };
