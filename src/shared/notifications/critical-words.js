/**
 * What the watchers read in French when a security-critical event happens.
 *
 * `emit.js` writes those alerts itself, inside the change's own transaction, and
 * words them from the event's key ("permission.changed" → "Permission changed").
 * A key cannot be turned into French, so each critical event has its words here.
 * One without words keeps its English alert, and
 * tests/unit/alerts-in-french.test.js fails until it has them.
 */
"use strict";

const CRITICAL_FR = {
  "document_signature.disowned": "signature de document désavouée",
  "field_visibility.changed": "visibilité d'un champ modifiée",
  "mailbox.access.granted": "accès à une boîte aux lettres accordé",
  "mailbox.access.revoked": "accès à une boîte aux lettres retiré",
  "mailbox.handover": "boîte aux lettres transmise à une autre personne",
  "mail.send_point.bound": "adresse d'envoi des e-mails modifiée",
  "permission.changed": "droits d'accès modifiés",
  "role.changed": "rôle modifié",
};

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * @param {string} key          the event
 * @param {{ ref?: string|null, name?: string|null, by?: string|null }} [facts]  the record's short id, its name where it has one, and who did it
 * @returns {{ title_fr: string|null, body_fr: string|null }}
 */
function criticalFrench(key, { ref = null, name = null, by = null } = {}) {
  const words = CRITICAL_FR[key];
  if (!words) return { title_fr: null, body_fr: null };
  return {
    title_fr: `Changement de sécurité important\u00a0: ${words}`,
    // "Droits d'accès modifiés : Operations Officer, par Awa Ndiaye": the name is
    // the tenant's own word, so no French sentence is built around it.
    body_fr: name
      ? `${capital(words)}\u00a0: ${name}${by ? `, par ${by}` : ""}`
      : `${capital(words)}${by ? ` par ${by}` : ""}${ref ? ` (réf. ${ref})` : ""}`,
  };
}

module.exports = { CRITICAL_FR, criticalFrench };
