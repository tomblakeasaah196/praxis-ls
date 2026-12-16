"use strict";
/**
 * Praxis LS, Master Data part 1: Vos clients et vos fournisseurs (doc/manual/master-data-parties.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape was decided by JBS Praxis (15/12/2026): Configure and Master Data's sections; Arlette Nkoulou
 * (Sales) finds and adds a client; a client's page and its tabs; papers and scans; the draft that Activate
 * refuses, completed and activated; the ⋮ actions; the LIVE change Patrick Etoundi approves as CEO, and
 * where its chain is set; suppliers and their bank (Serge Ndzana); the import with the template. Josiane
 * Ekambi, the administrator, shows the pages the chapter's pictures show her on.
 *
 * Every shot starts from the same records: `fresh` runs `ground.resetMasterDataTakes`, which discards what a
 * take added, makes the draft again and puts the LIVE change back in front of the CEO.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["josiane", "arlette", "patrick", "serge"].map(emailOf);
const fresh = () => ground.resetMasterDataTakes(() => {});

/** The file the import loads: the product's own template, filled (scripts/guide/samples/make-clients-import.js). */
const SAMPLE = path.join(__dirname, "..", "..", "guide", "samples", "clients-import.xlsx");

/** A paper's scan, as a phone photographs it: what the page lists is the record, never the picture. */
const scanOf = (name) => path.join(os.tmpdir(), `praxis-mdp1-${name}.png`);
async function makeScans() {
  const sharp = require("sharp");
  const pages = {
    rccm: ["REGISTRE DU COMMERCE ET DU CRÉDIT MOBILIER", "Mbanga Fruits &amp; Légumes SARL", "RC/NKS/2021/B/0412"],
    acf: ["ATTESTATION DE CONFORMITÉ FISCALE", "Mbanga Fruits &amp; Légumes SARL", "ACF/DGI/2026/11907"],
  };
  for (const [name, [title, who, number]] of Object.entries(pages)) {
    if (fs.existsSync(scanOf(name))) continue;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754"><rect width="100%" height="100%" fill="#f7f4ec"/>` +
      `<rect x="70" y="70" width="1100" height="1614" fill="none" stroke="#9a8f78" stroke-width="3"/>` +
      `<text x="620" y="230" text-anchor="middle" font-family="serif" font-size="40" fill="#2a2a2a">RÉPUBLIQUE DU CAMEROUN</text>` +
      `<text x="620" y="380" text-anchor="middle" font-family="serif" font-size="46" font-weight="bold" fill="#1d1d1d">${title}</text>` +
      `<text x="160" y="560" font-family="serif" font-size="36" fill="#333">${who}</text>` +
      `<text x="160" y="640" font-family="serif" font-size="34" fill="#444">N° ${number}</text>` +
      `<circle cx="900" cy="1400" r="130" fill="none" stroke="#5b6fa8" stroke-width="8"/></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(scanOf(name));
  }
}

const row = (s, name) => s.page.getByRole("button", { name: new RegExp(`^${name}`) }).first();
const sections = (s, kind = "Client") => s.page.getByRole("navigation", { name: `${kind} sections` });
const sectionTab = (s, name, kind) => sections(s, kind).getByRole("button", { name: new RegExp(`^${name}`) });
const menuItem = (s, name) => s.page.getByRole("menuitem", { name, exact: true });
const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const textbox = (within, name) => within.getByRole("textbox", { name, exact: true }).first();
/** Press a file drop's own button and answer the picker with `file` (§6.29). */
async function pickFile(s, trigger, file) {
  await s.hover(trigger);
  const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), trigger.click()]);
  await chooser.setFiles(file);
}
/** A pick-list: open it, type to narrow it, take the option. */
async function pickFrom(s, combobox, typed, option) {
  await s.click(combobox);
  if (typed) await combobox.pressSequentially(typed, { delay: 60 }).catch(() => null);
  await s.wait(0.6);
  await s.click(s.page.getByRole("option", { name: option }).first());
}

module.exports = {
  id: "mdp1-clients-and-suppliers",
  file: "Praxis-LS-09-Clients-Fournisseurs-FR-EN",
  meta: { title: "Praxis LS · Master Data, partie 1 : vos clients et vos fournisseurs / Master Data, Part 1: Clients and Suppliers", artist: "JBS Praxis" },
  help: { title: { fr: "Master Data, partie 1 : vos clients et vos fournisseurs", en: "Master Data, Part 1: Clients and Suppliers" }, series: "Master Data", part: 1, parts: 4 },
  opening: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 1",
    title: "Vos clients et vos fournisseurs",
    subtitle: "Clients, Suppliers",
    english: "Your clients and your suppliers",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Master Data · Partie 1",
    title: "Merci",
    subtitle: "Un client complet, vérifié, et prêt à facturer",
    english: "Thank you. A complete client, checked, and ready to invoice",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and Master Data's parties. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.resetMasterDataTakes(log);
    await makeScans();
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la première vidéo sur «Master Data» : vos clients et vos fournisseurs.",
            en: "Welcome to the first video about Master Data: your clients and your suppliers." },
          { fr: "Chaque dossier, chaque devis, chaque facture et chaque bon de commande est écrit au nom de l'un d'eux.",
            en: "Every operations file, quotation, invoice and purchase order is written against one of them." },
          { fr: "Nous verrons comment les trouver, les ajouter, les compléter, les activer, et comment importer une liste.",
            en: "We will see how to find them, add them, complete them, activate them, and how to import a list." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous rencontrerez Josiane Ekambi, l'administratrice, Arlette Nkoulou, commerciale, Serge Ndzana, responsable financier, et Patrick Etoundi, le directeur général.",
            en: "You will meet Josiane Ekambi, the administrator, Arlette Nkoulou in sales, Serge Ndzana, the Finance Manager, and Patrick Etoundi, the Managing Director." },
          { fr: "Les personnes et les données sont fictives.",
            en: "The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Configure et Master Data",
      en: "Configure and Master Data",
      shots: [{
        kind: "desktop", as: "josiane", start: "/workspace", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Configure» est l'un des six groupes du ruban. Il réunit ce qui règle l'entreprise, plutôt que le travail du jour.",
            en: "Configure is one of the six groups of the ribbon. It holds what sets up the company, rather than the day's work.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("link", { name: "Configure", exact: true }).first()); } },
          { fr: "Josiane appuie sur «Configure». «Master Data» s'ouvre.",
            en: "Josiane presses Configure. Master Data opens.",
            do: async (s) => { await s.click(s.page.getByRole("link", { name: "Configure", exact: true }).first()); await s.wait(1.2); } },
          { fr: "Le premier mot sous le ruban, «Master Data», est la zone où elle se trouve. Elle appuie dessus.",
            en: "The first word under the ribbon, Master Data, is the area she is in. She presses it.",
            do: async (s) => { await s.click(s.page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "Master Data", exact: true })); await s.wait(0.8); } },
          { fr: "Les autres zones de «Configure» sont là : «Library», «Control» et «Settings & Admin».",
            en: "Configure's other areas are here: Library, Control and Settings & Admin.",
            do: async (s) => {
              for (const n of ["Library", "Control", "Settings & Admin"]) { await soft(s, menuItem(s, n)); await s.wait(0.4); }
              await s.key("Escape");
            } },
          { fr: "Puis viennent les neuf sections de «Master Data». Cette vidéo couvre les trois premières : «Clients», «Suppliers» et «Corporate Entities».",
            en: "Then come Master Data's nine sections. This video covers the first three: Clients, Suppliers and Corporate Entities.",
            do: async (s) => {
              const nav = s.page.getByRole("navigation", { name: "Master Data sections" });
              for (const n of ["Clients", "Suppliers", "Corporate Entities", "Treasury", "Service Types"]) { await soft(s, nav.getByRole("link", { name: n, exact: true })); await s.wait(0.3); }
            } },
          { fr: "Elle ouvre «Clients». Au bout de la rangée, «Master Data Overview» ramène à la vue d'ensemble.",
            en: "She opens Clients. At the end of the row, “Master Data Overview” takes her back to the overview.",
            do: async (s) => {
              await s.click(s.page.getByRole("navigation", { name: "Master Data sections" }).getByRole("link", { name: "Clients", exact: true }));
              await s.wait(0.8);
              await soft(s, s.page.getByRole("link", { name: "Master Data Overview", exact: true }));
            } },
          { fr: "Une section que votre rôle ne peut pas ouvrir n'apparaît pas dans la rangée.",
            en: "A section your role cannot open does not appear in the row." },
        ],
      }],
    },

    {
      name: "Trouver et ajouter un client",
      en: "Finding and adding a client",
      shots: [{
        kind: "desktop", as: "arlette", start: "/master/clients", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Arlette Nkoulou est commerciale. Elle cherche un client dans «Search Clients».",
            en: "Arlette Nkoulou works in sales. She looks for a client in “Search Clients”.",
            do: async (s) => { await s.wait(0.8); await s.type(s.page.getByRole("searchbox", { name: "Search Clients" }), "brass", { delay: 90 }); await s.wait(0.8); } },
          { fr: "La recherche lit le nom, la raison sociale, la référence, le NIU et l'email, parmi tous les clients.",
            en: "The search reads the name, the legal name, the reference, the NIU and the email, across every client.",
            speech: "La recherche lit le nom, la raison sociale, la référence, le N I U et l'email, parmi tous les clients.",
            do: (s) => soft(s, row(s, "Brasseries du Cameroun")) },
          { fr: "Elle peut aussi appuyer sur «Ctrl K», n'importe où, et taper le nom.",
            en: "She can also press “Ctrl K”, anywhere, and type the name.",
            speech: "Elle peut aussi appuyer sur «Control K», n'importe où, et taper le nom.",
            do: async (s) => { await s.type(s.page.getByRole("searchbox", { name: "Search Clients" }), "", { delay: 0 }); await s.wait(0.4); } },
          { fr: "Une nouvelle société veut travailler avec vous. Arlette appuie sur «New Client».",
            en: "A new company wants to work with you. Arlette presses “New Client”.",
            do: async (s) => { await s.click(btn(s, "New Client")); await s.wait(1); } },
          { fr: "«Country» décide des numéros et des papiers demandés. Le Cameroun est déjà choisi.",
            en: "Country decides which numbers and papers are asked for. Cameroon is already chosen.",
            do: (s) => soft(s, dialog(s, "New Client").getByRole("button", { name: "Country" })) },
          { fr: "Dans «Legal Name», le nom inscrit sur l'extrait du registre du commerce.",
            en: "In Legal Name, the name on the trade register extract.",
            do: (s) => s.type(textbox(dialog(s, "New Client"), "Legal Name"), "Bonabéri Emballages SARL", { delay: 40 }) },
          { fr: "Dans «Category», le genre de client : ici, «Shipper».",
            en: "In Category, the kind of client: here, Shipper.",
            do: async (s) => { const cat = dialog(s, "New Client").getByRole("combobox", { name: "Category", exact: true }); await s.hover(cat); await cat.selectOption({ label: "Shipper" }); } },
          { fr: "Puis son numéro de contribuable, le NIU, et son numéro au registre du commerce.",
            en: "Then its taxpayer number, the NIU, and its trade register number.",
            speech: "Puis son numéro de contribuable, le N I U, et son numéro au registre du commerce.",
            do: async (s) => {
              const d = dialog(s, "New Client");
              await s.type(textbox(d, "NIU (Taxpayer Number)"), "M0726BEM0031", { delay: 45 });
              await s.type(textbox(d, "RCCM (Trade Register)"), "RC/DLA/2024/B/2217", { delay: 40 });
            } },
          { fr: "«Corporate Entity» : celle de vos sociétés qui le facturera.",
            en: "Corporate Entity: which of your companies will bill it.",
            do: async (s) => { const d = dialog(s, "New Client"); await bring(s, d.getByRole("combobox", { name: "Corporate Entity", exact: true })); await pickFrom(s, d.getByRole("combobox", { name: "Corporate Entity", exact: true }), "", /Smart Logistics Sandbox/); } },
          { fr: "La personne à qui elle parle devient son contact principal.",
            en: "The person she deals with becomes its primary contact.",
            do: async (s) => {
              const d = dialog(s, "New Client");
              await s.type(textbox(d, "Contact Name"), "Gisèle Ngo Bassa", { delay: 40 });
              await s.type(textbox(d, "Contact Email"), "g.ngobassa@bonaberi-emballages.example", { delay: 25 });
            } },
          { fr: "Dans «Account Manager», elle se choisit elle-même : c'est elle qui sera prévenue la première quand le client écrit.",
            en: "In Account Manager, she picks herself: she is the first told when the client writes.",
            do: async (s) => { const d = dialog(s, "New Client"); const am = d.getByRole("combobox", { name: "Account Manager", exact: true }); await bring(s, am); await pickFrom(s, am, "Arlette", /Arlette Nkoulou/); } },
          { fr: "Ses conditions : trente jours pour payer, dans «Payment Terms (Days)».",
            en: "Its terms: thirty days to pay, in “Payment Terms (Days)”.",
            do: async (s) => { const d = dialog(s, "New Client"); await s.type(d.getByRole("spinbutton", { name: "Payment Terms (Days)", exact: true }), "30", { delay: 90 }); } },
          { fr: "Et «Phone», le numéro de la société, qui est demandé.",
            en: "And Phone, the company's own number, which is needed.",
            do: async (s) => { const d = dialog(s, "New Client"); await bring(s, textbox(d, "Phone")); await s.type(textbox(d, "Phone"), "+237 233 39 45 10", { delay: 45 }); } },
          { fr: "Elle appuie sur «Create Client». Le client est enregistré comme brouillon, «Draft», et sa page s'ouvre.",
            en: "She presses “Create Client”. The client is saved as a Draft, and its page opens.",
            do: async (s) => { await s.click(btn(s, "Create Client", dialog(s, "New Client"))); await s.wait(1.6); } },
          { fr: "«Required to Activate» dit ce qui manque encore avant de pouvoir l'activer. Nous y reviendrons.",
            en: "Required to Activate says what it still needs before it can be activated. We will come back to it.",
            do: (s) => soft(s, s.page.getByText("Required to Activate", { exact: true }).first()) },
        ],
      }],
    },

    {
      name: "La page d'un client",
      en: "A client's page",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/master/clients", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Josiane ouvre «Brasseries du Cameroun». Sa page tient tout ce qui le concerne.",
              en: "Josiane opens Brasseries du Cameroun. Its page holds everything about it.",
              do: async (s) => { await s.wait(0.6); await s.click(row(s, "Brasseries du Cameroun")); await s.wait(0.8); await soft(s, s.page.getByRole("heading", { level: 2 }).first()); } },
            { fr: "Sous le nom, sa référence et son NIU. Puis trois pastilles : sa conformité, «OK», son statut, «Active», et «Verified».",
              en: "Under the name, its reference and NIU. Then three pills: its compliance, OK, its status, Active, and Verified.",
              speech: "Sous le nom, sa référence et son N I U. Puis trois pastilles : sa conformité, «OK», son statut, «Active», et «Verified».",
              do: (s) => soft(s, s.page.getByText("Verified", { exact: true }).first()) },
            { fr: "«Edit» ouvre sa fiche. Le menu à trois points, «Client Actions», tient tout le reste.",
              en: "Edit opens its details. The three-dot menu, Client Actions, holds everything else.",
              do: async (s) => { await soft(s, btn(s, "Edit")); await s.wait(0.4); await soft(s, btn(s, "Client Actions")); } },
            { fr: "Les chiffres : ce qu'il vous doit, «Outstanding», ce qui est en retard, le crédit qui reste, le chiffre de l'année et ses dossiers en cours.",
              en: "The figures: what it owes you, Outstanding, what is overdue, the credit left, the year's revenue and its files in progress.",
              do: async (s) => { await soft(s, btn(s, "Open Outstanding")); await s.wait(0.5); await soft(s, s.page.getByText("Credit Available").first()); await s.wait(0.5); await soft(s, btn(s, "Open Files in Progress")); } },
            { fr: "Dessous, ses onglets. Le chiffre à côté d'un onglet compte ce qu'il contient.",
              en: "Below, its tabs. The number beside a tab counts what it holds.",
              do: (s) => soft(s, sections(s)) },
            { fr: "«Contacts» : les personnes à qui vous parlez, avec «Message», «Email», «Call» et «WhatsApp».",
              en: "Contacts: the people you deal with, with Message, Email, Call and WhatsApp.",
              do: async (s) => { await s.click(sectionTab(s, "Contacts")); await s.wait(1); } },
            { fr: "«Addresses», «Banks», «Registrations» pour ses numéros d'impôt et de commerce, et «Owners» pour ses propriétaires.",
              en: "Addresses, Banks, Registrations for its tax and trade numbers, and Owners for its owners.",
              do: async (s) => { await s.click(sectionTab(s, "Registrations")); await s.wait(1); } },
            { fr: "«Operations» liste ses dossiers, et «Financial» ses factures.",
              en: "Operations lists its files, and Financial its invoices.",
              do: async (s) => { await s.click(sectionTab(s, "Operations")); await s.wait(1.2); } },
            { fr: "Sur ces onglets, «+ Add» ajoute une ligne. Chaque ligne a «Edit», et «Remove», qui demande d'abord.",
              en: "On these tabs, “+ Add” adds a row. Each row has Edit, and Remove, which asks first.",
              do: async (s) => { await s.click(sectionTab(s, "Contacts")); await s.wait(0.6); await soft(s, btn(s, "+ Add")); } },
            { fr: "Retour sur «Overview» : «Account Manager», le collègue qui suit le client, avec «Change» et «Remove».",
              en: "Back on Overview: Account Manager, the colleague who looks after the client, with Change and Remove.",
              do: async (s) => { await s.click(sectionTab(s, "Overview")); await s.wait(0.8); await soft(s, btn(s, "Change")); } },
            { fr: "«Also Notify» ajoute d'autres collègues. La phrase dessous dit qui est prévenu, et comment.",
              en: "Also Notify adds other colleagues. The sentence under it says who is told, and how.",
              do: (s) => soft(s, btn(s, "Add a Person")) },
            { fr: "«Compliance» montre ce qui manque ou expire bientôt, et «Aging» ce qu'il doit, par ancienneté.",
              en: "Compliance shows what is missing or expires soon, and Aging what it owes, by age.",
              do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Aging" }).first()); await soft(s, s.page.getByRole("heading", { name: "Aging" }).first()); } },
            { fr: "Un onglet ou un chiffre d'une zone que votre rôle ne peut pas ouvrir n'est pas affiché.",
              en: "A tab or figure from an area your role cannot open is not shown." },
          ],
        },
        {
          kind: "phone", as: "arlette", start: "/master/clients", env: "sandbox", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Arlette Nkoulou", subtitle: "Clients" },
          lines: [
            { fr: "Sur son téléphone, la liste des clients remplit l'écran.",
              en: "On her phone, the list of clients fills the screen.",
              do: (s) => s.wait(1.4) },
            { fr: "Arlette touche «Brasseries du Cameroun». Sa page s'ouvre, avec les mêmes chiffres et les mêmes onglets.",
              en: "Arlette taps Brasseries du Cameroun. Its page opens, with the same figures and the same tabs.",
              do: async (s) => { await s.click(row(s, "Brasseries du Cameroun")); await s.wait(1.2); } },
            { fr: "Elle fait défiler sa page, puis revient à la liste.",
              en: "She scrolls its page, then goes back to the list.",
              do: async (s) => { await s.scroll(420); await s.wait(0.8); await s.scroll(-420); await s.wait(0.5); await s.page.goBack(); await s.wait(1); } },
          ],
        },
      ],
    },

    {
      name: "Papiers et scans",
      en: "Papers and scans",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/clients", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Documents» liste les papiers du client : son registre du commerce, son attestation de conformité fiscale, sa carte de contribuable.",
            en: "Documents lists the client's papers: its trade register extract, its attestation of fiscal compliance, its taxpayer card.",
            do: async (s) => { await s.wait(0.6); await s.click(sectionTab(s, "Documents")); await s.wait(1); } },
          { fr: "Pour chacun : son type, son numéro, quand il expire, s'il est scanné, et s'il a été vérifié.",
            en: "For each: its type, its number, when it runs out, whether it is scanned, and whether it was checked.",
            do: async (s) => { for (const n of ["Type", "Number", "Expires", "Scan", "Verification"]) { await soft(s, s.page.getByRole("cell", { name: n, exact: true }).first()); await s.wait(0.25); } } },
          { fr: "«View» ouvre le scan.",
            en: "View opens the scan.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "View", exact: true }).first()); await s.wait(1.8); } },
          { fr: "«Replace» met un nouveau scan à sa place, quand le papier est renouvelé.",
            en: "Replace puts a new scan in its place, when the paper is renewed.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "Replace", exact: true }).first()); } },
          { fr: "Un papier ne compte pour l'activation qu'une fois son scan joint et vérifié.",
            en: "A paper counts towards activation only once its scan is on file and verified.",
            do: (s) => soft(s, s.page.getByRole("cell", { name: "Verified", exact: true }).first()) },
          { fr: "Une date d'expiration qui approche est signalée sur «Overview».",
            en: "An expiry date that approaches is flagged on Overview." },
          { fr: "«Remove» retire un papier, après confirmation. Son fichier reste trente jours dans la corbeille de «Library».",
            en: "Remove takes a paper away, after you confirm. Its file stays thirty days in Library's Trash.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Remove", exact: true }).first()) },
        ],
      }],
    },

    {
      name: "Compléter et activer un brouillon",
      en: "Completing and activating a draft",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/clients", env: "sandbox", ground: fresh, setup: () => makeScans(),
        lines: [
          { fr: "«Mbanga Fruits & Légumes» est encore un brouillon. Josiane l'ouvre.",
            en: "Mbanga Fruits & Légumes is still a Draft. Josiane opens it.",
            do: async (s) => { await s.wait(0.6); await s.click(row(s, "Mbanga Fruits")); await s.wait(1); } },
          { fr: "«Required to Activate» liste ce qui manque : la raison sociale, l'attestation de conformité fiscale, et le registre du commerce.",
            en: "Required to Activate lists what is missing: the legal name, the attestation of fiscal compliance, and the trade register extract.",
            do: (s) => soft(s, s.page.getByText("Required to Activate", { exact: true }).first()) },
          { fr: "Elle essaie quand même : menu «Client Actions», puis «Activate».",
            en: "She tries anyway: the Client Actions menu, then Activate.",
            do: async (s) => { await s.click(btn(s, "Client Actions")); await s.wait(0.5); await s.click(menuItem(s, "Activate")); await s.wait(1.2); } },
          { fr: "«Activate» refuse, et nomme en haut de la page chaque chose qui manque. Rien ne change.",
            en: "Activate refuses, and names at the top of the page each thing that is missing. Nothing changes.",
            do: (s) => soft(s, s.page.getByRole("alert").first()) },
          { fr: "D'abord la raison sociale. Elle appuie sur «Edit», remplit «Legal Name», puis «Save Changes».",
            en: "First the legal name. She presses Edit, fills in Legal Name, then “Save Changes”.",
            do: async (s) => {
              await s.click(btn(s, "Edit"));
              await s.wait(0.8);
              const d = dialog(s, "Edit Client");
              await s.type(textbox(d, "Legal Name"), "Mbanga Fruits & Légumes SARL", { delay: 35 });
              await s.click(btn(s, "Save Changes", d));
              await s.wait(1.2);
            } },
          { fr: "Puis les papiers. Sur «Documents», elle appuie sur «+ Add».",
            en: "Then the papers. On Documents, she presses “+ Add”.",
            do: async (s) => { await s.click(sectionTab(s, "Documents")); await s.wait(0.8); await s.click(btn(s, "+ Add")); await s.wait(0.8); } },
          { fr: "Dans «Type», le registre du commerce. Puis les dates : délivré le premier mars, il expire dans trois ans.",
            en: "In Type, the trade register extract. Then the dates: issued on the first of March, it runs out in three years.",
            do: async (s) => {
              const d = dialog(s, "Add Document");
              const type = d.getByRole("combobox", { name: "Type", exact: true });
              await s.hover(type);
              await type.selectOption({ label: "Business Licence / RCCM" });
              await s.type(textbox(d, "Issued"), "01/03/2026", { delay: 70 });
              await s.type(textbox(d, "Expires"), "28/02/2029", { delay: 70 });
            } },
          { fr: "Le numéro du papier est attribué à l'enregistrement. Elle joint le scan, une photo nette ou un PDF.",
            en: "The paper's number is given when it is saved. She attaches the scan, a clear photo or a PDF.",
            do: async (s) => { const d = dialog(s, "Add Document"); await soft(s, textbox(d, "Number")); await pickFile(s, d.getByText("browse", { exact: true }), scanOf("rccm")); await s.wait(0.6); } },
          { fr: "Elle appuie sur «Add Document». La barre monte jusqu'à cent pour cent, et la ligne indique que le scan est là.",
            en: "She presses “Add Document”. The bar climbs to a hundred percent, and the row shows the scan is on file.",
            do: async (s) => { await s.click(btn(s, "Add Document", dialog(s, "Add Document"))); await s.wait(2.4); } },
          { fr: "Elle ajoute de même l'attestation de conformité fiscale. Les deux lignes indiquent «Scanned».",
            en: "She adds the attestation of fiscal compliance the same way. Both rows read Scanned.",
            do: async (s) => {
              await s.click(btn(s, "+ Add"));
              await s.wait(0.6);
              const d = dialog(s, "Add Document");
              await d.getByRole("combobox", { name: "Type", exact: true }).selectOption({ label: "Attestation of Fiscal Compliance (Attestation de conformité fiscale)" });
              await s.type(textbox(d, "Issued"), "02/10/2026", { delay: 50 });
              await s.type(textbox(d, "Expires"), "31/03/2027", { delay: 50 });
              await pickFile(s, d.getByText("browse", { exact: true }), scanOf("acf"));
              await s.click(btn(s, "Add Document", d));
              await s.wait(2.2);
              await soft(s, s.page.getByRole("columnheader", { name: "Verification" }).first());
            } },
          { fr: "Vérifier un papier revient à votre approbateur. Par défaut, c'est le directeur général.",
            en: "Verifying a paper is your approver's step. By default, it is the managing director.",
            do: (s) => soft(s, s.page.getByText("Pending", { exact: true }).first()) },
        ],
      },
      {
        // Verifying a paper asks the register's approve grant (nested.js), which no default role holds but
        // the CEO, who passes every check (audit decision D2: Verify is the approver's confirmation). No
        // ground: it carries on from the shot before, which leaves Mbanga with two scanned papers.
        kind: "desktop", as: "patrick", start: "/master/clients", env: "sandbox",
        lines: [
          { fr: "Patrick Etoundi, le directeur général, ouvre «Mbanga Fruits & Légumes», puis «Documents».",
            en: "Patrick Etoundi, the managing director, opens Mbanga Fruits & Légumes, then Documents.",
            do: async (s) => { await s.wait(0.6); await s.click(row(s, "Mbanga Fruits")); await s.wait(1); await s.click(sectionTab(s, "Documents")); await s.wait(1); } },
          { fr: "Il ouvre chaque scan avec «View» et le compare à l'original, puis appuie sur «Verify». La ligne passe à «Verified».",
            en: "He opens each scan with View and checks it against the original, then presses Verify. The row becomes Verified.",
            do: async (s) => {
              for (const t of [/^Business Licence/, /^Attestation of Fiscal Compliance/]) {
                const r = s.page.getByRole("row", { name: t }).first();
                await soft(s, r.getByRole("button", { name: "View", exact: true }));
                await s.click(r.getByRole("button", { name: "Verify", exact: true }));
                await s.wait(1.2);
              }
            } },
          { fr: "Sur «Overview», «Required to Activate» a disparu.",
            en: "On Overview, Required to Activate is gone.",
            do: async (s) => { await s.click(sectionTab(s, "Overview")); await s.wait(1); await soft(s, s.page.getByRole("heading", { name: "Compliance" }).first()); } },
          { fr: "Menu «Client Actions», «Activate». Cette fois, le client est actif.",
            en: "Client Actions, Activate. This time, the client is active.",
            do: async (s) => { await s.click(btn(s, "Client Actions")); await s.wait(0.5); await s.click(menuItem(s, "Activate")); await s.wait(1.4); } },
          { fr: "En «TEST», c'est immédiat. En «LIVE», l'activation attend l'accord de votre approbateur.",
            en: "In TEST, it is immediate. In LIVE, activating waits for your approver.",
            do: (s) => soft(s, row(s, "Mbanga Fruits")) },
        ],
      }],
    },

    {
      name: "Le menu des actions",
      en: "The actions menu",
      shots: [{
        kind: "desktop", as: "josiane", start: "/master/clients", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Tout ce qu'on fait à un client, à part le modifier, est dans «Client Actions». Le menu n'offre que ce qui s'applique maintenant.",
            en: "Everything you do to a client, other than editing it, is in Client Actions. The menu offers only what applies now.",
            do: async (s) => { await s.wait(0.8); await s.click(btn(s, "Client Actions")); await s.wait(0.8); } },
          { fr: "Pour ce client actif : «Convert to Supplier», pour en faire aussi un fournisseur. Puis «Deactivate» et «Block».",
            en: "For this active client: Convert to Supplier, to make it a supplier too. Then Deactivate and Block.",
            do: async (s) => { for (const n of ["Convert to Supplier", "Deactivate", "Block"]) { await soft(s, menuItem(s, n)); await s.wait(0.5); } } },
          { fr: "«Deactivate» l'empêche d'être choisi sur un nouveau travail. Ce qui existe reste, et «Activate» le rétablit.",
            en: "Deactivate stops it being chosen on new work. What exists stays, and Activate brings it back.",
            do: async (s) => { await s.click(menuItem(s, "Deactivate")); await s.wait(1.2); } },
          { fr: "Les actions qui détruisent demandent toujours d'abord. Elle appuie sur «Cancel».",
            en: "The destructive actions always ask first. She presses Cancel.",
            do: async (s) => { await s.click(btn(s, "Cancel", s.page.getByRole("dialog").last())); await s.wait(0.6); } },
          { fr: "«Block» arrête tout travail avec lui, avec une raison, par exemple une fraude. «Unblock» lève le blocage.",
            en: "Block stops all work with it, with a reason, a fraud for example. Unblock lifts the block.",
            do: async (s) => {
              await s.click(btn(s, "Client Actions"));
              await s.wait(0.5);
              await s.click(menuItem(s, "Block"));
              await s.wait(0.8);
              await soft(s, textbox(dialog(s, "Block"), "Reason"));
            } },
          { fr: "Elle ferme. Sur un brouillon, le menu est différent.",
            en: "She closes it. On a draft, the menu is different.",
            do: async (s) => { await s.click(btn(s, "Cancel", dialog(s, "Block"))); await s.wait(0.5); await s.click(row(s, "Mbanga Fruits")); await s.wait(1); await s.click(btn(s, "Client Actions")); await s.wait(0.8); } },
          { fr: "«Activate», et en bas, «Discard Draft», qui supprime un brouillon jamais utilisé.",
            en: "Activate, and at the bottom, Discard Draft, which deletes a draft that was never used.",
            do: async (s) => { await soft(s, menuItem(s, "Activate")); await s.wait(0.6); await soft(s, menuItem(s, "Discard Draft")); } },
          { fr: "Un brouillon qui a déjà des dossiers ou des factures ne peut pas être supprimé : le menu propose «Deactivate Instead».",
            en: "A draft that already has files or invoices cannot be deleted: the menu offers Deactivate Instead.",
            do: async (s) => { await s.wait(0.6); await s.key("Escape"); } },
          { fr: "Et quand une société a été saisie deux fois, «Possible Duplicates», sur «Overview», propose «Merge».",
            en: "And when a company was added twice, Possible Duplicates, on Overview, offers Merge." },
        ],
      }],
    },

    {
      name: "Une modification en LIVE",
      en: "A change in LIVE",
      shots: [
        {
          kind: "desktop", as: "patrick", start: "/master/clients", ground: fresh,
          lines: [
            { fr: "En «LIVE», une modification qui compte n'est pas faite par celui qui la demande. Elle attend l'approbateur de l'entreprise.",
              en: "In LIVE, a change that matters is not made by the person who asks for it. It waits for your company's approver.",
              do: (s) => s.wait(1.2) },
            { fr: "Le statut, la raison sociale, la limite de crédit, un compte bancaire, un numéro fiscal : tout cela attend.",
              en: "The status, the legal name, the credit limit, a bank account, a tax number: all of these wait." },
            { fr: "Josiane a demandé de passer la limite de crédit des Brasseries de cinquante à soixante-quinze millions.",
              en: "Josiane asked to raise the Brasseries' credit limit from fifty to seventy-five million.",
              do: (s) => soft(s, s.page.getByRole("region", { name: /Changes Waiting for Approval/ })) },
            { fr: "Patrick Etoundi, le directeur général, la voit en haut de la fiche : «Changes Waiting for Approval».",
              en: "Patrick Etoundi, the Managing Director, sees it at the top of the record: Changes Waiting for Approval.",
              do: (s) => soft(s, s.page.getByRole("heading", { name: /Changes Waiting for Approval/ }).first()) },
            { fr: "Ce qui change, de quoi à quoi, qui l'a demandé, qui décide, et pourquoi.",
              en: "What changes, from what to what, who raised it, who decides it, and why.",
              do: async (s) => { await soft(s, s.page.getByText(/^Credit limit:/).first()); await s.wait(0.5); await soft(s, s.page.getByText(/^Raised by/).first()); } },
            { fr: "Il appuie sur «Approve». La limite passe à soixante-quinze millions, et Josiane est prévenue.",
              en: "He presses Approve. The limit becomes seventy-five million, and Josiane is told.",
              do: async (s) => { await s.click(btn(s, "Approve")); await s.wait(1.4); await soft(s, s.page.getByText("Credit Available").first()); } },
            { fr: "«Reject» demande la raison, que lit la personne qui a fait la demande.",
              en: "Reject asks for the reason, which the person who raised it reads." },
            { fr: "Personne n'approuve sa propre demande. Le directeur général peut décider la sienne, avec «Approve as CEO», et c'est noté comme tel.",
              en: "Nobody approves their own change. The CEO can decide his own, with “Approve as CEO”, and it is recorded as such." },
          ],
        },
        {
          kind: "desktop", as: "patrick", start: "/control/approval-chains", ground: fresh,
          lines: [
            { fr: "Qui approuve, c'est la chaîne d'approbation du registre, dans «Control», «Approval Chains».",
              en: "Who approves is the register's approval chain, in Control, Approval Chains.",
              do: (s) => s.wait(1.2) },
            { fr: "«Client change approval», «Supplier change approval» et «Corporate entity change approval» commencent chacune par une étape : le directeur général.",
              en: "Client change approval, Supplier change approval and Corporate entity change approval each start with one step: the CEO.",
              do: async (s) => {
                for (const n of [/^Client change approval/, /^Supplier change approval/, /^Corporate entity change approval/]) {
                  await soft(s, s.page.getByRole("button", { name: n }).first()); await s.wait(0.5);
                }
              } },
            { fr: "Votre entreprise peut la changer ici : le chef des opérations, la finance, plusieurs étapes à la suite.",
              en: "Your company can change it here: the head of operations, finance, several steps in turn.",
              do: async (s) => { await s.click(s.page.getByRole("button", { name: /^Client change approval/ }).first()); await s.wait(1.5); } },
            { fr: "L'approbateur voit aussi chaque demande dans «Control», «Approvals», au nom du client.",
              en: "The approver also sees each change in Control, Approvals, named after the client.",
              do: async (s) => { await s.wait(0.5); await s.key("Escape"); } },
          ],
        },
      ],
    },

    {
      name: "Les fournisseurs et leur banque",
      en: "Suppliers and their bank",
      shots: [{
        kind: "desktop", as: "serge", start: "/master/suppliers", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Serge Ndzana, responsable financier, tient les fournisseurs. «Suppliers» marche comme «Clients».",
            en: "Serge Ndzana, the Finance Manager, keeps the suppliers. Suppliers works like Clients.",
            do: (s) => s.wait(1.2) },
          { fr: "«New Supplier» ajoute un fournisseur. Au-delà de ce qu'a un client, ce qu'il faut pour le payer.",
            en: "New Supplier adds a supplier. Beyond what a client has, what you need to pay it.",
            do: async (s) => { await s.click(btn(s, "New Supplier")); await s.wait(1); } },
          { fr: "«Payment Methods» : virement, chèque, espèces ou mobile money. Et le taux de retenue, sa note de un à cinq, et s'il est non-résident.",
            en: "Payment Methods: bank transfer, cheque, cash or mobile money. And the withholding rate, its rating from one to five, and whether it is non-resident.",
            do: async (s) => { const d = s.page.getByRole("dialog").last(); await bring(s, d.getByText("Payment Methods").first()); await soft(s, d.getByText("Payment Methods").first()); await s.wait(0.8); await s.key("Escape"); await s.wait(0.5); } },
          { fr: "Il ouvre «Maersk Cameroun». En plus de «Verified», «AVL Approved» : il est sur votre liste de fournisseurs agréés.",
            en: "He opens Maersk Cameroun. Besides Verified, AVL Approved: it is on your approved vendor list.",
            do: async (s) => { await s.click(row(s, "Maersk Cameroun")); await s.wait(1); await soft(s, s.page.getByText("AVL Approved", { exact: true }).first()); } },
          { fr: "Ses chiffres : ce que vous lui devez, «Payables», ce qui est en retard, vos achats de l'année, et ses bons de commande ouverts.",
            en: "Its figures: what you owe it, Payables, what is overdue, the year's spend, and its open purchase orders.",
            do: async (s) => { await soft(s, btn(s, "Open Payables")); await s.wait(0.6); await soft(s, btn(s, "Open Open POs")); } },
          { fr: "Sur «Overview», sa note «AVL Scorecard», et «Supplier Terms».",
            en: "On Overview, its AVL Scorecard, and Supplier Terms.",
            do: async (s) => { const h = s.page.getByText("AVL Scorecard").first(); await bring(s, h); await soft(s, h); } },
          { fr: "«Banks» tient le compte sur lequel il est payé, avec la banque, le numéro, et s'il a été vérifié.",
            en: "Banks holds the account it is paid on, with the bank, the number, and whether it was checked.",
            do: async (s) => { await s.click(sectionTab(s, "Banks", "Supplier")); await s.wait(1); await soft(s, s.page.getByRole("cell", { name: /Société Générale Cameroun/ }).first()); } },
          { fr: "Chaque compte a son menu. En «LIVE», un nouveau compte ou un compte modifié attend l'approbation avant de servir.",
            en: "Each account has its menu. In LIVE, a new or changed account waits for approval before it is used.",
            do: async (s) => { await s.click(btn(s, "Bank Account Actions")); await s.wait(1); await s.key("Escape"); } },
        ],
      }],
    },

    {
      name: "Importer une liste",
      en: "Importing a list",
      shots: [{
        kind: "desktop", as: "arlette", start: "/master/clients", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Pour ajouter beaucoup de clients d'un coup, Arlette remplit le modèle Excel. Le menu à côté de la roue dentée, puis «Import».",
            en: "To add many clients at once, Arlette fills in the Excel template. The menu beside the gear, then Import.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "More Actions")); await s.wait(0.5); await s.click(menuItem(s, "Import")); await s.wait(1.2); } },
          { fr: "«Download Template» donne le modèle : une feuille à remplir, et une feuille de référence avec vos sociétés, catégories, pays et types de papiers.",
            en: "Download Template gives the template: a sheet to fill, and a reference sheet with your companies, categories, countries and paper types.",
            do: async (s) => { await Promise.all([s.page.waitForEvent("download").catch(() => null), s.click(btn(s, "Download Template"))]); await s.wait(0.8); } },
          { fr: "Une société par ligne, avec son contact principal et jusqu'à deux papiers.",
            en: "One company per row, with its primary contact and up to two papers." },
          { fr: "Elle a rempli cinq lignes. Elle choisit son fichier sous «Upload the Filled Template». Rien n'est encore enregistré.",
            en: "She has filled five rows. She chooses her file under “Upload the Filled Template”. Nothing is saved yet.",
            do: async (s) => { await pickFile(s, s.page.getByRole("button", { name: "Choose a file or drag it here", exact: true }), SAMPLE); await s.wait(2); } },
          { fr: "«What Happens» dit ce que deviendra chaque ligne. Trois sociétés sont nouvelles : elles arriveront en brouillon.",
            en: "What Happens says what each row will become. Three companies are new: they will arrive as drafts.",
            do: async (s) => { const h = s.page.getByText("What Happens").first(); await bring(s, h, "start"); await soft(s, h); } },
          { fr: "Les Brasseries sont déjà enregistrées : la ligne remplit seulement ce que la fiche laisse vide, ici le site web.",
            en: "The Brasseries are already on file: the row only fills what the record leaves empty, here the website.",
            do: (s) => soft(s, s.page.getByText(/Brasseries du Cameroun/).last()) },
          { fr: "La dernière ligne a un problème : un numéro de téléphone à la place de l'email. Elle ne sera pas chargée.",
            en: "The last row has a problem: a phone number where the email goes. It will not be loaded.",
            do: (s) => soft(s, s.page.getByText(/is not an email address/).first()) },
          { fr: "Elle appuie sur «Load 4 Rows», et confirme avec «Load Clients». «Import Finished» dit combien de clients ont été créés, complétés, ou laissés de côté.",
            en: "She presses “Load 4 Rows”, and confirms with “Load Clients”. Import Finished says how many clients were created, filled, or left out.",
            do: async (s) => {
              const load = s.page.getByRole("button", { name: /^Load \d+ Rows?$/ }).first();
              await bring(s, load);
              await s.click(load);
              await s.wait(1);
              await s.click(btn(s, "Load Clients", s.page.getByRole("alertdialog").or(s.page.getByRole("dialog")).last()));
              await s.wait(2);
              await soft(s, s.page.getByRole("heading", { name: "Import Finished" }).first());
            } },
          { fr: "Elle corrige la ligne fautive dans son fichier, et le charge de nouveau : les lignes déjà chargées apparaissent alors comme déjà enregistrées.",
            en: "She fixes the faulty row in her file, and loads it again: rows already loaded then show as already on file." },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour vos clients et vos fournisseurs.",
            en: "That wraps up your clients and your suppliers." },
          { fr: "Un client naît en brouillon. Ses papiers, scannés et vérifiés, le rendent actif.",
            en: "A client starts as a draft. Its papers, scanned and verified, make it active." },
          { fr: "En «LIVE», ce qui compte attend votre approbateur, que votre entreprise choisit dans «Approval Chains».",
            en: "In LIVE, what matters waits for your approver, whom your company chooses in Approval Chains." },
          { fr: "La deuxième partie présente vos propres sociétés : «Corporate Entities».",
            en: "Part two covers your own companies: Corporate Entities." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
