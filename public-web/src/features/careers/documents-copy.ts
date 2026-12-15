/**
 * The page a candidate opens from a document request (14760), as data.
 *
 * Its own file, out of `careers-copy.ts`, for the reason that file gives: a
 * subtree only one route renders should not ride in a chunk every careers
 * visitor downloads. Mounted at `site.candidateDocs` by
 * `documents-i18n.ts`, and read as DATA by `check-i18n.mjs` and the site-copy
 * catalogue, so: object literals only, no imports.
 */
export const en = {
  title: "Send your documents",
  hello: "Hello {{name}},",
  introRole: "to move your application for {{role}} forward, please send us the documents below.",
  intro: "to move your application forward, please send us the documents below.",
  due: "Please send them by {{date}}.",
  formats: "PDF, Word, PNG or JPG, up to 8 MB each. A clear phone photo is fine.",
  choose: "Choose a file",
  send: "Send",
  sending: "Sending, {{percent}}%",
  received: "Received",
  replace: "Send a new version",
  allDone: "Thank you. We have everything we asked for.",
  allDoneNote: "The team has been told. You can close this page.",
  gone: "This link is no longer active.",
  goneNote: "It may have expired, or everything was already received. Please contact the person who sent it.",
  test: "This is a test request. Files sent here go to the test workspace.",
  // An employee's own papers link (15280): the same page for a member of staff.
  staffIntroEmployer: "{{employer}} needs the documents below for your staff file.",
  staffIntro: "HR needs the documents below for your staff file.",
  sentBack: "Please send it again. {{reason}}",
  staffAllDone: "Thank you. HR has everything it asked for.",
  staffAllDoneNote: "HR will check your documents. You can close this page.",
  staffGoneNote: "It may have expired, or everything was already received. Please ask HR for a new link.",
};

export const fr = {
  title: "Envoyez vos documents",
  hello: "Bonjour {{name}},",
  introRole: "pour faire avancer votre candidature au poste de {{role}}, merci de nous transmettre les documents ci-dessous.",
  intro: "pour faire avancer votre candidature, merci de nous transmettre les documents ci-dessous.",
  due: "Merci de les envoyer avant le {{date}}.",
  formats: "PDF, Word, PNG ou JPG, 8 Mo maximum par fichier. Une photo nette prise au téléphone convient.",
  choose: "Choisir un fichier",
  send: "Envoyer",
  sending: "Envoi en cours, {{percent}} %",
  received: "Reçu",
  replace: "Envoyer une nouvelle version",
  allDone: "Merci. Nous avons tout ce que nous avions demandé.",
  allDoneNote: "L’équipe a été prévenue. Vous pouvez fermer cette page.",
  gone: "Ce lien n’est plus actif.",
  goneNote: "Il a peut-être expiré, ou tout a déjà été reçu. Merci de contacter la personne qui vous l’a envoyé.",
  test: "Ceci est une demande de test. Les fichiers envoyés ici vont dans l’espace de test.",
  staffIntroEmployer: "{{employer}} a besoin des documents ci-dessous pour votre dossier du personnel.",
  staffIntro: "Les ressources humaines ont besoin des documents ci-dessous pour votre dossier du personnel.",
  sentBack: "Merci de le renvoyer. {{reason}}",
  staffAllDone: "Merci. Les ressources humaines ont tout ce qu’elles ont demandé.",
  staffAllDoneNote: "Les ressources humaines vont vérifier vos documents. Vous pouvez fermer cette page.",
  staffGoneNote: "Il a peut-être expiré, ou tout a déjà été reçu. Merci de demander un nouveau lien aux ressources humaines.",
};
