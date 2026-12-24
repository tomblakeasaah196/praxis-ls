"use strict";
/**
 * Praxis LS, Empower part 4: Paie et évaluations (doc/manual/hr-pay.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * A month of pay from the first card to the money: the rates, the checks, one payslip, the approval, the payment,
 * a payslip put right and an advance. Then a round of appraisals: the round, a rating, an answer and a reward.
 *
 * Validating a payroll asks for a fingerprint or a password, so that step is said and never filmed: the October
 * payroll shown next is already validated.
 */
const { CLOCK, prepare, fresh, btn, top, box, pick } = require("../empower");
const { soft, bring } = require("../helpers");

const holding = (s, name) => s.page.locator("button").filter({ hasText: name }).first();
const spin = (within, name) => within.getByRole("spinbutton", { name, exact: true }).first();
const heading = (s, name) => s.page.getByRole("heading", { name: new RegExp(`^${name}`) }).first();
/** Bring a heading near the top of the page and point at it. */
const show = async (s, name) => { const h = heading(s, name); await bring(s, h, "start"); await soft(s, h); };

module.exports = {
  id: "emp4-pay-and-performance",
  file: "Praxis-LS-16-Paie-Evaluations-FR-EN",
  clock: CLOCK,
  meta: { title: "Praxis LS · Empower, partie 4 : paie et évaluations / Empower, Part 4: Pay and Performance", artist: "JBS Praxis" },
  help: { title: { fr: "Empower, partie 4 : paie et évaluations", en: "Empower, Part 4: Pay and Performance" }, series: "Empower", part: 4, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Empower · Partie 4",
    title: "Paie et évaluations",
    subtitle: "Payroll, Appraisals",
    english: "Pay and performance",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Empower · Partie 4",
    title: "Merci",
    subtitle: "Une paie vérifiée, un travail reconnu",
    english: "Thank you. A pay that is checked, work that is recognised",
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
          { fr: "Bienvenue dans la dernière vidéo sur les ressources humaines : la paie, puis les évaluations.",
            en: "Welcome to the last video about human resources: pay, then appraisals." },
          { fr: "Nous préparerons un mois de paie, corrigerons un bulletin et accorderons une avance. Puis nous noterons le travail.",
            en: "We will prepare a month of pay, correct a payslip and grant an advance. Then we will rate the work." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous suivrez encore Clarisse Moukouri et Patrick Etoundi. Les personnes et les montants sont fictifs.",
            en: "You will follow Clarisse Moukouri and Patrick Etoundi again. The people and the amounts are fictional." },
        ],
      }],
    },

    {
      name: "La page de la paie",
      en: "The Payroll page",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/payroll", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Payroll» montre une carte par société : son dernier mois, et le bouton pour préparer le suivant.",
            en: "Payroll shows one card for each company: its last month, and the button to prepare the next.",
            do: async (s) => { await s.wait(0.6); await soft(s, btn(s, "Open October 2026 Run")); await s.wait(0.5); await soft(s, btn(s, "Start December 2026 Run")); } },
          { fr: "«Run History» garde toutes les paies. «Deductions» garde les avances et les retenues.",
            en: "Run History keeps every payroll. Deductions keeps the advances and the deductions.",
            do: async (s) => { await soft(s, btn(s, "Run History")); await s.wait(0.6); await soft(s, btn(s, "Deductions")); } },
          { fr: "«Rates» liste les taux appliqués : la CNPS et chaque impôt, avec leur date et le texte de loi.",
            en: "Rates lists the rates in use: CNPS and each tax, with their date and the legal text.",
            speech: "«Rates» liste les taux appliqués : la C N P S et chaque impôt, avec leur date et le texte de loi.",
            do: async (s) => { await s.click(btn(s, "Rates")); await s.wait(1.4); await soft(s, top(s).getByText("CNPS Pension, Employee").first()); } },
          { fr: "Ici, on les lit. Ils se changent dans l'écran «Tax», par ceux qui en ont le droit.",
            en: "Here, you read them. They are changed on the Tax screen, by those who have the right.",
            do: (s) => soft(s, top(s).getByText("Read only").first()) },
          { fr: "Un rôle qui ne voit pas les salaires ne lit ici que les totaux. Les bulletins lui restent fermés.",
            en: "A role that does not see salaries reads only the totals here. Payslips stay closed to it.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Préparer le mois",
      en: "Preparing the month",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/payroll", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Clarisse ouvre la paie de décembre. Elle n'y saisit aucun chiffre : tout vient des fiches, des congés et des présences.",
            en: "Clarisse opens December's payroll. She types no figures: it all comes from the records, leave and attendance.",
            do: async (s) => { await s.wait(0.4); await s.click(btn(s, "Open December 2026 Run")); await s.wait(1.6); } },
          { fr: "En haut, les étapes. Celle-ci est «Computed» : chacun a son bulletin, et on peut recalculer autant qu'on veut.",
            en: "At the top, the stages. This one is Computed: everyone has a payslip, and you can compute again as often as you like.",
            do: async (s) => { await soft(s, s.page.getByText("Computed", { exact: true }).first()); await s.wait(0.6); await soft(s, btn(s, "Recompute")); } },
          { fr: "«Pre-flight Checks» : vert, tout va bien. Orange, quelqu'un doit regarder avant d'envoyer.",
            en: "Pre-flight Checks: green, all is well. Orange, somebody should look before it goes.",
            do: (s) => show(s, "Pre-flight Checks") },
          { fr: "Une personne n'a pas de numéro CNPS. En appuyant dessus, Clarisse ne voit plus que la ligne concernée.",
            en: "One person has no CNPS number. By pressing it, Clarisse sees only the line it is about.",
            speech: "Une personne n'a pas de numéro C N P S. En appuyant dessus, Clarisse ne voit plus que la ligne concernée.",
            do: async (s) => { await s.click(btn(s, "1 without a CNPS number")); await s.wait(1.6); await bring(s, btn(s, "Show Everyone")); await soft(s, btn(s, "Show Everyone")); } },
          { fr: "«Who Is Owed What» dit ce qui revient à la CNPS, aux impôts et aux employés.",
            en: "Who Is Owed What says what goes to CNPS, to the tax office and to the employees.",
            speech: "«Who Is Owed What» dit ce qui revient à la C N P S, aux impôts et aux employés.",
            do: (s) => show(s, "Who Is Owed What") },
          { fr: "«Against Last Month» dit qui est arrivé, qui est parti, et qui n'est pas payé comme le mois d'avant.",
            en: "Against Last Month says who joined, who left, and who is not paid the same as the month before.",
            do: (s) => show(s, "Against Last Month") },
        ],
      }],
    },

    {
      name: "Vérifier, approuver, valider",
      en: "Checking, approving, validating",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/payroll", env: "sandbox", ground: fresh,
        setup: async (s) => { await btn(s, "Open December 2026 Run").click(); await s.settle(1500); },
        lines: [
          { fr: "Un nom ouvre un bulletin : le brut, la CNPS et les impôts, les autres retenues, et le net à payer.",
            en: "A name opens a payslip: the gross, CNPS and taxes, the other deductions, and the net pay.",
            speech: "Un nom ouvre un bulletin : le brut, la C N P S et les impôts, les autres retenues, et le net à payer.",
            do: async (s) => { const n = s.page.locator("table button").filter({ hasText: "Lydie Abena" }).first(); await bring(s, n); await s.click(n); await s.wait(1); await soft(s, top(s).getByText("Gross Pay").first()); await s.wait(0.5); await bring(s, top(s).getByText("Net Pay").first()); await soft(s, top(s).getByText("Net Pay").first()); } },
          { fr: "Les flèches passent d'une personne à l'autre. «Payslip PDF» ouvre le document.",
            en: "The arrows go from one person to the next. Payslip PDF opens the document.",
            do: async (s) => { await s.click(btn(s, "Next employee", top(s))); await s.wait(1); await soft(s, btn(s, "Payslip PDF", top(s))); } },
          { fr: "Tout est relu. «Submit for Approval» fige les chiffres, et la paie attend une réponse.",
            en: "Everything has been read. Submit for Approval fixes the figures, and the payroll waits for an answer.",
            before: async (s) => { await s.key("Escape"); await s.wait(0.4); await bring(s, btn(s, "Submit for Approval")); },
            do: async (s) => { await s.click(btn(s, "Submit for Approval")); await s.wait(1.8); } },
          { fr: "Puis «Approve» dit oui, et «Validate and Post» l'inscrit dans la comptabilité, avec votre empreinte ou votre mot de passe.",
            en: "Then Approve says yes, and Validate and Post enters it in the accounts, with your fingerprint or your password.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: "Approve", exact: true }).first()); await s.wait(1); } },
          { fr: "À partir de là, chacun lit son bulletin dans «My HR».",
            en: "From then on, everyone reads their payslip in My HR." },
        ],
      }],
    },

    {
      name: "Faire payer",
      en: "Getting it paid",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/payroll", env: "sandbox", ground: fresh,
        lines: [
          { fr: "La paie d'octobre est validée. Personne n'est payé depuis cette page : on demande, et les finances paient.",
            en: "October's payroll is validated. Nobody is paid from this page: you ask, and Finance pays.",
            do: async (s) => { await s.wait(0.4); await s.click(btn(s, "Open October 2026 Run")); await s.wait(1.6); await soft(s, btn(s, "Request Payment")); } },
          { fr: "«Pay List» dit comment payer chacun. Francis Ekwalla n'a pas de compte : il faut l'ajouter sur sa fiche.",
            en: "Pay List says how to pay each person. Francis Ekwalla has no account: it must be added on his record.",
            do: async (s) => { await s.click(btn(s, "Pay List")); await s.wait(1.4); await soft(s, top(s).getByText("Not on the employee page").first()); } },
          { fr: "«Download Excel» et «Download PDF» sortent la liste. Chaque téléchargement est noté dans «Audit Log».",
            en: "Download Excel and Download PDF take the list out. Every download is written in the Audit Log.",
            do: async (s) => { await soft(s, btn(s, "Download Excel", top(s))); await s.wait(0.6); await soft(s, btn(s, "Download PDF", top(s))); } },
          { fr: "«Payment» suit la demande : à payer, demandé, payé. Une fois la paie réglée, chaque bulletin part par e-mail.",
            en: "Payment follows the request: to pay, asked, paid. Once the payroll is paid, each payslip goes out by email.",
            before: async (s) => { await s.key("Escape"); await s.wait(0.5); },
            do: async (s) => { await soft(s, s.page.getByText("Asked of Finance").first()); } },
          { fr: "Une erreur avant le paiement ? Les trois points ouvrent «Cancel This Payroll» : le mois se rouvre, et on le recalcule.",
            en: "A mistake before the payment? The three dots open Cancel This Payroll: the month opens again, and you compute it again.",
            do: async (s) => { await s.click(btn(s, "Payroll actions")); await s.wait(1.2); await soft(s, s.page.getByRole("menuitem", { name: /Cancel This Payroll/ }).first()); } },
        ],
      }],
    },

    {
      name: "Corriger un bulletin payé",
      en: "Correcting a payslip already paid",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/payroll?tab=history", env: "sandbox", ground: fresh,
        lines: [
          { fr: "En septembre, il manquait une prime à Grace Abena. Un bulletin payé ne se change plus.",
            en: "In September, Grace Abena was missing a bonus. A payslip that was paid is never changed.",
            do: async (s) => { await s.wait(0.4); await s.click(s.page.getByText("September 2026").first()); await s.wait(1.6); const n = s.page.locator("table button").filter({ hasText: "Grace Abena" }).first(); await bring(s, n); await s.click(n); await s.wait(1); } },
          { fr: "«Correct This Pay» le répare sur le bulletin suivant : ce qui manque, ou ce qui a été versé en trop.",
            en: "Correct This Pay puts it right on the next payslip: what is missing, or what was paid in excess.",
            do: async (s) => { await s.click(btn(s, "Correct This Pay", top(s))); await s.wait(1); await soft(s, pick(top(s), "What Was Wrong")); } },
          { fr: "Clarisse donne le montant brut et la raison. Grace la lira.",
            en: "Clarisse gives the gross amount and the reason. Grace will read it.",
            do: async (s) => { await s.type(spin(top(s), "Gross Amount Owed (XAF)"), "25000", { delay: 80 }); await s.type(box(top(s), "Reason"), "September transport bonus left out", { delay: 40 }); } },
          { fr: "La prochaine paie portera une ligne à part, qui nomme le mois corrigé.",
            en: "The next payroll will carry a line of its own, which names the month it puts right.",
            do: async (s) => { await s.click(btn(s, "Correct on the Next Payslip", top(s))); await s.wait(1.6); } },
        ],
      }],
    },

    {
      name: "Avances et retenues",
      en: "Advances and deductions",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/payroll?tab=deductions", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Deductions» réunit tout ce qui est retenu sur la paie : avances, prêts, casse, décisions de justice.",
              en: "Deductions brings together everything taken from pay: advances, loans, damage, court orders.",
              do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText("Outstanding").first()); await s.wait(0.5); await soft(s, s.page.getByText("Next Payroll Takes").first()); } },
            { fr: "La loi fixe la part qu'on peut retenir chaque mois. Le reste attend le mois suivant.",
              en: "The law sets the share that may be taken each month. The rest waits for the next.",
              do: async (s) => { const r = s.page.locator("tr").filter({ hasText: "Court Attachment" }).first(); await bring(s, r); await soft(s, r); } },
            { fr: "«Record an Advance» sert quand l'accord est sur papier : le montant, les mois, et l'accord signé.",
              en: "Record an Advance is for an agreement made on paper: the amount, the months, and the signed agreement.",
              do: async (s) => { await bring(s, btn(s, "Record an Advance")); await s.click(btn(s, "Record an Advance")); await s.wait(1); await soft(s, top(s).getByLabel(/^Over How Many Months/).first()); } },
          ],
        },
        {
          kind: "phone", as: "patrick", start: "/hr/payroll?tab=deductions", env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Patrick Etoundi", subtitle: "Payroll" },
          lines: [
            { fr: "Carine Fokou a demandé une avance, et l'a signée dans «My HR». Patrick la trouve sur son téléphone.",
              en: "Carine Fokou has asked for an advance, and signed it in My HR. Patrick finds it on his phone.",
              do: async (s) => { await s.wait(0.8); await bring(s, s.page.getByText("Advance Requests").locator("visible=true").first(), "start"); await s.wait(0.5); await soft(s, s.page.getByText("Carine Fokou").locator("visible=true").first()); } },
            { fr: "Deux cent quarante mille francs, rendus en quatre mois. Il touche «Approve», puis «Approve Advance».",
              en: "Two hundred and forty thousand francs, paid back over four months. He taps Approve, then Approve Advance.",
              do: async (s) => { await s.click(btn(s, "Approve")); await s.wait(1.4); await s.click(btn(s, "Approve Advance", top(s))); await s.wait(1.4); } },
            { fr: "La retenue est créée, et les finances reçoivent la demande de paiement.",
              en: "The deduction is created, and Finance receives the payment request.",
              do: (s) => s.wait(1) },
          ],
        },
      ],
    },

    {
      name: "Lancer une évaluation",
      en: "Starting an appraisal round",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/appraisals", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Appraisals» fonctionne par campagnes : «Open», chacun se note. «Scoring», les notes sont données. «Released», chacun lit les siennes.",
            en: "Appraisals works in rounds: Open, everyone rates themselves. Scoring, the ratings are given. Released, everyone reads theirs.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByText("Scoring", { exact: true }).first()); await s.wait(1.2); await soft(s, s.page.getByText("Released", { exact: true }).first()); } },
          { fr: "Une étape franchie ne revient jamais en arrière.",
            en: "Once a stage is passed, it never goes back.",
            do: (s) => soft(s, btn(s, "Release")) },
          { fr: "«Score From Evidence» note d'abord ce que Praxis sait déjà : la ponctualité, les absences, les formations suivies.",
            en: "Score From Evidence first rates what Praxis already knows: punctuality, absences, the trainings attended.",
            do: (s) => soft(s, btn(s, "Score From Evidence")) },
          { fr: "«Templates» : les objectifs de chaque métier. «Fill Now» remplit les métiers qui n'en ont pas.",
            en: "Templates: the targets of each job. Fill Now fills the jobs that have none.",
            do: async (s) => { await s.click(btn(s, "Templates")); await s.wait(1.2); await soft(s, btn(s, "Fill Now", top(s))); } },
          { fr: "«New Round» lance une campagne : un nom, une période, et qui en fait partie.",
            en: "New Round starts a round: a name, a period, and who is in it.",
            before: async (s) => { await s.key("Escape"); await s.wait(0.5); },
            do: async (s) => { await s.click(btn(s, "New Round")); await s.wait(0.9); await s.type(box(top(s), "Round Name"), "First quarter review 2027", { delay: 40 }); await soft(s, top(s).getByRole("radio", { name: "Some Departments" }).first()); } },
        ],
      }],
    },

    {
      name: "Noter le travail de quelqu'un",
      en: "Rating somebody's work",
      shots: [{
        kind: "desktop", as: "clarisse", start: "/hr/appraisals", env: "sandbox", ground: fresh,
        setup: async (s) => { await btn(s, "Reviews").click(); await s.settle(900); },
        lines: [
          { fr: "Clarisse ouvre l'évaluation de Carine Fokou. Chaque objectif a son poids.",
            en: "Clarisse opens Carine Fokou's review. Each target has its weight.",
            do: async (s) => { await s.click(holding(s, "Carine Fokou")); await s.wait(1.2); await soft(s, top(s).getByText("Weight", { exact: true }).first()); } },
          { fr: "«Self» est la note de Carine. «Evidence» est ce que disent les données de Praxis.",
            en: "Self is Carine's own rating. Evidence is what Praxis's records say.",
            do: async (s) => { await soft(s, top(s).getByText("Self", { exact: true }).first()); await s.wait(0.8); await soft(s, top(s).getByText("Evidence", { exact: true }).first()); } },
          { fr: "Dans «Rating», elle tape la sienne. Laissée vide, c'est celle des données qui compte.",
            en: "In Rating, she types hers. Left empty, the one from the records counts.",
            do: async (s) => { const r = spin(top(s), "Your rating for Teamwork and Communication"); await bring(s, r); await s.type(r, "4.5", { delay: 90 }); await s.key("Tab"); await s.wait(1); } },
          { fr: "Une note qui s'écarte des données demande une courte raison.",
            en: "A rating that differs from the records asks for a short reason.",
            do: async (s) => { const r = spin(top(s), "Your rating for Punctuality"); await bring(s, r); await s.type(r, "4", { delay: 90 }); await s.key("Tab"); await s.wait(0.6); await s.type(box(top(s), "Reason"), "Late six times, on vessel days", { delay: 25 }); } },
          { fr: "Dans «Manager's Comments», elle dit ce qui va, et la suite. «Draft with AI» en propose une première version.",
            en: "In Manager's Comments, she says what goes well, and what comes next. Draft with AI offers a first version.",
            do: async (s) => { await s.click(btn(s, "Save Rating", top(s))); await s.wait(0.8); const c = btn(s, "Draft with AI", top(s)); await bring(s, c); await soft(s, c); } },
          { fr: "«Submit Review» termine. Carine ne voit rien avant «Release».",
            en: "Submit Review finishes. Carine sees nothing before Release.",
            do: async (s) => { await soft(s, btn(s, "Submit Review", top(s))); await s.wait(1); } },
        ],
      }],
    },

    {
      name: "Un désaccord, et une récompense",
      en: "A disagreement, and a reward",
      shots: [
        {
          kind: "desktop", as: "clarisse", start: "/hr/appraisals", env: "sandbox", ground: fresh,
          setup: async (s) => { await s.page.getByRole("button", { name: "Reviews", exact: true }).nth(2).click(); await s.settle(900); },
          lines: [
            { fr: "Lydie Abena n'est pas d'accord avec sa note. Son évaluation porte le mot «Disputed».",
              en: "Lydie Abena disagrees with her rating. Her review carries the word Disputed.",
              do: async (s) => { await s.click(holding(s, "Lydie Abena")); await s.wait(1.2); await soft(s, top(s).getByText(/^The bank sent the March statement/).first()); } },
            { fr: "Le relevé de la banque est arrivé en retard : elle a raison. Clarisse corrige d'abord la note.",
              en: "The bank statement came late: she is right. Clarisse corrects the rating first.",
              do: async (s) => { const r = spin(top(s), "Your rating for Quality of Work"); await bring(s, r); await s.type(r, "4", { delay: 90 }); await s.key("Tab"); await s.wait(1.2); } },
            { fr: "Elle écrit sa réponse, puis «Answer and Finalise». On ne répond qu'une fois : parlez-en avant.",
              en: "She writes her answer, then Answer and Finalise. You answer only once: talk about it first.",
              do: async (s) => { const a = box(top(s), "Your Answer"); await bring(s, a); await s.type(a, "You are right: the delay came from the bank.", { delay: 32 }); await s.wait(0.3); await s.click(btn(s, "Answer and Finalise", top(s))); await s.wait(1.6); } },
          ],
        },
        {
          kind: "desktop", as: "clarisse", start: "/hr/appraisals", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Le bon travail d'Arlette Nkoulou mérite une prime. Sous «Ratings», Clarisse appuie sur «Recommend Reward».",
              en: "Arlette Nkoulou's good work deserves a bonus. Under Ratings, Clarisse presses “Recommend Reward”.",
              do: async (s) => { await s.wait(0.4); await bring(s, heading(s, "Ratings")); await s.click(btn(s, "Recommend Reward")); await s.wait(1); } },
            { fr: "Elle tape cinquante mille francs. La prime entre dans la prochaine paie, imposée comme le salaire.",
              en: "She types fifty thousand francs. The bonus goes into the next payroll, taxed like salary.",
              do: async (s) => { await s.type(top(s).getByRole("spinbutton").first(), "50000", { delay: 90 }); await s.wait(0.4); await s.click(btn(s, "Recommend Reward", top(s))); await s.wait(1.6); } },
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
          { fr: "Voilà pour la paie et les évaluations.",
            en: "That wraps up pay and appraisals." },
          { fr: "Vous avez vu toutes les ressources humaines : vos employés, le recrutement, le temps, et la paie.",
            en: "You have seen all of human resources: your people, hiring, time, and pay." },
          { fr: "Ce que chaque employé voit de son côté est dans une autre vidéo, sur «My HR».",
            en: "What each employee sees on their side is in another video, about My HR." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
