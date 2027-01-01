/**
 * What the signing link and the quotation link both say: the language, the
 * name and its code, the mark, the refusal and its reasons. One copy, so the
 * two pages never say it differently and a visitor downloads it once.
 *
 * NO IMPORTS, NO TYPE ANNOTATIONS, NO EXPRESSIONS: two object literals and an
 * `as const`, read as data by `scripts/gen/gen-site-copy-catalogue.js` and
 * `public-web/scripts/check-i18n.mjs`. The registration is `signing-i18n.ts`.
 */

export const en = {
  langSwitch: "Language",
  /* The paper on the screen, whichever it is. */
  pages: {
    page: "Document, page {{n}} of {{total}}",
    loading: "Preparing the document.",
    failed: "The document cannot be shown here right now. Try again, or download the PDF.",
    more: "The rest of this document is in the PDF.",
  },
  download: "Download PDF",
  name: "Your name",
  nameFirst: "Enter your full name first.",
  role: "Your role (optional)",
  how: "How do you want to sign?",
  sendCode: "Send Me a Code",
  next: "Next",
  codeSent: "We sent a 6-digit code to {{email}}.",
  codeLabel: "Your code",
  digit: "Digit {{n}}",
  resend: "Send a New Code",
  resent: "A new code is on its way.",
  draw: "Sign here",
  clear: "Clear",
  cancel: "Cancel",
  notListed: "You are not an authorised signatory of this company. We have told the person who wrote to you. Reply to their email to be added, then try again.",
  decline: "Decline",
  declineTitle: "Why are you declining?",
  declineNote: "Anything to add? (optional)",
  declineCheck: "To refuse, we check it is you, as for a signature.",
  signedBy: "Signed by {{name}}",
  verify: "Verification code",
  failed: "That did not go through. Try again in a moment.",
  otp: {
    OTP_INVALID: "That code isn’t right. Check the email and try again.",
    OTP_EXPIRED: "That code has expired. Send a new one.",
    OTP_EXHAUSTED: "Too many wrong codes. Send a new one.",
    OTP_NOT_ISSUED: "Ask for a code first.",
    OTP_COOLDOWN: "Too many codes sent. Wait a while, then try again.",
    OTP_REQUIRED: "Enter the code we emailed you first.",
  },
} as const;

export const fr = {
  langSwitch: "Langue",
  pages: {
    page: "Document, page {{n}} sur {{total}}",
    loading: "Préparation du document.",
    failed: "Le document ne peut pas s’afficher ici pour le moment. Réessayez, ou téléchargez le PDF.",
    more: "La suite de ce document est dans le PDF.",
  },
  download: "Télécharger le PDF",
  name: "Votre nom",
  nameFirst: "Saisissez d’abord votre nom complet.",
  role: "Votre fonction (facultatif)",
  how: "Comment voulez-vous signer ?",
  sendCode: "M’envoyer un code",
  next: "Suivant",
  codeSent: "Nous avons envoyé un code à 6 chiffres à {{email}}.",
  codeLabel: "Votre code",
  digit: "Chiffre {{n}}",
  resend: "Renvoyer un code",
  resent: "Un nouveau code est en route.",
  draw: "Signez ici",
  clear: "Effacer",
  cancel: "Annuler",
  notListed: "Vous n’êtes pas un signataire autorisé de cette société. Nous avons prévenu la personne qui vous a écrit. Répondez à son e-mail pour être ajouté, puis réessayez.",
  decline: "Refuser",
  declineTitle: "Pourquoi refusez-vous ?",
  declineNote: "Autre chose à ajouter ? (facultatif)",
  declineCheck: "Pour refuser, nous vérifions que c’est bien vous, comme pour une signature.",
  signedBy: "Signé par {{name}}",
  verify: "Code de vérification",
  failed: "Cela n’a pas abouti. Réessayez dans un instant.",
  otp: {
    OTP_INVALID: "Ce code est incorrect. Vérifiez l’e-mail et réessayez.",
    OTP_EXPIRED: "Ce code a expiré. Demandez-en un nouveau.",
    OTP_EXHAUSTED: "Trop de codes erronés. Demandez-en un nouveau.",
    OTP_NOT_ISSUED: "Demandez d’abord un code.",
    OTP_COOLDOWN: "Trop de codes envoyés. Patientez un moment, puis réessayez.",
    OTP_REQUIRED: "Saisissez d’abord le code reçu par e-mail.",
  },
} as const;
