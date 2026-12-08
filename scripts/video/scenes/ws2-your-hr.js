"use strict";
/**
 * Praxis LS, My Workspace part 2: Vos RH, votre signature et vos notifications (Your HR, your signature and your
 * notifications).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, tab and field a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Brice Mbarga, the Import Operations Lead, through the last three sections of My Workspace, the ones
 * doc/manual/my-workspace.md covers after part 1: My HR, My Signature and Notifications. One story runs through it:
 * he asks for an advance and is told to add his signature first, draws it and uploads his name stamp on My
 * Signature, then signs the advance and confirms receipt of his payslip with it, and Signing History shows both.
 * His phone shows My HR and Notifications.
 *
 * Filmed on the real date: Brice's month in TEST is built around today (`ground.ensureMyHrData`'s `day`), because
 * the filming browser's clock is not pinned. The query is about the day `ground.lateDay` picks, and the lines name it
 * through `ground.spokenDay`, never as a fixed date. The leave dates are fixed: they are typed against the request
 * `ensureWorkspaceData` books for 21 to 24 December 2026, so the first try overlaps it.
 *
 * Every take starts from the same place: `prepare` and each shot's `ground` call `ground.resetMyHrTakes`, which
 * takes away what a take made (the signature and the stamp, what was signed with them, the advance request, the
 * answer to the query and to the review, the leave requests typed here, the alerts read, the settings changed).
 *
 * The name stamp Brice uploads is `scripts/video/assets/brice-name-stamp.png`, drawn for the invented cast.
 *
 * Decided with JBS Praxis, 08/12/2026: about twelve minutes, Brice the only person, his HR record seeded for the
 * empty tabs, a phone segment of My HR with a leave request and of Notifications, and four extras: Confirm Receipt
 * with the new signature, answering a query from Waiting on You, Notification Preferences, and the name stamp.
 */
const path = require("node:path");
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["brice", "nadege", "patrick", "carine"].map(emailOf);
const STAMP = path.join(__dirname, "..", "assets", "brice-name-stamp.png");

/** Today in Douala (UTC+1, no summer time), as YYYY-MM-DD: the day Brice's month is built around. */
const today = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
/** The day of the late arrival the query is about, as the voice and the screen say it: "Wednesday 2 December". */
const lateSaid = () => ground.spokenDay(ground.lateDay(today()));
const LATE_FR_DAYS = { Monday: "lundi", Tuesday: "mardi", Wednesday: "mercredi", Thursday: "jeudi", Friday: "vendredi" };
const LATE_FR_MONTHS = { January: "janvier", February: "février", March: "mars", April: "avril", May: "mai", June: "juin", July: "juillet", August: "août", September: "septembre", October: "octobre", November: "novembre", December: "décembre" };
/** The same day in French words, for the voice: "mercredi 2 décembre". */
const lateFr = () => { const [d, n, m] = lateSaid().split(" "); return `${LATE_FR_DAYS[d]} ${n} ${LATE_FR_MONTHS[m]}`; };

/** The leave Brice asks for: first over the days already requested (21 to 24 December), then after them. */
const LEAVE = { tryFrom: "22/12/2026", from: "28/12/2026", to: "31/12/2026", reason: ground.MY_HR_LEAVE_REASONS[0] };
/** The phone's request: two days in January. */
const PHONE_LEAVE = { from: "14/01/2027", to: "15/01/2027", reason: ground.MY_HR_LEAVE_REASONS[1] };
const ANSWER = "The Bonabéri bridge was closed after an accident, and the traffic did not move for an hour.";

/** A section of My HR, or a view inside one: the buttons of a named tab bar ("Reviews" carries its count). */
const section = (s, name, nav = "My HR sections") =>
  s.page.getByRole("navigation", { name: nav }).getByRole("button", { name: new RegExp(`^${name}`) }).first();
/** A section of My Workspace, from the bar under the area's name. */
const area = (s, name) => {
  const named = new RegExp(`^${name}$`);
  // A computer draws them as links, a phone as tabs (§6.28).
  return s.page.getByRole("link", { name: named }).or(s.page.getByRole("tab", { name: named })).first();
};
/** A row of Waiting on You, by its words. */
const waiting = (s, words) => s.page.locator("li, div").filter({ hasText: words }).filter({ has: s.page.getByRole("button") }).last();
/** Bring something into view, gliding (helpers.bring). */
const into = (s, loc, block = "center") => bring(s, loc, block);

/**
 * A signature drawn with the mouse: a capital B, the name running on in loops, and a line under it. The pad is
 * 576 by 160 on this screen; the shape is in fractions of it, so a pad of another size gets the same hand.
 */
async function drawSignature(s) {
  const pad = s.page.locator("canvas").first();
  const b = await pad.boundingBox();
  const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
  const stroke = async (points, steps = 5) => {
    await s.page.mouse.move(...at(...points[0]), { steps: 12 });
    await s.page.mouse.down();
    for (const p of points.slice(1)) await s.page.mouse.move(...at(...p), { steps });
    await s.page.mouse.up();
    await s.wait(0.15);
  };
  // The B: down, then two bowls.
  await stroke([[0.1, 0.22], [0.1, 0.78], [0.1, 0.22], [0.17, 0.25], [0.19, 0.37], [0.12, 0.48], [0.2, 0.56], [0.21, 0.7], [0.1, 0.78]], 4);
  // "rice Mbarga" as a running hand: loops that shrink along the line (a prolate cycloid).
  const run = [];
  for (let t = 0; t <= 9 * Math.PI; t += Math.PI / 10) {
    const amp = 0.2 - t * 0.004;
    run.push([0.24 + t * 0.022 - 0.012 * Math.sin(t), 0.6 - amp * (1 - Math.cos(t)) * 0.9]);
  }
  await stroke(run, 3);
  // The line under it.
  await stroke([[0.16, 0.86], [0.45, 0.83], [0.78, 0.8], [0.88, 0.76]], 6);
}

/** The computer has no fingerprint reader: Brice confirms with his password. */
async function withPassword(s) {
  await s.click(s.page.getByRole("button", { name: "Use My Password" }));
  const d = s.page.getByRole("dialog", { name: "Confirm With Your Password" });
  await s.type(d.getByLabel("Password"), s.password, { delay: 55 });
  await s.click(d.getByRole("button", { name: "Confirm", exact: true }));
}

/** Brice's takes undone, before he is signed in: each shot starts where the first take did. */
const fresh = () => ground.resetMyHrTakes(() => {}, { day: today() });

module.exports = {
  id: "ws2-your-hr",
  file: "Praxis-LS-04-Mon-Espace-2-FR-EN",
  meta: { title: "Praxis LS · Mon espace, partie 2 : vos RH, votre signature et vos notifications / My Workspace, Part 2: Your HR, Your Signature and Your Notifications", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Mon espace, partie 2 : vos RH, votre signature et vos notifications", en: "My Workspace, Part 2: Your HR, Your Signature and Your Notifications" }, series: "My Workspace", part: 2, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Mon espace · Partie 2",
    title: "Vos RH, votre signature et vos notifications",
    subtitle: "Mes RH, ma signature et les notifications",
    english: "Your HR, your signature and your notifications: My HR, My Signature and Notifications",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Mon espace · Partie 2",
    title: "Merci",
    subtitle: "L'aide est toujours à portée de main : Help, la recherche et le Help Center",
    english: "Thank you. Help is always at hand: Help, search and the Help Center",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data, Brice's month and his HR record, and no earlier take. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    // The introduction's part 2 may have left a passkey or two-step on someone: these are signed in off camera.
    await ground.resetSecurity(PEOPLE);
    await ground.ensureWorkspaceData(log, { day: today() });
    await ground.ensureMyHrData(log, { day: today() });
    await ground.resetMyHrTakes(log, { day: today() });
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo consacrée à «My Workspace», votre espace personnel dans «Praxis LS».",
            en: "Welcome to the second video about My Workspace, your personal space in Praxis LS." },
          { fr: "Nous y voyons les trois dernières sections : «My HR», «My Signature» et «Notifications».",
            en: "We look at the last three sections: My HR, My Signature and Notifications." },
          { fr: "Vos présences, vos congés, votre paie, votre signature, et les alertes que l'application vous envoie.",
            en: "Your attendance, your leave, your pay, your signature, and the alerts the application sends you." },
          { fr: "Comme dans la première partie, l'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "As in part one, the application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons à nouveau Brice Mbarga, responsable des opérations d'import. Les personnes et les données sont fictives.",
            en: "We follow Brice Mbarga, the Import Operations Lead, again. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Mes RH",
      en: "My HR",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/today", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Dans «My Workspace», Brice appuie sur «My HR». Seuls vous et les RH voyez cette page.",
            en: "In My Workspace, Brice presses “My HR”. Only you and HR see this page.",
            do: async (s) => { await s.wait(1.4); await s.click(area(s, "My HR")); } },
          { fr: "Elle s'ouvre sur «Overview». En haut, «Waiting on You» : ce qui attend une réponse de votre part.",
            en: "It opens on “Overview”. At the top, “Waiting on You”: what is waiting for your answer.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Waiting on You" })) },
          { fr: `Une demande d'explication des RH, «Query», sur son retard du ${lateFr()}, avec la date limite pour répondre.`,
            en: `A query from HR about his late arrival on ${lateSaid()}, with the deadline to answer it.`,
            do: (s) => soft(s, s.page.getByText(`Late arrival on ${lateSaid()}`).first()) },
          { fr: "Il appuie sur «Answer». La question s'ouvre, avec ce que les RH ont relevé.",
            en: "He presses “Answer”. The query opens, with what HR recorded.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Answer", exact: true }).first()) },
          { fr: "Dans «Your Response», il explique ce qui s'est passé ce matin-là.",
            en: "In “Your Response”, he explains what happened that morning.",
            do: (s) => s.type(s.page.getByRole("dialog", { name: "Answer the Query" }).getByRole("textbox"), ANSWER, { delay: 28 }) },
          { fr: "Il appuie sur «Send Response». Sa réponse part aux RH, et la ligne quitte la liste.",
            en: "He presses “Send Response”. His answer goes to HR, and the row leaves the list.",
            do: (s) => s.click(s.page.getByRole("dialog", { name: "Answer the Query" }).getByRole("button", { name: "Send Response" })) },
          { fr: "Reste son évaluation annuelle, «Review». «Respond» l'ouvre. Nous y reviendrons.",
            en: "His annual review is left. “Respond” opens it. We will come back to it.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Respond", exact: true })) },
          { fr: "Sous la liste, quatre chiffres : les jours de congé restants, le dernier salaire net, l'avance encore due, et la présence du mois.",
            en: "Under the list, four figures: the leave days left, the last net pay, the advance still owed, and the month's attendance.",
            do: async (s) => { await into(s, s.page.getByText("Leave Left").first(), "center"); await soft(s, s.page.getByText("Leave Left").first()); await s.wait(0.6); await soft(s, s.page.getByText("Last Net Pay").first()); await s.wait(0.6); await soft(s, s.page.getByText("Advance Owed").first()); await s.wait(0.6); await soft(s, s.page.getByText("Attendance This Month").first()); } },
          { fr: "Chaque chiffre ouvre l'onglet qui le détaille.",
            en: "Each figure opens the tab that explains it." },
          { fr: "En bas, deux boutons : «Request Leave» et «Request an Advance». Nous les utilisons tous les deux dans un instant.",
            en: "At the bottom, two buttons: “Request Leave” and “Request an Advance”. We use both in a moment.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: "Request Leave" }).first()); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "Request an Advance" }).first()); } },
          { fr: "Le chiffre à côté d'un onglet compte ce qui vous attend dedans.",
            en: "The number next to a tab counts what is waiting for you in it.",
            do: (s) => soft(s, section(s, "Reviews")) },
        ],
      }],
    },

    {
      name: "Présence et congés",
      en: "Attendance and leave",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr", env: "sandbox",
        lines: [
          { fr: "«Attendance» montre vos pointages. Par défaut, le mois en cours.",
            en: "“Attendance” shows your clocking. By default, the current month.",
            do: async (s) => { await s.wait(1); await s.click(section(s, "Attendance")); } },
          { fr: "Les chiffres du haut : la ponctualité, les heures travaillées, les retards, les absences, et la part des pointages faits sur le lieu de travail.",
            en: "The figures at the top: punctuality, hours worked, late arrivals, absences, and the share of clock-ins made at the workplace.",
            do: async (s) => { await soft(s, s.page.getByText("Punctuality").first()); await s.wait(0.8); await soft(s, s.page.getByText("Late", { exact: true }).first()); await s.wait(0.8); await soft(s, s.page.getByText("On Site", { exact: true }).first()); } },
          { fr: "En dessous, chaque jour : l'arrivée, le départ, le retard en minutes, et si le pointage a été fait sur le site.",
            en: "Below, each day: arrival, departure, minutes late, and whether the clock-in was made on site.",
            do: async (s) => { await into(s, s.page.getByRole("table").first(), "center"); await soft(s, s.page.getByRole("cell", { name: "46 min" }).first()); } },
          { fr: "«7 Days», «This Quarter» ou «Custom» changent la période. «CSV» et «Excel» la téléchargent.",
            en: "“7 Days”, “This Quarter” or “Custom” change the period. “CSV” and “Excel” download it.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "This Quarter" }), "center"); await soft(s, s.page.getByRole("button", { name: "This Quarter" })); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "Excel" })); } },
          { fr: "Passons à «Leave». «Leave Balance» donne, pour chaque type de congé, les jours acquis, pris et restants.",
            en: "On to “Leave”. “Leave Balance” gives, for each type of leave, the days earned, taken and left.",
            do: async (s) => { await s.click(section(s, "Leave")); await soft(s, s.page.getByText(/earned, .* taken/).first()); } },
          { fr: "«My Requests» liste ses demandes. Celle de fin décembre attend encore la réponse des RH.",
            en: "“My Requests” lists his requests. The one at the end of December is still waiting for HR's answer.",
            do: async (s) => { await s.click(section(s, "My Requests", "Leave views")); await soft(s, s.page.getByText("Requested", { exact: true }).first()); } },
          { fr: "Il veut prendre aussi la fin de l'année. Il appuie sur «Request Leave».",
            en: "He wants the end of the year as well. He presses “Request Leave”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Request Leave" }).first()) },
          { fr: "«Type» est déjà sur le congé annuel, avec les jours qui restent. Les dates se tapent jour, mois, puis année.",
            en: "“Type” is already on annual leave, with the days left. Dates are typed day, month, then year.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request Leave" });
              await soft(s, d.getByRole("combobox").first());
              await s.type(d.getByRole("textbox", { name: /^From/ }), LEAVE.tryFrom, { delay: 70 });
              await s.type(d.getByRole("textbox", { name: /^To/ }), LEAVE.to, { delay: 70 });
            } },
          { fr: "Il ajoute une raison, et appuie sur «Send Request».",
            en: "He adds a reason, and presses “Send Request”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request Leave" });
              await s.type(d.getByRole("textbox", { name: "Reason" }), LEAVE.reason, { delay: 40 });
              await s.click(d.getByRole("button", { name: "Send Request" }));
            } },
          { fr: "Refusé : ces jours chevauchent sa demande du vingt et un au vingt-quatre. Le message le dit sous la date.",
            en: "Refused: these days overlap his request from the twenty-first to the twenty-fourth. The message says so under the date.",
            before: (s) => s.page.getByText(/^Overlaps leave already/).waitFor({ state: "visible", timeout: 15000 }),
            do: (s) => soft(s, s.page.getByText(/^Overlaps leave already/)) },
          { fr: "Il commence donc le vingt-huit, et envoie. Les RH sont prévenus aussitôt.",
            en: "So he starts on the twenty-eighth, and sends. HR are told at once.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request Leave" });
              await s.type(d.getByRole("textbox", { name: /^From/ }), LEAVE.from, { delay: 70 });
              await s.click(d.getByRole("button", { name: "Send Request" }));
            } },
          { fr: "Une demande encore en attente se retire avec «Withdraw Request». Un congé déjà accordé s'annule avec «Cancel Leave».",
            en: "A request still waiting is taken back with “Withdraw Request”. Leave already granted is cancelled with “Cancel Leave”.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Withdraw Request" }).first()) },
        ],
      }],
    },

    {
      name: "Paie et avances",
      en: "Pay and advances",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr", env: "sandbox",
        lines: [
          { fr: "«Pay» montre vos bulletins de paie, du plus récent au plus ancien, avec le brut et le net.",
            en: "“Pay” shows your payslips, newest first, with the gross and the net.",
            do: async (s) => { await s.wait(1); await s.click(section(s, "Pay")); await soft(s, s.page.getByText("November 2026").first()); } },
          { fr: "«Download PDF» télécharge le bulletin. «Confirm Receipt» signe l'accusé de réception : nous le ferons tout à l'heure.",
            en: "“Download PDF” downloads the payslip. “Confirm Receipt” signs for it: we will do that shortly.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: "Download PDF" }).first()); await s.wait(0.7); await soft(s, s.page.getByRole("button", { name: "Confirm Receipt" }).first()); } },
          { fr: "«Advances and Deductions» montre ce qui est retenu sur la paie : ici, une avance sur salaire, remboursée en six mois.",
            en: "“Advances and Deductions” shows what is taken from pay: here, a salary advance, repaid over six months.",
            do: async (s) => { await s.click(section(s, "Advances and Deductions", "Pay views")); await soft(s, s.page.getByText("Being Repaid").first()); } },
          { fr: "«Still Owed» dit ce qui reste à rembourser.",
            en: "“Still Owed” says what is left to repay.",
            do: (s) => soft(s, s.page.getByText("Still Owed").first()) },
          { fr: "Brice a besoin d'une nouvelle avance. Dans «Advance Requests», il appuie sur «Request an Advance».",
            en: "Brice needs a new advance. In “Advance Requests”, he presses “Request an Advance”.",
            do: async (s) => {
              await s.click(section(s, "Advance Requests", "Pay views"));
              await s.wait(0.8);
              await s.click(s.page.getByRole("button", { name: "Request an Advance" }).first());
            } },
          { fr: "Le montant, puis le nombre de mois pour rembourser. Le premier mois de retenue est le mois prochain.",
            en: "The amount, then the number of months to repay. The first deduction is next month.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request an Advance" });
              await s.type(d.getByLabel("Amount"), "150000", { delay: 90 });
              await s.type(d.getByLabel("Months to Repay"), "3", { delay: 90 });
              await soft(s, d.getByLabel("First Deduction"));
            } },
          { fr: "Sous les champs, la retenue de chaque mois : trois fois cinquante mille francs. Il appuie sur «Continue».",
            en: "Under the fields, each month's deduction: three times fifty thousand francs. He presses “Continue”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request an Advance" });
              await soft(s, d.getByText(/^3 × /));
              await s.wait(1.2);
              await s.click(d.getByRole("button", { name: "Continue" }));
            } },
          { fr: "«Sign the Agreement» : l'accord par lequel il autorise la retenue sur son salaire. «Read the Full Agreement» l'ouvre en entier.",
            en: "“Sign the Agreement”: the agreement by which he authorises the deduction from his pay. “Read the Full Agreement” opens all of it.",
            do: (s) => soft(s, s.page.getByRole("dialog", { name: "Sign the Agreement" }).getByRole("button", { name: "Read the Full Agreement" })) },
          { fr: "Mais il n'a pas encore de signature : «Add your signature first.», et un lien, «Open My Signature».",
            en: "But he has no signature yet: “Add your signature first.”, and a link, “Open My Signature”.",
            do: (s) => soft(s, s.page.getByText("Add your signature first.")) },
          { fr: "Il appuie sur «Later». La demande l'attend, sans être envoyée aux RH.",
            en: "He presses “Later”. The request waits for him, without going to HR.",
            do: async (s) => { await s.wait(1); await s.click(s.page.getByRole("dialog", { name: "Sign the Agreement" }).getByRole("button", { name: "Later" })); } },
        ],
      }],
    },

    {
      name: "Évaluations, contrats et discipline",
      en: "Reviews, contracts and discipline",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr", env: "sandbox",
        lines: [
          { fr: "«Reviews» garde vos évaluations. Celle de l'année est publiée : elle attend sa réponse.",
            en: "“Reviews” keeps your reviews. This year's has been released: it is waiting for his answer.",
            do: async (s) => { await s.wait(1); await s.click(section(s, "Reviews")); await soft(s, s.page.getByText("Needs Your Answer").first()); } },
          { fr: "Pour chaque objectif : sa note à lui, celle de son responsable, et la note globale.",
            en: "For each objective: his own rating, his manager's, and the overall score.",
            do: async (s) => { await into(s, s.page.getByRole("table").first(), "center"); await s.wait(0.8); await soft(s, s.page.getByText("Overall").first()); } },
          { fr: "Il est d'accord : «I Acknowledge This». En cas de désaccord, «I Disagree» demande d'en écrire la raison.",
            en: "He agrees: “I Acknowledge This”. To disagree, “I Disagree” asks for the reason in writing.",
            do: async (s) => {
              await into(s, s.page.getByRole("button", { name: "I Acknowledge This" }), "center");
              await soft(s, s.page.getByRole("button", { name: "I Disagree" }));
              await s.wait(1.4);
              await s.click(s.page.getByRole("button", { name: "I Acknowledge This" }));
            } },
          { fr: "«Contracts» : son contrat de travail, signé, et un avenant pour l'an prochain, à lire et à signer.",
            en: "“Contracts”: his employment contract, signed, and an amendment for next year, to read and sign.",
            do: async (s) => { await s.click(section(s, "Contracts")); await soft(s, s.page.getByRole("button", { name: "Read and Sign" })); } },
          { fr: "«Read and Sign» l'ouvre, et vous le signez au bas du texte, avec la même signature.",
            en: "“Read and Sign” opens it, and you sign at the end of the text, with the same signature." },
          { fr: "«Discipline» garde les demandes d'explication et les sanctions. La sienne est passée à «Answered», avec sa réponse.",
            en: "“Discipline” keeps queries and sanctions. His has moved to “Answered”, with his response.",
            do: async (s) => { await s.click(section(s, "Discipline")); await soft(s, s.page.getByText("Answered", { exact: true }).first()); } },
          { fr: "Rien d'autre n'est inscrit à son dossier.",
            en: "Nothing else is on his record." },
        ],
      }],
    },

    {
      name: "Ma signature",
      en: "My Signature",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-hr", env: "sandbox",
        lines: [
          { fr: "Pour signer, il faut d'abord une signature. Brice ouvre «My Signature».",
            en: "To sign, you first need a signature. Brice opens “My Signature”.",
            do: async (s) => { await s.wait(1); await s.click(area(s, "My Signature")); } },
          { fr: "Trois parties : «Signature», «Name Stamp», le cachet à votre nom, et «Signing History».",
            en: "Three parts: “Signature”, “Name Stamp”, the stamp with your name, and “Signing History”.",
            do: async (s) => { await soft(s, s.page.getByRole("heading", { name: "Signature", exact: true })); await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Name Stamp" })); await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Signing History" })); } },
          { fr: "Il appuie sur «Draw», et signe dans le cadre, à la souris. «Upload» accepte aussi une signature scannée.",
            en: "He presses “Draw”, and signs in the box, with the mouse. “Upload” also takes a scanned signature.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Draw", exact: true })); await s.wait(0.5); await drawSignature(s); } },
          { fr: "Il appuie sur «Save Signature».",
            en: "He presses “Save Signature”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Save Signature" })) },
          { fr: "Avant d'enregistrer, l'application vérifie que c'est bien lui. Avec une clé d'accès, un seul toucher suffit.",
            en: "Before saving, the application checks it is really him. With a passkey, one touch is enough.",
            do: (s) => soft(s, s.page.getByRole("dialog").getByRole("heading").first()) },
          { fr: "Son ordinateur n'a pas de lecteur d'empreinte : il appuie sur «Use My Password», tape son mot de passe, puis «Confirm».",
            en: "His computer has no fingerprint reader: he presses “Use My Password”, types his password, then “Confirm”.",
            do: (s) => withPassword(s) },
          { fr: "«Your signature is saved.» Chaque changement vous est aussi envoyé par courriel.",
            en: "“Your signature is saved.” Every change is also emailed to you.",
            before: (s) => s.page.getByText("Your signature is saved.").waitFor({ state: "visible", timeout: 20000 }) },
          { fr: "Pour le cachet, il appuie sur «Upload», et choisit le scan de son cachet.",
            en: "For the stamp, he presses “Upload”, and picks the scan of his stamp.",
            do: async (s) => {
              const upload = s.page.locator("label").filter({ hasText: /^Upload$/ });
              await s.hover(upload);
              const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), upload.click()]);
              await chooser.setFiles(STAMP);
            } },
          { fr: "L'aperçu apparaît aussitôt. Il appuie sur «Save Name Stamp», et confirme encore avec son mot de passe.",
            en: "The preview appears at once. He presses “Save Name Stamp”, and confirms with his password again.",
            do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("button", { name: "Save Name Stamp" })); await withPassword(s); } },
          { fr: "Le cachet s'imprime à droite de la signature, tel qu'il a été envoyé.",
            en: "The stamp prints to the right of the signature, exactly as it was uploaded.",
            before: (s) => s.page.getByText("Your name stamp is saved.").waitFor({ state: "visible", timeout: 20000 }),
            do: (s) => soft(s, s.page.getByRole("img", { name: "Name Stamp" })) },
          { fr: "«Remove» les retire. Les documents déjà signés gardent la signature qu'ils portent.",
            en: "“Remove” takes them away. Documents already signed keep the signature they carry.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Remove" }).first()) },
        ],
      }],
    },

    {
      name: "Signer",
      en: "Signing",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-signature", env: "sandbox",
        lines: [
          { fr: "Retour dans «My HR». L'avance attend dans «Waiting on You». Il appuie sur «Sign».",
            en: "Back in My HR. The advance is waiting in “Waiting on You”. He presses “Sign”.",
            do: async (s) => {
              await s.wait(1);
              await s.click(area(s, "My HR"));
              await soft(s, s.page.getByText(/^Sign for your .* advance/).first());
              await s.click(s.page.getByRole("button", { name: "Sign", exact: true }).first());
            } },
          { fr: "Sa signature est là, sous l'accord. Il coche «Add My Name Stamp» pour y ajouter son cachet.",
            en: "His signature is there, under the agreement. He ticks “Add My Name Stamp” to add his stamp.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Sign the Agreement" });
              await soft(s, d.getByText("Your Signature"));
              await s.wait(0.8);
              await s.click(d.getByRole("checkbox", { name: "Add My Name Stamp" }));
            } },
          { fr: "Il appuie sur «Apply My Signature», puis confirme avec son mot de passe.",
            en: "He presses “Apply My Signature”, then confirms with his password.",
            do: async (s) => { await s.click(s.page.getByRole("dialog", { name: "Sign the Agreement" }).getByRole("button", { name: "Apply My Signature" })); await withPassword(s); } },
          { fr: "«Signed and sent to HR.» La demande part aux RH, qui l'accordent ou la refusent.",
            en: "“Signed and sent to HR.” The request goes to HR, who grant it or turn it down.",
            before: (s) => s.page.getByText("Signed and sent to HR.").waitFor({ state: "visible", timeout: 20000 }) },
          { fr: "En haut, «Signing unlocked» et un compte à rebours : pendant cinq minutes, il signe sans confirmer à nouveau.",
            en: "At the top, “Signing unlocked” and a countdown: for five minutes, he signs without confirming again.",
            do: (s) => soft(s, s.page.getByText(/^Signing unlocked/).first()) },
          { fr: "«End now» referme ce délai, si vous quittez votre poste.",
            en: "“End now” closes that window, if you leave your desk.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /End now/ }).first()) },
          { fr: "Il en profite. Dans «Pay», sur le bulletin de novembre, il appuie sur «Confirm Receipt».",
            en: "He makes use of it. In “Pay”, on the November payslip, he presses “Confirm Receipt”.",
            do: async (s) => {
              await s.click(section(s, "Pay"));
              await s.click(s.page.getByRole("button", { name: "Confirm Receipt" }).first());
            } },
          { fr: "Pas de mot de passe cette fois. Le bulletin porte «Receipt Confirmed», et sa signature, dans la case du salarié.",
            en: "No password this time. The payslip shows “Receipt Confirmed”, and his signature, in the employee's box.",
            before: (s) => s.page.getByText("Receipt Confirmed").first().waitFor({ state: "visible", timeout: 20000 }),
            do: (s) => soft(s, s.page.getByText("Receipt Confirmed").first()) },
          { fr: "Dans «My Signature», «Signing History» garde chaque signature : le document, l'heure, la manière de confirmer et l'appareil.",
            en: "In My Signature, “Signing History” keeps every signature: the document, the time, how it was confirmed and the device.",
            do: async (s) => {
              await s.click(area(s, "My Signature"));
              await into(s, s.page.getByRole("heading", { name: "Signing History" }), "start");
              await soft(s, s.page.getByText("Salary Advance Agreement").first());
            } },
          { fr: "Une signature qui n'est pas la vôtre ? «That Wasn't Me» l'annule sur-le-champ, et prévient vos administrateurs.",
            en: "A signature that is not yours? “That Wasn't Me” cancels it at once, and alerts your administrators.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "That Wasn't Me" }).first()) },
        ],
      }],
    },

    {
      name: "Les notifications",
      en: "Notifications",
      shots: [{
        kind: "desktop", as: "brice", start: "/workspace/my-signature", env: "sandbox",
        lines: [
          { fr: "En haut à droite, la cloche compte les alertes que vous n'avez pas lues. Brice appuie dessus.",
            en: "Top right, the bell counts the alerts you have not read. Brice presses it.",
            do: async (s) => { await s.wait(1); await s.click(s.page.getByRole("button", { name: /notifications/i }).first()); } },
          { fr: "Les plus récentes d'abord. «View all notifications» ouvre la liste complète.",
            en: "The newest first. “View all notifications” opens the full list.",
            do: async (s) => { await s.wait(1.6); await s.click(s.page.getByRole("link", { name: "View all notifications" }).or(s.page.getByRole("button", { name: "View all notifications" })).first()); } },
          { fr: "C'est la section «Notifications». Trois chiffres : «Unread», «Total» et «High Priority». Chacun filtre la liste.",
            en: "This is the Notifications section. Three figures: “Unread”, “Total” and “High Priority”. Each one filters the list.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: "Show unread notifications" })); await s.wait(0.5); await soft(s, s.page.getByRole("button", { name: "Show all notifications" })); await s.wait(0.5); await soft(s, s.page.getByRole("button", { name: "Show high priority notifications" })); } },
          { fr: "Puis les filtres : «Search», «Priority», «Category», et les dates «From» et «To», jour d'abord.",
            en: "Then the filters: “Search”, “Priority”, “Category”, and the dates “From” and “To”, day first.",
            do: async (s) => { await soft(s, s.page.getByRole("searchbox", { name: "Search notifications" }).or(s.page.getByLabel("Search notifications")).first()); await s.wait(0.5); await soft(s, s.page.getByLabel("Category").first()); await s.wait(0.5); await soft(s, s.page.getByRole("textbox", { name: "From" }).first()); } },
          { fr: "Il choisit la catégorie «Tasks» : seules les alertes sur ses tâches restent.",
            en: "He chooses the “Tasks” category: only the alerts about his tasks remain.",
            do: async (s) => { const c = s.page.getByLabel("Category").first(); await s.hover(c); await c.selectOption({ label: "Tasks" }); await s.settle(600); } },
          { fr: "Il remet «All Categories» pour tout revoir.",
            en: "He sets “All Categories” back to see everything.",
            do: async (s) => { const c = s.page.getByLabel("Category").first(); await s.hover(c); await c.selectOption({ label: "All Categories" }); await s.settle(600); } },
          { fr: "Une alerte non lue est en gras. «Mark Read» la marque comme lue, sans l'ouvrir.",
            en: "An unread alert is in bold. “Mark Read” marks it read, without opening it.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("button", { name: "Mark Read" }).first()); } },
          { fr: "Le titre d'une alerte ouvre ce dont elle parle. Il appuie sur «Your review is ready».",
            en: "An alert's title opens what it is about. He presses “Your review is ready”.",
            do: (s) => s.click(s.page.getByRole("link", { name: "Your review is ready" }).first()) },
          { fr: "Son évaluation s'ouvre, déjà acceptée, et l'alerte est passée en lue. Il revient sur «Notifications».",
            en: "His review opens, already acknowledged, and the alert is now read. He goes back to “Notifications”.",
            do: async (s) => { await s.wait(2.4); await s.click(area(s, "Notifications")); } },
          { fr: "«Mark All Read», en haut, marque tout comme lu d'un coup.",
            en: "“Mark All Read”, at the top, marks everything read at once.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Mark All Read" })) },
          { fr: "Reste «Preferences» : ce que vous recevez, et comment.",
            en: "That leaves “Preferences”: what you receive, and how.",
            do: (s) => s.click(s.page.getByRole("radio", { name: "Preferences" }).or(s.page.getByRole("tab", { name: "Preferences" })).or(s.page.getByRole("button", { name: "Preferences", exact: true })).first()) },
          { fr: "Une ligne par catégorie, et trois colonnes : dans l'application, par courriel, et «Interrupt», une alerte qui s'affiche par-dessus votre travail.",
            en: "One row per category, and three columns: in the application, by email, and “Interrupt”, an alert that shows over your work.",
            do: async (s) => { await into(s, s.page.getByRole("table").first(), "center"); await soft(s, s.page.getByRole("columnheader", { name: "Interrupt" })); } },
          { fr: "Les alertes de sécurité restent toujours actives.",
            en: "Security alerts are always on.",
            do: (s) => soft(s, s.page.getByText("ALWAYS ON").or(s.page.getByText("Always on")).first()) },
          { fr: "Brice ne veut plus de courriel pour ses tâches. Il décoche la case, et appuie sur «Save Preferences».",
            en: "Brice no longer wants email about his tasks. He unticks the box, and presses “Save Preferences”.",
            do: async (s) => {
              await s.click(s.page.getByRole("checkbox", { name: "Email: Tasks" }));
              await s.wait(0.6);
              await s.click(s.page.getByRole("button", { name: "Save Preferences" }));
            } },
          { fr: "Ces réglages ne valent que pour vous.",
            en: "These settings are yours alone.",
            do: (s) => soft(s, s.page.getByText("Preferences saved.")) },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "brice", start: "/workspace/my-hr", env: "sandbox",
        // A retake of this shot alone: the request an earlier take sent would overlap the one it types.
        ground: () => ground.forgetLeaveRequests([PHONE_LEAVE.reason]),
        label: { eyebrow: "Sur téléphone · On the phone", title: "Brice Mbarga", subtitle: "Mes RH et les notifications" },
        lines: [
          { fr: "Sur son téléphone, «My HR» présente la même page, en une colonne.",
            en: "On his phone, My HR shows the same page, in one column.",
            do: async (s) => { await s.wait(1.5); await soft(s, s.page.getByRole("heading", { name: "Waiting on You" })); } },
          { fr: "Les onglets défilent sur le côté, du doigt.",
            en: "The tabs scroll sideways, with a finger.",
            do: async (s) => {
              // The strip inside the navigation is what scrolls, not the navigation itself.
              const strip = s.page.getByRole("navigation", { name: "My HR sections" }).locator(".scroll-strip").first();
              await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "smooth" }));
              await s.wait(1.6);
              await strip.evaluate((el) => el.scrollTo({ left: 0, behavior: "smooth" }));
            } },
          { fr: "Il demande deux jours en janvier, pour un mariage. Il touche «Request Leave».",
            en: "He asks for two days in January, for a wedding. He taps “Request Leave”.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "Request Leave" }).first(), "center"); await s.click(s.page.getByRole("button", { name: "Request Leave" }).first()); } },
          { fr: "Les dates se tapent ici aussi jour d'abord : le quatorze et le quinze janvier.",
            en: "Here too, dates are typed day first: the fourteenth and the fifteenth of January.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request Leave" });
              await s.type(d.getByRole("textbox", { name: /^From/ }), PHONE_LEAVE.from, { delay: 80 });
              await s.type(d.getByRole("textbox", { name: /^To/ }), PHONE_LEAVE.to, { delay: 80 });
            } },
          { fr: "La raison, puis «Send Request».",
            en: "The reason, then “Send Request”.",
            do: async (s) => {
              const d = s.page.getByRole("dialog", { name: "Request Leave" });
              await s.type(d.getByRole("textbox", { name: "Reason" }), PHONE_LEAVE.reason, { delay: 45 });
              await s.click(d.getByRole("button", { name: "Send Request" }));
            } },
          { fr: "Dans «Notifications», les chiffres et les filtres passent l'un sous l'autre.",
            en: "In Notifications, the figures and the filters stack one under the other.",
            do: async (s) => {
              await s.wait(1.2);
              // The section's own link, as a person would: a reload stalls the phone's camera.
              await s.click(area(s, "Notifications"));
              await soft(s, s.page.getByRole("button", { name: "Show unread notifications" }));
            } },
          { fr: "Chaque alerte devient une carte : son titre, sa priorité, sa catégorie et son heure.",
            en: "Each alert becomes a card: its title, its priority, its category and its time.",
            do: async (s) => { await into(s, s.page.getByRole("button", { name: "Mark Read" }).first(), "center"); } },
          { fr: "«Mark Read», en bas de la carte, la marque comme lue.",
            en: "“Mark Read”, at the bottom of the card, marks it read.",
            do: async (s) => { await s.wait(0.8); await s.click(s.page.getByRole("button", { name: "Mark Read" }).first()); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la deuxième partie de «My Workspace», et pour toute la section.",
            en: "That wraps up the second part of My Workspace, and the whole section." },
          { fr: "Dans «My HR», vous suivez vos présences, demandez un congé ou une avance, lisez vos bulletins et répondez aux RH.",
            en: "In My HR, you follow your attendance, ask for leave or an advance, read your payslips and answer HR." },
          { fr: "«My Signature» garde votre signature et votre cachet, et la trace de tout ce que vous avez signé.",
            en: "My Signature keeps your signature and your stamp, and a record of everything you signed." },
          { fr: "«Notifications» rassemble vos alertes, et vous laisse choisir ce que vous recevez.",
            en: "Notifications gathers your alerts, and lets you choose what you receive." },
          { fr: "La première partie présentait «Today», «Tasks», «Calendar» et «Analytics».",
            en: "Part one covered Today, Tasks, Calendar and Analytics." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent, avec le passage de la vidéo qui le montre.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you, with the moment of the video that shows it." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
