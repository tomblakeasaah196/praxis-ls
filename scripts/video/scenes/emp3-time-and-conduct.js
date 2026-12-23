"use strict";
/**
 * Praxis LS, Empower part 3: Temps et discipline (doc/manual/hr-time.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * A morning in Human Resources: who is in, a clock-in that waits, what an unusual clock-in does, a day put right,
 * what a late day costs, then leave (and the director's yes on his phone), and discipline from the question to
 * the decision. Attendance is always LIVE, so its shots are filmed in the filming copy's LIVE: the clock-ins there
 * are the invented ones of time-ground, for the morning of 1 December 2026.
 *
 * The cases of Discipline are dated 21 to 23 December, so its shots stand on the 23rd.
 */
const { CLOCK, prepare, fresh, freshLater, atLastAnswer, morningGoesOn, btn, top, box, pick, choose } = require("../empower");
const { soft, bring } = require("../helpers");

const CASES_DAY = "2026-12-23T09:30:00+01:00";
const heading = (s, name) => s.page.getByRole("heading", { name: new RegExp(`^${name}`) }).first();
/** A person's own line in a table: the first row that carries their name. */
const line = (s, name, extra) => { const r = s.page.locator("tr").filter({ hasText: name }); return (extra ? r.filter({ hasText: extra }) : r).first(); };
/** Bring a heading near the top of the page and point at it. */
const show = async (s, name) => { const h = heading(s, name); await bring(s, h, "start"); await soft(s, h); };

module.exports = {
  id: "emp3-time-and-conduct",
  file: "Praxis-LS-15-Temps-Discipline-FR-EN",
  clock: CLOCK,
  meta: { title: "Praxis LS · Empower, partie 3 : temps et discipline / Empower, Part 3: Time and Conduct", artist: "JBS Praxis" },
  help: { title: { fr: "Empower, partie 3 : temps et discipline", en: "Empower, Part 3: Time and Conduct" }, series: "Empower", part: 3, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Empower · Partie 3",
    title: "Temps et discipline",
    subtitle: "Attendance, Leave, Discipline",
    english: "Time and conduct",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Empower · Partie 3",
    title: "Merci",
    subtitle: "Des faits, une réponse, une décision",
    english: "Thank you. Facts, an answer, a decision",
    left: "smartls.praxisls.com",
  },
  prepare,

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la troisième vidéo sur les ressources humaines : les présences, les congés et la discipline.",
            en: "Welcome to the third video about human resources: attendance, leave and discipline." },
          { fr: "Vous verrez qui est là ce matin, comment répondre à une demande de congé, et comment traiter une faute.",
            en: "You will see who is in this morning, how to answer a leave request, and how to deal with misconduct." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous suivrez Clarisse Moukouri, des ressources humaines, et Patrick Etoundi, le directeur. Tout est fictif.",
            en: "You will follow Clarisse Moukouri, from Human Resources, and Patrick Etoundi, the director. It is all fictional." },
        ],
      }],
    },

    {
      name: "Qui est là ce matin",
      en: "Who is in this morning",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/attendance", env: "live", ground: fresh, setup: morningGoesOn,
        lines: [
          { fr: "«Attendance» s'ouvre sur «Today» : qui a pointé, qui manque, et ce qui attend votre réponse.",
            en: "Attendance opens on Today: who has clocked in, who is missing, and what waits for your answer.",
            do: async (s) => { await s.wait(0.6); await soft(s, btn(s, "Today")); } },
          { fr: "Chaque ligne dit l'heure, le lieu et l'appareil. Josiane Ekambi est sur place, au bureau de Bonanjo.",
            en: "Each line gives the time, the place and the device. Josiane Ekambi is on site, at the Bonanjo office.",
            do: async (s) => { await show(s, "Clock-ins"); await s.wait(0.4); await soft(s, line(s, "Josiane Ekambi", "07:55")); } },
          { fr: "Carine Fokou a trente-quatre minutes de retard. Dix minutes sont tolérées chaque matin.",
            en: "Carine Fokou is thirty-four minutes late. Ten minutes are allowed every morning.",
            do: (s) => soft(s, s.page.getByText("Late 34 min").first()) },
          { fr: "Sous «Not In Yet», Serge Ndzana est attendu, et n'a pas pointé. Les congés et les jours fériés n'y sont pas.",
            en: "Under Not In Yet, Serge Ndzana is expected, and has not clocked in. Leave and public holidays are left out.",
            do: (s) => show(s, "Not In Yet") },
          { fr: "Un pointage n'est jamais refusé. S'il est inhabituel, il est signalé, ou mis en attente.",
            en: "A clock-in is never refused. If it is unusual, it is marked, or held.",
            do: (s) => show(s, "Held for Approval") },
          { fr: "Nadège Tchouameni a pointé loin de tout site, avec un nouveau téléphone. Elle était chez un client.",
            en: "Nadège Tchouameni clocked in far from every worksite, with a new phone. She was at a client's.",
            do: (s) => soft(s, line(s, "Nadège Tchouameni", "5.2 km")) },
          { fr: "«Approve» fait compter sa journée. «Reject» demande une raison, qu'elle lirait.",
            en: "Approve makes her day count. Reject asks for a reason, which she would read.",
            do: async (s) => { await soft(s, btn(s, "Reject")); await s.wait(0.5); await s.click(btn(s, "Approve")); await s.wait(1.4); } },
        ],
      }],
    },

    {
      name: "Les règles du pointage",
      en: "The clock-in rules",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/attendance", env: "live", ground: fresh,
        lines: [
          { fr: "Plus bas, «Clock-In Rules» décide pour un pointage loin de tout site, ou depuis un nouvel appareil.",
            en: "Further down, Clock-In Rules decides for a clock-in away from every worksite, or from a new device.",
            do: async (s) => { await s.wait(0.5); await show(s, "Clock-In Rules"); await s.wait(0.4); await soft(s, pick(s.page, "Clock-In Away From Every Worksite")); } },
          { fr: "«Count It» le compte. «Count It and Flag It» le compte et le signale. «Hold It for Approval» attend votre accord.",
            en: "Count It counts it. Count It and Flag It counts it and marks it. Hold It for Approval waits for your yes.",
            do: (s) => soft(s, pick(s.page, "Clock-In From a New Device")) },
          { fr: "Clarisse veut décider elle-même quand on pointe loin d'un site. Elle confirme avec «Hold Them».",
            en: "Clarisse wants to decide herself when someone clocks in away from a site. She confirms with Hold Them.",
            do: async (s) => { await choose(s, pick(s.page, "Clock-In Away From Every Worksite"), "Hold It for Approval"); await s.wait(1.2); await s.click(btn(s, "Hold Them", top(s))); await s.wait(1.2); } },
          { fr: "«Registered Devices» liste les téléphones et les ordinateurs. Celui de Nadège attend.",
            en: "Registered Devices lists the phones and the computers. Nadège's is waiting.",
            do: async (s) => { await show(s, "Registered Devices"); await s.wait(0.4); await soft(s, btn(s, "New Android Phone")); } },
          { fr: "«Approve» quand vous le reconnaissez. «Block», sinon : ses pointages attendront toujours votre accord.",
            en: "Approve when you recognise it. Block, if not: its clock-ins will always wait for your yes.",
            do: async (s) => { const r = s.page.locator("tr").filter({ has: s.page.getByRole("button", { name: "New Android Phone", exact: true }) }); await soft(s, btn(s, "Block", r)); await s.wait(0.5); await s.click(btn(s, "Approve", r)); await s.wait(1.2); } },
          { fr: "Approuvez les appareils connus avant de retenir les nouveaux. Sinon, tout le monde attend le premier matin.",
            en: "Approve the devices you know before you hold the new ones. Otherwise, everyone waits on the first morning." },
          { fr: "Un site, c'est un point et un cercle autour. «New Worksite» en ajoute un, avec son rayon en mètres.",
            en: "A worksite is a point and a circle around it. New Worksite adds one, with its radius in metres.",
            do: async (s) => { await bring(s, btn(s, "New Worksite"), "start"); await s.click(btn(s, "New Worksite")); await s.wait(1); await soft(s, top(s).getByRole("spinbutton", { name: "Radius (M)" })); } },
        ],
      }],
    },

    {
      name: "L'historique, et corriger un jour",
      en: "The history, and correcting a day",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/attendance", env: "live", ground: fresh,
        lines: [
          { fr: "Chaque nuit, Praxis clôt la journée : une ligne par personne. «History» montre la période de votre choix.",
            en: "Every night, Praxis settles the day: one line per person. History shows the period you choose.",
            do: async (s) => { await s.wait(0.5); await s.click(btn(s, "History")); await s.wait(0.9); await s.click(btn(s, "This Quarter")); await s.wait(1.2); } },
          { fr: "Vous lisez la présence, la ponctualité, les absences et les retards. Chaque carré de couleur est un jour.",
            en: "You read attendance, punctuality, absences and lateness. Each coloured square is a day.",
            do: async (s) => { for (const t of ["Attendance Rate", "Punctuality", "Absences"]) { await soft(s, s.page.getByText(t).first()); await s.wait(0.4); } } },
          { fr: "«Compare» met toute l'équipe côte à côte. «Download Excel» donne les mêmes jours dans un classeur.",
            en: "Compare puts the whole team side by side. Download Excel gives the same days in a workbook.",
            // The hint of "Compare" opens under the pointer or on the focus the window gives back, and covers the
            // button named next: the window is closed with its own cross, and the focus dropped.
            do: async (s) => { await s.click(btn(s, "Compare")); await s.wait(1.9); await s.click(btn(s, "Close", top(s))); await btn(s, "Compare").blur(); await soft(s, btn(s, "Download Excel")); } },
          { fr: "Le 30 novembre, Serge est noté absent. Or il était au port toute la journée. Clarisse appuie sur «Change».",
            en: "On 30 November, Serge is marked absent. But he was at the port all day. Clarisse presses “Change”.",
            speech: "Le trente novembre, Serge est noté absent. Or il était au port toute la journée. Clarisse appuie sur «Change».",
            do: async (s) => { await bring(s, s.page.getByText("Times in Douala time").first(), "start"); const r = line(s, "Serge Ndzana", "Absent"); await bring(s, r); await s.click(btn(s, "Change", r)); await s.wait(0.8); } },
          { fr: "Elle laisse «Present», et dit pourquoi. Serge lira cette raison sur sa fiche.",
            en: "She leaves Present, and says why. Serge will read this reason on his record.",
            do: async (s) => { await soft(s, pick(top(s), "Change To")); await s.type(box(top(s), "Why"), "At the port with a client all day, no signal", { delay: 40 }); } },
          { fr: "«Save Change» refait le compte. «Undo Change» remettrait ce que disait le pointage.",
            en: "Save Change counts again. Undo Change would put back what the clock said.",
            do: async (s) => { await s.click(btn(s, "Save Change", top(s))); await s.wait(1.8); await s.click(btn(s, "Change", line(s, "Serge Ndzana", "30 Nov 2026"))); await s.wait(0.8); await soft(s, btn(s, "Undo Change", top(s))); } },
        ],
      }],
    },

    {
      name: "Ce que coûte un retard",
      en: "What a late day costs",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/training?view=rules", env: "live", ground: fresh,
        lines: [
          { fr: "Au départ, un retard ne coûte rien. Il faut deux choses : une règle active, et un interrupteur.",
            en: "To begin with, being late costs nothing. It takes two things: a rule that is on, and a switch.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText("No rule is switched on").first()); } },
          { fr: "Les règles sont dans «House Rules». Celle-ci retire dix pour cent de la journée après une heure de retard.",
            en: "The rules are in House Rules. This one takes ten percent of the day after an hour of lateness.",
            do: async (s) => { await soft(s, s.page.getByText("Lateness deduction").first()); await s.wait(0.6); await soft(s, s.page.getByText(/10% after 60 min/).first()); } },
          { fr: "«Edit» change les paliers. La règle peut aussi demander une explication, sans rien retirer.",
            en: "Edit changes the tiers. The rule can also ask for an explanation, and take nothing.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Edit", exact: true }).nth(1)); await s.wait(1); await soft(s, pick(top(s), "What It Does")); } },
          { fr: "L'interrupteur est dans «Attendance». Prévenez vos équipes avant : une retenue découverte sur la paie se conteste.",
            en: "The switch is in Attendance. Tell your staff first: a deduction discovered on the payslip is disputed.",
            before: async (s) => { await s.key("Escape"); await s.wait(0.3); await s.go("/hr/attendance"); await s.settle(900); },
            do: async (s) => { await s.click(s.page.getByRole("switch", { name: "Charge for Lateness and Absence" })); await s.wait(1.2); } },
          { fr: "Clarisse n'est pas prête : elle répond «Not Yet». Rien n'est retiré à personne.",
            en: "Clarisse is not ready: she answers “Not Yet”. Nothing is taken from anyone.",
            do: async (s) => { await s.click(btn(s, "Not Yet", top(s))); await s.wait(1); } },
        ],
      }],
    },

    {
      name: "Répondre à une demande de congé",
      en: "Answering a leave request",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/leave", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Leave» s'ouvre sur les demandes sans réponse : le type, les dates, les jours, et ce qu'il reste.",
            en: "Leave opens on the unanswered requests: the kind, the dates, the days, and what is left.",
            do: async (s) => { await s.wait(0.6); await soft(s, btn(s, "Pending")); await s.wait(0.5); await soft(s, line(s, "Brice Mbarga")); } },
          { fr: "Les employés demandent dans «My HR». Leur responsable répond d'abord, puis la personne suivante.",
            en: "Employees ask in My HR. Their manager answers first, then the next person.",
            do: (s) => soft(s, s.page.getByText(/^Waiting for Patrick Etoundi/).first()) },
          { fr: "La demande de Brice attend Clarisse. Quatre jours, et il en a plus de vingt.",
            en: "Brice's request is waiting for Clarisse. Four days, and he has more than twenty.",
            do: async (s) => { await s.click(btn(s, "Brice Mbarga")); await s.wait(1); await soft(s, top(s).getByText("Leave Balance").first()); } },
          { fr: "«Approve» : Brice est prévenu, et les jours sont retirés de son solde. «Reject» demande une raison.",
            en: "Approve: Brice is told, and the days come off his balance. Reject asks for a reason.",
            do: async (s) => { await soft(s, btn(s, "Reject", top(s))); await s.wait(0.5); await s.click(btn(s, "Approve", top(s))); await s.wait(1.6); } },
          { fr: "«New Request» enregistre la demande d'un collègue qui a téléphoné. Elle suit le même chemin.",
            en: "New Request records the request of a colleague who phoned. It goes the same way.",
            do: async (s) => { await s.click(btn(s, "New Request")); await s.wait(1); await soft(s, pick(top(s), "Request")); } },
          { fr: "Une mission est un déplacement de travail. Elle ne retire aucun jour de congé.",
            en: "A mission is work, away from the office. It takes no day of leave.",
            do: async (s) => { await choose(s, pick(top(s), "Request"), "Mission"); await s.wait(0.6); } },
          { fr: "Dans «All», «End Early» sert quand quelqu'un rentre plus tôt : les jours restants lui sont rendus.",
            en: "In All, End Early is for someone who comes back sooner: the days left are given back.",
            before: async (s) => { await s.click(btn(s, "Cancel", top(s))); await s.wait(0.4); },
            do: async (s) => { await s.click(btn(s, "All")); await s.wait(1); const r = line(s, "Lydie Abena"); await bring(s, r); await soft(s, btn(s, "End Early", r)); } },
        ],
      }],
    },

    {
      name: "Les types de congé",
      en: "The kinds of leave",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/leave", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Leave Settings» tient la liste des congés. Le congé annuel se gagne chaque mois : un jour et demi.",
            en: "Leave Settings holds the list of leave types. Annual leave is earned every month: a day and a half.",
            do: async (s) => { await s.wait(0.4); await s.click(btn(s, "Leave Settings")); await s.wait(1.1); await soft(s, s.page.getByText("1.5 days a month").first()); } },
          { fr: "Ce qui reste au 31 décembre est perdu, sauf si vous choisissez de le reporter.",
            en: "What is left on 31 December is lost, unless you choose to carry it over.",
            speech: "Ce qui reste au trente et un décembre est perdu, sauf si vous choisissez de le reporter.",
            do: async (s) => { await s.click(btn(s, "Edit")); await s.wait(0.9); await soft(s, top(s).getByLabel("Carry-over Days").first()); } },
          { fr: "«Add Allowance» donne à une personne son propre nombre de jours. Serge en gagne deux par mois, après sept ans.",
            en: "Add Allowance gives one person their own number of days. Serge earns two a month, after seven years.",
            before: async (s) => { await s.click(btn(s, "Cancel", top(s))); await s.wait(0.4); },
            do: async (s) => { await bring(s, btn(s, "Add Allowance")); await soft(s, btn(s, "Add Allowance")); await s.wait(0.5); await soft(s, line(s, "Serge Ndzana")); } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "patrick", start: "/hr/leave", env: "sandbox", ground: () => atLastAnswer("Arlette Nkoulou", "patrick"),
        label: { eyebrow: "Sur téléphone · On the phone", title: "Patrick Etoundi", subtitle: "Leave" },
        lines: [
          { fr: "Patrick Etoundi, le directeur, répond depuis son téléphone. La demande d'Arlette Nkoulou l'attend.",
            en: "Patrick Etoundi, the director, answers from his phone. Arlette Nkoulou's request is waiting for him.",
            do: async (s) => { await s.wait(0.8); const a = s.page.getByText("Arlette Nkoulou").locator("visible=true").first(); await bring(s, a); await s.wait(0.3); await s.click(a); await s.wait(1); } },
          { fr: "Quatre jours en famille à la fin de l'année. Il lui en restera quatorze.",
            en: "Four days with her family at the end of the year. She will have fourteen left.",
            do: (s) => soft(s, top(s).getByText(/14 left/).first()) },
          { fr: "Il touche «Approve». Arlette le sait aussitôt.",
            en: "He taps Approve. Arlette knows at once.",
            do: async (s) => { await s.click(btn(s, "Approve", top(s))); await s.wait(1.6); } },
        ],
      }],
    },

    {
      name: "Poser une question par écrit",
      en: "Asking a question in writing",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/discipline", env: "sandbox", ground: freshLater, clock: CASES_DAY,
        lines: [
          { fr: "«Discipline» range les dossiers par étape : à décider, en retard, à faire approuver, ou en attente d'une réponse.",
            en: "Discipline sorts the cases by stage: to decide, overdue, to be approved, or awaiting an answer.",
            do: async (s) => { await s.wait(0.6); for (const n of ["To Decide", "Overdue", "Awaiting Approval", "Awaiting Answer"]) { await soft(s, btn(s, `Show cases: ${n}`)); await s.wait(0.35); } } },
          { fr: "Avant toute sanction, on pose une question. Clarisse appuie sur «New Query», et choisit l'employé.",
            en: "Before any sanction, you ask a question. Clarisse presses “New Query”, and chooses the employee.",
            do: async (s) => { await s.click(btn(s, "New Query")); await s.wait(0.9); await s.click(btn(s, "Employee", top(s))); await s.wait(0.8); await s.type(s.page.getByRole("textbox", { name: "Search employees" }), "Grace", { delay: 70 }); await s.wait(0.8); await s.click(s.page.getByRole("option", { name: /Grace Abena/ }).first()); await s.wait(0.7); } },
          { fr: "Dans «Details», elle écrit les faits : quoi, quand, où. C'est ce qu'il lira.",
            en: "In Details, she writes the facts: what, when, where. This is what they will read.",
            do: async (s) => { await s.type(box(top(s), "Subject"), "Client file left on the counter", { delay: 38 }); await s.type(box(top(s), "Details"), "On Monday at 17:30, a client's file was left open on the front desk.", { delay: 22 }); } },
          { fr: "«Answer By» lui laisse au moins deux jours, et tombe toujours un jour où il travaille.",
            en: "Answer By leaves them at least two days, and always falls on a day they work.",
            do: async (s) => { await bring(s, box(top(s), "Answer By")); await soft(s, box(top(s), "Answer By")); } },
          { fr: "«Send Query» : l'employé est prévenu, et répond dans «My HR».",
            en: "Send Query: the employee is told, and answers in My HR.",
            do: async (s) => { await s.click(btn(s, "Send Query", top(s))); await s.wait(1.6); } },
        ],
      }],
    },

    {
      name: "Lire la réponse et décider",
      en: "Reading the answer and deciding",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/discipline", env: "sandbox", ground: freshLater, clock: CASES_DAY,
          lines: [
            { fr: "Rodrigue Talla a répondu. La question et sa réponse se lisent ensemble : il a oublié de fermer son camion.",
              en: "Rodrigue Talla has answered. The question and his answer are read together: he forgot to lock his truck.",
              do: async (s) => { await s.wait(0.5); await s.click(btn(s, "Rodrigue Talla")); await s.wait(1.1); await soft(s, top(s).getByText(/^I handed the papers/).first()); } },
            { fr: "«Sanction» propose un avertissement, un blâme, une suspension, une rétrogradation ou un licenciement.",
              en: "Sanction offers a warning, a reprimand, a suspension, a demotion or a dismissal.",
              do: async (s) => { await s.click(btn(s, "Sanction", top(s))); await s.wait(1.6); } },
            { fr: "Une suspension ou un licenciement demande l'accord de quelqu'un qui peut approuver.",
              en: "A suspension or a dismissal needs the yes of somebody who can approve." },
            { fr: "Ici, la réponse suffit. «Close Without Sanction» clôt le dossier, avec un mot si vous voulez.",
              en: "Here, the answer is enough. Close Without Sanction closes the case, with a note if you like.",
              before: async (s) => { await s.click(btn(s, "Cancel", top(s))); await s.wait(0.6); if (!await btn(s, "Close Without Sanction").isVisible().catch(() => false)) { await s.click(btn(s, "Rodrigue Talla")); await s.wait(0.8); } },
              do: async (s) => { await s.click(btn(s, "Close Without Sanction")); await s.wait(1); await s.click(btn(s, "Close Query", top(s))); await s.wait(1.6); } },
          ],
        },
        {
          kind: "desktop", as: "clarisse", start: "/hr/discipline", env: "sandbox", ground: freshLater, clock: CASES_DAY,
          lines: [
            { fr: "Pour les retards, Praxis pose la question lui-même, chaque lundi, après trois retards dans la semaine.",
              en: "For lateness, Praxis asks the question itself, every Monday, after three late days in the week.",
              do: async (s) => { await s.wait(0.5); await soft(s, line(s, "Yannick Essomba", "Weekly lateness")); } },
            { fr: "Au bout de trois questions en trois mois, il prépare un avertissement. L'employé n'en sait rien.",
              en: "After three questions in three months, it prepares a warning. The employee knows nothing of it.",
              do: async (s) => { await s.click(btn(s, "Yannick Essomba", line(s, "Yannick Essomba", "Formal warning"))); await s.wait(1.2); } },
            { fr: "Vous lisez chaque jour de retard, et ce que Yannick a répondu.",
              en: "You read each late day, and what Yannick answered.",
              do: async (s) => { await soft(s, top(s).getByText(/^The road works at Ndokoti/).first()); await s.wait(0.6); await bring(s, top(s).getByText(/^My son started/).first()); await soft(s, top(s).getByText(/^My son started/).first()); } },
            { fr: "«Review and Issue» l'envoie, après relecture. «Drop Warning» l'abandonne, et le compte repart de zéro.",
              en: "Review and Issue sends it, once you have read it. Drop Warning gives it up, and the count starts again from zero.",
              do: async (s) => { await soft(s, btn(s, "Review and Issue", top(s))); await s.wait(0.7); await soft(s, btn(s, "Drop Warning", top(s))); } },
          ],
        },
        {
          kind: "desktop", as: "patrick", start: "/hr/discipline", env: "sandbox", ground: freshLater, clock: CASES_DAY,
          lines: [
            { fr: "Le directeur trouve ce qui attend son accord dans «Awaiting Approval» : une suspension de trois jours.",
              en: "The director finds what waits for his yes in Awaiting Approval: a three-day suspension.",
              do: async (s) => { await s.wait(0.5); await s.click(btn(s, "Show cases: Awaiting Approval")); await s.wait(0.9); await s.click(btn(s, "Francis Ekwalla")); await s.wait(1); } },
            { fr: "«Approve» l'accorde : elle s'applique à partir de son premier jour. «Decline» la refuse, et Francis n'en saurait rien.",
              en: "Approve agrees to it: it applies from its first day. Decline refuses it, and Francis would never know.",
              do: async (s) => { await soft(s, btn(s, "Decline", top(s))); await s.wait(0.6); await s.click(btn(s, "Approve", top(s))); await s.wait(1); await s.click(btn(s, "Approve", top(s))); await s.wait(1.6); } },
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
          { fr: "Voilà pour le temps de travail et la discipline.",
            en: "That wraps up working time and conduct." },
          { fr: "Un pointage n'est jamais perdu, chaque demande de congé reçoit sa réponse, et la question vient avant la sanction.",
            en: "A clock-in is never lost, every leave request gets its answer, and the question comes before the sanction." },
          { fr: "La dernière vidéo présente la paie et les évaluations.",
            en: "The last video covers pay and appraisals." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
