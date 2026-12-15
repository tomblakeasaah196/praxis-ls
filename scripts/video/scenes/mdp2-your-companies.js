"use strict";
/**
 * Praxis LS, Master Data part 2: Vos sociétés (doc/manual/master-data-parties.md, Corporate Entities).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape was decided by JBS Praxis (15/12/2026): Corporate Entities, its header, figures and tabs; Edit
 * Details and Change Status; a tax registration and its Filing Calendar (Generate Now, Assign, Mark Done,
 * Waive); Letterhead and Banking & Treasury. Josiane Ekambi, the administrator, keeps the company's own
 * records, on the TEST company (code SBX) that `ground.ensureMasterDataParties` completes.
 *
 * Every shot starts from the same records: `fresh` puts the headcount and the filing calendar back.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["josiane"].map(emailOf);
const fresh = () => ground.resetMasterDataTakes(() => {});

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const sectionTab = (s, name) => s.page.getByRole("navigation", { name: "Entity sections" }).getByRole("button", { name, exact: true });
const menuItem = (s, name) => s.page.getByRole("menuitem", { name, exact: true });
/** A row of the filing calendar, by its period ("Nov 2026"). */
const filing = (s, period) => s.page.getByRole("row", { name: new RegExp(`VAT Return · Cameroon ${period}`) }).first();

module.exports = {
  id: "mdp2-your-companies",
  file: "Praxis-LS-10-Vos-Societes-FR-EN",
  meta: { title: "Praxis LS · Master Data, partie 2 : vos sociétés / Master Data, Part 2: Your Companies", artist: "JBS Praxis" },
  help: { title: { fr: "Master Data, partie 2 : vos sociétés", en: "Master Data, Part 2: Your Companies" }, series: "Master Data", part: 2, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 2",
    title: "Vos sociétés",
    subtitle: "Corporate Entities",
    english: "Your companies: Corporate Entities",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 2",
    title: "Merci",
    subtitle: "Vos sociétés, à jour, sur chaque document",
    english: "Thank you. Your companies, up to date, on every document",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and the company's tax registration. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.resetMasterDataTakes(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la deuxième vidéo sur «Master Data» : vos propres sociétés, «Corporate Entities».",
            en: "Welcome to the second video about Master Data: your own companies, Corporate Entities." },
          { fr: "Ce sont les sociétés qui facturent, achètent, emploient et déclarent. Leurs informations s'impriment sur chaque document qu'elles émettent.",
            en: "They are the companies that bill, buy, employ staff and report. Their details print on every document they issue." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Josiane Ekambi, l'administratrice. Les personnes et les données sont fictives.",
            en: "We follow Josiane Ekambi, the administrator. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Une société et sa page",
      en: "A company and its page",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/corporate-entities", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Corporate Entities» liste vos sociétés, chacune par son code et son nom, avec son statut.",
            en: "Corporate Entities lists your companies, each by its code and name, with its status.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: /^SBX · Smart Logistics Sandbox SARL/ })); } },
          { fr: "«New Entity» en ajoute une. Son code, une clé courte qui ouvre ses références, ne change plus ensuite.",
            en: "New Entity adds one. Its code, a short key that leads its references, cannot change later.",
            do: (s) => soft(s, btn(s, "New Entity")) },
          { fr: "Josiane est sur la société de test, au code «SBX». L'en-tête donne sa raison sociale, son statut, sa forme juridique, son pays et son cadre comptable.",
            en: "Josiane is on the test company, code SBX. The header gives its legal name, status, legal form, country and accounting framework.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Smart Logistics Sandbox SARL", level: 2 })) },
          { fr: "Les chiffres : ses associés, la part du capital enregistrée, ses employés, ses filiales et ses écritures.",
            en: "The figures: its shareholders, the ownership recorded, its employees, its subsidiaries and its journal entries.",
            do: async (s) => { for (const n of ["Open Shareholders", "Open Employees", "Open Subsidiaries", "Open Journal Entries"]) { await soft(s, btn(s, n)); await s.wait(0.35); } } },
          { fr: "Un chiffre ouvre ce qu'il compte, si votre rôle peut ouvrir cette zone.",
            en: "A figure opens what it counts, if your role can open that area." },
          { fr: "«Overview» rassemble son profil, sa constitution, et ce que les autres modules reprennent : la devise, le pays de paie, la langue, l'exercice.",
            en: "Overview gathers its profile, its incorporation, and what other modules carry over: the currency, the payroll country, the language, the fiscal year.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Defaults Carried into Other Modules" }).first(); await bring(s, h); await soft(s, h); } },
          { fr: "Puis ses onglets. «Identity & Registrations» pour ses numéros, «Documents» pour ses statuts, ses attestations et ses assurances.",
            en: "Then its tabs. Identity & Registrations for its numbers, Documents for its statutes, its clearances and its insurance.",
            do: async (s) => { await s.click(sectionTab(s, "Documents")); await s.wait(1.2); } },
          { fr: "«People & Shareholding» pour ses associés et ses dirigeants, «Contacts & Addresses» et «Structure» pour sa place dans le groupe.",
            en: "People & Shareholding for its shareholders and officers, Contacts & Addresses, and Structure for its place in the group.",
            do: async (s) => { await s.click(sectionTab(s, "People & Shareholding")); await s.wait(1.2); } },
          { fr: "«Renewals» dit ce qui a expiré ou expire bientôt. «Working Calendar» tient ses horaires et ses jours fériés.",
            en: "Renewals says what has expired or expires soon. Working Calendar holds its opening hours and public holidays.",
            do: async (s) => { await s.click(sectionTab(s, "Renewals")); await s.wait(1.2); } },
          { fr: "Et «Public Story», ce que votre site public dit de cette société, s'il en parle.",
            en: "And Public Story, what your public website says about this company, if it does.",
            do: (s) => soft(s, sectionTab(s, "Public Story")) },
        ],
      }],
    },

    {
      name: "Modifier et changer le statut",
      en: "Editing and changing the status",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/corporate-entities", env: "sandbox", ground: fresh,
        lines: [
          { fr: "L'effectif a changé. Josiane appuie sur «Edit Details».",
            en: "The headcount has changed. Josiane presses “Edit Details”.",
            do: async (s) => { await s.wait(0.8); await s.click(btn(s, "Edit Details")); await s.wait(1); } },
          { fr: "Le code est marqué «Permanent» : il ne se change pas. Le reste se met à jour ici.",
            en: "The code is marked Permanent: it cannot be changed. Everything else is updated here.",
            do: (s) => soft(s, dialog(s, "Edit Corporate Entity").getByRole("textbox", { name: /^Code/ })) },
          { fr: "Dans «Headcount», elle passe de quarante-huit à cinquante-deux.",
            en: "In Headcount, she goes from forty-eight to fifty-two.",
            do: async (s) => {
              const head = dialog(s, "Edit Corporate Entity").getByRole("spinbutton", { name: "Headcount", exact: true });
              await bring(s, head);
              await s.type(head, "52", { delay: 120 });
            } },
          { fr: "Elle appuie sur «Save Changes». La page se met à jour.",
            en: "She presses “Save Changes”. The page updates.",
            do: async (s) => { await s.click(btn(s, "Save Changes", dialog(s, "Edit Corporate Entity"))); await s.wait(1.4); await soft(s, s.page.getByText("Headcount", { exact: true }).first()); } },
          { fr: "Le statut se change à part : menu «Entity Actions», puis «Change Status».",
            en: "The status is changed apart: the Entity Actions menu, then Change Status.",
            do: async (s) => { await s.click(btn(s, "Entity Actions")); await s.wait(0.6); await soft(s, menuItem(s, "Edit Group Structure")); await s.wait(0.4); await s.click(menuItem(s, "Change Status")); await s.wait(1); } },
          { fr: "«New Status» n'offre que les passages permis depuis le statut actuel. «Archived», quand il est offert, est marqué «Permanent».",
            en: "New Status offers only the moves allowed from the current status. Archived, when it is offered, is marked Permanent.",
            do: (s) => soft(s, dialog(s, "Change Entity Status").getByRole("combobox", { name: "New Status" })) },
          { fr: "«Reason» est demandée, et reste dans l'historique. Sans elle, «Update Status» reste grisé.",
            en: "Reason is required, and stays on the audit trail. Without it, “Update Status” stays greyed out.",
            do: async (s) => { await soft(s, dialog(s, "Change Entity Status").getByRole("textbox", { name: "Reason" })); await s.wait(0.5); await soft(s, btn(s, "Update Status")); } },
          { fr: "En «LIVE», le changement de statut attend votre approbateur. Josiane annule.",
            en: "In LIVE, a change of status waits for your approver. Josiane cancels.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "Cancel", dialog(s, "Change Entity Status"))); await s.wait(0.5); } },
        ],
      }],
    },

    {
      name: "Les impôts et le calendrier des déclarations",
      en: "Tax and the filing calendar",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/master/corporate-entities", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Sur «Tax & Jurisdiction», les immatriculations fiscales de la société, une ligne par pays.",
              en: "On Tax & Jurisdiction, the company's tax registrations, one row per country.",
              do: async (s) => { await s.wait(0.6); await s.click(sectionTab(s, "Tax & Jurisdiction")); await s.wait(1.2); } },
            { fr: "Ici, la TVA au Cameroun : son numéro, son régime, et son rythme, une déclaration chaque mois, le quinze.",
              en: "Here, VAT in Cameroon: its number, its regime, and its rhythm, a return each month, on the fifteenth.",
              speech: "Ici, la T V A au Cameroun : son numéro, son régime, et son rythme, une déclaration chaque mois, le quinze.",
              do: (s) => soft(s, s.page.getByRole("cell", { name: "Monthly · day 15" }).first()) },
            { fr: "«Add Tax Registration» en ajoute une, avec l'impôt, le numéro, le régime et le rythme.",
              en: "Add Tax Registration adds one, with the tax, the number, the regime and the rhythm.",
              do: (s) => soft(s, btn(s, "Add Tax Registration")) },
            { fr: "Dessous, «Filing Calendar» : les déclarations que la société doit, faites à partir de ces immatriculations.",
              en: "Below, Filing Calendar: the filings the company owes, made from these registrations.",
              do: async (s) => { const h = s.page.getByRole("heading", { name: "Filing Calendar" }).first(); await bring(s, h, "start"); await soft(s, h); } },
            { fr: "Pour chacune : ce qui est dû, la période, l'échéance, le responsable, et le statut.",
              en: "For each: what is owed, the period, the due date, who is responsible, and the status.",
              do: async (s) => { for (const n of ["Obligation", "Period", "Due", "Responsible", "Status"]) { await soft(s, s.page.getByRole("cell", { name: n, exact: true }).last()); await s.wait(0.25); } } },
            { fr: "Le calendrier se met à jour chaque nuit. «Generate Now» le fait tout de suite : ici, il est déjà à jour.",
              en: "The calendar updates each night. Generate Now does it at once: here, it is already up to date.",
              do: async (s) => { await s.click(btn(s, "Generate Now")); await s.wait(1.2); } },
            { fr: "La TVA de novembre est due aujourd'hui. Josiane appuie sur «Assign», et choisit Serge Ndzana.",
              en: "November's VAT is due today. Josiane presses Assign, and picks Serge Ndzana.",
              speech: "La T V A de novembre est due aujourd'hui. Josiane appuie sur «Assign», et choisit Serge Ndzana.",
              do: async (s) => {
                await s.click(btn(s, "Assign", filing(s, "Nov 2026")));
                await s.wait(0.8);
                const who = dialog(s, "Assign Filing").getByRole("combobox", { name: "Responsible" });
                await s.hover(who);
                await who.selectOption({ label: "Serge Ndzana" });
                await s.wait(0.4);
                await s.click(btn(s, "Assign", dialog(s, "Assign Filing")));
                await s.wait(1);
              } },
            { fr: "Une fois la déclaration déposée, «Mark Done». La ligne passe à «Done».",
              en: "Once the return is filed, Mark Done. The row becomes Done.",
              do: async (s) => { await s.click(btn(s, "Mark Done", filing(s, "Nov 2026"))); await s.wait(1.2); await soft(s, filing(s, "Nov 2026")); } },
            { fr: "Une déclaration qui n'est pas due se dispense, avec «Waive» et la raison.",
              en: "A filing that is not owed is waived, with Waive and the reason.",
              do: async (s) => {
                await s.click(btn(s, "Waive", filing(s, "Dec 2026")));
                await s.wait(0.8);
                await s.type(dialog(s, /^Waive VAT Return/).getByRole("textbox", { name: "Reason" }), "Filed with the group's return this month", { delay: 30 });
              } },
            { fr: "Elle appuie sur «Waive Filing». La ligne passe à «Waived», et la raison reste.",
              en: "She presses “Waive Filing”. The row becomes Waived, and the reason is kept.",
              do: async (s) => { await s.click(btn(s, "Waive Filing", dialog(s, /^Waive VAT Return/))); await s.wait(1.2); await soft(s, filing(s, "Dec 2026")); } },
          ],
        },
        {
          kind: "phone", as: "josiane", start: "/master/corporate-entities", env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Josiane Ekambi", subtitle: "Filing Calendar" },
          lines: [
            { fr: "Sur son téléphone, Josiane touche la société «SBX».",
              en: "On her phone, Josiane taps the SBX company.",
              do: async (s) => { await s.wait(1.2); await s.click(s.page.getByRole("button", { name: /^SBX · Smart Logistics Sandbox SARL/ })); await s.wait(1.2); } },
            { fr: "Elle ouvre l'onglet «Tax», et descend jusqu'au calendrier des déclarations.",
              en: "She opens the Tax tab, and goes down to the filing calendar.",
              do: async (s) => {
                await s.click(sectionTab(s, "Tax & Jurisdiction"));
                await s.wait(1);
                await bring(s, s.page.getByRole("heading", { name: "Filing Calendar" }).first(), "start");
                await s.wait(0.6);
              } },
            { fr: "Une carte par déclaration. Son bouton «Filing actions» offre «Mark Done», «Assign» et «Waive», d'où qu'elle soit.",
              en: "One card per filing. Its Filing actions button offers Mark Done, Assign and Waive, wherever she is.",
              do: async (s) => {
                const more = s.page.getByRole("listitem").filter({ hasText: "Nov 2026" }).getByRole("button", { name: "Filing actions" }).first();
                await bring(s, more);
                await s.click(more);
                await s.wait(0.8);
                await soft(s, menuItem(s, "Mark Done"));
                await s.wait(1.2);
                await s.key("Escape");
              } },
          ],
        },
      ],
    },

    {
      name: "L'en-tête et la banque",
      en: "Letterhead and bank",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/corporate-entities", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Letterhead» montre ce que les documents de la société impriment en haut et en bas de page.",
            en: "Letterhead shows what the company's documents print at the top and bottom of the page.",
            do: async (s) => { await s.wait(0.6); await s.click(sectionTab(s, "Letterhead")); await s.wait(1.4); } },
          { fr: "Tout vient de sa fiche : la raison sociale, la forme et le capital, le siège, le téléphone, l'email et le site.",
            en: "Everything comes from its record: the legal name, the legal form and capital, the registered office, the phone, the email and the website.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: /^Raison sociale/ }).first()); await s.wait(0.5); await soft(s, s.page.getByRole("button", { name: /^Adresse du siège/ }).first()); } },
          { fr: "Ses numéros fiscaux et commerciaux, et ses coordonnées bancaires, s'impriment au pied du document.",
            en: "Its tax and trade numbers, and its bank details, print at the foot of the document.",
            do: async (s) => { await soft(s, s.page.getByRole("button", { name: /^Identifiants fiscaux/ }).first()); await s.wait(0.5); await soft(s, s.page.getByRole("button", { name: /^Coordonnées bancaires/ }).first()); } },
          { fr: "Elle passe en «English» : les mêmes blocs, en anglais, pour les documents en anglais.",
            en: "She switches to English: the same blocks, in English, for documents in English.",
            do: async (s) => { await s.click(s.page.getByRole("radio", { name: "English" })); await s.wait(1.2); } },
          { fr: "On fait glisser un bloc pour le déplacer, on l'ouvre pour le modifier. «Save Wording and Brand» enregistre.",
            en: "Drag a block to move it, open it to edit it. “Save Wording and Brand” saves.",
            do: async (s) => { const save = btn(s, "Save Wording and Brand"); await bring(s, save); await soft(s, save); } },
          { fr: "Les coordonnées bancaires viennent de «Banking & Treasury».",
            en: "The bank details come from Banking & Treasury.",
            do: async (s) => { await s.click(sectionTab(s, "Banking & Treasury")); await s.wait(1.2); } },
          { fr: "Ici, en lecture seule, les comptes de la société. Le compte principal, «Primary», est celui qui s'imprime sur ses documents.",
            en: "Here, read only, the company's accounts. The primary account, Primary, is the one that prints on its documents.",
            do: (s) => soft(s, s.page.getByRole("cell", { name: /Afriland First Bank 521-1/ }).first()) },
          { fr: "Les comptes eux-mêmes se gèrent dans la trésorerie : «Open Treasury».",
            en: "The accounts themselves are managed in Treasury: Open Treasury.",
            do: (s) => soft(s, btn(s, "Open Treasury")) },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour vos sociétés.",
            en: "That wraps up your companies." },
          { fr: "Gardez leur fiche à jour : ce qu'elle contient s'imprime sur chaque facture et chaque document.",
            en: "Keep their record up to date: what it holds prints on every invoice and every document." },
          { fr: "Le calendrier des déclarations dit ce qui est dû, et qui s'en occupe.",
            en: "The filing calendar says what is owed, and who is on it." },
          { fr: "La première partie présente vos clients et vos fournisseurs.",
            en: "Part one covers your clients and your suppliers." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
