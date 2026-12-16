"use strict";
/**
 * Praxis LS, Settings & Admin: Votre entreprise, à son image (doc/manual/settings-admin.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * Asked for by JBS Praxis on 16/12/2026, after the chapter merged (#874), with the shape of the chapter: the
 * eight tabs in their order, and who sees what. Josiane Ekambi, the administrator, keeps the company's setup;
 * Brice Mbarga, from Operations, shows that everyone else meets Calls alone.
 *
 * The filming copy's Smart LS look is never changed for real (the owner's rule for this area): Appearance,
 * Login Screen, App & PWA and the website are shown and pointed at, and nothing there is saved or published.
 * The one thing a take writes is a starting number in TEST, and `fresh` takes it away again, so a shot can be
 * filmed on its own.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog, tour } = require("../helpers");

const PEOPLE = ["josiane", "brice"].map(emailOf);
const fresh = () => ground.resetSettingsTakes(() => {});

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
/** A Settings & Admin tab in the ribbon's second row. */
const hubTab = (s, name) => s.page.getByRole("navigation", { name: /sections$/ }).getByRole("link", { name, exact: true }).first();
const box = (s, name) => s.page.getByRole("textbox", { name, exact: true }).first();
const words = (s, w) => s.page.getByText(w, { exact: true }).first();
/** The confirm and prompt windows of `useConfirm` and `usePrompt`. */
const ask = (s, name) => s.page.getByRole("alertdialog", { name }).or(s.page.getByRole("dialog", { name })).last();

module.exports = {
  id: "set1-settings-admin",
  file: "Praxis-LS-12-Parametres-Administration-FR-EN",
  meta: { title: "Praxis LS · Paramètres et administration : votre entreprise, à son image / Settings & Admin: Your Company, Your Way", artist: "JBS Praxis" },
  help: { title: { fr: "Paramètres et administration : votre entreprise, à son image", en: "Settings & Admin: Your Company, Your Way" }, series: "Settings & Admin", part: 1, parts: 1 },
  opening: {
    eyebrow: "Formation Praxis LS · Configure",
    title: "Votre entreprise, à son image",
    subtitle: "Settings & Admin",
    english: "Your company, your way: Settings & Admin",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Configure",
    title: "Merci",
    subtitle: "Votre entreprise, à son image, sur chaque écran et chaque document",
    english: "Thank you. Your company, your way, on every screen and every document",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, the cast, the TEST sample data, the website switched on, no starting number left. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
    await ground.ensureSettingsData(log);
    await ground.ready(PEOPLE);
    await ground.resetSecurity(PEOPLE);
    await ground.resetSettingsTakes(log);
    log("ground ready");
  },

  chapters: [
    {
      name: "Bienvenue",
      en: "Welcome",
      shots: [{
        kind: "card", card: "opening",
        lines: [
          { fr: "Bienvenue dans la vidéo sur «Settings & Admin», les paramètres de votre entreprise.",
            en: "Welcome to the video about Settings & Admin, your company's settings." },
          { fr: "C'est ici que Praxis prend les couleurs de votre entreprise : ses écrans, sa page de connexion, son application et son site.",
            en: "This is where Praxis takes on your company's look: its screens, its sign-in page, its app and its website." },
          { fr: "C'est aussi ici que se règlent la numérotation et l'impression de vos documents.",
            en: "It is also where the numbering and the printing of your documents are set." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Josiane Ekambi, l'administratrice, et Brice Mbarga, des opérations. Les personnes et les données sont fictives.",
            en: "We follow Josiane Ekambi, the administrator, and Brice Mbarga, from Operations. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Les onglets, et qui les voit",
      en: "The tabs, and who sees them",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/settings/appearance", env: "sandbox", ground: fresh,
          lines: [
            { fr: "On ouvre «Settings & Admin» depuis le ruban : «Configure», puis «Settings & Admin».",
              en: "Settings & Admin opens from the ribbon: Configure, then Settings & Admin.",
              do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("button", { name: "Configure", exact: true }).first()); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: /^Settings & Admin/ }).first()); } },
            { fr: "Ses huit onglets, dans l'ordre : «Appearance», «Login Screen», «App & PWA» et «Website Pages».",
              en: "Its eight tabs, in order: Appearance, Login Screen, App & PWA and Website Pages.",
              do: (s) => tour(s, ["Appearance", "Login Screen", "App & PWA", "Website Pages"].map((n) => hubTab(s, n)), 0.45) },
            { fr: "Puis «Document Numbering», «Document Templates», «Calls» et «Module Catalogue».",
              en: "Then Document Numbering, Document Templates, Calls and Module Catalogue.",
              do: (s) => tour(s, ["Document Numbering", "Document Templates", "Calls", "Module Catalogue"].map((n) => hubTab(s, n)), 0.45) },
            { fr: "Josiane est «Super Admin» : elle voit tout, et peut tout changer.",
              en: "Josiane is a Super Admin: she sees everything, and can change it all." },
            { fr: "Attention : l'apparence, la page de connexion, l'application et le site sont les mêmes en «TEST» et en «LIVE».",
              en: "Note: the look, the sign-in page, the app and the website are the same in TEST and in LIVE.",
              do: (s) => soft(s, words(s, "Same in Test and Live.")) },
            { fr: "Chacun de ces écrans le dit en haut : «Same in Test and Live». Un enregistrement change le vrai.",
              en: "Each of these screens says so at the top: Same in Test and Live. A save changes the real one." },
          ],
        },
        {
          kind: "desktop", as: "brice", start: "/settings", env: "sandbox",
          lines: [
            { fr: "Brice, des opérations, ouvre «Settings & Admin». Il n'y voit que «Calls».",
              en: "Brice, from Operations, opens Settings & Admin. All he sees there is Calls.",
              do: async (s) => { await s.wait(0.8); await soft(s, hubTab(s, "Calls")); } },
            { fr: "Les réglages d'appel de l'entreprise lui sont montrés pour information. Seul un administrateur les change.",
              en: "The company's call settings are shown to him for reference. Only an administrator changes them.",
              do: (s) => soft(s, words(s, "Company call settings are shown for reference. Only a settings administrator can change them.")) },
            { fr: "Un bouton que votre rôle ne permet pas n'est pas affiché.",
              en: "A button your role does not allow is not shown." },
          ],
        },
      ],
    },

    {
      name: "L'apparence et la page de connexion",
      en: "Appearance and the sign-in page",
      shots: [{
        kind: "desktop", as: "josiane", start: "/settings/appearance", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Appearance», c'est l'image de votre entreprise dans Praxis.",
            en: "Appearance is your company's look in Praxis.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Appearance", level: 1 })); } },
          { fr: "«Display Name» est le nom affiché partout, et sur la page de connexion.",
            en: "Display Name is the name shown everywhere, and on the sign-in page.",
            do: (s) => soft(s, box(s, "Display Name")) },
          { fr: "«Theme Mode», clair ou sombre, est l'affichage de ceux qui n'ont pas choisi le leur.",
            en: "Theme Mode, light or dark, is the look for anyone who has not chosen their own.",
            do: async (s) => { await soft(s, btn(s, "Dark")); await s.wait(0.4); await soft(s, btn(s, "Light")); } },
          { fr: "«Colours» : les couleurs de la marque, chacune en code hexadécimal, ou choisie dans la pastille.",
            en: "Colours: the brand colours, each as a hex code, or picked from the swatch.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Colours" }).first(); await bring(s, h, "start"); await soft(s, box(s, "Primary").last()); } },
          { fr: "Puis les logos, les polices, et un aperçu de l'ensemble.",
            en: "Then the logos, the fonts, and a preview of it all.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "Typography & Shape" }).first(); await bring(s, h, "start"); await s.wait(0.6); const p = s.page.getByRole("heading", { name: "Preview" }).first(); await bring(s, p); await soft(s, p); } },
          { fr: "«Save Changes» l'enregistre. L'image atteint chaque écran, la page de connexion, l'application, les documents et les emails.",
            en: "Save Changes saves it. The look reaches every screen, the sign-in page, the app, the documents and the emails.",
            do: (s) => soft(s, btn(s, "Save Changes")) },
          { fr: "Un document déjà émis garde l'image avec laquelle il a été imprimé. Josiane ne change rien aujourd'hui.",
            en: "A document already issued keeps the look it was printed with. Josiane changes nothing today." },
          { fr: "«Login Screen» règle la page avant la connexion.",
            en: "Login Screen sets the page people see before they sign in.",
            do: async (s) => { await s.click(hubTab(s, "Login Screen")); await s.wait(1.2); } },
          { fr: "Ses mots, «Headline» et «Subtext». Sa mise en page, «Centered» ou «Split», à côté de votre photo.",
            en: "Its words, Headline and Subtext. Its layout, Centered or Split, beside your picture.",
            do: async (s) => { await soft(s, box(s, "Headline")); await s.wait(0.4); await soft(s, btn(s, "Split")); } },
          { fr: "«Background Image» est cette photo, et «Show Logo» met votre logo au-dessus du formulaire.",
            en: "Background Image is that picture, and Show Logo puts your logo above the form.",
            do: (s) => soft(s, s.page.getByRole("switch", { name: "Show Logo" })) },
        ],
      }],
    },

    {
      name: "L'application installée",
      en: "The installed app",
      shots: [{
        kind: "desktop", as: "josiane", start: "/settings/pwa", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«App & PWA», c'est Praxis une fois installé sur un téléphone ou un ordinateur.",
            en: "App & PWA is Praxis once it is installed on a phone or a computer.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("tab", { name: "Icon", exact: true })); } },
          { fr: "Sur «Icon», l'image de l'icône, et son cadrage : «Zoom» et «Safe-Zone Padding».",
            en: "On Icon, the icon's picture, and its framing: Zoom and Safe-Zone Padding.",
            do: async (s) => { await soft(s, s.page.getByRole("slider", { name: "Zoom" })); await s.wait(0.4); await soft(s, s.page.getByRole("slider", { name: "Safe-Zone Padding" })); } },
          { fr: "Les aperçus montrent l'icône comme chaque téléphone la découpe. «Show the Maskable Safe Zone» dessine la partie toujours gardée.",
            en: "The previews show the icon as each phone crops it. Show the Maskable Safe Zone draws the part always kept.",
            do: async (s) => { const c = s.page.getByRole("checkbox", { name: "Show the Maskable Safe Zone" }); await bring(s, c); await soft(s, c); } },
          { fr: "«Identity» donne son nom, et le nom court sous l'icône.",
            en: "Identity gives its name, and the short name under the icon.",
            do: async (s) => { await s.click(s.page.getByRole("tab", { name: "Identity", exact: true })); await s.wait(1); } },
          { fr: "«Splash» règle l'écran de lancement, «Install» l'invitation à installer, et «Offline» les messages hors connexion.",
            en: "Splash sets the launch screen, Install the prompt to install, and Offline the messages when offline.",
            do: async (s) => { await s.click(s.page.getByRole("tab", { name: "Splash", exact: true })); await s.wait(1); await soft(s, s.page.getByRole("tab", { name: "Offline", exact: true })); } },
          { fr: "Un téléphone qui a déjà l'application prend la nouvelle icône à sa prochaine mise à jour, parfois le lendemain.",
            en: "A phone that already has the app picks up the new icon at its next update, sometimes the next day." },
        ],
      }],
    },

    {
      name: "Le site public",
      en: "The public website",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/settings/website", env: "sandbox", ground: fresh,
          lines: [
            { fr: "«Website Pages», c'est le site public de votre entreprise, page par page.",
              en: "Website Pages is your company's public website, page by page.",
              do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Pages", level: 2 })); } },
            { fr: "Chaque page dit «Draft» ou «Published». Une page en brouillon s'affiche quand même, avec le texte standard.",
              en: "Each page says Draft or Published. A draft page still shows, with the standard wording.",
              do: (s) => soft(s, s.page.getByRole("link", { name: /^Home/ }).first()) },
            { fr: "Josiane ouvre «Home». Sa carte ne tient que ce que la page montre.",
              en: "Josiane opens Home. Its card holds only what that page shows.",
              do: async (s) => { await s.click(s.page.getByRole("link", { name: /^Home/ }).first()); await s.wait(1.4); } },
            { fr: "«Photographs» : la photo de la page, d'où elle vient, et sa description pour ceux qui ne la voient pas.",
              en: "Photographs: the page's photograph, where it came from, and its description for people who cannot see it.",
              do: async (s) => { await soft(s, s.page.getByRole("combobox", { name: "Where This Photograph Came From" })); await s.wait(0.4); await soft(s, box(s, "Description (English)")); } },
            { fr: "Le bandeau, «Hero» : le surtitre, le titre, la phrase d'introduction et le bouton.",
              en: "The Hero: the eyebrow, the headline, the opening line and the button.",
              do: async (s) => { const h = box(s, "Headline"); await bring(s, h); await soft(s, h); await s.wait(0.4); await soft(s, box(s, "Opening Line")); } },
            { fr: "«Figures» : les chiffres de l'accueil. Chacun peut suivre un chiffre en direct, comme les dossiers terminés.",
              en: "Figures: the homepage figures. Each can follow a live figure, such as files completed.",
              do: async (s) => { const f = s.page.getByRole("combobox", { name: "Live Figure" }).first(); await bring(s, f); await soft(s, f); } },
            { fr: "En bas, «Search and Sharing» : ce que montrent les moteurs de recherche et les liens partagés.",
              en: "At the bottom, Search and Sharing: what search engines and shared links show.",
              do: async (s) => { const h = s.page.getByRole("heading", { name: "Search and Sharing" }).first(); await bring(s, h, "start"); await soft(s, h); } },
            { fr: "«Save» enregistre la carte. «Discard Changes» la remet comme elle était.",
              en: "Save saves the card. Discard Changes puts it back as it was.",
              do: async (s) => { await soft(s, btn(s, "Discard Changes")); await s.wait(0.4); await soft(s, btn(s, "Save")); } },
            { fr: "Pour mettre vos mots en ligne : «Publish». Praxis demande de confirmer.",
              en: "To put your words online: Publish. Praxis asks you to confirm.",
              do: async (s) => { const p = btn(s, "Publish"); await bring(s, p); await s.click(p); await s.wait(1); } },
            { fr: "«Publish Page» publie. Aujourd'hui, Josiane annule : le site reste tel quel.",
              en: "Publish Page publishes. Today, Josiane cancels: the website stays as it is.",
              do: async (s) => { const d = ask(s, /Put this page live/); await soft(s, btn(s, "Publish Page", d)); await s.wait(0.8); await s.click(btn(s, "Cancel", d)); await s.wait(0.6); } },
            { fr: "À gauche, ce que plusieurs pages partagent : «About», «Proof», «Insights», «Documents», «Social», «Theme» et «Wording».",
              en: "On the left, what several pages share: About, Proof, Insights, Documents, Social, Theme and Wording.",
              do: (s) => tour(s, ["About", "Proof", "Insights", "Wording"].map((n) => s.page.getByRole("navigation", { name: "Website Sections" }).getByRole("link", { name: n, exact: true })), 0.4) },
            { fr: "Chaque information se modifie à un seul endroit. Les certifications, par exemple, sont dans «Proof».",
              en: "Each fact is edited in one place. The certifications, for example, are in Proof.",
              do: async (s) => { await s.click(s.page.getByRole("navigation", { name: "Website Sections" }).getByRole("link", { name: "Proof", exact: true })); await s.wait(1.2); await soft(s, btn(s, "Add Certification")); } },
          ],
        },
        {
          kind: "phone", as: "josiane", start: "/settings/website", env: "sandbox",
          label: { eyebrow: "Sur téléphone · On the phone", title: "Josiane Ekambi", subtitle: "Website Pages" },
          lines: [
            { fr: "Sur son téléphone, les rubriques du site tiennent dans une seule liste, «Section».",
              en: "On her phone, the website's sections fit in one list, Section.",
              do: async (s) => { await s.wait(1.4); await soft(s, s.page.getByRole("combobox", { name: "Section" })); } },
            { fr: "Dessous, les pages, chacune avec son état.",
              en: "Below it, the pages, each with its state.",
              do: async (s) => { const l = s.page.getByRole("link", { name: /^About/ }).first(); await bring(s, l); await s.wait(0.6); } },
            { fr: "Elle touche «Home». Sa carte s'ouvre en plein écran, avec «Publish» en haut.",
              en: "She taps Home. Its card opens full screen, with Publish at the top.",
              do: async (s) => { await s.click(s.page.getByRole("link", { name: /^Home/ }).first()); await s.wait(1.6); await soft(s, btn(s, "Publish")); } },
            { fr: "Elle descend : les mêmes parties, l'une sous l'autre.",
              en: "She scrolls down: the same parts, one under the other.",
              do: async (s) => { await bring(s, box(s, "Headline"), "start"); await s.wait(1.2); } },
          ],
        },
      ],
    },

    {
      name: "La numérotation des documents",
      en: "Document numbering",
      shots: [{
        kind: "desktop", as: "josiane", start: "/settings/numbering", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Document Numbering» décide comment se lit le numéro de chaque document.",
            en: "Document Numbering decides how each document's number reads.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("combobox", { name: "Document Type" })); } },
          { fr: "Josiane choisit «Final Invoice», la facture définitive.",
            en: "Josiane picks Final Invoice.",
            do: async (s) => { const c = s.page.getByRole("combobox", { name: "Document Type" }); await s.hover(c); await c.selectOption({ label: "Final Invoice" }); await s.wait(1.2); } },
          { fr: "Un numéro, c'est le préfixe de la société, puis le code, l'année et le compteur.",
            en: "A number is the company's prefix, then the code, the year and the counter.",
            do: (s) => soft(s, s.page.getByRole("cell", { name: /^SLS-INV-/ }).first()) },
          { fr: "«Code», «Padding» pour le nombre de chiffres, «Reset» pour repartir de un chaque année, et «Separator».",
            en: "Code, Padding for the number of digits, Reset to start again from one each year, and Separator.",
            do: (s) => tour(s, [box(s, "Code"), s.page.getByRole("spinbutton", { name: "Padding" }), s.page.getByRole("combobox", { name: "Reset" }), box(s, "Separator")], 0.4) },
          { fr: "Chacune de vos sociétés compte à part. Deux sociétés du groupe n'impriment jamais le même numéro.",
            en: "Each of your companies counts on its own. Two companies in the group never print the same number.",
            do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Next Number" })) },
          { fr: "Praxis ne répète jamais un numéro et n'en saute jamais. Il est donné à l'émission, jamais au brouillon.",
            en: "Praxis never repeats a number and never skips one. It is given when a document is issued, never as a draft." },
          { fr: "La société passe à Praxis en cours d'année. Sa dernière facture papier portait le numéro trois cent onze.",
            en: "The company moves to Praxis part way through the year. Its last paper invoice was number three hundred and eleven." },
          { fr: "Sur la ligne de la société principale, au préfixe «SLS», Josiane appuie sur «Set Starting Number».",
            en: "On the main company's row, prefix SLS, Josiane presses Set Starting Number.",
            do: async (s) => { const row = s.page.getByRole("row", { name: /^Smart Logistics & Services Ltd/ }); await s.click(btn(s, "Set Starting Number", row)); await s.wait(1); } },
          { fr: "Elle tape trois cent douze, et appuie sur «Continue».",
            en: "She types three hundred and twelve, and presses Continue.",
            do: async (s) => { const d = ask(s, /numbers start\?/); const f = d.getByRole("spinbutton").or(d.getByRole("textbox")).first(); await s.type(f, "312", { delay: 140 }); await s.wait(0.4); await s.click(btn(s, "Continue", d)); await s.wait(1); } },
          { fr: "Praxis montre le prochain numéro en entier. Elle confirme avec «Set Starting Number».",
            en: "Praxis shows the next number in full. She confirms with Set Starting Number.",
            do: async (s) => { const d = ask(s, /^Start at /); await soft(s, d); await s.wait(0.6); await s.click(btn(s, "Set Starting Number", d)); await s.wait(1.2); } },
          { fr: "La ligne dit maintenant «Starts at 312».",
            en: "The row now says Starts at 312.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Starts at 312" }).first()) },
          { fr: "Ce point de départ se change jusqu'au premier document de l'année. Ensuite, il est fixé, et chaque changement va au journal d'audit.",
            en: "This starting point can change until the year's first document. Then it is fixed, and each change goes to the audit log." },
          { fr: "Ici, en «TEST», les compteurs sont à part : on peut s'entraîner sans toucher «LIVE».",
            en: "Here, in TEST, the counters are separate: you can practise without touching LIVE." },
        ],
      }],
    },

    {
      name: "L'impression des documents",
      en: "How documents print",
      shots: [{
        kind: "desktop", as: "josiane", start: "/settings/document-templates", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Document Templates» donne l'allure de chaque document imprimé : factures, reçus, bulletins, contrats.",
            en: "Document Templates gives every printed document its look: invoices, receipts, payslips, contracts.",
            do: async (s) => { await s.wait(0.8); await soft(s, s.page.getByRole("combobox", { name: "Document" })); } },
          { fr: "«Entity» : toutes les sociétés à la fois, ou une seule. Son en-tête et sa banque s'impriment sur l'aperçu.",
            en: "Entity: every company at once, or just one. Its letterhead and bank print on the preview.",
            do: (s) => soft(s, s.page.getByRole("combobox", { name: "Preview as entity" })) },
          { fr: "À droite, l'aperçu suit chaque changement. Les dates s'impriment le jour d'abord, comme vingt-sept, zéro sept.",
            en: "The preview follows each change. Dates print day first, such as twenty-seven, zero seven.",
            do: (s) => soft(s, s.page.locator("iframe").first()) },
          { fr: "Les réglages : la couleur d'accent, la langue du document, le papier, la marge et le logo.",
            en: "The settings: the accent colour, the document's language, the paper, the margin and the logo.",
            do: (s) => tour(s, [box(s, "Accent Colour"), s.page.getByRole("combobox", { name: "Language" }), s.page.getByRole("combobox", { name: "Paper" })], 0.4) },
          { fr: "Les parties à imprimer, de «Notes» à «Verify QR Line», et les textes du pied de page et des conditions.",
            en: "The parts to print, from Notes to Verify QR Line, and the footer and terms texts.",
            do: async (s) => { const c = s.page.getByRole("checkbox", { name: "Verify QR Line" }); await bring(s, c); await soft(s, s.page.getByRole("checkbox", { name: "Notes" })); await s.wait(0.4); await soft(s, c); } },
          { fr: "«Generate PDF» télécharge l'aperçu, pour le vérifier sur papier. Il ne garde rien.",
            en: "Generate PDF downloads the preview, to check it on paper. It keeps nothing.",
            do: (s) => soft(s, btn(s, "Generate PDF")) },
          { fr: "«Save» enregistre. Pour une société réglée à part, «Use the Default» la remet sur le réglage commun.",
            en: "Save saves. For a company set on its own, Use the Default puts it back on the common setting." },
        ],
      }],
    },

    {
      name: "Les appels et le catalogue",
      en: "Calls and the catalogue",
      shots: [{
        kind: "desktop", as: "josiane", start: "/settings/calls", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Calls» est l'onglet de tout le monde : vos préférences d'appel, et les réglages de l'entreprise.",
            en: "Calls is everyone's tab: your call preferences, and the company's settings.",
            do: async (s) => { await s.wait(0.6); await soft(s, s.page.getByRole("heading", { name: "Yard Noise Filter" }).first()); } },
          { fr: "«Yard Noise Filter» retire le bruit d'un parc ou d'un quai. «My Preference» : suivre l'entreprise, toujours, ou jamais.",
            en: "Yard Noise Filter removes the noise of a yard or a quay. My Preference: follow the company, always, or never.",
            do: (s) => tour(s, ["Follow the Company", "Always On", "Always Off"].map((n) => btn(s, n)), 0.35) },
          { fr: "Plus bas, l'enregistrement des appels, puis «My Call Preferences» : ne pas déranger, heures calmes, masquer sa dernière connexion.",
            en: "Further down, call recording, then My Call Preferences: do not disturb, quiet hours, hide your last seen.",
            do: async (s) => { const h = s.page.getByRole("heading", { name: "My Call Preferences" }).first(); await bring(s, h, "start"); await soft(s, s.page.getByRole("checkbox", { name: "Do not disturb" })); } },
          { fr: "Chaque choix s'enregistre tout de suite et vous suit sur chaque appareil.",
            en: "Each choice is saved at once and follows you to every device." },
          { fr: "Enfin, «Module Catalogue» : chaque module de Praxis, et s'il est actif pour votre entreprise.",
            en: "Finally, Module Catalogue: every Praxis module, and whether it is on for your company.",
            do: async (s) => { await s.click(hubTab(s, "Module Catalogue")); await s.wait(1.4); } },
          { fr: "Les compteurs, «Modules», «On» et «Off». Puis les groupes du ruban, et une recherche.",
            en: "The counts, Modules, On and Off. Then the ribbon's groups, and a search.",
            do: async (s) => { await soft(s, s.page.getByRole("radio", { name: "Fulfil", exact: true })); await s.wait(0.3); await s.type(box(s, "Search modules"), "fleet", { delay: 110 }); await s.wait(1); } },
          { fr: "Seul Praxis active ou coupe un module. Un module coupé disparaît partout : le ruban, les liens, la recherche, Praxis AI et l'aide.",
            en: "Only Praxis switches a module on or off. A module that is off disappears everywhere: the ribbon, links, search, Praxis AI and Help.",
            do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Status" })) },
          { fr: "Qui ouvre un module actif, c'est son rôle qui le décide, dans «Roles».",
            en: "Who opens a module that is on is decided by their role, in Roles.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Roles", exact: true }).first()) },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour «Settings & Admin».",
            en: "That wraps up Settings & Admin." },
          { fr: "Une seule image pour votre entreprise, la même en «TEST» et en «LIVE», sur chaque écran et chaque document.",
            en: "One look for your company, the same in TEST and LIVE, on every screen and every document." },
          { fr: "Des numéros qui ne se répètent jamais, propres à chaque société.",
            en: "Numbers that never repeat, each company's own." },
          { fr: "Le centre d'aide, «Help», reprend chaque onglet pas à pas.",
            en: "The Help Center, Help, takes each tab step by step." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
