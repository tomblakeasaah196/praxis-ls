"use strict";
/* global window, performance, requestAnimationFrame */
/**
 * Praxis LS, Library: La bibliothèque (doc/manual/library.md, Documents and Trash).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape follows the chapter: the Documents list, its tiles and areas; finding a document by its number and
 * opening it; versions; Upload Documents; Remove and its confirmation; the Activity view; the Trash, Restore and
 * Delete for Good, and the Trash as the Accountant sees it; then the list on a phone. Josiane Ekambi, the Super
 * Admin, in TEST, on the sample `ground.ensureLibraryData` files; Lydie Abena, the Accountant, for one shot.
 *
 * Every shot starts from the same Library: `fresh` deletes the take's upload, puts back what a take removed,
 * makes the Trash's two rows again and puts the activity back on its days (`ground.resetLibraryTakes`).
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["josiane", "lydie"].map(emailOf);
const fresh = () => ground.resetLibraryTakes(() => {});

/** The file Josiane uploads on camera: a one-page PDF, made once on this machine. */
const UPLOAD = path.join(os.tmpdir(), "praxis-video", "customs-brokerage-agreement-2027.pdf");
async function makeUpload() {
  if (fs.existsSync(UPLOAD)) return;
  fs.mkdirSync(path.dirname(UPLOAD), { recursive: true });
  const PDFDocument = require("pdfkit");
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 72 });
    const out = fs.createWriteStream(UPLOAD);
    out.on("finish", resolve);
    out.on("error", reject);
    doc.pipe(out);
    doc.fontSize(22).text("Customs Brokerage Agreement 2027").moveDown().fontSize(12).text("Sample document for the Help Center. Not a real paper.");
    doc.end();
  });
}

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
/** A document in the list, by the start of its name (the row's accessible name runs on with its type and day). */
const row = (s, name) => s.page.getByRole("button", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`) }).first();
const radio = (s, group, name) => s.page.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true });
const tile = (s, name) => s.page.getByRole("button", { name: `Open ${name}`, exact: true });
const trashRow = (s, name) => s.page.getByRole("row", { name: new RegExp(`^${name}`) }).first();
const dlg = (s) => s.page.getByRole("dialog").last();

/** Slide a row that scrolls sideways (the phone's tiles) until `loc` is in view, as a swipe would. */
async function swipeTo(s, loc, ms = 900) {
  await loc.waitFor({ state: "attached", timeout: 15000 });
  await loc.evaluate(async (el, D) => {
    let sc = el.parentElement;
    while (sc && !(sc.scrollWidth > sc.clientWidth + 2 && /(auto|scroll)/.test(window.getComputedStyle(sc).overflowX))) sc = sc.parentElement;
    if (!sc) return;
    const to = Math.min(sc.scrollWidth - sc.clientWidth, el.offsetLeft - sc.offsetLeft - 16);
    const from = sc.scrollLeft;
    const t0 = performance.now();
    await new Promise((done) => {
      const step = (t) => {
        const k = Math.min(1, (t - t0) / D);
        sc.scrollLeft = from + (to - from) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
        if (k < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
  }, ms);
  await s.wait(0.3);
}

module.exports = {
  id: "lib1-library",
  file: "Praxis-LS-11-Bibliotheque-FR-EN",
  meta: { title: "Praxis LS · La bibliothèque / The Library", artist: "JBS Praxis" },
  help: { title: { fr: "La bibliothèque", en: "The Library" }, series: "Library" },
  opening: {
    eyebrow: "Formation Praxis LS · Library",
    title: "La bibliothèque",
    subtitle: "Documents · Trash",
    english: "The Library: Documents and Trash",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Library",
    title: "Merci",
    subtitle: "Chaque document, au même endroit",
    english: "Thank you. Every document, in one place",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast, the TEST sample data and the Library's own files. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ensureMasterDataParties(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.resetLibraryTakes(log);
    await makeUpload();
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la vidéo sur la bibliothèque, «Library» : tous les documents classés dans Praxis, au même endroit.",
            en: "Welcome to the video about the Library: every document filed in Praxis, in one place." },
          { fr: "Nous verrons comment trouver un document, l'ouvrir, en déposer un, le retirer, et le récupérer dans la corbeille.",
            en: "We will see how to find a document, open it, upload one, remove it, and get it back from the Trash." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Josiane Ekambi, l'administratrice, puis un instant Lydie Abena, la comptable. Les personnes et les données sont fictives.",
            en: "We follow Josiane Ekambi, the administrator, then briefly Lydie Abena, the accountant. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "La liste des documents",
      en: "The Documents list",
      shots: [{
        kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Documents» liste les documents que vous pouvez ouvrir, du plus récent au plus ancien. Celui que vous choisissez s'ouvre à côté.",
            en: "Documents lists the documents you may open, newest first. The one you pick opens beside the list.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("heading", { name: "Documents", level: 1 })); } },
          { fr: "Chacun y figure une seule fois, sous le nom de sa fiche : son type, son numéro, et à qui il appartient.",
            en: "Each one is listed once, under the name of its record: its type, its number, and who it belongs to.",
            do: (s) => soft(s, row(s, "Business Licence / RCCM RC/DLA/1948/B/0012")) },
          { fr: "Ce que vous voyez suit vos autres accès : une fiche de paie suit la paie, le papier d'un client suit les clients.",
            en: "What you see follows your other access: a payslip follows Payroll, a client's paper follows Clients." },
          { fr: "Les tuiles comptent les documents. «Expiring Soon» ne garde que ceux qui expirent bientôt.",
            en: "The tiles count the documents. Expiring Soon keeps only the ones expiring soon.",
            do: async (s) => { await s.click(tile(s, "Expiring Soon")); await s.wait(1); } },
          { fr: "«All» enlève tous les filtres.",
            en: "All clears every filter.",
            do: async (s) => { await s.click(tile(s, "All")); await s.wait(0.6); } },
          { fr: "Les zones rangent chaque document dans une partie de l'activité. «HR» garde les papiers du personnel.",
            en: "The areas place each document in a part of the business. HR keeps the staff papers.",
            do: async (s) => { await s.click(radio(s, "Area", "HR")); await s.wait(1); } },
          { fr: "Rien n'est classé deux fois : ce qui est déposé sur une fiche, un client, une société, un dossier d'opérations, apparaît ici tout seul.",
            en: "Nothing is filed twice: what is filed on a record, a client, a company, an operations file, appears here by itself.",
            do: async (s) => { await s.click(radio(s, "Area", "All")); await s.wait(0.8); await soft(s, row(s, "Bill of Lading SBX-2026-0001")); } },
        ],
      }],
    },

    {
      name: "Trouver et ouvrir un document",
      en: "Finding and opening a document",
      shots: [{
        kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Josiane cherche une licence par son numéro. La recherche lit aussi le nom du document et le client ou le fournisseur.",
            en: "Josiane looks for a licence by its number. Search also reads the document's name and the client or supplier.",
            do: (s) => s.type(s.page.getByRole("textbox", { name: "Search name, number or party" }), "RC/DLA/1948/B/0012") },
          { fr: "Un numéro exact ouvre le document tout de suite, avec son aperçu.",
            en: "An exact number opens the document at once, with its preview.",
            do: async (s) => { await s.wait(1.2); await soft(s, s.page.getByRole("heading", { name: /^Business Licence \/ RCCM RC\/DLA\/1948/, level: 2 })); } },
          { fr: "«Download» l'enregistre sous le nom que montre la liste. «Open Record» ouvre la fiche du client.",
            en: "Download saves it under the name the list shows. Open Record opens the client's record.",
            do: async (s) => { await soft(s, btn(s, "Download")); await s.wait(0.8); await soft(s, btn(s, "Open Record")); } },
          { fr: "Sous l'aperçu : à quoi il appartient, son numéro, son fichier, et sa date d'expiration.",
            en: "Under the preview: what it belongs to, its number, its file, and its expiry date.",
            do: async (s) => { const t = s.page.getByText("Expiry Date", { exact: true }).first(); await bring(s, t); await soft(s, t); } },
          { fr: "Pour l'administratrice, «Activity» dit qui l'a ouvert ou téléchargé. Lydie, la comptable, l'a téléchargé il y a quelques jours.",
            en: "For the administrator, Activity says who opened or downloaded it. Lydie, the accountant, downloaded it a few days ago.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Activity", level: 3 }); await bring(s, h); await soft(s, s.page.getByText(/Downloaded · Lydie Abena/).first()); } },
          { fr: "Un document peut avoir plusieurs versions. Josiane ouvre le tarif du port pour 2027.",
            en: "A document can have several versions. Josiane opens the port tariff for 2027.",
            do: async (s) => {
              await s.type(s.page.getByRole("textbox", { name: "Search name, number or party" }), "Port Tariff");
              await s.wait(1);
              await s.click(row(s, "Port Tariff 2027"));
            } },
          { fr: "«Versions» les liste, la plus récente d'abord. Un clic sur une ancienne la montre.",
            en: "Versions lists them, newest first. A click on an older one shows it.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Versions", level: 3 }); await bring(s, h); await soft(s, s.page.getByRole("button", { name: /^Version 1/ })); } },
          { fr: "«Upload New Version» en dépose une nouvelle. Elle prend la place de l'ancienne dans la liste, et l'ancienne reste dans les versions.",
            en: "Upload New Version adds a new one. It takes the old one's place in the list, and the old one stays under Versions.",
            do: async (s) => { const b = btn(s, "Upload New Version"); await bring(s, b); await soft(s, b); } },
        ],
      }],
    },

    {
      name: "Déposer des documents",
      en: "Uploading documents",
      shots: [{
        kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Upload Documents» classe de nouveaux fichiers.",
            en: "Upload Documents files new documents.",
            do: async (s) => { await s.click(btn(s, "Upload Documents")); await s.wait(0.8); } },
          { fr: "Sous «Files», Josiane choisit un fichier : un contrat avec un commissionnaire en douane. Chaque fichier montre un aperçu et sa progression.",
            en: "Under Files, Josiane chooses a file: a contract with a customs broker. Each file shows a preview and its progress.",
            do: async (s) => {
              const pick = dlg(s).getByRole("button", { name: /^Choose a file or drag it here/ });
              await s.hover(pick);
              const [chooser] = await Promise.all([s.page.waitForEvent("filechooser"), pick.click()]);
              await chooser.setFiles(UPLOAD);
              await s.wait(0.8);
            } },
          { fr: "«Belongs To» dit à quoi il appartient. «No Record» le classe dans la bibliothèque seule. Une fiche le classe aussi dans ses papiers.",
            en: "Belongs To says what it belongs to. No Record files it on the Library alone. A record files it among its papers too.",
            do: (s) => soft(s, dlg(s).getByRole("combobox", { name: "Belongs To" })) },
          { fr: "Pour un fichier de la bibliothèque seule, il faut une zone. Josiane choisit «Operations».",
            en: "A file of the Library alone needs an area. Josiane chooses Operations.",
            do: async (s) => {
              await s.click(dlg(s).getByRole("combobox", { name: "Area" }));
              await s.wait(0.5);
              await s.click(s.page.getByRole("option", { name: "Operations", exact: true }));
            } },
          { fr: "Puis un titre, et des mots-clés pour le retrouver.",
            en: "Then a title, and tags to find it by.",
            do: async (s) => {
              await s.type(dlg(s).getByRole("textbox", { name: "Title", exact: true }), "Customs Brokerage Agreement 2027");
              await s.type(dlg(s).getByRole("textbox", { name: "Tags", exact: true }), "customs, contract");
            } },
          { fr: "«Upload». Chaque fichier montre sa progression. Quand tout est arrivé, la fenêtre se ferme et un message le dit.",
            en: "Upload. Each file shows its progress. When everything is in, the window closes and a message says so.",
            do: async (s) => { await s.click(btn(s, "Upload", dlg(s))); await soft(s, s.page.getByText("Customs Brokerage Agreement 2027 is in the Library.").first(), 8000); } },
          { fr: "Le voici en tête de la liste, dans «Operations».",
            en: "Here it is at the top of the list, under Operations.",
            do: async (s) => { await s.wait(1.2); await soft(s, row(s, "Customs Brokerage Agreement 2027"), 8000); } },
        ],
      }],
    },

    {
      name: "Retirer un document",
      en: "Removing a document",
      shots: [{
        kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        lines: [
          { fr: "Le fournisseur Maersk a une nouvelle carte de contribuable. Josiane coche l'ancienne.",
            en: "The supplier Maersk has a new taxpayer card. Josiane ticks the old one.",
            do: (s) => s.click(s.page.getByRole("checkbox", { name: "Select Taxpayer Card (NIU) M0198MSK0001 · Maersk Cameroun" })) },
          { fr: "Seuls les documents que vous pouvez retirer ont une case. «Remove» dit combien sont cochés.",
            en: "Only the documents you may remove have a tick box. Remove says how many are ticked.",
            do: (s) => soft(s, btn(s, "Remove 1")) },
          { fr: "La confirmation dit ce qui suit : le papier quitte aussi l'onglet «Documents» du fournisseur, et sa conformité est vérifiée à nouveau.",
            en: "The confirmation says what follows: the paper leaves the supplier's Documents tab too, and its compliance is checked again.",
            do: async (s) => { await s.click(btn(s, "Remove 1")); await s.wait(0.8); await soft(s, dlg(s).getByText(/leaves the supplier's Documents tab/)); } },
          { fr: "Il attend trente jours dans la corbeille, où il peut être restauré. Josiane confirme.",
            en: "It waits thirty days in the Trash, where it can be restored. Josiane confirms.",
            do: async (s) => { await soft(s, dlg(s).getByText(/waits 30 days in the Trash/)); await s.wait(0.6); await s.click(btn(s, "Remove", dlg(s))); await s.wait(1); } },
          { fr: "Un document de comptabilité, de paie ou signé est signalé comme pièce légale, que la loi demande de garder. Vous pouvez quand même le retirer.",
            en: "An accounting, payroll or signed document is flagged as a legal record, which the law asks you to keep. You may still remove it." },
        ],
      }],
    },

    {
      name: "L'activité",
      en: "The Activity view",
      shots: [{
        kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Activity» montre qui a ouvert, téléchargé ou déposé quoi. Elle est réservée aux administrateurs du coffre : le «Super Admin» et le «CEO».",
            en: "Activity shows who opened, downloaded or uploaded what. It is for the vault administrators: the Super Admin and the CEO.",
            do: async (s) => { await s.click(radio(s, "Document View", "Activity")); await s.wait(1); } },
          { fr: "«Downloaded» ne garde que les téléchargements : Brice, Lydie et Arlette ces derniers jours.",
            en: "Downloaded keeps only the downloads: Brice, Lydie and Arlette in the last few days.",
            do: async (s) => { await s.click(radio(s, "Activity", "Downloaded")); await s.wait(1); } },
          { fr: "Une ligne ouvre son document.",
            en: "A line opens its document.",
            do: async (s) => { await s.click(row(s, "Bill of Lading SBX-2026-0001")); await s.wait(1.2); } },
          { fr: "Celui qui a déposé un fichier voit aussi sa propre activité.",
            en: "Whoever uploaded a file also sees its own activity.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Activity", level: 3 }); await bring(s, h); await soft(s, h); } },
        ],
      }],
    },

    {
      name: "La corbeille",
      en: "The Trash",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Trash» garde ce qui a été retiré, pendant trente jours.",
              en: "Trash keeps what was removed, for thirty days.",
              do: async (s) => { await s.click(s.page.getByRole("link", { name: "Trash", exact: true })); await s.wait(1); } },
            { fr: "Chaque ligne dit d'où le document a été retiré, par qui, quand, et combien de jours il lui reste.",
              en: "Each row says where the document was removed from, by whom, when, and how many days it has left.",
              do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Days Left" })) },
            { fr: "«Restore» le remet exactement où il était. Josiane remet le tarif 2025 dans la bibliothèque.",
              en: "Restore puts it back exactly where it was. Josiane puts the 2025 tariff back in the Library.",
              do: async (s) => { await s.click(btn(s, "Restore", trashRow(s, "Port Tariff 2025"))); await s.wait(1.2); } },
            { fr: "«Delete for Good» le supprime tout de suite. La confirmation le dit : il ne pourra plus être restauré.",
              en: "Delete for Good deletes it at once. The confirmation says so: it can no longer be restored.",
              do: async (s) => { await s.click(btn(s, "Delete for Good", trashRow(s, "Business Licence / RCCM PAT/DLA/2023/0877"))); await s.wait(0.8); await soft(s, dlg(s)); } },
            { fr: "La licence de 2023 ne sert plus. Josiane confirme.",
              en: "The 2023 licence is no longer needed. Josiane confirms.",
              do: async (s) => { await s.click(btn(s, "Delete for Good", dlg(s))); await s.wait(1.2); } },
            { fr: "Chaque nuit, Praxis supprime pour de bon ce qui est dans la corbeille depuis trente jours, sans rien demander.",
              en: "Every night, Praxis deletes for good what has been in the Trash for thirty days, without asking." },
          ],
        },
        {
          kind: "desktop", as: "lydie", start: "/library/trash", env: "sandbox", ground: fresh,
          lines: [
            { fr: "Lydie Abena, la comptable, ne voit dans la corbeille que ce qu'elle peut retirer : les papiers des fournisseurs et de vos sociétés.",
              en: "Lydie Abena, the accountant, sees in the Trash only what she may remove: the papers of suppliers and of your companies.",
              do: async (s) => { await s.wait(0.8); await soft(s, trashRow(s, "Business Licence / RCCM PAT/DLA/2023/0877")); } },
            { fr: "Le tarif retiré de la bibliothèque n'y est pas, et «Delete for Good» reste à l'administratrice.",
              en: "The tariff removed from the Library is not there, and Delete for Good stays with the administrator.",
              do: (s) => soft(s, btn(s, "Restore")) },
          ],
        },
      ],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "josiane", start: "/library/documents", env: "sandbox", ground: fresh,
        label: { eyebrow: "Sur téléphone · On the phone", title: "Josiane Ekambi", subtitle: "Library" },
        lines: [
          { fr: "Sur un téléphone, la liste remplit l'écran. Les tuiles forment une rangée que l'on fait glisser.",
            en: "On a phone, the list fills the screen. The tiles are one row you swipe sideways.",
            do: async (s) => { await s.wait(0.6); await swipeTo(s, tile(s, "Signed")); await s.wait(0.6); await swipeTo(s, tile(s, "All")); } },
          { fr: "Josiane touche le certificat d'assurance de l'entrepôt, qui expire bientôt.",
            en: "Josiane taps the warehouse insurance certificate, which expires soon.",
            do: async (s) => { const r = row(s, "Warehouse Insurance Certificate"); await bring(s, r); await s.click(r); await s.wait(1); } },
          { fr: "Il s'ouvre en plein écran, avec son aperçu, «Download» et «Upload New Version».",
            en: "It opens full screen, with its preview, Download and Upload New Version.",
            do: (s) => s.wait(1.5) },
          { fr: "«Close» la ramène à la liste.",
            en: "Close takes her back to the list.",
            do: async (s) => { await s.click(btn(s, "Close", dlg(s))); await s.wait(0.6); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la bibliothèque.",
            en: "That wraps up the Library." },
          { fr: "Vous savez trouver un document, l'ouvrir, en déposer un, le retirer, et le récupérer dans la corbeille dans les trente jours.",
            en: "You know how to find a document, open it, upload one, remove it, and get it back from the Trash within thirty days." },
          { fr: "Ce qui est déposé sur une fiche y apparaît tout seul : inutile de le classer deux fois.",
            en: "What is filed on a record appears there by itself: no need to file it twice." },
          { fr: "La suite, c'est le travail de tous les jours. Merci d'avoir regardé.",
            en: "Next comes the everyday work. Thank you for watching." },
        ],
      }],
    },
  ],
};
