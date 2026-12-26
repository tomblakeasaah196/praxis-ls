"use strict";
/* global document, NodeFilter */
/**
 * My Notes, whole, in one video (owner, 25/12/2026: "Every feature must be shown. [...] It must feel real. It must
 * be able to help them."): the notebook over any screen, a meeting, speaking, Tidy Up, a line that becomes a task,
 * sending, a note about a file, a reminder, finding things again, the phone, a list for oneself, and deleting.
 *
 * One story: Brice Mbarga's Weekly operations meeting, and what his notes become in the hours after it. Filmed in
 * LIVE, because the meeting, the file and Make a Task are offered there only; every record is invented
 * (notes-video-ground.js). Each shot lays its own point of the story first, so any one can be filmed again alone.
 *
 * TWO LINES ARE SPOKEN BY BRICE and not by the narrator: he dictates into the microphone of the filming browser,
 * which hears the same recording the viewer does, and the words that arrive are the ones he said (notes-ai.js).
 * He dictates in English because his notes are in English, like the screen; the narrator says that French works too.
 * No desktop shot starts on the Control Tower: its map never stops moving, and the film drops to half its pictures.
 * What Praxis AI answers is written beforehand; everything it goes through is the product's own.
 */
const ground = require("../ground");
const notes = require("../notes-video-ground");
const { SPOKEN, HURRIED, QUESTION, willHear } = require("../notes-ai");
const { button, dialog, text, soft, tour } = require("../helpers");

const { WRITTEN, MEETING, TASK_TITLE } = notes;
const BRICE = Object.freeze({ lang: "en", name: "bm_george", speed: 0.92 }); // a man's voice: doc/TRAINING_VIDEOS.md, "A second voice"

/* ── the window, the way a person finds things in it ─────────────────────────────────────────── */

const win = (s) => s.page.locator("[data-notes-window]");
const words = (s) => s.page.getByRole("textbox", { name: "Note", exact: true });
const inNote = (s, name) => win(s).getByRole("button", { name, exact: true }).first();
const line = (s, says) => words(s).locator("p, h2").filter({ hasText: says }).first();
const rail = (s) => s.page.getByRole("complementary", { name: "Shortcuts" }).or(s.page.getByLabel("Shortcuts", { exact: true })).getByRole("button", { name: /^My Notes/ }).first();
const row = (s, label) => s.page.getByRole("button", { name: new RegExp(`^${label}`) }).first();
const status = (s) => win(s).getByText(/^(Saved|Saving…)$/).first();
const menu = async (s, item) => {
  await s.click(button(s, "Note Actions"));
  await s.wait(0.5);
  if (item) await s.click(s.page.getByRole("menuitem", { name: item, exact: true }).first());
};
const open = async (s) => { await s.key("Alt+n"); await words(s).waitFor({ state: "visible" }); await s.wait(0.5); };
/** The person's typing, where the cursor is. */
const write = (s, says, delay = 34) => s.page.keyboard.type(says, { delay });
/** The cursor at the end of a line, by a click after its last word. */
const cursorAfter = async (s, says) => {
  await s.click(line(s, says));
  await s.page.keyboard.press("End");
  await s.wait(0.2);
};
/** On a phone: a tap just after the last word of a line. "End" on the keyboard moves nothing there. */
const tapAfter = async (s, says) => {
  const at = await line(s, says).evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const last = [...r.getClientRects()].pop();
    return { x: last.right + 2, y: last.top + last.height / 2 };
  });
  await s.page.touchscreen.tap(at.x, at.y);
  await s.wait(0.6);
};
/** The margin of a line, where its star is. */
const margin = async (s, says) => {
  const at = await line(s, says).boundingBox();
  const page = await words(s).boundingBox();
  await s.page.mouse.move(page.x + 20, at.y + at.height / 2, { steps: 18 });
  await s.wait(0.5);
  await s.page.mouse.down();
  await s.page.mouse.up();
};
const saved = (s) => win(s).getByText("Saved", { exact: true }).first().waitFor({ state: "visible", timeout: 8000 });

/** The story at `stage`, laid before the sign-in. */
const at = (stage, more) => () => notes.lay(stage, more);
/** From chapter 7 on: Carine has the task, and the note's line says so wherever the note is seen. */
const GIVEN = { status: "IN_PROGRESS" };
const VISIT = "Client warehouse visit";
const TYPED_THERE = "Call Carine's driver about the gate pass";

module.exports = {
  id: "nt1-my-notes",
  file: "Praxis-LS-17-Mes-Notes-FR-EN",
  meta: { title: "Praxis LS · Mes notes / My Notes", artist: "JBS Praxis" },
  // Everyone has a notebook: no grant decides it, so the video is for everybody signed in.
  help: { title: { fr: "Mes notes", en: "My Notes" }, series: "My Notes", audience: "all" },
  opening: {
    eyebrow: "Formation Praxis LS · Mes notes",
    title: "Mes notes",
    subtitle: "Écrire, parler, et faire avancer le travail",
    english: "My Notes: write, speak, and move the work forward",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Mes notes",
    title: "Merci",
    subtitle: "À votre prochaine réunion : Alt + N",
    english: "Thank you. At your next meeting: Alt + N",
    left: "smartls.praxisls.com",
  },

  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await notes.ensureNotesVideoData(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue. Cette vidéo vous présente «My Notes», “Mes notes” en français : votre carnet personnel dans «Praxis LS».",
            en: "Welcome. This video introduces My Notes, your personal notebook in Praxis LS." },
          { fr: "Une réunion, un appel, une visite chez un client : vous écrivez, ou vous parlez, et rien ne se perd.",
            en: "A meeting, a call, a visit to a client: you write, or you speak, and nothing is lost." },
          { fr: "Ensuite, une ligne devient une tâche, un message, un rappel ou une page à imprimer.",
            en: "Then a line becomes a task, a message, a reminder or a page to print." },
          { fr: "Les écrans de cette vidéo sont en anglais. Les boutons sont donc nommés en anglais, comme à l'écran, et les principaux aussi en français.",
            en: "The screens in this video are in English. So buttons are named in English, as on screen, and the main ones in French too." },
          { fr: "Si votre Praxis est en français, tout est à la même place.",
            en: "If your Praxis is in French, everything is in the same place." },
          { fr: "Nous suivons Brice Mbarga, responsable des opérations d'import. Les personnes et les données sont fictives.",
            en: "We follow Brice Mbarga, the Import Operations Lead. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Un carnet sur tous vos écrans",
      en: "A notebook over any screen",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("blank"),
        lines: [
          { fr: "À gauche de l'écran, vers le bas, une icône est en couleur : un carnet et un crayon. C'est «My Notes».",
            en: "On the left of the screen, near the bottom, one icon is in colour: a notepad and a pen. That is “My Notes”.",
            do: async (s) => { await s.wait(1.6); await s.hover(rail(s)); } },
          { fr: "Brice appuie dessus. Son carnet s'ouvre par-dessus son travail, et le curseur attend déjà.",
            en: "Brice presses it. His notebook opens over his work, and the cursor is already waiting.",
            do: async (s) => { await s.click(rail(s)); } },
          { fr: "Il écrit tout de suite. Pas de nom à donner, pas de dossier à choisir.",
            en: "He writes straight away. No name to give, no folder to choose.",
            do: (s) => write(s, TYPED_THERE) },
          { fr: "Et rien à enregistrer. «Saved» apparaît tout seul : la note est à l'abri.",
            en: "And nothing to save. “Saved” appears by itself: the note is safe.",
            do: async (s) => { await saved(s); await soft(s, status(s)); } },
          { fr: "«Only you can see these» : personne d'autre ne peut ouvrir vos notes, quel que soit son rôle.",
            en: "“Only you can see these”: nobody else can open your notes, whatever their role.",
            do: (s) => soft(s, text(s, "Only you can see these")) },
          { fr: "La fenêtre gêne ? Tirez-la par sa barre du haut.",
            en: "Is the window in the way? Drag it by its top bar.",
            do: async (s) => {
              const b = await win(s).boundingBox();
              await s.page.mouse.move(b.x + 330, b.y + 22, { steps: 20 });
              await s.page.mouse.down();
              await s.page.mouse.move(b.x + 40, b.y + 90, { steps: 40 });
              await s.page.mouse.up();
            } },
          { fr: "Ou changez sa taille par le coin en bas à droite. Elle s'ouvrira au même endroit la prochaine fois.",
            en: "Or resize it from the bottom right corner. It will open in the same place next time.",
            do: async (s) => {
              const b = await win(s).boundingBox();
              await s.page.mouse.move(b.x + b.width - 5, b.y + b.height - 5, { steps: 24 });
              await s.wait(0.3);
              await s.page.mouse.down();
              await s.page.mouse.move(b.x + b.width - 70, b.y + b.height - 50, { steps: 24 });
              await s.wait(0.2);
              await s.page.mouse.move(b.x + b.width + 40, b.y + b.height - 5, { steps: 24 });
              await s.page.mouse.up();
            } },
          { fr: "Changez d'écran : la note vous suit. Vous lisez derrière, et vous écrivez devant.",
            en: "Go to another screen: the note follows you. You read behind it, and you write in front.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("link", { name: /^Tasks$/ }).first()); } },
          { fr: "Au clavier, c'est encore plus rapide. «Alt» et «N» ferment le carnet, puis le rouvrent.",
            en: "With the keyboard it is even quicker. “Alt” and “N” close the notebook, then open it again.",
            do: async (s) => { await s.wait(2.6); await s.key("Alt+n"); await s.wait(1.6); await open(s); } },
          { fr: "Dans la demi-heure, il revient sur la même note. Plus tard, il s'ouvre sur une page blanche.",
            en: "Within half an hour, it comes back to the same note. Later, it opens on a blank page.",
            do: (s) => soft(s, line(s, TYPED_THERE)) },
          { fr: "Même un formulaire ouvert ne l'arrête pas. En pleine saisie, «Alt» et «N», et le carnet passe devant.",
            en: "Even an open form does not stop it. In the middle of filling it in, “Alt” and “N”, and the notebook comes to the front.",
            do: async (s) => {
              await s.key("Alt+n");
              await s.click("New Task");
              await dialog(s, "New Task").getByLabel("Title").first().waitFor({ state: "visible" });
              await s.wait(0.8);
              await open(s);
            } },
          { fr: "Pour plus de place, «Open Full Page». Vous y revenez aussi par «My Workspace», sous l'onglet «My Notes».",
            en: "For more room, “Open Full Page”. You also get back there from “My Workspace”, under the “My Notes” tab.",
            do: async (s) => { await s.key("Alt+n"); await s.click("Cancel"); await open(s); await s.click(inNote(s, "Open Full Page")); await s.wait(1.4); await soft(s, s.page.getByRole("link", { name: /^My Notes$/ }).first()); } },
        ],
      }],
    },

    {
      name: "En réunion",
      en: "In a meeting",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("meeting"),
        lines: [
          { fr: "Brice s'assoit pour la réunion hebdomadaire des opérations. «Alt» et «N» : une page blanche.",
            en: "Brice sits down for the weekly operations meeting. “Alt” and “N”: a blank page.",
            do: async (s) => { await s.wait(2.4); await open(s); } },
          { fr: "La réunion est dans son calendrier. Praxis lui propose donc «Notes for», suivi de son nom.",
            en: "The meeting is in his calendar. So Praxis offers him “Notes for” and its name.",
            do: (s) => soft(s, button(s, /^Notes for /)) },
          { fr: "Un clic, et le titre, l'heure, le lieu et les participants sont écrits pour lui.",
            en: "One click, and the title, the time, the place and the people are written for him.",
            do: async (s) => { await s.click(button(s, /^Notes for /)); await s.wait(0.6); await soft(s, line(s, /^With /)); } },
          { fr: "Il n'a plus qu'à écouter, et à écrire une ligne par idée.",
            en: "All he has to do is listen, and write one line for each point.",
            do: async (s) => { await cursorAfter(s, /^With /); await s.key("ArrowDown"); await write(s, WRITTEN.bl); await s.key("Enter"); } },
          { fr: "Puis vient la phrase à ne pas oublier : le client veut sa livraison avant vendredi midi.",
            en: "Then comes the line he must not forget: the client wants the delivery before Friday noon.",
            do: (s) => write(s, WRITTEN.starred) },
          { fr: "Il clique dans la marge, à gauche de la ligne. Une étoile : c'est important.",
            en: "He clicks in the margin, to the left of the line. A star: this matters.",
            do: (s) => margin(s, WRITTEN.starred) },
          { fr: "Au clavier, «Alt» et «S» font la même chose, sans quitter la ligne.",
            en: "With the keyboard, “Alt” and “S” do the same, without leaving the line.",
            do: async (s) => { await s.wait(0.8); await s.key("Alt+s"); await s.wait(1); await s.key("Alt+s"); } },
          { fr: "Maintenant, ce qu'il y a à faire. Un titre d'abord, avec «Heading».",
            en: "Now, what there is to do. A heading first, with “Heading”.",
            do: async (s) => { await s.page.keyboard.press("End"); await s.key("Enter"); await s.click(inNote(s, "Heading")); await write(s, "To do"); await s.key("Enter"); } },
          { fr: "Puis «Tick Box» : chaque ligne devient une case à cocher. La touche «Enter» en ajoute une autre.",
            en: "Then “Tick Box”: each line becomes a box to tick. The “Enter” key adds another.",
            do: async (s) => {
              await s.click(inNote(s, "Tick Box"));
              for (const [i, t] of WRITTEN.todos.entries()) { if (i) await s.page.keyboard.press("Enter"); await write(s, t, 30); }
            } },
          { fr: "La nouvelle date est partie au client pendant la réunion. Brice coche la case.",
            en: "The new date went to the client during the meeting. Brice ticks the box.",
            do: (s) => s.click(words(s).getByRole("checkbox").nth(2)) },
          { fr: "Dans la liste, à gauche, la note compte pour lui : «1 of 3 done».",
            en: "In the list on the left, the note counts for him: “1 of 3 done”.",
            do: async (s) => { await saved(s); await soft(s, text(s, "1 of 3 done")); } },
          { fr: "Et pour la mise en forme, l'essentiel : «Bullets», «Bold» et «Highlight».",
            en: "And for the layout, just what you need: “Bullets”, “Bold” and “Highlight”.",
            do: async (s) => { await tour(s, [inNote(s, "Bullets"), inNote(s, "Bold"), inNote(s, "Highlight")], 0.7); } },
          { fr: "Il surligne le jour promis. Un double-clic sur le mot, puis «Highlight».",
            en: "He highlights the day that was promised. A double click on the word, then “Highlight”.",
            do: async (s) => {
              const box = await line(s, WRITTEN.bl).evaluate((el) => {
                const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
                const r = document.createRange();
                r.setStart(t, t.data.length - 5);
                r.setEnd(t, t.data.length - 2);
                const b = r.getBoundingClientRect();
                return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
              });
              await s.page.mouse.move(box.x, box.y, { steps: 20 });
              await s.page.mouse.dblclick(box.x, box.y);
              await s.wait(0.6);
              await s.click(inNote(s, "Highlight"));
            } },
        ],
      }],
    },

    {
      name: "Parler au lieu de taper",
      en: "Speaking instead of typing",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/calendar", microphone: "ask", ground: at("met"),
        async setup(s) {
          willHear("meeting");
          await open(s);
          await row(s, MEETING.title).click();
          await line(s, WRITTEN.starred).waitFor({ state: "visible" });
        },
        lines: [
          { fr: "La réunion s'achève, et il reste beaucoup à écrire. Au lieu de taper, Brice va parler.",
            en: "The meeting is ending, and there is a lot left to write. Instead of typing, Brice will speak.",
            do: (s) => soft(s, inNote(s, "Speak")) },
          { fr: "Il place le curseur à l'endroit où les mots doivent aller, puis il appuie sur le micro : «Speak», “Dicter” en français.",
            en: "He puts the cursor where the words should go, then presses the microphone: “Speak”, or “Dicter” in French.",
            do: async (s) => { await cursorAfter(s, WRITTEN.starred); await s.key("Enter"); await s.wait(1.6); await s.click(inNote(s, "Speak")); } },
          { fr: "La première fois, le navigateur demande à utiliser le micro. Acceptez, avec «Allow» ou “Autoriser” : sans cela, Praxis ne vous entend pas.",
            en: "The first time, the browser asks to use the microphone. Accept, with “Allow”: without it, Praxis cannot hear you.",
            do: async (s) => { await s.wait(3); await s.click("Allow while visiting the site"); } },
          { fr: "Le bouton passe au rouge, et «Listening» compte les secondes. Praxis l'écoute.",
            en: "The button turns red, and “Listening” counts the seconds. Praxis is listening to him.",
            do: (s) => soft(s, text(s, "Listening")) },
          { voice: BRICE, speech: SPOKEN.meeting,
            fr: "Brice, en anglais : “La grue du terminal est en réparation jusqu'à mercredi. Carine enverra le camion de jeudi à la porte quatre, pas à la porte deux.”",
            en: `Brice: “${SPOKEN.meeting.replace(". ", ".|")}”` },
          { fr: "Il a fini. Il appuie de nouveau : «Stop and Write It Down».",
            en: "He has finished. He presses again: “Stop and Write It Down”.",
            do: (s) => s.click(inNote(s, "Stop and Write It Down")) },
          { fr: "Et voilà ses deux phrases dans la note, là où était le curseur. Il n'a rien tapé.",
            en: "And there are his two sentences in the note, where the cursor was. He typed nothing.",
            before: (s) => line(s, "The crane at the terminal").waitFor({ state: "visible", timeout: 15000 }),
            do: (s) => soft(s, line(s, "The crane at the terminal")) },
          { fr: "Parlez français ou anglais, pendant cinq minutes au plus. Praxis écrit dans la langue que vous parlez.",
            en: "Speak French or English, for five minutes at most. Praxis writes in the language you speak." },
          { fr: "Relisez toujours. Dans le bruit, un nom ou un chiffre peut être mal entendu.",
            en: "Always read it again. With noise around, a name or a figure can be misheard.",
            do: (s) => s.hover(line(s, "The crane at the terminal")) },
          { fr: "L'enregistrement, lui, n'est pas gardé. Seuls les mots restent, dans votre note.",
            en: "The recording itself is not kept. Only the words stay, in your note." },
        ],
      }],
    },

    {
      name: "Remettre une note au propre",
      en: "Tidying a note",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace", ground: at("spoken"), setup: open,
        lines: [
          { fr: "Un client appelle. Brice note au vol, vite et mal, comme tout le monde.",
            en: "A client calls. Brice takes it down in a hurry, fast and untidy, as everyone does.",
            do: async (s) => { for (const [i, l] of HURRIED.entries()) { if (i) await s.page.keyboard.press("Enter"); await write(s, l, 8); } } },
          { fr: "Des fautes, des moitiés de mots, aucun ordre. Demain, il ne s'y retrouvera plus.",
            en: "Mistakes, half words, no order. Tomorrow he will not make sense of it.",
            do: async (s) => { await saved(s); await soft(s, line(s, HURRIED[1])); } },
          { fr: "Sous la note, il appuie sur «Tidy Up», “Mettre au propre” en français. Praxis s'en occupe en quelques secondes.",
            en: "Under the note, he presses “Tidy Up”, or “Mettre au propre” in French. Praxis takes care of it in a few seconds.",
            do: async (s) => { await s.click(inNote(s, "Tidy Up")); await button(s, "Keep").waitFor({ state: "visible", timeout: 20000 }); } },
          { fr: "Les fautes sont corrigées. Les lignes sont rangées sous des titres, et ce qu'il faut faire a sa case à cocher.",
            en: "The mistakes are corrected. The lines are sorted under headings, and what has to be done has its box to tick.",
            do: (s) => tour(s, [line(s, "Said on the call"), line(s, "To do"), line(s, "Ask Carine for 2 trucks")], 0.8) },
          { fr: "Praxis ne doit rien ajouter ni rien oublier. Mais comparez quand même les noms, les dates et les montants.",
            en: "Praxis must not add anything or leave anything out. Still, compare the names, the dates and the amounts.",
            do: (s) => tour(s, [line(s, "Mr Talla called"), line(s, "Friday morning"), line(s, "45000")], 0.9) },
          { fr: "Vous préférez votre version ? «Put Mine Back» vous rend vos propres mots.",
            en: "Do you prefer your own version? “Put Mine Back” gives you back your own words.",
            do: async (s) => { await s.click("Put Mine Back"); await line(s, HURRIED[0]).waitFor({ state: "visible" }); } },
          { fr: "Brice, lui, relance «Tidy Up», et garde la version propre avec «Keep».",
            en: "Brice runs “Tidy Up” again, and keeps the clean version with “Keep”.",
            do: async (s) => { await s.click(inNote(s, "Tidy Up")); await button(s, "Keep").waitFor({ state: "visible", timeout: 20000 }); await s.wait(0.6); await s.click("Keep"); } },
          { fr: "Et s'il change d'avis demain, «Undo Tidy Up» est dans le menu «Note Actions», pendant trente jours.",
            en: "And if he changes his mind tomorrow, “Undo Tidy Up” is in the “Note Actions” menu, for thirty days.",
            do: async (s) => { await menu(s); await soft(s, s.page.getByRole("menuitem", { name: "Undo Tidy Up" })); },
            after: (s) => s.key("Escape") },
        ],
      }],
    },

    {
      name: "D'une ligne à une tâche",
      en: "From a line to a task",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("spoken"),
          async setup(s) { await open(s); await row(s, MEETING.title).click(); await line(s, TASK_TITLE).waitFor({ state: "visible" }); },
          lines: [
            { fr: "Revenons à la réunion. «Appeler le transporteur» : cette ligne, c'est Carine qui doit s'en charger.",
              speech: "Revenons à la réunion. Appeler le transporteur : cette ligne, c'est Carine qui doit s'en charger.",
              en: "Back to the meeting. Call the transporter: that line is for Carine to take care of.",
              do: async (s) => { await s.wait(1.4); await cursorAfter(s, TASK_TITLE); } },
            { fr: "Le curseur est sur la ligne. Brice appuie sur «Make a Task», “Créer une tâche” en français.",
              // My Tasks offers this moment too: the line becomes a task (doc/HELP_CENTER.md §7.2).
              offer: ["/workspace/tasks"],
              en: "The cursor is on the line. Brice presses “Make a Task”, or “Créer une tâche” in French.",
              do: (s) => s.click(inNote(s, "Make a Task")) },
            { fr: "Le formulaire s'ouvre, et la ligne en est déjà le titre. Rien à recopier.",
              en: "The form opens, and the line is already its title. Nothing to copy.",
              do: (s) => soft(s, dialog(s, "New Task").getByLabel("Title").first()) },
            { fr: "Dans «Assigned To», il cherche Carine, et la choisit.",
              en: "In “Assigned To”, he looks for Carine, and picks her.",
              do: async (s) => {
                await s.click(dialog(s, "New Task").getByRole("button", { name: "Assigned To" }).first());
                await s.wait(0.4);
                await write(s, "Carine", 80);
                await s.click(s.page.getByRole("option", { name: /Carine Fokou/ }).first());
              } },
            { fr: "«Add Task» : la tâche est chez Carine, et elle est prévenue.",
              en: "“Add Task”: the task is with Carine, and she has been told.",
              do: (s) => s.click(button(s, "Add Task", dialog(s, "New Task"))) },
            { fr: "Dans la note, la ligne porte maintenant l'état de la tâche : «To Do».",
              en: "In the note, the line now carries the status of the task: “To Do”.",
              do: (s) => soft(s, words(s).locator(".note-task").first()) },
          ],
        },
        {
          kind: "desktop", as: "carine", start: "/workspace/tasks", ground: at("task"),
          lines: [
            { fr: "Chez Carine, la tâche est sur son tableau. Elle ne voit que la tâche, jamais la note de Brice.",
              en: "On Carine's side, the task is on her board. She sees the task only, never Brice's note.",
              do: async (s) => { await s.wait(1); await soft(s, text(s, TASK_TITLE)); } },
            { fr: "Elle l'ouvre et la passe en «In Progress» : elle appelle le transporteur.",
              en: "She opens it and moves it to “In Progress”: she is calling the transporter.",
              do: async (s) => {
                await s.click(text(s, TASK_TITLE));
                await s.wait(0.8);
                await s.click(s.page.getByLabel("Status", { exact: true }).last());
                await s.click(s.page.getByRole("option", { name: "In Progress", exact: true }).first());
              } },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("task", GIVEN),
          async setup(s) { await open(s); await row(s, MEETING.title).click(); await words(s).locator(".note-task").first().waitFor({ state: "visible" }); },
          lines: [
            { fr: "Et la note de Brice le sait déjà : «In Progress». Il suit le travail sans déranger personne.",
              en: "And Brice's note already knows: “In Progress”. He follows the work without disturbing anyone.",
              do: async (s) => { await s.wait(0.8); await soft(s, words(s).locator(".note-task").first()); } },
            { fr: "Un clic sur cet état ouvre la tâche elle-même. Le carnet reste ouvert, à côté.",
              en: "A click on that status opens the task itself. The notebook stays open, beside it.",
              do: async (s) => { await s.wait(0.5); await s.click(words(s).locator(".note-task").first()); } },
          ],
        },
      ],
    },

    {
      name: "Envoyer la note",
      en: "Sending the note",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("task", GIVEN),
          async setup(s) { await open(s); await row(s, MEETING.title).click(); await line(s, WRITTEN.starred).waitFor({ state: "visible" }); },
          lines: [
            { fr: "Votre note est privée, jusqu'à ce que vous l'envoyiez vous-même. Dans «Note Actions», les trois points, choisissez «Send Note», “Envoyer la note”.",
              en: "Your note is private, until you send it yourself. In “Note Actions”, the three dots, choose “Send Note”, or “Envoyer la note”.",
              do: async (s) => { await s.wait(2.4); await menu(s, "Send Note…"); } },
            { fr: "Vous lisez d'abord exactement ce que les autres vont lire.",
              en: "First you read exactly what the others will read.",
              do: (s) => soft(s, dialog(s, "Send Note").getByRole("textbox").first()) },
            { fr: "Toute la note, ou seulement les lignes étoilées, avec «Only Starred Lines».",
              en: "The whole note, or only the starred lines, with “Only Starred Lines”.",
              do: async (s) => { await s.wait(1); await s.click(dialog(s, "Send Note").getByText("Only Starred Lines", { exact: true })); await s.wait(1.6); await s.click(dialog(s, "Send Note").getByText("Whole Note", { exact: true })); } },
            { fr: "Changez ces mots comme vous voulez. Votre note, elle, reste comme elle est.",
              en: "Change these words as you like. Your note stays as it is.",
              do: async (s) => {
                const t = dialog(s, "Send Note").getByRole("textbox").first();
                await s.hover(t);
                await t.click();
                await s.page.keyboard.press("Control+End");
                await write(s, "\n\nPlease tell me if I missed something. Brice");
              } },
            { fr: "«Send in Chat» montre ses conversations. Il envoie au groupe «Kribi Imports».",
              en: "“Send in Chat” shows his conversations. He sends to the “Kribi Imports” group.",
              do: async (s) => { await s.click("Send in Chat"); await s.wait(1); await s.click("Send to Kribi Imports"); } },
            { fr: "Et si vous écrivez vos e-mails dans Praxis, «Write an Email» ouvre un message où tout est déjà écrit.",
              en: "And if you write your emails in Praxis, “Write an Email” opens a message with everything already written.",
              before: (s) => menu(s, "Send Note…"),
              // The message stays on screen after the words: it is what the line promises.
              do: async (s) => { await s.wait(2.2); await s.click("Write an Email"); },
              hold: 1.6 },
            { fr: "Et «Download as PDF» en fait une page à l'en-tête de la société, à classer ou à imprimer.",
              en: "And “Download as PDF” turns it into a page with the company's letterhead, to file or to print.",
              before: async (s) => { await s.key("Escape"); await s.wait(0.6); },
              do: async (s) => { s.pdf = s.page.waitForEvent("download", { timeout: 30000 }); await menu(s, "Download as PDF"); await s.pdf; } },
            { fr: "La voici : le titre, les lignes, l'étoile et les cases, comme dans la note.",
              en: "Here it is: the title, the lines, the star and the boxes, as in the note.",
              before: async (s) => require("../pdf-page").show(s, await s.pdf) },
          ],
        },
        {
          kind: "desktop", as: "nadege", start: "/comms",
          async ground() { await notes.lay("task", GIVEN); await notes.laySent(); },
          async setup(s) { await s.page.getByText("Kribi Imports", { exact: true }).first().click(); await s.settle(); },
          lines: [
            { fr: "Au même moment, Nadège lit le compte rendu dans le groupe. Elle reçoit une copie des mots, pas la note.",
              en: "At the same moment, Nadège reads the minutes in the group. She receives a copy of the words, not the note.",
              do: (s) => soft(s, s.page.getByText(WRITTEN.starred).last()) },
          ],
        },
      ],
    },

    {
      name: "Une note sur un dossier",
      en: "A note about a file",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/operations/files", ground: at("task", GIVEN),
          async setup(s) { await s.go(await notes.filePath()); await s.settle(900); },
          lines: [
            { fr: "Brice lit un dossier quand le client appelle. Il ouvre son carnet, par-dessus le dossier.",
              en: "Brice is reading a file when the client calls. He opens his notebook, over the file.",
              do: async (s) => { await s.wait(2.6); await open(s); } },
            { fr: "Praxis voit quel dossier est à l'écran, et propose «Link to», suivi de son numéro.",
              en: "Praxis sees which file is on screen, and offers “Link to” and its number.",
              do: (s) => soft(s, button(s, /^Link to /)) },
            { fr: "Un clic, et la note est attachée au dossier. Il écrit ce que dit le client.",
              en: "One click, and the note is attached to the file. He writes what the client says.",
              do: async (s) => { await s.click(button(s, /^Link to /)); await write(s, WRITTEN.file); } },
            { fr: "S'il en fait une tâche, elle part déjà avec le bon dossier.",
              en: "If he makes a task of it, it already goes with the right file.",
              do: async (s) => { await s.click(inNote(s, "Make a Task")); await soft(s, dialog(s, "New Task").getByText(/^SL[A-Z0-9-]{6,}/).first()); },
              after: async (s) => { await s.click(button(s, "Cancel", dialog(s, "New Task"))); } },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/operations/files", ground: at("file"),
          async setup(s) { await s.go(await notes.filePath()); await s.settle(900); },
          lines: [
            { fr: "Le lendemain, il rouvre ce dossier. Un point sur l'icône lui dit : vous avez une note ici.",
              en: "The next day, he opens that file again. A dot on the icon tells him: you have a note here.",
              do: async (s) => { await s.wait(2.2); await s.hover(rail(s)); } },
            { fr: "Elle est tout en haut de sa liste, sous «About» et le numéro du dossier.",
              en: "It is at the very top of his list, under “About” and the file's number.",
              do: async (s) => { await s.click(rail(s)); await s.wait(0.8); await soft(s, text(s, /^About SL/)); await s.wait(0.5); await s.click(row(s, WRITTEN.file)); } },
            { fr: "Le numéro sous le titre rouvre le dossier. La petite croix, à côté, enlève le lien.",
              en: "The number under the title opens the file again. The small cross beside it removes the link.",
              do: async (s) => { await soft(s, win(s).getByRole("link", { name: /^SL/ }).first()); await s.wait(1); await soft(s, button(s, /^Remove the link to /)); } },
            { fr: "Une note déjà commencée ? Le même «Link to» vous attend dans «Note Actions».",
              en: "A note you have already begun? The same “Link to” is waiting in “Note Actions”.",
              do: async (s) => { await s.click(row(s, "Ideas for the client visit")); await s.wait(0.6); await menu(s); await soft(s, s.page.getByRole("menuitem", { name: /^Link to / }).first()); },
              after: (s) => s.key("Escape") },
            { fr: "Cela marche aussi pour un client, une facture, un bon de commande ou une facture de fournisseur.",
              en: "It also works for a client, an invoice, a purchase order or a supplier invoice." },
          ],
        },
      ],
    },

    {
      name: "Se faire rappeler",
      en: "Being reminded",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("task", GIVEN),
          async setup(s) { await open(s); await row(s, MEETING.title).click(); await line(s, WRITTEN.starred).waitFor({ state: "visible" }); },
          lines: [
            { fr: "Cette note, Brice veut la relire au bon moment. «Note Actions», puis «Remind Me», “Me le rappeler” en français.",
              en: "Brice wants to read this note again at the right moment. “Note Actions”, then “Remind Me”, or “Me le rappeler” in French.",
              do: async (s) => { await s.wait(1.6); await menu(s, "Remind Me…"); } },
            { fr: "Dans une heure, demain à huit heures, ou le jour et l'heure de votre choix, dans «Another Time».",
              en: "In an hour, tomorrow at eight, or the day and time you choose, in “Another Time”.",
              do: (s) => tour(s, [button(s, "In 1 Hour"), button(s, "Tomorrow at 8:00"), text(s, "Another Time")], 0.8) },
            { fr: "Il choisit demain, huit heures. Le rappel s'affiche sous le titre, et une horloge apparaît dans la liste.",
              en: "He picks tomorrow at eight. The reminder shows under the title, and a clock appears in the list.",
              do: async (s) => { await s.click("Tomorrow at 8:00"); await s.wait(1.2); await soft(s, button(s, /^Reminder: /)); await s.wait(0.8); await soft(s, s.page.getByLabel("Has a reminder").first()); } },
            { fr: "Plus besoin ? Un clic sur le rappel, puis «Remove Reminder».",
              en: "No longer needed? A click on the reminder, then “Remove Reminder”.",
              do: async (s) => { await s.click(button(s, /^Reminder: /)); await s.wait(0.6); await s.click("Remove Reminder"); } },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/workspace/calendar", ground: at("rung"),
          lines: [
            { fr: "À l'heure dite, la cloche prévient Brice, en haut de l'écran. Son téléphone sonne aussi, s'il y a autorisé les notifications.",
              en: "When the time comes, the bell tells Brice, at the top of the screen. His phone rings too, if he has allowed notifications on it.",
              do: async (s) => { await s.wait(1.6); await s.click(s.page.getByRole("button", { name: /^Notifications \(/ }).first()); await soft(s, text(s, "Reminder from My Notes")); } },
            { fr: "Un clic sur l'alerte, et la note s'ouvre.",
              en: "A click on the alert, and the note opens.",
              do: (s) => s.click(text(s, "Reminder from My Notes")) },
          ],
        },
      ],
    },

    {
      name: "Retrouver ce qu'on a écrit",
      en: "Finding what you wrote",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/notes", ground: at("task", GIVEN),
        lines: [
          { fr: "Quelques semaines plus tard, tout est là. La liste se range seule : aujourd'hui, cette semaine, puis mois par mois.",
            en: "A few weeks later, everything is there. The list sorts itself: today, this week, then month by month.",
            do: (s) => tour(s, [row(s, MEETING.title), row(s, "Ideas for the client visit"), row(s, "Training on dangerous goods")], 0.8) },
          { fr: "Une note à garder sous la main ? «Star Note» la place en haut, sous «Starred».",
            en: "A note to keep close at hand? “Star Note” puts it at the top, under “Starred”.",
            do: async (s) => { await s.click(row(s, MEETING.title)); await s.wait(0.5); await s.click("Star Note"); await s.wait(0.8); await soft(s, row(s, MEETING.title)); } },
          { fr: "«Starred Lines», “Lignes étoilées”, réunit toutes vos lignes étoilées, chacune sous sa note.",
            en: "“Starred Lines”, or “Lignes étoilées”, gathers all your starred lines, each under its note.",
            do: async (s) => { await s.click(text(s, "Starred Lines")); await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: /Port gate closes/ }).first()); } },
          { fr: "Vous cherchez un mot ? «Search your notes» lit chaque ligne de chaque note.",
            en: "Looking for a word? “Search your notes” reads every line of every note.",
            do: async (s) => { await s.click(s.page.getByRole("tab", { name: "All Notes" }).or(s.page.getByRole("radio", { name: "All Notes" })).or(s.page.getByRole("button", { name: "All Notes", exact: true })).first()); await s.type("Search your notes", "gate", { delay: 90 }); } },
          { fr: "Et si le mot vous échappe, posez la question. «Ask Praxis AI About My Notes».",
            en: "And if the word escapes you, ask the question. “Ask Praxis AI About My Notes”.",
            do: async (s) => { await s.page.getByLabel("Search your notes").fill(""); await s.click("Ask Praxis AI About My Notes"); } },
          { fr: "La question est commencée. Brice la termine : qu'a dit le client sur la date de livraison ?",
            en: "The question is begun. Brice finishes it: what did the client say about the delivery date?",
            do: async (s) => { await s.wait(0.6); await write(s, QUESTION, 40); await s.key("Enter"); } },
          { fr: "Praxis lit ses notes à lui, et celles de personne d'autre. La réponse donne la note d'où elle vient.",
            en: "Praxis reads his own notes, and nobody else's. The answer gives the note it comes from.",
            do: async (s) => { await text(s, /The client wants delivery before Friday noon/i).waitFor({ state: "visible", timeout: 20000 }); await s.wait(0.6); await soft(s, s.page.getByRole("link", { name: MEETING.title }).last()); } },
          { fr: "Et depuis n'importe quel écran, «Control» et «K», puis le mot «notes», ouvrent aussi votre carnet.",
            en: "And from any screen, “Control” and “K”, then the word “notes”, open your notebook too.",
            do: async (s) => { await s.wait(1.4); await s.key("Control+K"); await s.wait(0.6); await write(s, "notes", 90); } },
        ],
      }],
    },

    {
      name: "Chez le client, au téléphone",
      en: "At the client's, on a phone",
      shots: [{
        kind: "phone", as: "brice", start: "/", microphone: true, ground: at("task", GIVEN),
        label: { eyebrow: "Sur téléphone", title: "Brice", subtitle: "Le même carnet, dans la poche" },
        setup: () => willHear("visit"),
        lines: [
          { fr: "Le lendemain, Brice visite l'entrepôt d'un client. Son carnet est dans sa poche.",
            en: "The next day, Brice visits a client's warehouse. His notebook is in his pocket." },
          { fr: "Il appuie sur «Quick actions», le bouton rond, puis sur «My Notes».",
            en: "He taps “Quick actions”, the round button, then “My Notes”.",
            do: async (s) => { await s.wait(1); await s.click(button(s, "Quick actions (drag to move)")); await s.wait(0.6); await s.click(s.page.getByText("My Notes", { exact: true }).last()); await words(s).waitFor({ state: "visible" }); } },
          { fr: "Le carnet prend tout l'écran. Un titre, puis il appuie sur «Speak» : ses mains sont occupées.",
            en: "The notebook takes the whole screen. A title, then he taps “Speak”: his hands are full.",
            do: async (s) => { await s.type(s.page.getByLabel("Title", { exact: true }).first(), VISIT, { clear: false }); await s.key("Enter"); await s.click(inNote(s, "Speak")); } },
          { voice: BRICE, speech: SPOKEN.visit,
            fr: "Brice, en anglais : “La porte de l'entrepôt fait trois mètres de haut. Envoyez le petit camion, pas la remorque de quarante pieds.”",
            en: `Brice: “${SPOKEN.visit.replace(". ", ".|")}”` },
          { fr: "«Stop and Write It Down». La hauteur de la porte est notée, devant la porte.",
            en: "“Stop and Write It Down”. The height of the door is noted, in front of the door.",
            do: async (s) => { await s.click(inNote(s, "Stop and Write It Down")); await line(s, "The warehouse door").waitFor({ state: "visible", timeout: 15000 }); } },
          { fr: "Au fond de l'entrepôt, plus de réseau. Il continue d'écrire, comme si de rien n'était.",
            en: "At the back of the warehouse, there is no network. He keeps writing, as if nothing had happened.",
            // The words he dictated are saved before the network goes: they are what the other device then changes.
            before: async (s) => { await s.wait(1.5); await saved(s); await s.page.context().setOffline(true); },
            do: async (s) => { await tapAfter(s, "The warehouse door"); await s.key("Enter"); await write(s, "Forklift on site, 3 tonnes", 60); } },
          { fr: "«Kept on this device» : la note attend sur le téléphone. Elle s'enregistre quand la connexion revient.",
            en: "“Kept on this device”: the note waits on the phone. It saves when the connection is back.",
            do: (s) => text(s, /^Kept on this device/).waitFor({ state: "visible", timeout: 12000 }),
            // Meanwhile the same note is changed on his computer at the office, and only then the phone is back.
            after: async (s) => { await notes.changeElsewhere(VISIT); await s.page.context().setOffline(false); } },
          { fr: "Et si la même note a changé ailleurs entre-temps, Praxis garde les deux versions. Rien n'est écrasé.",
            en: "And if the same note was changed elsewhere in the meantime, Praxis keeps both versions. Nothing is overwritten.",
            before: (s) => text(s, /^This note was changed on another device/).waitFor({ state: "visible", timeout: 20000 }) },
          { fr: "La flèche, en haut à gauche, montre toutes ses notes. Celles du bureau sont là aussi.",
            en: "The arrow, at the top left, shows all his notes. The ones from the office are there too.",
            do: async (s) => { await s.wait(0.8); await s.click(button(s, "All Notes")); } },
        ],
      }],
    },

    {
      name: "Une liste pour vous, et la corbeille",
      en: "A list for yourself, and deleting",
      shots: [
        {
          kind: "desktop", as: "brice", start: "/workspace", ground: at("task", GIVEN), setup: open,
          lines: [
            { fr: "Un carnet sert aussi aux petites choses de la vie. Tapez deux crochets, puis un espace : une case apparaît.",
              en: "A notebook is also for the small things in life. Type two square brackets, then a space: a box appears.",
              do: async (s) => {
                await s.wait(1.8);
                await write(s, "[ ] ", 160);
                for (const [i, t] of ["Renew my driving licence", "Book the dentist", "Buy a birthday card for Mum"].entries()) { if (i) await s.page.keyboard.press("Enter"); await write(s, t, 30); }
              } },
            { fr: "Ce ne sont pas des tâches de l'entreprise. Personne ne les voit, et personne ne les suit.",
              en: "These are not company tasks. Nobody sees them, and nobody follows them up.",
              do: async (s) => { await s.wait(0.8); await s.click(words(s).getByRole("checkbox").first()); } },
            { fr: "Un tiret et un espace commencent une liste. Le chiffre un, un point et un espace, une liste numérotée.",
              en: "A hyphen and a space start a list. The figure one, a full stop and a space, a numbered list.",
              do: async (s) => {
                await s.page.keyboard.press("Control+End");
                await s.page.keyboard.press("Enter");
                await s.page.keyboard.press("Enter");
                await write(s, "- Cake", 90);
                await s.page.keyboard.press("Enter");
                await write(s, "Candles", 60);
                await s.page.keyboard.press("Enter");
                await s.page.keyboard.press("Enter");
                await write(s, "1. Call Mum", 90);
              } },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/workspace", ground: at("own"),
          async setup(s) { await open(s); await row(s, "This week, for me").click(); await line(s, "Book the dentist").waitFor({ state: "visible" }); },
          lines: [
            { fr: "Tout est fait ? «Note Actions», puis «Delete Note».",
              en: "All done? “Note Actions”, then “Delete Note”.",
              do: async (s) => { await s.wait(1); await menu(s, "Delete Note"); } },
            { fr: "Un clic de trop ? «Undo» la ramène aussitôt.",
              en: "One click too many? “Undo” brings it back at once.",
              do: async (s) => { await s.click("Undo"); await line(s, "Book the dentist").waitFor({ state: "visible" }); } },
            { fr: "Supprimée pour de bon, elle attend encore trente jours dans «Recently Deleted», en bas de la liste.",
              en: "Deleted for real, it still waits thirty days in “Recently Deleted”, at the bottom of the list.",
              do: async (s) => { await menu(s, "Delete Note"); await s.wait(1); await s.click("Recently Deleted"); } },
            { fr: "«Delete for Good» l'efface tout de suite, et cette fois sans retour. Praxis demande donc d'abord.",
              en: "“Delete for Good” erases it now, and this time there is no way back. So Praxis asks first.",
              do: async (s) => { await s.click("Delete for Good"); await s.wait(0.8); await soft(s, text(s, "Delete this note for good?")); },
              after: (s) => s.click("Cancel") },
            { fr: "Brice préfère «Put Back» : la note revient dans sa liste.",
              en: "Brice prefers “Put Back”: the note returns to his list.",
              do: async (s) => { await s.click("Put Back"); await s.wait(0.8); await s.click("All Notes"); } },
          ],
        },
      ],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Vous savez maintenant prendre des notes sur n'importe quel écran, en réunion, au bureau ou chez un client.",
            en: "You can now take notes over any screen, in a meeting, at the office or at a client's." },
          { fr: "Vous savez parler au lieu de taper, remettre une note au propre, et confier une ligne à un collègue.",
            en: "You can speak instead of typing, tidy a note, and give a line to a colleague." },
          { fr: "Vous savez l'envoyer, vous la faire rappeler, et la retrouver des semaines plus tard.",
            en: "You can send it, be reminded of it, and find it again weeks later." },
          { fr: "Commencez aujourd'hui. À votre prochaine réunion, appuyez sur «Alt» et «N», et écrivez la première ligne.",
            en: "Start today. At your next meeting, press “Alt” and “N”, and write the first line." },
          { fr: "Chaque geste de cette vidéo est écrit dans le «Help Center», sous «My Notes». Merci d'avoir regardé.",
            en: "Every step in this video is written in the Help Center, under My Notes. Thank you for watching." },
        ],
      }],
    },
  ],
};
