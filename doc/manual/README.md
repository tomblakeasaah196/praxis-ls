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
read the guide in English (French comes after launch, `doc/HELP_CENTER.md` §5.4). They open help because
they are stuck **right now**, so the answer comes first and the background after, if at all.

## 2 · The voice

- **"You"**, present tense. Steps are commands: "Press **Post entry**." One action per step.
- **Short sentences** (twenty words is a lot). Plain words: "send", not "transmit"; "pick", not "select
  from the dropdown". A term the product uses (proforma, débours, dossier) is used as the product uses it.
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

One file per shell area, named by its `areas.ts` key: `finance.md`, `operations.md`. Inside it:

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
- `area`: an `areas.ts` key; orders the chapter as the rail does. A chapter with no area (Getting
  Started) has `order: 0` instead.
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
- [ ] Every picture was looked at, desktop and phone, and none is stale.
- [ ] Words people search with that the area does not use are in `packages/shared/schemas/search.js`.
- [ ] No em dash, no double dash, no tenant name, no date month-first.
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
