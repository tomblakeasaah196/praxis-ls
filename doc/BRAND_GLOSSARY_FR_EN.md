# Praxis LS — Bilingual Glossary & French Style Rules

**What this is for.** Every word of customer-facing copy, in both languages, is
written against this file: the website, the app UI, documents, mail, the deck,
sales collateral. It exists so that a buyer who reads "Operation file" on
praxisls.com and then sees **Dossier d'opérations** in the demo recognises the
same system — and so no French sentence we publish reads as a translation.

**Source.** The app's own dictionary, `client/src/lib/i18n-dict.ts`, plus
`doc/OHADA_Accounting_Tax_KnowledgeBase.md`. Where this file and the dictionary
disagree, **fix both in the same PR** — a glossary that has drifted from the
product is worse than none.

**How to put a text on a screen in both languages** is
[TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md): where `tr()` goes, how to add the
French, and the gate that checks it. This file is only the words.

> **Amended 2026-12-24, owner decision.** Where this file and the app used
> different words, the app's words stay, because people already work with them:
> _dossier d'opérations_, _circuit d'approbation_, _permissions_, _chiffrage_,
> _Test_ and _Live_. The lines below were corrected to match, and
> `npm run check:french` refuses the old ones it can tell apart (the list is
> `SETTLED` in `scripts/check-french.js`).
>
> **Amended 2026-12-26, owner decision.** That holds for the words it names,
> and for no other. For everything else, THE RULE:
>
> **A French word is not right because it is already in the app, in this
> glossary, in a guide or in somebody's notes. It is right when it says what is
> really under it.** So open the screen, read the lines under the name, and ask
> whether an accountant or a transit agent in Cameroon would expect them there.
> Where the same English word stands for two things, each gets its own French
> (`trc()`, TRANSLATION_GUIDE). Where one thing has two names, one of them goes.

---

## 0. The rule that matters most

> **French is the source language for this domain. English is the peer
> translation — not the other way round.**

The vocabulary of OHADA freight forwarding _is French_: transitaire,
dédouanement, connaissement, régie d'avance, liasse fiscale. Copy drafted in
English and translated outward produces text that is grammatically perfect and
audibly foreign to the exact buyer you want. Draft FR first. Then write EN as
its own document, not as a mirror of it.

### The trap that would cost the most

| English                            | ❌ Never  | ✅ Always   |
| ---------------------------------- | --------- | ----------- |
| **file** (the operational dossier) | _fichier_ | **dossier** |

`fichier` means a computer file. A transitaire reading "fichier d'opérations"
hears "the software's data file" and concludes the product was built by people
who have never stood in a customs hall. This is the single highest-cost
mistranslation available in this domain.

Note the direction of travel: we are renaming **dossier → file in English**
(the term appears ~3,164 times across `client/ src/ packages/
platform-console/`, overwhelmingly in English prose and JSDoc). French keeps
_dossier_ and should use it **more** than it currently does.

---

## 1. Logistics & operations

| English                         | Français                                 | Note                                                                       |
| ------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------- |
| Operations file                 | **Dossier d'opérations**                 | "dossier" alone once it is clear; _dossier transit_ for a pure transit job |
| Transit order                   | Ordre de transit                         |                                                                            |
| Freight forwarder               | **Transitaire**                          | the buyer's own word for themselves                                        |
| Licensed customs broker         | Commissionnaire en douane agréé          |                                                                            |
| Customs clearance               | **Dédouanement**                         | not _dégagement_                                                           |
| Customs declaration             | Déclaration en douane                    |                                                                            |
| Customs duty                    | Droits de douane                         |                                                                            |
| Bonded warehouse                | Entrepôt sous douane                     |                                                                            |
| Bill of lading (B/L)            | **Connaissement**                        | sea                                                                        |
| Air waybill (AWB)               | Lettre de transport aérien (LTA)         | air                                                                        |
| Waybill / consignment note      | Lettre de voiture                        | road                                                                       |
| Consignee                       | Destinataire                             |                                                                            |
| Shipper                         | Expéditeur                               | _chargeur_ in shipping-line context                                        |
| Carrier                         | Transporteur                             |                                                                            |
| Container                       | Conteneur                                | never _container_                                                          |
| TEU                             | EVP                                      | _équivalent vingt pieds_                                                   |
| Milestone                       | **Jalon**                                | _étape_ only in a generic UI sense                                         |
| ETA / ATA                       | ETA / ATA                                | kept — the industry uses them                                              |
| Port of discharge (POD)         | Port de déchargement                     |                                                                            |
| Delivery note                   | Bon de livraison (BL)                    |                                                                            |
| Warehouse                       | Entrepôt                                 |                                                                            |
| Inbound / receiving             | Entrées en entrepôt                      | _Entrées_ on the menu; the paper is a _bon de réception_                   |
| Goods received note (GRN)       | Bon de réception                         |                                                                            |
| Outbound / dispatch             | Sorties d'entrepôt                       | _Sorties_ on the menu; _expédier_ for sending the goods                    |
| Stock · Inventory (the screen)  | Stock · **Stocks**                       | what is on hand; _inventaire_ is only the act of counting it               |
| Cycle counting                  | Comptages                                |                                                                            |
| Fleet                           | Flotte · parc automobile                 | _parc_ for the asset register                                              |
| Dispatch (vehicles)             | Affectation des véhicules                |                                                                            |
| Driver                          | Chauffeur                                | the person; the menu page with their licences is **Permis de conduire**    |
| Vehicle compliance (the screen) | **Assurances et visites techniques**     | dated papers and costs of a vehicle                                        |
| Work order (a vehicle)          | **Ordre de réparation**                  | not the _ordre de travail_ of a file's first milestone                     |
| Fuel log                        | **Suivi du carburant**                   |                                                                            |
| Equipment (warehouse)           | **Engins de manutention**                | forklifts and the like                                                     |
| Extra-charge simulation         | **Simulation de charges additionnelles** | demurrage, detention, storage, before they are billed                      |
| Assumptions (a service)         | **Réserves sur les délais**              | what a client reads beside the expected dates                              |
| Core (a line of a service)      | **Habituel** · frais habituels           | the lines a service nearly always has; the others are _en supplément_      |
| Fuel                            | Carburant                                |                                                                            |
| Maintenance                     | Entretien                                | _maintenance_ acceptable for scheduled work                                |

## 2. Accounting & tax (OHADA / SYSCOHADA)

| English                            | Français                                              | Note                                                                                                        |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Chart of accounts                  | **Plan comptable**                                    |                                                                                                             |
| General ledger                     | **Grand livre**                                       |                                                                                                             |
| Journal / journals                 | Journal · journaux                                    |                                                                                                             |
| Journal entry                      | Écriture comptable                                    |                                                                                                             |
| Posting                            | Comptabilisation · imputation                         | "posts to the ledger" → _s'impute au grand livre_                                                           |
| Trial balance                      | Balance générale                                      |                                                                                                             |
| Financial statements               | États financiers                                      |                                                                                                             |
| DSF                                | **Déclaration Statistique et Fiscale**                | always expand on first use                                                                                  |
| Liasse fiscale                     | Liasse fiscale                                        | no English equivalent — keep in EN copy too                                                                 |
| Accounts receivable                | Créances clients                                      |                                                                                                             |
| Accounts payable                   | Dettes fournisseurs                                   |                                                                                                             |
| Proforma invoice                   | Facture proforma                                      |                                                                                                             |
| Final invoice                      | Facture définitive                                    |                                                                                                             |
| Credit note                        | Avoir                                                 | not _note de crédit_                                                                                        |
| VAT                                | **TVA**                                               |                                                                                                             |
| Withholding tax · rate             | Retenue à la source · **Taux de retenue à la source** |                                                                                                             |
| Tax Center (the screen)            | **Déclarations fiscales**                             | the returns and their deadlines                                                                             |
| Tax (the Master Data screen)       | **Taxes et taux**                                     | the tax codes and their rates, by country                                                                   |
| Tax jurisdiction                   | **Pays d'imposition**                                 | _juridiction_ is a court: only for the court a contract names                                               |
| Fixed assets                       | Immobilisations                                       | the register of trucks, machines and software                                                               |
| Asset (the kind of a line)         | **Actif**                                             | money that comes back: a caution, a deposit. Never _immobilisation_ there                                   |
| Revenue (the kind of a line)       | **Prestation**                                        | what the client pays you for; _chiffre d'affaires_ is a total of sales                                      |
| Cash-flow statement (TAFIRE)       | **Tableau des flux de trésorerie**                    | its SYSCOHADA name since 2018; _TAFIRE_ is the old one                                                      |
| Financing (Treasury)               | **Emprunts et prêts**                                 | _financement_ only for the family of cash flows                                                             |
| Treasury transfer                  | **Virement interne**                                  | between two accounts of the company                                                                         |
| Budget reconciliation (the screen) | **Prévu et réel par dossier**                         | one file's sheet is a _rapprochement_                                                                       |
| Proformas & Deposits (the screen)  | **Avances clients**                                   |                                                                                                             |
| Financial Dictionary               | **Catalogue des frais**                               | one item is a _ligne du catalogue_, never a _rubrique_: a _rubrique client_ is the heading the client reads |
| Depreciation                       | Amortissement                                         |                                                                                                             |
| Disbursement (forwarder's advance) | **Débours**                                           | precise and industry-standard                                                                               |
| Imprest / petty-cash float         | **Régie d'avance**                                    | already used in the PRD                                                                                     |
| Costing                            | **Chiffrage**                                         | the document; the menu that holds it is _Coûts_. Never _costing_, _fiche de coûts_ or _étude de coûts_      |
| Margin simulator                   | Simulateur de marge                                   |                                                                                                             |
| Three-way match                    | Rapprochement à trois voies                           |                                                                                                             |
| Purchase order                     | **Bon de commande**                                   | on the menu and on the paper alike; never _commande fournisseur_                                            |
| Purchase request                   | Demande d'achat                                       |                                                                                                             |
| Immutable ledger                   | Journal inaltérable                                   |                                                                                                             |
| Audit trail                        | **Journal d'audit**                                   | never _piste d'audit_                                                                                       |
| Segregation of duties              | Séparation des tâches                                 |                                                                                                             |
| Approval chain / workflow          | **Circuit d'approbation**                             | its parts are _étapes_                                                                                      |
| Rate · Expense Rates               | **Tarif** · **taux** · Tarifs                         | _tarif_ for a price in francs, _taux_ for a percentage or an exchange rate; never _taux de frais_           |
| Charge                             | Frais · ligne de frais                                | _frais_ has no singular: never _un frais_                                                                   |
| Signing or validation authority    | Habilitation                                          | what a person may sign or approve; not a screen permission                                                  |
| Cash request                       | **Demande de décaissement**                           | one thing with the payment request; never _demande de fonds_                                                |
| Payment request                    | Demande de décaissement                               | never _demande de paiement_                                                                                 |
| Treasury account                   | Compte de trésorerie                                  | the Master Data page is **Comptes de trésorerie**, the area is _Trésorerie_                                 |
| Petty cash · custodian             | Petite caisse · dépositaire                           |                                                                                                             |
| Financial year                     | Exercice comptable                                    |                                                                                                             |
| Month-end close                    | Clôture mensuelle                                     |                                                                                                             |
| Costing & Cash (notifications)     | **Coûts et décaissements**                            | news only; decisions are _Approbations_                                                                     |

## 3. Product, platform & security

| English                    | Français                          | Note                                                             |
| -------------------------- | --------------------------------- | ---------------------------------------------------------------- |
| Tenant                     | **Société** · organisation        | ❌ never _locataire_ — that is a landlord's tenant               |
| Your company               | Votre entreprise                  | _société_ for a company in general, or one of the group          |
| Corporate entity           | Entité juridique · entité         | the full name on a menu or a title, _entité_ after               |
| User                       | Utilisateur                       |                                                                  |
| Role                       | Rôle                              |                                                                  |
| Management (the role)      | **Comité de direction**           | beside _DG / Direction générale_, which is one person            |
| Department                 | **Département**                   | never _service_, which is what the company sells                 |
| Permissions                | **Permissions**                   | in a sentence: _vous n'avez pas l'autorisation de…_              |
| Record                     | Fiche                             | _enregistrement_ for a row nobody opens                          |
| Delete · Remove · Withdraw | Supprimer · Retirer · Retirer     | _retirer_ keeps the thing, _supprimer_ does not                  |
| Archive · Restore          | Archiver · Restaurer              |                                                                  |
| Upload · Attach            | Importer · Joindre                |                                                                  |
| Required · Optional        | Obligatoire · Facultatif          |                                                                  |
| Overdue · Due date         | En retard · Échéance              |                                                                  |
| Owner (of a task, a stage) | Responsable                       | _propriétaire_ only for who owns property or shares              |
| Owner (of a client)        | **Bénéficiaire effectif**         | the persons behind the company, as the bank asks for them        |
| Account manager            | **Chargé de clientèle**           | never _chargé de compte_ or _gestionnaire de compte_             |
| Registrations (a client)   | **Identifiants légaux**           | NIU, RCCM and the like                                           |
| People & Shareholding      | **Dirigeants et actionnaires**    |                                                                  |
| Leave (the screen)         | **Congés et missions**            |                                                                  |
| General enquiries          | **Demandes de contact**           | what came through the website                                    |
| Success stories            | **Réalisations**                  | in the app; the website keeps its own words                      |
| Analytics (My Workspace)   | **Suivi des tâches**              |                                                                  |
| Support & Feedback         | **Assistance et suggestions**     | one item is a _ticket_                                           |
| Line manager               | Responsable hiérarchique          |                                                                  |
| Staff                      | Personnel                         | one person is _un employé_                                       |
| Milestone · Step           | Jalon · Étape                     |                                                                  |
| Dashboard                  | Tableau de bord                   |                                                                  |
| Report                     | Rapport · état                    | _état_ for a standard accounting output                          |
| Settings                   | Paramètres                        |                                                                  |
| Praxis AI                  | **IA Praxis**                     | _l'IA Praxis_ in a sentence                                      |
| Test (the practice data)   | **Test**                          | _mode Test_, _données de test_; never _sandbox_ or _bac à sable_ |
| Live (the real data)       | **Live**                          | _mode Live_, _données réelles_                                   |
| Go-live                    | Mise en production                |                                                                  |
| Onboarding (a customer)    | **Mise en service** · déploiement | ❌ never _embarquement_                                          |
| Feature                    | Fonction · fonctionnalité         |                                                                  |
| Release                    | Version                           |                                                                  |
| Backup                     | Sauvegarde                        |                                                                  |
| Restore drill              | Test de restauration              |                                                                  |
| Data residency             | Localisation des données          |                                                                  |
| Retention                  | Conservation                      |                                                                  |
| Support ticket             | Ticket de support                 |                                                                  |
| White-label                | Marque blanche                    |                                                                  |
| Dedicated database         | Base de données dédiée            |                                                                  |

### The six families of the top bar

| English   | Français          | What it holds                              |
| --------- | ----------------- | ------------------------------------------ |
| Monitor   | **Pilotage**      | Mon Praxis, the Control Tower, reports     |
| Engage    | **Commercial**    | leads, quotations, mail, the client portal |
| Fulfil    | **Exploitation**  | operations files, transport, warehouse     |
| Transact  | **Finances**      | costing, invoices, treasury, accounting    |
| Empower   | **Équipes**       | staff, payroll, recruitment, training      |
| Configure | **Configuration** | master data, library, control, settings    |

The French training videos say the English names aloud, so the French Help
shows both the first time: **Configure** « Configuration ».

## 4. Website & conversion

| English                | Français                       |
| ---------------------- | ------------------------------ |
| Book a demo            | **Demander une démo**          |
| Talk to us             | Parlons-en                     |
| Learn more             | En savoir plus                 |
| See how it works       | Voir comment ça marche         |
| Pricing                | Tarifs                         |
| Contact sales          | Contacter l'équipe commerciale |
| Log in                 | Se connecter                   |
| Security               | Sécurité                       |
| Standards              | Normes                         |
| Customers / case study | Références · étude de cas      |
| Documentation          | Documentation                  |
| Get started            | Commencer                      |

---

## 5. French style rules

These are what separate professional French from translated French. They are
mechanical, they are checkable, and readers in this market notice every one.

### Typography

1. **Narrow non-breaking space before `: ; ! ?` and `»`.** `Tarifs : sur
demande` — never `Tarifs: sur demande`. In the app's dictionary **type an
   ordinary space**: the app turns it into a non-breaking one when it draws it.
2. **Guillemets, not quotes.** « comme ceci », with a non-breaking space inside
   each.
3. **Sentence case in headings — except LABELS on the public website and the
   client portal, which are Title Case in both languages.**
   ✅ `Une comptabilité conforme, écriture par écriture` (the staff ERP, and any
   sentence anywhere)
   ❌ `Une Comptabilité Conforme, Écriture Par Écriture` (capitalised small words
   are wrong under either rule)

   > **Amended 2026-10-01 — owner decision D5** (tenant review of 29 Sep 2026,
   > `doc/tenant-review-2026-09-29/register.md`, answered 2026-10-01). This
   > rule said "French has no title case", without exception. The owner made
   > Title Case the standard for every **label** on the **public website and
   > the client portal's chrome**, in English **and French**: nav and footer
   > links and column titles, buttons and calls to action, page and section
   > headings (the hero headline included), eyebrows, card titles, tabs, form
   > field labels, pills — `Nos Réalisations`, `Portail Client`,
   > `Demander un Devis`.
   >
   > **Scope.** Sentences, paragraphs, hints, placeholders, toasts, error
   > messages and legal text stay as written, in both languages. The staff ERP
   > (`client/`) keeps sentence case. Small words stay small in Title Case
   > (`de`, `du`, `un`, `et`, `par`… — the list in
   > `packages/shared/text/title-case.js`), and accented capitals (rule 6)
   > still apply: `Écriture par Écriture`.
   >
   > **How it holds.** No string is retyped: the casing is applied at render by
   > one post-processor (`public-web/src/lib/label-case.ts`), to the keys
   > classified LABEL in `scripts/gen/site-copy-case.js`; `npm run check:i18n`
   > fails on a key that list does not classify. A tenant may switch it off —
   > Website › Theme › Label capitalisation: _As written_.

4. **Numbers:** non-breaking space as thousands separator, comma as decimal —
   `1 250 000,50 XAF`. Currency **after** the amount. English: `XAF 1,250,000.50`.
5. **Dates:** `20 août 2026` — month lowercase, no ordinal. English: `20 August 2026`.
6. **Accents on capitals are mandatory.** `États financiers`, `Écritures`.
   Dropping them is the clearest tell of machine output.
7. **Percentages:** `15 %` with a non-breaking space. English: `15%`.

### Register

8. **Always `vous`.** Never `tu`, in any surface, including error messages.
9. **Prefer the active voice and the present tense.** French B2B copy drifts
   into heavy nominalisation; resist it. ✅ `Chaque opération s'impute au grand
livre.` ❌ `L'imputation de chaque opération au grand livre est assurée.`
10. **Keep the anglicisms the industry actually speaks** — ETA, ATA, B/L,
    incoterm, reporting — and translate the ones it does not. When unsure, ask a
    transitaire, not a dictionary.
11. **Never machine-translate a heading, a CTA or a legal line.** These are the
    three places a bad translation is most visible and most expensive.

### Length

12. **French runs 15–25% longer than English.** Every layout must survive it.
    Test the FR build at 320px before signing off any component, and never set a
    fixed-width button around an English string.

---

## 6. Terms we do not translate

`OHADA` · `SYSCOHADA` · `DSF` · `liasse fiscale` · `régie d'avance` · `débours` ·
`Incoterm` · `ETA` / `ATA` · `B/L` · `LTA` · `TVA` · `XAF` / `XOF` · `Praxis LS`

_Liasse fiscale_, _régie d'avance_ and _débours_ stay French **in the English
copy too**. There is no English equivalent that a reader in this market would
recognise, and using the French term signals that we know the domain.

---

## 7. Adding a term

1. Add the pair here, in the right section.
2. Add or correct its lines in the app's dictionary, with
   `npm run check:french -- --add` ([TRANSLATION_GUIDE.md](TRANSLATION_GUIDE.md) §4).
   To retire a word for good, add it to `SETTLED` in `scripts/check-french.js`.
3. If it appears on the website, update both language trees in the same PR.

One term, one meaning, three places. Anything less and the drift starts again.
