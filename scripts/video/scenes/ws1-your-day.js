"use strict";
/**
 * Praxis LS, My Workspace part 1: Votre journée et votre travail (Your day and your work).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Brice Mbarga, the Import Operations Lead, through the first four sections of My Workspace,
 * the ones doc/manual/my-workspace.md pictures him on: Today, Tasks, Calendar and Analytics. Nadège
 * Tchouameni receives the ping he sends, Patrick Etoundi changes an event he did not organise and reads the
 * whole company's analytics, and Brice's phone shows the calendar and the charts. Part 2 is My HR, My
 * Signature and Notifications.
 *
 * Filmed on the real date: the week in TEST is built around today (`ground.ensureWorkspaceData`'s `day`),
 * because the filming browser's clock is not pinned as the chapter's pictures' is. The lines never name a
 * date for the same reason, and the dates the hands type are worked out from today.
 *
 * Chapters do not depend on each other's takes where it can be helped: each shot finds its records by title,
 * and the records a shot makes (the weekly task, the blockage, the briefing) are made under a title of their
 * own. A retake of one shot on a copy where an earlier take already made them meets them there: rebuild the
 * copy (doc/TRAINING_VIDEOS.md §4.1) before the final take.
 *
 * Decided with JBS Praxis, 08/12/2026: one video of about twelve minutes, Brice the main person, the
 * three cuts to colleagues above, a short phone segment as every video has.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["brice", "nadege", "patrick", "carine"].map(emailOf);

/** Today in Douala (UTC+1, no summer time), as YYYY-MM-DD: the day the workspace week is built around. */
const today = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
/** `iso` moved by `n` days. */
const plus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** dd/mm/yyyy, as the date fields read and write it. */
const dmy = (iso) => iso.split("-").reverse().join("/");
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const weekday = (iso) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
/** The calendar's name for a day's square: "Open Tuesday, 8 December 2026". */
const dayButton = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new RegExp(`^Open ${weekday(iso)}, ${d} ${MONTHS[m - 1]} ${y}`);
};
/** The coming Friday, never today: the day the weekly task falls due. */
const friday = () => { let d = plus(today(), 1); while (weekday(d) !== "Friday") d = plus(d, 1); return d; };

/** The task a card is about, by its title (the card's own button carries it). */
const card = (s, title) => s.page.locator(`button[title="${title}"]`).first();
/** The open task's panel. */
const panel = (s) => s.page.getByRole("button", { name: "Close task" }).locator("xpath=ancestor::*[.//section[@aria-label='Steps']][1]");
/** Glide to a native list and choose in it: the list a browser draws is never in the picture, the choice is. */
const choose = async (s, select, label) => { await s.hover(select); await select.selectOption({ label }); await s.settle(300); };
/** A person picked in a name search: type part of the name, press the person. */
const pickPerson = async (s, input, part, name) => {
  await s.type(input, part, { delay: 70 });
  await s.click(s.page.getByRole("option", { name: new RegExp(`^${name}`) }).first());
};
/** Bring something into view, gliding (helpers.bring). */
const into = (s, loc, block = "center") => bring(s, loc, block);

const WEEKLY = "Update the weekly arrivals tracker";
const BL = "Chase the BL for the Kribi container";
const REEFER = "Clear the December reefer shipment";
const BRIEFING = "Customs briefing";

module.exports = {
  id: "ws1-your-day",
  file: "Praxis-LS-03-Mon-Espace-1-FR-EN",
  meta: { title: "Praxis LS · Mon espace, partie 1 : votre journée et votre travail / My Workspace, Part 1: Your Day and Your Work", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Mon espace, partie 1 : votre journée et votre travail", en: "My Workspace, Part 1: Your Day and Your Work" }, series: "My Workspace", part: 1, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Mon espace · Partie 1",
    title: "Votre journée et votre travail",
    subtitle: "Aujourd'hui, les tâches, le calendrier et les analyses",
    english: "Your day and your work: Today, Tasks, Calendar and Analytics",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Mon espace · Partie 1",
    title: "Merci",
    subtitle: "À bientôt pour la partie 2 : vos RH, votre signature et vos notifications",
    english: "Thank you. See you in part 2: your HR, your signature and your notifications",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data, and a working week built around today. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    // Part 2 of the introduction may have left a passkey or two-step on someone: these are signed in off camera.
    await ground.resetSecurity(PEOPLE);
    await ground.ensureWorkspaceData(log, { day: today() });
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la première vidéo consacrée à «My Workspace», votre espace personnel dans «Praxis LS».",
            en: "Welcome to the first video about My Workspace, your personal space in Praxis LS." },
          { fr: "Nous y voyons quatre sections : «Today», «Tasks», «Calendar» et «Analytics».",
            en: "We look at four sections: Today, Tasks, Calendar and Analytics." },
          { fr: "Votre journée, les tâches que vous partagez avec vos collègues, vos rendez-vous, et la façon dont le travail avance.",
            en: "Your day, the tasks you share with your colleagues, your appointments, and how the work is moving." },
          { fr: "Comme dans les vidéos précédentes, l'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "As in the previous videos, the application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Brice Mbarga, responsable des opérations d'import. Nadège Tchouameni et Patrick Etoundi le rejoignent en chemin.",
            en: "We follow Brice Mbarga, the Import Operations Lead. Nadège Tchouameni and Patrick Etoundi join him along the way." },
          { fr: "Les personnes et les données sont fictives.",
            en: "The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Votre journée",
      en: "Your day",
      shots: [{
        kind: "desktop", as: "brice", start: "/", env: "sandbox",
        lines: [
          { fr: "Brice commence sa journée. Sous «Monitor», il appuie sur «My Workspace».",
            en: "Brice starts his day. Under “Monitor”, he presses “My Workspace”.",
            do: async (s) => { await s.wait(2.2); await s.click(s.page.locator("header").getByRole("link", { name: /^My Workspace$/i }).first()); } },
          { fr: "La page s'ouvre sur «Today» : votre journée en une seule liste.",
            en: "The page opens on “Today”: your day in one list.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Today", exact: true })) },
          { fr: "«The Day» rassemble vos tâches, leurs étapes et vos rendez-vous du jour, dans l'ordre de l'heure.",
            en: "“The Day” gathers your tasks, their steps and today's events, in time order.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "The Day" }), "start"); await soft(s, s.page.getByRole("heading", { name: "The Day" })); } },
          { fr: "Un point rouge signale un retard. Le travail en retard des jours précédents remonte en haut, pour que rien ne se perde.",
            en: "A red dot means late. Late work from earlier days comes to the top, so nothing gets lost.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /Collect the delivery order/ }).first()) },
          { fr: "Chaque ligne donne l'heure, la priorité et l'état. Une étape porte la mention «Step», suivie du nom de sa tâche.",
            en: "Each row gives the time, the priority and the status. A step is marked “Step”, followed by its task's name.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /^\d\d:\d\d Step / }).first()) },
          { fr: "Un rendez-vous affiche son type, son lieu, et le nombre d'invités.",
            en: "An event shows its type, its place, and how many are invited.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /Weekly operations meeting/ }).first()) },
          { fr: "En haut, «Unread Alerts» : ce qui vous est arrivé et que vous n'avez pas encore lu.",
            en: "At the top, “Unread Alerts”: what arrived for you that you have not read yet.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Unread Alerts" }), "center"); await soft(s, s.page.getByRole("heading", { name: "Unread Alerts" })); } },
          { fr: "Nadège l'a relancé sur une tâche. Une alerte ouvre ce qu'elle concerne, et passe en lu.",
            en: "Nadège pinged him about a task. An alert opens what it is about, and is marked read.",
            do: async (s) => { await s.wait(1.5); await s.click(s.page.getByRole("link", { name: /pinged you about a task/ }).or(s.page.getByRole("button", { name: /pinged you about a task/ })).first()); } },
          { fr: "La tâche s'ouvre à côté de ses autres tâches. Il revient sur «Today».",
            en: "The task opens beside his other tasks. He goes back to “Today”.",
            do: async (s) => { await s.wait(2.6); await s.click(s.page.getByRole("link", { name: /^Today$/ }).first()); } },
          { fr: "À droite, «Recent Activity» : ce que vous avez fait vous-même, du plus récent au plus ancien.",
            en: "On the right, “Recent Activity”: what you did yourself, newest first.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Recent Activity" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Recent Activity" })); } },
          { fr: "En bas, «Cash to Account For» : l'argent reçu pour un dossier, dont le reçu reste à remettre.",
            en: "At the bottom, “Cash to Account For”: money received for a file whose receipt is still owed.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Cash to Account For" }), "center"); await soft(s, s.page.getByRole("heading", { name: "Cash to Account For" })); } },
          { fr: "Brice a reçu de quoi payer la manutention d'un dossier. La ligne reste là jusqu'à ce que le reçu soit déposé.",
            en: "Brice received cash for a file's handling charges. The line stays until the receipt is in.",
            do: (s) => soft(s, s.page.getByText(/SBX-\d{4}-\d{4}/).last()) },
          { fr: "En haut à droite, «New Task» et «New Event» ajoutent une tâche ou un rendez-vous, sans quitter la page.",
            en: "Top right, “New Task” and “New Event” add a task or an event, without leaving the page.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Today", exact: true }), "end"); await soft(s, s.page.getByRole("button", { name: "New Task" })); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "New Event" })); } },
        ],
      }],
    },

    {
      name: "Le tableau des tâches",
      en: "The task board",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/today", env: "sandbox",
        lines: [
          { fr: "Passons à «Tasks». Le tableau a une colonne par état : «To Do», «In Progress», «In Review» et «Done».",
            en: "On to “Tasks”. The board has one column per status: “To Do”, “In Progress”, “In Review” and “Done”.",
            do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("link", { name: /^Tasks$/ }).first()); } },
          { fr: "Une carte donne le titre, la priorité, l'échéance, les étapes cochées, la personne et le dossier.",
            en: "A card gives the title, the priority, the due date, the steps ticked, the person and the file.",
            do: (s) => soft(s, card(s, BL)) },
          { fr: "En rouge, «Overdue» : l'échéance est passée.",
            en: "In red, “Overdue”: the due date has passed.",
            do: (s) => soft(s, card(s, "Collect the delivery order")) },
          { fr: "Brice a commencé à récupérer le bon de livraison. Il appuie sur «Move» sous la carte, puis sur «In Progress».",
            en: "Brice has started collecting the delivery order. He presses “Move” under the card, then “In Progress”.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Move “Collect the delivery order” to another column" }));
              await s.click(s.page.getByRole("menuitem", { name: "In Progress" }));
            } },
          { fr: "La carte change de colonne aussitôt, et les personnes qui suivent la tâche sont prévenues.",
            en: "The card changes column at once, and the people following the task are told.",
            do: (s) => soft(s, card(s, "Collect the delivery order")) },
          { fr: "«Done» garde les tâches terminées des quatorze derniers jours.",
            en: "“Done” keeps the tasks finished in the last fourteen days.",
            do: (s) => soft(s, s.page.locator('section[aria-label^="Done"]').first()) },
          { fr: "«List» montre les mêmes tâches en liste, les plus anciennes comprises.",
            en: "“List” shows the same tasks as a list, older ones included.",
            do: (s) => s.click(s.page.getByRole("radio", { name: "List" })) },
          { fr: "Filtrez par «Status», «Priority» ou dossier, et triez avec «Sort». Ici, les tâches «To Do».",
            en: "Filter by “Status”, “Priority” or file, and sort with “Sort”. Here, the “To Do” tasks.",
            do: (s) => choose(s, s.page.getByRole("combobox", { name: "Status" }).first(), "To Do") },
          { fr: "«My work» montre vos propres tâches. «Everyone», celles de toute l'entreprise, selon votre accès.",
            en: "“My work” shows your own tasks. “Everyone”, the whole company's, as your access allows.",
            do: (s) => soft(s, s.page.locator('[role="radiogroup"][aria-label="Whose work to show"]')) },
          { fr: "«Board» ramène le tableau.",
            en: "“Board” brings the board back.",
            do: (s) => s.click(s.page.getByRole("radio", { name: "Board" })) },
        ],
      }],
    },

    {
      name: "Une nouvelle tâche",
      en: "A new task",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/tasks", env: "sandbox",
        lines: [
          { fr: "Chaque vendredi, Brice met à jour le suivi des arrivées. Il appuie sur «New Task».",
            en: "Every Friday, Brice updates the arrivals tracker. He presses “New Task”.",
            do: async (s) => { await s.wait(1.6); await s.click("New Task"); } },
          { fr: "Dans «Title», commencez par le verbe : ce qu'il faut faire.",
            en: "In “Title”, start with the verb: what has to happen.",
            do: (s) => s.type(s.page.getByRole("dialog", { name: "New Task" }).getByRole("textbox", { name: "Title" }), WEEKLY) },
          { fr: "Dans «Due», le jour puis l'heure : vendredi, seize heures.",
            en: "In “Due”, the day then the time: Friday, four in the afternoon.",
            do: (s) => s.type(s.page.getByRole("dialog", { name: "New Task" }).getByRole("textbox", { name: "Due" }), `${dmy(friday())} 16:00`, { delay: 70 }) },
          { fr: "Sous «Reminders», «Add a reminder» ajoute un rappel. Brice choisit «1 Hour Before».",
            en: "Under “Reminders”, “Add a reminder” adds a reminder. Brice chooses “1 Hour Before”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Task" });
              await s.click(d.getByRole("button", { name: "Add a reminder" }));
              await choose(s, d.getByRole("combobox", { name: "Reminder 1 timing" }), "1 Hour Before");
            } },
          { fr: "Le rappel arrive en notification. «Also send by email» l'envoie aussi par e-mail.",
            en: "The reminder arrives as a notification. “Also send by email” sends it by email too.",
            do: (s) => soft(s, s.page.getByRole("dialog", { name: "New Task" }).getByText("Also send by email")) },
          { fr: "Dans «Repeats», il choisit «Weekly», puis le jour dans «On» : «Friday».",
            en: "In “Repeats”, he chooses “Weekly”, then the day in “On”: “Friday”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Task" });
              await choose(s, d.getByRole("combobox", { name: "Repeats" }), "Weekly");
              await choose(s, d.getByRole("combobox", { name: "On", exact: true }), "Friday");
            } },
          { fr: "Sans date dans «Until», la tâche revient chaque semaine, jusqu'à ce que vous l'arrêtiez.",
            en: "With no date in “Until”, the task comes back every week, until you stop it.",
            do: (s) => soft(s, s.page.getByRole("dialog", { name: "New Task" }).getByRole("textbox", { name: "Until" })) },
          { fr: "«Assigned To» reste vide : la tâche est sur sa propre liste. Il appuie sur «Add Task».",
            en: "“Assigned To” stays empty: the task is on his own list. He presses “Add Task”.",
            do: async (s) => { await s.wait(2.4); await s.click(s.page.getByRole("dialog", { name: "New Task" }).getByRole("button", { name: "Add Task" })); } },
          { fr: "La carte arrive dans «To Do», avec sa règle : chaque semaine, le vendredi.",
            en: "The card lands in “To Do”, with its rule: every week, on Friday.",
            do: (s) => soft(s, card(s, WEEKLY), 8000) },
          { fr: "Il l'ouvre. Le panneau de la tâche s'ouvre à côté du tableau.",
            en: "He opens it. The task's panel opens beside the board.",
            do: (s) => s.click(card(s, WEEKLY)) },
          { fr: "Sous «Steps», il écrit une étape, puis appuie sur «Add».",
            en: "Under “Steps”, he types a step, then presses “Add”.",
            do: async (s) => {
              const steps = s.page.locator('section[aria-label="Steps"]');
              await into(s, steps, "start");
              await s.type(steps.getByRole("textbox", { name: "New step", exact: true }), "Collect the arrival dates from the shipping lines");
              await s.click(steps.getByRole("button", { name: "Add", exact: true }));
            } },
          { fr: "Une étape peut avoir sa propre échéance, à la minute près. Elle s'affiche alors sur «Today» et dans le calendrier.",
            en: "A step can have its own deadline, to the minute. It then shows on “Today” and in the calendar.",
            do: async (s) => {
              const steps = s.page.locator('section[aria-label="Steps"]');
              await s.type(steps.getByRole("textbox", { name: "New step", exact: true }), "Check them against the port schedule");
              await s.type(steps.getByRole("textbox", { name: "New step deadline" }), `${dmy(friday())} 11:00`, { delay: 70 });
              await s.click(steps.getByRole("button", { name: "Add", exact: true }));
            } },
          { fr: "Cochez une étape quand elle est faite : le compteur avance.",
            en: "Tick a step when it is done: the count goes up.",
            do: (s) => s.click(s.page.locator('section[aria-label="Steps"]').getByRole("checkbox").first()) },
        ],
      }],
    },

    {
      name: "Faire avancer le travail",
      en: "Moving the work forward",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/tasks", env: "sandbox",
        lines: [
          { fr: "Le connaissement du conteneur de Kribi n'arrive pas : le bureau de la compagnie maritime est fermé. Brice ouvre la tâche.",
            en: "The bill of lading for the Kribi container is not coming: the shipping line's office is closed. Brice opens the task.",
            do: async (s) => { await s.wait(3.5); await s.click(card(s, BL)); } },
          { fr: "Sous «Blockages», il appuie sur «Add Blockage».",
            en: "Under “Blockages”, he presses “Add Blockage”.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "Add Blockage" })); await s.click("Add Blockage"); } },
          { fr: "Il écrit ce qui bloque le travail.",
            en: "He writes what is blocking the work.",
            do: (s) => s.type(s.page.getByRole("textbox", { name: "Blockage note" }), "The shipping line office is closed until Thursday.") },
          { fr: "Dans «Add Person», il ajoute qui doit le savoir : Nadège.",
            en: "In “Add Person”, he adds who needs to know: Nadège.",
            do: (s) => pickPerson(s, s.page.getByLabel("Add Person", { exact: true }), "Nadè", "Nadège Tchouameni") },
          { fr: "Il appuie sur «Register Blockage». La tâche porte maintenant la mention «Blocked».",
            en: "He presses “Register Blockage”. The task now shows “Blocked”.",
            do: async (s) => { await s.click("Register Blockage"); await s.wait(1); await soft(s, s.page.getByText("Blocked", { exact: true }).first()); } },
          { fr: "Déclarez un blocage dès qu'il arrive. Il compte pour votre évaluation, et sa levée décale l'échéance du temps perdu.",
            en: "Register a blockage as soon as it happens. It counts for your review, and resolving it moves the due date by the time lost." },
          { fr: "Autre tâche : le dédouanement des conteneurs frigorifiques attend l'inspection des douanes.",
            en: "Another task: clearing the reefer containers waits on the customs inspection.",
            do: async (s) => { await s.wait(2); await s.click(card(s, REEFER)); } },
          { fr: "Sous «Waiting On», il appuie sur «Add a dependency», et cherche la tâche.",
            en: "Under “Waiting On”, he presses “Add a dependency”, and searches for the task.",
            do: async (s) => {
              await into(s, s.page.getByRole("button", { name: "Add a dependency" }));
              await s.click("Add a dependency");
              await s.type(s.page.getByRole("textbox", { name: "Search a task to wait for" }), "inspection", { delay: 80 });
            } },
          { fr: "Il choisit «Book the customs inspection». Tant qu'elle n'est pas finie, cette tâche ne peut pas passer à «Done».",
            en: "He chooses “Book the customs inspection”. Until it is finished, this task cannot move to “Done”.",
            do: (s) => s.click(s.page.getByRole("button", { name: /Book the customs inspection/ }).last()) },
          { fr: "Une partie du travail revient à Carine. Sous «Child Tasks», il écrit la tâche enfant.",
            en: "Part of the work belongs to Carine. Under “Child Tasks”, he types the child task.",
            do: async (s) => {
              const kids = s.page.locator('section[aria-label="Child tasks"]');
              await into(s, kids, "start");
              await s.type(kids.getByRole("textbox", { name: "New child task", exact: true }), "Book the reefer truck to the terminal");
            } },
          { fr: "Il donne une date, choisit Carine dans «Assigned To», et appuie sur «Add».",
            en: "He gives a date, picks Carine in “Assigned To”, and presses “Add”.",
            do: async (s) => {
              const kids = s.page.locator('section[aria-label="Child tasks"]');
              await s.type(kids.getByRole("textbox", { name: "New child task deadline" }), dmy(plus(today(), 2)), { delay: 70 });
              await pickPerson(s, kids.getByLabel("Assigned To", { exact: true }), "Cari", "Carine Fokou");
              await s.click(kids.getByRole("button", { name: "Add", exact: true }));
            } },
          { fr: "Carine la reçoit sur sa propre liste. Le compteur dit combien de tâches enfants sont terminées.",
            en: "Carine gets it on her own list. The count says how many child tasks are finished.",
            do: (s) => soft(s, s.page.locator('section[aria-label="Child tasks"] h3')) },
          { fr: "Pour relancer tout le monde, il appuie sur «Ping everyone on this task».",
            en: "To nudge everyone, he presses “Ping everyone on this task”.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "Ping everyone on this task" })); await s.click("Ping everyone on this task"); } },
          { fr: "«The ping goes to» dit qui la reçoit, et pourquoi : Nadège, qui a créé la tâche.",
            en: "“The ping goes to” says who gets it, and why: Nadège, who created the task.",
            do: (s) => soft(s, s.page.getByRole("list", { name: "Who the ping will reach" })) },
          { fr: "Il écrit un message, ce n'est pas obligatoire, puis appuie sur «Send the ping».",
            en: "He types a message, which is optional, then presses “Send the ping”.",
            do: async (s) => {
              await s.type(s.page.getByRole("textbox", { name: "What to say" }), "The inspection decides the clearance date. Any news?");
              await s.click("Send the ping");
            } },
        ],
      }, {
        kind: "desktop", as: "nadege", start: "/workspace/today", env: "sandbox",
        lines: [
          { fr: "Chez Nadège, la cloche en haut à droite compte la relance de Brice.",
            en: "At Nadège's desk, the bell at the top right counts Brice's ping.",
            do: async (s) => { await s.wait(2); await s.click(s.page.getByRole("button", { name: /^Notifications/ })); } },
          { fr: "Elle appuie dessus : la tâche s'ouvre, et elle lit son message.",
            en: "She presses it: the task opens, and she reads his message.",
            do: async (s) => { await s.wait(1.2); // The bell's list is drawn last, over Today's own alert for the same ping.
              await s.click(s.page.getByRole("link", { name: /Brice Mbarga pinged you/ }).last()); } },
          { fr: "L'attente de l'inspection et la tâche de Carine sont au même endroit.",
            en: "The wait for the inspection and Carine's task are in the same place.",
            do: async (s) => { await into(s, s.page.locator('section[aria-label="Waiting on"]')); await soft(s, s.page.locator('section[aria-label="Waiting on"]')); } },
        ],
      }],
    },

    {
      name: "Le calendrier",
      en: "The calendar",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/tasks", env: "sandbox",
        lines: [
          { fr: "Passons à «Calendar». Il montre le mois, et chaque semaine commence le lundi.",
            en: "On to “Calendar”. It shows the month, and each week starts on Monday.",
            do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("link", { name: /^Calendar$/ }).first()); } },
          { fr: "Vos rendez-vous y sont avec leur type, et les échéances de vos tâches avec la mention «Due».",
            en: "Your events are there with their type, and your tasks' deadlines marked “Due”.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: /^Meeting Weekly operations meeting/ }).first()); await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: /^Due / }).first()); } },
          { fr: "Sous la grille, l'agenda du mois reprend chaque rendez-vous, dans l'ordre.",
            en: "Under the grid, the month's agenda lists every event, in order.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: /Weekly operations meeting Douala office/ }).first(), "center"); await soft(s, s.page.getByRole("button", { name: /Weekly operations meeting Douala office/ }).first()); } },
          { fr: "Appuyez sur le numéro d'un jour pour ouvrir cette journée.",
            en: "Press a day's number to open that day.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: dayButton(today()) }), "center"); await s.click(s.page.getByRole("button", { name: dayButton(today()) })); } },
          { fr: "Chaque rendez-vous avec son heure et son lieu, puis chaque échéance avec la mention «Due».",
            en: "Each event with its time and place, then each deadline marked “Due”.",
            after: (s) => s.key("Escape") },
          { fr: "«Week» montre les sept jours de la semaine, l'un sous l'autre.",
            en: "“Week” shows the seven days of the week, one under the other.",
            do: (s) => s.click(s.page.getByRole("radio", { name: "Week" }).or(s.page.getByRole("button", { name: "Week", exact: true })).first()) },
          { fr: "Brice prépare un point sur les douanes. Il appuie sur «New Event».",
            en: "Brice is setting up a customs briefing. He presses “New Event”.",
            do: async (s) => { await s.wait(1.2); await s.click("New Event"); } },
          { fr: "Il donne un titre, garde le type «Meeting», et indique la salle dans «Where».",
            en: "He gives a title, keeps the type “Meeting”, and puts the room in “Where”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Event" });
              await s.type(d.getByRole("textbox", { name: "Title" }), BRIEFING);
              await s.type(d.getByRole("textbox", { name: "Where" }), "Douala office, meeting room");
            } },
          { fr: "Dans «Starts» et «Ends», le jour et l'heure : aujourd'hui, de quatorze heures trente à quinze heures trente.",
            en: "In “Starts” and “Ends”, the day and the time: today, from half past two to half past three.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "New Event" });
              await s.type(d.getByRole("textbox", { name: "Starts" }), `${dmy(today())} 14:30`, { delay: 60 });
              await s.type(d.getByRole("textbox", { name: "Ends" }), `${dmy(today())} 15:30`, { delay: 60 });
            } },
          { fr: "Il appuie sur «Add Event».",
            en: "He presses “Add Event”.",
            do: (s) => s.click(s.page.getByRole("dialog", { name: "New Event" }).getByRole("button", { name: "Add Event" })) },
          { fr: "La salle est déjà prise : «Something is already booked» montre ce qui s'y tient à cette heure.",
            en: "The room is already taken: “Something is already booked” shows what is on there at that time.",
            before: (s) => s.page.getByRole("button", { name: "Book it anyway" }).waitFor({ state: "visible", timeout: 15000 }),
            do: (s) => soft(s, s.page.getByRole("dialog").getByRole("status").first()) },
          { fr: "Changez le lieu ou l'heure. Ou, pour garder les deux, appuyez sur «Book it anyway».",
            en: "Change the place or the time. Or, to keep both, press “Book it anyway”.",
            do: async (s) => { await s.wait(2.4); await s.click("Book it anyway"); } },
          { fr: "Brice organise ce rendez-vous : en l'ouvrant, il obtient «Edit Event», pour le modifier.",
            en: "Brice organises this event: opening it, he gets “Edit Event”, to change it.",
            do: async (s) => { await s.wait(1); await s.click(s.page.getByRole("button", { name: new RegExp(BRIEFING) }).first()); } },
          { fr: "Il ajoute une note pour les participants, puis appuie sur «Save Changes».",
            en: "He adds a note for the people attending, then presses “Save Changes”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Edit Event" });
              await s.type(d.getByRole("textbox", { name: "Notes" }), "Bring the inspection report for the reefers.");
              await s.click(d.getByRole("button", { name: "Save Changes" }));
            } },
        ],
      }, {
        kind: "desktop", as: "patrick", start: "/workspace/calendar", env: "sandbox",
        lines: [
          { fr: "Patrick Etoundi, le directeur général, ouvre la réunion hebdomadaire. C'est Nadège qui l'organise.",
            en: "Patrick Etoundi, the Managing Director, opens the weekly meeting. Nadège organises it.",
            do: async (s) => { await s.wait(2.5); await s.click(s.page.getByRole("button", { name: /^Meeting Weekly operations meeting/ }).first()); } },
          { fr: "Son rôle lui donne accès aux rendez-vous de tous, et le droit de les supprimer : il voit donc «Edit Event».",
            en: "His role gives him everyone's events, and the right to delete them: so he sees “Edit Event”.",
            do: (s) => soft(s, s.page.getByRole("dialog", { name: "Edit Event" }).getByRole("heading").first()) },
          { fr: "Il déplace la réunion dans la grande salle, pour laisser la sienne à Brice, et appuie sur «Save Changes».",
            en: "He moves the meeting to the boardroom, to leave the room to Brice, and presses “Save Changes”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Edit Event" });
              await s.type(d.getByRole("textbox", { name: "Where" }), "Douala office, boardroom");
              await s.click(d.getByRole("button", { name: "Save Changes" }));
            } },
          { fr: "Les invités voient le nouveau lieu dans leur calendrier.",
            en: "The guests see the new place in their calendar." },
        ],
      }],
    },

    {
      name: "Les analyses",
      en: "Analytics",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/calendar", env: "sandbox",
        lines: [
          { fr: "Passons à «Analytics». La page compte le travail sur vos tâches : ce qui est ouvert, en retard, bloqué ou terminé.",
            en: "On to “Analytics”. The page counts the work on your tasks: what is open, late, blocked or finished.",
            do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("link", { name: /^Analytics$/ }).first()); } },
          { fr: "«Period» choisit les jours comptés. Par défaut, les trente derniers.",
            en: "“Period” chooses the days counted. By default, the last thirty.",
            do: (s) => soft(s, s.page.getByRole("combobox", { name: "Period" })) },
          { fr: "Chacun des quatre chiffres du haut ouvre la liste des tâches qu'il compte.",
            en: "Each of the four figures at the top opens the list of tasks it counts.",
            do: (s) => soft(s, s.page.locator('section[aria-labelledby="analytics-headline"] li button').nth(1)) },
          { fr: "En dessous, un graphique par question : le rythme, les retards, la charge de chacun, le temps de traitement.",
            en: "Below, one chart per question: the pace, the delays, each person's load, the time things take.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Throughput" }), "start"); await s.wait(1.5); await into(s, s.page.getByRole("heading", { name: "Workload" }), "start"); } },
          { fr: "Ce sont des chiffres sur le travail qui avance, pas une note sur les personnes.",
            en: "These are figures about work moving, not a rating of people." },
        ],
      }, {
        kind: "desktop", as: "patrick", start: "/workspace/analytics", env: "sandbox",
        lines: [
          { fr: "Patrick voit le travail de toute l'entreprise. Il appuie sur «Everyone».",
            en: "Patrick sees the whole company's work. He presses “Everyone”.",
            do: async (s) => { await s.wait(1.6); await s.click(s.page.getByRole("radio", { name: "Everyone" })); } },
          { fr: "«Workload» montre les tâches ouvertes sur le bureau de chacun.",
            en: "“Workload” shows the open tasks on each person's desk.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Workload" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Workload" })); } },
          { fr: "Dans «Blocked Work», il appuie sur le nom de Brice.",
            en: "In “Blocked Work”, he presses Brice's name.",
            do: async (s) => {
              await into(s, s.page.getByRole("heading", { name: "Blocked Work" }), "start");
              await s.click(s.page.locator('[aria-label="Read blockage notes, by assignee"]').getByRole("button", { name: /^Brice Mbarga/ }));
            } },
          { fr: "Chaque tâche bloquée dit depuis quand, ce qu'elle attend, et la note du blocage.",
            en: "Each blocked task says since when, what it is waiting on, and the blockage note.",
            do: async (s) => { await into(s, s.page.getByRole("region", { name: "Blockage details for Brice Mbarga" }), "start"); await soft(s, s.page.getByText("The shipping line office is closed until Thursday.").first()); } },
          { fr: "«Open Task» ouvre la tâche elle-même, pour agir sans rien demander à personne.",
            en: "“Open Task” opens the task itself, to act without having to ask anyone.",
            do: async (s) => {
              const row = s.page.getByRole("region", { name: "Blockage details for Brice Mbarga" }).locator("li, article").filter({ hasText: BL }).first();
              await s.click(row.getByRole("button", { name: "Open Task" }));
            } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "brice", start: "/workspace/calendar", env: "sandbox",
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "Calendrier et analyses" },
        lines: [
          { fr: "Sur son téléphone, Brice ouvre «Calendar». Les onglets de la section sont en haut de la page.",
            en: "On his phone, Brice opens “Calendar”. The section's tabs are at the top of the page.",
            do: async (s) => { await s.wait(1.5); await soft(s, s.page.getByRole("tab", { name: "Calendar", exact: true })); } },
          { fr: "Les jours du mois portent des points au lieu des titres : un point par rendez-vous ou échéance.",
            en: "The days of the month carry dots instead of titles: one dot per event or deadline.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: dayButton(today()) }), "center"); } },
          { fr: "Un point rouge est une échéance en retard.",
            en: "A red dot is a deadline that is late.",
            do: (s) => soft(s, s.page.getByRole("button", { name: dayButton(today()) })) },
          { fr: "Il touche un jour pour l'ouvrir : chaque rendez-vous avec son heure, puis les échéances.",
            en: "He taps a day to open it: each event with its time, then the deadlines.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: dayButton(today()) })); await s.wait(1.5); } },
          { fr: "Dans «Analytics», les chiffres du haut viennent en premier.",
            en: "In “Analytics”, the headline figures come first.",
            // The section tab, as a person would: a reload stalls the phone's camera, and the line's screen in the
            // Help Center is the one the camera saw for most of it.
            do: async (s) => { await s.key("Escape"); await s.click(s.page.getByRole("tab", { name: "Analytics", exact: true })); await s.wait(1); } },
          { fr: "Puis les graphiques, un par un. «Chart 1 of 7» dit lequel est à l'écran.",
            en: "Then the charts, one at a time. “Chart 1 of 7” says which one is on screen.",
            do: async (s) => { await into(s, s.page.getByText(/^Chart 1 of \d+$/), "start"); await soft(s, s.page.getByText(/^Chart 1 of \d+$/)); } },
          { fr: "«Next» passe au suivant : les retards, par âge.",
            en: "“Next” moves to the next one: the delays, by age.",
            do: (s) => s.click(s.page.getByRole("navigation", { name: "Analytics chart pages" }).getByRole("button", { name: "Next" })) },
          { fr: "Encore une fois : la charge de chacun.",
            en: "Once more: each person's load.",
            do: (s) => s.click(s.page.getByRole("navigation", { name: "Analytics chart pages" }).getByRole("button", { name: "Next" })) },
          { fr: "«Previous» revient en arrière, et un point mène droit à un graphique : ici, «Blocked Work».",
            en: "“Previous” goes back, and a dot goes straight to a chart: here, “Blocked Work”.",
            do: async (s) => {
              await s.click(s.page.getByRole("navigation", { name: "Analytics chart pages" }).getByRole("button", { name: "Previous" }));
              await s.wait(1.2);
              await s.click(s.page.getByRole("button", { name: /^Show chart 7 of/ }));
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
          { fr: "Voilà pour la première partie de «My Workspace».",
            en: "That wraps up the first part of My Workspace." },
          { fr: "Vous savez lire votre journée dans «Today», tenir vos tâches, et réserver vos rendez-vous sans conflit de salle.",
            en: "You can read your day in Today, keep your tasks moving, and book your events without a room clash." },
          { fr: "Vous savez aussi signaler un blocage, faire attendre une tâche, la partager, et relancer vos collègues.",
            en: "You can also report a blockage, make a task wait, share it out, and nudge your colleagues." },
          { fr: "«Analytics» vous montre, à vous et à votre équipe, comment le travail avance.",
            en: "Analytics shows you and your team how the work is moving." },
          { fr: "La deuxième partie présente «My HR», «My Signature» et «Notifications» : vos congés, votre paie, votre signature et vos alertes.",
            en: "Part two covers My HR, My Signature and Notifications: your leave, your pay, your signature and your alerts." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
