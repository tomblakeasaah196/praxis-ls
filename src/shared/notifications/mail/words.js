/**
 * The words of every alert email, in English and in French.
 *
 * The bell and the phone keep the producer's one line. The email says it in full,
 * in the reader's own language, with the record's facts under it and a button to
 * it, so nobody opens the app to learn what the mail was about (owner,
 * 23/12/2026).
 *
 *   head      the headline, and the subject. What happened, and who or what.
 *   lead      one or two sentences: how it came about, and what is expected.
 *   also      a further sentence, when there is something to add.
 *   go        the button. A verb first, naming what it opens.
 *   variants  the same event told differently (to HR rather than the employee;
 *             a request from the website rather than from the portal). A variant
 *             replaces only the keys it names.
 *   private   "say what, hide the details": see records.js. A record that is
 *             private makes its alert private too, whatever is written here.
 *   unit      what `{n}` counts.
 *   list      the title over `items`, when they are not things left to do.
 *   contact   the reader's next step may be to call or write: offer both.
 *
 * Each of head, lead and also is a LIST of pairs `[English, French]`, richest
 * first. The first pair whose every {placeholder} has a value is used, so the
 * last one must need nothing. A third item names a value the pair needs without
 * printing it: `"reason"` for a sentence that introduces the reason quoted below. `values` in compose.js lists what can be named;
 * `{de person}` elides ("de Paul", "d'Ama") and `{e}` agrees with the noun.
 *
 * `tests/unit/alert-mail-words.test.js` fails when an event that notifies people
 * has no words here, when either language is missing, when a list has no last
 * resort, and when a dash gets in.
 */
"use strict";

const OPEN = ["Open in Praxis", "Ouvrir dans Praxis"];

const WORDS = {
  /* ── approvals: somebody is waiting on the reader ───────────────────────── */
  "approval.pending": {
    head: [["{A} for {person} needs your approval", "{A} pour {person} attend votre accord"], ["{A} needs your approval", "{A} attend votre accord"], ["Something needs your approval", "Un élément attend votre accord"]],
    lead: [["{by} asked for it and is waiting for your decision.", "{by} attend votre décision."], ["It is waiting for your decision.", "Votre décision est attendue."]],
    go: ["Review and Decide", "Examiner et décider"],
  },
  "approval.reminder": {
    head: [["{A} for {person} is still waiting for you", "{A} pour {person} attend toujours votre accord"], ["{A} is still waiting for you", "{A} attend toujours votre accord"], ["An approval is still waiting for you", "Une demande attend toujours votre accord"]],
    lead: [["{by} has been waiting for your decision for a day or more.", "{by} attend votre décision depuis un jour ou plus."], ["It has been waiting for your decision for a day or more.", "Votre décision est attendue depuis un jour ou plus."]],
    go: ["Review and Decide", "Examiner et décider"],
    variants: {
      many: {
        head: [["{n} are still waiting for you", "{n} attendent toujours votre accord"], ["Approvals are still waiting for you", "Des demandes attendent toujours votre accord"]],
        lead: [["Each has been waiting for a day or more.", "Chacune attend depuis un jour ou plus."]],
        go: ["Open Approvals", "Ouvrir les approbations"],
        unit: [["approval", "approvals"], ["demande", "demandes"]],
      },
    },
  },
  "approval.overdue": {
    head: [["{A} has waited over two days", "{A} attend depuis plus de deux jours"], ["An approval has waited over two days", "Une demande attend depuis plus de deux jours"]],
    lead: [["The decision is with: {holder}.", "La décision revient à\u00a0: {holder}."], ["Nobody has decided on it yet.", "Personne n'a encore décidé."]],
    go: ["See Who Has It", "Voir qui doit décider"],
    variants: {
      many: {
        head: [["{n} have waited over two days", "{n} attendent depuis plus de deux jours"], ["Approvals have waited over two days", "Des demandes attendent depuis plus de deux jours"]],
        lead: [["Open the list to see who each one is waiting for.", "Ouvrez la liste pour voir qui doit décider de chacune."]],
        go: ["Open Approvals", "Ouvrir les approbations"],
        unit: [["approval", "approvals"], ["demande", "demandes"]],
      },
    },
  },
  // The bell only (`inAppOnly`): each step is quiet, the final decision is not.
  "approval.step": {
    head: [["A step of your {noun} is done", "Une étape de votre {noun} est franchie"], ["Approval step done", "Une étape de l'approbation est franchie"]],
    lead: [["The decision is now with: {holder}.", "La décision revient maintenant à\u00a0: {holder}."], ["The next step is open.", "L'étape suivante est ouverte."]],
  },
  "approval.approved": {
    head: [["Your {noun} is approved", "Votre {noun} est approuvé{e}"], ["Your request is approved", "Votre demande est approuvée"]],
    lead: [["{actor} approved it.", "Décision {de actor}."], ["You can go on with it.", "Vous pouvez poursuivre."]],
  },
  "approval.rejected": {
    head: [["Your {noun} was not approved", "Votre {noun} n'est pas approuvé{e}"], ["Your request was not approved", "Votre demande n'est pas approuvée"]],
    lead: [["{actor} decided, and gave this reason.", "{actor} a décidé et en donne la raison.", "reason"], ["{actor} decided. Open it to read why.", "Décision {de actor}. Ouvrez la demande pour en lire la raison."], ["Open it to read why.", "Ouvrez la demande pour en lire la raison."]],
    // A costing, a quotation, an invoice: the record is theirs again, as a draft.
    variants: { again: { also: [["Correct it and submit it again.", "À corriger, puis à soumettre de nouveau."]] } },
  },
  "costing.nudged": {
    head: [["A costing is waiting for your approval", "Un chiffrage attend votre accord"]],
    lead: [["{actor} is asking for your decision. No payment request on this file can be paid until it is approved.", "{actor} vous relance. Aucune demande de décaissement de ce dossier ne peut être payée avant votre accord."], ["No payment request on this file can be paid until it is approved.", "Aucune demande de décaissement de ce dossier ne peut être payée avant votre accord."]],
    go: ["Review the Costing", "Examiner le chiffrage"],
    variants: {
      VALIDATION: { head: [["A costing is waiting for your validation", "Un chiffrage attend votre validation"]] },
    },
  },

  /* ── client activity ────────────────────────────────────────────────────── */
  "quote_request.created": {
    contact: true,
    head: [["{client} asks for a quote", "{client} demande un devis"], ["A new quote request", "Une nouvelle demande de devis"]],
    lead: [["It came in on {at}.", "Demande reçue le {at}."], ["It is waiting for an answer.", "Elle attend une réponse."]],
    go: ["Open the Request", "Ouvrir la demande"],
    variants: {
      WEBSITE: { lead: [["It came from your website on {at}. The sooner you answer, the better your chance of winning it.", "La demande vient de votre site web, le {at}. Plus vite vous répondez, plus vous avez de chances de l'emporter."], ["It came from your website.", "La demande vient de votre site web."]] },
      PORTAL: { lead: [["It came from the client portal on {at}.", "La demande vient du portail client, le {at}."], ["It came from the client portal.", "La demande vient du portail client."]] },
    },
  },
  "client_request.submitted": {
    contact: true,
    head: [["{client} sent you a document", "{client} vous envoie un document"], ["A client sent you a document", "Un client vous envoie un document"]],
    lead: [["{by} sent it from the client portal. Check it, then accept it or send it back.", "Envoyé par {by} depuis le portail client. Vérifiez-le, puis acceptez-le ou renvoyez-le."], ["Check it, then accept it or send it back.", "Vérifiez-le, puis acceptez-le ou renvoyez-le."]],
    go: ["Review the Document", "Vérifier le document"],
    variants: {
      INFO: {
        head: [["{client} answered your question", "{client} répond à votre question"], ["A client answered your question", "Un client répond à votre question"]],
        lead: [["{by} answered from the client portal.", "Réponse {de by} depuis le portail client."], ["The answer came from the client portal.", "La réponse vient du portail client."]],
        go: ["Read the Answer", "Lire la réponse"],
      },
    },
  },
  "client_message.received": {
    head: [["{by} wrote to you", "{by} vous a écrit"], ["{client} wrote to you", "{client} vous a écrit"], ["A client wrote to you", "Un client vous a écrit"]],
    lead: [["{client}, in the client portal.", "{client}, dans le portail client."], ["In the client portal.", "Dans le portail client."]],
    go: ["Answer in the Chat", "Répondre dans la discussion"],
  },
  "q_ticket.raised": {
    head: [["{client} has a question: {title}", "{client} pose une question\u00a0: {title}"], ["A client has a question", "Un client pose une question"]],
    lead: [["It came from the client portal. They see your answer there.", "Elle vient du portail client. Le client y verra votre réponse."]],
    go: ["Read and Answer", "Lire et répondre"],
    variants: {
      // Asked by phone or in person: a colleague put it on the file for them.
      STAFF: { lead: [["{actor} wrote it on the file for them.", "Notée sur le dossier par {actor}."], ["A colleague wrote it on the file for them.", "Notée sur le dossier par un collègue."]] },
    },
  },
  "q_ticket.replied": {
    head: [["{client} wrote back: {title}", "{client} vous a répondu\u00a0: {title}"], ["A client wrote back on their question", "Un client a répondu au sujet de sa question"]],
    lead: [["It came from the client portal. They see your answer there.", "Le message vient du portail client. Le client y verra votre réponse."]],
    go: ["Read and Answer", "Lire et répondre"],
  },
  "payment_proof.submitted": {
    contact: true,
    head: [["{client} says they paid {amount}", "{client} déclare avoir payé {amount}"], ["{client} reported a payment", "{client} signale un paiement"], ["A client reported a payment", "Un client signale un paiement"]],
    lead: [["{by} sent the proof from the client portal. Confirm it once the money is in.", "{by} a envoyé la preuve depuis le portail client. Confirmez-la une fois l'argent reçu."], ["The proof is in the app. Confirm it once the money is in.", "La preuve est dans l'application. Confirmez-la une fois l'argent reçu."]],
    go: ["Check the Payment", "Vérifier le paiement"],
  },
  "quotation.accepted": {
    head: [["{client} accepted your quotation", "{client} accepte votre devis"], ["A quotation was accepted", "Un devis est accepté"]],
    lead: [["Recorded by {actor}. It can be turned into an invoice.", "Accord enregistré par {actor}. Le devis peut devenir une facture."], ["It can be turned into an invoice.", "Le devis peut devenir une facture."]],
    go: ["Open the Quotation", "Ouvrir le devis"],
    variants: {
      PORTAL: { lead: [["{by} signed it in the client portal. It can be turned into an invoice.", "Signé par {by} dans le portail client. Le devis peut devenir une facture."], ["It was signed in the client portal. It can be turned into an invoice.", "Signé dans le portail client. Le devis peut devenir une facture."]] },
      LINK: { lead: [["{by} accepted it from the link we sent. It can be turned into an invoice.", "Accepté par {by} depuis le lien envoyé. Le devis peut devenir une facture."], ["It was accepted from the link we sent. It can be turned into an invoice.", "Accepté depuis le lien envoyé. Le devis peut devenir une facture."]] },
    },
  },
  "quotation.declined_by_client": {
    contact: true,
    head: [["{client} declined your quotation", "{client} refuse votre devis"], ["A client declined your quotation", "Un client refuse votre devis"]],
    lead: [["{by} gave this reason. A call today may still change it.", "{by} en donne la raison. Un appel aujourd'hui peut encore tout changer.", "reason"], ["This is the reason they gave. A call today may still change it.", "Voici la raison donnée. Un appel aujourd'hui peut encore tout changer.", "reason"], ["They gave no reason. A call today may still change it.", "Aucune raison n'est donnée. Un appel aujourd'hui peut encore tout changer."]],
    go: ["Open the Quotation", "Ouvrir le devis"],
  },
  "party_signatory.refused": {
    head: [["{by} could not sign for {client}", "{by} n'a pas pu signer pour {client}"], ["Somebody could not sign for a client", "Quelqu'un n'a pas pu signer pour un client"]],
    lead: [["They are not on the list of people who may sign. If the company agrees, add them in one click; if not, call the client.", "Cette personne n'est pas sur la liste de celles qui peuvent signer. Si la société est d'accord, ajoutez-la en un clic, sinon appelez le client."]],
    go: ["Add This Person", "Ajouter cette personne"],
    variants: {
      nobody: { lead: [["Nobody is listed yet to sign this for them. If the company agrees, add this person in one click; if not, call the client.", "Personne n'est encore inscrit pour signer ce document en leur nom. Si la société est d'accord, ajoutez cette personne en un clic, sinon appelez le client."]] },
    },
  },
  "quotation.viewed": {
    contact: true,
    head: [["{client} opened your quotation", "{client} a ouvert votre devis"], ["Your quotation was opened", "Votre devis a été ouvert"]],
    lead: [["This is the first time they open it. It is a good moment to call.", "C'est la première ouverture. C'est le bon moment pour appeler."]],
    go: ["Open the Quotation", "Ouvrir le devis"],
  },
  "client.account_manager_assigned": {
    head: [["You now look after {client}", "Vous suivez désormais {client}"], ["You now look after a client", "Vous suivez désormais un client"]],
    lead: [["You are their account manager. Their portal messages reach you first.", "Vous êtes responsable de ce compte. Les messages du portail vous parviennent en premier."]],
    go: ["Open the Conversation", "Ouvrir la conversation"],
  },
  "client.also_notify_added": {
    head: [["You will hear about {client}", "Vous recevez aussi les alertes sur {client}"], ["You will hear about a client", "Vous recevez aussi les alertes sur un client"]],
    lead: [["Their messages, documents, payments and quote requests now reach you too.", "Leurs messages, documents, paiements et demandes de devis vous parviennent aussi."]],
    go: ["Open the Client", "Ouvrir la fiche client"],
  },

  // The Account Opening Form (15620, 15750): told to the colleagues a company names on its form.
  "client.application_submitted": {
    contact: true,
    head: [["{client} wants to open an account", "{client} souhaite ouvrir un compte"], ["A new account opening", "Une nouvelle ouverture de compte"]],
    lead: [["{person} signed the application on {at}. It is now with the approver.", "Demande signée par {person} le {at}. La décision revient à l'approbateur."], ["The application is signed and with the approver.", "La demande est signée. La décision revient à l'approbateur."]],
    go: ["Open the Application", "Ouvrir la demande"],
    variants: {
      again: {
        head: [["{client} corrected their application", "{client} a corrigé sa demande"], ["An application was corrected", "Une demande est corrigée"]],
        lead: [["{person} signed it again. It is back with the approver.", "Demande signée à nouveau par {person}. La décision revient à l'approbateur."], ["It is signed again and back with the approver.", "Elle est signée à nouveau. La décision revient à l'approbateur."]],
      },
    },
  },
  "client.application_approved": {
    contact: true,
    head: [["{client} is now a client", "{client} devient client"], ["An account opening is approved", "Une ouverture de compte est approuvée"]],
    lead: [["{actor} approved the application, and the client is told.", "Demande approuvée par {actor}. Le client est prévenu."], ["The application is approved, and the client is told.", "La demande est approuvée. Le client est prévenu."]],
    list: ["Still to collect from the client", "Documents encore à recevoir du client"],
    go: ["Open the Application", "Ouvrir la demande"],
  },
  "client.application_returned": {
    contact: true,
    head: [["{client} has a correction to make", "{client} doit corriger sa demande"], ["An account opening was sent back", "Une ouverture de compte est renvoyée"]],
    lead: [["{actor} sent the application back, and asked for this.", "Demande renvoyée par {actor}, avec ce message.", "reason"], ["The application is back with them to correct.", "La demande est renvoyée pour correction."]],
    go: ["Open the Application", "Ouvrir la demande"],
  },
  "client.application_rejected": {
    head: [["{client}: account opening declined", "{client}\u00a0: ouverture de compte refusée"], ["An account opening is declined", "Une ouverture de compte est refusée"]],
    lead: [["{actor} decided, and gave this reason.", "{actor} a décidé et en donne la raison.", "reason"], ["The applicant is told, without the reason.", "Le demandeur est prévenu, sans la raison."]],
    go: ["Open the Application", "Ouvrir la demande"],
  },
  "client.application_unsigned": {
    contact: true,
    head: [["{client} started an account opening and has not signed", "{client} a commencé une ouverture de compte sans la signer"], ["An account opening is not signed yet", "Une ouverture de compte n'est pas encore signée"]],
    lead: [["We sent {person} a reminder with their link. A call may help them finish.", "{person} a reçu un rappel avec son lien. Un appel peut l'aider à terminer."], ["We sent them a reminder with their link. A call may help them finish.", "Un rappel est parti avec le lien. Un appel peut aider à terminer."]],
    go: ["Open the Application", "Ouvrir la demande"],
  },
  "client.application_undecided": {
    head: [["{client} has waited two days for a decision", "{client} attend une décision depuis deux jours"], ["An account opening has waited two days", "Une ouverture de compte attend depuis deux jours"]],
    lead: [["The application is signed and nobody has decided yet.", "La demande est signée et personne n'a encore décidé."]],
    go: ["Open the Application", "Ouvrir la demande"],
  },

  /* ── sales ──────────────────────────────────────────────────────────────── */
  "lead.created": {
    contact: true,
    head: [["New lead: {client}", "Nouveau prospect\u00a0: {client}"], ["A new lead", "Un nouveau prospect"]],
    lead: [["Added by {actor}. Nobody has contacted them yet.", "Ajouté par {actor}. Personne ne l'a encore contacté."], ["Nobody has contacted them yet.", "Personne ne l'a encore contacté."]],
    go: ["Open the Lead", "Ouvrir le prospect"],
  },
  "lead.converted": {
    head: [["{client} is now a client", "{client} devient client"], ["A lead became a client", "Un prospect devient client"]],
    lead: [["Converted by {actor}.", "Conversion par {actor}."], ["The lead is converted.", "Le prospect est converti."]],
    go: ["Open the Lead", "Ouvrir le prospect"],
  },
  "contact_enquiry.created": {
    contact: true,
    head: [["{person} wrote from your website", "{person} vous écrit depuis votre site web"], ["Somebody wrote from your website", "Un message arrive de votre site web"]],
    lead: [["Received on {at}.", "Message reçu le {at}."], ["It is waiting for an answer.", "Il attend une réponse."]],
    go: ["Open the Enquiry", "Ouvrir la demande"],
  },
  "quote_request.won": {
    head: [["You won {client}", "Demande gagnée\u00a0: {client}"], ["You won a request", "Vous avez gagné une demande"]],
    lead: [["Operations file {file} is open.", "Le dossier {file} est ouvert."], ["The request is marked as won.", "La demande est marquée comme gagnée."]],
    go: ["Open the Request", "Ouvrir la demande"],
    variants: {
      left: {
        lead: [["Operations file {file} is open. There is something left for you to do.", "Le dossier {file} est ouvert. Il vous reste quelque chose à faire."], ["The request is marked as won. There is something left for you to do.", "La demande est marquée comme gagnée. Il vous reste quelque chose à faire."]],
      },
    },
  },

  /* ── operations ─────────────────────────────────────────────────────────── */
  "dossier.created": {
    head: [["A new file is open for {client}", "Nouveau dossier ouvert pour {client}"], ["A new operations file is open", "Un nouveau dossier est ouvert"]],
    lead: [["Opened by {actor}.", "Ouvert par {actor}."], ["It is ready to work on.", "Il est prêt à être traité."]],
    go: ["Open the File", "Ouvrir le dossier"],
    variants: {
      complete: {
        head: [["A file to complete for {client}", "Un dossier à compléter pour {client}"], ["A file to complete", "Un dossier à compléter"]],
        lead: [["It was opened from a won request. These details are still missing.", "Il vient d'une demande gagnée. Ces informations manquent encore."]],
        go: ["Complete the File", "Compléter le dossier"],
      },
    },
  },
  "dossier.closed": {
    head: [["File {file} is completed", "Le dossier {file} est terminé"], ["An operations file is completed", "Un dossier est terminé"]],
    lead: [
      ["{actor} completed it and gave this reason. Nothing more can be changed on it.", "{actor} a terminé ce dossier et en donne la raison. Il ne peut plus être modifié.", "reason"],
      ["{actor} completed it. Nothing more can be changed on it.", "{actor} a terminé ce dossier. Il ne peut plus être modifié."],
      ["Nothing more can be changed on it.", "Il ne peut plus être modifié."],
    ],
    go: ["Open the File", "Ouvrir le dossier"],
    variants: {
      cancelled: {
        head: [["File {file} is cancelled", "Le dossier {file} est annulé"], ["An operations file is cancelled", "Un dossier est annulé"]],
        lead: [
          ["{actor} cancelled it and gave this reason. Nothing more can be changed on it.", "{actor} a annulé ce dossier et en donne la raison. Il ne peut plus être modifié.", "reason"],
          ["{actor} cancelled it. Nothing more can be changed on it.", "{actor} a annulé ce dossier. Il ne peut plus être modifié."],
          ["Nothing more can be changed on it.", "Il ne peut plus être modifié."],
        ],
      },
    },
  },
  "dossier.in_charge": {
    head: [["You are in charge of file {file}", "Le dossier {file} vous est confié"], ["An operations file is now yours", "Un dossier vous est confié"]],
    lead: [
      ["{actor} gave it to you. You will hear when it is late, and when its client writes.", "{actor} vous l'a confié. Ses retards et les messages de son client vous seront signalés."],
      ["You will hear when it is late, and when its client writes.", "Ses retards et les messages de son client vous seront signalés."],
    ],
    go: ["Open the File", "Ouvrir le dossier"],
  },
  // The person in charge is told what to do; everybody else, who is on it.
  "milestone.overdue": {
    head: [["{state} is late on file {file}", "Jalon en retard\u00a0: {state}, dossier {file}"], ["A milestone is late", "Un jalon est en retard"]],
    lead: [
      ["It was due on {on}. Complete it if the work is done, or say what holds it up.", "Il était prévu le {on}. Terminez-le si le travail est fait, ou indiquez ce qui le bloque."],
      ["Complete it if the work is done, or say what holds it up.", "Terminez-le si le travail est fait, ou indiquez ce qui le bloque."],
    ],
    go: ["Open the File", "Ouvrir le dossier"],
    list: ["To look at now", "À regarder maintenant"],
    variants: {
      watching: {
        lead: [
          ["It was due on {on}. {holder} is in charge of the file.", "Il était prévu le {on}. Responsable du dossier\u00a0: {holder}."],
          ["It was due on {on}. Nobody is in charge of the file.", "Il était prévu le {on}. Personne n'est responsable du dossier."],
          ["Nobody is in charge of the file.", "Personne n'est responsable du dossier."],
        ],
      },
      many: {
        head: [["{n} are late", "{n} en retard"], ["Milestones are late", "Des jalons sont en retard"]],
        lead: [["Each one is past the day it was due.", "Chacun a dépassé le jour prévu."]],
        go: ["See the Late Files", "Voir les dossiers en retard"],
        unit: [["milestone", "milestones"], ["jalon", "jalons"]],
      },
    },
  },
  // The shipping line charges for each day after the last free one.
  "milestone.empty_due": {
    head: [
      ["Empty container due back {state}, file {file}", "Conteneur vide à rendre {state}, dossier {file}"],
      ["An empty container is due back", "Un conteneur vide est à rendre"],
    ],
    lead: [
      ["{on} is the last free day. After it, the shipping line charges for each day.", "Le {on} est le dernier jour gratuit. Ensuite, la compagnie maritime facture chaque jour."],
      ["After its last free day, the shipping line charges for each day.", "Après son dernier jour gratuit, la compagnie maritime facture chaque jour."],
    ],
    also: [["If it is already back, complete the stage on the file.", "S'il est déjà rendu, terminez l'étape sur le dossier."]],
    go: ["Open the File", "Ouvrir le dossier"],
    list: ["To bring back", "À rendre"],
    variants: {
      many: {
        head: [["{n} due back", "{n} à rendre"], ["Empty containers are due back", "Des conteneurs vides sont à rendre"]],
        lead: [["After each one's last free day, the shipping line charges for each day.", "Après le dernier jour gratuit de chacun, la compagnie maritime facture chaque jour."]],
        go: ["Open the Files", "Ouvrir les dossiers"],
        unit: [["empty container", "empty containers"], ["conteneur vide", "conteneurs vides"]],
      },
    },
  },
  "milestone.sla_breach_forecast": {
    head: [["File {file} will miss the promised date", "Le dossier {file} ne tiendra pas la date promise"], ["A file will miss the promised date", "Un dossier ne tiendra pas la date promise"]],
    lead: [
      ["It was promised for {on}. With the work that is left, it is now expected on {due}.", "Il était promis pour le {on}. Vu le travail restant, il est maintenant attendu le {due}."],
      ["It was promised for {on}. The work that is left no longer fits before that day.", "Il était promis pour le {on}. Le travail restant ne tient plus avant ce jour."],
      ["The work that is left no longer fits before the date the client was given.", "Le travail restant ne tient plus avant la date donnée au client."],
    ],
    also: [["Tell the client, or agree on another date.", "Prévenez le client, ou convenez d'une autre date."]],
    go: ["Open the File", "Ouvrir le dossier"],
    list: ["To look at now", "À regarder maintenant"],
    variants: {
      watching: { also: [["{holder} is in charge of the file.", "Responsable du dossier\u00a0: {holder}."], ["Nobody is in charge of the file.", "Personne n'est responsable du dossier."]] },
      moved: {
        head: [["The promised date moved on file {file}", "La date promise a changé sur le dossier {file}"], ["A promised date moved", "Une date promise a changé"]],
        lead: [
          ["It was {on} and is now {due}: the work that is left no longer fitted before it.", "Elle passe du {on} au {due}\u00a0: le travail restant ne tenait plus avant."],
          ["The work that is left no longer fitted before it.", "Le travail restant ne tenait plus avant."],
        ],
        also: [["Tell the client about the new date.", "Prévenez le client de la nouvelle date."]],
      },
      many: {
        head: [["{n} will miss the promised date", "Date promise impossible à tenir pour {n}"], ["Files will miss the promised date", "Des dossiers ne tiendront pas la date promise"]],
        lead: [["The work that is left no longer fits before the date the client was given.", "Le travail restant ne tient plus avant la date donnée au client."]],
        also: [["{state}.", "{state}."]],
        go: ["See the Late Files", "Voir les dossiers en retard"],
        unit: [["file", "files"], ["dossier", "dossiers"]],
      },
    },
  },
  /* ── a sea import that costs extra at the port (15873) ─────────────────────── */
  "extra_charges.free_time_ending": {
    head: [["Free time at the port ends on {on} for file {file}", "La franchise au port se termine le {on}, dossier {file}"], ["Free time at the port ends soon", "La franchise au port se termine bientôt"]],
    lead: [
      ["Still in the port: {n}. After that day, each extra day costs {amount} ({state}).", "Encore au port\u00a0: {n}. Après ce jour, chaque jour de plus coûte {amount} ({state})."],
      ["Still in the port: {n}. After that day, the port and the shipping line start to charge.", "Encore au port\u00a0: {n}. Après ce jour, le port et la compagnie maritime commencent à facturer."],
      ["After that day, the port and the shipping line start to charge.", "Après ce jour, le port et la compagnie maritime commencent à facturer."],
    ],
    go: ["See the Extra Charges", "Voir les charges additionnelles"],
    unit: [["container", "containers"], ["conteneur", "conteneurs"]],
    list: ["To take out first", "À sortir en premier"],
    variants: {
      watching: { also: [["{holder} is in charge of the file.", "Responsable du dossier\u00a0: {holder}."], ["Nobody is in charge of the file.", "Personne n'est responsable du dossier."]] },
      many: {
        head: [["Free time at the port ends soon on {n}", "La franchise au port se termine bientôt pour {n}"], ["Free time at the port ends soon", "La franchise au port se termine bientôt"]],
        lead: [["After it, the port and the shipping line charge every extra day.", "Ensuite, le port et la compagnie maritime facturent chaque jour de plus."]],
        go: ["See the Files", "Voir les dossiers"],
        unit: [["file", "files"], ["dossier", "dossiers"]],
      },
    },
  },
  "extra_charges.started": {
    head: [["Extra charges have started on file {file}", "Les charges additionnelles ont commencé, dossier {file}"], ["Extra charges have started", "Des charges additionnelles ont commencé"]],
    lead: [
      ["Free time at the port ended on {on}. Still in the port: {n}. Each extra day now costs {amount} ({state}).", "La franchise au port s'est terminée le {on}. Encore au port\u00a0: {n}. Chaque jour de plus coûte maintenant {amount} ({state})."],
      ["Free time at the port ended on {on}. Still in the port: {n}.", "La franchise au port s'est terminée le {on}. Encore au port\u00a0: {n}."],
      ["Free time at the port has ended.", "La franchise au port est terminée."],
    ],
    go: ["See the Extra Charges", "Voir les charges additionnelles"],
    unit: [["container", "containers"], ["conteneur", "conteneurs"]],
    list: ["To take out first", "À sortir en premier"],
    variants: {
      watching: { also: [["{holder} is in charge of the file.", "Responsable du dossier\u00a0: {holder}."], ["Nobody is in charge of the file.", "Personne n'est responsable du dossier."]] },
      many: {
        head: [["Extra charges are running on {n}", "Des charges additionnelles courent sur {n}"], ["Extra charges are running", "Des charges additionnelles courent"]],
        lead: [["The port and the shipping line charge every extra day.", "Le port et la compagnie maritime facturent chaque jour de plus."]],
        also: [["{state}.", "{state}."]],
        go: ["See the Files", "Voir les dossiers"],
        unit: [["file", "files"], ["dossier", "dossiers"]],
      },
    },
  },
  "delivery_note.created": {
    head: [["{A} was drafted", "{A} est préparé"], ["A delivery note was drafted", "Un bon de livraison est préparé"]],
    lead: [["Drafted by {actor}. It is sent for approval before it goes to the client.", "Préparé par {actor}. Il passe en approbation avant de partir chez le client."], ["It is sent for approval before it goes to the client.", "Il passe en approbation avant de partir chez le client."]],
  },
  "transit_order.created": {
    head: [["{A} was drafted", "{A} est préparé"], ["A transit order was drafted", "Un ordre de transit est préparé"]],
    lead: [["Drafted by {actor}. It is sent for approval before it goes to the client.", "Préparé par {actor}. Il passe en approbation avant de partir chez le client."], ["It is sent for approval before it goes to the client.", "Il passe en approbation avant de partir chez le client."]],
  },
  // To whoever approved it last, and with `team` to whoever works from it (notify-approvals.js, onReopened).
  "transit_order.unlocked": {
    head: [["The transit order you approved for {client} was unlocked", "L'ordre de transit approuvé pour {client} est déverrouillé"], ["A transit order you approved was unlocked", "Un ordre de transit que vous avez approuvé est déverrouillé"]],
    lead: [["{actor} unlocked it so that it can be changed, for the reason below. It will come back for approval.", "{actor} l'a déverrouillé pour qu'il soit modifié, pour la raison ci-dessous. Il repassera en approbation.", "reason"], ["It was opened again to be changed. It will come back for approval.", "Il est de nouveau ouvert pour être modifié. Il repassera en approbation."]],
    go: ["Open the Order", "Ouvrir l'ordre"],
    variants: {
      // Whoever asked for it, sent it or has its file: not the one who approved it (TRO-20).
      team: {
        head: [["The transit order for {client} was unlocked", "L'ordre de transit pour {client} est déverrouillé"], ["A transit order was unlocked", "Un ordre de transit est déverrouillé"]],
        lead: [["{actor} unlocked it so that it can be changed, for the reason below. Wait for it to be approved again before you use it.", "{actor} l'a déverrouillé pour qu'il soit modifié, pour la raison ci-dessous. Attendez sa nouvelle approbation avant de l'utiliser.", "reason"], ["It was opened again to be changed. Wait for it to be approved again before you use it.", "Il est de nouveau ouvert pour être modifié. Attendez sa nouvelle approbation avant de l'utiliser."]],
      },
    },
  },
  "transit_order.signed": {
    contact: true,
    head: [["{client} signed your transit order", "{client} a signé votre ordre de transit"], ["Your transit order is signed", "Votre ordre de transit est signé"]],
    lead: [["Both sides have signed. The customs declaration can be recorded.", "Les deux parties ont signé. La déclaration en douane peut être enregistrée."]],
    go: ["Open the Order", "Ouvrir l'ordre"],
  },
  "transit_order.refused": {
    contact: true,
    head: [["{client} refused to sign your transit order", "{client} refuse de signer votre ordre de transit"], ["A client refused to sign your transit order", "Un client refuse de signer votre ordre de transit"]],
    lead: [["This is the reason they gave. Correct the order: it keeps its number, is approved again, and goes back to them.", "Voici la raison donnée. Corrigez l'ordre\u00a0: il garde son numéro, repasse en approbation, puis repart chez le client.", "reason"], ["They gave no reason. Call them, correct the order, and send it again.", "Aucune raison n'est donnée. Appelez-les, corrigez l'ordre, puis renvoyez-le."]],
    go: ["Correct the Order", "Corriger l'ordre"],
  },
  "delivery_note.unlocked": {
    head: [["The delivery note you approved for {client} was unlocked", "Le bon de livraison approuvé pour {client} est déverrouillé"], ["A delivery note you approved was unlocked", "Un bon de livraison que vous avez approuvé est déverrouillé"]],
    lead: [["{actor} unlocked it so that it can be changed, for the reason below. It will come back for approval.", "{actor} l'a déverrouillé pour qu'il soit modifié, pour la raison ci-dessous. Il repassera en approbation.", "reason"], ["It was opened again to be changed. It will come back for approval.", "Il est de nouveau ouvert pour être modifié. Il repassera en approbation."]],
    go: ["Open the Note", "Ouvrir le bon"],
    variants: {
      // Whoever asked for it, sent it or has its file: not the one who approved it (TRO-20).
      team: {
        head: [["The delivery note for {client} was unlocked", "Le bon de livraison pour {client} est déverrouillé"], ["A delivery note was unlocked", "Un bon de livraison est déverrouillé"]],
        lead: [["{actor} unlocked it so that it can be changed, for the reason below. Wait for it to be approved again before you use it.", "{actor} l'a déverrouillé pour qu'il soit modifié, pour la raison ci-dessous. Attendez sa nouvelle approbation avant de l'utiliser.", "reason"], ["It was opened again to be changed. Wait for it to be approved again before you use it.", "Il est de nouveau ouvert pour être modifié. Attendez sa nouvelle approbation avant de l'utiliser."]],
      },
    },
  },
  "delivery_note.delivered": {
    contact: true,
    head: [["{client} signed your delivery note", "{client} a signé votre bon de livraison"], ["Your delivery note is signed", "Votre bon de livraison est signé"]],
    lead: [["Received by {by}. This is what they wrote.", "Reçu par {by}. Voici ce qui est écrit.", "reason"], ["Received by {by}. The goods are delivered.", "Reçu par {by}. Les marchandises sont livrées."], ["The goods are delivered.", "Les marchandises sont livrées."]],
    go: ["Open the Note", "Ouvrir le bon"],
  },
  "delivery_note.refused": {
    contact: true,
    head: [["{client} refused to sign your delivery note", "{client} refuse de signer votre bon de livraison"], ["A client refused to sign your delivery note", "Un client refuse de signer votre bon de livraison"]],
    lead: [["This is the reason they gave. Correct the note: it keeps its number, is approved again, and goes back to them.", "Voici la raison donnée. Corrigez le bon\u00a0: il garde son numéro, repasse en approbation, puis repart chez le client.", "reason"], ["They gave no reason. Call them, correct the note, and send it again.", "Aucune raison n'est donnée. Appelez-les, corrigez le bon, puis renvoyez-le."]],
    go: ["Correct the Note", "Corriger le bon"],
  },
  "costing_request.requested": {
    head: [["Sales needs a costing for {client}", "Les ventes attendent le chiffrage pour {client}"], ["Sales needs a costing", "Les ventes attendent un chiffrage"]],
    lead: [["{by} needs it by {due}.", "{by} en a besoin avant le {due}."], ["Take it, or give it to the person who will price it.", "Prenez-la, ou confiez-la à la personne qui fera le chiffrage."]],
    go: ["Open the Request", "Ouvrir la demande"],
    variants: {
      told: {
        head: [["A costing was asked for {client}", "Un chiffrage est demandé pour {client}"], ["A costing was asked", "Un chiffrage est demandé"]],
        lead: [["{by} needs it by {due} and wanted you to know.", "{by} en a besoin avant le {due} et tenait à vous informer."], ["You are told because Sales added you. Operations will price it.", "Pour votre information, à la demande des ventes. Les opérations feront le chiffrage."]],
      },
    },
  },
  "costing_request.assigned": {
    head: [["Please price {client}", "À vous de faire le chiffrage pour {client}"], ["A costing is yours to price", "Un chiffrage vous est confié"]],
    lead: [["It is needed by {due}.", "Il est attendu avant le {due}."], ["Sales is waiting for it.", "Les ventes l'attendent."]],
    go: ["Start the Costing", "Commencer le chiffrage"],
  },
  "costing_request.priced": {
    head: [["The costing for {client} is ready", "Le chiffrage pour {client} est prêt"], ["A costing is ready", "Un chiffrage est prêt"]],
    lead: [["{actor} approved it. You can create the quotation from the request.", "Chiffrage approuvé par {actor}. Vous pouvez créer le devis depuis la demande."], ["You can create the quotation from the request.", "Vous pouvez créer le devis depuis la demande."]],
    go: ["Create the Quotation", "Créer le devis"],
    variants: {
      told: {
        lead: [["{actor} approved it. Sales can now send the quotation.", "Chiffrage approuvé par {actor}. Les ventes peuvent envoyer le devis."], ["Sales can now send the quotation.", "Les ventes peuvent envoyer le devis."]],
        go: ["Open the Request", "Ouvrir la demande"],
      },
      again: {
        head: [["The costing for {client} changed", "Le chiffrage pour {client} a changé"], ["A costing changed", "Un chiffrage a changé"]],
        lead: [["{actor} approved it again. Check the quotation made from it.", "Chiffrage de nouveau approuvé par {actor}. Vérifiez le devis établi à partir de celui-ci."], ["It was approved again. Check the quotation made from it.", "Il a de nouveau été approuvé. Vérifiez le devis établi à partir de celui-ci."]],
        go: ["Open the Request", "Ouvrir la demande"],
      },
    },
  },
  "costing_request.reminded": {
    head: [["{actor} is waiting for the costing for {client}", "{actor} attend le chiffrage pour {client}"], ["A costing is still waiting for you", "Un chiffrage vous attend toujours"]],
    lead: [["It is needed by {due}.", "Il est attendu avant le {due}."], ["Sales is waiting for it.", "Les ventes l'attendent."]],
    go: ["Open the Request", "Ouvrir la demande"],
  },
  "costing_request.cancelled": {
    head: [["No costing needed any more for {client}", "Plus besoin du chiffrage pour {client}"], ["A costing request was withdrawn", "Une demande de chiffrage est retirée"]],
    lead: [["{actor} withdrew the request. You have nothing to do.", "Demande retirée par {actor}. Vous n'avez rien à faire."], ["The request was withdrawn. You have nothing to do.", "La demande est retirée. Vous n'avez rien à faire."]],
    go: ["Open the Request", "Ouvrir la demande"],
  },
  "goods_received.created": {
    head: [["Goods received from {client}", "Marchandises reçues {de client}"], ["Goods were received", "Des marchandises sont reçues"]],
    lead: [["Recorded by {actor}.", "Réception enregistrée par {actor}."], ["The reception is recorded.", "La réception est enregistrée."]],
  },
  "incident.status_changed": {
    head: [["Update on the incident with {reference}", "Du nouveau sur l'incident du véhicule {reference}"], ["Update on a vehicle incident", "Du nouveau sur un incident de véhicule"]],
    lead: [["{actor} updated it.", "Mise à jour par {actor}."], ["Its status changed.", "Son statut a changé."]],
  },
  "vehicle.insurance.expiring": {
    head: [["The insurance of {reference} expires on {due}", "L'assurance du véhicule {reference} expire le {due}"], ["A vehicle's insurance is about to expire", "L'assurance d'un véhicule va expirer"]],
    lead: [["Renew it within {days}, or the vehicle must stay parked.", "Renouvelez-la sous {days}, sinon le véhicule doit rester au parc."], ["Renew it, or the vehicle must stay parked.", "Renouvelez-la, sinon le véhicule doit rester au parc."]],
    go: ["Open the Vehicle", "Ouvrir le véhicule"],
  },
  "vehicle.visite_technique.expiring": {
    head: [["The inspection of {reference} expires on {due}", "La visite technique du véhicule {reference} expire le {due}"], ["A vehicle's inspection is about to expire", "La visite technique d'un véhicule va expirer"]],
    lead: [["Book the next one within {days}, or the vehicle must stay parked.", "Prenez rendez-vous sous {days}, sinon le véhicule doit rester au parc."], ["Book the next one, or the vehicle must stay parked.", "Prenez rendez-vous, sinon le véhicule doit rester au parc."]],
    go: ["Open the Vehicle", "Ouvrir le véhicule"],
  },
  "driver.license.expiring": {
    head: [["The driving licence of {person} expires on {due}", "Le permis {de person} expire le {due}"], ["A driving licence is about to expire", "Un permis de conduire va expirer"]],
    lead: [["It must be renewed within {days} for them to keep driving.", "Il doit être renouvelé sous {days} pour continuer à conduire."], ["It must be renewed for them to keep driving.", "Il doit être renouvelé pour continuer à conduire."]],
    go: ["Open the Drivers", "Ouvrir les chauffeurs"],
  },

  /* ── money: news, not decisions ─────────────────────────────────────────── */
  "costing.approved": {
    head: [["The costing of file {file} is approved", "Le chiffrage du dossier {file} est approuvé"], ["A costing is approved", "Un chiffrage est approuvé"]],
    lead: [["{actor} approved it. Cash can now be asked for on this file.", "Décision {de actor}. Des fonds peuvent maintenant être demandés sur ce dossier."], ["Cash can now be asked for on this file.", "Des fonds peuvent maintenant être demandés sur ce dossier."]],
  },
  "cash_request.approved": {
    head: [["A payment request of {amount} is approved", "Une demande de décaissement de {amount} est approuvée"], ["A payment request is approved", "Une demande de décaissement est approuvée"]],
    lead: [["{actor} approved it. It can now be paid.", "Décision {de actor}. Elle peut maintenant être payée."], ["It can now be paid.", "Elle peut maintenant être payée."]],
  },
  "cash_request.partially_disbursed": {
    head: [["A payment request was paid in part", "Une demande de décaissement est payée en partie"]],
    lead: [["{actor} paid a part of it. The rest is still owed.", "Paiement partiel par {actor}. Le reste est encore dû."], ["The rest is still owed.", "Le reste est encore dû."]],
  },
  "cash_request.disbursed": {
    head: [["{amount} was paid out", "{amount} ont été décaissés"], ["A payment request was paid", "Une demande de décaissement est payée"]],
    lead: [["Paid by {actor}. The receipts are now expected.", "Payé par {actor}. Les justificatifs sont maintenant attendus."], ["The receipts are now expected.", "Les justificatifs sont maintenant attendus."]],
  },
  "cash_request.closed_short": {
    head: [["A payment request was settled for less", "Une demande de décaissement est soldée à moindre montant"]],
    lead: [["{actor} closed it below the amount asked for.", "Soldée par {actor} en dessous du montant demandé."], ["It was closed below the amount asked for.", "Elle est soldée en dessous du montant demandé."]],
  },
  "cash_request.justified": {
    head: [["The receipts of a payment request are in", "Une demande de décaissement est justifiée"]],
    lead: [["{actor} sent them.", "Justificatifs envoyés par {actor}."], ["The money is accounted for.", "Les fonds sont justifiés."]],
  },
  "cash_request.rejected": {
    head: [["A payment request of {amount} was refused", "Une demande de décaissement de {amount} est refusée"], ["A payment request was refused", "Une demande de décaissement est refusée"]],
    lead: [["{actor} gave this reason.", "{actor} en donne la raison.", "reason"], ["Refused by {actor}.", "Refusée par {actor}."], ["Open it to read why.", "Ouvrez la demande pour en lire la raison."]],
  },
  /* ── loans: what is due, to the people picked for each one ──────────────── */
  "debt.reminder": {
    head: [["{amount} to {person} is due on {due}", "{amount} à payer à {person} le {due}"], ["A loan payment is due soon", "Une échéance de prêt approche"]],
    lead: [["Time left to pay it: {days}.", "Temps restant pour la payer\u00a0: {days}."], ["Make sure it is paid on time.", "Veillez à ce qu'elle soit payée à temps."]],
    also: [["The account that pays it is short by {state}. Put the money in before that day.", "Il manque {state} sur le compte qui la paie. Approvisionnez-le avant ce jour."]],
    go: ["Open the Loan", "Ouvrir le prêt"],
    unit: [["payment", "payments"], ["échéance", "échéances"]],
    variants: {
      today: {
        head: [["{amount} to {person} is due today", "{amount} à payer à {person} aujourd'hui"], ["A loan payment is due today", "Une échéance de prêt tombe aujourd'hui"]],
        lead: [["Make sure it is paid today.", "Veillez à ce qu'elle soit payée aujourd'hui."]],
        also: [["The account that pays it is short by {state}.", "Il manque {state} sur le compte qui la paie."]],
      },
      late: {
        head: [["{amount} to {person} is late since {due}", "{amount} à payer à {person}, en retard depuis le {due}"], ["A loan payment is late", "Une échéance de prêt est en retard"]],
        lead: [["Pay it, or call the lender. Lateness costs money and trust.", "Payez-la, ou appelez le prêteur. Un retard coûte de l'argent et de la confiance."]],
        also: [["The account that pays it is short by {state}.", "Il manque {state} sur le compte qui la paie."]],
      },
      late_many: {
        head: [["{n} to {person} are late, {amount} in all", "{n} à payer à {person} sont en retard, {amount} en tout"], ["Loan payments are late", "Des échéances de prêt sont en retard"]],
        lead: [["The oldest was due on {due}. Pay them, or call the lender.", "La plus ancienne date du {due}. Payez-les, ou appelez le prêteur."], ["Pay them, or call the lender.", "Payez-les, ou appelez le prêteur."]],
        also: [["The account that pays them is short by {state}.", "Il manque {state} sur le compte qui les paie."]],
      },
      lent_before: {
        head: [["{person} owes us {amount} on {due}", "{person} nous doit {amount} le {due}"], ["A payment is owed to us soon", "Un remboursement nous est bientôt dû"]],
        lead: [["Time left: {days}. Remind them in time.", "Temps restant\u00a0: {days}. Rappelez-le à temps."], ["Remind them in time.", "Rappelez-le à temps."]],
      },
      lent_today: {
        head: [["{person} owes us {amount} today", "{person} nous doit {amount} aujourd'hui"], ["A payment is owed to us today", "Un remboursement nous est dû aujourd'hui"]],
        lead: [["Check that the money comes in, and record it.", "Vérifiez que l'argent arrive, et enregistrez-le."]],
      },
      lent_late: {
        head: [["{person} owes us {amount} since {due}", "{person} nous doit {amount} depuis le {due}"], ["A payment owed to us is late", "Un remboursement qui nous est dû est en retard"]],
        lead: [["Ask for it, or record it if the money came in.", "Réclamez-le, ou enregistrez-le si l'argent est arrivé."]],
      },
      lent_late_many: {
        head: [["{n} from {person} are late, {amount} in all", "{n} dues par {person} sont en retard, {amount} en tout"], ["Payments owed to us are late", "Des remboursements qui nous sont dus sont en retard"]],
        lead: [["The oldest was due on {due}.", "La plus ancienne date du {due}."], ["Ask for them, or record them if the money came in.", "Réclamez-les, ou enregistrez-les si l'argent est arrivé."]],
      },
      ends: {
        head: [["{reference} with {person} ends on {due}", "{reference} avec {person} prend fin le {due}"], ["A bank commitment ends soon", "Un engagement bancaire prend bientôt fin"]],
        lead: [["Time left: {days}. Renew it, or get ready to do without it.", "Temps restant\u00a0: {days}. Renouvelez-le, ou préparez-vous à vous en passer."], ["Renew it, or get ready to do without it.", "Renouvelez-le, ou préparez-vous à vous en passer."]],
      },
      ended: {
        head: [["{reference} with {person} ended on {due}", "{reference} avec {person} a pris fin le {due}"], ["A bank commitment has ended", "Un engagement bancaire a pris fin"]],
        lead: [["Renew it, or close it in Praxis if it was given back.", "Renouvelez-le, ou clôturez-le dans Praxis s'il a été rendu."]],
      },
      date: {
        head: [["Reminder about {reference}, {person}", "Rappel sur {reference}, {person}"], ["A reminder about a loan", "Un rappel sur un prêt"]],
        lead: [["You were picked to be reminded of it today.", "Vous avez été choisi pour ce rappel d'aujourd'hui."]],
      },
    },
  },
  "debt.interest_not_booked": {
    head: [["The interest of {reference} could not be recorded", "Les intérêts de {reference} n'ont pas pu être enregistrés"], ["The interest of a loan could not be recorded", "Les intérêts d'un prêt n'ont pas pu être enregistrés"]],
    lead: [["Record it from the loan's page, which says what stopped it.", "Enregistrez-les depuis la page du prêt, qui dit ce qui l'a empêché."]],
    go: ["Open the Loan", "Ouvrir le prêt"],
  },
  "reconciliation.submitted": {
    head: [["The reconciliation of file {file} is ready to settle", "Le rapprochement du dossier {file} est à solder"], ["A file reconciliation is ready to settle", "Un rapprochement de dossier est à solder"]],
    lead: [["{by} prepared it. Finance can now settle it.", "Préparé par {by}. La finance peut maintenant le solder."], ["Finance can now settle it.", "La finance peut maintenant le solder."]],
    go: ["Open the Reconciliation", "Ouvrir le rapprochement"],
  },
  "reconciliation.settled": {
    head: [["File {file} is reconciled", "Le dossier {file} est rapproché"], ["A file is reconciled", "Un dossier est rapproché"]],
    lead: [["Settled by {actor}.", "Soldé par {actor}."], ["Its real costs are now final.", "Ses coûts réels sont définitifs."]],
    go: ["Open the Reconciliation", "Ouvrir le rapprochement"],
  },
  "reconciliation.reopened": {
    head: [["The reconciliation of file {file} is open again", "Le rapprochement du dossier {file} est rouvert"], ["A file reconciliation is open again", "Un rapprochement de dossier est rouvert"]],
    lead: [["New costs arrived on a file that was settled. It has to be settled again.", "De nouveaux coûts arrivent sur un dossier déjà soldé. Il faut le solder de nouveau."]],
    go: ["Open the Reconciliation", "Ouvrir le rapprochement"],
  },
  "reconciliation.rejected": {
    head: [["The reconciliation of file {file} was sent back", "Le rapprochement du dossier {file} est renvoyé"], ["A file reconciliation was sent back", "Un rapprochement de dossier est renvoyé"]],
    lead: [["{actor} gave this reason.", "{actor} en donne la raison.", "reason"], ["Correct it, then send it again.", "Corrigez-le, puis renvoyez-le."]],
    go: ["Open the Reconciliation", "Ouvrir le rapprochement"],
  },
  "reconciliation.proof_owed": {
    head: [["A receipt is missing on file {file}", "Un justificatif manque sur le dossier {file}"], ["A receipt is missing", "Un justificatif manque"]],
    lead: [["Money was spent and its receipt is not in yet. Add it so the file can be settled.", "Une dépense n'a pas encore son justificatif. Ajoutez-le pour que le dossier puisse être soldé."]],
    go: ["Add the Receipt", "Ajouter le justificatif"],
  },
  "receipt.posted": {
    head: [["{client} paid {amount}", "{client} a payé {amount}"], ["A payment came in: {amount}", "Un paiement est arrivé\u00a0: {amount}"], ["A payment came in", "Un paiement est arrivé"]],
    lead: [["Recorded by {actor}.", "Enregistré par {actor}."], ["It is recorded.", "Il est enregistré."]],
  },
  "invoice.posted": {
    head: [["An invoice for {client} is in the books", "Une facture pour {client} est comptabilisée"], ["An invoice is in the books", "Une facture est comptabilisée"]],
    lead: [["Posted by {actor}.", "Comptabilisée par {actor}."], ["It is posted to the ledger.", "Elle est imputée au grand livre."]],
  },
  "credit_note.posted": {
    head: [["A credit note for {client} is in the books", "Un avoir pour {client} est comptabilisé"], ["A credit note is in the books", "Un avoir est comptabilisé"]],
    lead: [["Posted by {actor}.", "Comptabilisé par {actor}."], ["It is posted to the ledger.", "Il est imputé au grand livre."]],
    go: ["Open the Credit Note", "Ouvrir l'avoir"],
  },
  "supplier_invoice.posted": {
    head: [["An invoice from {client} is in the books", "Une facture {de client} est comptabilisée"], ["A supplier invoice is in the books", "Une facture fournisseur est comptabilisée"]],
    lead: [["Posted by {actor}.", "Comptabilisée par {actor}."], ["It is posted to the ledger.", "Elle est imputée au grand livre."]],
  },
  "journal.reversed": {
    head: [["Journal entry {reference} was reversed", "L'écriture {reference} est extournée"], ["A journal entry was reversed", "Une écriture comptable est extournée"]],
    lead: [["{actor} reversed it, for this reason.", "Extournée par {actor}, pour cette raison.", "reason"], ["Reversed by {actor}.", "Extournée par {actor}."], ["Its amounts are cancelled in the ledger.", "Ses montants sont annulés au grand livre."]],
  },
  "period.closed": {
    head: [["Accounting period {title} is closed", "La période comptable {title} est clôturée"], ["An accounting period is closed", "Une période comptable est clôturée"]],
    lead: [["Closed by {actor}. Nothing more can be posted to it.", "Clôturée par {actor}. Plus rien ne peut y être imputé."], ["Nothing more can be posted to it.", "Plus rien ne peut y être imputé."]],
    go: ["Open the Journals", "Ouvrir les journaux"],
  },
  "asset.disposed": {
    head: [["{title} left the asset register", "{title} sort du registre des immobilisations"], ["An asset left the register", "Une immobilisation sort du registre"]],
    lead: [["Disposed of by {actor}.", "Cession enregistrée par {actor}."], ["Its disposal is recorded.", "Sa cession est enregistrée."]],
  },
  "client.created": {
    head: [["Complete {client} before the first invoice", "Complétez {client} avant la première facture"], ["Complete a new client before the first invoice", "Complétez un nouveau client avant la première facture"]],
    lead: [["The client was created from a won request. These details are still missing.", "Le client vient d'une demande gagnée. Ces informations manquent encore."]],
    go: ["Complete the Client", "Compléter la fiche client"],
  },

  /* ── people ─────────────────────────────────────────────────────────────── */
  "payroll.posted": {
    head: [["The {title} payroll is in the books", "La paie {title} est comptabilisée"], ["A payroll is in the books", "Une paie est comptabilisée"]],
    lead: [["Posted by {actor}.", "Comptabilisée par {actor}."], ["It is posted to the ledger.", "Elle est imputée au grand livre."]],
    private: true,
  },
  "payroll.advance_requested": {
    head: [["{person} asks for a salary advance", "{person} demande une avance sur salaire"], ["A salary advance needs your approval", "Une avance sur salaire attend votre accord"]],
    lead: [["The request is signed and waiting for your approval. The amount is in Praxis.", "La demande est signée et attend votre accord. Le montant est dans Praxis."]],
    go: ["Review and Decide", "Examiner et décider"],
    private: true,
  },
  "payroll.advance_request_approved": {
    head: [["Your salary advance is approved", "Votre avance sur salaire est approuvée"]],
    lead: [["The amount and how it is paid back are in Praxis.", "Le montant et le remboursement sont dans Praxis."]],
    go: ["See Your Advance", "Voir votre avance"],
    private: true,
  },
  "payroll.advance_request_declined": {
    head: [["Your salary advance was not approved", "Votre avance sur salaire n'est pas approuvée"]],
    lead: [["The reason is in Praxis.", "La raison est dans Praxis."]],
    go: ["Read the Reason", "Lire la raison"],
    private: true,
  },
  "leave_allowance.created": {
    head: [["{person} asks for leave", "{person} demande un congé"], ["A new leave request", "Une nouvelle demande de congé"]],
    lead: [["It is waiting for a decision.", "Elle attend une décision."]],
    go: ["Review the Request", "Examiner la demande"],
    variants: {
      mission: { head: [["{person} asks to go on a mission", "{person} demande un ordre de mission"], ["A new mission request", "Une nouvelle demande de mission"]] },
    },
  },
  "leave_allowance.decided": {
    head: [["A decision was made on the leave of {person}", "Une décision est prise pour le congé {de person}"], ["A leave request was decided", "Une demande de congé est décidée"]],
    lead: [["Decided by {actor}.", "Décision {de actor}."], ["Open it to see the decision.", "Ouvrez la demande pour voir la décision."]],
    go: ["Open the Request", "Ouvrir la demande"],
    variants: {
      APPROVED: { head: [["The leave of {person} is approved", "Le congé {de person} est approuvé"], ["A leave request is approved", "Une demande de congé est approuvée"]] },
      REJECTED: { head: [["The leave of {person} was not approved", "Le congé {de person} n'est pas approuvé"], ["A leave request was not approved", "Une demande de congé n'est pas approuvée"]] },
    },
  },
  "leave_allowance.cancelled": {
    head: [["The leave of {person} was cancelled", "Le congé {de person} est annulé"], ["A leave was cancelled", "Un congé est annulé"]],
    lead: [["Cancelled by {actor}, with this note.", "Annulé par {actor}, avec cette note.", "reason"], ["Cancelled by {actor}.", "Annulé par {actor}."], ["The days are back on the balance.", "Les jours sont rendus au solde."]],
    go: ["Open the Request", "Ouvrir la demande"],
    variants: {
      early: { head: [["The leave of {person} ends early, on {on}", "Le congé {de person} se termine plus tôt, le {on}"], ["A leave ends early", "Un congé se termine plus tôt"]], lead: [["The days not taken are back on the balance.", "Les jours non pris sont rendus au solde."]] },
      own: { head: [["Your leave was cancelled", "Votre congé est annulé"]], go: ["See Your Leave", "Voir vos congés"] },
      own_early: { head: [["Your leave now ends on {on}", "Votre congé se termine maintenant le {on}"], ["Your leave ends early", "Votre congé se termine plus tôt"]], lead: [["The days you do not take are back on your balance.", "Les jours que vous ne prenez pas sont rendus à votre solde."]], go: ["See Your Leave", "Voir vos congés"] },
    },
  },
  "hr_contract.status_changed": {
    head: [["Update on the contract of {person}", "Du nouveau sur le contrat {de person}"], ["Update on an employment contract", "Du nouveau sur un contrat de travail"]],
    lead: [["Updated by {actor}.", "Mise à jour par {actor}."], ["Its status changed.", "Son statut a changé."]],
    go: ["Open the Contract", "Ouvrir le contrat"],
    variants: {
      ISSUED: { head: [["The contract of {person} is ready to sign", "Le contrat {de person} est prêt à signer"], ["An employment contract is ready to sign", "Un contrat de travail est prêt à signer"]] },
      SIGNED: { head: [["The contract of {person} is signed", "Le contrat {de person} est signé"], ["An employment contract is signed", "Un contrat de travail est signé"]] },
      ENDED: { head: [["The contract of {person} has ended", "Le contrat {de person} est terminé"], ["An employment contract has ended", "Un contrat de travail est terminé"]] },
    },
  },
  "hr_query.created": {
    head: [["You have a query to answer", "Vous avez une demande d'explication"]],
    lead: [["HR is asking you a question. Read it in Praxis and answer before {due}.", "Les RH vous posent une question. Lisez-la dans Praxis et répondez avant le {due}."], ["HR is asking you a question. Read it and answer it in Praxis.", "Les RH vous posent une question. Lisez-la et répondez-y dans Praxis."]],
    go: ["Read and Answer", "Lire et répondre"],
    private: true,
  },
  "hr_query.responded": {
    head: [["{person} answered a query", "{person} a répondu à une demande d'explication"], ["An employee answered a query", "Un employé a répondu à une demande d'explication"]],
    lead: [["The answer is in Praxis, waiting for your decision.", "La réponse est dans Praxis et attend votre décision."]],
    go: ["Read the Answer", "Lire la réponse"],
    private: true,
  },
  "hr_sanction.created": {
    head: [["A decision was added to your file", "Une décision est ajoutée à votre dossier"]],
    lead: [["It is about you, so it is not written here. Sign in to read it.", "Elle vous concerne personnellement, elle n'est donc pas écrite ici. Connectez-vous pour la lire."]],
    go: ["Read the Decision", "Lire la décision"],
    private: true,
  },
  "hr_sanction.approval_requested": {
    head: [["A disciplinary decision for {person} needs your approval", "Une décision disciplinaire pour {person} attend votre accord"], ["A disciplinary decision needs your approval", "Une décision disciplinaire attend votre accord"]],
    lead: [["The details are in Praxis. It takes effect only if you approve it.", "Les détails sont dans Praxis. Elle ne prend effet que si vous l'approuvez."]],
    go: ["Review and Decide", "Examiner et décider"],
    private: true,
  },
  "hr_sanction.approved": {
    head: [["The decision you recorded for {person} is approved", "La décision que vous avez enregistrée pour {person} est approuvée"], ["The decision you recorded is approved", "La décision que vous avez enregistrée est approuvée"]],
    lead: [["It is in effect, and the employee was told.", "Elle prend effet et l'employé en est informé."]],
    go: ["Open the Decision", "Ouvrir la décision"],
    private: true,
  },
  "hr_sanction.rejected": {
    head: [["The decision you recorded for {person} was not approved", "La décision que vous avez enregistrée pour {person} n'est pas approuvée"], ["The decision you recorded was not approved", "La décision que vous avez enregistrée n'est pas approuvée"]],
    lead: [["The reason is in Praxis.", "La raison est dans Praxis."]],
    go: ["Read the Reason", "Lire la raison"],
    private: true,
  },
  "hr_sanction.lifted": {
    head: [["A decision on your file was lifted", "Une décision de votre dossier est levée"]],
    lead: [["It no longer applies. The details are in Praxis.", "Elle ne s'applique plus. Les détails sont dans Praxis."]],
    go: ["Read the Details", "Lire les détails"],
    private: true,
  },
  "hr_sanction.ended": {
    head: [["A decision on your file has ended", "Une décision de votre dossier est arrivée à son terme"]],
    lead: [["The details, and what happens next, are in Praxis.", "Les détails et la suite sont dans Praxis."]],
    go: ["Read the Details", "Lire les détails"],
    private: true,
  },
  "hr_sanction.proposed": {
    head: [["A disciplinary decision is ready for {person}", "Une décision disciplinaire est prête pour {person}"], ["A disciplinary decision is ready", "Une décision disciplinaire est prête"]],
    lead: [["Nothing was sent yet. Issue it, choose another one, or drop it.", "Rien n'est encore envoyé. Émettez-la, choisissez-en une autre ou abandonnez-la."]],
    go: ["Review the Decision", "Examiner la décision"],
    private: true,
  },
  "appraisal.cycle_opened": {
    head: [["Your self-assessment is open", "Votre auto-évaluation est ouverte"]],
    lead: [["Rate yourself on your KPIs for {title}. Your manager rates you afterwards.", "Évaluez-vous sur vos indicateurs pour {title}. Votre responsable vous évalue ensuite."], ["Rate yourself on your KPIs. Your manager rates you afterwards.", "Évaluez-vous sur vos indicateurs. Votre responsable vous évalue ensuite."]],
    go: ["Rate Yourself", "S'évaluer"],
    private: true,
    variants: {
      manager: {
        head: [["{n} to rate for {title}", "{n} à évaluer pour {title}"], ["Your team is ready to be rated", "Votre équipe est prête à être évaluée"]],
        lead: [["Rate the people who report to you, then submit each review.", "Évaluez les personnes qui vous sont rattachées, puis soumettez chaque évaluation."]],
        go: ["Rate Your Team", "Évaluer mon équipe"],
        unit: [["person", "people"], ["personne", "personnes"]],
      },
    },
  },
  "appraisal.cycle_released": {
    head: [["Your review is ready", "Votre évaluation est prête"]],
    lead: [["It is the one for {title}. Read it, then acknowledge it or say why you disagree.", "C'est celle de {title}. Lisez-la, puis prenez-en acte ou dites pourquoi vous n'êtes pas d'accord."], ["Read it, then acknowledge it or say why you disagree.", "Lisez-la, puis prenez-en acte ou dites pourquoi vous n'êtes pas d'accord."]],
    go: ["Read Your Review", "Lire votre évaluation"],
    private: true,
    variants: {
      hr: {
        head: [["{n} released for {title}", "{n} pour {title}"], ["The reviews were released", "Les évaluations sont publiées"]],
        lead: [["Each person can now read theirs and answer it.", "Chaque personne peut maintenant lire la sienne et y répondre."]],
        go: ["Open Appraisals", "Ouvrir les évaluations"],
        unit: [["review", "reviews"], ["évaluation publiée", "évaluations publiées"]],
      },
    },
  },
  "appraisal.review_responded": {
    head: [["{person} disagrees with their review", "{person} conteste son évaluation"], ["An employee disagrees with their review", "Un employé conteste son évaluation"]],
    lead: [["What they wrote is in Praxis, waiting for an answer.", "Son commentaire est dans Praxis et attend une réponse."]],
    go: ["Read and Answer", "Lire et répondre"],
    private: true,
    variants: {
      agreed: {
        head: [["{person} acknowledged their review", "{person} a pris acte de son évaluation"], ["An employee acknowledged their review", "Un employé a pris acte de son évaluation"]],
        lead: [["You have nothing to do.", "Vous n'avez rien à faire."]],
        go: ["Open Appraisals", "Ouvrir les évaluations"],
      },
    },
  },
  "appraisal.dispute_answered": {
    head: [["Your disagreement was answered", "Votre contestation a reçu une réponse"]],
    lead: [["The answer about your review for {title} is in Praxis.", "La réponse sur votre évaluation pour {title} est dans Praxis."], ["The answer is in Praxis.", "La réponse est dans Praxis."]],
    go: ["Read the Answer", "Lire la réponse"],
    private: true,
  },
  "attendance.auto_closed": {
    head: [["Your shift was closed at {time}", "Votre journée est clôturée à {time}"], ["Your shift was closed automatically", "Votre journée est clôturée automatiquement"]],
    lead: [["You were still clocked in, so Praxis closed it for you. Tell your manager if the time is wrong.", "Vous n'aviez pas pointé votre départ, Praxis l'a donc fait pour vous. Prévenez votre responsable si l'heure est fausse."]],
    go: ["See Your Hours", "Voir vos heures"],
    variants: {
      manager: {
        head: [["The shift of {person} was closed at {time}", "La journée {de person} est clôturée à {time}"], ["A shift was closed automatically", "Une journée est clôturée automatiquement"]],
        lead: [["They were still clocked in, so Praxis closed it. You can enter the right time in Attendance.", "Le départ n'était pas pointé, Praxis a donc clôturé la journée. Vous pouvez corriger l'heure dans Présences."]],
        go: ["Open Attendance", "Ouvrir les présences"],
      },
    },
  },
  "employee.document_received": {
    head: [["{person} sent a document", "{person} a envoyé un document"], ["An employee sent a document", "Un employé a envoyé un document"]],
    lead: [["Check it, then accept it or send it back.", "Vérifiez-le, puis acceptez-le ou renvoyez-le."]],
    go: ["Check the Document", "Vérifier le document"],
    variants: {
      sent_back: {
        head: [["Your document was sent back: {document}", "Votre document vous est renvoyé\u00a0: {document}"], ["A document was sent back to you", "Un document vous est renvoyé"]],
        lead: [["HR gave this reason. Please send it again.", "Les RH en donnent la raison. Merci de le renvoyer.", "reason"], ["Please send it again.", "Merci de le renvoyer."]],
        go: ["Send It Again", "Renvoyer le document"],
      },
    },
  },
  "employee.document_check_due": {
    head: [["A document from {person} is still waiting for your check", "Un document {de person} attend toujours votre vérification"], ["A document is waiting for your check", "Un document attend votre vérification"]],
    lead: [["Accept it or send it back.", "Acceptez-le ou renvoyez-le."]],
    go: ["Check the Document", "Vérifier le document"],
  },
  "vacancy.applicant_added": {
    head: [["{person} applied for {job}", "{person} postule comme {job}"], ["{person} sent an open application", "{person} envoie une candidature spontanée"], ["A new application", "Une nouvelle candidature"]],
    lead: [["It came from your careers page.", "La candidature vient de votre page carrières."]],
    go: ["Open the Candidate", "Ouvrir la candidature"],
    variants: {
      added: {
        head: [["{person} is a new candidate for {job}", "Nouvelle candidature {de person} comme {job}"], ["A new candidate: {person}", "Nouvelle candidature\u00a0: {person}"], ["A new candidate", "Une nouvelle candidature"]],
        lead: [["Added by {actor}.", "Ajoutée par {actor}."], ["A colleague added them.", "Ajoutée par un collègue."]],
      },
    },
  },
  "candidate.documents_received": {
    head: [["{person} sent the documents you asked for", "{person} a envoyé les documents demandés"], ["A candidate sent the documents you asked for", "Les documents demandés sont arrivés"]],
    lead: [["Check them, then go on with the hire.", "Vérifiez-les, puis poursuivez le recrutement."]],
    go: ["Check the Documents", "Vérifier les documents"],
  },
  "candidate.interview_updated": {
    head: [["The interview with {person} has changed", "L'entretien avec {person} a changé"], ["An interview has changed", "Un entretien a changé"]],
    lead: [["Your calendar is up to date.", "Votre agenda est à jour."]],
    go: ["Open the Candidate", "Ouvrir la candidature"],
    variants: {
      moved: { head: [["The interview with {person} has moved", "L'entretien avec {person} est déplacé"], ["An interview has moved", "Un entretien est déplacé"]] },
      cancelled: { head: [["The interview with {person} is cancelled", "L'entretien avec {person} est annulé"], ["An interview is cancelled", "Un entretien est annulé"]], lead: [["It is no longer in your calendar.", "Il n'est plus dans votre agenda."]] },
      restored: { head: [["The interview with {person} is back on", "L'entretien avec {person} est rétabli"], ["An interview is back on", "Un entretien est rétabli"]], lead: [["It is back in your calendar.", "Il est de nouveau dans votre agenda."]] },
    },
  },
  "training.attendee_added": {
    head: [["You are booked: {title}", "Votre inscription\u00a0: {title}"], ["You are booked on a training", "Une formation vous attend"]],
    lead: [["{actor} booked you. It is in your calendar.", "Inscription faite par {actor}. La formation est dans votre agenda."], ["It is in your calendar.", "Elle est dans votre agenda."]],
    go: ["See the Training", "Voir la formation"],
  },
  "training.attendee_removed": {
    head: [["You are no longer booked: {title}", "Inscription annulée\u00a0: {title}"], ["You are no longer booked on a training", "Votre inscription à une formation est annulée"]],
    lead: [["It is no longer in your calendar.", "Elle n'est plus dans votre agenda."]],
    go: ["See Your Trainings", "Voir vos formations"],
  },
  "training.updated": {
    head: [["This training has changed: {title}", "Cette formation a changé\u00a0: {title}"], ["A training has changed", "Une formation a changé"]],
    lead: [["Your calendar is up to date.", "Votre agenda est à jour."]],
    go: ["See the Training", "Voir la formation"],
    variants: {
      trainer: { head: [["You are leading a training: {title}", "Vous animez une formation\u00a0: {title}"], ["You are leading a training", "Vous animez une formation"]], lead: [["It is in your calendar.", "Elle est dans votre agenda."]] },
      moved: { head: [["This training has moved: {title}", "Cette formation est déplacée\u00a0: {title}"], ["A training has moved", "Une formation est déplacée"]] },
    },
  },
  "training.status_changed": {
    head: [["This training is cancelled: {title}", "Cette formation est annulée\u00a0: {title}"], ["A training is cancelled", "Une formation est annulée"]],
    lead: [["It is no longer in your calendar.", "Elle n'est plus dans votre agenda."]],
    go: ["See Your Trainings", "Voir vos formations"],
  },

  /* ── notes on a record: notify-note.js ──────────────────────────────────── */
  // To the people on the record. The note itself is the bell's second line and is
  // quoted in the email, so these only say who wrote, and on what.
  "record_note.added": {
    head: [["{actor} added a note: {title}", "{actor} a ajouté une note\u00a0: {title}"], ["{actor} added a note", "{actor} a ajouté une note"], ["There is a new note", "Il y a une nouvelle note"]],
    lead: [["Open it to answer with a note of your own.", "Ouvrez-la pour répondre par une note à votre tour."]],
    variants: {
      CALL: { head: [["{actor} logged a call: {title}", "{actor} a noté un appel\u00a0: {title}"], ["A call was logged", "Un appel a été noté"]] },
      EMAIL: { head: [["{actor} logged an email: {title}", "{actor} a noté un e-mail\u00a0: {title}"], ["An email was logged", "Un e-mail a été noté"]] },
      WHATSAPP: { head: [["{actor} logged a WhatsApp message: {title}", "{actor} a noté un message WhatsApp\u00a0: {title}"], ["A WhatsApp message was logged", "Un message WhatsApp a été noté"]] },
      VISIT: { head: [["{actor} logged a visit: {title}", "{actor} a noté une visite\u00a0: {title}"], ["A visit was logged", "Une visite a été notée"]] },
      MINUTES: { head: [["{actor} added the minutes: {title}", "{actor} a ajouté le compte rendu\u00a0: {title}"], ["The minutes were added", "Le compte rendu a été ajouté"]] },
      ANSWER: {
        head: [["{actor} answered a client's query: {title}", "{actor} a répondu à la question d'un client\u00a0: {title}"], ["A client's query was answered", "Une question de client a reçu une réponse"]],
        lead: [["The client sees this answer in their portal.", "Le client voit cette réponse dans son portail."]],
      },
      // Says that there is a verdict and never what it is: the rest of the panel
      // is told too, and may not have given theirs yet.
      VERDICT: {
        head: [["{actor} gave their interview feedback: {title}", "{actor} a donné son avis après l'entretien\u00a0: {title}"], ["There is new interview feedback", "Un nouvel avis d'entretien est arrivé"]],
        lead: [["Open the candidate to read it.", "Ouvrez la candidature pour le lire."]],
      },
    },
  },
  "record_note.mentioned": {
    head: [["{actor} mentioned you in a note: {title}", "{actor} vous mentionne dans une note\u00a0: {title}"], ["{actor} mentioned you in a note", "{actor} vous mentionne dans une note"], ["You were mentioned in a note", "On vous mentionne dans une note"]],
    lead: [["It was written for you to read. Open it to answer.", "Cette note vous est adressée. Ouvrez-la pour répondre."]],
  },

  /* ── tasks and calendar ─────────────────────────────────────────────────── */
  "task.assigned": {
    head: [["A task for you: {title}", "Une tâche pour vous\u00a0: {title}"], ["A task was given to you", "Une tâche vous est confiée"]],
    lead: [["{actor} gave it to you.", "Confiée par {actor}."], ["It is on your list.", "Elle est dans votre liste."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.pinged": {
    head: [["{actor} is asking about: {title}", "{actor} vous relance\u00a0: {title}"], ["{actor} is asking about a task", "{actor} vous relance sur une tâche"], ["Somebody is asking about a task", "On vous relance sur une tâche"]],
    lead: [["Please tell them where it stands.", "Merci d'indiquer où elle en est."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.blockage_raised": {
    head: [["Blocked: {title}", "Bloquée\u00a0: {title}"], ["A task is blocked", "Une tâche est bloquée"]],
    lead: [["{actor} is blocked. It should clear by {on}.", "{actor} signale un blocage. Il devrait être levé d'ici le {on}."], ["{actor} is blocked and needs help.", "{actor} signale un blocage et a besoin d'aide."], ["Somebody needs help on it.", "Quelqu'un a besoin d'aide."]],
    go: ["Help Unblock It", "Aider à la débloquer"],
  },
  "task.blockage_resolved": {
    head: [["No longer blocked: {title}", "Débloquée\u00a0: {title}"], ["A task is no longer blocked", "Une tâche est débloquée"]],
    lead: [["{actor} cleared it. The task is now due on {on}.", "Blocage levé par {actor}. La tâche est maintenant attendue le {on}."], ["{actor} cleared it. Work can go on.", "Blocage levé par {actor}. Le travail peut reprendre."], ["Work can go on.", "Le travail peut reprendre."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.status_changed": {
    head: [["{title}: {state}", "{title}\u00a0: {state}"], ["A task you follow moved", "Une tâche que vous suivez a changé de statut"]],
    lead: [["{actor} moved it from {was} to {state}.", "{actor} l'a fait passer de «\u00a0{was}\u00a0» à «\u00a0{state}\u00a0»."], ["You get this because you follow the task.", "Vous suivez cette tâche."]],
    go: ["Open the Task", "Ouvrir la tâche"],
    variants: {
      // To whoever gave it: what the doer said they did is quoted under this.
      finished: {
        head: [["Done: {title}", "Terminée\u00a0: {title}"], ["A task you gave is done", "Une tâche que vous avez confiée est terminée"]],
        lead: [["{actor} finished the task you gave.", "{actor} a terminé la tâche que vous aviez confiée."], ["The task you gave is finished.", "La tâche que vous aviez confiée est terminée."]],
      },
    },
  },
  "task.updated": {
    head: [["Your task changed: {title}", "Votre tâche a changé\u00a0: {title}"], ["Your task changed", "Votre tâche a changé"]],
    lead: [["{actor} changed its due date or its priority. It is due on {due}.", "{actor} a modifié son échéance ou sa priorité. Elle est attendue le {due}."], ["{actor} changed its due date or its priority.", "{actor} a modifié son échéance ou sa priorité."], ["Its due date or its priority changed.", "Son échéance ou sa priorité a changé."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.moved": {
    head: [["No longer yours: {title}", "Elle n'est plus à vous\u00a0: {title}"], ["A task is no longer with you", "Une tâche ne vous est plus confiée"]],
    lead: [["{person} now takes care of it. You have nothing more to do on it.", "{person} s'en occupe maintenant. Vous n'avez plus rien à faire dessus."], ["You have nothing more to do on it.", "Vous n'avez plus rien à faire dessus."]],
    go: ["Open Your Tasks", "Ouvrir vos tâches"],
  },
  "task.overdue": {
    head: [["Overdue: {title}", "En retard\u00a0: {title}"], ["Your task is overdue", "Votre tâche est en retard"]],
    lead: [["It was due on {due} and is still open. Finish it, or say what is holding it up.", "Elle était attendue le {due} et elle est encore ouverte. Terminez-la, ou dites ce qui la retarde."], ["It is still open. Finish it, or say what is holding it up.", "Elle est encore ouverte. Terminez-la, ou dites ce qui la retarde."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.offered": {
    head: [["To take: {title}", "À prendre\u00a0: {title}"], ["A task is waiting for your team", "Une tâche attend votre équipe"]],
    lead: [["It goes to the first of you who takes it. It is due on {due}.", "Elle revient au premier d'entre vous qui la prend. Elle est attendue le {due}."], ["It goes to the first of you who takes it.", "Elle revient au premier d'entre vous qui la prend."]],
    go: ["Open the Task", "Ouvrir la tâche"],
    variants: {
      // The same people, once the time to answer has passed and nobody has it.
      again: {
        head: [["Nobody has taken it yet: {title}", "Personne ne l'a encore prise\u00a0: {title}"], ["A task is still waiting for your team", "Une tâche attend toujours votre équipe"]],
        lead: [["It was due on {due}. Please take it now.", "Elle était attendue le {due}. Merci de la prendre maintenant."], ["Please take it now.", "Merci de la prendre maintenant."]],
      },
    },
  },
  "task.waiting": {
    head: [["Still waiting: {title}", "Toujours en attente\u00a0: {title}"], ["A new lead is still waiting for an answer", "Un nouveau prospect attend toujours une réponse"]],
    lead: [["{person} has it. It was due on {due} and is still open.", "{person} s'en occupe. Elle était attendue le {due} et elle est encore ouverte."], ["It was due on {due} and is still open.", "Elle était attendue le {due} et elle est encore ouverte."], ["It is still open.", "Elle est encore ouverte."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  "task.reminder_due": {
    head: [["Reminder: {title}", "Rappel\u00a0: {title}"], ["A reminder about your task", "Un rappel pour votre tâche"]],
    lead: [["It is due on {due}.", "Elle est attendue le {due}."], ["You asked to be reminded of it.", "Vous avez demandé ce rappel."]],
    go: ["Open the Task", "Ouvrir la tâche"],
  },
  // The note is private, from the mail system too: what it says is in the app.
  "note.reminder_due": {
    head: [["A reminder from My Notes", "Un rappel de Mes notes"]],
    lead: [["You asked to be reminded of a note. Open it to read it.", "Vous avez demandé un rappel pour une note. Ouvrez-la pour la lire."]],
    go: ["Open the Note", "Ouvrir la note"],
    private: true,
  },
  "reference.scan_ready": {
    head: [["{title} can be searched", "La recherche est prête dans {title}"], ["Your scan can be searched", "Votre scan est prêt pour la recherche"]],
    lead: [["Every page of the scan is read. Its words are now found from Learning and inside the document.", "Toutes les pages du scan sont lues. Ses mots se trouvent maintenant depuis Apprendre et dans le document."]],
    go: ["Open the Document", "Ouvrir le document"],
  },
  "reference.read_by_all": {
    head: [["Everyone has read {title}", "Tout le monde a lu {title}"], ["Everyone you asked has read it", "Tout le monde a lu le document"]],
    lead: [["All {count} people you asked have marked it as read.", "Les {count} personnes à qui vous l'avez demandé l'ont lu."], ["Everyone you asked has marked it as read.", "Toutes les personnes à qui vous l'avez demandé l'ont lu."]],
    go: ["See Who Has Read It", "Voir qui l'a lu"],
  },
  "calendar_event.participant_invited": {
    head: [["You are invited: {title}", "Invitation\u00a0: {title}"], ["You are invited to an event", "Vous avez une invitation"]],
    lead: [["{actor} invites you. Say whether you are coming.", "Invitation {de actor}. Dites si vous venez."], ["Say whether you are coming.", "Dites si vous venez."]],
    go: ["Answer the Invitation", "Répondre à l'invitation"],
  },
  "calendar_event.participant_responded": {
    head: [["{person} answered your invitation: {title}", "{person} a répondu à votre invitation\u00a0: {title}"], ["Somebody answered your invitation", "Une réponse à votre invitation"]],
    lead: [["Open the event to see who is coming.", "Ouvrez l'événement pour voir qui vient."]],
    go: ["Open the Event", "Ouvrir l'événement"],
    variants: {
      ACCEPTED: { head: [["{person} is coming: {title}", "{person} sera là\u00a0: {title}"], ["Somebody accepted your invitation", "Une invitation est acceptée"]] },
      DECLINED: { head: [["{person} cannot come: {title}", "{person} ne pourra pas venir\u00a0: {title}"], ["Somebody declined your invitation", "Une invitation est refusée"]] },
      TENTATIVE: { head: [["{person} may come: {title}", "{person} viendra peut-être\u00a0: {title}"], ["Somebody may come to your event", "Une réponse incertaine à votre invitation"]] },
    },
  },
  "calendar_event.reminder_due": {
    head: [["Coming up: {title}", "Bientôt\u00a0: {title}"], ["An event is coming up", "Un événement approche"]],
    lead: [["You asked to be reminded of it.", "Vous avez demandé ce rappel."]],
    go: ["Open the Event", "Ouvrir l'événement"],
  },

  /* ── mail and messages ──────────────────────────────────────────────────── */
  "email.thread.created": {
    head: [["New email from {person}", "Nouvel e-mail {de person}"], ["You have a new email", "Vous avez un nouvel e-mail"]],
    lead: [["It arrived in {mailbox}.", "Il est arrivé dans {mailbox}."], ["It is in your inbox.", "Il est dans votre boîte de réception."]],
    go: ["Read and Answer", "Lire et répondre"],
    variants: {
      many: {
        head: [["{n} in {mailbox}", "{n} dans {mailbox}"], ["{n} in your mailbox", "{n} dans votre boîte"], ["You have new emails", "Vous avez de nouveaux e-mails"]],
        lead: [["Open the mailbox to read them.", "Ouvrez la boîte pour les lire."]],
        go: ["Open the Mailbox", "Ouvrir la boîte"],
        unit: [["new email", "new emails"], ["nouvel e-mail", "nouveaux e-mails"]],
      },
    },
  },
  "email.thread.replied": {
    head: [["{person} replied to you", "{person} vous a répondu"], ["You have a reply", "Vous avez une réponse"]],
    lead: [["It arrived in {mailbox}.", "La réponse est arrivée dans {mailbox}."], ["It is in your inbox.", "La réponse est dans votre boîte de réception."]],
    go: ["Read and Answer", "Lire et répondre"],
  },
  "email.thread.assigned": {
    head: [["{actor} gave you an email to answer", "{actor} vous confie un e-mail"], ["An email is yours to answer", "Un e-mail vous est confié"]],
    lead: [["You are now the person who answers this conversation.", "C'est maintenant à vous de répondre à cette conversation."]],
    go: ["Read and Answer", "Lire et répondre"],
  },
  "mention.created": {
    head: [["{actor} mentioned you on an email", "{actor} vous mentionne sur un e-mail"], ["You were mentioned on an email", "On vous mentionne sur un e-mail"]],
    lead: [["In the notes of the conversation.", "Dans les notes de la conversation."]],
    go: ["Open the Conversation", "Ouvrir la conversation"],
  },
  "mail.sla.breached": {
    head: [["Some conversations have waited too long", "Des conversations attendent depuis trop longtemps"]],
    lead: [["They have passed the time you promise for an answer.", "Elles dépassent le délai de réponse prévu."]],
    go: ["Open the Inbox", "Ouvrir la boîte de réception"],
  },
  "mail.followup.due": {
    head: [["Time to follow up: {title}", "À relancer\u00a0: {title}"], ["Time to follow up on an email", "Un e-mail est à relancer"]],
    lead: [["You planned this follow-up.", "Vous aviez prévu cette relance."]],
    go: ["Open the Conversation", "Ouvrir la conversation"],
    variants: {
      SNOOZE: { head: [["Back in your inbox: {title}", "De retour dans votre boîte\u00a0: {title}"], ["A conversation is back in your inbox", "Une conversation est de retour dans votre boîte"]], lead: [["You had put it aside until now.", "Vous l'aviez mise de côté jusqu'à maintenant."]] },
      NO_REPLY: { head: [["Still no reply: {title}", "Toujours sans réponse\u00a0: {title}"], ["Still no reply on an email", "Un e-mail reste sans réponse"]], lead: [["You asked to know if nobody answered.", "Vous vouliez savoir si personne ne répondait."]] },
      // The 48-hour reminder nobody planned (triage/silence.service.js): the client
      // has not answered us, or we have not answered the client.
      NO_ANSWER: {
        head: [["{client} has not answered for {count} hours", "{client} n'a pas répondu depuis {count} heures"], ["A client has not answered your email", "Un client n'a pas répondu à votre e-mail"]],
        lead: [["Your email \"{title}\" has no answer yet. Open it to send a follow-up.", "Votre e-mail «\u00a0{title}\u00a0» est toujours sans réponse. Ouvrez-le pour envoyer une relance."], ["Open the conversation to send a follow-up.", "Ouvrez la conversation pour envoyer une relance."]],
        go: ["Write a Follow-Up", "Écrire une relance"],
      },
      WAITING: {
        head: [["{client} is waiting for an answer", "{client} attend une réponse"], ["A client is waiting for an answer", "Un client attend une réponse"]],
        lead: [["Nobody has answered \"{title}\" for {count} hours.", "Personne n'a répondu à «\u00a0{title}\u00a0» depuis {count} heures."], ["Nobody has answered yet.", "Personne n'a encore répondu."]],
        go: ["Read and Answer", "Lire et répondre"],
      },
      SEVERAL: {
        head: [["{count} client conversations are waiting", "{count} conversations avec des clients attendent"], ["Client conversations are waiting", "Des conversations avec des clients attendent"]],
        lead: [["Answer the clients who wrote, and follow up with those who did not answer.", "Répondez aux clients qui ont écrit, et relancez ceux qui n'ont pas répondu."]],
        go: ["Open the Inbox", "Ouvrir la boîte de réception"],
      },
    },
  },
  "comms.message_posted": {
    head: [["{actor} wrote to you", "{actor} vous a écrit"], ["You have a new message", "Vous avez un nouveau message"]],
    lead: [["In Smart Comms, in {group}.", "Dans Communications, dans {group}."], ["In Smart Comms.", "Dans Communications."]],
    go: ["Read and Answer", "Lire et répondre"],
  },
  "comms.mentioned": {
    head: [["{actor} mentioned you in {group}", "{actor} vous mentionne dans {group}"], ["{actor} mentioned you", "{actor} vous mentionne"], ["You were mentioned", "On vous mentionne"]],
    lead: [["In Smart Comms.", "Dans Communications."]],
    go: ["Read and Answer", "Lire et répondre"],
  },
  "comms.group_call_missed": {
    head: [["Missed group call: {person}", "Appel de groupe manqué\u00a0: {person}"], ["You missed a group call", "Vous avez manqué un appel de groupe"]],
    lead: [["It came from {group}, on {at}.", "Appel dans {group}, le {at}."], ["Open the call to see who was on it.", "Ouvrez l'appel pour voir qui y était."]],
    go: ["Open the Call", "Ouvrir l'appel"],
  },
  "comms.call_summary_ready": {
    head: [["The summary of your call with {person} is ready", "Le résumé de votre appel avec {person} est prêt"], ["The summary of your call is ready", "Le résumé de votre appel est prêt"]],
    lead: [["You called on {at}. Check the summary, then send it.", "Appel du {at}. Vérifiez le résumé, puis envoyez-le."], ["Check it, then send it.", "Vérifiez-le, puis envoyez-le."]],
    go: ["Review the Summary", "Vérifier le résumé"],
    variants: {
      // It posted itself: nothing is asked of anybody.
      sent: {
        head: [["The summary of your call with {person} is sent", "Le résumé de votre appel avec {person} est envoyé"], ["The summary of your call is sent", "Le résumé de votre appel est envoyé"]],
        lead: [["You called on {at}. The summary is in the conversation.", "Appel du {at}. Le résumé est dans la conversation."], ["It is in the conversation.", "Il est dans la conversation."]],
        go: ["Open the Conversation", "Ouvrir la conversation"],
      },
      group: { head: [["The summary of your group call is ready", "Le résumé de votre appel de groupe est prêt"]] },
      group_sent: {
        head: [["The summary of your group call is sent", "Le résumé de votre appel de groupe est envoyé"]],
        lead: [["You called on {at}. The summary is in the conversation.", "Appel du {at}. Le résumé est dans la conversation."], ["It is in the conversation.", "Il est dans la conversation."]],
        go: ["Open the Conversation", "Ouvrir la conversation"],
      },
      // Whoever was on a group call and reads its summary on the record only.
      record: {
        head: [["The summary of your group call is ready", "Le résumé de votre appel de groupe est prêt"]],
        lead: [["You were on this call on {at}. The summary is on its record.", "Appel du {at}. Le résumé se trouve sur sa fiche."], ["It is on the record of the call.", "Il se trouve sur la fiche de l'appel."]],
        go: ["Open the Call", "Ouvrir l'appel"],
      },
    },
  },
  "support.replied": {
    head: [["Praxis replied to your ticket", "Praxis a répondu à votre ticket"]],
    lead: [["Your ticket: {title}.", "Votre ticket\u00a0: {title}."], ["The answer is on the ticket.", "La réponse est sur le ticket."]],
    go: ["Open the Ticket", "Ouvrir le ticket"],
    variants: {
      IN_PROGRESS: { head: [["Praxis is working on your ticket", "Praxis traite votre ticket"]] },
      SHIPPED: { head: [["Your ticket is resolved", "Votre ticket est résolu"]], also: [["Open it to see the fix, and rate it.", "Ouvrez-le pour voir la solution et donner votre avis."]] },
      DECLINED: { head: [["Your ticket was declined", "Votre ticket n'est pas retenu"]], also: [["Open it to read why.", "Ouvrez-le pour en lire la raison."]] },
    },
  },

  /* ── documents and compliance ───────────────────────────────────────────── */
  "document_vault.expiring": {
    head: [["{title} expires in {days}", "{title} expire dans {days}"], ["A document is about to expire", "Un document va expirer"]],
    lead: [["Its last day is {due}. Ask for the new one now.", "Son dernier jour est le {due}. Demandez le nouveau dès maintenant."], ["Ask for the new one now.", "Demandez le nouveau dès maintenant."]],
    go: ["Open the Document", "Ouvrir le document"],
    variants: { today: { head: [["{title} expires today", "{title} expire aujourd'hui"], ["A document expires today", "Un document expire aujourd'hui"]], lead: [["Ask for the new one now.", "Demandez le nouveau dès maintenant."]] } },
  },
  "document_vault.expired": {
    head: [["{title} has expired", "{title} a expiré"], ["A document has expired", "Un document a expiré"]],
    lead: [["It ran out on {due}. Replace it.", "Il n'est plus valable depuis le {due}. Remplacez-le."], ["Replace it.", "Remplacez-le."]],
    go: ["Replace the Document", "Remplacer le document"],
  },
  "compliance.documents_received": {
    head: [["{person} sent {n}", "{person} a envoyé {n}"], ["Compliance documents came in", "Des documents de conformité sont arrivés"]],
    lead: [["You asked for them. Check them, then approve them.", "Vous les aviez demandés. Vérifiez-les, puis approuvez-les."]],
    go: ["Check the Documents", "Vérifier les documents"],
    unit: [["document", "documents"], ["document", "documents"]],
  },
  "compliance_flag.raised": {
    head: [["New compliance flags need your attention", "De nouvelles alertes de conformité à traiter"]],
    lead: [["The compliance check found something that breaks a rule. Open the flags to see what, and fix it.", "Le contrôle de conformité a relevé un écart. Ouvrez les alertes pour voir lequel et le corriger."]],
    go: ["Open Compliance Flags", "Ouvrir les alertes de conformité"],
    list: ["What was found", "Points relevés"],
  },
  "document_signature.next_link": {
    head: [["{actor} signed your {noun}", "{actor} a signé votre {noun}"], ["Your {noun} is signed on our side", "Votre {noun} est signé{e} de notre côté"], ["A document is signed on our side", "Un document est signé de notre côté"]],
    lead: [["{person} signs next. Send them their link with Send Next Link.", "La signature suivante est celle {de person}. Envoyez-lui son lien avec Envoyer le lien suivant."], ["The next link is not sent yet. Send it with Send Next Link.", "Le lien suivant n'est pas encore envoyé. Envoyez-le avec Envoyer le lien suivant."]],
    go: ["Send the Link", "Envoyer le lien"],
    variants: {
      no_right: {
        head: [["{person} cannot sign your {noun} yet", "{person} ne peut pas encore signer votre {noun}"], ["A document waits for somebody who cannot sign it", "Un document attend une personne qui ne peut pas le signer"]],
        lead: [["It is their turn, and they have no right to open or to sign it. Have the right given to them, or ask somebody else.", "C'est son tour, mais cette personne n'a pas le droit d'ouvrir ou de signer ce document. Faites-lui donner ce droit, ou demandez à quelqu'un d'autre."]],
        go: ["Open the Document", "Ouvrir le document"],
      },
    },
  },
  "document_signature.your_turn": {
    head: [["{A} needs your signature", "{A} attend votre signature"], ["A document needs your signature", "Un document attend votre signature"]],
    lead: [["{actor} asked you to sign it. Open it, read it, then sign it.", "{actor} vous demande de signer. Ouvrez le document, lisez-le, puis signez-le."], ["It is your turn: open it, read it, then sign it.", "À votre tour\u00a0: ouvrez le document, lisez-le, puis signez-le."]],
    go: ["Read and Sign", "Lire et signer"],
    variants: {
      after: { lead: [["{actor} signed. It is your turn: open it, read it, then sign it.", "{actor} a signé. À votre tour\u00a0: ouvrez le document, lisez-le, puis signez-le."], ["It is your turn: open it, read it, then sign it.", "À votre tour\u00a0: ouvrez le document, lisez-le, puis signez-le."]] },
    },
  },
  "document_signature.scanned_returned": {
    contact: true,
    head: [["{person} sent back your {noun}, signed by hand", "{person} vous renvoie votre {noun}, signé{e} à la main"], ["A copy signed by hand is back", "Un exemplaire signé à la main est de retour"]],
    lead: [["Check the signature and the stamp, then confirm it. The document is signed once you have.", "Vérifiez la signature et le cachet, puis confirmez. Le document est signé une fois que c'est fait."]],
    go: ["Check the Signed Copy", "Vérifier la copie signée"],
  },
  "document_signature.scanned_new_ip": {
    head: [["{A} was verified from a new place", "{A} a été vérifié{e} depuis un nouvel endroit"], ["A document was verified from a new place", "Un document a été vérifié depuis un nouvel endroit"]],
    lead: [["Somebody scanned its verification code for the first time from this address.", "Son code de vérification est scanné pour la première fois depuis cette adresse."]],
    go: ["Open the Signatures", "Ouvrir les signatures"],
  },
  "document_signature.scan_anomaly": {
    head: [["{A} is being verified unusually often", "{A} est vérifié{e} anormalement souvent"], ["A document is being verified unusually often", "Un document est vérifié anormalement souvent"]],
    lead: [["Its code was scanned {count} times within an hour. It may be under audit, or being shown around.", "Son code a été scanné {count} fois en une heure. Il est peut-être en cours d'audit, ou montré à plusieurs personnes."], ["It may be under audit, or being shown around.", "Il est peut-être en cours d'audit, ou montré à plusieurs personnes."]],
    go: ["Open the Signatures", "Ouvrir les signatures"],
  },

  /* ── security and system ────────────────────────────────────────────────── */
  "document_signature.disowned": {
    head: [["{person} reports a signature they did not make", "{person} signale une signature qui n'est pas la sienne"], ["Somebody reports a signature they did not make", "Une signature est contestée"]],
    lead: [["The signature is cancelled. They are signed out everywhere and must choose a new password. Please check with them.", "La signature est annulée. La personne est déconnectée partout et doit choisir un nouveau mot de passe. Merci de vérifier avec elle."]],
    go: ["Open the Users", "Ouvrir les utilisateurs"],
  },
  "notification.device_lapsed": {
    head: [["Your phone or browser no longer gets notifications", "Votre téléphone ou navigateur ne reçoit plus les notifications"]],
    lead: [["This usually happens on its own, without anybody changing anything. Open the app once to turn them back on.", "Cela arrive en général tout seul, sans que personne n'ait rien changé. Ouvrez l'application une fois pour les réactiver."]],
    go: ["Turn Them Back On", "Les réactiver"],
  },
  "ai.budget.warned": {
    head: [["Praxis AI has used 80% of this month's budget", "L'IA Praxis a utilisé 80\u00a0% du budget du mois"]],
    lead: [["At 100% it stops until {on}, or until the budget is raised.", "À 100\u00a0%, elle s'arrête jusqu'au {on}, ou jusqu'à ce que le budget soit augmenté."], ["At 100% it stops until next month, or until the budget is raised.", "À 100\u00a0%, elle s'arrête jusqu'au mois prochain, ou jusqu'à ce que le budget soit augmenté."]],
    go: ["Open AI Control", "Ouvrir le contrôle de l'IA"],
  },
  "ai.budget.reached": {
    head: [["Praxis AI has stopped: this month's budget is used up", "L'IA Praxis est arrêtée\u00a0: le budget du mois est épuisé"]],
    lead: [["It starts again on {on}. Raise the budget to start it now.", "Elle redémarre le {on}. Augmentez le budget pour la relancer maintenant."], ["Raise the budget to start it now.", "Augmentez le budget pour la relancer maintenant."]],
    go: ["Raise the Budget", "Augmenter le budget"],
  },
};

/** What the category is called in the line under the sheet, and in Preferences. */
const CATEGORY_WORDS = {
  security: ["Security", "Sécurité"],
  approvals: ["Approvals", "Approbations"],
  cash: ["Costing & Cash", "Coûts et décaissements"],
  comms: ["Mail & Messages", "E-mails et messages"],
  support: ["Support Tickets", "Tickets de support"],
  clients: ["Client activity", "Activité des clients"],
  finance: ["Finance", "Finance"],
  operations: ["Operations", "Opérations"],
  files: ["Files & Deadlines", "Dossiers et échéances"],
  tasks: ["Tasks", "Tâches"],
  notes: ["Notes & Activity", "Notes et activité"],
  mentions: ["Mentions in Notes", "Mentions dans les notes"],
  sales: ["Sales & CRM", "Ventes & CRM"],
  compliance: ["Compliance", "Conformité"],
  system: ["System", "Système"],
};

/** Why the reader got it. */
const REASONS = {
  preference: ["You get this because email is on for {category}.", "Vous recevez cet e-mail car l'envoi est activé pour «\u00a0{category}\u00a0»."],
  fallback: ["You get this by email because none of your phones or browsers could be reached.", "Vous recevez ceci par e-mail car aucun de vos appareils n'a pu être joint."],
  security: ["This is a security message. Everybody it concerns gets it.", "Ceci est un message de sécurité. Toutes les personnes concernées le reçoivent."],
  asked: ["You get this because an email was asked for on this one.", "Vous recevez cet e-mail car il a été demandé pour cette alerte."],
  device: ["We only write when your last phone or browser stops.", "Nous n'écrivons que si votre dernier appareil ne répond plus."],
  change: ["Change what you get by email", "Choisir ce que vous recevez par e-mail"],
};

module.exports = { WORDS, OPEN, CATEGORY_WORDS, REASONS };
