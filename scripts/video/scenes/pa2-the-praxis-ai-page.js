"use strict";
/**
 * Praxis LS, Praxis AI part 2: La page Praxis AI, les brouillons et les modifications (The Praxis AI page,
 * drafts and changes).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Serge Ndzana, the Finance Manager, in TEST, on the Praxis AI page: its Spaces and
 * conversations, an answer's Overview and Table, a conversation's menu; then he asks for a payment
 * reminder in Draft and reads it in the Canvas, and in Act has Praxis prepare a follow-up task, which he
 * checks and confirms. His phone shows the same page. doc/manual/praxis-ai.md, The Praxis AI Page, The
 * Answer Panel and Confirm a Change.
 *
 * Every question is answered live: the reads are the real reads of the TEST data under Serge's grants,
 * the answer, the Canvas and the card are drawn by the real product, the task is saved by the real
 * service, and only the model's choices are scripted (scripts/video/ai-ground.js). The filming server
 * runs with that script loaded:
 *
 *   node -r ./scripts/video/ai-preload.js src/server.js
 *
 * Each shot starts from the same place: Serge's question about what customers owe, asked earlier, and
 * nothing else (`fresh`: the Draft and Act questions are asked on camera, and a second copy of either in
 * the list would be a take showing). A task a take confirmed is taken away with it.
 *
 * Decided with JBS Praxis, 09/12/2026: two videos for Praxis AI, the first the panel from any screen,
 * this one the page, its conversations, the answer panel and confirming a change.
 */
const ground = require("../ground");
const aiGround = require("../ai-ground");
const { emailOf } = require("../cast");
const { soft, bring, button } = require("../helpers");

const PEOPLE = [emailOf("serge")];
const question = (mode) => aiGround.SCENES.find((s) => s.mode === mode).question;
const ASKED = question("ask");

const fresh = () => aiGround.ensureAiConversations(() => {}, { only: ["ask"] });

const ask = (s) => s.page.getByRole("textbox", { name: "Ask Praxis" });
const rail = (s) => s.page.getByRole("complementary", { name: "Spaces and conversations" });
const conversation = (s, title) => rail(s).getByRole("button", { name: new RegExp(`^${title.slice(0, 30).replace(/[?.()]/g, "\\$&")}`) }).first();
const answer = (s) => s.page.getByRole("main");
/** The conversation about what customers owe, opened off camera when a shot starts on it. */
const openAsked = async (s) => {
  await conversation(s, ASKED).click();
  await answer(s).getByRole("heading", { name: "Invoiced by Status" }).waitFor({ state: "visible", timeout: 20000 });
  await s.wait(0.8);
};
/** A new conversation in `mode`, the question typed and sent. */
const newIn = async (s, mode, q) => {
  await s.click(button(s, "New Conversation"));
  await s.wait(0.5);
  await s.click(s.page.getByRole("radio", { name: mode }));
  await s.type(ask(s), q, { delay: 28 });
  await s.wait(0.3);
  await s.key("Enter");
};

module.exports = {
  id: "pa2-the-praxis-ai-page",
  file: "Praxis-LS-08-Praxis-AI-2-FR-EN",
  meta: { title: "Praxis LS · Praxis AI, partie 2 : la page Praxis AI, les brouillons et les modifications / Praxis AI, Part 2: The Praxis AI Page", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Praxis AI, partie 2 : la page Praxis AI, les brouillons et les modifications", en: "Praxis AI, Part 2: The Praxis AI Page" }, series: "Praxis AI", part: 2, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Praxis AI · Partie 2",
    title: "La page Praxis AI",
    subtitle: "Conversations, brouillons et modifications",
    english: "The Praxis AI page: conversations, drafts and changes",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Praxis AI · Partie 2",
    title: "Merci",
    subtitle: "L'aide est toujours à portée de main : Help, la recherche et le Help Center",
    english: "Thank you. Help is always at hand: Help, search and the Help Center",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data, and Serge's one earlier conversation. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await fresh();
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo sur «Praxis AI».",
            en: "Welcome to the second video about Praxis AI." },
          { fr: "Nous y voyons la page «Praxis AI», où vos conversations sont gardées, et ce qu'une réponse peut produire : un tableau, un brouillon, une modification à confirmer.",
            en: "We look at the Praxis AI page, where your conversations are kept, and what an answer can produce: a table, a draft, a change to confirm." },
          { fr: "La première partie montre comment poser une question depuis n'importe quel écran.",
            en: "Part one shows how to ask from any screen." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Serge Ndzana, responsable financier, dans l'environnement de test. Les personnes et les données sont fictives.",
            en: "We follow Serge Ndzana, the Finance Manager, in TEST. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "La page Praxis AI",
      en: "The Praxis AI page",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        lines: [
          { fr: "La page «Praxis AI» est dans «Monitor». Elle garde toutes les conversations de Serge avec Praxis.",
            en: "The Praxis AI page is under Monitor. It keeps all of Serge's conversations with Praxis.",
            do: async (s) => { await s.wait(1); await soft(s, s.page.getByRole("link", { name: "Praxis AI", exact: true }).first()); } },
          { fr: "«New Conversation» en commence une. «Search conversations» en retrouve une par un mot de son titre.",
            en: "New Conversation starts one. Search conversations finds one by a word in its title.",
            do: async (s) => {
              await soft(s, button(s, "New Conversation"));
              await s.wait(0.6);
              await soft(s, s.page.getByRole("textbox", { name: "Search conversations" }));
            } },
          { fr: "«Spaces» : «All My Work», puis un espace par domaine que son rôle peut ouvrir.",
            en: "Spaces: All My Work, then one Space per area his role can open.",
            do: (s) => soft(s, rail(s).getByRole("button", { name: "All My Work" })) },
          { fr: "Un espace regroupe ses conversations, et oriente Praxis vers les fiches de ce domaine.",
            en: "A Space keeps its conversations together, and points Praxis at that area's records.",
            do: (s) => soft(s, rail(s).getByRole("button", { name: "Finance", exact: true })) },
          { fr: "Ses conversations sont rangées par date, la plus récente en haut. «Archived» garde celles qu'il a mises de côté.",
            en: "His conversations are sorted by date, newest first. Archived keeps the ones he put away.",
            do: async (s) => {
              const today = rail(s).getByRole("heading", { name: "Today" });
              await bring(s, today);
              await soft(s, today);
              await s.wait(0.6);
              await soft(s, rail(s).getByRole("button", { name: "Archived" }));
            } },
          { fr: "Ses conversations sont à lui : personne d'autre ne les voit dans sa liste.",
            en: "His conversations are his: nobody else sees them in their list.",
            do: (s) => soft(s, conversation(s, ASKED)) },
        ],
      }],
    },

    {
      name: "Lire une réponse",
      en: "Reading an answer",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        lines: [
          { fr: "Il rouvre la question posée plus tôt, sur ce que les clients doivent.",
            en: "He reopens the question he asked earlier, about what customers owe.",
            do: async (s) => {
              await s.wait(0.6);
              await s.click(conversation(s, ASKED));
              await answer(s).getByRole("heading", { name: "Invoiced by Status" }).waitFor({ state: "visible", timeout: 20000 });
            } },
          { fr: "«Trace», au-dessus de la réponse, montre ce que Praxis a lu pour répondre, étape par étape.",
            en: "Trace, above the answer, shows what Praxis read to answer, step by step.",
            do: (s) => soft(s, answer(s).getByText(/^Trace · \d+ steps$/).first()) },
          { fr: "Une réponse qui repose sur des chiffres s'ouvre sur «Overview» : les chiffres clés, puis un graphique.",
            en: "An answer that rests on figures opens on its Overview: the headline figures, then a chart.",
            do: async (s) => {
              const overview = answer(s).getByRole("tab", { name: "Overview" });
              await bring(s, overview, "start");
              await soft(s, overview);
            } },
          { fr: "Pointez une part du graphique pour lire sa valeur.",
            en: "Point at a part of the chart to read its value.",
            do: async (s) => {
              const chart = answer(s).getByRole("heading", { name: "Invoiced by Status" });
              await bring(s, chart);
              await soft(s, answer(s).getByText("Approved", { exact: true }).last());
            } },
          { fr: "L'onglet «Table» montre les lignes derrière les chiffres.",
            en: "The Table tab shows the rows behind the figures.",
            do: async (s) => {
              const table = answer(s).getByRole("tab", { name: "Table" });
              await bring(s, table, "start");
              await s.click(table);
            } },
          { fr: "«Download Excel» télécharge le tableau avec toutes ses lignes, pas seulement celles affichées.",
            en: "Download Excel downloads the table with all its rows, not only the ones shown.",
            do: (s) => soft(s, button(s, "Download Excel")) },
        ],
      }],
    },

    {
      name: "Gérer vos conversations",
      en: "Managing your conversations",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        lines: [
          { fr: "Chaque conversation a son menu, au bout de sa ligne.",
            en: "Each conversation has its menu, at the end of its row.",
            do: async (s) => {
              await s.wait(0.6);
              await s.hover(conversation(s, ASKED));
              await s.click(button(s, `Actions for ${ASKED}`));
            } },
          { fr: "«Pin to Top» la garde en haut, sous «Pinned». Serge l'épingle.",
            en: "Pin to Top keeps it at the top, under Pinned. Serge pins it.",
            do: async (s) => {
              await s.click(s.page.getByRole("menuitem", { name: "Pin to Top" }));
              await soft(s, rail(s).getByRole("heading", { name: "Pinned" }));
            } },
          { fr: "«Rename» lui donne un titre à lui. «Archive» la range sous «Archived».",
            en: "Rename gives it a title of his own. Archive puts it away under Archived.",
            do: async (s) => {
              await s.click(button(s, `Actions for ${ASKED}`));
              await soft(s, s.page.getByRole("menuitem", { name: "Rename" }));
              await s.wait(0.5);
              await soft(s, s.page.getByRole("menuitem", { name: "Archive" }));
            } },
          { fr: "«Delete» la retire de son historique, après confirmation.",
            en: "Delete removes it from his history, once he confirms.",
            do: async (s) => {
              await s.click(s.page.getByRole("menuitem", { name: "Delete" }));
              await soft(s, s.page.getByRole("dialog", { name: "Delete this conversation?" }));
            } },
          { fr: "«Also erase it permanently» détruit aussi ses mots, sans retour possible. Les modifications déjà confirmées restent : elles sont la trace de ce qui a été fait.",
            en: "Also erase it permanently destroys its words too, with no way back. Changes already confirmed stay: they are the record of what was done.",
            do: (s) => soft(s, s.page.getByRole("checkbox", { name: "Also erase it permanently" })) },
          { fr: "Serge la garde : il appuie sur «Cancel».",
            en: "Serge keeps it: he presses Cancel.",
            do: (s) => s.click(s.page.getByRole("dialog", { name: "Delete this conversation?" }).getByRole("button", { name: "Cancel" })) },
        ],
      }],
    },

    {
      name: "Rédiger un brouillon",
      en: "Writing a draft",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        lines: [
          { fr: "Pour un courrier, Serge commence une nouvelle conversation et choisit le mode «Draft».",
            en: "For a letter, Serge starts a new conversation and chooses the Draft mode.",
            do: async (s) => {
              await s.wait(0.6);
              await s.click(button(s, "New Conversation"));
              await s.wait(0.4);
              await s.click(s.page.getByRole("radio", { name: "Draft" }));
            } },
          { fr: "Il demande un rappel de paiement pour la facture SBX-INV-0001.",
            en: "He asks for a payment reminder for invoice SBX-INV-0001.",
            do: async (s) => {
              await s.type(ask(s), question("draft"), { delay: 28 });
              await s.wait(0.3);
              await s.key("Enter");
            } },
          { fr: "Praxis lit la facture, le client et le paiement déjà reçu, puis écrit le rappel.",
            en: "Praxis reads the invoice, the customer and the payment already received, then writes the reminder.",
            do: (s) => s.page.getByRole("button", { name: "Download the draft as a Word document" }).waitFor({ state: "visible", timeout: 40000 }) },
          { fr: "Un long brouillon s'ouvre dans le «Canvas», à droite, comme un document à part.",
            en: "A long draft opens in the Canvas, on the right, as a document of its own.",
            do: (s) => soft(s, s.page.getByRole("tab", { name: "Canvas" })) },
          { fr: "Le solde tient compte du paiement reçu. Vérifiez toujours les montants et les dates avant d'envoyer.",
            en: "The balance allows for the payment received. Always check the amounts and dates before you send it.",
            do: async (s) => {
              const due = s.page.locator('[aria-label="Answer panel"]').getByText("Balance due").first();
              await bring(s, due);
              await soft(s, due);
            } },
          { fr: "«Copy» le colle dans un e-mail. «Download as Word» en fait un document Word, au nom et au logo de votre entreprise.",
            en: "Copy pastes it into an email. Download as Word makes it a Word document, with your company's name and logo.",
            do: async (s) => {
              await soft(s, button(s, "Copy the draft"));
              await s.wait(0.6);
              await s.click(button(s, "Download the draft as a Word document"));
            } },
          { fr: "Pour le changer, il suffit de demander : plus court, ou en français.",
            en: "To change it, just ask: shorter, or in French.",
            do: (s) => soft(s, ask(s)) },
        ],
      }],
    },

    {
      name: "Confirmer une modification",
      en: "Confirming a change",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        lines: [
          { fr: "Le mode «Act» prépare une modification. Praxis ne la fait jamais lui-même : Serge la vérifie et la confirme.",
            en: "The Act mode prepares a change. Praxis never makes it itself: Serge checks it and confirms it.",
            do: async (s) => {
              await s.wait(0.6);
              await s.click(button(s, "New Conversation"));
              await s.wait(0.4);
              await s.click(s.page.getByRole("radio", { name: "Act" }));
            } },
          { fr: "Il demande une tâche : rappeler le client vendredi à dix heures, au sujet du solde.",
            en: "He asks for a task: call the customer on Friday at ten, about the balance.",
            do: async (s) => {
              await s.type(ask(s), question("act"), { delay: 28 });
              await s.wait(0.3);
              await s.key("Enter");
            } },
          { fr: "Praxis lit la facture et le client, puis répond avec une carte : «Praxis wants to», et les valeurs déjà remplies.",
            en: "Praxis reads the invoice and the customer, then answers with a card: Praxis wants to, and the values filled in.",
            do: async (s) => {
              const card = s.page.getByText("Praxis wants to").first();
              await card.waitFor({ state: "visible", timeout: 40000 });
              await bring(s, card, "start");
              await soft(s, card);
            } },
          { fr: "Il vérifie chaque valeur : le titre, puis l'échéance, jour d'abord.",
            en: "He checks every value: the title, then the due date, day first.",
            do: async (s) => {
              await soft(s, s.page.getByRole("textbox", { name: /^Title/ }));
              await s.wait(0.6);
              await soft(s, s.page.getByLabel("Due At", { exact: true }).first());
            } },
          { fr: "«Ready» : il ne manque aucune valeur obligatoire. Rien n'est enregistré avant «Confirm».",
            en: "Ready: no required value is missing. Nothing is saved before Confirm.",
            do: async (s) => {
              const confirm = s.page.getByRole("button", { name: "Confirm", exact: true }).last();
              await bring(s, confirm);
              await soft(s, s.page.getByText("Ready", { exact: true }).last());
            } },
          { fr: "Il appuie sur «Confirm». La tâche est créée en son nom, avec ses droits, et la carte le dit.",
            en: "He presses Confirm. The task is created in his name, with his permissions, and the card says so.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Confirm", exact: true }).last());
              const done = s.page.getByText(/^Done: the task is saved/).first();
              await done.waitFor({ state: "visible", timeout: 30000 });
              await bring(s, done);
            } },
          { fr: "Praxis ne prépare que ce que votre rôle permet. Quand il ne peut pas, il vous le dit.",
            en: "Praxis prepares only what your role allows. When it cannot, it tells you so.",
            do: (s) => s.wait(1) },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "serge", env: "sandbox", start: "/ai", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Serge Ndzana", subtitle: "Praxis AI" },
        lines: [
          { fr: "Sur téléphone, la page montre la conversation en cours, sur toute la largeur.",
            en: "On a phone, the page shows the current conversation, across the whole width.",
            do: (s) => s.wait(1.4) },
          { fr: "Le bouton en haut à gauche ouvre la liste des conversations.",
            en: "The button at the top left opens the list of conversations.",
            do: (s) => s.click(button(s, "Show conversations")) },
          { fr: "Il touche sa question sur les factures.",
            en: "He taps his question about the invoices.",
            do: async (s) => {
              await s.click(conversation(s, ASKED));
              await s.wait(1);
            } },
          { fr: "Le bouton à droite ouvre le panneau des réponses, par-dessus la conversation.",
            en: "The button on the right opens the answer panel, over the conversation.",
            do: async (s) => {
              await s.click(button(s, "Show answer panel"));
              await s.wait(1.2);
            } },
          { fr: "Ses onglets sont les mêmes que sur l'ordinateur.",
            en: "Its tabs are the same as on the computer.",
            do: (s) => s.wait(1.2) },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la deuxième partie de «Praxis AI».",
            en: "That wraps up part two of Praxis AI." },
          { fr: "La page «Praxis AI» garde vos conversations, par espace et par date. Leur menu les épingle, les renomme, les archive ou les supprime.",
            en: "The Praxis AI page keeps your conversations, by Space and by date. Their menu pins, renames, archives or deletes them." },
          { fr: "Une réponse s'ouvre sur ses chiffres, avec ses lignes dans «Table». Un brouillon s'ouvre dans le «Canvas», et se télécharge en Word.",
            en: "An answer opens on its figures, with its rows under Table. A draft opens in the Canvas, and downloads as Word." },
          { fr: "Une modification n'est jamais faite sans vous : vous la vérifiez, et vous appuyez sur «Confirm».",
            en: "A change is never made without you: you check it, and you press Confirm." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent, avec le passage de la vidéo qui le montre.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you, with the moment of the video that shows it." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
