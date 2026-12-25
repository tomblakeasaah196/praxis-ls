"use strict";
/**
 * The Help Center, and every way to get help (owner, 25/12/2026: "for everyone [...] And the different ways of getting
 * help Control + K, Praxis etc."): the small ⓘ, Help beside a screen, Search Help and Ask, the Help Center's folders,
 * its videos and their moments, Ctrl+K, Praxis AI, Report a Problem and its answer, then the phone.
 *
 * One story anybody can follow: Brice Mbarga wants to ask for leave and has never done it in Praxis. The same small need
 * is met by each way in turn, from the closest (the ⓘ on the screen) to the furthest (the Praxis team), so the viewer
 * learns which one to reach for. Filmed in TEST; nothing about who watched a video is shown (that part is for managers).
 *
 * The videos on screen are the real ones, published on the filming copy from the folder where the finished files are
 * (help-video-ground.js, VIDEO_LIBRARY). The questions are typed in French on purpose: Help and Praxis AI answer in the
 * language they are asked in, while the screens are in English. What the model says is written beforehand
 * (help-ai.js); the search, the sources and the reads are the product's own.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ground = require("../ground");
const help = require("../help-video-ground");
const { HOW, LATE } = require("../help-ai");
const { soft, tour, bring, button, dialog, choose } = require("../helpers");

const panel = (s) => dialog(s, "Help");
const praxis = (s) => s.page.getByRole("dialog", { name: "Praxis AI" });
const rail = (s, name) => s.page.getByRole("button", { name, exact: true }).first();
const folders = (s) => s.page.getByRole("list", { name: /^(Folders|Modules)$/ }).first();
const folder = (s, name) => folders(s).getByRole("link", { name: new RegExp(`^${name}`) }).first();
const chip = (s) => s.page.getByRole("button", { name: /^Back to Help/ }).first();
const palette = (s) => s.page.getByRole("dialog", { name: "Command palette" });
const raise = (s) => dialog(s, "Report a Problem");
const film = (s) => s.page.locator("video").first();
/** The moment 2:21 in the list beside the article about leave. */
const moment = (s) => s.page.getByRole("region", { name: "Video Moments" }).getByRole("link", { name: /02:21/ }).first();
const cue = (s, words) => s.page.locator("[data-cue] button").filter({ hasText: words }).first();

/** Help opened off camera, for a shot that starts with it open. */
const openHelp = async (s) => {
  await s.page.keyboard.press("?");
  await panel(s).waitFor({ state: "visible", timeout: 15000 });
  await s.wait(1);
};
const searchHelp = (s, words, delay = 60) => s.type(panel(s).getByRole("searchbox", { name: "Search Help" }), words, { delay });

/** The problem Brice reports, in French as he would write it, and what the Praxis team answers. */
const PROBLEM = "Mon bulletin de novembre ne se télécharge pas";
const DETAILS = "Dans My HR, Pay, j'appuie sur Download PDF et rien ne se passe.";
const ANSWER = "Merci, Brice. Nous voyons le problème et nous le corrigeons aujourd'hui.";
const WAITING = { who: "brice", kind: "BUG", status: "NEW", at: -0.02, title: PROBLEM, body: DETAILS };

/** What Brice's screen looked like, taken off camera before the take: the picture he attaches. */
const SHOT = path.join(os.tmpdir(), "praxis-hc1-screenshot.png");
const snap = async (s) => {
  await s.wait(1.5);
  fs.writeFileSync(SHOT, await s.page.screenshot({ type: "png" }));
};

const fresh = () => help.fresh();

module.exports = {
  id: "hc1-getting-help",
  file: "Praxis-LS-18-Trouver-De-L-Aide-FR-EN",
  meta: { title: "Praxis LS · Trouver de l'aide / Getting Help", artist: "JBS Praxis" },
  // Help is for everybody signed in, whatever their grants.
  help: { title: { fr: "Trouver de l'aide", en: "Getting Help" }, series: "Help Center", audience: "all" },
  opening: {
    eyebrow: "Formation Praxis LS · Help Center",
    title: "Trouver de l'aide",
    subtitle: "Le Help Center, et toutes les façons d'obtenir une réponse",
    english: "Getting help: the Help Center, and every way to get an answer",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Help Center",
    title: "Laquelle choisir ?",
    english: "Which one to choose?",
    // Written on the card as the voice says them: people will photograph it. Each name as both languages show it.
    choices: [
      { need: "Un mot que vous ne comprenez pas", name: "ⓘ", other: "le petit i, à côté du mot" },
      { need: "Comment faire quelque chose", name: "Help", other: "Aide", keys: "?" },
      { need: "Où se trouve une page, un client, un dossier", name: "Search", other: "Rechercher", keys: "Ctrl + K" },
      { need: "Une question sur votre travail", name: "Praxis AI", other: "IA Praxis" },
      { need: "Quelque chose ne marche pas", name: "Report a Problem", other: "Signaler un problème" },
    ],
    left: "smartls.praxisls.com",
  },

  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await help.ensureHelpVideoData(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue. Une question dans «Praxis LS» ? La réponse n'est jamais loin, et vous n'avez pas à attendre un collègue.",
            en: "Welcome. A question in Praxis LS? The answer is never far away, and you do not have to wait for a colleague." },
          { fr: "Cette vidéo montre toutes les façons d'obtenir de l'aide, de la plus proche à la plus complète.",
            en: "This video shows every way to get help, from the closest to the most complete." },
          { fr: "Elle est pour tout le monde, quel que soit votre métier.",
            en: "It is for everyone, whatever your job." },
          { fr: "Les écrans de cette vidéo sont en anglais. Les boutons sont donc nommés en anglais, et les principaux aussi en français.",
            en: "The screens in this video are in English. So buttons are named in English, and the main ones in French too." },
          { fr: "Si votre Praxis est en français, tout est à la même place.",
            en: "If your Praxis is in French, everything is in the same place." },
          { fr: "Nous suivons Brice Mbarga. Il veut demander un congé, et il ne l'a jamais fait dans Praxis. Les personnes et les données sont fictives.",
            en: "We follow Brice Mbarga. He wants to ask for leave, and has never done it in Praxis. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Le petit i, sur l'écran",
      en: "The small i, on the screen",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr", env: "sandbox", ground: fresh,
        lines: [
          { fr: "La première aide est déjà sur l'écran : un petit “i” dans un cercle, à côté du titre.",
            en: "The first help is already on the screen: a small i in a circle, beside the title.",
            do: async (s) => { await s.wait(1.4); await soft(s, button(s, "About this page")); } },
          { fr: "Brice appuie dessus. Une phrase dit à quoi sert la page, et qui la voit.",
            en: "Brice presses it. One sentence says what the page is for, and who sees it.",
            do: (s) => s.click(button(s, "About this page")) },
          { fr: "Il appuie encore, et la phrase se referme.",
            en: "He presses again, and the sentence closes.",
            do: (s) => s.click(button(s, "About this page")) },
          { fr: "Vous le trouvez aussi dans les formulaires, à côté des cases qui méritent une explication. Passez la souris dessus.",
            en: "You find it in forms too, beside the boxes that need explaining. Rest the mouse on it.",
            before: async (s) => { await s.go("/workspace/tasks"); await s.click(button(s, "New Task")); await dialog(s, "New Task").waitFor({ state: "visible" }); },
            do: async (s) => { await bring(s, button(s, "About personal tasks")); await soft(s, button(s, "About personal tasks")); } },
          { fr: "Ici, il explique ce que devient une tâche personnelle. Quand un mot vous arrête, cherchez d'abord le petit “i”.",
            en: "Here, it explains what a personal task means. When a word stops you, look for the small i first.",
            do: (s) => s.wait(0.5) },
        ],
      }],
    },

    {
      name: "L'aide à côté de l'écran",
      en: "Help beside the screen",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr?tab=leave", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Brice est sur «Leave», la page de ses congés. Comment faire une demande ?",
            en: "Brice is on “Leave”, the page of his days off. How does he make a request?",
            do: (s) => s.wait(1.2) },
          { fr: "Il appuie sur «Help», “Aide” en français, en bas de la barre de gauche.",
            en: "He presses “Help”, at the bottom of the bar on the left.",
            do: (s) => s.click(rail(s, "Help")) },
          { fr: "Au clavier, la touche point d'interrogation fait la même chose, sur n'importe quel écran, quand vous n'êtes pas en train d'écrire.",
            en: "On the keyboard, the question mark key does the same, on any screen, when you are not typing.",
            before: (s) => panel(s).waitFor({ state: "visible", timeout: 15000 }) },
          { fr: "«For This Screen», “Pour cet écran” : l'aide sait où il est, et montre déjà le guide de cette page.",
            en: "“For This Screen”: Help knows where he is, and already shows the guide to this page.",
            do: (s) => soft(s, panel(s).getByRole("heading", { name: "For This Screen" })) },
          { fr: "Les étapes sont numérotées. Il lit : ouvrir la page, appuyer sur «Request Leave», remplir le formulaire.",
            en: "The steps are numbered. He reads: open the page, press “Request Leave”, fill in the form.",
            do: async (s) => { await bring(s, panel(s).getByRole("list").filter({ hasText: "Request Leave" }).first()); } },
          { fr: "L'écran reste à lui : il lit à droite, et il clique à gauche. Ici, la liste de ses demandes.",
            en: "The screen stays his: he reads on the right, and clicks on the left. Here, the list of his requests.",
            do: (s) => s.click(s.page.getByRole("button", { name: "My Leave Requests", exact: true }).first()) },
          { fr: "Quand l'aide cache un bouton, la croix la referme. Il appuie sur «Request Leave».",
            en: "When Help covers a button, the cross closes it. He presses “Request Leave”.",
            do: async (s) => { await s.click(panel(s).getByRole("button", { name: "Close Help" })); await s.wait(0.8); await s.click(s.page.getByRole("main").getByRole("button", { name: "Request Leave", exact: true }).first()); } },
          { fr: "Voilà le formulaire. Brice l'a trouvé seul, en moins d'une minute.",
            en: "There is the form. Brice found it by himself, in less than a minute.",
            before: (s) => dialog(s, "Request Leave").waitFor({ state: "visible", timeout: 10000 }),
            do: async (s) => { await soft(s, dialog(s, "Request Leave").getByRole("button", { name: "Send Request" })); },
            after: (s) => s.click(dialog(s, "Request Leave").getByRole("button", { name: "Cancel", exact: true })) },
          { fr: "Il rouvre l'aide. Plus bas, «Video Moments», “Moments des vidéos” : les passages filmés sur cet écran. Nous y revenons dans un instant.",
            en: "He opens Help again. Further down, “Video Moments”: the passages of the videos filmed on this screen. We come back to them in a moment.",
            before: (s) => openHelp(s),
            do: (s) => bring(s, panel(s).getByRole("heading", { name: "Video Moments" })) },
        ],
      }],
    },

    {
      name: "Chercher, ou poser la question",
      en: "Search, or ask the question",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace", env: "sandbox", ground: fresh, setup: openHelp,
        lines: [
          { fr: "L'aide répond aussi sur tout le reste. Dans «Search Help», “Rechercher dans l'aide”, il tape un seul mot : «leave».",
            en: "Help answers about everything else too. In “Search Help”, he types one word: “leave”.",
            do: (s) => searchHelp(s, "leave", 110) },
          { fr: "Les articles d'abord, puis les moments des vidéos. Chaque ligne ouvre la réponse au bon endroit.",
            en: "The articles first, then the moments of the videos. Each line opens the answer at the right place.",
            do: (s) => tour(s, [panel(s).getByRole("link", { name: /^Request Leave/ }).first(), panel(s).getByRole("heading", { name: "Video Moments" })]) },
          { fr: "Vous ne connaissez pas le mot exact ? Écrivez une phrase, en français ou en anglais.",
            en: "You do not know the exact word? Write a sentence, in French or in English.",
            do: (s) => searchHelp(s, HOW.question, 55) },
          { fr: "Il appuie sur «Ask», “Poser la question” en français, ou sur la touche Entrée.",
            en: "He presses “Ask”, or the Enter key.",
            do: (s) => s.click(panel(s).getByRole("button", { name: "Ask", exact: true })) },
          { fr: "La réponse tient en quelques phrases, tirées du guide et des vidéos.",
            en: "The answer is a few sentences, taken from the guide and the videos.",
            before: (s) => panel(s).getByRole("heading", { name: "Answer" }).waitFor({ state: "visible", timeout: 20000 }),
            do: (s) => soft(s, panel(s).getByRole("heading", { name: "Answer" })) },
          { fr: "Après chaque phrase, un petit numéro. Les sources sont listées dessous, avec le même numéro : vous pouvez vérifier.",
            en: "After each sentence, a small number. The sources are listed below, with the same number: you can check.",
            do: (s) => soft(s, panel(s).getByRole("status").getByRole("list").getByRole("link").first()) },
          { fr: "Il appuie sur «Request Leave», et l'article s'ouvre.",
            en: "He presses “Request Leave”, and the article opens.",
            do: (s) => s.click(panel(s).getByRole("status").getByRole("list").getByRole("link", { name: /^Request Leave/ }).first()) },
          { fr: "Si l'aide n'a pas de réponse courte, elle le dit, et les résultats restent dessous. Reformulez, ou essayez un autre mot.",
            en: "If Help has no short answer, it says so, and the results stay below. Say it another way, or try another word.",
            do: (s) => s.wait(0.5) },
        ],
      }],
    },

    {
      name: "Le Help Center et ses dossiers",
      en: "The Help Center and its folders",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace", env: "sandbox", ground: fresh, setup: openHelp,
        lines: [
          { fr: "Pour lire tranquillement, tout le guide est dans le «Help Center», “Centre d'aide” en français. En bas du panneau, «Open Help Center».",
            en: "To read at your own pace, the whole guide is in the Help Center. At the bottom of the panel, “Open Help Center”.",
            do: (s) => s.click(panel(s).getByRole("link", { name: "Open Help Center" })),
            after: async (s) => { if (await panel(s).isVisible()) await s.click(panel(s).getByRole("button", { name: "Close Help" })); } },
          { fr: "Les articles sont rangés dans des dossiers. «Getting Started» d'abord : se connecter, se repérer, chercher.",
            en: "The articles are kept in folders. “Getting Started” first: signing in, finding your way, searching.",
            before: (s) => folder(s, "Getting Started").waitFor({ state: "visible", timeout: 15000 }),
            do: (s) => soft(s, folder(s, "Getting Started")) },
          { fr: "Puis un dossier pour chaque famille de la barre du haut. Vous n'y voyez que les écrans que vous pouvez ouvrir.",
            en: "Then a folder for each family of the top bar. You see only the screens you can open.",
            do: (s) => soft(s, folder(s, "Monitor")) },
          { fr: "Brice ouvre «Monitor», puis «My Workspace».",
            en: "Brice opens “Monitor”, then “My Workspace”.",
            do: async (s) => { await s.click(folder(s, "Monitor")); await s.wait(0.6); await s.click(folder(s, "My Workspace")); } },
          { fr: "Un long article est coupé en parties, une par écran. Il choisit «Leave».",
            en: "A long article is cut into parts, one for each screen. He picks “Leave”.",
            do: async (s) => { const l = s.page.getByRole("list", { name: "Articles" }).getByRole("link", { name: "Leave", exact: true }).first(); await bring(s, l); await s.click(l); } },
          { fr: "Une explication simple, une image de l'écran, puis les étapes. À la fin, «Next» ouvre la partie suivante.",
            en: "A simple explanation, a picture of the screen, then the steps. At the end, “Next” opens the next part.",
            do: async (s) => { await s.wait(1); await bring(s, s.page.getByRole("heading", { name: "Request Leave" }).first(), "start"); } },
          { fr: "Dans une étape, le nom d'un écran est un lien. Il appuie dessus : Praxis l'y emmène.",
            en: "In a step, the name of a screen is a link. He presses it: Praxis takes him there.",
            do: (s) => s.click(s.page.getByRole("main").getByRole("link", { name: /My Workspace · My HR/ }).first()) },
          { fr: "Et en bas, «Back to Help» le ramène à l'étape qu'il lisait.",
            en: "And at the bottom, “Back to Help” takes him back to the step he was reading.",
            before: (s) => chip(s).waitFor({ state: "visible", timeout: 15000 }),
            do: async (s) => { await soft(s, chip(s)); await s.wait(1.2); await s.click(chip(s)); } },
        ],
      }],
    },

    {
      name: "Les vidéos, à la bonne seconde",
      en: "Videos, at the right second",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/help/videos", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Vous préférez regarder ? L'onglet «Videos» range les vidéos de formation dans les mêmes dossiers.",
              en: "You would rather watch? The “Videos” tab keeps the training videos in the same folders.",
              do: async (s) => { await s.wait(1); await soft(s, folder(s, "Getting Started")); } },
            { fr: "Pour en trouver une, tapez dans «Search Videos» : un écran, un sujet, en français ou en anglais.",
              en: "To find one, type in “Search Videos”: a screen, a subject, in French or in English.",
              do: (s) => s.type(s.page.getByRole("searchbox", { name: "Search Videos" }), "vos RH", { delay: 90 }) },
            { fr: "Mais vous n'êtes pas obligé de tout regarder. Souvent, vous voulez voir un seul geste.",
              en: "But you do not have to watch it all. Often, you want to see one single step.",
              do: (s) => soft(s, s.page.getByRole("link", { name: /My Workspace, Part 2/ }).first()) },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/help?id=ws-my-hr-leave", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Revenons à l'article «Leave». À droite, «Video Moments» : chaque moment porte une heure. Ici, deux minutes vingt et une.",
              en: "Back to the article “Leave”. On the right, “Video Moments”: each moment carries a time. Here, two minutes twenty-one.",
              do: async (s) => { await s.wait(1.4); await soft(s, moment(s)); } },
            { fr: "Il appuie dessus. La vidéo s'ouvre à cette seconde-là, au moment où l'on demande un congé.",
              en: "He presses it. The video opens at that very second, just as leave is being requested.",
              do: (s) => s.click(moment(s)),
              after: (s) => film(s).waitFor({ state: "visible", timeout: 20000 }) },
            { fr: "Il lance la lecture. La voix est en français, et les sous-titres sont en anglais.",
              en: "He starts it. The voice is in French, and the subtitles are in English.",
              do: async (s) => { await s.click(film(s)); await s.wait(1.5); } },
            { fr: "À droite, «Transcript» : tout ce qui est dit, ligne par ligne. Un clic sur une ligne, et la vidéo y saute.",
              en: "On the right, “Transcript”: everything that is said, line by line. Click a line, and the video jumps to it.",
              do: async (s) => { await soft(s, s.page.getByRole("heading", { name: "Transcript" })); await s.wait(0.5); await s.click(cue(s, "Dates are typed day")); } },
            { fr: "Sous la vidéo, les chapitres. Et «Open This Screen» ouvre l'écran dont on parle.",
              en: "Under the video, the chapters. And “Open This Screen” opens the screen being talked about.",
              do: (s) => tour(s, [s.page.getByRole("heading", { name: "Chapters" }), s.page.getByRole("link", { name: "Open This Screen" }).first()], 0.8) },
            { fr: "Un collègue pose la même question ? «Copy Link at This Moment» copie un lien vers cette seconde précise.",
              en: "A colleague has the same question? “Copy Link at This Moment” copies a link to this exact second.",
              do: (s) => s.click(button(s, "Copy Link at This Moment")) },
          ],
        },
      ],
    },

    {
      name: "Contrôle et K : aller droit au but",
      en: "Control and K: straight to the point",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Vous savez ce que vous cherchez, mais pas où c'est ? Appuyez sur Contrôle et K, ou sur la loupe en haut.",
            en: "You know what you are looking for, but not where it is? Press Control and K, or the magnifying glass at the top.",
            do: async (s) => { await s.wait(1); await s.key("Control+k"); await palette(s).waitFor({ state: "visible" }); } },
          { fr: "Une seule recherche pour tout : les pages, les clients, les dossiers, les factures, et l'aide.",
            en: "One search for everything: pages, clients, files, invoices, and help.",
            do: (s) => soft(s, palette(s).getByRole("textbox").first()) },
          { fr: "Brice tape «congé», en français. Praxis trouve la page, même sur un écran en anglais.",
            en: "Brice types the French word for leave. Praxis finds the page, even on an English screen.",
            do: (s) => palette(s).getByRole("textbox").first().pressSequentially("congé", { delay: 120 }) },
          { fr: "«Pages» ouvre l'écran. «Help» ouvre l'article, ou le moment de la vidéo.",
            en: "“Pages” opens the screen. “Help” opens the article, or the moment of the video.",
            // The pointer stays on the box: over the list, it would choose the row it stops on.
            do: async (s) => { await s.wait(1.2); await bring(s, palette(s).getByText("Help", { exact: true }).first(), "start"); await s.wait(1.6); await bring(s, palette(s).getByText("Pages", { exact: true }).first(), "start"); } },
          { fr: "Les flèches descendent dans la liste, la touche Entrée ouvre. Vos mains ne quittent pas le clavier.",
            en: "The arrows move down the list, the Enter key opens. Your hands never leave the keyboard.",
            do: async (s) => { for (let i = 0; i < 2; i++) { await s.key("ArrowDown"); await s.wait(0.5); } for (let i = 0; i < 2; i++) await s.key("ArrowUp"); await s.wait(0.4); await s.key("Enter"); } },
          { fr: "Et si vous tapez une vraie question, la première ligne propose de la poser à «Praxis AI».",
            en: "And if you type a real question, the first line offers to ask Praxis AI.",
            before: async (s) => { await s.wait(0.8); await s.key("Control+k"); await palette(s).waitFor({ state: "visible" }); },
            do: async (s) => { await palette(s).getByRole("textbox").first().pressSequentially(LATE.question, { delay: 40 }); await s.wait(0.6); await soft(s, palette(s).getByRole("button", { name: /^Ask Praxis AI about/ })); },
            after: (s) => s.key("Escape") },
        ],
      }],
    },

    {
      name: "Praxis AI, pour vos données",
      en: "Praxis AI, for your own data",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/tasks", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Help» explique comment faire. «Praxis AI», “IA Praxis” en français, répond sur votre travail à vous.",
            en: "Help explains how to do something. Praxis AI answers about your own work.",
            do: async (s) => { await s.wait(1); await s.click(rail(s, "Praxis AI")); } },
          { fr: "Brice demande quelles sont ses tâches en retard.",
            en: "Brice asks which of his tasks are late.",
            do: async (s) => { const box = praxis(s).getByRole("textbox", { name: "Ask Praxis" }); await s.type(box, LATE.question, { delay: 40 }); await s.wait(0.3); await s.key("Enter"); } },
          { fr: "Praxis lit ses fiches, puis répond avec les titres et les dates. Vérifiez toujours un chiffre important avant de vous y fier.",
            en: "Praxis reads his records, then answers with the titles and the dates. Always check an important figure before you rely on it.",
            before: (s) => praxis(s).getByText(LATE.opens).first().waitFor({ state: "visible", timeout: 30000 }),
            do: (s) => soft(s, praxis(s).getByText(LATE.opens).first()) },
          { fr: "Il ne voit que ce que votre rôle peut ouvrir. Et rien ne change sans votre accord.",
            en: "It sees only what your role can open. And nothing changes without your agreement.",
            do: (s) => s.wait(0.6) },
          { fr: "Vous n'avez pas ce bouton ? Votre rôle ne l'inclut pas. «Search Help» et «Ask» restent à vous.",
            en: "You do not have this button? Your role does not include it. “Search Help” and “Ask” are still yours.",
            do: (s) => soft(s, rail(s, "Help")) },
        ],
      }],
    },

    {
      name: "Signaler un problème",
      en: "Reporting a problem",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/workspace/my-hr?tab=pay", env: "sandbox", ground: fresh, setup: snap,
          lines: [
            { fr: "Parfois, ce n'est pas une question : quelque chose ne marche pas. Le bulletin de Brice ne se télécharge pas.",
              en: "Sometimes it is not a question: something does not work. Brice's payslip does not download.",
              do: (s) => s.wait(1.2) },
            { fr: "Il appuie sur «Report a Problem», “Signaler un problème”, dans la barre de gauche ou en bas de l'aide.",
              en: "He presses “Report a Problem”, in the bar on the left or at the bottom of Help.",
              do: async (s) => { await s.click(rail(s, "Report a Problem")); await raise(s).waitFor({ state: "visible" }); } },
            { fr: "Il choisit «Bug», puis écrit une ligne dans «Summary», et ce qui s'est passé dans «Details».",
              en: "He picks “Bug”, then writes one line in “Summary”, and what happened in “Details”.",
              do: async (s) => {
                await choose(s, raise(s).getByRole("combobox", { name: "Type", exact: true }), "Bug: something's broken");
                await s.type(raise(s).getByRole("textbox", { name: "Summary", exact: true }), PROBLEM, { delay: 26 });
                await s.type(raise(s).getByRole("textbox", { name: "Details", exact: true }), DETAILS, { delay: 18 });
              } },
            { fr: "Il ajoute une image de son écran. C'est souvent ce qui fait gagner le plus de temps.",
              en: "He adds a picture of his screen. It is often what saves the most time.",
              do: async (s) => {
                const pick = raise(s).getByText("Choose a file", { exact: true }).first();
                await s.hover(pick);
                const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), pick.click()]);
                await chooser.setFiles(SHOT);
                await s.wait(1.2);
              } },
            { fr: "«Send to Praxis», “Envoyer à Praxis” : le message part, avec l'écran où il était.",
              en: "“Send to Praxis”: the message goes, with the screen he was on.",
              do: async (s) => { await s.click(raise(s).getByRole("button", { name: "Send to Praxis", exact: true })); await s.wait(1.4); } },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/workspace", env: "sandbox", ground: () => help.fresh({ tickets: [WAITING] }),
          async setup(s) { await ground.praxisAnswers(PROBLEM, { body: ANSWER, status: "IN_PROGRESS" }); await s.go("/workspace"); await s.wait(1); },
          lines: [
            { fr: "Plus tard, la cloche a un message pour lui. Il l'ouvre.",
              en: "Later, the bell has a message for him. He opens it.",
              do: async (s) => { await s.click(s.page.getByRole("button", { name: /^Notifications/ }).first()); await s.wait(1); } },
            { fr: "L'équipe Praxis a répondu. Un clic, et il lit la réponse, dans son ticket.",
              en: "The Praxis team has answered. One click, and he reads the answer, in his ticket.",
              do: async (s) => { await s.click(s.page.getByText("Praxis replied to your ticket").first()); await soft(s, s.page.getByRole("dialog").last().getByText(ANSWER).first(), 10000); } },
            { fr: "Tous ses tickets sont dans «Support & Feedback». Une autre vidéo leur est consacrée.",
              en: "All his tickets are in “Support & Feedback”. Another video is all about them.",
              do: async (s) => { await s.key("Escape"); await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Support & Feedback" }).first()); } },
          ],
        },
      ],
    },

    {
      name: "Sur votre téléphone",
      en: "On your phone",
      shots: [{
        kind: "phone", as: "brice", start: "/workspace/my-hr", env: "sandbox", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "La même aide, dans la poche" },
        lines: [
          { fr: "Sur le téléphone, tout est dans le bouton rond, en bas à droite.",
            en: "On the phone, everything is in the round button, bottom right.",
            do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("button", { name: /^Quick actions/ }).first()); } },
          { fr: "«Help» et «Praxis AI» sont là, sous le pouce. Il touche «Help».",
            en: "“Help” and “Praxis AI” are there, under the thumb. He taps “Help”.",
            do: async (s) => { await s.wait(1.6); await s.click("Help"); await panel(s).waitFor({ state: "visible", timeout: 15000 }); } },
          { fr: "L'aide monte du bas de l'écran, déjà ouverte à la bonne page. «Report a Problem» est tout en bas.",
            en: "Help rises from the bottom of the screen, already open at the right page. “Report a Problem” is at the very bottom.",
            do: async (s) => { await s.wait(2.4); await soft(s, panel(s).getByRole("button", { name: "Report a Problem" }).first()); } },
          { fr: "Il cherche de la même façon. Il touche un résultat, et l'article s'ouvre en grand.",
            en: "He searches in the same way. He taps a result, and the article opens full screen.",
            do: async (s) => { await searchHelp(s, "leave", 110); await s.wait(1.2); await s.click(panel(s).getByRole("link", { name: /^Request Leave/ }).first()); } },
          { fr: "En haut, la loupe remplace Contrôle et K. Et le petit “i” s'ouvre d'un doigt.",
            en: "At the top, the magnifying glass replaces Control and K. And the small i opens with a finger.",
            before: (s) => s.go("/workspace/my-hr"),
            do: async (s) => { await s.wait(0.8); await s.click(button(s, "About this page")); } },
        ],
      }],
    },

    {
      name: "Laquelle choisir ?",
      en: "Which one to choose?",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Pour vous en souvenir : un mot que vous ne comprenez pas ? Le petit “i”.",
            en: "To help you remember: a word you do not understand? The small i." },
          { fr: "Comment faire quelque chose ? «Help», ou la touche point d'interrogation.",
            en: "How to do something? Help, or the question mark key." },
          { fr: "Où se trouve une page, un client, un dossier ? Contrôle et K.",
            en: "Where a page, a client or a file is? Control and K." },
          { fr: "Une question sur votre travail ? «Praxis AI». Quelque chose ne marche pas ? «Report a Problem».",
            en: "A question about your work? Praxis AI. Something does not work? Report a Problem." },
          { fr: "Essayez aujourd'hui : ouvrez l'écran que vous utilisez le plus, et appuyez sur la touche point d'interrogation. Merci d'avoir regardé.",
            en: "Try it today: open the screen you use the most, and press the question mark key. Thank you for watching." },
        ],
      }],
    },
  ],
};
