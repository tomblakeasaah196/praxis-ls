# Writing a Help Center chapter

This folder is the Praxis LS user guide: what a person reads in the Help Center, the Help panel, ⌘K and
Praxis AI's answers. Read `doc/HELP_CENTER.md` first (why it is built this way, and how an area chat
works, §13). This file is how to write a chapter, for the people and the chats that write them.

`doc/manual/getting-started.md` is the model chapter (written in Help Center PR 1). When this file and the
model disagree, the model is wrong: fix it.

---

## 1 · Who reads it

Someone at a freight, customs or logistics company in Central or West Africa, at work, on a computer at a
desk or on a phone at the port. They know their job well and are not technical. Many think in French and
read the guide in French: every chapter has its French file beside it (§8, `doc/HELP_CENTER.md` §5.4). They open help because
they are stuck **right now**, so the answer comes first and the background after, if at all.

## 2 · The voice

- **"You"**, present tense. Steps are commands: "Press **Post entry**." One action per step.
- **Short sentences** (twenty words is a lot). Plain words: "send", not "transmit"; "pick", not "select
  from the dropdown". A term the product uses (proforma, disbursement, dossier) is used as the product uses it.
- **Name the thing exactly as the screen does**, in bold: **Post entry**, **Reverse**. Never paraphrase a
  button. The gate looks every bold name up in the client's source (§4.6).
- **Say what happens next**: what the screen shows after the press, where the record went, who is told.
- **Every message a person can meet**, and what to do about it: a refusal, a validation error, an empty
  list, "is not part of your access". A table of them closes each section (§5).
- **No em dash, no double dash**, anywhere (a colon, a full stop or a comma does the job; `CLAUDE.md`, sixth
  rule). A hyphen is fine (`31-60 days`).
- **Dates day-first** in examples (`27/07/2026`), amounts as the product prints them (`1 250 000 XAF`).
- **Never write "Smart LS"** or any tenant's name. Pictures show the workspace as it looks; the text says
  "your company" or "your workspace" (`doc/HELP_CENTER.md` §6.3). The gate refuses it.
- **No explaining how the system is built.** Not "the server checks", not "a job runs every 15 minutes".
  Say what the person sees: "It can take a few minutes to appear."
- **Chrome is Title Case, sentences are sentence case**, as in the product (rule six). Section and task
  titles are Title Case: "Post an Entry". Steps and notes are sentences.

## 3 · A chapter's shape

One file per shell area, named by its `areas.ts` key: `library.md`, `control.md`; a big area has one per group of
its tabs (`hr-people.md`, `hr-time.md`). A subject that crosses several areas is a topic, one file of its own
(`finance-law-rates.md`, §4.1).

**A long chapter is read one `##` section at a time**, each on a page of its own (`doc/HELP_CENTER.md` §5.5), and
most readers arrive on one straight from a search. So a section stands alone: never "as above" or "further down"
about another section, always a link to it. Inside a chapter:

1. **Front matter** (§4.1).
2. **An opening paragraph**: what this area is for, in two or three sentences, and who uses it.
3. **One section per screen**, in the order the ribbon shows them, each:
   - one or two sentences on what the screen is for;
   - a picture of it, with numbered markers on what matters (§4.8);
   - what you see: a table of its columns, filters and statuses, and what each means;
   - its **tasks**, each a `###` with numbered steps, and a picture where a form or a dialog opens;
   - **Messages You May See**: Message, What it means, What to do (§5);
   - the video moments that show it, when a video exists (§4.9).
4. **Tabs** of a record (a dossier's Costing, Documents, Money) are sections too, with `screen=` naming the
   route and its `?tab=`.
5. A closing `#### Related` list: the sections in other chapters a person goes to next.

Elaborate is the standard (`doc/HELP_CENTER.md` §2, decision 11): every button, field, column, filter,
status and message of every screen of the area. If a screen has it, the chapter says it.

## 4 · The format

Examples use the real Journals screen where they can. Anything in `<angle brackets>` is a placeholder,
and a message or a rule shown only as an illustration says so.

### 4.1 Front matter

```md
---
title: Finance
area: finance
summary: Invoices, proformas, receipts, journals and statements.
covers: client/src/features/accounting, src/modules/finance/journal_entry
---
```

- `title` (required): the area's name as the rail shows it.
- `area`: an `areas.ts` key; the module whose folder the chapter sits in, in the order of the module's tabs.
- `areas`: for a **topic**, the two or more modules it covers, instead of `area`:

  ```md
  title: Updating Rates for a New Finance Law
  areas: hr, master
  ```

  It is listed in the **Topics** folder and in the folder of each module. Use it for one job that takes a
  person through several modules (a new finance law, closing a month), not for a chapter that merely links to
  others.
- `order: 0`: Getting Started, which is about no module, has this and neither of the two above.
- `summary` (required): one line, shown in the contents.
- `covers`: extra code paths whose change must touch this chapter (the feature folders of the chapter's
  routes are always covered).

### 4.2 Sections

```md
## Journals {#finance-journals screen=/finance/journals}
```

- `{#slug}` is required and unique across the whole guide: `<chapter>-<thing>`, lowercase and dashes.
  Never rename a slug once merged: links, ⌘K results and Praxis AI's citations point at it.
- `screen=` is a route from `client/src/app/screen-registry.json`, with `?tab=<value>` for a tab (the
  tab's `value`, not its label). The section reaches only readers who can open that route, and the Help
  panel shows it when that route is on screen.
- `needs="..."` narrows the section further (§4.4).

### 4.3 Tasks and steps

```md
### Post an Entry {#finance-post-entry needs="MOD-55 create"}

1. Open [Finance · Journals](/finance/journals).
2. Press **Post entry**. ![The Post entry form](shot:finance-journals-post)
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Date** | The day the entry belongs to, `27/07/2026` | Yes |

4. {needs="MOD-55 approve"} To undo a validated entry, press **Reverse** on its row.
```

- A task is one job, `### Title {#slug}`, inside a section.
- Steps are a numbered list. A step may begin with `{needs="..."}`. A picture on a step's line, or indented
  under it, belongs to the step. A table indented under a step belongs to it.
- Steps are renumbered for each reader after the steps they cannot do are removed, so never write "as in
  step 3": link the task instead.
- `#### Title` is a plain sub-heading inside a section or task (Messages You May See, Related): no slug,
  not a result in search on its own, it belongs to the section or task above it.

### 4.4 Needs

`needs` takes `MOD-xx action`, several separated by commas (all are needed), or `A or B` (either is
enough).

- The module is the one the **route** is guarded with (`requirePermission` in its routes file), which is
  not always what the label suggests (rule seven of `CLAUDE.md`).
- The action is `view` or a grant action: `create`, `edit`, `delete`, `approve`, `export`, `validate`,
  `disburse`, `test`. RBAC says `edit`, never `update`.
- A task or step that presses a write button declares that button's grant, or sits in a section or task
  that does. A reader without it never receives the step.

### 4.5 Links

- `[Finance · Journals](/finance/journals)`: opens a screen. Write the screen's name as the text, area
  then screen. The gate checks the route exists. The reader who follows it gets **Back to Help · Step N**.
- `[Post an Entry](#finance-post-entry)`: another section or task.
- `https://…`: a page outside. Rare.

A link to a screen or a section the reader cannot open becomes plain text for them. Write the sentence so
it still reads.

### 4.6 Bold, italic, code

- **Bold** is a name on screen, exactly: **Post entry**. Never emphasis. The gate finds every bold name in
  `client/src` (whitespace folded, so a label split across JSX lines is found). A name the screen builds
  from data (**New Service Type**) is written as the screen shows it if its words are in the source;
  otherwise not in bold.
- *Italic* is sample data (*Patrick Etoundi*) or, rarely, emphasis.
- `Code` is something to type: `27/07/2026`, `DLA-IMP-2026-0142`.

### 4.7 Notes

```md
> **Tip:** Press `?` on any screen to open help for it.

> **Important:** <What cannot be undone, said once, at the step where it happens.>
```

A plain `>` line is a note with no label. A consequence (what cannot be undone) is **Important**.

### 4.8 Pictures

In the text: `![What it shows](shot:<id>)`. Anywhere in the file, the picture's spec, as a fenced block:

````md
```shot finance-journals-post
open: /finance/journals
as: serge
do:
  - click: button "Post entry"
  - wait: dialog
crop: modal
marks:
  1: label "Date" | The day the entry belongs to
  2: button "Add line" | One line per account
  3: button "Post" | Saves and posts the entry
```
````

| Key | Means |
|---|---|
| `open` | The route to open (in TEST, on the filming copy) |
| `as` | Who is signed in: a key of `scripts/video/cast.js` (`patrick` CEO, `nadege` Management and Operations, `brice` and `carine` Operations, `serge` Finance). A role the area needs and the cast lacks is added to the cast, never in the spec |
| `ground` | Only for a signed-out picture (no `as`): `invite <who>` opens a fresh invitation of that person (`open` is `/reset-password`, the invitation's page); `authenticator <who>` turns the authenticator app on for them for the picture and off after; `person <who>` changes nothing. A `fill` value may then say `{email}`, `{password}` and, with `authenticator`, `{code}`, so no address or secret is written in a chapter |
| `env` | `test` (default, where the sample data is) or `live` |
| `device` | `both` (default), `desktop` or `phone` |
| `do` | Steps before the picture: `click`, `fill: <target> = <text>`, `select: <target> = <option>`, `press: <key>`, `wait: <target or ms>`, `upload: <target> = <sample>` (a made-up file under `scripts/guide/samples/`, never a real document). A step starting `phone ` or `desktop ` runs on that device only |
| `marks` | `n: <target> \| <what it is>`: a numbered marker on the target, and its legend under the picture. Targets are a role and a name (`button "Post"`, `label "Date"`, `row "DLA-IMP-2026-0142"`) or a CSS selector |
| `crop` | `page` (default), `viewport`, `modal`, or a selector |
| `sources` | Extra code paths the picture depends on (it goes stale when they change). The code that draws the screen `open` names is counted for you (`doc/HELP_CENTER.md` §6.2), so name only what draws over it from elsewhere: the shell, a shared control, a panel of another feature |
| `hide` | Extra selectors to hide before the picture, beyond what the script always hides |

Every picture is taken on desktop (1440 × 900) and on a phone (390 × 844) unless `device` says otherwise.
When the phone reaches a screen another way (the bottom bar's sheet, not the ribbon), write two sentences
and two pictures, one per device.

Rules that save a retake:

- Mark only what the steps or the legend talk about: three to six marks, never twenty.
- All marked targets must be on screen together; if not, split the picture.
- Nothing that comes and goes (toasts, banners, tooltips) is in a picture; the script hides them.
- A picture with an empty table, a spinner or an error is wrong. Fix the ground (the TEST sample data,
  `scripts/tenant/seed-sandbox.js`) or the `do` steps, never the caption.
- The `do` steps stay on the screen `open` names. A picture that ends on another one is refused, because
  the gate counts the opened screen's code: open the screen the picture shows.
- **Look at every picture** before committing.

### 4.9 Video moments

```md
[Watch: posting a journal](video:fin-1-journals@02:14)
```

`video:<slug>@mm:ss` opens the player at that second. The slug is a committed manifest in
`doc/manual/videos/`, and the time falls inside the video (the gate checks both). Put a moment at the end of
the section or task it shows. A moment of a video the reader cannot see is not sent to them.

## 5 · Messages you may see

Every section with a form or an action ends with its messages: the refusals the API can send (find them
in the module's `AppError`s and validators, and in `doc/ERROR_CODES.md`), the form's validation messages
(from `packages/shared`), and the screen's own toasts and empty states.

```md
#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| <Exactly as the screen prints it> | <What happened, in the reader's words> | <The next action, naming the button> |
```

Copy the message as the screen prints it. A message whose wording is a bug is fixed in the product, not
explained here.

## 6 · Before you open the PR

- [ ] Every screen of the area has its section, with `screen=`, in the ribbon's order.
- [ ] Every button, field, column, filter, status and message is in the text.
- [ ] Every task has numbered steps, one action each, and the grant it needs.
- [ ] Every screen named is a link; every section ends with Related where it helps.
- [ ] Every section reads on its own: nothing "above", "below" or "in the next section" of another one.
- [ ] Every picture was looked at, desktop and phone, and none is stale.
- [ ] Words people search with that the area does not use are in `packages/shared/schemas/search.js`.
- [ ] No em dash, no double dash, no tenant name, no date month-first.
- [ ] The chapter's French file (`<chapter>.fr.md`) moved with it, written to §8.
- [ ] `npm run check:guide` and `npm run ci` pass.
- [ ] `doc/HELP_CENTER.md` §13's table has the chapter, and the bugs fixed are in the PR body.

## 7 · A chapter to copy

````md
---
title: <Area as the rail shows it>
area: <areas.ts key>
summary: <one line>
---

<Two or three sentences: what this area is for and who uses it.>

## <Screen> {#<area>-<screen> screen=<route>}

<One or two sentences: what this screen is for.>

![<What it shows>](shot:<area>-<screen>)

| Column | What it shows |
|---|---|
| **<Column>** | <meaning> |

### <Do Something> {#<area>-<task> needs="MOD-xx create"}

1. Open [<Area> · <Screen>](<route>).
2. Press **<Button>**. ![<The form>](shot:<area>-<task>)
3. <Next action.> <What you see after it.>

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| <As printed> | <meaning> | <action> |

[Watch: <what the moment shows>](video:<slug>@mm:ss)

#### Related

- [<Other Section>](#<slug>)

```shot <area>-<screen>
open: <route>
as: <cast key>
marks:
  1: <target> | <what it is>
```
````

## 8 · The French file

Every chapter has `<chapter>.fr.md` beside it: the same chapter in French words (JBS Praxis, 15/12/2026,
`doc/HELP_CENTER.md` §5.4). A French reader gets it; a French file that is missing or out of step leaves
them the English chapter. `getting-started.fr.md` is the model, reviewed for tone, accuracy and ease of
use before this standard was written from that review.

### 8.1 What the checker holds you to

`npm run check:guide` (rule 10) refuses a French file that is not in step with its English, block by block:

- the same sections and tasks, with the same `{#id}`, `screen=` and `needs`; the same steps, bullets,
  notes, table rows, pictures, links and video moments, in the same order. Not one paragraph more or less;
- the same **bold** names in each section as the English section, spelled the same;
- front matter of `title` and `summary` only (the rest is the English chapter's);
- no ```` ```shot ```` spec: the pictures are the English chapter's, never retaken in French. Each picture's
  captions are given in French in a block at the end, one line per mark:

  ````md
  ```legend gs-sign-in
  1: Votre e-mail
  2: Votre mot de passe
  3: Vous connecte
  ```
  ````

- no dash, no tenant name, as in English;
- an English chapter changed in a PR changes its French in the same PR, unless the PR body or a commit
  message says `French-unchanged: <reason>` (a typo fixed in the English only).

### 8.2 The standard

1. Address the reader as « vous », in the present tense, with short sentences. Neutral international
   French: no Québécois forms, no stiff administrative turns, no anglicism where an ordinary French word
   exists.
2. **The names on the screen stay in English, in bold**, exactly as the English chapter has them, because
   the pictures show the English screens and the videos say the names in English. Where the French build
   shows that control under another label, the label follows in « » at its first mention in each ##
   section (or task with its own heading): **Search Help** (« Rechercher dans l'aide »). Take the label
   from the French side of `client/src/lib/i18n-dict.ts`, and only where the screen really translates it
   (the component passes the string through `tr()` or `navT()`): **LIVE** and **TEST** are never
   translated, so they get no « ». No « » means the French screen shows the English name. The six families
   of the top bar have theirs since 24/12/2026: **Monitor** (« Pilotage »), **Engage** (« Commercial »),
   **Fulfil** (« Exploitation »), **Transact** (« Finances »), **Empower** (« Équipes ») and **Configure**
   (« Configuration »).
3. « » are used for nothing else. An English name that is not bold in the English chapter is written
   plain, without quotes (« appuyez sur le bouton Set my password qu'il contient »).
4. Messages in a table's Message column stay in English, verbatim, followed by the French in « » where the
   French screen prints it (look the message up in `client/src/lib/i18n-dict.ts`). The other columns are
   full French sentences.
5. Titles are sentence case, always (« Premiers pas », never « Premiers Pas »). Task titles are
   infinitives (« Se connecter », « Ouvrir une page »); a section title may be a noun (« Notifications »).
6. A step starts with an imperative: « Appuyez sur », « Saisissez », « Choisissez ». « Saisir » for a
   field; « taper » for a key or a search.
7. « par exemple » for "such as", never « comme » after a verb.
8. Typography: « » with a space inside, a plain space before : ; ? !, É where it is needed, « e-mail »
   with a hyphen, no dash of any kind: a colon or a full stop instead.
9. Keys stay in code spans as the keyboard names them (`Enter`, `Esc`, `Ctrl+K`); « les touches
   fléchées ».
10. Captions: a control is a present-tense verb saying what it does (« Enregistre le mot de passe »,
    « Vous connecte »), or an infinitive for an alternative the reader may choose (« Utiliser plutôt un
    code de secours »); an area is a noun phrase (« Le rail »). No bare pronoun, no unclear subject.
11. A video link reads « Vidéo : <what it shows> ».
12. A note still opens `> **Tip:**` or `> **Important:**` literally (the page prints « Astuce : »); the
    text after it is French.
13. The company is « votre entreprise », never its name.
14. An English bold term the text later refers to in French is glossed once:
    **A passkey** (une clé d'accès).

### 8.3 Glossary

| English | French |
|---|---|
| sign in / sign out | se connecter / se déconnecter |
| sign-in (noun) | connexion |
| password | mot de passe |
| email address / email message | adresse e-mail (always, for the address) / e-mail |
| screen, page, tab | écran, page, onglet |
| record | fiche |
| file (operations) | dossier |
| workflow, area | flux de travail, domaine |
| ribbon, rail | ruban, rail |
| step, section | étape, section |
| press | appuyer sur |
| type, enter (in a field) | saisir |
| box, field | champ |
| picture (in the guide) / screenshot | image / capture d'écran |
| passkey | clé d'accès |
| recovery code | code de secours |
| two-step verification | vérification en deux étapes |
| authenticator app | application d'authentification |
| request, approve | demande, approuver |
| device | appareil |
| switch (LIVE and TEST) | passer de … à |
| reload, save, lock | recharger, enregistrer, verrouiller |
| wrong | incorrect |
| spam folder | courriers indésirables |
| Help, Help Center | l'aide, le centre d'aide |
| training video, video moment | vidéo de formation, moment de la vidéo |
