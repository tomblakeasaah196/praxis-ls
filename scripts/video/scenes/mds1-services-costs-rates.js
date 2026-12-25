"use strict";
/**
 * Praxis LS, Master Data part 4: vos services, coûts et tarifs (doc/manual/master-data-services.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape follows the chapter, decided with JBS Praxis (15/12/2026): Service Types and a service's page;
 * its milestone chain, which belongs to Operations (Brice Mbarga); the lines and the money around a service;
 * the Financial Dictionary, its codes and its posting rules (Serge Ndzana, Finance); and Expense Rates, where
 * a rate is set for later and withdrawn again (decision D1). Josiane Ekambi keeps the services.
 *
 * The rates are the ones `ground.ensureMasterDataServices` sets on Ocean Freight: CMA CGM's 20' in
 * force, and Maersk's set for later. A take that saves a CMA CGM rate for later is withdrawn again by
 * `ground.resetMasterDataServicesTakes`, so every take starts from the same grid.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["josiane", "brice", "serge"].map(emailOf);
const fresh = () => ground.resetMasterDataServicesTakes(() => {});
/** The grid as the take before left it: CMA CGM's 20' raised from 1 February. */
const withLater = () => ground.resetMasterDataServicesTakes(() => {}, { later: { rate: 1600000, from: "2027-02-01" } });

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const radio = (s, name) => s.page.getByRole("radio", { name, exact: true }).first();
const search = (s, placeholder) => s.page.locator(`input[placeholder^="${placeholder}"]`).first();
/** A rate cell of the grid, by its carrier and container type ("CMA CGM, 20'"). */
const cell = (s, where) => s.page.getByRole("button", { name: new RegExp(`^${where.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: `) }).first();

/** Find a service the way a person would: type its name in the search box. */
async function findService(s, words = "sea freight import") {
  await s.wait(0.6);
  await s.type(search(s, "Search service"), words, { delay: 45 });
  await s.wait(1.4);
}

/** Find a dictionary line on Expense Rates, then open the sea carriers' grid. */
async function seaGrid(s) {
  await s.wait(0.6);
  await s.type(search(s, "Code or name"), "ocean freight", { delay: 45 });
  await s.wait(1.4);
  await s.click(btn(s, "Sea Carriers"));
  await s.wait(1);
}

module.exports = {
  id: "mds1-services-costs-rates",
  file: "Praxis-LS-12-Services-Couts-Tarifs-FR-EN",
  meta: { title: "Praxis LS · Master Data, partie 4 : vos services, coûts et tarifs / Master Data, Part 4: Your Services, Costs and Rates", artist: "JBS Praxis" },
  help: { title: { fr: "Données de base, partie 4 : vos services, coûts et tarifs", en: "Master Data, Part 4: Your Services, Costs and Rates" }, series: "Master Data", part: 4, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 4",
    title: "Vos services, coûts et tarifs",
    subtitle: "Service Types · Financial Dictionary · Expense Rates",
    english: "Your services, costs and rates",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 4",
    title: "Merci",
    subtitle: "Ce que vous vendez, ce que cela coûte, et à quel prix",
    english: "Thank you. What you sell, what it costs, and at what rate",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and the sample rates of Ocean Freight. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.ensureMasterDataServices(log);
    await ground.resetMasterDataServicesTakes(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans cette vidéo sur «Master Data» : ce que vous vendez, ce que cela vous coûte, et à quel tarif.",
            en: "Welcome to this video about Master Data: what you sell, what it costs you, and at what rate." },
          { fr: "Trois écrans : «Service Types», «Financial Dictionary» et «Expense Rates». Les dossiers, les cotations, les fiches de coût et les factures en partent.",
            en: "Three screens: Service Types, Financial Dictionary and Expense Rates. Files, quotations, costing sheets and invoices start from them." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Josiane Ekambi, l'administratrice, Brice Mbarga, aux opérations, et Serge Ndzana, aux finances. Les personnes et les données sont fictives.",
            en: "We follow Josiane Ekambi, the administrator, Brice Mbarga, in operations, and Serge Ndzana, in finance. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Vos types de service",
      en: "Your service types",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/service-types", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Service Types» liste les services que vous vendez, avec la page du service choisi à côté.",
            en: "Service Types lists the services you sell, with the selected service's page beside it.",
            do: async (s) => { await s.wait(1); await soft(s, btn(s, "New Service Type")); } },
          { fr: "Josiane cherche le fret maritime à l'import. La page passe au premier service trouvé.",
            en: "Josiane searches for sea freight import. The page moves to the first service found.",
            do: (s) => findService(s) },
          { fr: "À côté du nom : actif ou archivé, «System» pour un service livré avec le produit, et son territoire.",
            en: "Beside the name: active or archived, System for a service that shipped with the product, and its territory.",
            do: (s) => soft(s, s.page.getByText("International Import", { exact: true }).first()) },
          { fr: "La ligne de préparation dit ce que le service a déjà : une chaîne de jalons, des lignes du dictionnaire, un premier dossier, une première facture. Ici, «Ready».",
            en: "The readiness line says what the service already has: a milestone chain, dictionary lines, a first file, a first invoice. Here, Ready.",
            do: (s) => soft(s, s.page.getByText("Ready", { exact: true }).first()) },
          { fr: "Les chiffres en dessous ouvrent chacun l'onglet qui les explique : ses dossiers, sa chaîne, ses lignes, ce qu'il a facturé.",
            en: "Each figure under it opens the tab that explains it: its files, its chain, its lines, what it has billed." },
          { fr: "«New Service Type» en ajoute un. Sa clé, en capitales, ne change plus ensuite.",
            en: "New Service Type adds one. Its key, in capitals, cannot change later.",
            do: (s) => soft(s, btn(s, "New Service Type")) },
          { fr: "«Edit» change ses noms et ses réglages. Un service «System» se renomme, mais ne s'archive pas.",
            en: "Edit changes its names and settings. A System service can be renamed, but not archived.",
            do: (s) => soft(s, btn(s, "Edit")) },
        ],
      }],
    },

    {
      name: "La chaîne de jalons",
      en: "The milestone chain",
      shots: [{
        kind: "desktop", as: "brice", start: "/master/service-types", env: "sandbox", ground: fresh,
        lines: [
          { fr: "La chaîne de jalons appartient aux opérations. Brice ouvre le même service, onglet «Milestones».",
            en: "The milestone chain belongs to operations. Brice opens the same service, on the Milestones tab.",
            do: async (s) => { await findService(s); await s.click(btn(s, "Milestones")); await s.wait(1.2); } },
          { fr: "Chaque étape : son code, ses noms, son poids dans l'avancement du dossier, son responsable, et son délai.",
            en: "Each stage: its code, its names, its weight in the file's progress, its owner, and when it is due.",
            do: async (s) => { const stage = s.page.getByText("PRE_ALERT", { exact: true }).first(); await bring(s, stage, "start"); await s.wait(0.4); await soft(s, stage); } },
          { fr: "Il appuie sur «Publish New Version». L'éditeur s'ouvre sur la chaîne en vigueur.",
            en: "He presses “Publish New Version”. The editor opens on the live chain.",
            do: async (s) => { await s.click(btn(s, "Publish New Version")); await s.wait(1.4); } },
          { fr: "On y change les noms, les poids, le responsable, l'ordre avec les flèches, ou on retire une étape. Une chaîne a de trois à quinze étapes.",
            en: "You change the names, the weights, the owner, the order with the arrows, or remove a stage. A chain has three to fifteen stages.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Remove PRE_ALERT" }).first()) },
          { fr: "«Milestone Owners…» tient la liste des responsables possibles, comme la douane ou la compagnie maritime.",
            en: "Milestone Owners… keeps the list of possible owners, such as customs or the shipping line.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Milestone Owners…" }).first()) },
          { fr: "Les dossiers déjà ouverts gardent leurs étapes : la nouvelle version vaut pour le dossier suivant. Brice referme sans publier.",
            en: "Files already open keep their stages: the new version applies to the next file. Brice closes without publishing.",
            do: async (s) => { await s.key("Escape"); await s.wait(1); } },
        ],
      }],
    },

    {
      name: "Les lignes et l'argent d'un service",
      en: "A service's lines and money",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/service-types", env: "sandbox", ground: fresh,
        lines: [
          { fr: "L'onglet «Dictionary» liste les lignes avec lesquelles ce service se vend. Une cotation ou une fiche de coût les propose en premier.",
            en: "The Dictionary tab lists the lines this service is sold with. A quotation or a costing sheet offers them first.",
            do: async (s) => { await findService(s); await s.click(btn(s, "Dictionary")); await s.wait(1.2); } },
          { fr: "«Core» est coché pour une ligne que chaque cotation porte. Un code ouvre la ligne dans le dictionnaire.",
            en: "Core is ticked for a line every quotation carries. A code opens the line in the dictionary.",
            do: async (s) => { const code = s.page.getByRole("button", { name: "#D028", exact: true }).first(); await bring(s, code); await soft(s, code); } },
          { fr: "«Remove» retire une ligne de ce service seulement : elle reste dans le dictionnaire.",
            en: "Remove takes a line off this service only: it stays in the dictionary.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Remove #D028 from SEA_FREIGHT_IMPORT" }).first()) },
          { fr: "L'onglet «Commercial» rassemble l'argent autour du service : le coté, le taux de réussite, le coût, le facturé et la marge.",
            en: "The Commercial tab gathers the money around the service: what was quoted, the win rate, the cost, what was billed and the margin.",
            do: async (s) => { await s.click(btn(s, "Commercial")); await s.wait(1.4); } },
          { fr: "En dessous, «Sell», «Bill» et «Spend» listent les documents de ses dossiers, chacun ouvrant son propre écran.",
            en: "Under it, Sell, Bill and Spend list the documents of its files, each opening its own screen.",
            do: async (s) => { const spend = btn(s, "Spend"); await bring(s, spend); await soft(s, btn(s, "Sell")); await s.wait(0.4); await soft(s, spend); } },
          { fr: "Et «Files» liste ses derniers dossiers d'opérations.",
            en: "And Files lists its most recent operations files.",
            do: async (s) => { const files = btn(s, "Files"); await bring(s, files, "start"); await s.click(files); await s.wait(1.4); } },
        ],
      }],
    },

    {
      name: "Le dictionnaire financier",
      en: "The financial dictionary",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/financial-dictionary", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Le «Financial Dictionary» liste chaque frais et chaque coût que vous traitez. Chaque ligne de cotation, de fiche de coût, de bon de commande et de facture en vient.",
            en: "The Financial Dictionary lists every charge and cost you deal in. Every quotation, costing sheet, purchase order and invoice line comes from it.",
            do: async (s) => { await s.wait(1); await soft(s, radio(s, "All")); } },
          { fr: "Le code dit le sens : «R» pour un revenu, «E» pour une charge, «D» pour un débours payé pour le client, «A» pour un actif comme une caution.",
            en: "The code says the direction: R for revenue, E for an expense, D for a disbursement paid for the client, A for an asset such as a deposit.",
            do: async (s) => { for (const n of ["Revenue", "Expense", "Disbursement", "Asset"]) { await soft(s, radio(s, n)); await s.wait(0.3); } } },
          { fr: "Serge cherche les frais bancaires. La recherche lit toutes les lignes, pas seulement celles affichées.",
            en: "Serge searches for bank charges. The search reads every line, not only those shown.",
            do: async (s) => { await s.type(search(s, "Search code or name"), "bank charges", { delay: 45 }); await s.wait(1.6); } },
          { fr: "C'est une charge propre à la société : elle n'est pas refacturée, donc «Billable» est à non.",
            en: "It is the company's own cost: it is not re-billed, so Billable is No.",
            do: (s) => soft(s, s.page.getByText("Billable", { exact: true }).first()) },
          { fr: "L'onglet «OHADA Posting» dit sur quels comptes elle se passe, selon le contexte : vente, achat ou débours.",
            en: "The OHADA Posting tab says which accounts it posts to, by context: sale, purchase or disbursement.",
            do: async (s) => { await s.click(btn(s, "OHADA Posting")); await s.wait(1.4); } },
          { fr: "«New Item» ouvre le formulaire en trois étapes. Le sens d'abord : le code le suit.",
            en: "New Item opens the three-step form. The direction first: the code follows it.",
            do: async (s) => { await s.click(btn(s, "New Item")); await s.wait(1.4); await soft(s, s.page.getByRole("radio", { name: "Revenue" }).first()); } },
          { fr: "Puis le nom en français, tel que la facture l'imprime, et son champ d'application.",
            en: "Then the French name, as the invoice prints it, and where it applies.",
            do: (s) => soft(s, s.page.getByRole("textbox", { name: /^Name \(FR\)/ }).first()) },
          { fr: "«+ Rule» ajoute une règle de passation. Une ligne refacturable doit avoir une règle de vente, sinon aucune facture ne peut la porter.",
            en: "+ Rule adds a posting rule. A billable line needs a Sale rule, or no invoice can carry it.",
            do: async (s) => { const rule = btn(s, "+ Rule"); await bring(s, rule); await soft(s, rule); } },
          { fr: "Serge referme sans enregistrer.",
            en: "Serge closes without saving.",
            do: async (s) => { await s.key("Escape"); await s.wait(1); } },
        ],
      }],
    },

    {
      name: "Les tarifs",
      en: "Expense rates",
      shots: [
        {
          kind: "desktop", as: "serge", start: "/master/expense-rates", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Expense Rates» tient ce que chaque ligne vous coûte, par transporteur et par type de conteneur. La fiche de coût le lit.",
              en: "Expense Rates holds what each line costs you, by carrier and container type. The costing sheet reads it.",
              do: (s) => s.wait(1) },
            { fr: "Serge cherche le fret maritime, et ouvre «Sea Carriers» : une ligne par compagnie, une colonne par type de conteneur.",
              en: "Serge searches for ocean freight, and opens Sea Carriers: a row per shipping line, a column per container type.",
              do: (s) => seaGrid(s) },
            { fr: "Une case donne le tarif en vigueur. Chez Maersk, un tarif est déjà prévu pour plus tard : il s'affiche en dessous.",
              en: "A cell gives the rate in force. At Maersk, a rate is already set for later: it shows underneath.",
              do: (s) => soft(s, cell(s, "Maersk, 20'")) },
            { fr: "CMA CGM augmente le vingt pieds au premier février. Serge touche la case.",
              en: "CMA CGM is raising the twenty-foot rate on the first of February. Serge clicks the cell.",
              do: async (s) => { await s.click(cell(s, "CMA CGM, 20'")); await s.wait(1.2); } },
            { fr: "La fenêtre montre le tarif en cours. Il tape le nouveau tarif : un million six cent mille.",
              en: "The window shows the current rate. He types the new rate: one million six hundred thousand.",
              do: async (s) => { await s.type(dialog(s, /^Set Rate/).locator('input[type="number"]').first(), "1600000", { delay: 90 }); } },
            { fr: "Dans «Effective From», le premier février. En dessous, la fenêtre dit que le tarif en cours se ferme la veille.",
              en: "In Effective From, the first of February. Under it, the window says the current rate closes the day before.",
              do: async (s) => {
                const day = dialog(s, /^Set Rate/).locator('input[placeholder="dd/mm/yyyy"]').first();
                await s.click(day);
                await s.key("Control+A");
                await s.type(day, "01/02/2027", { delay: 90 });
                await s.key("Tab");
                await s.wait(0.8);
                await soft(s, s.page.getByText(/^The current rate closes on/).first());
              } },
            { fr: "Il appuie sur «Save Rate». La case garde le tarif en vigueur, et montre le nouveau en dessous.",
              en: "He presses “Save Rate”. The cell keeps the rate in force, and shows the new one underneath.",
              do: async (s) => { await s.click(btn(s, "Save Rate")); await s.wait(1.6); await soft(s, cell(s, "CMA CGM, 20'")); } },
            { fr: "Un tarif qui a commencé ne se modifie jamais : un nouveau le ferme. Le même jour, enregistrer à nouveau le remplace, pour corriger une faute de frappe.",
              en: "A rate that has started is never edited: a new one closes it. On the same day, saving again replaces it, to correct a typo." },
          ],
        },
        {
          kind: "desktop", as: "serge", start: "/master/expense-rates", env: "sandbox", ground: withLater,
          lines: [
            { fr: "La compagnie revient sur sa hausse. Serge rouvre la case : la fenêtre montre aussi le tarif prévu, «Next Rate».",
              en: "The shipping line goes back on its increase. Serge reopens the cell: the window also shows the rate set for later, Next Rate.",
              do: async (s) => { await seaGrid(s); await s.click(cell(s, "CMA CGM, 20'")); await s.wait(1.2); await soft(s, btn(s, "Withdraw Rate")); } },
            { fr: "Il appuie sur «Withdraw Rate». Praxis demande d'abord, et dit que le tarif en cours reste en vigueur.",
              en: "He presses “Withdraw Rate”. Praxis asks first, and says the current rate stays in force.",
              do: async (s) => { await s.click(btn(s, "Withdraw Rate")); await s.wait(1.2); } },
            { fr: "Il confirme. Seul un tarif prévu pour plus tard se retire.",
              en: "He confirms. Only a rate set for later can be withdrawn.",
              do: async (s) => { await s.click(btn(s, "Withdraw Rate", dialog(s, /^Withdraw the rate from/))); await s.wait(1.6); await s.key("Escape"); await s.wait(0.8); await soft(s, cell(s, "CMA CGM, 20'")); } },
            { fr: "«Apply One Rate to All» pose un même tarif chez plusieurs compagnies d'un coup.",
              en: "Apply One Rate to All sets one rate for several shipping lines at once.",
              do: (s) => soft(s, btn(s, "Apply One Rate to All")) },
            { fr: "«Rate History» ouvre l'historique de la ligne, compagnie par compagnie.",
              en: "Rate History opens the line's history, shipping line by shipping line.",
              do: (s) => soft(s, s.page.getByRole("link", { name: "Rate History" }).first()) },
            { fr: "La roue dentée, «Carriers & Authorities», tient les transporteurs et les autorités. Une compagnie désactivée n'est plus utilisée par les nouvelles fiches de coût.",
              en: "The gear, Carriers & Authorities, holds the carriers and authorities. A deactivated shipping line is no longer used by new costing sheets.",
              do: (s) => soft(s, btn(s, "Carriers & Authorities")) },
          ],
        },
        {
          kind: "phone", as: "serge", start: "/master/financial-dictionary", env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Serge Ndzana", subtitle: "Financial Dictionary" },
          lines: [
            { fr: "Sur son téléphone, la liste occupe l'écran. Serge cherche le fret maritime.",
              en: "On his phone, the list fills the screen. Serge searches for ocean freight.",
              do: async (s) => { await s.wait(1.2); await s.type(search(s, "Search code or name"), "ocean freight", { delay: 60 }); await s.wait(1.6); } },
            { fr: "Il touche la ligne : sa page s'ouvre, avec ses noms, son sens et ce qui l'utilise.",
              en: "He taps the line: its page opens, with its names, its direction and what uses it.",
              do: async (s) => { await s.click(s.page.getByRole("button", { name: /#(D081|R\d+)/ }).first()); await s.wait(1.6); } },
            { fr: "Le chiffre «Rates» compte ses tarifs. Serge le touche : la liste s'ouvre, chaque tarif avec sa compagnie, son conteneur et ses dates.",
              en: "The Rates figure counts its rates. Serge taps it: the list opens, each rate with its shipping line, its container and its dates.",
              do: async (s) => { const rates = s.page.getByRole("button", { name: /Rates$/ }).first(); await bring(s, rates); await s.click(rates); await s.wait(1.8); } },
            { fr: "«In force» pour un tarif en vigueur, «Scheduled» pour un tarif prévu, comme celui de Maersk au premier janvier.",
              en: "In force for a rate in use, Scheduled for a rate set for later, like Maersk's on the first of January.",
              do: async (s) => { await soft(s, s.page.getByText("Scheduled", { exact: true }).first()); await s.wait(0.8); await soft(s, s.page.getByText("In force", { exact: true }).first()); } },
            { fr: "Il referme, et le retour le ramène à la liste.",
              en: "He closes it, and Back takes him to the list.",
              do: async (s) => { await s.key("Escape"); await s.wait(0.8); await s.page.goBack().catch(() => {}); await s.wait(1.4); } },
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
          { fr: "Voilà pour vos services, vos coûts et vos tarifs.",
            en: "That wraps up your services, costs and rates." },
          { fr: "Un service donne aux dossiers leur chaîne de jalons et leurs lignes.",
            en: "A service gives files their milestone chain and their lines." },
          { fr: "Le dictionnaire dit comment chaque ligne se facture et se comptabilise.",
            en: "The dictionary says how each line is billed and posted." },
          { fr: "Et les tarifs disent à la fiche de coût ce que chaque compagnie vous fait payer.",
            en: "And the rates tell the costing sheet what each carrier charges you." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
