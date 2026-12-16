"use strict";
/**
 * Praxis LS, Control part 2: Les décisions et le registre (doc/manual/control.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape follows the chapter (JBS Praxis, 16/12/2026): Approvals, Approval Chains, Compliance Flags, the
 * Audit Log and AI Control. Patrick Etoundi, the CEO, reads Overview and the approvals waiting (the queue
 * lists what its reader may decide, and the CEO may decide all of it), opens Reject, then approves on his
 * phone; Josiane Ekambi, the administrator, puts Finance in front of the CEO on the payroll chain, saves it
 * past the warning, and waives a flag in TEST; Patrick searches the Audit Log, decides people in an access
 * review (a record that changes nobody's access: owner's S-08), and sets Praxis AI's monthly budget.
 *
 * Pending approvals exist only in LIVE: `ground.resetMasterDataTakes`, run by `ground.resetControlTakes`,
 * puts the client's credit limit change back in front of the CEO before every shot.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["josiane", "patrick"].map(emailOf);
const fresh = () => ground.resetControlTakes(() => {});
const { chainNote, budgetXaf } = ground.CONTROL_TAKES;

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const textbox = (within, name) => within.getByRole("textbox", { name, exact: true }).first();
const words = (s, text) => s.page.getByText(text, { exact: true }).first();
const radio = (s, name, within) => (within || s.page).getByRole("radio", { name: new RegExp(`^${name}`) }).first();
const last = (s) => s.page.getByRole("dialog").last();

module.exports = {
  id: "ctl2-decisions-and-the-record",
  file: "Praxis-LS-12-Decisions-Registre-FR-EN",
  meta: { title: "Praxis LS · Control, partie 2 : les décisions et le registre / Control, Part 2: Decisions and the Record", artist: "JBS Praxis" },
  help: { title: { fr: "Control, partie 2 : les décisions et le registre", en: "Control, Part 2: Decisions and the Record" }, series: "Control", part: 2, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Control · Partie 2",
    title: "Les décisions et le registre",
    subtitle: "Approvals, Compliance Flags, Audit Log, AI Control",
    english: "Decisions and the record",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Control · Partie 2",
    title: "Merci",
    subtitle: "Qui décide, ce qui manque, et la trace de tout",
    english: "Thank you. Who decides, what is missing, and a record of everything",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, TEST's sample data and Control's own (ground.ensureControlVideoData). */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ensureControlVideoData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo sur «Control» : les décisions, et le registre de tout ce qui est fait.",
            en: "Welcome to the second video about Control: decisions, and the record of everything done." },
          { fr: "Nous verrons les approbations et leurs circuits, les alertes de conformité, le journal d'audit, et ce que coûte Praxis AI.",
            en: "We will see approvals and their chains, compliance flags, the Audit Log, and what Praxis AI costs." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous retrouverez Patrick Etoundi, le directeur général, et Josiane Ekambi, l'administratrice.",
            en: "You will meet Patrick Etoundi, the managing director, and Josiane Ekambi, the administrator, again." },
          { fr: "Les personnes et les données sont fictives.",
            en: "The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Vue d'ensemble et approbations",
      en: "Overview and approvals",
      shots: [
        {
          kind: "desktop", as: "patrick", start: "/control/overview", ground: fresh,
          lines: [
            { fr: "«Overview» compte ce qui demande de l'attention. Chaque chiffre ouvre l'onglet qu'il compte.",
              en: "Overview counts what wants attention. Each figure opens the tab it counts.",
              do: async (s) => { await s.wait(0.6); for (const t of ["Approvals Waiting", "Open Compliance Flags", "Documents", "AI Spend This Month"]) { await soft(s, btn(s, `Open ${t}`)); await s.wait(0.25); } } },
            { fr: "Chacun voit les chiffres de ce qu'il peut ouvrir. Patrick appuie sur «Approvals Waiting».",
              en: "Everyone sees the figures for what they can open. Patrick presses Approvals Waiting.",
              do: async (s) => { await s.click(btn(s, "Open Approvals Waiting")); await s.wait(1.2); } },
            { fr: "«Approvals» liste les demandes qu'il peut décider. Le directeur général peut toutes les décider ; les autres voient celles de leurs étapes.",
              en: "Approvals lists the requests he may decide. The CEO may decide them all; others see those of their steps.",
              do: async (s) => { for (const t of ["Pending", "To Validate", "To Approve"]) { await soft(s, words(s, t)); await s.wait(0.2); } } },
            { fr: "Josiane a demandé de porter la limite de crédit d'un client de cinquante à soixante-quinze millions.",
              en: "Josiane asked to raise a client's credit limit from fifty to seventy-five million.",
              do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Item" }).first()) },
            { fr: "La ligne donne le circuit, l'étape atteinte, qui a demandé, le montant, et depuis quand elle attend.",
              en: "The row gives the chain, the step it has reached, who asked, the amount, and since when it has waited.",
              do: async (s) => { for (const t of ["Approval Chain", "Stage", "Raised By", "Waiting Since"]) { await soft(s, s.page.getByRole("columnheader", { name: t }).first()); await s.wait(0.2); } } },
            { fr: "«Reject» demande une raison, que le demandeur lira. Patrick n'en a pas : il appuie sur «Cancel».",
              en: "Reject asks for a reason, which the requester reads. Patrick has none: he presses Cancel.",
              do: async (s) => { await s.click(btn(s, "Reject")); await s.wait(0.8); await soft(s, textbox(last(s), "Reason for Rejection")); await s.wait(0.6); await s.click(btn(s, "Cancel", last(s))); await s.wait(0.5); } },
            { fr: "Personne ne décide sa propre demande. Le directeur général le peut, et Praxis l'enregistre comme telle.",
              en: "Nobody decides their own request. The CEO may, and Praxis records it as such.",
              do: (s) => soft(s, btn(s, "Approve")) },
            { fr: "Une demande faite dans «TEST» s'applique aussitôt et n'attend jamais : les approbations n'existent que dans «LIVE».",
              en: "A request made in TEST applies at once and never waits: approvals exist only in LIVE." },
          ],
        },
        {
          kind: "phone", as: "patrick", start: "/control/approvals", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Patrick Etoundi", subtitle: "Approvals" },
          lines: [
            { fr: "Entre deux rendez-vous, Patrick ouvre les approbations sur son téléphone. La demande est une carte.",
              en: "Between two meetings, Patrick opens approvals on his phone. The request is a card.",
              do: (s) => s.wait(1.6) },
            { fr: "Il lit la limite demandée, puis touche «Approve».",
              en: "He reads the limit asked for, then taps Approve.",
              do: async (s) => { await s.scroll(240); await s.wait(0.8); await s.click(btn(s, "Approve")); await s.wait(1.6); } },
            { fr: "La liste est vide : «Nothing awaiting you». La décision est dans le journal d'audit, avec son nom.",
              en: "The list is empty: Nothing awaiting you. The decision is in the Audit Log, with his name.",
              do: (s) => s.wait(1.4) },
          ],
        },
      ],
    },

    {
      name: "Les circuits d'approbation",
      en: "Approval chains",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/approval-chains", ground: fresh,
        lines: [
          { fr: "Un circuit d'approbation dit qui décide d'un type de demande, étape par étape. Chaque ligne est un événement : un congé, une paie, un bon de commande.",
            en: "An approval chain says who decides a kind of request, step by step. Each line is an event: a leave, a payroll, a purchase order.",
            do: async (s) => { await s.wait(0.6); for (const t of ["Chains On", "No Chain Yet", "Need No Approval"]) { await soft(s, words(s, t)); await s.wait(0.25); } } },
          { fr: "«Steps» montre qui décide, dans l'ordre. Une nouvelle entreprise envoie presque tout au directeur général.",
            en: "Steps shows who decides, in order. A new company sends almost everything to the managing director.",
            do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Steps" }).first()) },
          { fr: "Josiane ouvre «Leave request» : le responsable du demandeur, puis le directeur général.",
            en: "Josiane opens Leave request: the requester's line manager, then the managing director.",
            do: async (s) => { await s.click(words(s, "Leave request")); await s.wait(1); await soft(s, last(s).getByRole("combobox", { name: "Who Decides" }).first()); } },
          { fr: "Chaque étape dit «Who Decides» et «Decision» : «Approve», ou «Validate» pour une vérification avant l'approbation.",
            en: "Each step says Who Decides and Decision: Approve, or Validate for a check before the approval.",
            do: (s) => soft(s, last(s).getByRole("combobox", { name: "Decision" }).first()) },
          { fr: "«More Conditions» limite une étape à une agence, à une autorité de signature, ou à une tranche de montants.",
            en: "More Conditions limits a step to a branch, a signing authority, or a range of amounts.",
            do: (s) => soft(s, btn(s, "More Conditions", last(s))) },
          { fr: "«Chain On», à côté du nom, met le circuit en pause. Josiane ferme sans rien changer.",
            en: "Chain On, beside the name, pauses the chain. Josiane closes without changing anything.",
            do: async (s) => { await soft(s, last(s).getByRole("switch", { name: "Chain On" })); await s.wait(0.5); await s.key("Escape"); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Modifier un circuit",
      en: "Changing a chain",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/approval-chains", ground: fresh,
        lines: [
          { fr: "La direction veut que la finance vérifie chaque paie avant le directeur général. Josiane ouvre «Payroll run».",
            en: "Management wants Finance to check every payroll before the managing director. Josiane opens Payroll run.",
            do: async (s) => { await s.wait(0.6); await s.click(words(s, "Payroll run")); await s.wait(1); } },
          { fr: "Elle appuie sur «Add Step», et choisit «Finance / Treasury» dans «Who Decides».",
            en: "She presses “Add Step”, and picks Finance / Treasury in Who Decides.",
            do: async (s) => {
              await s.click(btn(s, "Add Step", last(s)));
              await s.wait(0.6);
              const who = last(s).getByRole("combobox", { name: "Who Decides" }).nth(1);
              await s.hover(who);
              await who.selectOption({ label: "Finance / Treasury" });
              await s.wait(1);
            } },
          { fr: "Un encadré prévient : ce rôle n'a pas «Approve» sur ce registre. Seul le directeur général pourrait décider cette étape.",
            en: "A box warns: this role has no Approve on this register. Only the managing director could decide this step.",
            do: (s) => soft(s, last(s).getByRole("status").filter({ hasText: "cannot decide" }).first()) },
          { fr: "Elle la monte en premier avec la flèche, avant le directeur général.",
            en: "She moves it first with the arrow, before the managing director.",
            do: async (s) => { await s.click(btn(s, "Move step 2 up", last(s))); await s.wait(0.8); } },
          { fr: "Sous «What Changed», elle dit pourquoi, en quelques mots. Cela restera dans l'historique du circuit.",
            en: "Under What Changed, she says why, in a few words. It stays in the chain's history.",
            do: async (s) => { const t = textbox(last(s), "What Changed"); await bring(s, t); await s.type(t, chainNote, { delay: 50 }); } },
          { fr: "Elle appuie sur «Save Changes». Praxis demande : enregistrer un circuit que seul le directeur général peut terminer ?",
            en: "She presses “Save Changes”. Praxis asks: save a chain only the CEO can finish?",
            do: async (s) => { await s.click(btn(s, "Save Changes", last(s))); await s.wait(1.2); } },
          { fr: "Elle appuie sur «Save Anyway». Le journal d'audit garde l'avertissement avec le changement.",
            en: "She presses “Save Anyway”. The Audit Log keeps the warning with the change.",
            do: async (s) => { await s.click(btn(s, "Save Anyway", last(s))); await s.wait(1.4); } },
          { fr: "Pour que l'étape fonctionne, le directeur général donnera «Approve» sur les paies au rôle «Finance / Treasury».",
            en: "To make the step work, the managing director will give Finance / Treasury Approve on payroll." },
          { fr: "Les demandes déjà en attente finissent sur leurs anciennes étapes. Le changement vaut pour la suivante.",
            en: "Requests already waiting finish on their old steps. The change applies to the next one." },
          { fr: "«History» garde chaque version : qui l'a enregistrée, quand, pourquoi, et ses étapes. «Current» est celle en vigueur.",
            en: "History keeps every version: who saved it, when, why, and its steps. Current is the one in force.",
            do: async (s) => {
              await s.click(words(s, "Payroll run"));
              await s.wait(1);
              const h = last(s).getByRole("radio", { name: /^History/ }).or(last(s).getByRole("tab", { name: /^History/ })).first();
              await s.click(h);
              await s.wait(1.2);
              await soft(s, last(s).getByText("Current", { exact: true }).first());
            } },
        ],
      }],
    },

    {
      name: "Sans approbation",
      en: "With no approval",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/approval-chains", ground: fresh,
        lines: [
          { fr: "«Needs No Approval», sur une ligne, laisse passer l'événement sans que personne ne le vérifie.",
            en: "Needs No Approval, on a row, lets the event through with nobody checking it.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "Needs No Approval")); await s.wait(1); } },
          { fr: "La fenêtre dit ce que cela veut dire. Les demandes déjà en attente gardent leurs approbations.",
            en: "The window says what it means. Requests already waiting keep their approvals.",
            do: (s) => s.wait(1.2) },
          { fr: "Josiane n'en veut pas : elle appuie sur «Keep Approval».",
            en: "Josiane does not want that: she presses “Keep Approval”.",
            do: async (s) => { await s.click(btn(s, "Keep Approval", last(s))); await s.wait(0.6); } },
          { fr: "En bas, «No Approval Needed» liste les événements qui passent sans vérification. «Needs Approval» en remet un sous contrôle.",
            en: "At the bottom, No Approval Needed lists the events that go through unchecked. Needs Approval brings one back under control.",
            do: async (s) => { const n = s.page.getByRole("button", { name: "Needs Approval", exact: true }).first(); await bring(s, n); await soft(s, n); } },
        ],
      }],
    },

    {
      name: "Les alertes de conformité",
      en: "Compliance flags",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/compliance-flags", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Compliance Flags» montre ce que les contrôles ont trouvé : un papier manquant, une licence expirée. Une carte par client, fournisseur ou personne.",
            en: "Compliance Flags shows what the checks found: a missing paper, an expired licence. One card per client, supplier or person.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("article").first()); } },
          { fr: "Les filtres trient par sujet, et par gravité, de «Hard Block» à «Info». Les pires passent en premier.",
            en: "The filters sort by subject, and by severity, from Hard Block to Info. The worst come first.",
            do: async (s) => { for (const t of ["Documents", "Parties", "Staff", "Finance"]) { await soft(s, radio(s, t)); await s.wait(0.2); } } },
          { fr: "«Run Checks» relance tous les contrôles. Ils tournent aussi seuls chaque nuit.",
            en: "Run Checks runs every check again. They also run by themselves every night.",
            do: async (s) => { await s.click(btn(s, "Run Checks")); await s.wait(2.2); } },
          { fr: "Sur une carte, chaque problème a son action : «Upload» le papier, «Request Documents» par courriel, ou «Open» la fiche.",
            en: "On a card, each problem has its action: Upload the paper, Request Documents by email, or Open the record.",
            do: async (s) => { await soft(s, btn(s, "Upload")); await s.wait(0.3); await soft(s, btn(s, "Request Documents")); } },
          { fr: "Josiane choisit «Staff». Brice Mbarga n'a pas de permis de travail enregistré.",
            en: "Josiane picks Staff. Brice Mbarga has no work permit on file.",
            do: async (s) => { await s.click(radio(s, "Staff")); await s.wait(1.2); await soft(s, words(s, "Work / residence permit")); } },
          { fr: "Brice est camerounais : la règle ne s'applique pas. Menu de la ligne, puis «Waive».",
            en: "Brice is Cameroonian: the rule does not apply. The row's menu, then Waive.",
            do: async (s) => { await s.click(btn(s, "Actions for Work / residence permit")); await s.wait(0.5); await s.click(s.page.getByRole("menuitem", { name: "Waive", exact: true })); await s.wait(0.8); } },
          { fr: "Elle dit pourquoi, et appuie sur «Waive Flag».",
            en: "She says why, and presses “Waive Flag”.",
            do: async (s) => { await s.type(textbox(last(s), "Reason"), "Cameroonian national, no work permit needed", { delay: 40 }); await s.click(btn(s, "Waive Flag", last(s))); await s.wait(1.4); } },
          { fr: "L'alerte passe dans «Waived», avec sa raison et son nom. «Revoke» la ramènerait au prochain contrôle.",
            en: "The flag moves to Waived, with her reason and her name. Revoke would bring it back at the next check.",
            do: async (s) => { await s.click(radio(s, "Waived")); await s.wait(1.2); await soft(s, btn(s, "Revoke")); } },
          { fr: "«Rules» liste chaque règle que les contrôles appliquent, avec sa gravité.",
            en: "Rules lists every rule the checks run, with its severity.",
            do: async (s) => { await s.click(radio(s, "Rules")); await s.wait(1.4); } },
        ],
      }],
    },

    {
      name: "Le journal d'audit",
      en: "The Audit Log",
      shots: [{
        kind: "desktop", as: "patrick", start: "/control/audit", ground: fresh,
        lines: [
          { fr: "Le journal d'audit est le registre de ce qui a été fait dans Praxis, par qui et quand. Personne ne peut le modifier, même le directeur général.",
            en: "The Audit Log is the record of what was done in Praxis, by whom and when. Nobody can change it, not even the managing director.",
            do: async (s) => { await s.wait(0.6); for (const t of ["When", "Who", "Action", "Record"]) { await soft(s, s.page.getByRole("columnheader", { name: t }).first()); await s.wait(0.2); } } },
          { fr: "Il s'ouvre sur les trente derniers jours. On peut choisir aujourd'hui, sept, quatre-vingt-dix jours, ou tout.",
            en: "It opens on the last thirty days. You can pick today, seven or ninety days, or everything.",
            do: (s) => soft(s, s.page.getByRole("combobox").first()) },
          { fr: "La recherche trouve une personne, une action, une fiche ou un module. Patrick tape «Nadège».",
            en: "The search finds a person, an action, a record or a module. Patrick types Nadège.",
            do: async (s) => { await s.type(s.page.getByLabel("Search the audit log"), "Nadège", { delay: 90 }); await s.wait(1.6); } },
          { fr: "Ce qu'il a changé dans ses accès est là. Il appuie sur une ligne : qui, quand, et ce qui a changé, avant et après.",
            en: "What he changed in her access is there. He presses a row: who, when, and what changed, before and after.",
            do: async (s) => { await s.click(s.page.getByRole("row").nth(1)); await s.wait(1.6); await s.key("Escape"); await s.wait(0.5); } },
          { fr: "«Security Events» réunit les connexions, les refus et les changements d'accès, avec «High» pour ce qui mérite un regard.",
            en: "Security Events brings together sign-ins, refusals and changes to access, with High for what needs a look.",
            do: async (s) => { await s.click(radio(s, "Security Events")); await s.wait(1.4); } },
          { fr: "Dans «TEST», le journal montre ce qui a été fait dans «TEST». Les personnes et les accès sont toujours dans celui de «LIVE».",
            en: "In TEST, the log shows what was done in TEST. People and access are always in the LIVE log." },
        ],
      }],
    },

    {
      name: "La revue des accès",
      en: "The access review",
      shots: [{
        kind: "desktop", as: "patrick", start: "/control/audit", ground: fresh,
        lines: [
          { fr: "Une ou deux fois par an, on vérifie qui a quels rôles, et on garde la trace de cette vérification. Patrick ouvre «Access Reviews».",
            en: "Once or twice a year, you check who has which roles, and keep a record that you did. Patrick opens Access Reviews.",
            do: async (s) => { await s.wait(0.6); await s.click(radio(s, "Access Reviews")); await s.wait(1.2); } },
          { fr: "«New Review» photographie chaque personne active et ses rôles. Celle de fin d'année est ouverte.",
            en: "New Review takes down every active person and their roles. The year-end one is open.",
            do: async (s) => { await soft(s, btn(s, "New Review")); await s.wait(0.3); await s.click(words(s, "Year-End Access Review 2026")); await s.wait(1.2); } },
          { fr: "Pour chacun : «Keep», «Mark to Remove» ou «Flag». Arlette et Nadège gardent leurs rôles.",
            en: "For each person: Keep, Mark to Remove or Flag. Arlette and Nadège keep their roles.",
            do: async (s) => { await s.click(btn(s, "Keep", last(s))); await s.wait(0.8); await s.click(btn(s, "Keep", last(s))); await s.wait(0.8); } },
          { fr: "Lydie Abena est passée à la paie. Patrick écrit une note, puis appuie sur «Mark to Remove».",
            en: "Lydie Abena has moved to payroll. Patrick writes a note, then presses “Mark to Remove”.",
            do: async (s) => { await s.type(textbox(last(s), "Note"), "Moved to payroll: Accountant no longer needed", { delay: 35 }); await s.click(btn(s, "Mark to Remove", last(s))); await s.wait(1); } },
          { fr: "Attention : une revue est un registre. Marquer quelqu'un ne change pas ses accès.",
            en: "Careful: a review is a record. Marking someone does not change their access.",
            do: (s) => soft(s, last(s).getByText("Marked to Remove", { exact: true }).first()) },
          { fr: "Pour retirer le rôle de Lydie, on va dans «Users», sur sa page d'accès.",
            en: "To take Lydie's role away, go to Users, to her access page." },
          { fr: "Quand tout le monde est décidé, «Complete Review» clôt la revue.",
            en: "When everyone is decided, Complete Review closes the review.",
            do: async (s) => { await soft(s, btn(s, "Complete Review", last(s))); await s.wait(0.4); await s.click(btn(s, "Close", last(s))); await s.wait(0.6); } },
          { fr: "«Restore Queue» garde les fiches supprimées, au cas où. Celui qui a supprimé une fiche ne peut pas la restaurer : quelqu'un d'autre approuve.",
            en: "Restore Queue keeps deleted records, in case. The person who deleted a record cannot restore it: someone else approves.",
            do: async (s) => { await s.click(radio(s, "Restore Queue")); await s.wait(1.2); } },
        ],
      }],
    },

    {
      name: "Le coût de Praxis AI",
      en: "What Praxis AI costs",
      shots: [{
        kind: "desktop", as: "patrick", start: "/control/ai", ground: fresh,
        lines: [
          { fr: "«AI Control» montre ce que Praxis AI a coûté ce mois-ci, «TEST» et «LIVE» ensemble, et combien de questions ont été posées.",
            en: "AI Control shows what Praxis AI cost this month, TEST and LIVE together, and how many questions were asked.",
            do: async (s) => { await s.wait(0.6); for (const t of ["Spent This Month", "Questions", "Average per Question"]) { await soft(s, words(s, t)); await s.wait(0.25); } } },
          { fr: "«Spend per Person» dit qui l'utilise, et «Latest Questions» les dernières questions et leur coût.",
            en: "Spend per Person says who uses it, and Latest Questions the last questions and what each cost.",
            do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Spend per Person" })); await s.wait(0.6); await bring(s, s.page.getByRole("heading", { name: "Latest Questions" })); await s.wait(0.6); } },
          { fr: "Aucun budget n'est fixé. Patrick appuie sur «Settings».",
            en: "No budget is set. Patrick presses Settings.",
            do: async (s) => { await bring(s, btn(s, "Settings"), "start"); await s.click(btn(s, "Settings")); await s.wait(0.9); } },
          { fr: "Dans «Monthly Budget (CFA)», il tape deux cent cinquante mille, et appuie sur «Save Budget».",
            en: "In Monthly Budget (CFA), he types two hundred and fifty thousand, and presses “Save Budget”.",
            do: async (s) => {
              const d = last(s);
              const f = d.getByRole("spinbutton", { name: /Monthly Budget/ }).or(d.getByRole("textbox", { name: /Monthly Budget/ })).first();
              await s.type(f, String(budgetXaf), { delay: 90 });
              await s.click(btn(s, "Save Budget", d));
              await s.wait(1.2);
            } },
          { fr: "«AI Features», dans la même fenêtre, active ou coupe les suggestions de Praxis AI.",
            en: "AI Features, in the same window, switches Praxis AI's suggestions on or off.",
            do: async (s) => { await soft(s, last(s).getByText("AI Features").first()); await s.wait(0.4); await s.key("Escape"); await s.wait(0.8); } },
          { fr: "À quatre-vingts pour cent, l'écran et les administrateurs sont prévenus. À cent pour cent, Praxis AI s'arrête pour tous jusqu'au premier du mois.",
            en: "At eighty percent, the screen and your administrators are warned. At a hundred percent, Praxis AI stops for everyone until the first of the month.",
            do: (s) => soft(s, s.page.getByText(/Warning at 80%/).first()) },
          { fr: "Qui peut utiliser Praxis AI se règle dans chaque rôle, pas ici.",
            en: "Who may use Praxis AI is set in each role, not here." },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour les décisions et le registre.",
            en: "That wraps up decisions and the record." },
          { fr: "Un circuit dit qui décide ; une alerte dit ce qui manque ; le journal d'audit garde la trace de tout, et ne s'efface pas.",
            en: "A chain says who decides; a flag says what is missing; the Audit Log keeps a record of everything, and is never erased." },
          { fr: "La première partie présente les utilisateurs, les rôles et les personnes extérieures.",
            en: "Part one covers users, roles and people from outside." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
