/**
 * What every permission is called, and what it opens: the ONE source.
 *
 * Owner decision of 08/12/2026: the permissions list uses the exact name a
 * person sees in the menu ("Smart Comms: Chat", not "Smart Comms & Signatures"),
 * and each row carries an ⓘ that says in one line what it opens and what each
 * level allows, in English and French.
 *
 * Until then the names lived in `platform.module_catalogue.name`, written by
 * whichever migration added the module, in whatever words its author used that
 * day ("IAM / RBAC engine", "Operations File Registry (dossier)"), and 78 of 79
 * rows had no description at all. The server (`catalogue.repo.js`) now lays this
 * file over the catalogue rows it reads, and the access editor reads the result,
 * so the words a person reads in the editor and the words the server answers
 * with cannot drift. The database row keeps the group, the order and whether a
 * module is core; its `name` is only the fallback for a key missing here, and
 * `tests/unit/module-names.test.js` fails the build when one is.
 *
 * ── HOW A NAME IS WRITTEN ────────────────────────────────────────────────
 *
 *   "<menu area>: <screen>" ("<menu area> : <screen>" in French), both exactly as the menu and the page title read
 *   them (client/src/app/layout/areas.ts, client/src/app/screen-registry.json).
 *   A permission that opens a whole area is named after the area alone. French
 *   follows the menu's own French and is sentence case, never retitled.
 *
 * ── HOW AN ⓘ IS WRITTEN ──────────────────────────────────────────────────
 *
 *   `about` is one sentence on what the permission opens. The five levels mean
 *   the same thing everywhere (`schemas/access.js` LEVEL_ABOUT), so a row only
 *   carries `levels` where a level means something more specific on it, as on
 *   Smart Comms, where "Work" is "start a conversation" and "Full" is "edit or
 *   delete other people's messages".
 *
 * No em dashes (CLAUDE.md rule six): this text is read by tenants.
 */
"use strict";

/** [English, French] */
const M = (name, about, levels) => ({ name, about, ...(levels ? { levels }: {}) });

const MODULE_NAMES = {
  // ── Monitor ────────────────────────────────────────────────────────────
  "MOD-00A": M(
    ["Control Tower & My Workspace", "Tour de contrôle et Mon espace de travail"],
    [
      "The home page with its figures, and My Workspace: Today, Tasks, Calendar and Analytics.",
      "La page d'accueil et ses chiffres, et Mon espace de travail : Aujourd'hui, Tâches, Calendrier et Statistiques des tâches.",
    ],
  ),
  "MOD-74": M(
    ["Support & Feedback", "Assistance et suggestions"],
    ["Support tickets and feedback to the Praxis team.", "Les tickets de support et les retours à l'équipe Praxis."],
  ),
  "MOD-78": M(
    ["Praxis AI", "IA Praxis"],
    [
      "The Praxis AI assistant. It only ever sees and does what the person may already see and do.",
      "L'assistant IA Praxis. Il ne voit et ne fait que ce que la personne peut déjà voir et faire.",
    ],
    {
      view: ["Ask questions and read the answers, charts and tables.", "Poser des questions et lire les réponses, graphiques et tableaux."],
      work: ["Also let it prepare changes for the person to confirm.", "Lui faire aussi préparer des changements que la personne confirme."],
    },
  ),
  "MOD-64T": M(
    ["Smart Comms: Chat", "Communications : Discussions"],
    [
      "Team chat with colleagues: direct messages and groups, with files and voice notes.",
      "La messagerie d'équipe entre collègues : messages directs et groupes, avec fichiers et notes vocales.",
    ],
    {
      view: ["Read and reply in the conversations the person belongs to.", "Lire et répondre dans les conversations dont la personne fait partie."],
      work: ["Also start conversations and groups, and send files.", "Aussi ouvrir des conversations et des groupes, et envoyer des fichiers."],
      full: ["Also manage group members and edit or delete messages.", "Aussi gérer les membres des groupes et modifier ou supprimer des messages."],
    },
  ),
  "MOD-64V": M(
    ["Smart Comms: Calls", "Communications : Appels"],
    [
      "Voice calls between colleagues, their history, summaries and transcripts.",
      "Les appels vocaux entre collègues, leur historique, leurs résumés et transcriptions.",
    ],
    {
      view: ["Take calls and read the person's own call history.", "Recevoir des appels et consulter son propre historique d'appels."],
      work: ["Also place calls.", "Aussi passer des appels."],
      full: ["Also run test calls, which spend provider credit.", "Aussi lancer des appels de test, qui consomment du crédit fournisseur."],
    },
  ),
  "MOD-72": M(
    ["Smart Comms: Mail", "Communications : Messagerie"],
    [
      "Email: read and answer mail, file a conversation to a client or file, and summarise it.",
      "L'e-mail : lire et répondre, rattacher une conversation à un client ou un dossier, la résumer.",
    ],
    {
      view: ["Read the mailboxes the person may work.", "Lire les boîtes que la personne peut traiter."],
      work: ["Also write, reply and file mail.", "Aussi écrire, répondre et classer le courrier."],
      full: ["Also delete mail and set up shared mailboxes.", "Aussi supprimer du courrier et créer des boîtes partagées."],
    },
  ),
  "MOD-64C": M(
    ["Smart Comms: Client Inbox", "Communications : Boîte de réception clients"],
    [
      "Every client's portal conversations in one list, for the people who answer clients.",
      "Toutes les conversations du portail client dans une seule liste, pour ceux qui répondent aux clients.",
    ],
    {
      view: ["Read every client conversation.", "Lire toutes les conversations clients."],
      work: ["Also reply and name a client's account manager.", "Aussi répondre et désigner le gestionnaire d'un client."],
    },
  ),
  "MOD-64S": M(
    ["Smart Comms: Email Setup", "Communications : Configuration e-mail"],
    [
      "How email is set up: the person's own mailbox and signature, and for administrators the company's mailboxes and system email.",
      "La configuration de l'e-mail : sa propre boîte et sa signature, et pour les administrateurs les boîtes de l'entreprise et l'e-mail système.",
    ],
    {
      view: ["Open the page and check the email settings.", "Ouvrir la page et vérifier les réglages e-mail."],
      work: ["Also change the system email and send test messages.", "Aussi modifier l'e-mail système et envoyer des messages de test."],
    },
  ),

  // ── Engage ─────────────────────────────────────────────────────────────
  "MOD-20": M(
    ["Sales & CRM: Leads", "Ventes & CRM : Prospects"],
    ["Leads and quote requests, from first contact to a won deal.", "Les prospects et demandes de devis, du premier contact à l'affaire gagnée."],
  ),
  "MOD-21": M(
    ["Sales & CRM: Meetings", "Ventes & CRM : Réunions"],
    ["Meetings recorded on a lead: who, when and what was agreed.", "Les réunions notées sur un prospect : qui, quand et ce qui a été convenu."],
  ),
  "MOD-25": M(
    ["Sales & CRM: General Enquiries", "Ventes & CRM : Demandes de contact"],
    ["Messages that arrive from the website and other channels.", "Les messages qui arrivent du site web et des autres canaux."],
  ),
  "MOD-26": M(
    ["Sales & CRM: Success Stories", "Ventes & CRM : Réalisations"],
    ["The success stories shown to clients.", "Les réalisations montrées aux clients."],
  ),
  "MOD-27": M(
    ["Sales & CRM: Quotations", "Ventes & CRM : Devis"],
    [
      "Quotations, their templates, and what they earn.",
      "Les devis, leurs modèles et ce qu'ils rapportent.",
    ],
  ),
  "MOD-28": M(
    ["Sales & CRM: Extra-charge Simulation", "Ventes & CRM : Simulation de charges additionnelles"],
    ["Simulates the extra charges on a shipment before quoting.", "Simule les charges additionnelles d'une expédition avant le devis."],
  ),
  "MOD-60": M(
    ["Procurement: Purchase Orders", "Achats : Bons de commande"],
    ["Orders placed with suppliers.", "Les commandes passées aux fournisseurs."],
  ),
  // Moved to Transact on 17/12/2026 (Transact restructure D3, platform 0148):
  // the key gates Procurement's Goods Received and Payments' Payables, which
  // match an invoice against what was received.
  "MOD-61": M(
    ["Payments: Payables", "Décaissements : Dettes fournisseurs"],
    ["Supplier invoices to pay, and the goods received they are matched against.", "Les factures fournisseurs à payer, et les marchandises reçues auxquelles elles sont rapprochées."],
  ),
  "MOD-62": M(
    ["Procurement: Requests", "Achats : Demandes d'achat"],
    ["Purchase requests raised by staff before an order.", "Les demandes d'achat faites par le personnel avant une commande."],
  ),

  // ── Fulfil ─────────────────────────────────────────────────────────────
  "MOD-29": M(
    ["Operations: Files", "Opérations : Dossiers"],
    [
      "Operations files and the client portal.",
      "Les dossiers d'opérations et le portail client.",
    ],
  ),
  "MOD-30": M(
    ["Operations: Transit Orders", "Opérations : Ordres de transit"],
    ["Transit orders and their documents.", "Les ordres de transit et leurs documents."],
  ),
  "MOD-31": M(
    ["Operations: Milestones", "Opérations : Jalons"],
    ["The steps of each shipment and who owns them.", "Les étapes de chaque expédition et leurs responsables."],
  ),
  "MOD-32": M(
    ["Operations: Delivery Notes", "Opérations : Bons de livraison"],
    ["Delivery notes and their proof of delivery.", "Les bons de livraison et leur preuve de livraison."],
  ),
  "MOD-33": M(["Warehouse: Inbound / GRN", "Entrepôt : Entrées / BR"], ["Goods arriving at the warehouse.", "Les marchandises qui arrivent à l'entrepôt."]),
  "MOD-34": M(["Warehouse: Locations", "Entrepôt : Emplacements"], ["Warehouse zones, aisles and bins.", "Les zones, allées et casiers de l'entrepôt."]),
  "MOD-35": M(["Warehouse: Inventory", "Entrepôt : Stocks"], ["Stock on hand and its movements.", "Le stock disponible et ses mouvements."]),
  "MOD-36": M(["Warehouse: Outbound", "Entrepôt : Sorties"], ["Goods leaving the warehouse.", "Les marchandises qui quittent l'entrepôt."]),
  "MOD-37": M(["Warehouse: Equipment", "Entrepôt : Engins de manutention"], ["Handling equipment such as forklifts.", "Le matériel de manutention, comme les chariots élévateurs."]),
  "MOD-38": M(["Warehouse: Cycle Counts", "Entrepôt : Comptages"], ["Stock counts and their differences.", "Les comptages de stock et leurs écarts."]),
  "MOD-39": M(["Fleet: Vehicles", "Flotte : Véhicules"], ["The vehicles and their papers.", "Les véhicules et leurs papiers."]),
  "MOD-40": M(
    ["Fleet: Vehicle Compliance", "Flotte : Assurances et visites techniques"],
    ["Insurance, inspections and other dated vehicle costs.", "Assurances, visites techniques et autres frais datés des véhicules."],
  ),
  "MOD-41": M(["Fleet: Work Orders", "Flotte : Ordres de réparation"], ["Repairs and maintenance on vehicles.", "Les réparations et l'entretien des véhicules."]),
  "MOD-42": M(["Fleet: Dispatch", "Flotte : Affectation des véhicules"], ["Which vehicle and driver take which trip.", "Quel véhicule et quel chauffeur font quel trajet."]),
  "MOD-43": M(["Fleet: Fuel Log", "Flotte : Suivi du carburant"], ["Fuel bought and kilometres driven.", "Le carburant acheté et les kilomètres parcourus."]),
  "MOD-44": M(["Fleet: Driver Licences", "Flotte : Permis de conduire"], ["Drivers and their licences.", "Les chauffeurs et leurs permis."]),
  "MOD-45": M(["Fleet: Incidents", "Flotte : Incidents"], ["Accidents, damage and the claims that follow.", "Les accidents, dégâts et réclamations qui suivent."]),

  // ── Fulfil: Costing (platform 0147) ──────────────────────────────────────
  "MOD-46": M(["Costing: Costing", "Coûts : Chiffrages"], ["Cost sheets for a file before it is billed.", "Les fiches de prix de revient d'un dossier avant facturation."]),
  "MOD-47": M(["Costing: Cost Tracking", "Coûts : Suivi des coûts"], ["Actual costs on each file as they come in.", "Les coûts réels de chaque dossier au fil de l'eau."]),
  "MOD-48": M(
    ["Costing: Project Cost Reconciliation", "Coûts : Rapprochement des coûts projet"],
    ["Compares the costed figures with what was really spent.", "Compare les coûts prévus avec ce qui a vraiment été dépensé."],
  ),
  "MOD-76": M(["Costing: Budget Reconciliation", "Coûts : Prévu et réel par dossier"], ["Budgets against actual spending.", "Les budgets face aux dépenses réelles."]),

  // ── Transact: Billing, Payments, Accounting, Treasury (17/12/2026) ────────
  "MOD-49": M(
    ["Payments: Payment Requests and Cash Advances", "Décaissements : Demandes de décaissement et avances à justifier"],
    ["Payment requests, and the cash advances paid out against them.", "Les demandes de décaissement, et les avances à justifier versées en réponse."],
    { full: ["Also pay out cash.", "Aussi décaisser les fonds."] },
  ),
  "MOD-50": M(["Billing: Proformas & Deposits", "Facturation : Avances clients"], ["Proformas and the deposits clients pay against them.", "Les avances versées par les clients, et les proformas auxquelles elles répondent."]),
  "MOD-51": M(["Billing: Invoices", "Facturation : Factures"], ["Final invoices and credit notes.", "Les factures définitives et les avoirs."]),
  "MOD-52": M(["Billing: Invoice Ageing", "Facturation : Balance âgée"], ["What clients owe and the payments received: the Ageing view of Invoices.", "Ce que les clients doivent et les paiements reçus : la vue Balance âgée des factures."]),
  "MOD-53": M(["Treasury: Financing", "Trésorerie : Emprunts et prêts"], ["Loans and other financing, and their repayments.", "Les emprunts, les prêts et leurs remboursements."]),
  "MOD-54": M(["Accounting: Assets", "Comptabilité : Immobilisations"], ["Fixed assets and their depreciation.", "Les immobilisations et leurs amortissements."]),
  "MOD-55": M(["Accounting: Journals", "Comptabilité : Journaux"], ["Journal entries in the OHADA chart.", "Les écritures comptables selon le plan OHADA."]),
  "MOD-56": M(["Accounting: General Ledger", "Comptabilité : Grand livre"], ["The general ledger and the balances behind every report.", "Le grand livre et les soldes derrière chaque rapport."]),
  "MOD-57": M(["Accounting: Income Statement", "Comptabilité : Compte de résultat"], ["The income statement.", "Le compte de résultat."]),
  "MOD-58": M(["Accounting: Profit & Loss", "Comptabilité : Pertes et profits"], ["The profit and loss view.", "La vue des pertes et profits."]),
  "MOD-59": M(["Accounting: Statements", "Comptabilité : États financiers"], ["The statutory statements and the year-end close.", "Les états financiers et la clôture de l'exercice."]),
  "MOD-77": M(["Payments: Outflows", "Décaissements : Sorties de fonds"], ["Money that left the company, by family.", "L'argent sorti de l'entreprise, par famille."]),
  // New on 17/12/2026 (platform 0148). Their screens arrive with PR 4 of the
  // Transact restructure; the grants are set now so nobody loses access then.
  "MOD-82": M(
    ["Treasury: Transfers", "Trésorerie : Virements internes"],
    ["Moving the company's own money between its accounts, through an approval chain.", "Les virements des fonds de l'entreprise entre ses comptes, après approbation."],
    { approve: ["Also approve a transfer.", "Aussi approuver un virement."] },
  ),
  "MOD-83": M(
    ["Treasury: Reconciliation", "Trésorerie : Rapprochement"],
    ["Bank statements matched to the ledger, and cash counts.", "Les relevés bancaires rapprochés du grand livre, et les comptages de caisse."],
  ),

  // ── Empower ────────────────────────────────────────────────────────────
  "MOD-11": M(["People & HR: Recruitment", "Personnel & RH : Recrutement"], ["Vacancies, candidates and interviews.", "Les postes ouverts, candidats et entretiens."]),
  "MOD-12": M(["People & HR: Contracts", "Personnel & RH : Contrats"], ["Employment contracts and their terms.", "Les contrats de travail et leurs conditions."]),
  "MOD-13": M(["People & HR: Appraisals", "Personnel & RH : Évaluations"], ["Appraisals and their objectives.", "Les évaluations et leurs objectifs."]),
  "MOD-14": M(["People & HR: Attendance", "Personnel & RH : Présences"], ["Clock-ins and the attendance record.", "Les pointages et le registre de présence."]),
  "MOD-15": M(["People & HR: Leave", "Personnel & RH : Congés et missions"], ["Leave requests and allowances.", "Les demandes de congé et de mission."]),
  "MOD-16": M(
    ["People & HR: Procedures & Onboarding", "Personnel & RH : Procédures et intégration"],
    ["Procedures, house rules and onboarding.", "Les procédures, le règlement intérieur et l'intégration."],
  ),
  "MOD-17": M(["People & HR: Payroll", "Personnel & RH : Paie"], ["Payroll runs, pay slips and deductions.", "Les paies, bulletins de salaire et retenues."]),
  "MOD-18": M(["People & HR: Training & SOPs", "Personnel & RH : Formations et procédures"], ["Training sessions and who attended.", "Les sessions de formation et leurs participants."]),
  "MOD-19": M(["People & HR: Talent Pool", "Personnel & RH : Vivier de talents"], ["The talent pool and succession plans.", "Le vivier de talents et les plans de succession."]),
  "MOD-71": M(["People & HR: Discipline", "Personnel & RH : Discipline"], ["Queries and sanctions.", "Les demandes d'explication et les sanctions."]),

  // ── Configure ──────────────────────────────────────────────────────────
  "MOD-01": M(["Master Data: Corporate Entities", "Données de base : Entités juridiques"], ["The companies in the group and their details.", "Les sociétés du groupe et leurs informations."]),
  "MOD-02": M(
    ["People & HR: Employees", "Personnel & RH : Employés"],
    ["Employee records and the organisation chart.", "Les fiches des employés et l'organigramme."],
  ),
  "MOD-03": M(["Master Data: Clients", "Données de base : Clients"], ["Client records and their contacts.", "Les fiches clients et leurs contacts."]),
  "MOD-04": M(["Master Data: Suppliers", "Données de base : Fournisseurs"], ["Supplier and partner records.", "Les fiches fournisseurs et partenaires."]),
  // Its own key since 10/12/2026 (USR-02): it rode MOD-29, so anyone who could
  // work on a file could also change the service types every file is built on.
  "MOD-79": M(
    ["Master Data: Service Types", "Données de base : Types de service"],
    [
      "The service types files, costings and quotes are built on, and the form each one asks for.",
      "Les types de service sur lesquels reposent les dossiers, les coûts et les devis, et le formulaire de chacun.",
    ],
  ),
  // Its own key since 29/12/2026: these lists rode MOD-05 and MOD-10, so whoever
  // could price a line could also change the regimes and documents every file uses.
  "MOD-84": M(
    ["Master Data: Operating Standards", "Données de base : Référentiels d'exploitation"],
    [
      "The lists every form picks from: customs regimes, containers, documents, units, carriers.",
      "Les listes proposées par chaque formulaire : régimes douaniers, conteneurs, documents, unités, transporteurs.",
    ],
  ),
  "MOD-05": M(["Master Data: Financial Dictionary", "Données de base : Catalogue des frais"], ["The cost and revenue items used across the product.", "Les lignes de coûts et de produits utilisées partout."]),
  "MOD-05B": M(
    ["Master Data: Financial Dictionary Recycle Bin", "Données de base : Corbeille du catalogue des frais"],
    ["Restores or removes for good the items deleted from the dictionary.", "Restaure ou supprime définitivement les lignes supprimées du catalogue."],
  ),
  "MOD-06": M(["Accounting: Chart of Accounts", "Comptabilité : Plan comptable"], ["The chart of accounts.", "Le plan comptable."]),
  "MOD-07": M(["Accounting: Tax Center", "Comptabilité : Déclarations fiscales"], ["Tax returns, rates and jurisdictions.", "Les déclarations, taux et pays d'imposition."]),
  "MOD-08": M(["Master Data: Currencies", "Données de base : Devises"], ["Currencies and exchange rates.", "Les devises et les taux de change."]),
  "MOD-09": M(
    ["Master Data: Treasury", "Données de base : Comptes de trésorerie"],
    ["Bank and cash accounts, their reconciliation, and payment gateways.", "Les comptes bancaires et de caisse, leur rapprochement et les passerelles de paiement."],
  ),
  "MOD-10": M(["Master Data: Expense Rates", "Données de base : Tarifs"], ["Standard rates for expenses, and the rates of each carrier.", "Les tarifs standard des frais et les tarifs de chaque transporteur."]),
  "MOD-63": M(["Settings & Admin: Scheduled Reports", "Paramètres et administration : Rapports planifiés"], ["Reports, and the reports sent on a schedule.", "Les rapports, et ceux envoyés selon un calendrier."]),
  "MOD-64": M(
    ["Library: Documents & Signatures", "Bibliothèque : Documents et signatures"],
    ["The document vault and electronic signatures.", "Le coffre de documents et les signatures électroniques."],
    { approve: ["Also certify documents.", "Aussi certifier des documents."] },
  ),
  "MOD-65": M(["Control: Compliance Flags", "Contrôle interne : Alertes de conformité"], ["Documents and records that break a compliance rule.", "Les documents et fiches qui enfreignent une règle de conformité."]),
  "MOD-66": M(["Library: Document Verification", "Bibliothèque : Vérification des documents"], ["Checks that a document's QR code matches the original.", "Vérifie que le code QR d'un document correspond à l'original."]),
  "MOD-73": M(["Library: File Repository", "Bibliothèque : Dépôt de fichiers"], ["The file repository behind the vault.", "Le dépôt de fichiers derrière le coffre."]),
  "MOD-75": M(["Control", "Contrôle interne"], ["The Control area itself.", "L'espace Contrôle interne lui-même."]),
  "MOD-67": M(
    ["Control: Users & Roles", "Contrôle interne : Utilisateurs et rôles"],
    ["Users, roles, approvals, workflows and who may open what.", "Les utilisateurs, rôles, approbations, flux de travail et qui peut ouvrir quoi."],
    { approve: ["Also change people's access.", "Aussi modifier les accès des personnes."] },
  ),
  "MOD-68": M(["Control: Sessions", "Contrôle interne : Sessions"], ["Who is signed in, and signing a session out.", "Qui est connecté, et déconnecter une session."]),
  "MOD-69": M(["Control: Audit Log", "Contrôle interne : Journal d'audit"], ["The record of who did what, which cannot be changed.", "L'historique de qui a fait quoi, qui ne peut pas être modifié."]),
  "MOD-70": M(["Settings & Admin", "Paramètres et administration"], ["The company's settings, appearance and integrations.", "Les paramètres, l'apparence et les intégrations de l'entreprise."]),
  // Its own key since 15/12/2026 (D1, WS-01): the website rode MOD-29, so every
  // Operations user could publish pages and the Super Admin could not.
  "MOD-80": M(
    ["Website", "Site web"],
    [
      "The public website: its pages, articles, theme, wording, documents and AI profile.",
      "Le site web public : ses pages, articles, thème, textes, documents et profil IA.",
    ],
  ),
  "MOD-81": M(
    ["Help Center: Video Viewers", "Centre d'aide : Spectateurs des vidéos"],
    [
      "See who opened each training video, how many times, how long they watched it and who has not opened it yet.",
      "Voir qui a ouvert chaque vidéo de formation, combien de fois, combien de temps il l'a regardée et qui ne l'a pas encore ouverte.",
    ],
  ),
};

/** The five Smart Comms tabs, in the order the tab bar draws them. */
const SMART_COMMS_TABS = [
  { key: "MOD-64T", route: "/comms", label: "Chat" },
  { key: "MOD-72", route: "/comms/mail", label: "Mail" },
  { key: "MOD-64C", route: "/comms/clients", label: "Client Inbox" },
  { key: "MOD-64V", route: "/comms/calls", label: "Calls" },
  { key: "MOD-64S", route: "/comms/setup", label: "Email Setup" },
];

/** `{ name, name_fr, about, about_fr, levels }` for one key, or null. */
function moduleText(key) {
  const hit = MODULE_NAMES[String(key || "").toUpperCase()];
  if (!hit) return null;
  const levels = {};
  for (const [level, [en, fr]] of Object.entries(hit.levels || {})) levels[level] = { en, fr };
  return { name: hit.name[0], name_fr: hit.name[1], about: hit.about[0], about_fr: hit.about[1], levels };
}

module.exports = { MODULE_NAMES, SMART_COMMS_TABS, moduleText };
