"use strict";
/**
 * Praxis LS, Smart Comms part 1: Discuter et appeler vos collègues (Chat and call your colleagues).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Brice Mbarga, the Import Operations Lead, through the morning of the Kribi container, the one
 * doc/manual/smart-comms.md pictures: he reads his chats, answers Serge, replies to Nadège in the Kribi
 * Imports group and reacts, looks at the group's menu, starts a conversation with Patrick, then reviews the
 * summary of his call with Nadège and sends it to their conversation. The Calls page lists his calls; his
 * phone shows Chat.
 *
 * Filmed on the real clock: the comms morning (`ground.ensureCommsData`) is moved so that its 10:00 is a few
 * minutes before each shot (`anchor`), so "12m" in the list and the times in a conversation agree with the
 * clock. No call is placed on camera: a call needs a colleague on another device to answer it, and the
 * chapter's Call a Colleague names every control instead.
 *
 * Every shot starts from the same place: `fresh` calls `ground.resetCommsTakes`, which takes away what a
 * take sent (messages, the posted summary, the conversation with Patrick, reactions) and puts the summary
 * back to waiting for review.
 *
 * Decided with JBS Praxis, 09/12/2026: two videos for Smart Comms, this one Chat and Calls, the second Mail,
 * the Client Inbox and Email Setup.
 */
/* global window */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["brice", "nadege", "carine", "serge", "patrick", "josiane"].map(emailOf);

/** The morning's 10:00, a few minutes ago: what the conversations are timed around. */
const anchor = () => new Date(Date.now() - 4 * 60000);
/** Brice's takes undone and the morning moved onto now, before he is signed in. */
const fresh = async () => {
  await ground.resetCommsTakes(() => {});
  await ground.ensureCommsData(() => {}, { anchor: anchor() });
  await ground.steady({ anchor: anchor() });
};
/** "Allow This Device to Ring for Calls" asked and answered once, off camera: it is the browser's question, not the lesson. */
const quiet = async (s) => {
  await s.page.evaluate(() => window.localStorage.setItem("praxis.call-ring-prompt-dismissed", "1"));
  await s.page.reload();
  await s.wait(2.5);
};

/** A conversation in the list, by the name it carries. */
const chat = (s, name) => s.page.getByRole("button", { name: new RegExp(`^[A-Z]{2} ${name}`) }).first();
/** One message, by its words: the innermost row that holds them and its own buttons. */
const message = (s, words) => s.page.locator("div")
  .filter({ has: s.page.getByText(words, { exact: true }) })
  .filter({ has: s.page.getByRole("button", { name: "Reply to this message" }) })
  .last();
const composer = (s) => s.page.getByRole("textbox", { name: "Write a message" });
const into = (s, loc, block = "center") => bring(s, loc, block);

const TO_SERGE = "Thank you Serge. I am releasing the delivery order now.";
const TO_NADEGE = "Yes: the truck from Transports Wouri is booked for Thursday at 07:00.";
const TO_PATRICK = "Good morning Patrick. The Kribi container is delivered on Thursday at 07:00.";
const PHONE_LINE = "The driver has the delivery order.";

module.exports = {
  id: "sc1-chat-and-calls",
  file: "Praxis-LS-05-Smart-Comms-1-FR-EN",
  meta: { title: "Praxis LS · Smart Comms, partie 1 : discuter et appeler vos collègues / Smart Comms, Part 1: Chat and Calls", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Communications, partie 1 : discuter et appeler vos collègues", en: "Smart Comms, Part 1: Chat and Calls" }, series: "Smart Comms", part: 1, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Smart Comms · Partie 1",
    title: "Discuter et appeler vos collègues",
    subtitle: "Chat et Calls",
    english: "Chat and call your colleagues: Chat and Calls",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Smart Comms · Partie 1",
    title: "Merci",
    subtitle: "L'aide est toujours à portée de main : Help, la recherche et le Help Center",
    english: "Thank you. Help is always at hand: Help, search and the Help Center",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data, the comms morning, and no earlier take. */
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
          { fr: "Bienvenue dans la première vidéo sur «Smart Comms», l'espace où votre entreprise communique.",
            en: "Welcome to the first video about Smart Comms, where your company talks." },
          { fr: "Nous y voyons «Chat», pour écrire à vos collègues, et «Calls», pour les appeler.",
            en: "We look at Chat, to write to your colleagues, and Calls, to call them." },
          { fr: "La deuxième partie présente «Mail», le «Client Inbox» et «Email Setup».",
            en: "Part two covers Mail, the Client Inbox and Email Setup." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Brice Mbarga, responsable des opérations d'import. Les personnes et les données sont fictives.",
            en: "We follow Brice Mbarga, the Import Operations Lead. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Vos conversations",
      en: "Your conversations",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms", ground: fresh, setup: quiet,
        lines: [
          { fr: "«Smart Comms» est dans «Monitor». Brice est sur l'onglet «Chat».",
            en: "Smart Comms is under Monitor. Brice is on the Chat tab.",
            do: async (s) => { await s.wait(1); await soft(s, s.page.getByRole("link", { name: "Chat", exact: true }).first()); } },
          { fr: "Les onglets du haut sont ceux que votre rôle peut ouvrir. Vous n'en avez peut-être pas cinq.",
            en: "The tabs at the top are the ones your role can open. You may not have all five.",
            do: (s) => soft(s, s.page.getByRole("navigation", { name: "Comms sections" })) },
          { fr: "À gauche, «Chats» : ses conversations, la plus récente en haut. Le chiffre compte celles qu'il n'a pas lues.",
            en: "On the left, Chats: his conversations, newest first. The number counts the ones he has not read.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Chats" })) },
          { fr: "Chaque ligne donne le nom, l'heure du dernier message, ses premiers mots, et ce qui reste à lire.",
            en: "Each row gives the name, the time of the last message, its first words, and what is left to read.",
            do: (s) => soft(s, chat(s, "Serge Ndzana")) },
          { fr: "Le groupe «Kribi Imports» est épinglé en haut. Un point avant un nom veut dire que la personne est en ligne.",
            en: "The Kribi Imports group is pinned at the top. A dot before a name means the person is online.",
            do: (s) => soft(s, chat(s, "Kribi Imports")) },
          { fr: "«Missed voice call» : Carine l'a appelé hier, et personne n'a répondu.",
            en: "“Missed voice call”: Carine called him yesterday, and nobody answered.",
            do: (s) => soft(s, s.page.getByText("Missed voice call").first()) },
          { fr: "Il ouvre la conversation avec Serge. Elle s'affiche à côté de la liste, et passe en lue.",
            en: "He opens the conversation with Serge. It shows beside the list, and is marked read.",
            do: (s) => s.click(chat(s, "Serge Ndzana")) },
          { fr: "Serge confirme que l'acompte est payé. Brice répond dans «Write a message», et appuie sur Entrée.",
            en: "Serge confirms the deposit is paid. Brice answers in “Write a message”, and presses Enter.",
            do: async (s) => {
              await s.type(composer(s), TO_SERGE, { delay: 32 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Une coche : envoyé. Deux coches : reçu. Deux coches de couleur : lu.",
            en: "One tick: sent. Two ticks: delivered. Two coloured ticks: read.",
            do: (s) => soft(s, message(s, TO_SERGE)) },
        ],
      }],
    },

    {
      name: "Un groupe",
      en: "A group",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms", ground: fresh, setup: quiet,
        lines: [
          { fr: "Dans le groupe «Kribi Imports», toute l'équipe suit le conteneur de Kribi.",
            en: "In the Kribi Imports group, the whole team follows the Kribi container.",
            do: async (s) => { await s.wait(0.8); await s.click(chat(s, "Kribi Imports")); } },
          { fr: "Chaque message porte le nom de qui l'a écrit. Nadège a répondu à un message de Serge : il est cité au-dessus.",
            en: "Each message carries its writer's name. Nadège answered one of Serge's messages: it is quoted above hers.",
            do: (s) => soft(s, s.page.getByText("Thanks Serge. Brice, can we deliver on Thursday?")) },
          { fr: "Brice veut répondre à cette question-là. Il pointe le message, et appuie sur «Reply to this message».",
            en: "Brice wants to answer that question. He points at the message, and presses “Reply to this message”.",
            do: async (s) => {
              const m = message(s, "Thanks Serge. Brice, can we deliver on Thursday?");
              await s.hover(m);
              await s.wait(0.5);
              await s.click(m.getByRole("button", { name: "Reply to this message" }));
            } },
          { fr: "La question s'affiche au-dessus de sa réponse. Il écrit, et envoie.",
            en: "The question shows above his answer. He writes, and sends.",
            do: async (s) => {
              await s.type(composer(s), TO_NADEGE, { delay: 30 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Pour réagir, il pointe un message, et choisit l'un des six visages. Un second clic retire la réaction.",
            en: "To react, he points at a message, and picks one of the six faces. A second click takes it back.",
            do: async (s) => {
              const m = message(s, "If the inspection is clear by noon, yes.");
              await into(s, m);
              await s.hover(m);
              await s.wait(0.6);
              await s.click(m.getByRole("button", { name: "👍" }));
            } },
          { fr: "«Message actions», les trois points, propose «Forward», «Star», «Message Info», et pour ses propres messages, «Edit» et «Delete».",
            en: "“Message actions”, the three dots, offers Forward, Star, Message Info, and for his own messages, Edit and Delete.",
            do: async (s) => {
              const m = message(s, TO_NADEGE);
              await into(s, m);
              await s.hover(m);
              await s.wait(0.4);
              await s.click(m.getByRole("button", { name: "Message actions" }));
              await s.wait(2.2);
              await s.page.keyboard.press("Escape");
            } },
          { fr: "«Add to Message», le plus, joint un fichier, une fiche de Praxis comme une facture, ou un emoji.",
            en: "“Add to Message”, the plus, attaches a file, a Praxis record such as an invoice, or an emoji.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Add to Message" })) },
          { fr: "Le micro enregistre une note vocale. Tous les membres de la conversation peuvent ouvrir ses fichiers.",
            en: "The microphone records a voice note. Everyone in the conversation can open its files.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Record a voice note" })) },
          { fr: "En haut à droite, «Conversation Options».",
            en: "At the top right, “Conversation Options”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Conversation Options" })) },
          { fr: "Tout le monde peut épingler, couper les notifications avec «Mute», ou quitter le groupe avec «Leave Group».",
            en: "Everyone can pin, silence notifications with Mute, or leave the group with “Leave Group”.",
            do: async (s) => {
              await soft(s, s.page.getByRole("menuitem", { name: "Mute" }));
              await s.wait(0.6);
              await soft(s, s.page.getByRole("menuitem", { name: "Leave Group" }));
            } },
          { fr: "Brice a créé ce groupe : lui seul peut le renommer, et ajouter ou retirer des personnes.",
            en: "Brice created this group: only he can rename it, and add or remove people.",
            do: async (s) => {
              await soft(s, s.page.getByRole("menuitem", { name: "Rename Group" }));
              await s.wait(0.6);
              await soft(s, s.page.getByRole("menuitem", { name: "Add People" }));
              await s.wait(0.8);
              await s.page.keyboard.press("Escape");
            } },
        ],
      }],
    },

    {
      name: "Nouvelle conversation",
      en: "A new conversation",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms", ground: fresh, setup: quiet,
        lines: [
          { fr: "Brice n'a encore jamais écrit à Patrick, le directeur général. Il appuie sur «New».",
            en: "Brice has never written to Patrick, the managing director. He presses “New”.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("button", { name: "New Conversation" })); } },
          { fr: "Il cherche un collègue par son nom, et le coche.",
            en: "He searches for a colleague by name, and ticks him.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Conversation" });
              await s.type(d.getByRole("textbox", { name: "Search colleagues" }), "Patrick", { delay: 70 });
              await s.wait(0.6);
              await s.click(d.getByRole("checkbox", { name: /Patrick Etoundi/ }));
            } },
          { fr: "Une seule personne : «Start Chat» ouvre une conversation directe. Avec plusieurs, on donne un nom au groupe et on appuie sur «Start Group».",
            en: "One person: “Start Chat” opens a direct conversation. With several, you name the group and press “Start Group”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Conversation" });
              await soft(s, d.getByRole("button", { name: "Start Chat" }));
              await s.wait(0.6);
              await s.click(d.getByRole("button", { name: "Start Chat" }));
            } },
          { fr: "La conversation est vide. Il écrit le premier message.",
            en: "The conversation is empty. He writes the first message.",
            do: async (s) => {
              await s.type(composer(s), TO_PATRICK, { delay: 30 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Si une conversation existe déjà avec cette personne, «Start Chat» l'ouvre, sans en créer une seconde.",
            en: "If a conversation with that person already exists, “Start Chat” opens it, without making a second one.",
            do: (s) => soft(s, chat(s, "Patrick Etoundi")) },
        ],
      }],
    },

    {
      name: "Appels et résumés",
      en: "Calls and summaries",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms", ground: fresh, setup: quiet,
        lines: [
          { fr: "Dans une conversation directe, «Start a voice call», en haut, appelle le collègue par Internet.",
            en: "In a direct conversation, “Start a voice call”, at the top, calls the colleague over the internet.",
            do: async (s) => {
              await s.wait(0.8);
              await s.click(chat(s, "Nadège Tchouameni"));
              await s.wait(0.8);
              await soft(s, s.page.getByRole("button", { name: "Start a voice call" }));
            } },
          { fr: "Pendant l'appel : «Mute» pour couper le micro, un filtre contre le bruit du parc, «Minimise Call» pour continuer à travailler, et «End Call».",
            en: "During the call: Mute for the microphone, a filter for yard noise, “Minimise Call” to keep working, and “End Call”." },
          { fr: "Brice a appelé Nadège tout à l'heure. L'appel est dans la conversation, avec sa durée.",
            en: "Brice called Nadège a little earlier. The call is in the conversation, with its length.",
            do: (s) => soft(s, s.page.getByText("Outgoing voice call, 4 min").last()) },
          { fr: "L'appel était enregistré. Praxis en a tiré un résumé, que Brice doit relire avant qu'il parte : «Review & Send».",
            en: "The call was recorded. Praxis wrote a summary from it, which Brice reviews before it goes: “Review & Send”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Review & Send" })) },
          { fr: "«Summary» : ce qui a été dit, qu'il peut corriger. «English» ou «French» le réécrit dans l'autre langue.",
            en: "“Summary”: what was said, which he can correct. English or French rewrites it in the other language.",
            do: async (s) => {
              await into(s, s.page.getByRole("textbox", { name: "Summary" }), "start");
              await soft(s, s.page.getByRole("textbox", { name: "Summary" }));
              await s.wait(0.6);
              await soft(s, s.page.getByRole("radiogroup", { name: "Summary Language" }));
            } },
          { fr: "«Key Points» : les phrases importantes, citées telles qu'elles ont été dites, jamais traduites.",
            en: "“Key Points”: the sentences that matter, quoted as spoken, never translated.",
            do: (s) => soft(s, s.page.getByRole("group", { name: "Key Points" })) },
          { fr: "«Follow-Ups» : qui fait quoi, et pour quand. La deuxième tâche n'a pas de date : il tape celle de demain, jour d'abord.",
            en: "“Follow-Ups”: who does what, and by when. The second one has no date: he types tomorrow's, day first.",
            do: async (s) => {
              const due = s.page.getByRole("textbox", { name: "Due date of follow-up 2" });
              await into(s, due);
              const t = new Date(Date.now() + 25 * 3600 * 1000);
              const dmy = `${String(t.getUTCDate()).padStart(2, "0")}/${String(t.getUTCMonth() + 1).padStart(2, "0")}/${t.getUTCFullYear()}`;
              await s.type(due, dmy, { delay: 80 });
            } },
          { fr: "Il appuie sur «Send to Conversation». Le résumé est publié pour eux deux.",
            en: "He presses “Send to Conversation”. The summary is posted for them both.",
            do: async (s) => {
              const send = s.page.getByRole("button", { name: "Send to Conversation" });
              await into(s, send);
              await s.click(send);
            } },
          { fr: "Rien ne part sans lui : «Discard» l'aurait abandonné, après confirmation.",
            en: "Nothing leaves without him: Discard would have dropped it, after he confirmed.",
            do: (s) => s.wait(1.5) },
        ],
      }],
    },

    {
      name: "La liste des appels",
      en: "The calls list",
      shots: [{
        kind: "desktop", as: "brice", start: "/comms/calls", ground: fresh, setup: quiet,
        lines: [
          { fr: "L'onglet «Calls» liste tous ses appels, passés et reçus.",
            en: "The Calls tab lists all his calls, made and received.",
            do: (s) => soft(s, s.page.getByRole("table").first()) },
          { fr: "Pour chacun : avec qui, quand, la durée, l'issue, et où en est le résumé.",
            en: "For each: who with, when, how long, the outcome, and where the summary stands.",
            do: async (s) => { await soft(s, s.page.getByRole("columnheader", { name: "Outcome" })); await s.wait(0.6); await soft(s, s.page.getByRole("columnheader", { name: "Summary" })); } },
          { fr: "«Summary to Review» : un résumé attend Brice. «Missed» : un appel sans réponse, sans durée.",
            en: "“Summary to Review”: a summary is waiting for Brice. “Missed”: a call nobody answered, with no length.",
            do: async (s) => { await soft(s, s.page.getByRole("cell", { name: "Summary to Review" }).first()); await s.wait(0.6); await soft(s, s.page.getByRole("cell", { name: "Missed" }).first()); } },
          { fr: "Le nom ouvre la fiche de l'appel, avec son résumé et sa transcription.",
            en: "The name opens the call's record, with its summary and its transcript.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Serge Ndzana" }).first()) },
          { fr: "«Show Transcript» montre chaque mot de l'appel, côte à côte.",
            en: "“Show Transcript” shows every word of the call, side by side.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Show Transcript" })) },
          { fr: "De retour sur «Calls», «Call Settings» permet à cet appareil de sonner même quand Praxis n'est pas à l'écran.",
            en: "Back on Calls, “Call Settings” lets this device ring even when Praxis is not on screen.",
            do: async (s) => {
              await s.click(s.page.getByRole("link", { name: "Calls", exact: true }).first());
              await s.wait(1);
              await soft(s, s.page.getByRole("link", { name: "Call Settings" }));
            } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "brice", start: "/comms", ground: fresh, setup: quiet,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "Chat" },
        lines: [
          { fr: "Sur son téléphone, la liste des conversations remplit l'écran.",
            en: "On his phone, the list of conversations fills the screen.",
            do: async (s) => { await s.wait(1.4); await soft(s, s.page.getByRole("heading", { name: "Chats" })); } },
          { fr: "Il touche le groupe «Kribi Imports».",
            en: "He taps the Kribi Imports group.",
            do: (s) => s.click(chat(s, "Kribi Imports")) },
          { fr: "Il écrit, et touche Entrée.",
            en: "He writes, and taps Enter.",
            do: async (s) => {
              await s.type(composer(s), PHONE_LINE, { delay: 45 });
              await s.wait(0.3);
              await s.page.keyboard.press("Enter");
            } },
          { fr: "Sur téléphone, on garde le doigt sur un message pour ses actions.",
            en: "On a phone, you press and hold a message for its actions.",
            do: (s) => soft(s, message(s, PHONE_LINE)) },
          { fr: "«Back to chats», en haut, revient à la liste.",
            en: "“Back to chats”, at the top, goes back to the list.",
            do: async (s) => { await s.wait(0.6); await s.click(s.page.getByRole("button", { name: "Back to chats" })); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la première partie de «Smart Comms».",
            en: "That wraps up part one of Smart Comms." },
          { fr: "Dans «Chat», vous écrivez à un collègue ou à un groupe, vous répondez à un message précis, et vous partagez fichiers et fiches.",
            en: "In Chat, you write to a colleague or a group, answer one message in particular, and share files and records." },
          { fr: "Un appel enregistré vous laisse un résumé à relire, que vous envoyez dans la conversation.",
            en: "A recorded call leaves you a summary to review, which you send to the conversation." },
          { fr: "La deuxième partie présente «Mail», le «Client Inbox» et «Email Setup».",
            en: "Part two covers Mail, the Client Inbox and Email Setup." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent, avec le passage de la vidéo qui le montre.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you, with the moment of the video that shows it." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
