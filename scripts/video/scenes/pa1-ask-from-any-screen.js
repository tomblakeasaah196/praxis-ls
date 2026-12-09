"use strict";
/**
 * Praxis LS, Praxis AI part 1: Demander à Praxis AI depuis n'importe quel écran (Ask Praxis AI from any screen).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Serge Ndzana, the Finance Manager, in TEST: he opens the Praxis AI panel on the Finance
 * screen, reads what it shows, types a question about what customers owe and reads the answer; then he
 * asks the same way from the search box, and from his phone. doc/manual/praxis-ai.md, Ask From Any Screen.
 *
 * The question is typed on camera and answered live: the reads are the real reads of the TEST data under
 * Serge's grants, the figures, chart and buttons are drawn by the real answer builder, and only the
 * model's choices are scripted, by the scene the Help Center pictures use (scripts/video/ai-ground.js).
 * The filming server runs with that script loaded:
 *
 *   node -r ./scripts/video/ai-preload.js src/server.js
 *
 * Decided with JBS Praxis, 09/12/2026: two videos for Praxis AI, this one the panel from any screen, the
 * second the Praxis AI page, its conversations, the answer panel and confirming a change.
 */
const ground = require("../ground");
const aiGround = require("../ai-ground");
const { emailOf } = require("../cast");
const { soft, bring, button, heading } = require("../helpers");

const PEOPLE = [emailOf("serge")];
const QUESTION = aiGround.SCENES.find((s) => s.mode === "ask").question;

/** Serge's TEST conversations cleared, so the panel and the page hold nothing a take left behind. */
const fresh = () => aiGround.ensureAiConversations(() => {}, { only: [] });

const ask = (s) => s.page.getByRole("textbox", { name: "Ask Praxis" });
const panel = (s) => s.page.getByRole("dialog", { name: "Praxis AI" });
/** The answer has finished drawing: its chart is on screen. */
const answered = (s) => panel(s).getByRole("heading", { name: "Invoiced by Status" });

/** The panel opened off camera, for a shot that starts with it open. */
const openPanel = async (s) => {
  await s.page.getByRole("button", { name: "Praxis AI", exact: true }).first().click();
  await ask(s).waitFor({ state: "visible", timeout: 15000 });
  await s.wait(0.8);
};

module.exports = {
  id: "pa1-ask-from-any-screen",
  file: "Praxis-LS-07-Praxis-AI-1-FR-EN",
  meta: { title: "Praxis LS · Praxis AI, partie 1 : demander depuis n'importe quel écran / Praxis AI, Part 1: Ask From Any Screen", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Praxis AI, partie 1 : demander depuis n'importe quel écran", en: "Praxis AI, Part 1: Ask From Any Screen" }, series: "Praxis AI", part: 1, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Praxis AI · Partie 1",
    title: "Demander à Praxis AI",
    subtitle: "Depuis n'importe quel écran",
    english: "Ask Praxis AI from any screen",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Praxis AI · Partie 1",
    title: "Merci",
    subtitle: "L'aide est toujours à portée de main : Help, la recherche et le Help Center",
    english: "Thank you. Help is always at hand: Help, search and the Help Center",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data, and no conversation a take left. */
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
          { fr: "Bienvenue dans la première vidéo sur «Praxis AI», l'assistant qui connaît le travail de votre entreprise.",
            en: "Welcome to the first video about Praxis AI, the assistant that knows your company's work." },
          { fr: "Il répond à partir des fiches de Praxis : ce que vos clients vous doivent, les dossiers en retard, qui est en congé.",
            en: "It answers from the records in Praxis: what customers owe you, which files are late, who is on leave." },
          { fr: "Ici, nous l'interrogeons depuis l'écran où vous travaillez. La deuxième partie présente la page «Praxis AI».",
            en: "Here we ask it from the screen you are working on. Part two covers the Praxis AI page." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Serge Ndzana, responsable financier, dans l'environnement de test. Les personnes et les données sont fictives.",
            en: "We follow Serge Ndzana, the Finance Manager, in TEST. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Le panneau Praxis AI",
      en: "The Praxis AI panel",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/finance", ground: fresh,
        lines: [
          { fr: "Serge est sur l'écran «Finance». Il appuie sur «Praxis AI», dans la barre de gauche.",
            en: "Serge is on the Finance screen. He presses Praxis AI, in the bar on the left.",
            do: async (s) => {
              await s.wait(1);
              await s.click(s.page.getByRole("button", { name: "Praxis AI", exact: true }).first());
            } },
          { fr: "Le panneau s'ouvre par-dessus son travail. Il commence une nouvelle conversation à chaque fois.",
            en: "The panel opens over his work. It starts a new conversation every time.",
            do: (s) => soft(s, panel(s).getByRole("heading", { name: "Praxis AI" })) },
          { fr: "En bas, «Viewing» montre l'écran où il se trouve. Il part avec sa question : «ceci» veut dire ce qu'il regarde.",
            en: "At the bottom, Viewing shows the screen he is on. It goes with his question: “this” means what he is looking at.",
            do: (s) => soft(s, panel(s).getByText("Viewing: Finance")) },
          { fr: "La petite croix à côté pose la question sans l'écran.",
            en: "The little cross beside it asks without the screen.",
            do: (s) => soft(s, button(s, "Stop using Finance as context")) },
          { fr: "Au-dessus, des questions qu'on pose souvent sur ce genre d'écran. Un appui suffit pour en poser une.",
            en: "Above, questions people often ask on this kind of screen. One press asks it.",
            do: (s) => soft(s, panel(s).getByRole("button", { name: "What's overdue?" })) },
          { fr: "Sous la zone de saisie : l'espace où Praxis cherche d'abord, ici «Finance», puis le mode de réponse.",
            en: "Under the box: the Space Praxis looks in first, here Finance, then the answer mode.",
            do: async (s) => {
              await soft(s, button(s, "Scope: Finance"));
              await s.wait(0.6);
              await soft(s, s.page.getByRole("radiogroup", { name: "Answer mode" }));
            } },
          { fr: "«Ask» pour une réponse, «Draft» pour un courrier, «Analyse» pour les tendances, «Act» pour préparer une modification.",
            en: "Ask for an answer, Draft for a letter, Analyse for trends, Act to prepare a change.",
            do: (s) => soft(s, s.page.getByRole("radio", { name: "Act" })) },
          { fr: "En haut, «Open full page» emmène la conversation sur la page «Praxis AI», et «New Conversation» repart de zéro.",
            en: "At the top, Open full page takes the conversation to the Praxis AI page, and New Conversation starts again.",
            do: async (s) => {
              await soft(s, button(s, "Open this conversation in the full page"));
              await s.wait(0.6);
              await soft(s, button(s, "Start a new conversation"));
            } },
        ],
      }],
    },

    {
      name: "Poser une question",
      en: "Asking a question",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/finance", ground: fresh, setup: openPanel,
        lines: [
          { fr: "Serge tape sa question, en anglais ou en français, et appuie sur Entrée.",
            en: "Serge types his question, in English or in French, and presses Enter.",
            do: async (s) => {
              await s.type(ask(s), QUESTION, { delay: 30 });
              await s.wait(0.3);
              await s.key("Enter");
            } },
          { fr: "Pendant que Praxis travaille, il dit ce qu'il lit : les factures, l'échéancier, les encaissements.",
            en: "While Praxis works, it says what it is reading: the invoices, the ageing, the receipts.",
            do: (s) => panel(s).getByText("Your customers owe").first().waitFor({ state: "visible", timeout: 30000 }) },
          { fr: "Puis la réponse s'écrit : six millions huit cent quarante-sept mille cinq cents francs restent dus, sur une seule facture.",
            en: "Then the answer writes itself out: 6 847 500 XAF is still owed, on a single invoice.",
            do: async (s) => {
              await answered(s).waitFor({ state: "visible", timeout: 30000 });
              await soft(s, panel(s).getByText("6 847 500 XAF").first());
            } },
          { fr: "Les chiffres clés sont comptés à partir des fiches, pas estimés. Le graphique montre les mêmes chiffres.",
            en: "The headline figures are counted from the records, not estimated. The chart shows the same figures.",
            do: async (s) => {
              await bring(s, answered(s));
              await soft(s, answered(s));
            } },
          { fr: "«Open Invoices» ouvre l'écran d'où viennent les chiffres. Praxis ne propose que les écrans que votre rôle peut ouvrir.",
            en: "Open Invoices opens the screen the figures came from. Praxis offers only screens your role can open.",
            do: async (s) => {
              const open = panel(s).getByRole("link", { name: "Open Invoices" });
              await bring(s, open);
              await soft(s, open);
            } },
          { fr: "Dessous, deux ou trois questions pour continuer. Un appui pose la suivante.",
            en: "Below, two or three questions to carry on. One press asks the next.",
            do: (s) => soft(s, panel(s).getByRole("button", { name: "Draft a reminder for the overdue invoice" })) },
          { fr: "«Based on» liste ce que la réponse a lu. Chaque bouton l'ouvre.",
            en: "Based on lists what the answer read. Each button opens it.",
            do: (s) => soft(s, panel(s).getByText("Based on")) },
          { fr: "Sous la réponse : «Copy», «Listen» pour l'écouter, «Ask again», et le pouce pour dire si elle était bonne.",
            en: "Under the answer: Copy, Listen to hear it, Ask again, and the thumbs to say whether it was good.",
            do: async (s) => {
              for (const name of ["Copy", "Listen", "Ask again", "Good answer"]) {
                await soft(s, panel(s).getByRole("button", { name, exact: true }));
                await s.wait(0.35);
              }
            } },
          { fr: "Pour aller plus loin, il tape la question suivante : Praxis se souvient de la conversation.",
            en: "To go further, he types the next question: Praxis remembers the conversation.",
            do: (s) => soft(s, ask(s)) },
        ],
      }],
    },

    {
      name: "Depuis la recherche",
      en: "From search",
      shots: [{
        kind: "desktop", as: "serge", env: "sandbox", start: "/finance", ground: fresh,
        lines: [
          { fr: "Autre chemin : Contrôle et K ouvre la recherche, depuis n'importe quel écran.",
            en: "Another way: Control and K opens search, from any screen.",
            do: async (s) => { await s.wait(0.8); await s.key("Control+k"); } },
          { fr: "Il y tape sa question. Une question passe en premier : «Ask Praxis AI about», puis sa question.",
            en: "He types his question there. A question comes first: Ask Praxis AI about, then his question.",
            do: async (s) => {
              await s.page.getByRole("dialog").getByRole("textbox").first().pressSequentially(QUESTION, { delay: 30 });
              await s.wait(0.6);
              await soft(s, s.page.getByRole("button", { name: /^Ask Praxis AI about/ }));
            } },
          { fr: "Entrée, et le panneau s'ouvre avec la question déjà posée.",
            en: "Enter, and the panel opens with the question already asked.",
            do: async (s) => {
              await s.key("Enter");
              await panel(s).getByText("Your customers owe").first().waitFor({ state: "visible", timeout: 30000 });
            } },
          { fr: "La réponse est la même. Le panneau se ferme avec «Close», ou la touche Échap.",
            en: "The answer is the same. The panel closes with Close, or the Escape key.",
            do: async (s) => {
              await answered(s).waitFor({ state: "visible", timeout: 30000 });
              await soft(s, button(s, "Close"));
              await s.wait(0.8);
              await s.key("Escape");
            } },
          { fr: "Un seul panneau est ouvert à la fois : ouvrir «Help» ferme Praxis AI, et l'inverse.",
            en: "Only one panel is open at a time: opening Help closes Praxis AI, and the other way round.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Help", exact: true }).first()) },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "serge", env: "sandbox", start: "/finance", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Serge Ndzana", subtitle: "Praxis AI" },
        lines: [
          { fr: "Sur téléphone, Praxis AI est dans «Quick actions», le bouton rond au-dessus de la barre.",
            en: "On a phone, Praxis AI is in Quick actions, the round button above the bar.",
            do: async (s) => { await s.wait(1.2); await s.click(button(s, "Quick actions (drag to move)")); } },
          { fr: "Il touche «Praxis AI». Le panneau prend tout l'écran.",
            en: "He taps Praxis AI. The panel fills the screen.",
            do: async (s) => {
              await s.click(s.page.getByText("Praxis AI", { exact: true }).last());
              await ask(s).waitFor({ state: "visible", timeout: 15000 });
            } },
          { fr: "Le mode de réponse tient dans un seul bouton : un appui pour le changer.",
            en: "The answer mode is one button: a tap changes it.",
            do: (s) => s.wait(1) },
          { fr: "Il pose sa question, et la réponse arrive comme sur l'ordinateur.",
            en: "He asks his question, and the answer arrives as on the computer.",
            do: async (s) => {
              await s.type(ask(s), QUESTION, { delay: 30 });
              await s.page.keyboard.press("Enter");
              await panel(s).getByText("Your customers owe").first().waitFor({ state: "visible", timeout: 30000 });
            } },
          { fr: "Il fait défiler pour lire les chiffres et le graphique.",
            en: "He scrolls to read the figures and the chart.",
            do: async (s) => {
              await answered(s).waitFor({ state: "visible", timeout: 30000 });
              await bring(s, answered(s));
            } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la première partie de «Praxis AI».",
            en: "That wraps up part one of Praxis AI." },
          { fr: "Depuis n'importe quel écran, «Praxis AI» ouvre le panneau, et l'écran part avec votre question.",
            en: "From any screen, Praxis AI opens the panel, and the screen goes with your question." },
          { fr: "Praxis lit les fiches que votre rôle peut ouvrir, et dit d'où viennent ses chiffres. Vérifiez un chiffre avant de vous y fier.",
            en: "Praxis reads the records your role can open, and says where its figures came from. Check a figure before you rely on it." },
          { fr: "La deuxième partie présente la page «Praxis AI» : vos conversations, les brouillons, et les modifications à confirmer.",
            en: "Part two covers the Praxis AI page: your conversations, drafts, and changes to confirm." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent, avec le passage de la vidéo qui le montre.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you, with the moment of the video that shows it." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
