"use strict";
/**
 * Praxis LS, Control part 1: Les personnes et leurs accès (doc/manual/control.md).
 *
 * The narration is French and the application stays in English on purpose (doc/TRAINING_VIDEOS.md §2):
 * every button and field a viewer must find is said in English between « and », exactly as the chapter and
 * the screen name it, and the subtitle under the picture is the English translation of the French line.
 *
 * The shape follows the chapter (JBS Praxis, 16/12/2026): Users, Roles, Portal Access and a CEO's account.
 * Josiane Ekambi, the administrator (Super Admin), adds a colleague, suspends one, removes the one who never
 * signed in and shows where the archived are; Patrick Etoundi, the CEO, gives Nadège Tchouameni extra access
 * and an authority, which a Super Admin cannot on a new company; Josiane makes a role and finds it Read Only,
 * and Patrick gives it its access; Josiane adds an auditor in TEST. No client login is filmed: the client
 * portal is off on a new company, and the screen says so.
 *
 * Every shot starts from the same records: `fresh` runs `ground.resetControlTakes`, which removes what a
 * take added (the new colleague, the role, the auditor, Nadège's extra access) and puts the cast back.
 */
const ground = require("../ground");
const { emailOf } = require("../cast");
const { soft, bring, dialog } = require("../helpers");

const PEOPLE = ["josiane", "patrick", "nadege", "carine"].map(emailOf);
const fresh = () => ground.resetControlTakes(() => {});
const { newUser, auditor, role: ROLE } = ground.CONTROL_TAKES;

const btn = (s, name, within) => (within || s.page).getByRole("button", { name, exact: true }).first();
const row = (s, name) => s.page.getByRole("row", { name: new RegExp(name) }).first();
const inRow = (s, who, name) => row(s, who).getByRole("button", { name, exact: true }).first();
const menuItem = (s, name) => s.page.getByRole("menuitem", { name, exact: true });
const textbox = (within, name) => within.getByRole("textbox", { name, exact: true }).first();
const words = (s, text) => s.page.getByText(text, { exact: true }).first();
const sections = (s) => s.page.getByRole("navigation", { name: "Control sections" });

module.exports = {
  id: "ctl1-people-and-access",
  file: "Praxis-LS-11-Personnes-Acces-FR-EN",
  meta: { title: "Praxis LS · Control, partie 1 : les personnes et leurs accès / Control, Part 1: People and Access", artist: "JBS Praxis" },
  help: { title: { fr: "Control, partie 1 : les personnes et leurs accès", en: "Control, Part 1: People and Access" }, series: "Control", part: 1, parts: 2 },
  opening: {
    eyebrow: "Formation Praxis LS · Control · Partie 1",
    title: "Les personnes et leurs accès",
    subtitle: "Users, Roles, Portal Access",
    english: "People and their access",
    left: "Une visite guidée en français, sous-titrée en anglais",
  },
  closing: {
    eyebrow: "Formation Praxis LS · Control · Partie 1",
    title: "Merci",
    subtitle: "Chacun voit ce dont il a besoin, et rien de plus",
    english: "Thank you. Everyone sees what they need, and nothing more",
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
          { fr: "Bienvenue dans la première vidéo sur «Control» : les personnes qui travaillent dans Praxis, et ce que chacune peut faire.",
            en: "Welcome to the first video about Control: the people who work in Praxis, and what each of them may do." },
          { fr: "Nous verrons les utilisateurs, les rôles, les personnes extérieures qui se connectent, et le compte du directeur général.",
            en: "We will see users, roles, the people from outside who sign in, and the managing director's account." },
          { fr: "L'application reste en anglais, et les noms de boutons sont dits en anglais.",
            en: "The application stays in English, and button names are spoken in English." },
          { fr: "Vous rencontrerez Josiane Ekambi, l'administratrice, et Patrick Etoundi, le directeur général.",
            en: "You will meet Josiane Ekambi, the administrator, and Patrick Etoundi, the managing director." },
          { fr: "Les personnes et les données sont fictives.",
            en: "The people and data are fictional." },
        ],
      }],
    },

    {
      name: "La liste des utilisateurs",
      en: "The list of users",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/users", ground: fresh,
        lines: [
          { fr: "«Control» se trouve dans «Configure». Ses onglets vont du quotidien à l'occasionnel. Josiane ouvre «Users».",
            en: "Control is under Configure. Its tabs run from the daily to the occasional. Josiane opens Users.",
            do: async (s) => { await s.wait(0.6); await soft(s, sections(s).getByRole("link", { name: "Approvals", exact: true })); await s.wait(0.3); await soft(s, sections(s).getByRole("link", { name: "AI Control", exact: true })); await s.wait(0.3); await soft(s, sections(s).getByRole("link", { name: "Users", exact: true })); } },
          { fr: "La plupart des gens ne voient ici que «Overview» et «Compliance Flags». Le reste est pour l'administrateur, la direction et le directeur général.",
            en: "Most people only see Overview and Compliance Flags here. The rest is for the administrator, management and the managing director.",
            do: (s) => soft(s, sections(s).getByRole("link", { name: "Compliance Flags", exact: true })) },
          { fr: "En haut : combien de personnes, combien peuvent se connecter, combien ne le peuvent pas, et combien utilisent une application d'authentification.",
            en: "At the top: how many people, how many can sign in, how many cannot, and how many use an authenticator app.",
            do: async (s) => { for (const t of ["Users", "Active", "Suspended / Locked", "2FA Enrolled"]) { await soft(s, s.page.getByText(t, { exact: true }).first()); await s.wait(0.2); } } },
          { fr: "Les filtres trient par statut. «Archived» réunit les personnes retirées après avoir travaillé ici.",
            en: "The filters sort by status. Archived holds the people removed after they had worked here.",
            do: async (s) => { for (const t of ["Active", "Suspended", "Locked", "Archived"]) { await soft(s, btn(s, t)); await s.wait(0.2); } } },
          { fr: "Chaque ligne donne le statut, l'authentification en deux étapes, et la dernière connexion.",
            en: "Each row gives the status, two-step sign-in, and the last sign-in.",
            do: async (s) => { for (const t of ["Status", "2FA", "Last Sign-in"]) { await soft(s, s.page.getByRole("columnheader", { name: t }).first()); await s.wait(0.2); } } },
          { fr: "«Edit» change le nom, l'adresse, le statut. «Access» ouvre la page de ses accès.",
            en: "Edit changes the name, the address, the status. Access opens the page of their access.",
            do: async (s) => { await soft(s, inRow(s, "Serge Ndzana", "Edit")); await s.wait(0.3); await soft(s, inRow(s, "Serge Ndzana", "Access")); } },
          { fr: "Le menu à trois points envoie une invitation, fixe un mot de passe, réinitialise l'authentification, ou retire la personne.",
            en: "The three-dot menu sends an invitation, sets a password, resets the authenticator, or removes the person.",
            do: async (s) => { await s.click(btn(s, "User Actions: Serge Ndzana")); await s.wait(1.6); await s.key("Escape"); } },
          { fr: "Les connexions sont toujours dans «LIVE» : «TEST» et «LIVE» partagent les mêmes personnes.",
            en: "Sign-ins are always in LIVE: TEST and LIVE share the same people.",
            do: (s) => soft(s, s.page.getByRole("button", { name: "LIVE", exact: true }).first()) },
        ],
      }],
    },

    {
      name: "Ajouter une collègue",
      en: "Adding a colleague",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/users", ground: fresh,
        lines: [
          { fr: "Amina Ndoumbe arrive au magasin. Josiane appuie sur «New User».",
            en: "Amina Ndoumbe is joining the warehouse. Josiane presses “New User”.",
            do: async (s) => { await s.wait(0.6); await s.click(btn(s, "New User")); await s.wait(0.8); } },
          { fr: "Elle tape son nom complet, puis son adresse de travail. Amina se connectera avec.",
            en: "She types her full name, then her work address. Amina will sign in with it.",
            do: async (s) => { const d = dialog(s, "New User"); await s.type(textbox(d, "Full Name"), newUser.full_name, { delay: 55 }); await s.type(textbox(d, "Email"), newUser.email, { delay: 40 }); } },
          { fr: "«Employee» relie le compte à sa fiche du personnel, quand elle existe. Le statut est «Active».",
            en: "Employee links the account to her staff record, when there is one. The status is Active.",
            do: async (s) => { const d = dialog(s, "New User"); await soft(s, d.getByText("Employee", { exact: true }).first()); await s.wait(0.3); await soft(s, d.getByRole("combobox", { name: "Status", exact: true })); } },
          { fr: "Sous «Roles», elle appuie sur «Warehouse (WMS)». Un rôle ajoute des accès ; sans rôle, on n'ouvre que «My Workspace».",
            en: "Under Roles, she presses Warehouse (WMS). A role adds access; with no role, a person opens My Workspace alone.",
            do: async (s) => { const d = dialog(s, "New User"); await bring(s, btn(s, "Warehouse (WMS)", d)); await s.click(btn(s, "Warehouse (WMS)", d)); } },
          { fr: "L'invitation reste cochée : Amina reçoit un lien valable soixante-douze heures, et choisit elle-même son mot de passe.",
            en: "The invitation stays ticked: Amina gets a link good for seventy-two hours, and chooses her own password.",
            do: (s) => soft(s, dialog(s, "New User").getByRole("checkbox", { name: "Email them an invitation to set their own password" })) },
          { fr: "Personne d'autre ne le connaît jamais. Josiane appuie sur «Create User».",
            en: "Nobody else ever knows it. Josiane presses “Create User”.",
            do: async (s) => { await s.click(btn(s, "Create User", dialog(s, "New User"))); await s.wait(1.8); } },
          { fr: "Amina est dans la liste, active, sans connexion pour l'instant.",
            en: "Amina is on the list, active, with no sign-in yet.",
            do: (s) => soft(s, row(s, newUser.full_name)) },
          { fr: "Si son lien expire, «Send Invitation», dans le menu de sa ligne, en envoie un nouveau. L'ancien cesse de fonctionner.",
            en: "If her link runs out, Send Invitation, in her row's menu, sends a new one. The old one stops working.",
            do: (s) => soft(s, btn(s, `User Actions: ${newUser.full_name}`)) },
        ],
      }],
    },

    {
      name: "Suspendre, retirer, restaurer",
      en: "Suspending, removing, restoring",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/users", ground: fresh,
        setup: async () => {
          // Amina, added in the shot before, is removed here: she never signed in.
          const live = await ground.tenantClient(ground.SLUG, "live");
          try {
            const appUser = require("../../../src/modules/security/app_user/app_user.service");
            if (!(await live.query("SELECT 1 FROM app_user WHERE lower(email::text) = $1", [newUser.email])).rows[0]) {
              await appUser.createUser(live, {
                data: { email: newUser.email, full_name: newUser.full_name, role_ids: [], password: `${ground.PASSWORD}-${Date.now()}` },
                actor: {}, tenantId: null, origin: ground.ORIGIN,
              });
            }
          } finally {
            await live.end();
          }
        },
        lines: [
          { fr: "Carine Fokou part trois mois en congé. Josiane appuie sur «Edit» sur sa ligne.",
            en: "Carine Fokou is away for three months. Josiane presses Edit on her row.",
            do: async (s) => { await s.wait(0.6); await s.click(inRow(s, "Carine Fokou", "Edit")); await s.wait(0.8); } },
          { fr: "Dans «Status», elle choisit «Suspended», puis appuie sur «Save Changes».",
            en: "In Status, she picks Suspended, then presses “Save Changes”.",
            do: async (s) => {
              const d = dialog(s, "Edit User");
              const st = d.getByRole("combobox", { name: "Status", exact: true });
              await s.hover(st);
              await st.selectOption({ label: "Suspended" });
              await s.wait(0.5);
              await s.click(btn(s, "Save Changes", d));
              await s.wait(1.4);
            } },
          { fr: "Carine est déconnectée partout à la fois, et ne peut plus se connecter. Ce qu'elle a fait garde son nom.",
            en: "Carine is signed out everywhere at once, and cannot sign in. What she did keeps her name.",
            do: (s) => soft(s, row(s, "Carine Fokou").getByText("Suspended", { exact: true })) },
          { fr: "«Locked», c'est ce que fait Praxis seul après trop de mauvais mots de passe. On le remet à «Active» de la même façon.",
            en: "Locked is what Praxis does by itself after too many wrong passwords. Set it back to Active the same way.",
            do: (s) => soft(s, btn(s, "Locked")) },
          { fr: "Amina, elle, ne viendra finalement pas. Menu de sa ligne, puis «Remove User».",
            en: "Amina, as it turns out, is not coming. Her row's menu, then “Remove User”.",
            do: async (s) => { await s.click(btn(s, `User Actions: ${newUser.full_name}`)); await s.wait(0.5); await s.click(menuItem(s, "Remove User")); await s.wait(0.9); } },
          { fr: "La fenêtre dit ce qui va se passer : Amina ne s'est jamais connectée, donc son compte est supprimé.",
            en: "The window says what will happen: Amina never signed in, so her account is deleted.",
            do: (s) => soft(s, s.page.getByRole("dialog").last().getByText(/never signed in/).first()) },
          { fr: "Josiane confirme avec «Remove User».",
            en: "Josiane confirms with “Remove User”.",
            do: async (s) => { await s.click(btn(s, "Remove User", s.page.getByRole("dialog").last())); await s.wait(1.4); } },
          { fr: "Quelqu'un qui s'est déjà connecté est archivé, pas supprimé : il disparaît des listes, et son nom reste sur tout ce qu'il a fait.",
            en: "Someone who has signed in before is archived, not deleted: gone from lists, with their name kept on all they did.",
            do: async (s) => { await s.click(btn(s, "Archived")); await s.wait(1.2); } },
          { fr: "Rodrigue Essomba a quitté l'entreprise en octobre. «Restore» le ramènerait, avec les rôles qu'il avait.",
            en: "Rodrigue Essomba left the company in October. Restore would bring him back, with the roles he had.",
            do: (s) => soft(s, btn(s, "Restore")) },
          { fr: "On ne peut ni se retirer soi-même, ni retirer le dernier directeur général.",
            en: "Nobody can remove themselves, or the last CEO.",
            do: async (s) => { await s.click(btn(s, "All")); await s.wait(0.8); } },
        ],
      }],
    },

    {
      name: "Donner des accès à une personne",
      en: "Giving someone access",
      shots: [
        {
          kind: "desktop", as: "patrick", start: "/control/users", ground: fresh,
          lines: [
            { fr: "Patrick Etoundi, le directeur général, ouvre les accès de Nadège Tchouameni, la responsable des opérations.",
              en: "Patrick Etoundi, the managing director, opens the access of Nadège Tchouameni, the Operations Manager.",
              do: async (s) => { await s.wait(0.6); await s.click(inRow(s, "Nadège Tchouameni", "Access")); await s.wait(1.2); } },
            { fr: "«Roles» : on appuie sur un rôle pour le donner ou le retirer, puis sur «Save Roles». Nadège a «Management» et «Operations».",
              en: "Roles: press a role to give it or take it away, then “Save Roles”. Nadège has Management and Operations.",
              do: async (s) => { await soft(s, btn(s, "Operations")); await s.wait(0.3); await soft(s, btn(s, "Save Roles")); } },
            { fr: "«Extra Access» donne à elle seule plus que ses rôles : une famille d'écrans, ou un écran, à un niveau.",
              en: "Extra Access gives her alone more than her roles do: a family of screens, or one screen, at a level.",
              do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Extra Access" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Extra Access" })); } },
            { fr: "Elle doit suivre la facturation de ses dossiers. Dans «Transact», Patrick choisit «View».",
              en: "She needs to follow her files' billing. In Transact, Patrick picks View.",
              do: async (s) => { const c = s.page.getByRole("combobox", { name: "Transact: Extra Access" }); await s.hover(c); await c.selectOption({ label: "View" }); await s.wait(1.2); } },
            { fr: "C'est enregistré aussitôt. «Modules» descend au niveau de chaque écran.",
              en: "It is saved at once. Modules goes down to each screen.",
              do: (s) => soft(s, s.page.getByRole("radio", { name: "Modules", exact: true })) },
            { fr: "«Copy access from» lui donnerait exactement les rôles et les accès de quelqu'un d'autre.",
              en: "Copy access from would give her exactly someone else's roles and access.",
              do: (s) => soft(s, s.page.getByRole("combobox", { name: "Copy access from" })) },
            { fr: "Sous «Signing Authorities», Patrick appuie sur «Validating Authority» : une étape d'un circuit d'approbation peut la demander.",
              en: "Under Signing Authorities, Patrick presses Validating Authority: an approval chain's step can ask for it.",
              do: async (s) => { await bring(s, btn(s, "Validating Authority")); await s.click(btn(s, "Validating Authority")); await s.wait(1.2); } },
            { fr: "«Branch Access» limite les dossiers qu'elle voit à des agences ou des services. Sans rien coché, elle voit tout.",
              en: "Branch Access limits the records she sees to branches or departments. With nothing pressed, she sees everything.",
              do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Branch Access" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Branch Access" })); } },
            { fr: "«Sessions» montre où elle est connectée. «Sign Out» en termine une.",
              en: "Sessions shows where she is signed in. Sign Out ends one.",
              do: (s) => soft(s, s.page.getByRole("heading", { name: "Sessions" })) },
          ],
        },
        {
          // The same page, as the administrator: on a new company, extra access and authorities stay with the CEO.
          kind: "desktop", as: "josiane", start: "/control/users", ground: fresh,
          lines: [
            { fr: "Josiane ouvre aussi les accès de Brice Mbarga. Elle peut changer ses rôles.",
              en: "Josiane opens Brice Mbarga's access too. She can change his roles.",
              do: async (s) => { await s.wait(0.6); await s.click(inRow(s, "Brice Mbarga", "Access")); await s.wait(1.2); await soft(s, btn(s, "Save Roles")); } },
            { fr: "Mais «Extra Access» et «Signing Authorities» restent au directeur général, sauf s'il les confie à un autre rôle.",
              en: "But Extra Access and Signing Authorities stay with the managing director, unless he gives them to another role.",
              do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Signing Authorities" })); await soft(s, s.page.getByRole("heading", { name: "Signing Authorities" })); } },
            { fr: "Trois choses ne sont jamais permises : changer ses propres accès, donner plus que ce qu'on a, et changer un rôle qu'on détient.",
              en: "Three things are never allowed: changing your own access, giving more than you hold, and changing a role you hold.",
              do: async (s) => { await s.click(btn(s, "All Users")); await s.wait(1); await s.click(inRow(s, "Josiane Ekambi", "Access")); await s.wait(1.2); } },
            { fr: "Sur sa propre page, Josiane lit «This Is You». Il faut demander à un autre administrateur.",
              en: "On her own page, Josiane reads This Is You. Another administrator has to do it.",
              do: (s) => soft(s, s.page.getByText("This Is You").first()) },
          ],
        },
        {
          kind: "phone", as: "josiane", start: "/control/users", ground: fresh,
          label: { eyebrow: "Sur téléphone · On the phone", title: "Josiane Ekambi", subtitle: "Users" },
          lines: [
            { fr: "Sur son téléphone, chaque personne est une carte, avec les mêmes boutons.",
              en: "On her phone, each person is a card, with the same buttons.",
              do: (s) => s.wait(1.6) },
            { fr: "Josiane fait défiler la liste, puis touche «Access» sur la carte de Lydie Abena.",
              en: "Josiane scrolls the list, then taps Access on Lydie Abena's card.",
              do: async (s) => { await s.scroll(380); await s.wait(0.8); await s.scroll(-380); await s.wait(0.4); await s.click(s.page.getByRole("button", { name: "Access", exact: true }).first()); await s.wait(1.4); } },
            { fr: "Ses rôles, ses accès et ses sessions tiennent sur l'écran, l'un sous l'autre.",
              en: "Her roles, her access and her sessions fit on the screen, one under the other.",
              do: async (s) => { await s.scroll(520); await s.wait(1); await s.scroll(520); await s.wait(0.8); } },
          ],
        },
      ],
    },

    {
      name: "Les rôles",
      en: "Roles",
      shots: [
        {
          kind: "desktop", as: "josiane", start: "/control/roles", ground: fresh,
          lines: [
            { fr: "Un rôle, c'est un métier, et ce qu'il peut faire dans Praxis. «Roles» les liste.",
              en: "A role is a kind of job, and what it may do in Praxis. Roles lists them.",
              do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Role" }).first()) },
            { fr: "«Origin» dit «Starter» pour un rôle de départ, ou «Yours» pour un rôle créé par votre entreprise.",
              en: "Origin says Starter for a role a new company starts with, or Yours for one your company made.",
              do: (s) => soft(s, s.page.getByRole("columnheader", { name: "Origin" }).first()) },
            { fr: "L'entreprise prend en charge ses déclarations en douane. Josiane appuie sur «New Role».",
              en: "The company is taking its customs declarations in house. Josiane presses “New Role”.",
              do: async (s) => { await s.click(btn(s, "New Role")); await s.wait(0.8); } },
            { fr: "Elle lui donne un nom, «Customs Declarant», et une description.",
              en: "She gives it a name, Customs Declarant, and a description.",
              do: async (s) => { const d = dialog(s, "New Role"); await s.type(textbox(d, "Name"), ROLE, { delay: 55 }); await s.type(textbox(d, "Description"), "Files customs declarations and follows their release", { delay: 30 }); } },
            { fr: "«Line Manager» se coche quand ce rôle valide les coûts de revient. Elle le laisse décoché, et appuie sur «Create Role».",
              en: "Line Manager is ticked when this role validates costings. She leaves it clear, and presses “Create Role”.",
              do: async (s) => { const d = dialog(s, "New Role"); await soft(s, d.getByRole("checkbox", { name: "Line Manager" })); await s.wait(0.3); await s.click(btn(s, "Create Role", d)); await s.wait(1.6); } },
            { fr: "La page du rôle s'ouvre. Josiane lit «Read Only» : sur une nouvelle entreprise, seul le directeur général change ce qu'un rôle peut faire.",
              en: "The role's page opens. Josiane reads Read Only: on a new company, only the managing director changes what a role may do.",
              do: (s) => soft(s, s.page.getByText("Read Only", { exact: true }).first()) },
            { fr: "Elle peut quand même donner ce rôle aux personnes, dans «Users».",
              en: "She can still give this role to people, in Users.",
              do: (s) => soft(s, sections(s).getByRole("link", { name: "Users", exact: true })) },
          ],
        },
        {
          // No ground: it carries on from the shot before, which made the role.
          kind: "desktop", as: "patrick", start: "/control/roles",
          lines: [
            { fr: "Patrick ouvre «Customs Declarant» avec «Open».",
              en: "Patrick opens Customs Declarant with Open.",
              do: async (s) => { await s.wait(0.6); await s.click(row(s, ROLE).getByRole("button", { name: "Open", exact: true })); await s.wait(1.2); } },
            { fr: "Un déclarant fait le même travail que les opérations sur les dossiers. Dans «Copy access from», Patrick choisit «Operations», puis «Copy».",
              en: "A declarant does the same work as operations on the files. In Copy access from, Patrick picks Operations, then Copy.",
              do: async (s) => {
                const c = s.page.getByRole("combobox", { name: "Copy access from" });
                await s.hover(c);
                await c.selectOption({ label: "Operations" });
                await s.wait(0.5);
                await s.click(btn(s, "Copy"));
                await s.wait(0.9);
              } },
            { fr: "La fenêtre prévient : tout ce que peut faire ce rôle devient identique à «Operations». Il appuie sur «Copy Access».",
              en: "The window warns: everything this role may do becomes the same as Operations. He presses “Copy Access”.",
              do: async (s) => { await s.wait(0.8); await s.click(btn(s, "Copy Access", s.page.getByRole("dialog").last())); await s.wait(1.6); } },
            { fr: "Chaque famille a un niveau : «No Access», «View», «Work», «Approve» ou «Full». «Custom» veut dire que les actions ont été réglées une à une.",
              en: "Each family has a level: No Access, View, Work, Approve or Full. Custom means the actions were set one by one.",
              do: async (s) => { for (const f of ["Monitor", "Fulfil", "Transact"]) { await soft(s, s.page.getByRole("combobox", { name: `${f}: Access` })); await s.wait(0.25); } } },
            { fr: "Le changement s'applique aussitôt à tous ceux qui ont ce rôle.",
              en: "The change applies at once to everyone who holds the role." },
            { fr: "«Hidden Fields» cache un champ à ce rôle, un salaire par exemple. «Control Tower Band» choisit les chiffres en haut de sa tour de contrôle.",
              en: "Hidden Fields hides a field from the role, such as a salary. Control Tower Band chooses the figures at the top of its Control Tower.",
              do: async (s) => { await bring(s, s.page.getByRole("heading", { name: "Hidden Fields" }), "start"); await soft(s, s.page.getByRole("heading", { name: "Hidden Fields" })); await s.wait(0.4); await soft(s, s.page.getByRole("heading", { name: "Control Tower Band" })); } },
          ],
        },
      ],
    },

    {
      name: "Les personnes extérieures",
      en: "People from outside",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/portal-access", env: "sandbox", ground: fresh,
        lines: [
          { fr: "«Portal Access» liste les personnes extérieures qui se connectent : les contacts de vos clients, et les auditeurs.",
            en: "Portal Access lists the people from outside who sign in: your clients' contacts, and auditors.",
            do: async (s) => { await s.wait(0.6); for (const t of ["All", "Clients", "Auditors"]) { await soft(s, s.page.getByRole("radio", { name: new RegExp(`^${t}`) }).first()); await s.wait(0.2); } } },
          { fr: "Ici, le portail client n'est pas activé, et l'écran le dit. Les connexions clients attendent que Praxis l'active ; les auditeurs, non.",
            en: "Here the client portal is not switched on, and the screen says so. Client logins wait for Praxis to switch it on; auditors do not.",
            do: (s) => soft(s, words(s, "The client portal is off.")) },
          { fr: "Le cabinet d'audit envoie une deuxième auditrice. Josiane appuie sur «Add Auditor».",
            en: "The audit firm is sending a second auditor. Josiane presses “Add Auditor”.",
            do: async (s) => { await s.click(btn(s, "Add Auditor")); await s.wait(0.8); } },
          { fr: "Son adresse, puis son nom : Estelle Mballa.",
            en: "Her address, then her name: Estelle Mballa.",
            do: async (s) => { const d = dialog(s, "Add Auditor"); await s.type(textbox(d, "Email"), auditor.email, { delay: 40 }); await s.type(textbox(d, "Name"), auditor.name, { delay: 55 }); } },
          { fr: "«Last Day of Access» est obligatoire : l'accès d'un auditeur se termine toujours. Josiane appuie sur «Send Invitation».",
            en: "Last Day of Access is required: an auditor's access always ends. Josiane presses “Send Invitation”.",
            do: async (s) => { const d = dialog(s, "Add Auditor"); await soft(s, textbox(d, "Last Day of Access")); await s.wait(0.4); await s.click(btn(s, "Send Invitation", d)); await s.wait(1.6); } },
          { fr: "Jusqu'à ce jour, Estelle lit tout le journal d'audit, et peut poser une question à n'importe quel membre du personnel.",
            en: "Until that day, Estelle reads the whole Audit Log, and may ask any member of staff a question.",
            do: (s) => soft(s, row(s, auditor.name)) },
          { fr: "«Resend Invitation» renvoie le lien. Le menu de sa ligne montre ses conversations, ou lui retire l'accès.",
            en: "Resend Invitation sends the link again. Her row's menu shows her conversations, or removes her access.",
            do: async (s) => { await soft(s, row(s, auditor.name).getByRole("button", { name: "Resend Invitation" })); await s.click(btn(s, `Actions for ${auditor.name}`)); await s.wait(1.4); await s.key("Escape"); } },
        ],
      }],
    },

    {
      name: "Le compte du directeur général",
      en: "The managing director's account",
      shots: [{
        kind: "desktop", as: "josiane", start: "/control/users", ground: fresh,
        lines: [
          { fr: "Sur la ligne de Patrick, Josiane ne voit que «Access» : pas d'«Edit», pas de menu.",
            en: "On Patrick's row, Josiane sees Access alone: no Edit, no menu.",
            do: async (s) => { await s.wait(0.6); await bring(s, row(s, "Patrick Etoundi")); await soft(s, inRow(s, "Patrick Etoundi", "Access")); } },
          { fr: "Seul un directeur général change l'adresse, le statut, les rôles ou le mot de passe d'un directeur général.",
            en: "Only a CEO changes a CEO's email, status, roles or password." },
          { fr: "Sa page dit «Always Full Access» : le directeur général passe tous les contrôles, et ses accès ne peuvent pas être limités.",
            en: "His page says Always Full Access: the CEO passes every check, and his access cannot be limited.",
            do: async (s) => { await s.click(inRow(s, "Patrick Etoundi", "Access")); await s.wait(1.2); await soft(s, s.page.getByText("Always Full Access").first()); } },
          { fr: "Quand l'adresse de quelqu'un change, Praxis écrit aussi à l'ancienne, pour qu'il le sache.",
            en: "When anyone's email changes, Praxis also writes to the old address, so they know." },
        ],
      }],
    },

    {
      name: "Pour conclure",
      en: "Wrapping up",
      shots: [{
        kind: "card", card: "closing",
        lines: [
          { fr: "Voilà pour les personnes et leurs accès.",
            en: "That wraps up people and their access." },
          { fr: "Un rôle par métier, des accès en plus seulement quand il le faut, et un compte archivé plutôt que supprimé.",
            en: "One role per job, extra access only when it is needed, and an account archived rather than deleted." },
          { fr: "La deuxième partie présente les approbations, leurs circuits, les alertes de conformité, le journal d'audit et le coût de Praxis AI.",
            en: "Part two covers approvals, their chains, compliance flags, the Audit Log and what Praxis AI costs." },
          { fr: "Merci d'avoir regardé.",
            en: "Thank you for watching." },
        ],
      }],
    },
  ],
};
