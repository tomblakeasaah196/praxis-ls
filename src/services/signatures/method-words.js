/**
 * How a signature was proved, in plain words. Never "AES_OTP": a court should
 * not need a glossary. Read by the seal on a document (seal-view.js) and by the
 * certificate about it (certificate-document.js).
 */
"use strict";

const METHOD_WORDS = {
  SES: { fr: "Signé depuis une session authentifiée", en: "Signed from an authenticated session" },
  AES_OTP: { fr: "Vérifié par code e-mail", en: "Verified by email code" },
  AES_PASSKEY: { fr: "Vérifié par passkey", en: "Verified by passkey" },
  AES_PASSKEY_WINDOW: { fr: "Vérifié par passkey, dans une fenêtre de signature de 5 minutes", en: "Verified by passkey, within a 5-minute signing window" },
  AES_OTP_WINDOW: { fr: "Vérifié par code e-mail, dans une fenêtre de signature de 5 minutes", en: "Verified by email code, within a 5-minute signing window" },
  AES_PASSWORD: { fr: "Vérifié par mot de passe", en: "Verified by password" },
  AES_PASSWORD_WINDOW: { fr: "Vérifié par mot de passe, dans une fenêtre de signature de 5 minutes", en: "Verified by password, within a 5-minute signing window" },
  WET: { fr: "Signé à la main et rapproché", en: "Signed by hand and reconciled" },
};

module.exports = { METHOD_WORDS };
