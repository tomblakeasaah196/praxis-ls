"use strict";
/**
 * Praxis LS, Monitor part 2: Signaler un problème (Support & Feedback).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the screen
 * reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * The owner's words for this video (09/12/2026): people must learn to use support and feedback very well,
 * so anyone can report an anomaly and it is fixed quickly. It follows Brice Mbarga, the Import Operations
 * Lead: he meets a problem on Operations Files and reports it from the rail with a screenshot, finds his
 * company's tickets on Support & Feedback, reads and answers a thread, is told when Praxis answers (the
 * answer is given on camera through the platform's own service, `ground.praxisAnswers`, so his bell rings
 * as it does for a real one), rates a fix, and sees the other doors: the account menu and Help. His phone
 * reports a problem from the account menu.
 *
 * Every shot starts from the same tickets: `fresh` puts the sample back (`ground.ensureSupportData`) and
 * takes away what a take sent, answered or rated, and the notifications it rang.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft } = require("../helpers");

const PEOPLE = ["brice"].map(emailOf);

/** The tickets' "now", a few minutes ago, so "today" in the list is today. */
const anchor = () => new Date(Date.now() - 4 * 60000);
const fresh = () => ground.ensureSupportData(() => {}, { anchor: anchor() });

/** The problem Brice reports on camera, and the one Praxis answers in chapter 5. */
const PROBLEM = "The container number disappears after I save a file";
const DETAILS = "On Operations Files, I type the container number and press Save. When I open the file again, it is empty.";
const WAITING = { who: "brice", kind: "BUG", status: "NEW", at: -0.02, title: PROBLEM, body: DETAILS };
const ANSWER = "Thank you, Brice. We can see it on our side. We are fixing it today and will tell you here.";
const REPLY = "Thank you, it prints the right date now.";

/** What Brice's screen looked like, taken off camera before the take: the screenshot he attaches. */
const SHOT = path.join(os.tmpdir(), "praxis-mt2-screenshot.png");
const snap = async (s) => {
  await s.wait(1.5);
  fs.writeFileSync(SHOT, await s.page.screenshot({ type: "png" }));
};

const raise = (s) => s.page.getByRole("dialog", { name: "Report a Problem" }).last();
const row = (s, title) => s.page.getByText(title, { exact: true }).first();

module.exports = {
  id: "mt2-support",
  file: "Praxis-LS-08-Support-Feedback-FR-EN",
  meta: { title: "Praxis LS · Monitor, partie 2 : signaler un problème / Monitor, Part 2: Support & Feedback", artist: "JBS Praxis" },
  /** Every signed-in person may report a problem, so every signed-in person may watch how. */
  help: { title: { fr: "Monitor, partie 2 : signaler un problème", en: "Monitor, Part 2: Support & Feedback" }, series: "Monitor", part: 2, parts: 2, audience: "all" },
  opening: {
    eyebrow: "Formation Praxis LS · Monitor · Partie 2",
    title: "Signaler un problème",
    subtitle: "Support & Feedback",
    english: "Report a problem: Support & Feedback",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Monitor · Partie 2",
    title: "Merci",
    subtitle: "Quelque chose ne marche pas ? «Report a Problem», tout de suite",
    english: "Thank you. Something not working? Report a Problem, right away",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and the sample tickets. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.ensureSupportData(log, { anchor: anchor() });
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo sur «Monitor» : «Support & Feedback».",
            en: "Welcome to the second video about Monitor: Support & Feedback." },
          { fr: "Quelque chose ne marche pas ? Signalez-le tout de suite, depuis l'écran où cela arrive. Plus tôt Praxis le sait, plus tôt c'est corrigé.",
            en: "Something not working? Report it right away, from the screen where it happens. The sooner Praxis knows, the sooner it is fixed." },
          { fr: "Tout le monde peut signaler un problème, et tout le monde voit les tickets de l'entreprise.",
            en: "Everyone can report a problem, and everyone sees the company's tickets." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Brice Mbarga, responsable des opérations d'import. Les personnes et les données sont fictives.",
            en: "We follow Brice Mbarga, the Import Operations Lead. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Signaler un problème",
      en: "Reporting a problem",
      shots: [{
        kind: "desktop", as: "brice", start: "/operations/files", env: "sandbox", ground: fresh, setup: snap,
        lines: [
          { fr: "Brice est sur «Operations Files». Le numéro de conteneur qu'il a saisi a disparu.",
            en: "Brice is on Operations Files. The container number he typed has disappeared.",
            do: (s) => s.wait(1.5) },
          { fr: "Il ne cherche pas qui appeler : il appuie sur «Report a Problem», dans la barre de gauche.",
            en: "He does not look for someone to call: he presses “Report a Problem”, in the bar on the left.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Report a Problem", exact: true }).first()); await s.wait(1); } },
          { fr: "La fenêtre s'ouvre par-dessus l'écran. L'écran où il est part avec le ticket.",
            en: "The window opens over the screen. The screen he is on is sent with the ticket.",
            do: (s) => soft(s, raise(s)) },
          { fr: "Dans «Type», il choisit «Bug», car quelque chose ne marche pas.",
            en: "In Type, he picks Bug, because something does not work.",
            do: async (s) => {
              const type = raise(s).getByRole("combobox", { name: "Type", exact: true });
              await s.hover(type);
              await type.selectOption({ label: "Bug: something's broken" });
            } },
          { fr: "«Urgent», c'est quand le travail est bloqué maintenant. «Feature», c'est une idée d'amélioration.",
            en: "Urgent is when work is blocked right now. Feature is an idea for an improvement." },
          { fr: "Dans «Summary», une ligne qui dit le problème.",
            en: "In Summary, one line that says what is wrong.",
            do: (s) => s.type(raise(s).getByRole("textbox", { name: "Summary", exact: true }), PROBLEM, { delay: 30 }) },
          { fr: "Dans «Details», ce qui s'est passé, et ce qu'il attendait.",
            en: "In Details, what happened, and what he expected.",
            do: (s) => s.type(raise(s).getByRole("textbox", { name: "Details", exact: true }), DETAILS, { delay: 18 }) },
          { fr: "Une image vaut mieux qu'une longue explication. Il ajoute une capture d'écran dans «Screenshots».",
            en: "A picture beats a long explanation. He adds a screenshot in Screenshots.",
            do: async (s) => {
              const pick = raise(s).getByText("Choose a file", { exact: true }).first();
              await s.hover(pick);
              const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), pick.click()]);
              await chooser.setFiles(SHOT);
            } },
          { fr: "L'aperçu apparaît, avec son pourcentage, puis «Upload complete». On peut aussi coller une image avec «Paste an image».",
            en: "The preview appears, with its percentage, then “Upload complete”. You can also paste an image with “Paste an image”.",
            do: (s) => s.wait(2) },
          { fr: "Il appuie sur «Send to Praxis».",
            en: "He presses “Send to Praxis”.",
            do: (s) => s.click(raise(s).getByRole("button", { name: "Send to Praxis", exact: true })) },
          { fr: "Un message confirme l'envoi : Praxis répond dans le ticket et dans ses notifications. «Open» ouvre le ticket.",
            en: "A message confirms it was sent: Praxis answers in the ticket and in his notifications. “Open” opens the ticket.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("button", { name: "Open", exact: true }).last()); await s.wait(1.6); } },
        ],
      }],
    },

    {
      name: "Les tickets de l'entreprise",
      en: "Your company's tickets",
      shots: [{
        kind: "desktop", as: "brice", start: "/support", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Support & Feedback», dans «Monitor», liste tous les tickets de l'entreprise, les plus récents en haut.",
            en: "Support & Feedback, under Monitor, lists every ticket of the company, newest first.",
            do: async (s) => { await s.wait(1); await soft(s, s.page.getByRole("heading", { name: "Support & Feedback" }).first()); } },
          { fr: "Pour chacun : le résumé, le type, le statut, qui l'a envoyé, le jour, et la note.",
            en: "For each: the summary, the type, the status, who sent it, the day, and the rating.",
            do: async (s) => { await soft(s, s.page.getByText("Raised By", { exact: true }).first()); } },
          { fr: "Les statuts : «New», «Received», «In Progress», «Resolved» et «Declined».",
            en: "The statuses: New, Received, In Progress, Resolved and Declined.",
            do: (s) => soft(s, s.page.getByText("In Progress", { exact: true }).first()) },
          { fr: "Les chiffres du haut filtrent la liste. Il appuie sur «Open» : seulement ce qui n'est pas encore réglé.",
            en: "The figures at the top filter the list. He presses Open: only what is not settled yet.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Show open tickets" })); await s.wait(1.2); } },
          { fr: "Il appuie encore pour tout revoir, et cherche «proforma» dans «Search tickets».",
            en: "He presses it again to see everything, and searches for proforma in “Search tickets”.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Show open tickets" }));
              await s.wait(0.6);
              await s.type(s.page.getByRole("searchbox", { name: "Search tickets" }), "proforma", { delay: 60 });
              await s.wait(1);
            } },
        ],
      }],
    },

    {
      name: "Lire et répondre",
      en: "Reading and answering",
      shots: [{
        kind: "desktop", as: "brice", start: "/support", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Il ouvre son ticket sur la facture proforma.",
            en: "He opens his ticket about the proforma.",
            do: async (s) => { await s.wait(0.8); await s.click(row(s, "The proforma PDF prints the wrong due date")); await s.wait(1.4); } },
          { fr: "Tout le fil est là : le ticket tel qu'il l'a envoyé, puis chaque réponse, de la plus ancienne à la plus récente.",
            en: "The whole thread is there: the ticket as he sent it, then every answer, oldest first.",
            do: (s) => soft(s, s.page.getByRole("dialog").last().getByText("Praxis Team", { exact: true }).first()) },
          { fr: "Chaque message dit qui l'a écrit : «Praxis Team», «You», ou le nom d'un collègue.",
            en: "Each message says who wrote it: “Praxis Team”, “You”, or a colleague's name.",
            do: (s) => soft(s, s.page.getByRole("dialog").last().getByText("You", { exact: true }).first()) },
          { fr: "Pour répondre, il écrit dans «Reply». Il peut aussi joindre des captures.",
            en: "To answer, he writes in Reply. He can attach screenshots too.",
            do: (s) => s.type(s.page.getByRole("dialog").last().getByRole("textbox", { name: "Reply", exact: true }), REPLY, { delay: 30 }) },
          { fr: "Il appuie sur «Send Reply». Sa réponse s'ajoute au fil, et l'équipe Praxis la voit.",
            en: "He presses “Send Reply”. His answer is added to the thread, and the Praxis team sees it.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Send Reply", exact: true })); await s.wait(1.5); } },
        ],
      }],
    },

    {
      name: "Praxis vous répond",
      en: "Praxis answers you",
      shots: [{
        kind: "desktop", as: "brice", start: "/support", env: "sandbox", ground: () => ground.ensureSupportData(() => {}, { anchor: anchor(), extra: [WAITING] }),
        lines: [
          { fr: "Son nouveau ticket est «New» : envoyé, pas encore ouvert par l'équipe Praxis.",
            en: "His new ticket is New: sent, not yet opened by the Praxis team.",
            do: async (s) => { await s.wait(0.8); await soft(s, row(s, PROBLEM)); } },
          { fr: "L'équipe Praxis le lit, répond, et le passe «In Progress».",
            en: "The Praxis team reads it, answers, and moves it to In Progress.",
            do: async (s) => {
              await ground.praxisAnswers(PROBLEM, { body: ANSWER, status: "IN_PROGRESS" });
              await s.wait(1);
              await s.go("/support");
              await s.wait(1);
            } },
          { fr: "La cloche des notifications de Brice le signale. Il l'ouvre.",
            en: "Brice's notification bell tells him. He opens it.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Notifications" }).first()); await s.wait(1.2); } },
          { fr: "«Praxis is working on your ticket», et «Praxis replied to your ticket». Il appuie sur la réponse.",
            en: "“Praxis is working on your ticket”, and “Praxis replied to your ticket”. He presses the answer.",
            do: async (s) => { await s.wait(0.6); await s.click(s.page.getByText("Praxis replied to your ticket").first()); await s.wait(1.6); } },
          { fr: "Le ticket s'ouvre sur la réponse. Il reçoit aussi un email, ou une alerte sur son téléphone, s'il l'a choisi.",
            en: "The ticket opens on the answer. He also gets an email, or an alert on his phone, if he chose to.",
            do: (s) => soft(s, s.page.getByRole("dialog").last().getByText("Praxis Team", { exact: true }).first()) },
          { fr: "Il est prévenu aussi quand le ticket passe «Resolved» ou «Declined». «Declined» dit toujours pourquoi.",
            en: "He is told too when the ticket becomes Resolved or Declined. Declined always says why.",
            do: async (s) => { await s.wait(0.6); await s.key("Escape"); } },
        ],
      }],
    },

    {
      name: "Noter la résolution",
      en: "Rating the fix",
      shots: [{
        kind: "desktop", as: "brice", start: "/support", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Un ticket réglé attend sa note : «Rate the Fix». Deux secondes, et l'équipe sait ce qu'elle doit améliorer.",
            en: "A settled ticket waits for its rating: “Rate the Fix”. Two seconds, and the team knows what to improve.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: "Rate the Fix", exact: true }).first()); } },
          { fr: "Il appuie dessus. «Rate This Resolution» s'ouvre.",
            en: "He presses it. Rate This Resolution opens.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Rate the Fix", exact: true }).first()); await s.wait(1); } },
          { fr: "Il choisit cinq étoiles, et appuie sur «Submit Rating».",
            en: "He picks five stars, and presses “Submit Rating”.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "5 stars", exact: true }));
              await s.wait(0.5);
              await s.click(s.page.getByRole("button", { name: "Submit Rating", exact: true }));
              await s.wait(1.2);
            } },
          { fr: "Les étoiles s'affichent dans la colonne «Rating».",
            en: "The stars show in the Rating column.",
            do: (s) => soft(s, s.page.getByText("Rating", { exact: true }).first()) },
        ],
      }],
    },

    {
      name: "Les autres portes",
      en: "The other doors",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Report a Problem» est partout. Dans le menu de son compte, en haut à droite.",
            en: "Report a Problem is everywhere. In his account menu, top right.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("button", { name: /^Account:/ })); await s.wait(0.6); await soft(s, s.page.getByRole("menuitem", { name: /Report a Problem/ })); } },
          { fr: "Et au bas de «Help», qu'il ouvre avec le point d'interrogation.",
            en: "And at the bottom of Help, which he opens with the question mark.",
            do: async (s) => {
              await s.key("Escape");
              await s.wait(0.4);
              await s.key("?");
              await s.wait(1.4);
              await soft(s, s.page.getByRole("dialog", { name: "Help" }).getByRole("button", { name: "Report a Problem", exact: true }));
            } },
          { fr: "Quand l'aide ne suffit pas, le même bouton envoie le problème à l'équipe Praxis.",
            en: "When help is not enough, the same button sends the problem to the Praxis team." },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "brice", start: "/support", env: "sandbox", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "Report a Problem" },
        lines: [
          { fr: "Sur son téléphone, il touche sa photo en haut, puis «Report a Problem».",
            en: "On his phone, he taps his picture at the top, then Report a Problem.",
            do: async (s) => {
              await s.wait(1.4);
              await s.click(s.page.getByRole("button", { name: /^Account:/ }));
              await s.wait(0.6);
              await s.click(s.page.getByRole("menuitem", { name: /Report a Problem/ }));
              await s.wait(1);
            } },
          { fr: "La même fenêtre. Il écrit son résumé.",
            en: "The same window. He writes his summary.",
            do: (s) => s.type(raise(s).getByRole("textbox", { name: "Summary", exact: true }), "The proof of delivery photo will not open", { delay: 40 }) },
          { fr: "Il peut joindre une capture prise avec son téléphone, puis il touche «Send to Praxis».",
            en: "He can attach a screenshot taken on his phone, then he taps “Send to Praxis”.",
            do: async (s) => { await s.wait(0.6); await s.click(raise(s).getByRole("button", { name: "Send to Praxis", exact: true })); await s.wait(1.4); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour «Support & Feedback».",
            en: "That wraps up Support & Feedback." },
          { fr: "Quelque chose ne marche pas ? «Report a Problem», depuis l'écran où cela arrive, avec une capture.",
            en: "Something not working? Report a Problem, from the screen where it happens, with a screenshot." },
          { fr: "Suivez la réponse dans le ticket et dans vos notifications, répondez si besoin, et notez la résolution.",
            en: "Follow the answer in the ticket and in your notifications, reply if needed, and rate the fix." },
          { fr: "La première partie présente la «Control Tower», votre écran d'accueil.",
            en: "Part one covers the Control Tower, your home screen." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
