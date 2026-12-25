# Writing Praxis in English and French

**The rule: whoever adds a text adds its French, in the same change.** Not later, not in a
translation round. `npm run check:french` holds every change to it.

Praxis is written in English and read in both languages. A person who reads only French must be able
to do their whole job in it: every label, button, hint, message and error, on every screen. The words
to use are in [BRAND_GLOSSARY_FR_EN.md](BRAND_GLOSSARY_FR_EN.md). This file is how to get them on the screen.

---

## 1. How a text finds its French

The dictionary is `client/src/lib/i18n-dict.ts`. Its key is the English sentence itself:

```tsx
tr("Add a Bank Account")   // French reader: "Ajouter un compte bancaire"
```

`tr()` looks up those exact words. Change one letter of the English and the French is gone. When there is
no French **it shows the English and says nothing**: no error, no failed test. That is why there is a gate,
and why a text that was never wrapped looks finished to everybody who reads English.

## 2. Where to put `tr()`

**Whoever writes the text wraps it.** A component that is handed a text draws it as it comes.

| You are writing | Do this |
| --- | --- |
| Words inside a component or a function | `tr("Save Changes")`, right there: `<Field label={tr("Legal Name")}>`, `toast.success(tr("Bank account added."))` |
| A sentence with a value in it | `tv("Expires on {{date}}", { date })`. Never `` `Expires on ${date}` ``, never two halves with the value between them: French puts it somewhere else |
| A sentence with a bold word, a link or an icon in it | `trx("Ask about {{screen}}, or anything else.", { screen: <b>{name}</b> })` |
| A count | `tn(n, "{{n}} document", "{{n}} documents")`. Never `(s)` or `n === 1 ? "" : "s"`: in French 0 is singular |
| Words in a constant outside any function (tabs, columns, a map of labels) | Leave them in English there and wrap them **where they are drawn**: `tr(tab.label)`. A constant is read once, before the reader's language is known. The words still need their French in the dictionary |
| Words inside a `useMemo` | `trIn(lang, "Paid")`, with `const lang = screenLang()` in its dependencies. `tr()` there keeps the first language when the reader presses EN/FR |
| The words for a code the API sends (`OPEN`, `BANK_TRANSFER`) | `labelOf(STATUS_LABEL, row.status)` or `enumLabel(row.status)`. Both already answer in French: **never wrap them in `tr()`** |
| One English word with two meanings | `trc("Left", "alignment")`, and a dictionary line `"Left_alignment"` beside `"Left"` (§4). For a count, the meaning goes last: `tn(n, "{{n}} day left", "{{n}} days left", "expiry")` |
| A name kept in both languages in the database | `localName(row.name_en, row.name_fr)` |
| A country, a currency | `countryName(code)`, `currencyName(code, row.name)` in `lib/names.ts`. The browser knows them in French |
| The name of a role | `roleName(role.name)` in `lib/names.ts`: French for the ones Praxis ships, as typed for the others (§7) |
| The name of a document type, a client or supplier category, an account category | `documentTypeName(name)`, `clientCategoryName(name)`, `supplierCategoryName(name)`, `accountCategoryName(name)` in `lib/names.ts`. The names Praxis ships are in `packages/shared/data/shipped-names.js`, because the Excel templates say them too |
| A percentage | `percentFmt(rate)`: `19.25%`, and `19,25 %` in French |
| A name the company typed itself | As it is. A role called "Finance" by its owner stays "Finance" |
| A date, an amount, a number, a file size | The formatters in `lib/format.ts`. They write `12 500,50` for a French reader |
| The name of a screen in a menu | `navT(t, label)`, its line in the `nav` part of the dictionary, and `title_fr` in `app/screen-registry.json`. `tr()` finds it there too, so the page's own title needs no second line |
| Something that failed | `errMsg(e)`. For one rule's message, `serverWords(issue.message)` (§6) |

Three things read their text in French by themselves: `<Field error>`, `<ErrorState message>` and every
`ApiError`. The sentence comes from the server or from a shared rule, so nobody on the screen wrote it.

A tab's address stays English (`?tab=Contacts`): only its label is translated. So does anything compared,
saved or sent to the API.

```tsx
// Outside a function: English, no tr()
const TABS = [
  { key: "Overview", label: "Overview" },
  { key: "Banking", label: "Banking & Treasury" },
];

// Inside: wrapped where it is drawn
{TABS.map((t) => <Tab key={t.key} value={t.key}>{tr(t.label)}</Tab>)}
<Field label={tr("Legal Name")} about={tr("As it is written on the certificate of incorporation.")}>
<p>{tv("{{name}} answers for this account.", { name })}</p>
```

## 3. What does not need it

A product's name, a code, a sample value ("CM-DLA-01"), a unit. If the gate stops at one, say why on its
line or on the line above: `// @french:keep <reason>`. Above a whole constant or function, it covers all of
it. The legal texts, the texts sent to the AI and the
platform console are English on purpose.

## 4. Adding the French

Write the pairs in a file and let the tool put them in both halves of the dictionary:

```json
{
  "Add a Bank Account": "Ajouter un compte bancaire",
  "{{name}} answers for this account.": "{{name}} est responsable de ce compte.",
  "Left_alignment": "Gauche"
}
```

```bash
npm run check:french -- --add pairs.json
```

It refuses a pair that lost its `{{value}}` or breaks one of the rules below, and corrects a line that is
already there. Several people add French at once, so it writes each new line beside its neighbour in the
alphabet, where two branches seldom meet. If they do, keep both sides and run the check again.

To see what a screen or a folder still lacks:

```bash
npm run check:french -- --list client/src/features/masterdata
```

**Changing an English text moves its key.** Give the new text its French in the same change.

**One word, two meanings.** Before you reuse a short key that is already there, look at what it means
there. "Left" is `Gauche` for an alignment and `Sorties` for staff who left; "Order" is `Commande` or `Ordre
d'affichage`; "Rate" is `Tarif` for a price and `Taux` for a percentage. Do not change the French of a
key other screens use: give your meaning its own line, `trc("Order", "sort")` with `"Order_sort"`.

## 5. Writing the French

**Open the screen, understand what the text does there, then write what a French-speaking accountant or
transit agent would have written in that spot.** Do not translate the words. These all shipped, and each
one is correct word for word:

| English | Was | Is | Why |
| --- | --- | --- | --- |
| Rates (prices per container) | Taux | **Tarifs** | an amount in francs, not a percentage |
| Closed (opening hours) | Clôturé | **Fermé** | accounts are *clôturés*, a shop is *fermée* |
| Joint (signatory) | Conjoint | **Signataire conjoint** | alone, *conjoint* is a husband or wife |
| No file (nothing attached) | Aucun dossier | **Aucun fichier** | here a *dossier* is a shipment |
| Coverage note | Note de couverture | **Note sur la zone desservie** | an insurance document |
| Use the Default | Utiliser le défaut | **Utiliser le modèle par défaut** | *un défaut* is a flaw |
| Needs Approval (a button) | Demande une approbation | **Exiger une approbation** | a button says what it does |

**The shape follows the job.**

| It is | English | French |
| --- | --- | --- |
| A button, a menu action | Save Changes | infinitive: `Enregistrer les modifications` |
| A title, a tab, a column | Bank Accounts | noun: `Comptes bancaires` |
| A state | Approved | agrees with what it describes: `Approuvé`, `Approuvée` |
| An instruction, a hint | Pick a bank first. | `Choisissez d'abord une banque.` |
| Something just done | Bank account added. | `Compte bancaire ajouté.` |
| Something refused | This name is already in use. | what happened, then what to do: `Ce nom est déjà utilisé. Choisissez-en un autre.` |

**Rules the gate checks**

- A space before `: ; ! ? »` and after `«`. Type an ordinary space: the app makes it a no-break one.
- `vous`, never `tu`.
- Every `{{value}}` of the English is in the French.
- The settled words (glossary): `dossier d'opérations`, `circuit d'approbation`, `chiffrage`, `journal d'audit`,
  `demande de décaissement`, `IA Praxis`; never `locataire`, `sandbox` or `bac à sable`.

**Rules nobody can check for you**

- **Sentence case, always.** English titles are Title Case; French ones are not: `Comptes bancaires`,
  not `Comptes Bancaires`. Accents stay on capitals: `Écritures`, `À payer`.
- **A value has no gender you can know.** `{{what}} est supprimé` prints "Cette adresse est supprimé".
  Turn the sentence round: `Suppression de {{what}}`, `Alerte levée : {{what}}.`
- **A word that will stand after different things** ("Active", "None", "Keep It") is masculine for one and
  feminine for the next. Choose a form that suits both (`Conserver`, `Sans limite`) or give each its line.
- **Name a button or a screen as it is written on the screen, in French**, between « »: `Cliquez sur
  « Nouvelle ligne »`. Look it up in the dictionary, do not translate it again.
- **Words that look alike and are not:** *éventuellement* is "possibly", *actuellement* is "at the
  moment", *définitif* is "final", *supporter* is "to bear", *passer un contrôle* is "to be checked".
- **French is about a fifth longer.** Open the screen in French at phone width: nothing cut, nothing
  overlapping. If a label does not fit, find a shorter word, not an abbreviation.
- Keep what the trade says: ETA, B/L, TVA, débours, connaissement. Never invent an acronym.

## 6. What the server says

**The server writes English, as it always has.** An error's sentence is translated when it reaches the
screen (`client/src/lib/server-words.ts`), and its French is in the same dictionary:

```js
throw new AppError("ON_HOLD", `Client ${row.code} is on hold`, 409);
```

```json
{ "Client {{code}} is on hold": "Le client {{code}} est bloqué" }
```

- A value leaves a gap, and the words around it are what the sentence is recognised by. What you call the gap
  matters in two cases: the names in the table below, and the ones that take a number and nothing else:
  `{{n}}`, `{{count}}`, `{{total}}`, `{{days}}`, `{{hours}}`, `{{minutes}}`, `{{pct}}`, `{{percent}}`. An amount and
  a day are written the French way in any gap but those kept for somebody's words or a name.
- Several sentences are looked up one by one, so one that is already in the dictionary needs nothing more.
- A choice inside a sentence is two sentences, and each needs its French:
  `` `${n} file${n === 1 ? "" : "s"} left` `` is "{{n}} file left" and "{{n}} files left".
- Put enough words around a gap to recognise the sentence. "{{a}} {{b}}" could be anything.
- The same holds for a rule's message in `packages/shared`: `.min(1, "Choose a bank.")`.
- A sentence about a column (`survivor_id is required`) is for the developer and is left alone. A person
  should never meet it: check the field on the screen first.

**An alert in the bell is English on the server too, and its French is kept beside it** (`title_fr`, `body_fr`,
migration 15795): from the words of its email when it has them (`mail/words.js`), or from the producer,
`notify({ title, body, fr: { title, body } })`. The bell shows what is kept (`alertOf` in the same file). For an
older alert, or one with no French kept, it looks the English up (`alertWords`). So its title and its line need
their French like any other sentence, wherever they are written (`notify({ title, body })`, a helper that answers
`{ title, body }`, `src/shared/notifications/notify-events.js`). The name of a record or the reason somebody
gave arrives in the middle of the line, so these gaps have a meaning:

| Gap | What stands there | Shown as |
| --- | --- | --- |
| `{{record}}` | a record: "Invoice FA-2026-0012, Acme" | its kind in French, then the rest as it is. The kind is a line of its own, in small letters: `"Invoice_record": "facture"` |
| `{{typed}}` | what somebody typed or chose: a reason, a company's name, the job they named. Best at the end of its sentence, where it can be as long as it likes | as it is, even when the app has the word |
| `{{name}}`, `{{who}}`, `{{person}}`, `{{company}}`, `{{client}}`, `{{party}}` | a name | as it is: "Sunday" is a colleague here, not a day |
| `{{list}}` | the app's words one after the other: "Legal Name, NIU and 2 more" | each in French |
| `{{field}}`, `{{event}}` | one of the app's words: "Legal name", "Role changed" | in French |
| `{{named}}` | a name Praxis ships or the company chose: a type of document, a charge | in French when the app has it, otherwise as the company wrote it |
| `{{fields}}` | several of those: "Commodity, Our Own Field and 2 more". Any other "and" is part of a name | each like `{{named}}` |
| `{{charges}}` | the same, with the server's "and" before the last one: "Handling, Crane Hire and Storage" | each like `{{named}}` |
| `{{paper}}` | a paper and whose it is: "Driving licence 1234 · Paul Ndongo" | its type like `{{named}}`, the rest as it is |
| `{{holder}}` | a person, or "the" and a role | the person as they are, the role in French |
| `{{people}}` | names, with how many more and what is said of each: "Awa Ngono (90%), Paul Atiock and 2 others" | the names as they are, the rest in French |
| `{{kpis}}` | the measures of a review, with how many more | each as the review names it (`"Attendance_kpi"`), or as the company wrote it |
| `{{task}}` | the name of a task or an event | in French when Praxis wrote it ("Follow up: invoice FA-2026-0012"), as typed when a person did |
| `{{onday}}` | a day, with its hour: "Tue 1 Dec, 14:00" | the French way: « mar. 1 déc., 14:00 » |
| `{{elapsed}}` | how long something lasted: "2d 4h" | « 2 j 4 h » |
| `{{why}}` | a refusal of the server, inside a sentence of its own | in French when the refusal has some |
| `{{reason}}`, `{{note}}`, `{{text}}` in an alert | what somebody wrote | as it is |
| `{{problem}}`, `{{problems}}` | what is wrong, a sentence of its own, or several with a comma between: "Missing Taxpayer Card, Unverified bank account" | each in French, or the whole sentence stays in English |
| `{{cells}}` | the words a cell of a template takes: "BANK, MOBILE_MONEY" | the words of the French template, each on a line of its own: `"BANK_cell": "VIREMENT"` |
| `{{category}}` | a category of treasury account, one Praxis ships or the company's own: "Petty Cash" | in French when Praxis ships it, otherwise as the company wrote it |
| `{{module}}` | a permission, as the menu names it: "Billing: Invoices" | in French |

```json
{ "Your {{record}} was rejected. Reason: {{typed}}": "Votre demande est rejetée : {{record}}. Motif : {{typed}}" }
```

Parts kept apart by " · ", or on lines of their own, are looked up one by one, and one of a word or two is taken
for a name. What stands after "Note: " is somebody's, on as many lines as they took. When something in a line has
no French, the whole line stays in English: never half of each.

**An alert that only passes on what somebody wrote** (a chat message, the name of a task) is shown exactly as
they wrote it. Add its event to `TYPED` in `server-words.ts`, to `MESSAGE` when its title is a person's name,
or to `REASONED` when its line is a reason somebody gave, then " · From " and who it is from. Otherwise a message
that says "Approved" reaches a French reader as « Approuvé ».

**A phone shows what the server kept**, in the language its owner has the app in, and English when no French was
kept. So never write French in `title` or `body`, even for a reader you know reads French: what is grouped, searched
and "already told" is read there. When an alert's words come in two languages (a milestone's name), write it whole in
both (`src/modules/operations/milestone/milestone.late.js`).

**What a rule answers about an uploaded file** (`{ error: "…" }` in a `*.rules.js`) is read by the check like any
other sentence. A box's own mistake comes back as "Email: Invalid email address", and is put together from the two:
the box's name and the sentence.

The email of the same alert has its own words in both languages (`src/shared/notifications/mail/words.js`),
printed documents have their own templates, and Help has a French file beside each chapter
(`doc/manual/README.md` §8).

## 7. The names Praxis ships

Roles, tax codes, document types, treasury categories: names that Praxis creates in a new company are
translated like any other text, by their English name. As soon as somebody renames one, their word is
shown as they typed it, in both languages.

## 8. The gate

```bash
npm run check:french
```

It reads the dictionary, every screen, and what the server says: its refusals, the notes on a form's fields,
its messages, warnings, reasons and alerts. It also reads the statuses a migration gives a `status`, `state` or
`stage` column: a new `APPROVED_LOCKED` needs the French of "Approved locked", or of "Open_state" when the word
alone means something else. It takes about ten seconds, and runs before each push and on each pull request. It
says which text, on which line, and what to do.

A `title`, a `label` or a `note` that the server puts in an answer is not read: the check cannot tell the
app's words from the ones a company typed. Give those their French yourself, as in §6.

**The list.** Texts that had no French when the gate arrived are in `scripts/french-baseline.json`. They
block nobody, and the list only gets shorter. When you translate some of them, take them off with
`npm run check:french -- --update-baseline`. If you touch a sentence that is on the list, it is yours: give
it its French.

**What it cannot see: whether the French is right.** Before the pull request, somebody who did not write
the French reads every new line on the screen where it appears, against §5 and the glossary. For work done
by an agent, that is a second agent, started in the background with this guide, the list of new pairs and
the screens to open, and told to look for mistakes rather than to confirm.
