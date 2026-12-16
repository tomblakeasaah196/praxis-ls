"use strict";
/**
 * Praxis LS, Master Data part 3: votre argent (doc/manual/master-data-money.md: Treasury, Currencies and Tax).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * Master Data is three chats, three chapters and three videos' worth of groups (doc/HELP_CENTER.md §13); this is
 * group 2's. Serge Ndzana, the Finance Manager, keeps the company's money settings on the TEST company (code SBX)
 * that `ground.ensureMasterDataMoney` completes: the treasury list and an account's page, the New Account form,
 * Verify and Account Actions, a manual dollar rate set and released, and the Tax screen with its Add Tax Code
 * form. In LIVE, Patrick Etoundi, the CEO, approves the Verify Serge raised on the Société Générale account, which
 * is the approval chain the chapter describes (audit decision D2).
 *
 * Every shot starts from the same records: `fresh` puts the wallet, the dollar and the LIVE Verify back, and
 * brings the nightly exchange-rate feed up to the day of filming (§6.25).
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["serge", "patrick"].map(emailOf);
const fresh = () => ground.resetMasterDataMoneyTakes(() => {});

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const menuItem = (s, name) => s.page.getByRole("menuitem", { name, exact: true });
/** An account in the treasury list, by the start of its label. A row carries its Verified or Unverified pill,
 *  which is what tells it from the category chip of the same name ("MTN Mobile Money (1)"). */
const account = (s, label) => s.page.getByRole("button", { name: new RegExp(`^${label}.* (Unverified|Verified) `) }).first();
const sectionTab = (s, name) => s.page.getByRole("navigation", { name: "Treasury Sections" }).getByRole("button", { name, exact: true });
const familyTab = (s, name) => s.page.getByRole("navigation", { name: "Tax Families" }).getByRole("button", { name }).first();

module.exports = {
  id: "mdm1-treasury-currencies-tax",
  file: "Praxis-LS-11-Tresorerie-Devises-Taxes-FR-EN",
  meta: { title: "Praxis LS · Master Data, partie 3 : trésorerie, devises et taxes / Master Data, Part 3: Treasury, Currencies and Tax", artist: "JBS Praxis" },
  help: { title: { fr: "Master Data, partie 3 : trésorerie, devises et taxes", en: "Master Data, Part 3: Treasury, Currencies and Tax" }, series: "Master Data", part: 3, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 3",
    title: "Trésorerie, devises et taxes",
    subtitle: "Treasury, Currencies, Tax",
    english: "Your money settings: Treasury, Currencies and Tax",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 3",
    title: "Merci",
    subtitle: "Vos comptes, vos taux et vos taxes, au même endroit",
    english: "Thank you. Your accounts, your rates and your taxes, in one place",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and the company's money settings. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.ensureMasterDataParties(log);
    await ground.ensureMasterDataMoney(log);
    await ground.resetMasterDataMoneyTakes(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la troisième vidéo sur «Master Data» : l'argent de votre société.",
            en: "Welcome to the third video about Master Data: your company's money." },
          { fr: "«Treasury» tient vos comptes en banque, vos caisses et vos portefeuilles Mobile Money. «Currencies», vos devises et leurs taux. «Tax», vos taxes.",
            en: "Treasury holds your bank accounts, cash boxes and Mobile Money wallets. Currencies, your currencies and their rates. Tax, your taxes." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Serge Ndzana, le directeur financier. Les personnes et les données sont fictives.",
            en: "We follow Serge Ndzana, the Finance Manager. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "La trésorerie",
      en: "Treasury",
      shots: [
        {
          kind: "desktop", as: "serge", start: "/master/treasury-accounts", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Treasury» liste chaque compte de la société : la banque, la caisse, et le portefeuille MTN.",
              en: "Treasury lists every account the company has: the bank, the cash box, and the MTN wallet.",
              speech: "«Treasury» liste chaque compte de la société : la banque, la caisse, et le portefeuille M T N.",
              do: async (s) => { await s.wait(0.8); await soft(s, account(s, "Caisse siège Douala")); } },
            { fr: "En haut, une pastille par catégorie, avec son nombre de comptes. Elle filtre la liste.",
              en: "At the top, one chip per category, with how many accounts it holds. It filters the list.",
              do: async (s) => { await soft(s, btn(s, "Bank (1)")); await s.wait(0.4); await soft(s, btn(s, "MTN Mobile Money (1)")); } },
            { fr: "La recherche trouve un compte par son nom, sa banque, son IBAN ou son numéro Mobile Money.",
              en: "Search finds an account by its label, its bank, its IBAN or its Mobile Money number.",
              speech: "La recherche trouve un compte par son nom, sa banque, son I BAN ou son numéro Mobile Money.",
              do: (s) => soft(s, s.page.getByRole("searchbox", { name: "Search treasury accounts" })) },
            { fr: "«Primary» marque le compte que sa catégorie propose d'abord. «Verified» dit que ses coordonnées ont été vérifiées sur la lettre de la banque.",
              en: "Primary marks the account its category offers first. Verified says its details were checked against the bank's letter.",
              do: (s) => soft(s, account(s, "Afriland First Bank")) },
            { fr: "À droite, la page du compte. Afriland, le compte principal, a son propre compte en comptabilité : cinq deux un un.",
              en: "On the right, the account's page. Afriland, the primary account, has its own account in the books: 5211.",
              do: (s) => soft(s, s.page.getByRole("heading", { name: "Afriland First Bank 521-1", level: 2 })) },
            { fr: "Les chiffres viennent de ces écritures : le solde, les débits et les crédits, le mois et l'année.",
              en: "The figures come from those entries: the balance, the debits and credits, the month and the year.",
              do: async (s) => { await soft(s, s.page.getByText("Balance", { exact: true }).first()); await s.wait(0.5); await soft(s, btn(s, "Open Net This Month")); } },
            { fr: "Chaque chiffre s'ouvre sur les lignes qui le font.",
              en: "Each figure opens the lines behind it." },
            { fr: "«Statement» donne les dernières écritures passées sur le compte.",
              en: "Statement gives the latest entries posted to the account.",
              do: async (s) => { await s.click(sectionTab(s, "Statement")); await s.wait(1); } },
            { fr: "«Signatories» : qui peut signer, avec sa règle et sa limite. Serge signe à deux, jusqu'à cinq millions.",
              en: "Signatories: who may sign, with their rule and their limit. Serge signs jointly, up to five million.",
              do: async (s) => { await s.click(sectionTab(s, "Signatories")); await s.wait(1); await soft(s, s.page.getByRole("row", { name: /^Serge Ndzana/ })); } },
            { fr: "«Add Signatory» en ajoute un. «Authorisation Letter» prépare la lettre pour la banque, avec les signataires actifs.",
              en: "Add Signatory adds one. Authorisation Letter prepares the letter for the bank, listing the active signatories.",
              do: async (s) => { await soft(s, btn(s, "Add Signatory")); await s.wait(0.5); await soft(s, btn(s, "Authorisation Letter")); } },
            { fr: "«Documents» garde les papiers de la banque : le RIB, la lettre de confirmation du compte.",
              en: "Documents keeps the bank's papers: the RIB, the account confirmation letter.",
              speech: "«Documents» garde les papiers de la banque : le R I B, la lettre de confirmation du compte.",
              do: async (s) => { await s.click(sectionTab(s, "Documents")); await s.wait(1.2); } },
            { fr: "«Verify» sur une ligne, une fois le scan comparé à l'original.",
              en: "Verify on a row, once the scan has been checked against the original.",
              do: (s) => soft(s, s.page.getByRole("row", { name: /Lettre de confirmation/ }).getByRole("button", { name: "Verify", exact: true })) },
          ],
        },
        {
          kind: "phone", as: "serge", start: "/master/treasury-accounts", env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Serge Ndzana", subtitle: "Treasury" },
          lines: [
            { fr: "Sur son téléphone, la liste prend tout l'écran. Serge touche Afriland.",
              en: "On his phone, the list fills the screen. Serge taps Afriland.",
              do: async (s) => { await s.wait(1.2); await s.click(account(s, "Afriland First Bank")); await s.wait(1.2); } },
            { fr: "La page du compte s'ouvre, avec ses chiffres, deux par ligne.",
              en: "The account's page opens, with its figures, two to a row.",
              do: (s) => s.wait(1) },
            { fr: "Il descend jusqu'à ses onglets, puis revient à la liste.",
              en: "He goes down to its tabs, then back to the list.",
              do: async (s) => {
                await bring(s, sectionTab(s, "Overview"), "start");
                await s.wait(1.4);
                await s.click(s.page.getByRole("button", { name: "Close" }).first());
                await s.wait(0.6);
              } },
          ],
        },
      ],
    },

    {
      name: "Ajouter un compte",
      en: "Adding an account",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/treasury-accounts", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«New Account» ouvre le formulaire.",
            en: "New Account opens the form.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "New Account")); await s.wait(0.8); } },
          { fr: "La société, la catégorie, le nom et la devise sont demandés.",
            en: "The company, the category, the label and the currency are needed.",
            do: async (s) => { const d = dialog(s, "New Treasury Account"); await soft(s, d.getByRole("combobox", { name: "Category" })); } },
          { fr: "La catégorie décide de ce que le formulaire demande. Pour «Orange Money», il demande le réseau et le numéro.",
            en: "The category decides what the form asks for. For Orange Money, it asks for the network and the number.",
            do: async (s) => {
              const select = dialog(s, "New Treasury Account").getByRole("combobox", { name: "Category" });
              await s.hover(select);
              await select.selectOption({ label: "Orange Money" });
              await s.settle(600);
              await soft(s, dialog(s, "New Treasury Account").getByText("MoMo Number").first());
            } },
          { fr: "Elle ne se change plus ensuite : c'est elle qui place le compte dans la comptabilité.",
            en: "It cannot change later: it is what places the account in the books." },
          { fr: "Tant qu'il manque quelque chose, «Create Account» reste grisé, et le formulaire dit quoi.",
            en: "While something is missing, “Create Account” stays greyed out, and the form says what.",
            do: async (s) => { const d = dialog(s, "New Treasury Account"); await soft(s, d.getByText(/^Fill in /).first()); await s.wait(0.6); await soft(s, btn(s, "Create Account", d)); } },
          { fr: "Une fois créé, le compte a son propre compte en comptabilité, sous la bonne rubrique. Serge annule.",
            en: "Once created, the account has its own account in the books, under the right heading. Serge cancels.",
            do: async (s) => { await s.click(btn(s, "Cancel", dialog(s, "New Treasury Account"))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Vérifier et les actions",
      en: "Verify and the actions",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/treasury-accounts", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Le portefeuille MTN n'est pas encore vérifié. «Readiness» dit ce qui manque.",
            en: "The MTN wallet is not verified yet. Readiness says what is missing.",
            speech: "Le portefeuille M T N n'est pas encore vérifié. «Readiness» dit ce qui manque.",
            do: async (s) => { await s.wait(0.6); await s.click(account(s, "MTN Mobile Money")); await s.wait(1.2); await soft(s, s.page.getByText("Verified against the bank letter").first()); } },
          { fr: "Serge compare le numéro avec le contrat de l'opérateur, puis appuie sur «Verify».",
            en: "Serge checks the number against the operator's contract, then presses Verify.",
            do: async (s) => { await soft(s, s.page.getByText("+237 677 41 20 58").first()); await s.wait(0.5); await s.click(btn(s, "Verify")); await s.wait(0.8); } },
          { fr: "Il confirme avec «Verify Account». En «TEST», c'est immédiat : le compte passe à «Verified».",
            en: "He confirms with “Verify Account”. In TEST, it is immediate: the account becomes Verified.",
            do: async (s) => { await s.click(btn(s, "Verify Account", dialog(s, "Verify this account?"))); await s.wait(1.4); } },
          { fr: "Le reste est dans le menu «Account Actions». Il n'offre que ce qui s'applique à ce compte maintenant.",
            en: "The rest is in the Account Actions menu. It offers only what applies to this account now.",
            do: async (s) => { await s.click(btn(s, "Account Actions")); await s.wait(0.8); } },
          { fr: "«Set as Primary» en fait le compte proposé d'abord. «Mark Unverified» retire la vérification. «Deactivate» le retire des listes.",
            en: "Set as Primary makes it the account offered first. Mark Unverified withdraws the check. Deactivate takes it out of the lists.",
            do: async (s) => { for (const n of ["Set as Primary", "Mark Unverified", "Deactivate"]) { await soft(s, menuItem(s, n)); await s.wait(0.5); } await s.key("Escape"); } },
          { fr: "Un compte principal nomme d'abord celui qui le remplace. Serge ouvre «Deactivate» sur Afriland.",
            en: "A primary account names its successor first. Serge opens Deactivate on Afriland.",
            do: async (s) => {
              await s.click(account(s, "Afriland First Bank"));
              await s.wait(1);
              await s.click(btn(s, "Account Actions"));
              await s.wait(0.6);
              await s.click(menuItem(s, "Deactivate"));
              await s.wait(0.8);
            } },
          { fr: "«New Primary Account» : le compte de la même catégorie qui prend la suite, ou aucun. Son historique reste.",
            en: "New Primary Account: the account of the same category that takes over, or none. Its history stays.",
            do: (s) => soft(s, dialog(s, "Deactivate the Primary Account").getByRole("combobox", { name: "New Primary Account" })) },
          { fr: "Il appuie sur «Keep It Active».",
            en: "He presses “Keep It Active”.",
            do: async (s) => { await s.click(btn(s, "Keep It Active", dialog(s, "Deactivate the Primary Account"))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Une vérification en LIVE",
      en: "A Verify in LIVE",
      shots: [{
        kind: "desktop", as: "patrick", start: "/master/treasury-accounts", ground: fresh,
        lines: [
          { fr: "En «LIVE», «Verify», «Set as Primary» et «Deactivate» attendent l'approbateur de la société. Une nouvelle banque ou un nouveau numéro de compte aussi.",
            en: "In LIVE, Verify, Set as Primary and Deactivate wait for the company's approver. So does a new bank or a new account number.",
            do: (s) => s.wait(1.2) },
          { fr: "Serge a demandé à vérifier le compte Société Générale. Patrick Etoundi, le directeur général, l'ouvre.",
            en: "Serge asked to verify the Société Générale account. Patrick Etoundi, the Managing Director, opens it.",
            do: async (s) => { await s.click(account(s, "Société Générale")); await s.wait(1.2); } },
          { fr: "En haut, «Changes Waiting for Approval» : quoi, qui l'a demandé, et qui décide.",
            en: "At the top, Changes Waiting for Approval: what, who raised it, and who decides.",
            do: async (s) => { const r = s.page.getByRole("region", { name: /Changes Waiting for Approval/ }); await soft(s, r); await s.wait(0.5); await soft(s, r.getByText(/^Raised by/).first()); } },
          { fr: "Tant qu'elle attend, «Verify» n'est plus proposé.",
            en: "While it waits, Verify is not offered again." },
          { fr: "Il appuie sur «Approve». Le compte passe à «Verified», et Serge est prévenu.",
            en: "He presses Approve. The account becomes Verified, and Serge is told.",
            do: async (s) => { await s.click(btn(s, "Approve")); await s.wait(1.4); await soft(s, s.page.getByRole("heading", { name: "Société Générale Cameroun 521-1", level: 2 })); } },
          { fr: "«Reject» demande la raison. Qui approuve se règle dans «Approval Chains», et personne n'approuve sa propre demande.",
            en: "Reject asks for the reason. Who approves is set in Approval Chains, and nobody approves their own change." },
        ],
      }],
    },

    {
      name: "Les devises",
      en: "Currencies",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/currencies?open=USD", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Currencies» liste les devises de la société. Le franc CFA est la devise de base : toute la comptabilité est tenue en francs.",
            en: "Currencies lists the company's currencies. The CFA franc is the base currency: the books are all kept in francs.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: /^XAF/ }).first()); } },
          { fr: "L'euro est marqué «Fixed» : sa parité est fixée par traité, et ne se synchronise jamais.",
            en: "The euro is marked Fixed: its parity is set by treaty, and is never synced.",
            do: (s) => soft(s, s.page.getByRole("button", { name: /^EUR/ }).first()) },
          { fr: "Chaque nuit, les taux du jour arrivent du fournisseur. La ligne du haut dit la dernière synchronisation, et «Sync Now» la refait tout de suite.",
            en: "Each night, the day's rates come in from the provider. The top line gives the last sync, and Sync Now runs it at once.",
            do: async (s) => { await soft(s, s.page.getByText(/^Last synced/).first()); await s.wait(0.5); await soft(s, btn(s, "Sync Now")); } },
          { fr: "Serge est sur le dollar. Plus bas, «Rate in Force» : le taux qu'un document daté d'aujourd'hui utilise.",
            en: "Serge is on the dollar. Further down, Rate in Force: the rate a document dated today uses.",
            do: async (s) => { const t = s.page.getByText("Rate in Force", { exact: true }).first(); await bring(s, t, "start"); await soft(s, t); } },
          { fr: "Et dessous, l'historique, jour par jour, avec sa source.",
            en: "And below, the history, day by day, with its source.",
            do: (s) => soft(s, s.page.getByRole("row").filter({ hasText: "exchangerate-api" }).first()) },
          { fr: "Sa banque lui donne six cent quinze francs pour un dollar. Il appuie sur «Set Rate».",
            en: "His bank gives him six hundred and fifteen francs to the dollar. He presses Set Rate.",
            do: async (s) => { await s.click(btn(s, "Set Rate")); await s.wait(0.8); } },
          { fr: "Il saisit le taux comme la banque le donne, et la date.",
            en: "He enters the rate as the bank quotes it, and the date.",
            do: async (s) => { await s.type(dialog(s, "Set FX Rate").getByRole("spinbutton", { name: "Rate" }), "615", { delay: 120 }); await s.wait(0.4); await soft(s, dialog(s, "Set FX Rate").getByRole("textbox", { name: "As Of" })); } },
          { fr: "Il appuie sur «Save Rate». «Manual Rate Stands» : la synchronisation de la nuit ne l'écrase pas.",
            en: "He presses “Save Rate”. Manual Rate Stands: the nightly sync does not overwrite it.",
            do: async (s) => {
              await s.click(btn(s, "Save Rate", dialog(s, "Set FX Rate")));
              await s.wait(1.2);
              // The page reloads the currency and is back at its top: down again to the rate.
              const stands = s.page.getByText("Manual Rate Stands").first();
              await bring(s, s.page.getByText("Rate in Force", { exact: true }).first(), "start");
              await soft(s, stands);
            } },
          { fr: "«Follow the Feed Again» libère son taux, après confirmation. La prochaine synchronisation reprend la main.",
            en: "Follow the Feed Again releases his rate, once confirmed. The next sync takes over again.",
            do: async (s) => {
              await s.click(btn(s, "Follow the Feed Again"));
              await s.wait(0.8);
              await s.click(btn(s, "Follow the Feed Again", s.page.getByRole("dialog").last()));
              await s.wait(1.2);
            } },
          { fr: "Un document garde toujours le dernier taux à sa propre date. «Add Currency» ajoute une devise depuis la liste mondiale.",
            en: "A document always uses the latest rate on or before its own date. Add Currency adds a currency from the world list.",
            do: (s) => soft(s, btn(s, "Add Currency")) },
        ],
      }],
    },

    {
      name: "La fiscalité",
      en: "Tax",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/tax-jurisdictions", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Tax» tient vos juridictions fiscales, en général une par pays. Ici, le Cameroun.",
            en: "Tax holds your tax jurisdictions, usually one per country. Here, Cameroon.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("heading", { name: "Cameroun", level: 3 })); } },
          { fr: "Ses codes sont rangés par famille : la TVA, les retenues, l'impôt sur les sociétés, la paie et les autres taxes.",
            en: "Its codes are grouped in families: VAT, withholding, corporate tax, payroll and other taxes.",
            speech: "Ses codes sont rangés par famille : la T V A, les retenues, l'impôt sur les sociétés, la paie et les autres taxes.",
            do: async (s) => { await soft(s, familyTab(s, "VAT (TVA)")); await s.wait(0.4); await soft(s, familyTab(s, "Payroll & Social")); } },
          { fr: "Pour chacun : son taux en vigueur, ce sur quoi il porte, et les deux comptes où il s'écrit.",
            en: "For each: its current rate, what it applies to, and the two accounts it posts to.",
            do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Posts (Debit → Credit)" })) },
          { fr: "Chaque facture, chaque achat et chaque bulletin de paie passe sa taxe avec l'un de ces codes.",
            en: "Every invoice, purchase and payslip posts its tax with one of these codes." },
          { fr: "Un taux ne s'écrase jamais. Pour une nouvelle loi de finances, «Amend Rate» crée une nouvelle version, à partir du jour où elle s'applique.",
            en: "A rate is never typed over. For a new Finance Law, Amend Rate makes a new version, from the day it applies.",
            do: async (s) => { await s.click(familyTab(s, "VAT (TVA)")); await s.wait(1); await soft(s, s.page.getByRole("button", { name: /Amend Rate/ }).first()); } },
          { fr: "Pour une taxe nouvelle, «Add Code».",
            en: "For a new tax, Add Code.",
            do: async (s) => { await s.click(btn(s, "Add Code")); await s.wait(0.8); } },
          { fr: "Le code, la famille, le taux, puis ce sur quoi il porte, choisi dans une liste.",
            en: "The code, the family, the rate, then what it applies to, chosen from a list.",
            do: (s) => soft(s, dialog(s, "Add Tax Code").getByRole("combobox", { name: "Applies To" })) },
          { fr: "Les deux comptes, au débit et au crédit, sont tous deux demandés : un code d'un seul côté ne passe nulle part.",
            en: "Both accounts, debit and credit, are needed: a code mapped on one side only posts nowhere.",
            do: async (s) => { const d = dialog(s, "Add Tax Code"); await soft(s, btn(s, "Debit Account", d)); await s.wait(0.4); await soft(s, btn(s, "Credit Account", d)); } },
          { fr: "Serge annule. Le guide sur les nouvelles lois de finances explique le reste.",
            en: "Serge cancels. The guide on new Finance Laws explains the rest.",
            do: async (s) => { await s.click(btn(s, "Cancel", dialog(s, "Add Tax Code"))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour l'argent de votre société.",
            en: "That wraps up your company's money." },
          { fr: "Chaque compte de trésorerie a son compte en comptabilité, et ses changements qui comptent attendent un approbateur.",
            en: "Each treasury account has its account in the books, and the changes that matter on it wait for an approver." },
          { fr: "Un taux saisi à la main tient jusqu'à ce qu'on le libère, et un taux de taxe ne s'écrase jamais.",
            en: "A rate set by hand stands until it is released, and a tax rate is never typed over." },
          { fr: "Les deux premières parties présentent vos clients, vos fournisseurs et vos sociétés.",
            en: "Parts one and two cover your clients, your suppliers and your companies." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
