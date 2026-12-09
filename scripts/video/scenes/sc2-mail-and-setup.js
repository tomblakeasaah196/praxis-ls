"use strict";
/**
 * Praxis LS, Smart Comms part 2: Votre courrier, vos clients et votre messagerie (Mail, the Client Inbox and
 * Email Setup).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * The same morning as part 1 (doc/manual/smart-comms.md): Nadège Tchouameni reads a client's mail about the
 * deposit invoice in her own mailbox, starts a reply and looks at the team's operations@ mailbox; Brice
 * Mbarga answers the client waiting in the Client Inbox; Josiane Ekambi, the administrator, shows Email
 * Setup's My Mailbox and Company Mail; Brice's My Signature closes it, and his phone shows the Client Inbox.
 *
 * No mail leaves: the sample mailboxes point at an invented mail host, so the reply is written and shown,
 * and its Send is described rather than pressed. Filmed on the real clock, as part 1 (`anchor`).
 *
 * Every shot starts from the same place: `fresh` calls `ground.resetCommsTakes` (the client answer, the
 * reply kept as a draft) and `ground.ensureCommsData`, which puts the client mail back to unread.
 *
 * Decided with JBS Praxis, 09/12/2026: two videos for Smart Comms; Mail labels removed, so none is shown.
 */
/* global window */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["brice", "nadege", "carine", "serge", "patrick", "josiane"].map(emailOf);

const anchor = () => new Date(Date.now() - 4 * 60000);
const fresh = async () => {
  await ground.resetCommsTakes(() => {});
  await ground.ensureCommsData(() => {}, { anchor: anchor() });
  await ground.steady({ anchor: anchor() });
};
/** "Allow This Device to Ring for Calls" answered once, off camera. */
const quiet = async (s) => {
  await s.page.evaluate(() => window.localStorage.setItem("praxis.call-ring-prompt-dismissed", "1"));
  await s.page.reload();
  await s.wait(2.5);
};
const into = (s, loc, block = "center") => bring(s, loc, block);
/** A conversation in Mail's list, by its sender. */
const mail = (s, from) => s.page.getByRole("button", { name: new RegExp(`^${from} `) }).first();
/** A client in the Client Inbox's list. */
const client = (s, name) => s.page.getByRole("button", { name: new RegExp(`^${name} `) }).first();

const REPLY = "Good morning Estelle,\n\nI confirm the amount of 3 781 500 XAF for the Kribi container.";
const TO_CLIENT = "Good morning. The container is delivered on Thursday at 07:00, and the driver will call your gatekeeper 30 minutes before.";

module.exports = {
  id: "sc2-mail-and-setup",
  file: "Praxis-LS-06-Smart-Comms-2-FR-EN",
  meta: { title: "Praxis LS · Smart Comms, partie 2 : votre courrier, vos clients et votre messagerie / Smart Comms, Part 2: Mail, Client Inbox and Email Setup", artist: "JBS Praxis" },
  help: { title: { fr: "Smart Comms, partie 2 : votre courrier, vos clients et votre messagerie", en: "Smart Comms, Part 2: Mail, Client Inbox and Email Setup" }, series: "Smart Comms", part: 2, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Smart Comms · Partie 2",
    title: "Votre courrier, vos clients et votre messagerie",
    subtitle: "Mail, Client Inbox et Email Setup",
    english: "Your mail, your clients and your mailbox: Mail, Client Inbox and Email Setup",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Smart Comms · Partie 2",
    title: "Merci",
    subtitle: "L'aide est toujours à portée de main : Help, la recherche et le Help Center",
    english: "Thank you. Help is always at hand: Help, search and the Help Center",
    left: "smartls.praxisls.com",
  },

  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.resetCommsTakes(log);
    await ground.ensureCommsData(log, { anchor: anchor() });
    await ground.steady({ anchor: anchor() });
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo sur «Smart Comms».",
            en: "Welcome to the second video about Smart Comms." },
          { fr: "Nous y voyons «Mail», votre courrier de travail, le «Client Inbox», où vos clients vous écrivent, et «Email Setup», qui relie votre boîte et construit votre signature.",
            en: "We look at Mail, your work email, the Client Inbox, where your clients write to you, and Email Setup, which connects your mailbox and builds your signature." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais. Les personnes et les données sont fictives.",
            en: "The application stays in English, and button names are spoken in English. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Le courrier",
      en: "Mail",
      shots: [{
        kind: "desktop", as: "nadege", start: "/comms/mail", ground: fresh, setup: quiet,
        lines: [
          { fr: "Nadège Tchouameni, directrice des opérations, ouvre l'onglet «Mail».",
            en: "Nadège Tchouameni, the Operations Manager, opens the Mail tab.",
            do: (s) => s.wait(1) },
          { fr: "«Mailbox» choisit la boîte qu'elle lit : la sienne, ou une boîte d'équipe qu'on lui a confiée.",
            en: "“Mailbox” chooses the mailbox she reads: her own, or a team mailbox she was given.",
            do: (s) => soft(s, s.page.getByRole("combobox", { name: "Mailbox" })) },
          { fr: "Dessous, les dossiers. «Notices» garde à part le courrier automatique, comme les avis d'arrivée des navires.",
            en: "Below, the folders. Notices keeps automatic mail apart, such as vessel arrival notices.",
            do: (s) => soft(s, s.page.locator('[aria-label="Mail folders"] button:has-text("Notices")').first()) },
          { fr: "En gras, un message non lu : Estelle Ngo Bikai, une cliente. Elle l'ouvre.",
            en: "In bold, an unread message: Estelle Ngo Bikai, a client. She opens it.",
            do: async (s) => { await soft(s, mail(s, "Estelle Ngo Bikai")); await s.wait(0.6); await s.click(mail(s, "Estelle Ngo Bikai")); } },
          { fr: "Le bouclier vert, «Verified Sender», dit que l'adresse de l'expéditeur a été vérifiée.",
            en: "The green shield, “Verified Sender”, says the sender's address checked out.",
            do: (s) => soft(s, s.page.getByRole("img", { name: "Verified Sender" }).first()) },
          { fr: "Estelle demande de confirmer le montant de l'acompte. Nadège appuie sur «Reply».",
            en: "Estelle asks her to confirm the deposit amount. Nadège presses “Reply”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Reply", exact: true })) },
          { fr: "Le destinataire et l'objet sont déjà remplis. Elle écrit sa réponse.",
            en: "The recipient and the subject are already filled in. She writes her answer.",
            do: async (s) => {
              const body = s.page.getByRole("textbox", { name: "Message body" });
              await into(s, body);
              await s.click(body);
              for (const [i, part] of REPLY.split("\n").entries()) {
                if (i) await s.page.keyboard.press("Enter");
                if (part) await s.page.keyboard.type(part, { delay: 28 });
              }
            } },
          { fr: "«Send» l'envoie, avec sa signature. Pendant quelques secondes, elle peut encore l'annuler.",
            en: "“Send” sends it, with her signature. For a few seconds, she can still undo it.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Send", exact: true })) },
          { fr: "Ici, elle le garde pour plus tard : «Close» le range dans «Drafts».",
            en: "Here, she keeps it for later: Close puts it in Drafts.",
            do: (s) => s.click(s.page.getByRole("region", { name: "Compose a message" }).getByRole("button", { name: "Close" })) },
          { fr: "En haut de la conversation : «Archive» la sort de la boîte de réception, et «Mark Unread» la remet en non lue, pour elle seule.",
            en: "At the top of the conversation: Archive takes it out of the Inbox, and “Mark Unread” makes it unread again, for her alone.",
            do: async (s) => {
              await into(s, s.page.getByRole("button", { name: "Mark Unread" }), "start");
              await soft(s, s.page.getByRole("button", { name: "Archive" }).last());
              await s.wait(0.6);
              await soft(s, s.page.getByRole("button", { name: "Mark Unread" }));
            } },
          { fr: "«Conversation actions» la range dans un dossier, la relie à un dossier d'opérations ou à un client, ou en fait une tâche.",
            en: "“Conversation actions” moves it to a folder, links it to an operations file or a client, or turns it into a task.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Conversation actions" }));
              await s.wait(2.4);
              await s.page.keyboard.press("Escape");
            } },
          { fr: "Elle passe à la boîte de l'équipe, operations@. Toutes les personnes de l'équipe y lisent le même courrier.",
            en: "She switches to the team's mailbox, operations@. Everyone on the team reads the same mail there.",
            do: async (s) => {
              const box = s.page.getByRole("combobox", { name: "Mailbox" });
              const value = await box.locator("option", { hasText: "operations@" }).first().getAttribute("value");
              await s.hover(box);
              await box.selectOption(value);
              await s.wait(1.2);
            } },
          { fr: "Une demande de devis est arrivée. Ce qu'elle lit reste non lu pour ses collègues.",
            en: "A quote request has arrived. What she reads stays unread for her colleagues.",
            do: async (s) => { await soft(s, mail(s, "Paul Abanda")); await s.wait(0.5); await s.click(mail(s, "Paul Abanda")); } },
          { fr: "«Compose», en haut, écrit un nouveau message, et la recherche trouve un courrier par ses mots, son expéditeur ou son objet.",
            en: "“Compose”, at the top, writes a new message, and search finds mail by its words, its sender or its subject.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: "Compose" })); await s.wait(0.6); await soft(s, s.page.getByRole("textbox", { name: /Search mail/ }).first()); } },
        ],
      }],
    },

    {
      name: "Les clients",
      en: "The Client Inbox",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms/clients", env: "sandbox", ground: fresh, setup: quiet,
        lines: [
          { fr: "Le «Client Inbox» reçoit les messages que vos clients écrivent depuis leur portail. Brice l'ouvre, en mode TEST, où sont les clients d'exemple.",
            en: "The Client Inbox receives the messages your clients write from their portal. Brice opens it, in TEST, where the sample clients are.",
            do: (s) => s.wait(1) },
          { fr: "«Waiting» : les clients qui ont écrit en dernier, et attendent une réponse. «Mine» : ceux qu'il suit. «All» : tous.",
            en: "“Waiting”: the clients who wrote last, and are waiting for an answer. “Mine”: the ones he looks after. “All”: every one.",
            do: async (s) => {
              await soft(s, s.page.getByRole("radio", { name: /^Waiting/ }));
              await s.wait(0.5);
              await soft(s, s.page.getByRole("radio", { name: /^Mine/ }));
              await s.wait(0.5);
              await soft(s, s.page.getByRole("radio", { name: /^All/ }));
            } },
          { fr: "Brasseries du Cameroun attend une réponse. Il l'ouvre.",
            en: "Brasseries du Cameroun is waiting for an answer. He opens it.",
            do: (s) => s.click(client(s, "Brasseries du Cameroun SA")) },
          { fr: "Chaque client a une conversation générale, et une par dossier dont il a parlé. Ici, le dossier SBX-2026-0001.",
            en: "Each client has a general conversation, and one for each file it wrote about. Here, file SBX-2026-0001.",
            do: async (s) => { await soft(s, s.page.getByRole("tab", { name: "General" })); await s.wait(0.6); await soft(s, s.page.getByRole("tab", { name: "SBX-2026-0001" })); } },
          { fr: "Le client veut la date de livraison, et que le chauffeur appelle son gardien. Brice répond dans «Reply to the client», et envoie.",
            en: "The client wants the delivery date, and the driver to call their gatekeeper. Brice answers in “Reply to the client”, and sends.",
            do: async (s) => {
              await s.type(s.page.getByRole("textbox", { name: "Reply to the client…" }), TO_CLIENT, { delay: 26 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Sa réponse apparaît dans le portail du client, et Brasseries du Cameroun quitte «Waiting». L'ouvrir ne suffisait pas : il fallait répondre.",
            en: "His answer appears in the client's portal, and Brasseries du Cameroun leaves Waiting. Opening it was not enough: it needed an answer.",
            do: async (s) => { await s.wait(1); await soft(s, s.page.getByRole("radio", { name: /^Waiting/ })); } },
          { fr: "«Conversation Info» montre le chargé de compte du client, et qui est prévenu de ses messages.",
            en: "“Conversation Info” shows the client's account manager, and who is told about their messages.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Conversation Info" }));
              await s.wait(2.2);
              await s.page.keyboard.press("Escape");
            } },
        ],
      }],
    },

    {
      name: "Relier une boîte mail",
      en: "Connecting a mailbox",
      shots: [{
        kind: "desktop", as: "josiane", start: "/comms/setup", env: "sandbox", ground: fresh, setup: quiet,
        lines: [
          { fr: "«Email Setup» relie votre boîte mail à Praxis. Josiane Ekambi, l'administratrice, l'ouvre.",
            en: "Email Setup connects your mailbox to Praxis. Josiane Ekambi, the administrator, opens it.",
            do: (s) => s.wait(1) },
          { fr: "«My Mailbox» : elle n'a pas encore relié la sienne. «Connect My Mailbox» le fait.",
            en: "“My Mailbox”: she has not connected hers yet. “Connect My Mailbox” does it.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Connect My Mailbox" })) },
          { fr: "La fenêtre demande où est la messagerie de l'entreprise : «Sign In with Microsoft», «Sign In with Zoho», ou «Use Your Own Mail Server».",
            en: "The window asks where the company's email is: “Sign In with Microsoft”, “Sign In with Zoho”, or “Use Your Own Mail Server”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog").last();
              for (const name of ["Sign In with Microsoft", "Sign In with Zoho", "Use Your Own Mail Server"]) {
                await soft(s, d.getByRole("button", { name }));
                await s.wait(0.5);
              }
            } },
          { fr: "Avec Microsoft ou Zoho, on se connecte chez eux, sans taper de mot de passe dans Praxis. Une voie que l'entreprise n'a pas ouverte le dit, comme Microsoft ici.",
            en: "With Microsoft or Zoho, you sign in with them, without typing a password in Praxis. A route the company has not opened says so, as Microsoft does here.",
            do: (s) => soft(s, s.page.getByText(/Microsoft 365 mailboxes are not switched on/).first()) },
          { fr: "Avec son propre serveur, on tape son adresse et son mot de passe, et on vérifie les serveurs. Le courrier arrive dans «Mail» en une ou deux minutes.",
            en: "With your own server, you type your address and password, and check the servers. Mail arrives in Mail within a minute or two.",
            do: async (s) => { await s.wait(1); await s.page.keyboard.press("Escape"); } },
          { fr: "«Shared Mailboxes You Can Work» : les boîtes d'équipe qu'on lui a confiées, et ce qu'elle peut y faire. Ici, «Manager».",
            en: "“Shared Mailboxes You Can Work”: the team mailboxes she was given, and what she may do in each. Here, Manager.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Shared Mailboxes You Can Work" })); await soft(s, s.page.getByRole("heading", { name: "Shared Mailboxes You Can Work" })); } },
          { fr: "Un responsable voit «People», pour ajouter ou retirer qui travaille la boîte.",
            en: "A manager sees People, to add or remove who works the mailbox.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "People" }).first()) },
          { fr: "L'administratrice a aussi «Company Mail» : toutes les boîtes de l'entreprise.",
            en: "The administrator also has Company Mail: every mailbox of the company.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "Company Mail" }), "start"); await s.click(s.page.getByRole("button", { name: "Company Mail" })); } },
          { fr: "«Not Set Up Yet» propose les adresses d'équipe qu'une entreprise de logistique tient d'habitude. «New Shared Mailbox» en crée une.",
            en: "“Not Set Up Yet” suggests the team addresses a logistics company usually runs. “New Shared Mailbox” creates one.",
            do: async (s) => { await soft(s, s.page.getByText("Not Set Up Yet").first()); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "New Shared Mailbox" })); } },
          { fr: "«Mailboxes» donne l'état de chacune : «Healthy», «Needs a Look» ou «Not Working», avec la raison.",
            en: "“Mailboxes” gives each one's state: Healthy, “Needs a Look” or “Not Working”, with the reason.",
            do: (s) => soft(s, s.page.getByRole("cell", { name: "Healthy" }).first()) },
          { fr: "«Sending Addresses» dit de quelle adresse chaque partie de Praxis envoie. «Change» en choisit une autre.",
            en: "“Sending Addresses” says which address each part of Praxis sends from. Change picks another.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Sending Addresses" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Sending Addresses" })); } },
        ],
      }],
    },

    {
      name: "Votre signature",
      en: "Your signature",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms/setup", env: "sandbox", ground: fresh, setup: quiet,
        lines: [
          { fr: "Brice ouvre aussi «Email Setup». Son rôle n'a pas le courrier : il n'y voit que «My Signature».",
            en: "Brice opens Email Setup too. His role has no Mail: he sees only My Signature.",
            do: (s) => s.wait(1) },
          { fr: "«Your Details» vient des RH : son nom et son poste. Un changement là-bas arrive tout seul dans son prochain courrier.",
            en: "“Your Details” comes from HR: his name and job title. A change there reaches his next email on its own.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Your Details" })) },
          { fr: "«What You Can Set» : ses téléphones, enregistrés dans sa fiche du personnel.",
            en: "“What You Can Set”: his phone numbers, saved to his staff record.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "What You Can Set" })) },
          { fr: "«Some details are missing» dit ce qui manque à sa signature, avec un lien vers l'endroit où le remplir.",
            en: "“Some details are missing” says what his signature lacks, with a link to where it is filled in.",
            do: (s) => soft(s, s.page.getByText("Some details are missing").first()) },
          { fr: "«Live Preview» montre la signature, en anglais ou en français.",
            en: "“Live Preview” shows the signature, in English or in French.",
            do: async (s) => {
              await into(s, s.page.getByRole("heading", { name: "Live Preview" }), "start");
              await s.click(s.page.getByRole("radio", { name: "French" }).or(s.page.getByRole("button", { name: "French", exact: true })).first());
              await s.wait(1.6);
              await s.click(s.page.getByRole("radio", { name: "English" }).or(s.page.getByRole("button", { name: "English", exact: true })).first());
            } },
          { fr: "Le courrier envoyé depuis Praxis la porte déjà. Pour Outlook ou Gmail, «Copy Signature» la copie, à coller dans leurs réglages.",
            en: "Mail sent from Praxis already carries it. For Outlook or Gmail, “Copy Signature” copies it, to paste in their settings.",
            do: async (s) => { const b = s.page.getByRole("button", { name: "Copy Signature" }); await into(s, b); await soft(s, b); } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "brice", start: "/comms/clients", env: "sandbox", ground: fresh, setup: quiet,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "Client Inbox" },
        lines: [
          { fr: "Sur son téléphone, le «Client Inbox» montre les clients qui attendent.",
            en: "On his phone, the Client Inbox shows the clients who are waiting.",
            do: async (s) => { await s.wait(1.4); await soft(s, s.page.getByRole("radio", { name: /^Waiting/ })); } },
          { fr: "Il touche Total Energies, qui demande si l'inspection en douane est faite.",
            en: "He taps Total Energies, which asks whether the customs inspection is done.",
            do: (s) => s.click(client(s, "Total Energies Marketing CM")) },
          { fr: "Il répond, et touche Entrée.",
            en: "He answers, and taps Enter.",
            do: async (s) => {
              await s.type(s.page.getByRole("textbox", { name: "Reply to the client…" }), "Yes, it was cleared this morning.", { delay: 45 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Le client lit la réponse dans son portail.",
            en: "The client reads the answer in their portal.",
            do: (s) => s.wait(1.5) },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la deuxième partie de «Smart Comms», et pour toute la section.",
            en: "That wraps up part two of Smart Comms, and the whole section." },
          { fr: "Dans «Mail», vous lisez et répondez à votre courrier, et à celui de votre équipe.",
            en: "In Mail, you read and answer your mail, and your team's." },
          { fr: "Le «Client Inbox» garde vos clients en attente jusqu'à ce que quelqu'un leur réponde.",
            en: "The Client Inbox keeps your clients waiting until someone answers them." },
          { fr: "«Email Setup» relie votre boîte, et construit votre signature.",
            en: "Email Setup connects your mailbox, and builds your signature." },
          { fr: "La première partie présentait «Chat» et «Calls».",
            en: "Part one covered Chat and Calls." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent, avec le passage de la vidéo qui le montre.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you, with the moment of the video that shows it." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
