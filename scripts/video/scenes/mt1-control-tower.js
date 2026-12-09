"use strict";
/**
 * Praxis LS, Monitor part 1: La Tour de contrôle (the Control Tower).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button, filter and panel a viewer must find is said in English between « and », exactly as the
 * screen reads it, and the subtitle under the picture is the English translation of the French line.
 *
 * It follows Nadège Tchouameni, the Operations Manager, preparing her morning operations meeting in TEST,
 * where the sample files are (doc/manual/control-tower.md pictures the same screen): the top of the tower,
 * the filters, the map and Live Shipments, one file's itinerary, the files that are not on the map, her
 * KPI band, the briefing, Applications and Recent Activity, then Meeting View. Her phone shows the tower
 * and its filters.
 *
 * Nothing on the tower is written by a take except a KPI choice, and the take cancels it, so every shot
 * starts from the sample as seeded.
 *
 * Decided with JBS Praxis, 09/12/2026: two videos for Monitor, this one the Control Tower, the second
 * Support & Feedback.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring } = require("../helpers");

const PEOPLE = ["nadege"].map(emailOf);

const into = (s, loc, block = "center") => bring(s, loc, block);
const filters = (s) => s.page.locator('[aria-label="Control Tower filters"]');
const firstFile = (s) => s.page.locator("li > button[aria-pressed]").first();

module.exports = {
  id: "mt1-control-tower",
  file: "Praxis-LS-07-Control-Tower-FR-EN",
  meta: { title: "Praxis LS · Monitor, partie 1 : la Tour de contrôle / Monitor, Part 1: the Control Tower", artist: "JBS Praxis" },
  /** The Help Center's view of this video (doc/HELP_CENTER.md §7.2). No audience: the screens it films decide. */
  help: { title: { fr: "Monitor, partie 1 : la Tour de contrôle", en: "Monitor, Part 1: the Control Tower" }, series: "Monitor", part: 1, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Monitor · Partie 1",
    title: "La Tour de contrôle",
    subtitle: "Votre réseau d'opérations, d'un coup d'œil",
    english: "The Control Tower: your operations network at a glance",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Monitor · Partie 1",
    title: "Merci",
    subtitle: "Un problème ? «Report a Problem», sur chaque écran",
    english: "Thank you. A problem? Report a Problem, on every screen",
    left: "smartls.praxisls.com",
  },

  /** The ground: branding, company, cast and the TEST sample data. */
  async prepare({ log }) {
    await ground.applyBranding(log);
    await ground.ensureCast({ log });
    await ground.ensureSandboxData(log);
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
          { fr: "Bienvenue dans la première vidéo sur «Monitor» : la «Control Tower», votre écran d'accueil.",
            en: "Welcome to the first video about Monitor: the Control Tower, your home screen." },
          { fr: "Elle montre vos opérations d'un coup d'œil : les dossiers en mouvement, sur une carte et dans une liste.",
            en: "It shows your operations at a glance: the files in motion, on a map and in a list." },
          { fr: "La deuxième partie présente «Support & Feedback», pour signaler un problème à l'équipe Praxis.",
            en: "Part two covers Support & Feedback, to report a problem to the Praxis team." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Nous suivons Nadège Tchouameni, responsable des opérations, qui prépare sa réunion du matin. Les personnes et les données sont fictives.",
            en: "We follow Nadège Tchouameni, the Operations Manager, preparing her morning meeting. The people and data are fictional." },
        ],
      }],
    },

    {
      name: "Votre réseau",
      en: "Your network",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "Après la connexion, la «Control Tower» s'ouvre. Elle salue Nadège par son prénom.",
            en: "After signing in, the Control Tower opens. It greets Nadège by her first name.",
            do: async (s) => { await s.wait(1); await soft(s, s.page.locator("h1").first()); } },
          { fr: "Le titre dit quelles données elle regarde : «test» ici, en orange, car elle est en «TEST», avec les données d'exemple.",
            en: "The title says which data she is looking at: test here, in orange, because she is in TEST, with the sample data.",
            do: (s) => soft(s, s.page.locator("h1").first()) },
          { fr: "Dessous : combien de dossiers d'opérations sont en mouvement, et combien de tâches attendent son approbation.",
            en: "Below it: how many operations files are in motion, and how many tasks await her approval.",
            do: (s) => soft(s, s.page.locator("h1 + p").first()) },
          { fr: "Ce sont ses propres approbations : celles de son rôle, et celles qui lui sont adressées.",
            en: "These are her own approvals: those for her role, and those addressed to her." },
          { fr: "«Operations Files» ouvre la liste complète des dossiers. Un bouton n'apparaît que si votre rôle peut ouvrir sa page.",
            en: "“Operations Files” opens the full list of files. A button shows only if your role can open its page.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "Operations Files", exact: true })) },
        ],
      }],
    },

    {
      name: "Filtrer les opérations",
      en: "Filtering operations",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "«Filter Operations» choisit les dossiers que la carte et la liste montrent.",
            en: "“Filter Operations” chooses the files the map and the list show.",
            do: async (s) => { await s.wait(0.6); await soft(s, filters(s).getByRole("heading").first()); } },
          { fr: "Par mode de transport, territoire, type de service, dates, couche, localisation, et dossiers terminés ou non.",
            en: "By transport mode, territory, service type, dates, layer, location, and whether files are completed.",
            do: async (s) => { await soft(s, s.page.getByRole("combobox", { name: "Transport Mode", exact: true }).first()); await s.wait(0.5); await soft(s, s.page.getByRole("combobox", { name: "Completion", exact: true }).first()); } },
          { fr: "Nadège choisit «Sea», pour ne voir que le maritime.",
            en: "Nadège picks Sea, to see only sea freight.",
            do: async (s) => { await s.hover(s.page.getByRole("combobox", { name: "Transport Mode", exact: true }).first()); await s.page.getByRole("combobox", { name: "Transport Mode", exact: true }).first().selectOption({ label: "Sea" }); } },
          { fr: "Rien ne bouge encore. Elle appuie sur «Apply Filters».",
            en: "Nothing moves yet. She presses “Apply Filters”.",
            do: (s) => s.click(s.page.getByRole("button", { name: "Apply Filters", exact: true }).first()) },
          { fr: "La carte et la liste changent, et le filtre s'affiche à côté du titre. Le chiffre du haut, lui, compte toujours tous les dossiers.",
            en: "The map and the list change, and the filter shows beside the title. The count at the top still counts every file.",
            do: async (s) => { await s.wait(1.2); await soft(s, filters(s).getByText("Sea", { exact: true }).first()); } },
          { fr: "«Reset» remet tout. Quand il y a plus d'une page, «Next Page» montre la suite.",
            en: "“Reset” shows everything again. When there is more than one page, “Next Page” shows the rest.",
            do: async (s) => { await s.click(filters(s).getByRole("button", { name: "Reset", exact: true })); await s.wait(1); } },
        ],
      }],
    },

    {
      name: "La carte et les expéditions",
      en: "The map and live shipments",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "Plus bas, «Live Shipment Map» trace chaque dossier ouvert qui se déplace : une ligne par étape, d'une couleur par mode.",
            en: "Further down, the Live Shipment Map draws every open file that moves: one line per leg, one colour per mode.",
            do: async (s) => { await into(s, s.page.getByRole("heading", { name: "Live Shipment Map" }), "start"); await s.wait(0.5); await soft(s, s.page.locator('svg[role="img"][aria-label^="Live shipment map"]').first()); } },
          { fr: "La forme d'un repère dit le genre de lieu : un navire pour un port, un avion pour un aéroport.",
            en: "A marker's shape says the kind of place: a ship for a seaport, a plane for an airport." },
          { fr: "À côté, «Live Shipments» liste les mêmes dossiers : référence, statut, client, trajet, étape et échéance.",
            en: "Beside it, Live Shipments lists the same files: reference, status, client, route, stage and due date.",
            do: async (s) => { await soft(s, s.page.getByRole("heading", { name: "Live Shipments" })); await s.wait(0.5); await soft(s, firstFile(s)); } },
          { fr: "Elle appuie sur un dossier. La carte zoome dessus, et son itinéraire remplace la liste.",
            en: "She presses a file. The map zooms to it, and its itinerary takes the list's place.",
            do: async (s) => { await s.click(firstFile(s)); await s.wait(1.5); } },
          { fr: "Chaque étape : d'où, vers où, ses dates et qui la transporte.",
            en: "Each leg: from where, to where, its dates and who carries it.",
            do: (s) => soft(s, s.page.locator('[aria-label^="Itinerary for"] li').first()) },
          { fr: "«Open the operations file» ouvre le dossier entier. «Clear Selection» revient à la liste.",
            en: "“Open the operations file” opens the whole file. “Clear Selection” goes back to the list.",
            do: async (s) => {
              await soft(s, s.page.getByRole("link", { name: "Open the operations file" }));
              await s.wait(0.8);
              await s.click(s.page.getByRole("button", { name: "Clear Selection", exact: true }));
            } },
          { fr: "«Full Screen» met la carte seule sur tout l'écran. «Exit Full Screen» ou Échap revient.",
            en: "“Full Screen” puts the map alone on the whole screen. “Exit Full Screen” or Escape comes back.",
            do: async (s) => {
              await s.click(s.page.getByRole("button", { name: "Full Screen", exact: true }));
              await s.wait(2.2);
              await s.click(s.page.getByRole("button", { name: "Exit Full Screen", exact: true }));
            } },
        ],
      }],
    },

    {
      name: "Hors de la carte",
      en: "Not on the map",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "Certains dossiers ouverts ne se dessinent pas. Ils sont listés sous la carte, dans «Not on the Map».",
            en: "Some open files cannot be drawn. They are listed under the map, in Not on the Map.",
            do: async (s) => { await s.wait(0.6); await into(s, s.page.getByRole("region", { name: "Not on the Map" }), "start"); } },
          { fr: "Le travail fait sur place, comme l'entreposage ou le dédouanement, ne trace aucun trajet.",
            en: "Work done in one place, such as warehousing or customs clearance, draws no route.",
            do: (s) => soft(s, s.page.getByRole("region", { name: "Not on the Map" }).locator("li").first()) },
          { fr: "«Needs a Location» : le dossier cite un lieu pas encore vérifié. Ceux-là passent en premier.",
            en: "“Needs a Location”: the file names a place that is not verified yet. Those come first.",
            do: (s) => soft(s, s.page.getByRole("region", { name: "Not on the Map" }).getByText("Needs a Location", { exact: true }).first()) },
          { fr: "«Fix locations in Operations» ouvre les dossiers pour les corriger.",
            en: "“Fix locations in Operations” opens the files to fix them.",
            do: (s) => soft(s, s.page.getByRole("link", { name: "Fix locations in Operations" })) },
        ],
      }],
    },

    {
      name: "Vos indicateurs",
      en: "Your figures",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "Quatre chiffres clés, choisis pour son rôle, suivent la carte.",
            en: "Four headline figures, chosen for her role, follow the map.",
            do: async (s) => { await s.wait(0.6); await into(s, s.page.locator('section[aria-label="Headline metrics"]').first()); } },
          { fr: "Elle appuie sur un chiffre : une fenêtre montre ce qu'il compte, ligne par ligne.",
            en: "She presses a figure: a window shows what it counts, line by line.",
            do: async (s) => { await s.click(s.page.locator('section[aria-label="Headline metrics"] button[aria-haspopup="dialog"]').first()); await s.wait(1.8); } },
          { fr: "Le bouton du bas ouvre la liste complète. Elle ferme avec Échap.",
            en: "The button at the bottom opens the full list. She closes it with Escape.",
            do: async (s) => { await s.wait(1); await s.key("Escape"); } },
          { fr: "«Edit Tiles» choisit ses quatre chiffres, pour elle seule.",
            en: "“Edit Tiles” chooses her four figures, for her alone.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Edit Tiles", exact: true })); await s.wait(1); } },
          { fr: "Ses quatre places sont en haut. Elle cherche un chiffre dans «Search metrics», et l'ajoute en appuyant dessus.",
            en: "Her four places are at the top. She looks for a figure in “Search metrics”, and adds it by pressing it.",
            do: (s) => soft(s, s.page.locator('input[placeholder^="Search metrics"]').first()) },
          { fr: "«Apply» enregistre son choix. «Restore Role Default» remet ceux de son rôle. Ici, elle annule.",
            en: "“Apply” saves her choice. “Restore Role Default” puts back her role's. Here, she cancels.",
            do: async (s) => {
              await soft(s, s.page.getByRole("button", { name: "Restore Role Default", exact: true }));
              await s.wait(0.6);
              await s.click(s.page.getByRole("dialog").last().getByRole("button", { name: "Cancel", exact: true }));
            } },
        ],
      }],
    },

    {
      name: "Briefing et activité",
      en: "Briefing and activity",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "«Briefing» dit ce qui l'attend : dossiers actifs, approbations, alertes de conformité. Chaque ligne ouvre sa liste.",
            en: "Briefing says what is waiting: active files, approvals, compliance flags. Each line opens its list.",
            do: async (s) => { await s.wait(0.6); await into(s, s.page.getByRole("heading", { name: "Briefing" })); } },
          { fr: "«Applications» a une carte par domaine qu'elle peut ouvrir. «More» montre les autres.",
            en: "Applications has a card for each area she can open. More shows the rest.",
            do: (s) => soft(s, s.page.locator('[id="ct-apps"]').first()) },
          { fr: "«Recent Activity» rappelle ses propres actions : ce qu'elle a créé, changé ou approuvé.",
            en: "Recent Activity recalls her own actions: what she created, changed or approved.",
            do: (s) => into(s, s.page.getByRole("heading", { name: "Recent Activity" })) },
        ],
      }],
    },

    {
      name: "La vue réunion",
      en: "Meeting View",
      shots: [{
        kind: "desktop", as: "nadege", start: "/", env: "sandbox",
        lines: [
          { fr: "Pour la réunion du matin, Nadège appuie sur «Meeting View».",
            en: "For the morning meeting, Nadège presses “Meeting View”.",
            do: async (s) => { await s.wait(0.6); await s.click(s.page.getByRole("button", { name: "Meeting View", exact: true })); await s.wait(1.2); } },
          { fr: "«Operations Meeting» remplit l'écran : la carte en grand, et les chiffres en haut.",
            en: "Operations Meeting fills the screen: the map large, and the figures at the top.",
            do: (s) => soft(s, s.page.getByRole("heading", { name: "Operations Meeting" })) },
          { fr: "Dossiers actifs, en mouvement, dans une installation, et à localiser.",
            en: "Active files, moving, at a facility, and needing a location." },
          { fr: "«Auto-Refresh Every 2 Min» garde l'écran à jour pendant la réunion. «Refresh Now» relit tout de suite.",
            en: "“Auto-Refresh Every 2 Min” keeps the screen current through the meeting. “Refresh Now” reads it again at once.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Auto-Refresh Every 2 Min", exact: true })); await s.wait(0.6); await soft(s, s.page.getByRole("button", { name: "Refresh Now", exact: true })); } },
          { fr: "«Read-Only View» : rien ne peut être modifié par erreur ici.",
            en: "“Read-Only View”: nothing can be changed by mistake here.",
            do: (s) => soft(s, s.page.getByText("Read-Only View", { exact: true }).first()) },
          { fr: "«Exit Meeting View» revient à la tour.",
            en: "“Exit Meeting View” goes back to the tower.",
            do: async (s) => { await s.click(s.page.getByRole("button", { name: "Exit Meeting View", exact: true })); await s.wait(0.8); } },
        ],
      }],
    },

    {
      name: "Sur téléphone",
      en: "On the phone",
      shots: [{
        kind: "phone", as: "nadege", start: "/", env: "sandbox",
        label: { eyebrow: "Sur téléphone · On the phone", title: "Nadège Tchouameni", subtitle: "Control Tower" },
        lines: [
          { fr: "Sur son téléphone, la tour commence de la même façon.",
            en: "On her phone, the tower starts the same way.",
            do: async (s) => { await s.wait(1.4); await soft(s, s.page.locator("h1").first()); } },
          { fr: "Les filtres tiennent sur une ligne. Elle touche «Filters».",
            en: "The filters fit on one line. She taps Filters.",
            do: async (s) => { await s.wait(0.6); await s.click(s.page.locator('[aria-label="Control Tower filters summary"] button[aria-haspopup="dialog"]').first()); await s.wait(1); } },
          { fr: "Ils s'ouvrent en quatre groupes : transport, lieu et statut, dates, résultats.",
            en: "They open in four groups: transport, place and status, dates, results.",
            do: (s) => soft(s, s.page.getByRole("dialog").last().getByRole("combobox", { name: "Transport Mode", exact: true }).first()) },
          { fr: "Elle ferme, et descend vers la carte et la liste, l'une sous l'autre.",
            en: "She closes them, and scrolls down to the map and the list, one under the other.",
            do: async (s) => { await s.key("Escape"); await s.wait(0.6); await into(s, s.page.getByRole("heading", { name: "Live Shipments" }), "start"); } },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour la «Control Tower».",
            en: "That wraps up the Control Tower." },
          { fr: "Vos dossiers en mouvement sur la carte, ceux qui ne s'y dessinent pas, vos chiffres, et ce qui vous attend.",
            en: "Your files in motion on the map, the ones that cannot be drawn, your figures, and what is waiting for you." },
          { fr: "«Meeting View» la met en grand pour la réunion du matin.",
            en: "Meeting View puts it full screen for the morning meeting." },
          { fr: "La deuxième partie présente «Support & Feedback» : quelque chose ne marche pas ? «Report a Problem», sur chaque écran.",
            en: "Part two covers Support & Feedback: something not working? Report a Problem, on every screen." },
          { fr: "Une question ? «Help», en bas à gauche, la recherche avec Contrôle et K, et le «Help Center» vous répondent.",
            en: "A question? Help, bottom left, search with Control and K, and the Help Center answer you." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
