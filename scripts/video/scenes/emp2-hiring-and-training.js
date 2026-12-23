"use strict";
/**
 * Praxis LS, Empower part 2: Recruter et former (doc/manual/hr-hiring.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * One role is followed from the advert to the hire, then training: Clarisse Moukouri, from Human Resources,
 * opens a role, sorts the drivers who applied, reads Hortense's page, books Blaise's interview and hires
 * Hortense; then a session, a procedure, a new colleague's checklist and who could take over a key post.
 *
 * No AI answers in the filming copy, so the buttons that ask it are shown and not pressed. The careers link of
 * a TEST role is blurred: anyone who typed it could apply.
 */
const { CLOCK, prepare, fresh, btn, top, row, box, pick, words, choose } = require("../empower");
const { CANDIDATES, SESSIONS } = require("../hiring-ground");
const { soft, bring } = require("../helpers");

const radio = (s, name, within) => (within || s.page).getByRole("radio", { name, exact: true }).first();
const role = (s, name) => s.page.getByRole("button", { name: new RegExp(`^${name}`) }).first();
const card = (s, name) => s.page.getByRole("button", { name, exact: true }).first();
const heading = (s, name) => s.page.getByRole("heading", { name, exact: true }).first();
const part = (s, name) => s.page.getByRole("navigation", { name: "Candidate sections" }).getByRole("button", { name: new RegExp(`^${name}`) }).first();
/** The careers link of a TEST role, blurred for as long as the page is open. */
const veil = (s) => s.page.addStyleTag({ content: "main code { filter: blur(5px); }" });
/** The board, on a role, before the first line. */
const board = (name) => async (s) => { await veil(s); await role(s, name).click(); await s.settle(900); };

module.exports = {
  id: "emp2-hiring-and-training",
  file: "Praxis-LS-14-Recruter-Former-FR-EN",
  clock: CLOCK,
  meta: { title: "Praxis LS · Empower, partie 2 : recruter et former / Empower, Part 2: Hiring and Training", artist: "JBS Praxis" },
  help: { title: { fr: "Empower, partie 2 : recruter et former", en: "Empower, Part 2: Hiring and Training" }, series: "Empower", part: 2, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Empower · Partie 2",
    title: "Recruter et former",
    subtitle: "Recruitment, Training & SOPs",
    english: "Hiring and training",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Empower · Partie 2",
    title: "Merci",
    subtitle: "De l'annonce au premier jour, au même endroit",
    english: "Thank you. From the advert to the first day, in one place",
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
          { fr: "Bienvenue dans la deuxième vidéo sur les ressources humaines : recruter, puis former.",
            en: "Welcome to the second video about human resources: hiring, then training." },
          { fr: "Nous suivrons un poste de chauffeur, de l'annonce à l'embauche. Puis les formations, les procédures, et l'accueil.",
            en: "We will follow a driver's role, from the advert to the hire. Then trainings, procedures, and onboarding." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous retrouverez Clarisse Moukouri, des ressources humaines. Les personnes et les données sont fictives.",
            en: "You will meet Clarisse Moukouri again, from Human Resources. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Ouvrir un poste",
      en: "Opening a role",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/recruitment", env: "sandbox", ground: fresh, setup: veil,
        lines: [
          { fr: "«Recruitment» s'ouvre sur «Board» : vos postes à gauche, et les candidats du poste choisi à droite.",
            en: "Recruitment opens on Board: your roles on the left, and the chosen role's candidates on the right.",
            do: async (s) => { await s.wait(0.6); await soft(s, radio(s, "Board")); await s.wait(0.5); await soft(s, role(s, "Heavy Goods Driver")); } },
          { fr: "«New Vacancy» crée un poste. Praxis pose ses questions : la société, le poste, le lieu, la paie.",
            en: "New Vacancy creates a role. Praxis asks its questions: the company, the role, the place, the pay.",
            do: async (s) => { await s.click(btn(s, "New Vacancy")); await s.wait(0.9); await choose(s, top(s).getByRole("combobox").first(), "Smart LS"); } },
          { fr: "Vous répondez en tapant, ou à la voix. À la fin, «Draft the Whole Vacancy with AI» écrit l'annonce.",
            en: "You answer by typing, or by voice. At the end, Draft the Whole Vacancy with AI writes the advert.",
            do: async (s) => { await s.click(btn(s, "Next", top(s))); await s.wait(1.2); } },
          { fr: "L'annonce arrive en brouillon, comme celle-ci. «Review Draft» sert à la relire et à la corriger.",
            en: "The advert arrives as a draft, like this one. Review Draft is where you read it and correct it.",
            before: async (s) => { await s.click(btn(s, "Close", top(s))); await s.wait(0.6); const leave = btn(s, "Leave Without Saving"); if (await leave.isVisible().catch(() => false)) { await s.click(leave); await s.wait(0.6); } },
            do: async (s) => { await s.click(role(s, "Warehouse Supervisor")); await s.wait(0.8); await soft(s, btn(s, "Review Draft")); } },
          { fr: "«Open» dit que vous recrutez. Personne ne la voit encore dehors.",
            en: "Open says you are hiring. Nobody outside sees it yet.",
            do: async (s) => { await s.click(btn(s, "Open")); await s.wait(1.4); } },
          { fr: "C'est «Publish to Careers» qui la met sur votre site. Ici, en «TEST», elle n'y apparaît jamais.",
            en: "It is Publish to Careers that puts it on your website. Here, in TEST, it never appears there.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /^Publish to Careers/ }).first()) },
          { fr: "Sur un poste publié, «Copy Link» donne le lien à partager. «Pause» l'arrête un moment, et «Close», pour de bon.",
            en: "On a published role, Copy Link gives the link to share. Pause stops it for a while, and Close, for good.",
            do: async (s) => { await s.click(role(s, "Heavy Goods Driver")); await s.wait(0.9); for (const b of ["Copy Link", "Pause", "Close"]) { await soft(s, btn(s, b)); await s.wait(0.4); } } },
        ],
      }],
    },

    {
      name: "Trier les candidats",
      en: "Sorting the candidates",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/recruitment", env: "sandbox", ground: fresh, setup: board("Heavy Goods Driver"),
        lines: [
          { fr: "Chaque colonne est une étape, et chaque carte, un candidat.",
            en: "Each column is a stage, and each card, a candidate.",
            do: async (s) => { await bring(s, card(s, "Aline Mbida")); await soft(s, card(s, "Aline Mbida")); await s.wait(0.4); await soft(s, card(s, "Blaise Ndongo")); } },
          { fr: "Le chiffre dit à quel point il correspond au poste. Un tilde devant : c'est une estimation, son CV n'a pas été lu.",
            en: "The figure says how well they match the role. A tilde before it: an estimate, their CV has not been read.",
            do: (s) => soft(s, s.page.getByText(/^~67/).first()) },
          { fr: "Clarisse retient Aline Mbida avec «Move to Shortlisted». Sa carte change de colonne.",
            en: "Clarisse keeps Aline Mbida with Move to Shortlisted. Her card changes column.",
            do: async (s) => { await s.click(btn(s, "Move to Shortlisted")); await s.wait(1.4); await soft(s, card(s, "Aline Mbida")); } },
          { fr: "«Reject» et «Pool» mettent de côté, et «Reopen» fait revenir. Personne ne reçoit d'e-mail.",
            en: "Reject and Pool put someone aside, and Reopen brings them back. Nobody gets an email.",
            do: async (s) => { await soft(s, btn(s, "Reject")); await s.wait(0.3); await soft(s, btn(s, "Pool")); await s.wait(0.4); await soft(s, btn(s, "Reopen")); } },
          { fr: "«Add Applicant» ajoute quelqu'un qui a laissé son CV à l'accueil.",
            en: "Add Applicant adds someone who left their CV at the front desk.",
            do: async (s) => { await bring(s, btn(s, "Add Applicant")); await soft(s, btn(s, "Add Applicant")); } },
          { fr: "«Scoring Criteria» ajoute ce que l'annonce ne dit pas : ici, conduire de nuit au port.",
            en: "Scoring Criteria adds what the advert does not say: here, driving at night at the port.",
            do: async (s) => { await s.click(btn(s, "Scoring Criteria")); await s.wait(0.9); await soft(s, s.page.getByText("Night driving at the port").first()); } },
          { fr: "«Re-score All with AI» lit alors tous les CV. Cette note aide à choisir qui lire d'abord. Elle n'écarte personne.",
            en: "Re-score All with AI then reads every CV. The score helps you choose whom to read first. It rejects nobody.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.5); await soft(s, btn(s, "Re-score All with AI")); } },
        ],
      }],
    },

    {
      name: "La page d'un candidat",
      en: "A candidate's page",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/recruitment", env: "sandbox", ground: fresh, setup: board("Heavy Goods Driver"),
        lines: [
          { fr: "Clarisse ouvre la carte d'Hortense Kamga. Son CV est à gauche, et l'avis de l'équipe, à droite.",
            en: "Clarisse opens Hortense Kamga's card. Her CV is on the left, and what the team thinks, on the right.",
            do: async (s) => { await bring(s, card(s, "Hortense Kamga")); await s.click(card(s, "Hortense Kamga")); await s.wait(1.2); } },
          { fr: "En haut, cinq chiffres : la note de l'IA, celle de l'entretien, le jury, le prochain rendez-vous, et ses papiers.",
            en: "At the top, five figures: the AI's score, the interview's, the panel, the next meeting, and her papers.",
            speech: "En haut, cinq chiffres : la note de l'intelligence artificielle, celle de l'entretien, le jury, le prochain rendez-vous, et ses papiers.",
            do: async (s) => { await soft(s, s.page.getByText("AI Match").first()); await s.wait(0.5); for (const b of ["Open Panel", "Open Next Interview", "Open Documents"]) { await soft(s, btn(s, b)); await s.wait(0.4); } } },
          { fr: "«AI Assessment» dit pourquoi, et ce qu'il faut vérifier : ici, la date de son permis.",
            en: "AI Assessment says why, and what to check: here, the date of her licence.",
            do: async (s) => { await bring(s, heading(s, "AI Assessment"), "start"); await soft(s, heading(s, "AI Assessment")); } },
          { fr: "«Interview Scorecard» pose les mêmes questions à tous, pour pouvoir comparer.",
            en: "Interview Scorecard asks everyone the same questions, so they can be compared.",
            do: async (s) => { await bring(s, heading(s, "Interview Scorecard"), "start"); await soft(s, heading(s, "Interview Scorecard")); } },
          { fr: "Dans «Interviews», chaque membre du jury donne ses étoiles, et choisit «Hire», «Unsure» ou «No Hire».",
            en: "In Interviews, each member of the panel gives their stars, and chooses Hire, Unsure or No Hire.",
            do: async (s) => { await bring(s, part(s, "Interviews")); await s.click(part(s, "Interviews")); await s.wait(0.9); const h = radio(s, "Hire"); await bring(s, h); await soft(s, h); } },
          { fr: "«More actions» demande des papiers au candidat, ou vous rappelle de le recontacter.",
            en: "More actions asks the candidate for papers, or reminds you to call them back.",
            do: async (s) => { await bring(s, btn(s, "More actions")); await s.click(btn(s, "More actions")); await s.wait(0.6); for (const n of ["Request Documents", "Set Follow-Up"]) { await soft(s, words(s, n)); await s.wait(0.7); } },
            after: (s) => s.key("Escape") },
          { fr: "Pour lui écrire d'ici, il faut le droit d'envoyer des e-mails. Il se donne dans «Control».",
            en: "To write to them from here, you need the right to send emails. It is given in Control." },
        ],
      }],
    },

    {
      name: "Planifier un entretien",
      en: "Booking an interview",
      shots: [{
        kind: "desktop", as: "clarisse", start: `/hr/candidates/${CANDIDATES.blaise}`, env: "sandbox", ground: fresh,
        lines: [
          { fr: "Blaise Ndongo, lui, est à rencontrer. Clarisse appuie sur «Schedule Interview».",
            en: "Blaise Ndongo is still to be met. Clarisse presses “Schedule Interview”.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "Schedule Interview")); await s.wait(0.8); } },
          { fr: "Elle donne le jour et l'heure, puis le lieu. «Video Call» demanderait le lien de la réunion.",
            en: "She gives the day and the time, then the place. Video Call would ask for the meeting link.",
            do: async (s) => { await s.type(box(top(s), "Starts"), "05/01/2027 09:30", { delay: 55 }); await s.wait(0.3); await s.type(box(top(s), "Where"), "Head office, 2nd floor", { delay: 40 }); await soft(s, radio(s, "Video Call", top(s))); } },
          { fr: "Elle coche les collègues du jury : Nadège Tchouameni, en plus d'elle-même.",
            en: "She ticks the colleagues on the panel: Nadège Tchouameni, besides herself.",
            do: async (s) => { const c = top(s).getByText("Nadège Tchouameni", { exact: true }).first(); await bring(s, c); await s.click(c); } },
          { fr: "Avec «Schedule», l'entretien est dans leur calendrier, avec un rappel une heure avant.",
            en: "With Schedule, the interview is in their calendar, with a reminder an hour before.",
            do: async (s) => { await s.click(btn(s, "Schedule", top(s))); await s.wait(1.8); } },
          { fr: "Le candidat n'est pas encore prévenu : c'est à vous de lui envoyer l'invitation.",
            en: "The candidate has not been told yet: it is for you to send them the invitation." },
        ],
      }],
    },

    {
      name: "Embaucher",
      en: "Hiring",
      shots: [{
        kind: "desktop", as: "clarisse", start: `/hr/candidates/${CANDIDATES.hortense}`, env: "sandbox", ground: fresh,
        lines: [
          { fr: "Hortense a convaincu tout le monde. En haut de sa page, Clarisse choisit l'étape «Hired».",
            en: "Hortense has convinced everyone. At the top of her page, Clarisse chooses the Hired stage.",
            do: async (s) => { await s.wait(0.6); const st = pick(s.page, "Stage"); await s.hover(st); await s.wait(0.6); await st.selectOption({ label: "Hired" }); await s.wait(1); } },
          { fr: "La date de début est obligatoire : ses congés, sa paie et son accueil se comptent à partir de là.",
            en: "The start date is required: her leave, her pay and her onboarding are counted from it.",
            do: async (s) => { await s.type(box(top(s), "Start Date"), "18/01/2027", { delay: 70 }); } },
          { fr: "Elle vérifie le poste et le type de contrat, puis appuie sur «Hire».",
            en: "She checks the post and the kind of contract, then presses “Hire”.",
            do: async (s) => { await soft(s, box(top(s), "Job Title")); await s.wait(0.4); await soft(s, pick(top(s), "Contract Type")); await s.wait(0.5); await s.click(btn(s, "Hire", top(s))); await s.wait(1.6); } },
          { fr: "Praxis crée sa fiche dans «Employees», avec son matricule, et prépare sa liste d'accueil.",
            en: "Praxis creates her record in Employees, with her staff number, and prepares her onboarding checklist.",
            do: (s) => s.wait(1) },
          { fr: "Il reste à compléter cette fiche et à préparer son contrat : c'est le sujet de la première vidéo.",
            en: "What is left is to complete that record and prepare her contract: that is the first video.",
            do: (s) => soft(s, words(s, "Open the Employee Record")) },
        ],
      }],
    },

    {
      name: "Garder un bon profil",
      en: "Keeping a good profile",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/recruitment?view=pool", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Talent Pool» garde ceux à qui vous voulez revenir : d'anciens candidats, et des personnes rencontrées ailleurs.",
            en: "Talent Pool keeps the people you want to come back to: past applicants, and people met elsewhere.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText("Past Applicants").first()); await s.wait(0.6); await soft(s, s.page.getByText("Added by Hand").first()); } },
          { fr: "«Consider» propose Didier Mvogo pour un autre poste. Son dossier suit, pas son ancienne note.",
            en: "Consider puts Didier Mvogo forward for another role. His file follows, not his old score.",
            do: async (s) => { const c = s.page.getByText("Didier Mvogo").first(); await bring(s, c); await s.click(btn(s, "Consider")); await s.wait(1); await soft(s, top(s).getByRole("combobox").first()); } },
          { fr: "«Candidates» liste tout le monde, tous postes confondus. On en coche plusieurs pour les déplacer ensemble.",
            en: "Candidates lists everyone, across every role. You tick several to move them together.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.5); await s.click(radio(s, "Candidates")); await s.wait(1.2); await soft(s, s.page.getByRole("row").nth(2).getByRole("checkbox").first()); } },
        ],
      }],
    },

    {
      name: "Les formations",
      en: "Trainings",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/training", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Training & SOPs» réunit les formations, les procédures, l'accueil des nouveaux, et le règlement intérieur.",
              en: "Training & SOPs brings together trainings, procedures, onboarding, and the house rules.",
              speech: "«Training and S O Ps» réunit les formations, les procédures, l'accueil des nouveaux, et le règlement intérieur.",
              do: async (s) => { await s.wait(0.6); for (const v of ["Trainings", "Procedures", "Onboarding", "House Rules"]) { await soft(s, radio(s, v)); await s.wait(0.35); } } },
            { fr: "«Schedule Training» ajoute une séance : le jour, le lieu, le nombre de places, et la qualification qu'elle donne.",
              en: "Schedule Training adds a session: the day, the place, the number of places, and the qualification it gives.",
              do: async (s) => { await s.click(btn(s, "Schedule Training")); await s.wait(0.8); await soft(s, box(top(s), "Starts")); await s.wait(0.3); await soft(s, box(top(s), "Location")); await s.wait(0.3); await soft(s, top(s).getByRole("spinbutton", { name: "Capacity" })); await s.wait(0.3); await soft(s, pick(top(s), "Satisfies Requirement")); } },
            { fr: "Dans une séance, on inscrit une personne, ou tout un service d'un coup. Chacun est prévenu.",
              en: "In a session, you book one person, or a whole department at once. Each of them is told.",
              before: async (s) => { await s.click(btn(s, "Cancel", top(s))); await s.wait(0.5); await s.click(btn(s, "Open")); await s.wait(1); },
              do: async (s) => { const h = s.page.getByText("Book a Department or Role").first(); await bring(s, h); await soft(s, h); } },
          ],
        },
        {
          kind: "phone", as: "clarisse", start: `/hr/training/sessions/${SESSIONS.today}`, env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Clarisse Moukouri", subtitle: "Training & SOPs" },
          lines: [
            { fr: "Le jour venu, la liste tient sur son téléphone, dans la salle de formation.",
              en: "On the day, the list fits on her phone, in the training room.",
              do: async (s) => { await s.wait(1); await bring(s, s.page.getByText("Participants", { exact: true }).first(), "start"); } },
            { fr: "Francis Ekwalla est là : elle touche «Mark Attended». «Undo» corrige une erreur.",
              en: "Francis Ekwalla is here: she taps Mark Attended. Undo corrects a mistake.",
              do: async (s) => { const n = s.page.getByText("Francis Ekwalla").last(); await bring(s, n); await s.wait(0.4); await s.click(s.page.locator("tr, li, article, div").filter({ hasText: "Francis Ekwalla" }).filter({ has: s.page.getByRole("button", { name: "Mark Attended", exact: true }) }).last().getByRole("button", { name: "Mark Attended", exact: true }).first()); await s.wait(1); } },
            { fr: "«End Session» termine la séance. La qualification compte à partir de ce jour.",
              en: "End Session ends the session. The qualification counts from that day.",
              do: async (s) => { await bring(s, btn(s, "End Session")); await s.wait(1.2); } },
          ],
        },
        {
          kind: "desktop", as: "clarisse", start: "/hr/training", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Who Is Current» dit qui est à jour. Pour le chariot élévateur, Emmanuel l'est.",
              en: "Who Is Current says who is up to date. For the forklift, Emmanuel is.",
              do: async (s) => { await s.wait(0.5); await s.click(btn(s, "Who Is Current")); await s.wait(1); await soft(s, row(s, "Emmanuel Tchoua").getByText("Current", { exact: true })); } },
            { fr: "Francis arrive à échéance dans un mois, et Rodrigue ne l'a jamais eue.",
              en: "Francis runs out in a month, and Rodrigue has never held it.",
              do: async (s) => { await soft(s, row(s, "Francis Ekwalla")); await s.wait(0.9); await soft(s, row(s, "Rodrigue Talla")); } },
            { fr: "«New Requirement» dit qui doit avoir une qualification, et combien de mois elle reste valable.",
              en: "New Requirement says who must hold a qualification, and for how many months it stays valid.",
              do: (s) => soft(s, btn(s, "New Requirement")) },
          ],
        },
      ],
    },

    {
      name: "Les procédures",
      en: "Procedures",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/training?view=procedures", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Procedures» garde la façon de faire de votre entreprise. Clarisse ouvre «Container Receiving».",
            en: "Procedures keeps the way your company works. Clarisse opens Container Receiving.",
            do: async (s) => { await s.wait(0.6); await s.click(s.page.getByText("Container Receiving", { exact: true }).first()); await s.wait(1); } },
          { fr: "La version deux est en vigueur. La première reste lisible.",
            en: "Version two is in force. The first can still be read.",
            do: async (s) => { await soft(s, top(s).getByRole("button", { name: /^Version 2/ })); await s.wait(0.5); await soft(s, top(s).getByRole("button", { name: /^Version 1/ })); } },
          { fr: "«Edit Text» corrige les mots. «New Version» change la règle elle-même, et garde l'ancienne.",
            en: "Edit Text corrects the words. New Version changes the rule itself, and keeps the old one.",
            do: async (s) => { await soft(s, btn(s, "Edit Text", top(s))); await s.wait(0.7); await soft(s, btn(s, "New Version", top(s))); } },
          { fr: "«Redraft with AI» propose un nouveau texte, à relire. «Make PDF» en fait un document, et le classe.",
            en: "Redraft with AI suggests a new text, for you to read. Make PDF turns it into a document, and files it.",
            do: async (s) => { await soft(s, btn(s, "Redraft with AI", top(s))); await s.wait(0.7); await soft(s, btn(s, "Make PDF", top(s))); } },
        ],
      }],
    },

    {
      name: "Accueillir, et préparer la relève",
      en: "Onboarding, and who comes next",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/training?view=onboarding", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Onboarding» : ce qu'il faut faire pour chaque nouvelle personne, avant, pendant et après son premier jour.",
              en: "Onboarding: what to do for each new person, before, on and after their first day.",
              do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText("Estelle Manga").first()); } },
            { fr: "Pour Estelle Manga, deux étapes sur six sont faites. Elle a lu la procédure : Clarisse coche la troisième.",
              en: "For Estelle Manga, two steps out of six are done. She has read the procedure: Clarisse ticks the third.",
              do: async (s) => { await s.click(s.page.getByText("Estelle Manga").first()); const step = top(s).getByRole("checkbox", { name: "Read and sign the Container Receiving procedure" }); await step.waitFor({ timeout: 8000 }); await s.wait(0.6); await s.click(step); await s.wait(1); } },
            { fr: "Les étapes viennent d'un modèle, dans «Templates» : chacune a son jour, et la personne qui s'en charge.",
              en: "The steps come from a template, in Templates: each has its day, and the person in charge.",
              do: async (s) => { await s.key("Escape"); await s.wait(0.5); await s.click(btn(s, "Templates")); await s.wait(1.4); } },
          ],
        },
        {
          kind: "desktop", as: "clarisse", start: "/hr/appraisals?view=succession", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Enfin, «Succession Plans», à côté des évaluations, dit qui pourrait reprendre un poste clé, et dans combien de temps.",
              en: "Last, Succession Plans, beside the appraisals, says who could take over a key post, and how soon.",
              do: async (s) => { await s.wait(0.6); await soft(s, btn(s, "Succession Plans")); await s.wait(0.7); await soft(s, s.page.getByText("Ready now").first()); } },
            { fr: "Les personnes nommées ne le voient pas.",
              en: "The people named do not see it.",
              do: (s) => soft(s, btn(s, "New Plan")) },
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
          { fr: "Voilà pour le recrutement et la formation.",
            en: "That wraps up hiring and training." },
          { fr: "Une annonce relue, des candidats comparés sur les mêmes questions, et un premier jour préparé.",
            en: "An advert read over, candidates compared on the same questions, and a first day prepared." },
          { fr: "La prochaine vidéo présente le temps de travail, les congés et la discipline.",
            en: "The next video covers working time, leave and discipline." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
