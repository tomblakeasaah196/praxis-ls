"use strict";
/**
 * Praxis LS, Empower part 1: Vos employés (doc/manual/hr-people.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The four Empower videos and what each covers were agreed with the owner on 23/12/2026; each follows its
 * chapter. This one: Employees, Contracts and Organisation. Clarisse Moukouri, from Human Resources, reads
 * Estelle's record, adds Solange, checks Rodrigue's identity card, sees what ending an employment does,
 * completes a contract and imports a list; Patrick Etoundi, the CEO, opens a contract to sign and the chart.
 * What an employee does for themselves is in My Workspace part 2 and is not filmed again.
 *
 * Two windows are shown and not finished: the company's signature asks Patrick to prove it is him, and the
 * papers request ends on a private link, and neither belongs in a video.
 */
const path = require("node:path");
const { CLOCK, prepare, fresh, btn, top, row, box, pick, words, screen, choose, pickFile } = require("../empower");
const { CONTRACTS } = require("../people-ground");
const { soft, bring } = require("../helpers");

/** The product's own template, filled (scripts/guide/samples/make-employees-import.js). */
const LIST = path.join(__dirname, "..", "..", "guide", "samples", "employees-import.xlsx");

const search = (s) => s.page.locator('input[placeholder^="Search name or matricule"]').first();
const person = (s, name) => s.page.getByRole("button", { name: new RegExp(`^${name}`) }).first();
const sections = (s) => s.page.locator('nav[aria-label="Employee sections"]').last();
const section = (s, name) => sections(s).getByRole("button", { name: new RegExp(`^${name}`) }).first();
const view = (s, name) => s.page.getByRole("radio", { name, exact: true }).first();

module.exports = {
  id: "emp1-your-people",
  file: "Praxis-LS-13-Vos-Employes-FR-EN",
  clock: CLOCK,
  meta: { title: "Praxis LS · Empower, partie 1 : vos employés / Empower, Part 1: Your People", artist: "JBS Praxis" },
  help: { title: { fr: "Empower, partie 1 : vos employés", en: "Empower, Part 1: Your People" }, series: "Empower", part: 1, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Empower · Partie 1",
    title: "Vos employés",
    subtitle: "Employees, Contracts, Organisation",
    english: "Your people",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Empower · Partie 1",
    title: "Merci",
    subtitle: "Une fiche complète, et le reste en découle",
    english: "Thank you. A complete record, and the rest follows",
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
          { fr: "Bienvenue dans la première vidéo sur les ressources humaines, dans «Empower» : vos employés.",
            en: "Welcome to the first video about human resources, in Empower: your people." },
          { fr: "Nous verrons les fiches du personnel, leurs papiers, leurs contrats, et l'organigramme.",
            en: "We will see staff records, their papers, their contracts, and the organisation chart." },
          { fr: "Ce que chacun fait pour soi, dans «My HR», est dans la vidéo sur «My Workspace».",
            en: "What people do for themselves, in My HR, is in the video about My Workspace." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous rencontrerez Clarisse Moukouri, des ressources humaines, et Patrick Etoundi, le directeur général.",
            en: "You will meet Clarisse Moukouri, from Human Resources, and Patrick Etoundi, the managing director." },
          { fr: "Les personnes et les données sont fictives.",
            en: "The people and data are fictional." },
        ],
      }],
    },

    {
      name: "La liste du personnel",
      en: "The staff list",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Employees» se trouve dans «Empower». Clarisse y trouve une fiche pour chaque personne de l'entreprise.",
            en: "Employees is under Empower. Clarisse finds one record there for each person in the company.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("link", { name: "Empower", exact: true }).first()); await s.wait(0.5); await soft(s, screen(s, "Employees")); } },
          { fr: "«Staff» montre les personnes, et «Contracts», leurs contrats.",
            en: "Staff shows the people, and Contracts, their contracts.",
            do: async (s) => { await soft(s, view(s, "Staff")); await s.wait(0.4); await soft(s, view(s, "Contracts")); } },
          { fr: "La recherche trouve quelqu'un par son nom ou son matricule.",
            en: "The search finds someone by name or staff number.",
            do: (s) => soft(s, search(s)) },
          { fr: "Les filtres n'apparaissent que s'ils servent : ici, une personne pas encore arrivée, et des papiers à vérifier.",
            en: "The filters appear only when they are useful: here, someone not started yet, and papers to check.",
            do: async (s) => { await soft(s, btn(s, "Not started")); await s.wait(0.5); await soft(s, s.page.getByRole("button", { name: /^Papers to Check \(/ }).first()); } },
          { fr: "«Active» : au travail, et payé. «Pending» : embauché, mais pas encore arrivé.",
            en: "Active: at work, and paid. Pending: hired, but not here yet.",
            do: async (s) => { await soft(s, person(s, "Brice Mbarga").getByText("Active", { exact: true })); await s.wait(0.5); await bring(s, person(s, "Estelle Manga")); await soft(s, person(s, "Estelle Manga").getByText("Pending", { exact: true })); } },
          { fr: "Un point à côté d'un nom veut dire que cette personne n'a pas encore d'accès à Praxis.",
            en: "A dot beside a name means this person has no login yet.",
            do: (s) => soft(s, person(s, "Rodrigue Talla")) },
          { fr: "La direction et la finance voient ces fiches, sans les modifier et sans les salaires.|Les autres ne voient que la leur.",
            en: "Management and Finance see these records, without changing them and without pay.|Everyone else sees only their own." },
        ],
      }],
    },

    {
      name: "Une fiche, onglet par onglet",
      en: "A record, tab by tab",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Estelle Manga, déclarante en douane, commence le quatre janvier. Clarisse la cherche, et ouvre sa fiche.",
            en: "Estelle Manga, a customs declarant, starts on the fourth of January. Clarisse finds her, and opens her record.",
            do: async (s) => { await s.wait(0.5); await s.type(search(s), "Estelle", { delay: 90 }); await s.wait(1); await s.click(person(s, "Estelle Manga")); await s.wait(1); } },
          { fr: "Elle est «Pending». Ce jour-là, elle passera toute seule à «Active», et sa paie commencera.",
            en: "She is Pending. On that day she becomes Active by herself, and her pay begins.",
            do: (s) => soft(s, s.page.getByText("Starts on 04/01/2027").first()) },
          { fr: "«Ready for a contract» : sa fiche contient tout ce qu'un contrat doit dire.",
            en: "Ready for a contract: her record holds everything a contract must say.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Ready for a contract" }).first(); await bring(s, h, "start"); await soft(s, h); } },
          { fr: "Chaque onglet garde une partie de son histoire : ses papiers, ses contrats, ses congés, ses évaluations.",
            en: "Each tab holds part of her history: her papers, her contracts, her leave, her appraisals.",
            do: async (s) => { for (const t of ["Documents", "Contracts", "Leave", "Appraisals"]) { await soft(s, section(s, t)); await s.wait(0.35); } } },
          { fr: "«Pay» donne son salaire de base, ses primes, et le total de chaque mois.",
            en: "Pay gives her base salary, her allowances, and each month's total.",
            do: async (s) => { await s.click(section(s, "Pay")); await s.wait(0.9); await soft(s, words(s, "Base salary")); await s.wait(0.6); await soft(s, words(s, "Total monthly gross")); } },
          { fr: "«Add an Allowance» ajoute une prime, comptée dès la prochaine paie.",
            en: "Add an Allowance adds one, counted from the next payroll.",
            do: async (s) => { await bring(s, btn(s, "Add an Allowance")); await soft(s, btn(s, "Add an Allowance")); } },
          { fr: "Attention : la paie suit cet onglet, pas ce qui est écrit dans le contrat.",
            en: "Take care: payroll follows this tab, not what the contract says.",
            do: (s) => soft(s, words(s, "Total monthly gross")) },
        ],
      }],
    },

    {
      name: "Ajouter une employée",
      en: "Adding an employee",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Solange Ebanda rejoint le magasin. Clarisse appuie sur «New Employee».",
            en: "Solange Ebanda is joining the warehouse. Clarisse presses “New Employee”.",
            do: async (s) => { await s.wait(0.5); await s.click(btn(s, "New Employee")); await s.wait(0.8); } },
          { fr: "Seul le nom complet est obligatoire. Elle le tape, puis appuie sur «Continue».",
            en: "Only the full name is required. She types it, then presses “Continue”.",
            do: async (s) => { await s.type(box(top(s), "Full Name"), "Solange Ebanda", { delay: 60 }); await s.wait(0.4); await s.click(btn(s, "Continue", top(s))); await s.wait(0.8); } },
          { fr: "«The Engagement» : la société qui l'emploie, son service, et son poste.",
            en: "The Engagement: the company that employs her, her department, and her post.",
            do: async (s) => { await choose(s, pick(top(s), "Employer Entity"), "Smart Logistics & Services Ltd"); await choose(s, pick(top(s), "Department"), "Warehouse"); await s.type(box(top(s), "Job Title"), "Stock Controller", { delay: 45 }); } },
          { fr: "«Reports To» désigne son responsable : c'est lui qui répond en premier à ses demandes de congé.",
            en: "Reports To names her manager: the first to answer her leave requests.",
            do: (s) => soft(s, top(s).getByRole("button", { name: "Line manager" }).first()) },
          { fr: "Elle commence le onze janvier. Sans cette date, elle resterait «Pending», sans paie ni congés.",
            en: "She starts on the eleventh of January. Without that date she would stay Pending, with no pay and no leave.",
            do: async (s) => { const d = box(top(s), "Start Date"); await bring(s, d); await s.type(d, "11/01/2027", { delay: 70 }); } },
          { fr: "«Working Hours» : ses jours et ses heures. Un retard se compte à partir de là.",
            en: "Working Hours: her days and her hours. Lateness is counted from there.",
            do: async (s) => { const g = top(s).getByRole("group", { name: "Working days" }).first(); await bring(s, g, "start"); await soft(s, g); } },
          { fr: "Plus bas, son salaire de base, et comment elle est payée.",
            en: "Further down, her base salary, and how she is paid.",
            do: async (s) => { const f = top(s).getByRole("spinbutton", { name: /^Base Salary/ }).or(box(top(s), "Base Salary (Monthly)")).first(); await bring(s, f); await s.type(f, "220000", { delay: 70 }); await s.wait(0.3); await soft(s, pick(top(s), "Paid By")); } },
          { fr: "«Papers & Access» prend les scans que vous avez. Un papier manquant n'empêche jamais d'enregistrer.",
            en: "Papers & Access takes the scans you have. A missing paper never stops you saving.",
            do: async (s) => { await s.click(btn(s, "Continue", top(s))); await s.wait(1); await soft(s, top(s).getByText("Upload what you have.").first()); } },
          { fr: "Elle appuie sur «Save Employee». Praxis donne à Solange son matricule, et liste ce qui manque pour son contrat.",
            en: "She presses “Save Employee”. Praxis gives Solange her staff number, and lists what her contract still needs.",
            do: async (s) => { await s.click(btn(s, "Save Employee", top(s))); await s.wait(2.2); await soft(s, btn(s, "Fill Them In")); } },
        ],
      }],
    },

    {
      name: "Les papiers",
      en: "Staff papers",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Rodrigue Talla, chauffeur, a envoyé sa carte d'identité. Le filtre «Papers to Check» mène à lui.",
            en: "Rodrigue Talla, a driver, has sent his identity card. The Papers to Check filter leads to him.",
            do: async (s) => { await s.wait(0.5); await s.click(s.page.getByRole("button", { name: /^Papers to Check \(/ }).first()); await s.wait(0.9); await s.click(person(s, "Rodrigue Talla")); await s.wait(0.9); } },
          { fr: "Dans «Documents», chaque papier dit où il en est : à vérifier, demandé, bientôt expiré.",
            en: "In Documents, each paper says where it stands: to check, requested, expiring soon.",
            do: async (s) => { await s.click(section(s, "Documents")); await s.wait(0.9); await bring(s, words(s, "Papers Checklist"), "start"); await soft(s, words(s, "To Check")); await s.wait(0.4); await soft(s, words(s, "Expiring")); } },
          { fr: "«Open» montre la carte. Si elle n'est pas bonne, «Reject» la renvoie, avec la raison.",
            en: "Open shows the card. If it is not right, Reject sends it back, with the reason.",
            do: async (s) => { await soft(s, btn(s, "Reject")); } },
          { fr: "Elle est bonne : Clarisse appuie sur «Accept», et tape son numéro et sa date d'expiration.",
            en: "It is right: Clarisse presses Accept, and types its number and its expiry date.",
            do: async (s) => { await s.click(btn(s, "Accept")); await s.wait(0.8); await s.type(box(top(s), "Document Number"), "114 820 6631", { delay: 55 }); await s.type(box(top(s), "Expires On"), "18/11/2035", { delay: 55 }); await s.key("Tab"); await s.wait(0.4); } },
          { fr: "La carte est maintenant «On File» : au dossier, et en règle.",
            en: "The card is now On File: recorded, and in order.",
            before: async (s) => { await s.click(btn(s, "Accept", top(s))); await s.wait(1.4); },
            do: (s) => soft(s, words(s, "On File")) },
          { fr: "«Request Documents» en demande d'autres : elle coche chaque papier, et donne une date limite.",
            en: "Request Documents asks for more: she ticks each paper, and gives a deadline.",
            do: async (s) => { await s.click(btn(s, "Request Documents")); await s.wait(0.8); await s.click(top(s).getByText("Diploma / certificate", { exact: true }).first()); await s.wait(0.3); await s.type(box(top(s), "Send By"), "15/12/2026", { delay: 55 }); } },
          { fr: "Il reçoit un lien par e-mail, sans compte à créer. La demande est aussi dans «My HR».",
            en: "He gets a link by email, with no account to create. The request is in My HR too.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: /^Request Documents?$/ }).last()); await s.wait(1.4); await s.key("Tab"); await s.click(btn(s, "Cancel", top(s))); await s.wait(0.5); } },
          { fr: "La roue dentée, «Required Documents», dit quels papiers sont exigés : de tous, des chauffeurs, ou des étrangers.",
            en: "The gear, Required Documents, says which papers are required: of everyone, of drivers, or of foreign staff.",
            do: async (s) => { await bring(s, btn(s, "Required Documents")); await s.click(btn(s, "Required Documents")); await s.wait(0.9); await soft(s, pick(top(s), "Driving licence")); await s.wait(0.5); await soft(s, pick(top(s), "Work / residence permit")); } },
        ],
      }],
    },

    {
      name: "Quand quelqu'un s'en va",
      en: "When someone leaves",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        setup: async (s) => { await person(s, "Brice Mbarga").click(); await s.settle(900); },
        lines: [
          { fr: "Sur une fiche, «Suspend» arrête la paie, les congés et la présence, dès aujourd'hui. «Reactivate» les reprend.",
            en: "On a record, Suspend stops pay, leave and attendance, from today. Reactivate starts them again.",
            do: async (s) => { await s.wait(0.5); await soft(s, btn(s, "Suspend")); } },
          { fr: "Pour un départ, c'est «End Employment». Clarisse regarde ce qu'il ferait pour Brice Mbarga.",
            en: "For a departure, it is End Employment. Clarisse looks at what it would do for Brice Mbarga.",
            do: async (s) => { await s.click(btn(s, "End Employment")); await s.wait(0.9); } },
          { fr: "On donne le dernier jour de travail, et la raison. La note reste aux ressources humaines.",
            en: "You give the last working day, and the reason. The note stays with Human Resources.",
            do: async (s) => { await soft(s, box(top(s), "Last Working Day")); await s.wait(0.4); await soft(s, pick(top(s), "Reason")); await s.wait(0.4); await soft(s, box(top(s), "Note")); } },
          { fr: "Ses contrats se terminent le même jour. Et comme il dirige un service, la fenêtre demande qui le remplace.",
            en: "His contracts end on the same day. And because he heads a department, the window asks who takes over.",
            do: async (s) => { const c = top(s).getByRole("checkbox", { name: /^End their/ }); await bring(s, c); await soft(s, c); await s.wait(0.6); const l = top(s).getByRole("link", { name: "Open Organisation" }); await bring(s, l); await soft(s, l); } },
          { fr: "Clarisse annule. Après un vrai départ, la fiche et son histoire restent, et «Bring Back» ramène la personne.",
            en: "Clarisse cancels. After a real departure, the record and its history stay, and Bring Back returns the person.",
            do: async (s) => { await s.click(btn(s, "Cancel", top(s))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Préparer un contrat",
      en: "Preparing a contract",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/employees?view=contracts", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Contracts» réunit tous les contrats. En haut, ceux à regarder dans les soixante prochains jours.",
              en: "Contracts holds every contract. At the top, the ones to look at in the next sixty days.",
              do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText(/^Yannick Essomba/).first()); } },
            { fr: "Celui de Yannick Essomba est «Past Its End» : terminé, sans suite. Celui de Mireille Atangana le sera bientôt.",
              en: "Yannick Essomba's is Past Its End: over, with nothing after it. Mireille Atangana's soon will be.",
              do: async (s) => { await soft(s, words(s, "Past Its End")); await s.wait(0.6); await soft(s, s.page.getByText(/^Mireille Atangana/).first()); } },
            { fr: "Sur sa ligne, «Renew» prépare la suite, aux mêmes conditions.",
              en: "On her row, Renew prepares the next one, on the same terms.",
              do: async (s) => { const r = row(s, "Mireille Atangana").getByRole("button", { name: "Renew", exact: true }); await bring(s, r); await soft(s, r); } },
            { fr: "Pour un nouveau contrat, «New Contract» : la personne, le type, la langue, et la date de début.",
              en: "For a new contract, New Contract: the person, the kind, the language, and the start date.",
              do: async (s) => { await bring(s, btn(s, "New Contract")); await s.click(btn(s, "New Contract")); await s.wait(0.8); await soft(s, pick(top(s), "Kind")); await s.wait(0.4); await soft(s, pick(top(s), "Language")); await s.wait(0.4); await soft(s, box(top(s), "Start Date")); } },
            { fr: "«Create Draft» ouvre un contrat déjà écrit, à partir de la fiche et des textes de votre entreprise.",
              en: "Create Draft opens a contract already written, from the record and your company's own wording.",
              do: (s) => soft(s, btn(s, "Create Draft", top(s))) },
          ],
        },
        {
          kind: "desktop", as: "clarisse", start: `/hr/contracts/${CONTRACTS.rodrigue}`, env: "sandbox", ground: fresh,
          lines: [
            { fr: "Voici celui de Rodrigue. En haut, ce qu'il reste à compléter.",
              en: "Here is Rodrigue's. At the top, what is left to complete.",
              do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText(/to complete before issuing/).first()); } },
            { fr: "Clarisse appuie sur la ligne «Main Duties», et décrit son travail. Le document se complète à droite.",
              en: "Clarisse presses the Main Duties line, and describes his work. The document fills in on the right.",
              do: async (s) => { await s.click(btn(s, "Main Duties is empty.")); await s.wait(0.6); await s.type(s.page.getByRole("textbox", { name: /^Main Duties/ }).first(), "Drive containers between Douala Port, the depot and the clients' sites.", { delay: 32, clear: false }); await s.wait(0.8); } },
            { fr: "«Clauses» montre les articles. Un article «Statutory» suit le Code du travail.",
              en: "Clauses shows the articles. One marked Statutory follows the Labour Code.",
              do: async (s) => { const t = s.page.getByRole("tab", { name: /^Clauses/ }); await bring(s, t); await s.click(t); await s.wait(0.8); await soft(s, words(s, "Statutory")); } },
            { fr: "Quand plus rien ne manque, «Issue Contract» fige le texte, et lui donne son numéro.",
              en: "When nothing is missing, Issue Contract fixes the words, and gives it its number.",
              do: async (s) => { await bring(s, btn(s, "Issue Contract")); await soft(s, btn(s, "Issue Contract")); } },
          ],
        },
      ],
    },

    {
      name: "Signer un contrat",
      en: "Signing a contract",
      shots: [{
        kind: "desktop", as: "patrick", start: `/hr/contracts/${CONTRACTS.estelle}`, env: "sandbox", ground: fresh,
        lines: [
          { fr: "Le contrat d'Estelle est «Issued» : il attend les signatures. Patrick Etoundi ouvre «Signing».",
            en: "Estelle's contract is Issued: it waits for the signatures. Patrick Etoundi opens Signing.",
            do: async (s) => { await s.wait(0.6); await soft(s, words(s, "Issued")); await s.wait(0.5); await s.click(s.page.getByRole("tab", { name: "Signing", exact: true })); await s.wait(0.6); } },
          { fr: "L'entreprise signe en premier, avec «Sign for the Company». Praxis lui demande de prouver que c'est bien lui.",
            en: "The company signs first, with Sign for the Company. Praxis asks him to prove it is him.",
            do: (s) => soft(s, btn(s, "Sign for the Company")) },
          { fr: "Ensuite, Estelle signe dans «My HR», ou depuis un lien reçu par e-mail, avec «Send for Signature».",
            en: "Then Estelle signs in My HR, or from a link she gets by email, with Send for Signature.",
            do: (s) => soft(s, btn(s, "Send for Signature")) },
          { fr: "Sur papier aussi : «Print», puis «Upload Signed Copy» et «Mark Signed».",
            en: "On paper too: Print, then Upload Signed Copy and Mark Signed.",
            do: async (s) => { await soft(s, btn(s, "Print")); await s.wait(0.4); await soft(s, btn(s, "Upload Signed Copy")); await s.wait(0.4); await soft(s, btn(s, "Mark Signed")); } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On a phone",
      shots: [{
        kind: "phone", as: "clarisse", start: "/hr/employees", env: "sandbox", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Clarisse Moukouri", subtitle: "Employees" },
        lines: [
          { fr: "Sur son téléphone, Clarisse retrouve la même liste. Elle touche Rodrigue.",
            en: "On her phone, Clarisse finds the same list. She taps Rodrigue.",
            do: async (s) => { await s.wait(0.8); await bring(s, person(s, "Rodrigue Talla")); await s.wait(0.4); await s.click(person(s, "Rodrigue Talla")); await s.wait(0.9); } },
          { fr: "Sa fiche s'ouvre en plein écran, avec les mêmes boutons.",
            en: "His record opens on the full screen, with the same buttons.",
            do: (s) => s.wait(1) },
          { fr: "Les onglets défilent sous le doigt. Elle touche «Documents», et vérifie sa carte d'où qu'elle soit.",
            en: "The tabs slide under a finger. She taps Documents, and checks his card from anywhere.",
            do: async (s) => { await bring(s, section(s, "Documents")); await s.click(section(s, "Documents")); await s.wait(0.8); await bring(s, btn(s, "Accept", top(s))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "L'organigramme",
      en: "The organisation chart",
      shots: [{
        kind: "desktop", as: "patrick", start: "/hr/organisation", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Organisation» dessine l'entreprise : ses services, qui les dirige, et qui y travaille.",
            en: "Organisation draws the company: its departments, who heads them, and who works there.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: /^Management/ }).first()); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: /^Operations/ }).first()); } },
          { fr: "«Reporting Lines» montre plutôt qui dépend de qui.",
            en: "Reporting Lines shows who reports to whom instead.",
            do: async (s) => { await s.click(view(s, "Reporting Lines")); await s.wait(1.8); } },
          { fr: "Dans «Departments», Patrick appuie sur Lydie Abena : son poste, son responsable, ses coordonnées.",
            en: "In Departments, Patrick presses Lydie Abena: her post, her manager, her contact details.",
            do: async (s) => { await s.click(view(s, "Departments")); await s.wait(0.8); await s.click(s.page.getByRole("button", { name: /^Lydie Abena/ }).first()); await s.wait(1); } },
          { fr: "Avec «Manage», il peut changer son responsable ou son service. La faire glisser sur l'organigramme fait la même chose.",
            en: "With Manage, he can change her manager or her department. Dragging her on the chart does the same.",
            do: async (s) => { await s.click(btn(s, "Manage", top(s))); await s.wait(0.9); await soft(s, btn(s, "Change Manager", top(s))); await s.wait(0.5); await soft(s, btn(s, "Change Department", top(s))); } },
          { fr: "Sa prochaine demande de congé ira au nouveau responsable.",
            en: "Her next leave request will go to the new manager." },
          { fr: "«Add Department» ajoute un service, et «Download PDF» met tout l'organigramme sur une page.",
            en: "Add Department adds a department, and Download PDF puts the whole chart on one page.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.6); await soft(s, btn(s, "Add Department")); await s.wait(0.6); await soft(s, btn(s, "Download PDF")); } },
        ],
      }],
    },

    {
      name: "Importer tout le personnel",
      en: "Importing your whole staff",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/employees/import", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Vous démarrez avec Praxis ? «Import», sur la page «Employees», charge tout le personnel depuis Excel.",
            en: "Starting with Praxis? Import, on the Employees page, loads your whole staff from Excel.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Import Employees" }).first()); } },
          { fr: "«Download Template» donne le modèle, avec les listes de vos sociétés et de vos services. Une personne par ligne.",
            en: "Download Template gives the template, with the lists of your companies and departments. One person per row.",
            do: (s) => soft(s, btn(s, "Download Template")) },
          { fr: "Clarisse choisit son fichier rempli. Rien n'est encore enregistré : Praxis dit ce que fera chaque ligne.",
            en: "Clarisse chooses her filled file. Nothing is saved yet: Praxis says what each row will do.",
            do: async (s) => { await pickFile(s, btn(s, "Choose a file or drag it here"), LIST); await s.wait(1.6); const h = s.page.getByRole("columnheader", { name: "Outcome" }).first(); await bring(s, h, "start"); await soft(s, h); } },
          { fr: "Deux personnes sont nouvelles, une fiche change de téléphone, et une date de naissance impossible est refusée.",
            en: "Two people are new, one record changes its telephone number, and one impossible date of birth is refused.",
            do: async (s) => { for (const n of ["Olivier Nana", "Mireille Atangana", "Achille Etame"]) { await soft(s, row(s, n)); await s.wait(0.7); } } },
          { fr: "Elle appuie sur «Load 3 Employees», puis confirme. «Rows to look at» rappelle la ligne à corriger.",
            en: "She presses “Load 3 Employees”, then confirms. Rows to look at recalls the row to correct.",
            speech: "Elle appuie sur «Load three Employees», puis confirme. «Rows to look at» rappelle la ligne à corriger.",
            do: async (s) => { const l = s.page.getByRole("button", { name: /^Load \d+ Employees$/ }).first(); await bring(s, l); await s.click(l); await s.wait(0.9); await s.click(s.page.getByRole("button", { name: "Load Employees", exact: true }).last()); await s.wait(1.8); await soft(s, words(s, "Rows to look at")); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour vos employés, leurs contrats et l'organigramme.",
            en: "That wraps up your people, their contracts and the organisation chart." },
          { fr: "Une fiche complète dès l'embauche, et le contrat, la paie et les congés en découlent.",
            en: "A complete record from the day of hiring, and the contract, the pay and the leave follow from it." },
          { fr: "La prochaine vidéo présente le recrutement et la formation.",
            en: "The next video covers hiring and training." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
