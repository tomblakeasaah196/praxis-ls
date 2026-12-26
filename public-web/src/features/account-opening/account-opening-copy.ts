/**
 * The Account Opening Form's copy (`site.accountOpening.*`, 15620): English,
 * French, and German.
 *
 * ── GERMAN ────────────────────────────────────────────────────────────────
 *
 * The website speaks English and French; this one form also speaks German,
 * because the owner's German company (Smart LS UG) opens accounts with it
 * (owner, 18/12/2026). German is not a site language, so it is not a third
 * tree: it is the `de` subtree, the same in both trees, exactly as the
 * Impressum carries its German labels (`legal-copy.ts`). The page reads
 * `site.accountOpening.de.*` when the applicant chooses Deutsch, and a tenant
 * can still reword it from the copy editor. Every German key is PROSE in
 * `scripts/gen/site-copy-case.js`: it is written in German's own capitalisation
 * and must not be put through English Title Case.
 *
 * ── THE TWO RULES THIS FILE MUST KEEP ─────────────────────────────────────
 *
 *   1. NO IMPORTS, NO TYPE ANNOTATIONS, NO EXPRESSIONS: two object literals and
 *      an `as const`. `scripts/gen/gen-site-copy-catalogue.js` and
 *      `public-web/scripts/check-i18n.mjs` read this file as data; the
 *      registration is in `account-opening-i18n.ts` next door.
 *   2. French typography (doc/BRAND_GLOSSARY_FR_EN.md §5): a narrow no-break
 *      space before `: ; ! ?`, and the typographic apostrophe.
 *
 * What the form's steps say is in `wizard-copy.ts`, loaded with the form.
 *
 * Generated once from one table so the three languages carry the same keys;
 * edit it by hand from here on.
 */

export const en = {
  title: "Open a Client Account",
  withCompany: "with {{company}}",
  lead: "Tell us about your company once, sign online with a code sent to your email, and we take it from there.",
  promiseSign: "Signed Online",
  promiseSaved: "Saved on This Device",
  printBlank: "Print the Blank Form",
  printHint: "Prefer paper? Print the form, sign it and send it back to us with your documents.",
  langSwitch: "Language",
  unavailable: "This form is not available.",
  unavailableHint: "The link may have changed. Please ask your contact for a new one.",
  chooseTitle: "Open a Client Account",
  chooseLead: "Which of our companies would you like to work with?",
  noForms: "Account opening online is not available yet. Please contact us.",
  failed: "Something went wrong. Please try again.",
  done: {
    title: "Thank You",
    body: "Your application {{ref}} is signed and with our team. A copy is on its way to your email.",
    follow: "Follow My Application",
    download: "Download My Signed Copy",
  },
  status: {
    title: "Your Application",
    reference: "Reference",
    AWAITING_SIGNATURE: "Not Signed Yet",
    SUBMITTED: "In Review",
    RETURNED: "Needs a Correction",
    APPROVED: "Approved",
    REJECTED: "Declined",
    started: "Started",
    signed: "Signed",
    review: "In Review",
    decision: "Decision",
    with: "Application to open a client account with {{company}}",
    awaitingBody: "Your answers are saved. Finish the form and sign it to send it to us.",
    submittedBody: "We review every application and will email you as soon as it is decided.",
    returnedTitle: "What to Correct",
    returnedBody: "Your answers are kept. Correct what is asked, then sign again with a new code.",
    approvedBody: "Your account is open. Check your email to set your password for our client portal.",
    rejectedBody: "Thank you for your interest. If you have any question, please contact us.",
    correct: "Correct My Application",
    finish: "Finish My Application",
    portal: "Open the Client Portal",
    gone: "This link is no longer active.",
    goneHint: "Please ask your contact for a new one.",
    keepPrivate: "This page is personal to your application. Please do not share its link.",
  },
  cta: "Open an Account",
  ctaHint: "New client? Open your account online.",
  /* German, the same in both trees: see the header. */
  de: {
    title: "Kundenkonto eröffnen",
    withCompany: "bei {{company}}",
    lead: "Stellen Sie Ihr Unternehmen einmal vor, unterschreiben Sie online mit einem Code per E-Mail, und wir kümmern uns um den Rest.",
    promiseSign: "Online unterschrieben",
    promiseSaved: "Auf diesem Gerät gespeichert",
    printBlank: "Leeres Formular drucken",
    printHint: "Lieber auf Papier? Drucken Sie das Formular aus, unterschreiben Sie es und senden Sie es uns mit Ihren Unterlagen zurück.",
    langSwitch: "Sprache",
    unavailable: "Dieses Formular ist nicht verfügbar.",
    unavailableHint: "Der Link hat sich möglicherweise geändert. Bitte fragen Sie Ihren Ansprechpartner nach einem neuen.",
    chooseTitle: "Kundenkonto eröffnen",
    chooseLead: "Mit welchem unserer Unternehmen möchten Sie zusammenarbeiten?",
    noForms: "Die Online-Kontoeröffnung ist noch nicht verfügbar. Bitte kontaktieren Sie uns.",
    failed: "Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.",
    done: {
      title: "Vielen Dank",
      body: "Ihr Antrag {{ref}} ist unterschrieben und liegt unserem Team vor. Eine Kopie ist per E-Mail unterwegs.",
      follow: "Meinen Antrag verfolgen",
      download: "Unterschriebene Kopie herunterladen",
    },
    status: {
      title: "Ihr Antrag",
      reference: "Referenz",
      AWAITING_SIGNATURE: "Noch nicht unterschrieben",
      SUBMITTED: "In Prüfung",
      RETURNED: "Korrektur erforderlich",
      APPROVED: "Angenommen",
      REJECTED: "Abgelehnt",
      started: "Begonnen",
      signed: "Unterschrieben",
      review: "In Prüfung",
      decision: "Entscheidung",
      with: "Antrag auf ein Kundenkonto bei {{company}}",
      awaitingBody: "Ihre Angaben sind gespeichert. Füllen Sie das Formular fertig aus und unterschreiben Sie es, um es uns zu senden.",
      submittedBody: "Wir prüfen jeden Antrag und melden uns per E-Mail, sobald er entschieden ist.",
      returnedTitle: "Was zu korrigieren ist",
      returnedBody: "Ihre Angaben bleiben erhalten. Korrigieren Sie das Genannte und unterschreiben Sie erneut mit einem neuen Code.",
      approvedBody: "Ihr Konto ist eröffnet. Prüfen Sie Ihre E-Mails, um Ihr Passwort für unser Kundenportal festzulegen.",
      rejectedBody: "Vielen Dank für Ihr Interesse. Bei Fragen kontaktieren Sie uns gerne.",
      correct: "Antrag korrigieren",
      finish: "Antrag fertigstellen",
      portal: "Kundenportal öffnen",
      gone: "Dieser Link ist nicht mehr aktiv.",
      goneHint: "Bitte fragen Sie Ihren Ansprechpartner nach einem neuen.",
      keepPrivate: "Diese Seite gehört zu Ihrem Antrag. Bitte geben Sie den Link nicht weiter.",
    },
    cta: "Konto eröffnen",
    ctaHint: "Neukunde? Eröffnen Sie Ihr Konto online.",
  },
} as const;

export const fr = {
  title: "Ouvrir un Compte Client",
  withCompany: "chez {{company}}",
  lead: "Présentez votre société une seule fois, signez en ligne avec un code envoyé par e-mail, et nous nous occupons du reste.",
  promiseSign: "Signé en Ligne",
  promiseSaved: "Enregistré sur Cet Appareil",
  printBlank: "Imprimer le Formulaire Vierge",
  printHint: "Vous préférez le papier ? Imprimez le formulaire, signez-le et renvoyez-le-nous avec vos pièces.",
  langSwitch: "Langue",
  unavailable: "Ce formulaire n’est pas disponible.",
  unavailableHint: "Le lien a peut-être changé. Merci de demander un nouveau lien à votre contact.",
  chooseTitle: "Ouvrir un Compte Client",
  chooseLead: "Avec laquelle de nos sociétés souhaitez-vous travailler ?",
  noForms: "L’ouverture de compte en ligne n’est pas encore disponible. Merci de nous contacter.",
  failed: "Une erreur est survenue. Merci de réessayer.",
  done: {
    title: "Merci",
    body: "Votre demande {{ref}} est signée et entre les mains de notre équipe. Une copie vous est envoyée par e-mail.",
    follow: "Suivre Ma Demande",
    download: "Télécharger Ma Copie Signée",
  },
  status: {
    title: "Votre Demande",
    reference: "Référence",
    AWAITING_SIGNATURE: "Pas Encore Signée",
    SUBMITTED: "En Cours d’Examen",
    RETURNED: "À Corriger",
    APPROVED: "Acceptée",
    REJECTED: "Refusée",
    started: "Commencée",
    signed: "Signée",
    review: "En Examen",
    decision: "Décision",
    with: "Demande d’ouverture de compte client chez {{company}}",
    awaitingBody: "Vos réponses sont enregistrées. Terminez le formulaire et signez-le pour nous l’envoyer.",
    submittedBody: "Nous examinons chaque demande et vous écrirons dès qu’elle sera décidée.",
    returnedTitle: "À Corriger",
    returnedBody: "Vos réponses sont conservées. Corrigez ce qui est demandé, puis signez à nouveau avec un nouveau code.",
    approvedBody: "Votre compte est ouvert. Consultez vos e-mails pour définir votre mot de passe sur notre portail client.",
    rejectedBody: "Merci de votre intérêt. Pour toute question, n’hésitez pas à nous contacter.",
    correct: "Corriger Ma Demande",
    finish: "Terminer Ma Demande",
    portal: "Ouvrir le Portail Client",
    gone: "Ce lien n’est plus actif.",
    goneHint: "Merci de demander un nouveau lien à votre contact.",
    keepPrivate: "Cette page est propre à votre demande. Merci de ne pas partager son lien.",
  },
  cta: "Ouvrir un Compte",
  ctaHint: "Nouveau client ? Ouvrez votre compte en ligne.",
  /* German, the same in both trees: see the header. */
  de: {
    title: "Kundenkonto eröffnen",
    withCompany: "bei {{company}}",
    lead: "Stellen Sie Ihr Unternehmen einmal vor, unterschreiben Sie online mit einem Code per E-Mail, und wir kümmern uns um den Rest.",
    promiseSign: "Online unterschrieben",
    promiseSaved: "Auf diesem Gerät gespeichert",
    printBlank: "Leeres Formular drucken",
    printHint: "Lieber auf Papier? Drucken Sie das Formular aus, unterschreiben Sie es und senden Sie es uns mit Ihren Unterlagen zurück.",
    langSwitch: "Sprache",
    unavailable: "Dieses Formular ist nicht verfügbar.",
    unavailableHint: "Der Link hat sich möglicherweise geändert. Bitte fragen Sie Ihren Ansprechpartner nach einem neuen.",
    chooseTitle: "Kundenkonto eröffnen",
    chooseLead: "Mit welchem unserer Unternehmen möchten Sie zusammenarbeiten?",
    noForms: "Die Online-Kontoeröffnung ist noch nicht verfügbar. Bitte kontaktieren Sie uns.",
    failed: "Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.",
    done: {
      title: "Vielen Dank",
      body: "Ihr Antrag {{ref}} ist unterschrieben und liegt unserem Team vor. Eine Kopie ist per E-Mail unterwegs.",
      follow: "Meinen Antrag verfolgen",
      download: "Unterschriebene Kopie herunterladen",
    },
    status: {
      title: "Ihr Antrag",
      reference: "Referenz",
      AWAITING_SIGNATURE: "Noch nicht unterschrieben",
      SUBMITTED: "In Prüfung",
      RETURNED: "Korrektur erforderlich",
      APPROVED: "Angenommen",
      REJECTED: "Abgelehnt",
      started: "Begonnen",
      signed: "Unterschrieben",
      review: "In Prüfung",
      decision: "Entscheidung",
      with: "Antrag auf ein Kundenkonto bei {{company}}",
      awaitingBody: "Ihre Angaben sind gespeichert. Füllen Sie das Formular fertig aus und unterschreiben Sie es, um es uns zu senden.",
      submittedBody: "Wir prüfen jeden Antrag und melden uns per E-Mail, sobald er entschieden ist.",
      returnedTitle: "Was zu korrigieren ist",
      returnedBody: "Ihre Angaben bleiben erhalten. Korrigieren Sie das Genannte und unterschreiben Sie erneut mit einem neuen Code.",
      approvedBody: "Ihr Konto ist eröffnet. Prüfen Sie Ihre E-Mails, um Ihr Passwort für unser Kundenportal festzulegen.",
      rejectedBody: "Vielen Dank für Ihr Interesse. Bei Fragen kontaktieren Sie uns gerne.",
      correct: "Antrag korrigieren",
      finish: "Antrag fertigstellen",
      portal: "Kundenportal öffnen",
      gone: "Dieser Link ist nicht mehr aktiv.",
      goneHint: "Bitte fragen Sie Ihren Ansprechpartner nach einem neuen.",
      keepPrivate: "Diese Seite gehört zu Ihrem Antrag. Bitte geben Sie den Link nicht weiter.",
    },
    cta: "Konto eröffnen",
    ctaHint: "Neukunde? Eröffnen Sie Ihr Konto online.",
  },
} as const;
