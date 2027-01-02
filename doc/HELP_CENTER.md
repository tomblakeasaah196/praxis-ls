# Help Center · Engineering Guide and Build Plan

| | |
|---|---|
| Owner | JBS Praxis |
| Status | Agreed (conventions, PR 0). Nothing below §12 is built yet |
| Decided | 07/12/2026, with JBS Praxis, in the planning chat (§2) |
| Launch | First tenant live 15/12/2026. The engine (PRs 1 to 3) is what must be ready; chapters follow area by area |
| Reads with | `doc/manual/README.md` (how to write a chapter), `doc/TRAINING_VIDEOS.md` (how to film a video), `doc/AI_KNOWLEDGE.md` (the global corpus), `doc/FRONTEND_GUIDE.md` |
| Screens | `/help` (Help Center, its **Articles** tab: folders `?family=&module=`, an article `?chapter=`, a part of one `?id=`), `/help/videos` (its **Videos** tab, in the same folders), `/help/videos/:slug` (player), the Help panel (every screen), platform console · Help Videos (in the same folders), `/settings/help-center` (after launch) |

**Read this whole file before you touch the Help Center, a chapter or a help video.** It is the
convention every chat follows. Its decisions (§2) are not re-opened in a build chat; if a build finds
one cannot hold, it stops and asks JBS Praxis, and the answer is written into §2 and the change log.

---

## 1 · What it is for

A person using Praxis LS who does not know how to do something finds out **without leaving the
screen they are on and without asking anyone**:

- **Reading.** A guide written in plain words for every area of the product, with pictures of the
  real screens (numbered markers matching the steps), every screen it names a link that opens it,
  and a **Back to Help** chip that returns to the exact step.
- **Watching.** Training videos, narrated in French with English subtitles, each cut into chapters,
  each line of narration tied to the screen it was spoken over.
- **Asking.** A question typed (or asked of Praxis AI) in the reader's own words, English or French,
  answered with the sections that explain it **and the exact video moment that shows it**:
  "Watch *Premiers pas* at 02:14". This is the part that matters most.

Each reader receives only what they may open: a role that cannot open Finance never reads how to post
a journal, never sees a Finance video in a list, and never gets a Finance moment from Praxis AI.

It replaces `client/src/features/help/help-page.tsx`, a hard-coded example page (four guides, four
FAQs) that predates every rule in `CLAUDE.md`.

### 1.1 Where it comes from

Two products already do half of this each, and this design takes the best of both:

| | MyCity hub (Knowledge Hub · User Guide) | Bureau (Centre d'Aide) | Praxis LS (this) |
|---|---|---|---|
| Guide text | Markdown chapters in the repo, CI-gated against the screens | Database rows seeded by migrations, FR and EN | **Repo chapters, CI-gated** (MyCity) |
| Pictures | Taken by a script, numbered markers, stale-checked | None | **Script, markers, stale-checked** (MyCity) |
| Filtered by grants | On the server, down to the step | Per article | **On the server, down to the step** (MyCity) |
| Videos | None | Uploaded with a manifest of cues, gated by the pages they film, Range-streamed | **Manifest of cues, gated, streamed** (Bureau) |
| Video moments in search and AI | None | Transcript lines found by FULLTEXT, cited by the assistant | **Found by words and meaning, cited by Praxis AI** (Bureau, improved) |
| Search | Words (BM25, stems, synonyms, slips) plus meaning (embeddings), fused | FULLTEXT plus embeddings | **Words plus meaning over passages AND cues** |

## 2 · Decisions (JBS Praxis, 07/12/2026)

Asked in the planning chat, answered by JBS Praxis. Numbered so a build chat can cite them.

1. **Help everywhere.** One engine, several doors: the Help the shell already has (the icon rail's
   **Help** on desktop, the floating button's **Help** on a phone) opens the **Help panel** for the
   screen in view; `/help` is the full Help Center; ⌘K has a Help group; Praxis AI answers how-to questions with sections and video
   moments (§3).
2. **Repo files plus tenant notes.** The product guide is Markdown in `doc/manual/`, shipped with each
   release and checked by CI, the same for every tenant and filtered by each reader's grants. After
   launch, Settings · Help Center lets a tenant add its own articles and hide product sections, stored
   in the tenant database (§11).
3. **English first, French beside it.** Every chapter is written in English first. Re-opened by JBS
   Praxis on 15/12/2026: French readers get the articles in French now, not after launch. Each chapter
   gains `<chapter>.fr.md`, the same chapter in French words, and the names on the screen stay in English
   as the pictures and the videos show them (§5.4). The standard every French file follows is
   `doc/manual/README.md` §8.
4. **Smart LS's look, never its name.** Pictures and videos are taken in the Smart LS brand
   (`scripts/video/brand/smartls/`), on TEST data with the invented cast, because it is real. Smart LS
   is a silent partner: they agree to their branding in the product's own help, and they do not want
   the partnership published. So **the guide's text never names Smart LS**, and no picture, video or
   chapter is ever used on `public-web/`, a marketing page, a social post or anything outside the
   signed-in product (§6.3).
5. **A platform video library.** Praxis staff upload each video once, in the platform console. Files
   go to private object storage; every tenant's readers stream the same file through the API, after a
   check that they may open a screen the video films (Bureau's gate). Re-uploading a slug replaces it
   in place: same link, new files (§7).
6. **French voice, English subtitles.** Videos keep the pattern of `doc/TRAINING_VIDEOS.md`. A video's
   manifest carries every line in both languages (spoken French, English subtitle), so a moment is
   found whether the question is asked in English or in French (§7.2).
7. **Free search, AI writes.** Finding sections and video moments costs no model call per question:
   words, plus a meaning index embedded once when the content changes. With AI on, a short answer (up
   to three sentences, each citing a section or a video moment) is written by Praxis AI's assistant.
   With AI off, readers still get the sections and the "Watch at 02:14" links. **Nothing a person
   types is logged** (§8).
8. **The engine first, then area by area.** PRs 0 to 3 build the conventions and the engine. Every
   area after that is JBS Praxis's to start, one chat per area, each beginning with an audit of the
   area (§13).
9. **Chapters on Opus 5.5 at high effort at least.** Every chapter chat, every time (§12).
10. **Each area chat asks four to eight questions** after its audit and before it builds, using
    AskUserQuestion with its recommendation first (§13).
11. **As elaborate and as linked as the MyCity guide, or better.** Every screen, every button, every
    field, every message a person can meet and what to do next; every screen named is a link; every
    section about a screen offers its video moments.

Decided in PR 0 by the planning chat, within those answers (re-open only with JBS Praxis):

12. **Video manifests are committed, the binaries are not** (§7.1). A video's words (its chapters,
    its cues and the screens it films) are product content: reviewed in a PR, gated like a chapter,
    indexed for search from the release. The MP4, captions and poster are uploaded in the console
    against a slug the release ships.
13. **The guide and the video index live in the platform database**, once for every tenant (§9), since
    their content is the same for every tenant. Tenant notes (decision 2) live in the tenant database.
14. **The UI says "Help Center"**, matching the screen registry's existing "Help Center Settings". In
    French, later: "Centre d'aide".

Asked again on 07/12/2026, after JBS Praxis pointed out the rail's existing Help:

15. **The existing Help opens the Help panel.** No new Help button anywhere. The rail's **Help**
    (desktop) and the floating button's **Help** (phone), one `help` quick action, open the panel for the
    screen in view; `/help` is one press further, through **Open Help Center** (§3).
16. **Two doors, one engine.** Praxis AI and Help stay two icons in the rail, each with one job. Help
    reads, plays and searches the guide and the videos, and gives a short cited answer. Praxis AI is the
    assistant for data and actions, and answers a how-to question from the same Help search with the same
    section and video links (§10). Help works for every reader, AI on or off.

Asked in PR 2 (the video library), answered by JBS Praxis on 07/12/2026:

17. **Both introduction videos are re-filmed in PR 2**, because screens have moved since they were
    made, and part 1 gains a short chapter, **Trouver de l'aide / Getting Help**, before Wrapping Up:
    the rail's **Help** on desktop and the floating button's **Help** on a phone, so a new user knows
    the Help Center exists. They are filmed once PR 1 has merged, so the Help they show is the new one.
18. **Two console capabilities, `help.read` and `help.write`,** granted to Root Admin and Support.
    `help.read` sees the list and previews; `help.write` uploads, publishes, unpublishes and removes.
19. **A narrow route gate now, the server twin later.** PR 2 gated a video by its routes with a small
    reading of `screen-registry.json` in `help-video.access.js`; PR 3 swapped it for PR 1's server twin
    of `canOpenRoute` (`src/modules/help/help-access.js`), so there is one gate.
20. **A page and a component.** `/help/videos` is the library as a page, and `VideoLibrary` is the same
    grid as a component. Whichever of PR 1 and PR 2 merges second places `VideoLibrary` on `/help`.
21. **100 MB a video.** The MP4 is refused above 100 MB; captions above 2 MB; the poster above 5 MB.
22. **A replacement goes live once checked.** New files for a published video keep it published:
    readers get them as soon as all four have passed their checks, with nothing to press.

Asked in PR 3 (search, moments and Praxis AI), answered by JBS Praxis on 07/12/2026:

23. **Ask is for every signed-in reader, unless the organisation is out of budget.** A role need not
    hold Praxis AI (MOD-78) to Ask: Ask helps them use the product, and it answers only from what they
    may read. It is offered when the organisation has the assistant on and its AI budget is not spent.
24. **One switch for Ask and the meaning search: the organisation's assistant switch.** With it off,
    Help is the words search alone, and nothing says AI is missing.
25. **An ungated AI read is marked, not given a module.** `search_help` declares
    `permission: { selfGated: true }`: the catalogue stores `signed-in`, which any signed-in user passes
    for a read and nobody passes for a write. No module key is invented for every role to hold.
26. **Sections and moments are two groups**, sections first, in the panel, on `/help` and in ⌘K.
27. **A moment shows the line that matched**: French words find the French line and show it, English
    the English. Where nothing was typed (For This Screen), the reader's own language. In ⌘K
    (26/12/2026), each moment is one row with both languages' title and line, and the palette draws the
    reader's own, whichever words found it: a carrier's name put a French row among English ones.
28. **Ask is on `/help` too**, with the same card as the panel.
29. **A chapter on a computer is three columns**: every chapter on the left (the open one with its
    sections), the text in the middle at a reading width, and on a wide screen **On This Page** on the
    right, the place in view marked, with the chapter's video moments under it. Both rails stay in view
    while the text scrolls. A phone is unchanged: one column, **In This Chapter** at the top.
30. **The `/help` home uses the whole width on a computer**: the search and **Ask** run the full row,
    the areas and the library fill three or four across, and typed results split into sections on the
    left with the answer and the moments beside them. A phone is unchanged.
31. **A picture stays above its step and grows on a computer**, up to its own pixels, and opens in a
    dialog nearly the width of the screen. A phone is unchanged.

Asked on 16/12/2026 (the videos in folders, §7.5), answered by JBS Praxis:

32. **A video that explains several modules is in each module's folder.** It is uploaded once; nothing
    is copied.
33. **The folders are worked out, never set by hand.** A video's modules are the areas of the chapters
    that link to it; nothing is set at upload and nothing on LIVE changes.
34. **An empty folder is hidden in the app and shown in the console**, marked No Videos Yet, so what is
    left to film is in view.
35. **The app's videos open on the family folders, Getting Started first**, with a **Search Videos** box
    on both sides that finds a module or a video in folders not opened.
36. **The search looks through family and module names, video titles (French and English) and chapter
    names**, with the access editor's forgiving match (case, accents and a small slip forgiven).
37. **Results are one list in place of the folders**: modules first, then videos, each with its place.

Asked on 22/12/2026 (the articles in folders, §5.5), answered by JBS Praxis, who opened the Help Center on
a title over a spinner and then on one long page:

38. **Two tabs, Articles and Videos, each with its own family folders.** The front page is the folders and
    fits on one screen; no article's sections are on it. This replaces decision 20's grid of videos on
    `/help` and the areas side by side of decision 30, and **Watch Videos** goes with them.
39. **A topic that covers several modules is in Topics and in each of its modules.** Topics is the folder
    after the families; the article is written once and found from every side, as a video is (decision 32).
40. **A long article opens one part at a time**, with the part before and the part after at its foot. A short
    one still opens whole, and every link already shared lands where it did. The left column of decision 29
    is now the articles of the module being read.

## 3 · Where help lives in the shell

| Door | Desktop (md and up) | Phone (below md) | Opens |
|---|---|---|---|
| **Help** (the one that exists) | The icon rail's **Help**, the question mark at the foot of the left rail (`icon-rail.tsx`, which renders `useQuickActions`) | The floating button's **Help** (`floating-actions.tsx`, the same `useQuickActions` list) | The Help panel, at the screen in view |
| **Keyboard** | `?` when focus is not in a text field, as in most products; Escape closes | | The Help panel |
| **Help panel** | A right-hand drawer built on the same Radix primitive as `praxis-drawer.tsx`; one drawer open at a time (opening Help closes Praxis AI and the other way round) | `Dialog` is already a bottom sheet at this width | See below |
| **`/help`** | The Help Center: the search, then two tabs, **Articles** and **Videos** (`/help/videos`), each in folders (§5.5, §7.5) | The same, one column | Getting Started, the families of the reader's top bar, Topics |
| **`/help/videos/:slug?t=134`** | The player: chapters, transcript that seeks on click, the spoken line highlighted, **Copy Link at This Moment** | The same, transcript under the video | |
| **⌘K** | A **Help** group: sections, tasks and video moments; typing `help` or `how to` first narrows to it | The same | The guide at the step, or the player at the second |
| **Praxis AI** | A how-to question is answered from `search_help` (§10), citing sections and video moments | The same | |
| **Back to Help** | A chip, bottom of the screen, after a step's link was followed: **Back to Help · Step 4** | Above the floating button | The step left |

The Help panel, top to bottom:

1. **For This Screen**: the guide's section(s) whose `screen` is the route in view and its tab (the
   page's general sections where the tab has none, never another tab's), title and first
   steps, **Open in Help Center**. Under it, the video moments spoken on this route and its tab, at most three,
   each "*Video title* · 02:14 · the line" opening the player at that second.
2. The search box (and, with AI on, **Ask**). Results replace (1) while words are in the box.
3. **Open Help Center** at the bottom.

A screen with no section and no video shows the search box and Getting Started, never an empty panel.

**No new Help button.** The shell already has one Help, in one place per device, and both come from the
same `help` entry in `client/src/components/quick-actions.tsx`, which today only navigates to `/help`.
PR 1 changes that entry's `onSelect` to open the panel, so the rail and the floating button change
together and cannot drift. The top bar stays as it is: it is already full (search, clock, LIVE and TEST,
language, theme, alerts, account), and a second Help there would be two chrome homes for one
destination, the duplication the shell has already removed once (`app-shell.tsx`, the note above
`NotificationBell`). `/help` stays reachable from the panel's **Open Help Center**, from ⌘K and by its
address.

The panel is opened by a window event, `praxis:open-help` (with `{ route }` optional), the same way
the Praxis AI entry of that list opens the copilot with `praxis:open-copilot`, so nothing imports the
panel.

## 4 · The pieces

```
doc/manual/<chapter>.md ──┐                       ┌── Help panel / /help / ⌘K / Praxis AI
doc/manual/img/<chapter>/ ─┤  packages/shared/     │
doc/manual/videos/*.json ─┴─ guide (parse, filter,─┤── src/modules/help (API: contents, chapter,
        (manifests)            passages, words)     │      image, search, answer, video, stream)
                                                    │
 platform console · Help Videos ── upload ── object storage (private) ── stream (Range, gated)
                                                    │
                 worker: help-index ── embeddings ── platform.help_passage (vectors only)
```

- **One parser, one filter, one words engine**: `packages/shared/guide/` (parse a chapter, parse a
  manifest, filter for a reader, cut passages, rank by words). Used by the API, the gate and the
  tests. The client never parses Markdown: it receives the chapter already cut to the reader, as a
  tree, and renders it (`GuideBody`).
- **Backend module**: `src/modules/help/` (`help.routes.js`, `help.controller.js`, `help.service.js`,
  `help.search.js`, `help.ai.js`, `help-video.*`), mounted like every module (`doc/CONVENTIONS.md`).
- **Frontend**: `client/src/features/help/` (the page, the panel, the player, the chip), and the
  console screen in `platform-console/src/features/HelpVideos.tsx`.

## 5 · The guide

### 5.1 Files

| Path | Holds |
|---|---|
| `doc/manual/README.md` | How to write a chapter (the format, the voice, the checklist). Read it before writing one |
| `doc/manual/getting-started.md` | The first chapter: signing in, the shell, ⌘K, LIVE and TEST, notifications, the Help Center itself |
| `doc/manual/<area>.md` | One chapter per shell area (`areas.ts` key: `operations.md`, `finance.md`, …) |
| `doc/manual/img/<chapter>/<shot>.desktop.webp`, `.phone.webp` | The pictures (§6) |
| `doc/manual/img/<chapter>/shots.json` | Per picture: the hash of its spec and of the source it depends on |
| `doc/manual/videos/<slug>.json` | A video's manifest (§7.2), written by `scripts/video`, committed |

Chapters ship with each release (the deploy ships `doc/manual/`; PR 1 checks the deploy script does).

### 5.2 A chapter in short

The full format is `doc/manual/README.md`. In short:

```md
---
title: Finance
area: finance
summary: Journals, invoices, receipts and statements.
---

## Journals {#finance-journals screen=/finance/journals}

### Post an entry {#finance-post-entry needs="MOD-55 create"}

1. Open [Finance · Journals](/finance/journals).
2. Press **Post entry**. ![The Post entry form](shot:finance-journals-post)
3. {needs="MOD-55 approve"} To undo a validated entry, press **Reverse** on its row.

[Watch: posting a journal](video:fin-1-journals@02:14)
```

(The example names the screen's real labels as they read today, sentence case included; an area chat
that retitles a button to Title Case updates its chapter in the same PR.)

- `screen=` is a route in `client/src/app/screen-registry.json` (with `?tab=` for a tab). A section
  with a screen reaches only a reader who can open that route: the registry's `module_key`, read by the
  server's twin of `canOpenRoute`.
- `needs="MOD-xx action"` narrows a task, a step, a paragraph or a picture to a grant (`view`, and the
  `GrantAction`s: `create`, `edit`, `delete`, `approve`, `export`, `validate`, `disburse`, `test`).
- **Bold** is a name on screen exactly as it reads, and the gate looks every one up in the client's
  source.
- `video:<slug>@mm:ss` is a moment of a committed manifest.

### 5.3 What a reader receives

Filtered on the server, before anything is sent (MyCity §6.3, adapted):

- A section with a `screen` is kept when the reader can open that route, and holds its `needs` too.
- A task, step, paragraph, note, picture or table row with `needs` is kept only when every need is held.
  Steps are renumbered after filtering, so "Step 4" is the reader's own step 4.
- A link to a route the reader cannot open becomes plain text; so does a link to a section they cannot
  read; so does a video moment of a video they cannot see (§7.4).
- A chapter with nothing left is not listed, and asking for it is a 404.
- A picture is served only when a part the reader keeps shows it, on that device.
- Ungated routes (`module_key: null`, such as `/help` itself) are open to every signed-in reader.

### 5.4 Language

Every chapter is `<chapter>.md`, in English, and `<chapter>.fr.md` beside it is the same chapter in
French (decision 3, JBS Praxis 15/12/2026). How to write one is `doc/manual/README.md` §8; in short:

- **The words are French; the names on the screen are not.** A button, field, tab, screen or menu is
  written in **bold** exactly as the English chapter writes it, because the pictures show the English
  screens and the videos say the names in English. Where the French build shows that control under
  another label, the label follows once in « », so a reader with **FR** on finds it too:
  **Search Help** (« Rechercher dans l'aide »).
- **The pictures are the English chapter's**, taken once and never retaken in French. A French file
  specifies none; it gives each picture's captions in French in a ```` ```legend <shot> ```` block.
- **In step, block by block.** The same sections and tasks with the same ids, screens and grants, the
  same steps, bullets, notes, rows, pictures, links and video moments, in the same order, and the same
  bold names in each section. `packages/shared/guide/translate.js` checks it; a French file out of step
  is not served (the reader gets the English chapter) and fails `npm run check:guide` (rule 10).
- **An English chapter does not change without its French** in the same PR, unless the PR body or a
  commit message says `French-unchanged: <reason>`.

The API serves a reader the guide of their language (`lang`: the chapter, For This Screen, the
contents, the search and Ask all take it, and the client sends the reader's own for all five), each
chapter in French where its French file is in step, in English otherwise. A French guide's words are stemmed as French. The meaning index stays English: a
French chapter is in step with its English, so a passage has the same key in both. ⌘K, which does not
say who reads in which language, searches both guides and carries each result's French title.
Video cues are in both languages from the start (decision 6).

### 5.5 Folders and parts

Built 22/12/2026 (decisions 38 to 40). Until then `/help` printed every chapter with all its sections, 148
links one under another, and a chapter was one page: My Workspace was 29 sections and 20,000 words, and
opening it fetched its 45 pictures.

**The folders** are the videos' (§7.5): Getting Started, each family of the reader's own top bar, its
modules, then **Topics**. A chapter says where it belongs in its front matter, and nothing else is set:

| Front matter | Where it is |
|---|---|
| `area: hr` | It explains one module, and sits in it |
| `areas: hr, master` | A **topic**: in Topics, and in the folder of each module it covers. Two modules or more, or it is that module's chapter |
| `order: 0` | Getting Started, before the families |

- **A part about another module's screen is listed in that module too.** Costing Requests is a section of the
  Sales chapter and a tab of Costing, so someone in Operations, who cannot open Sales, finds it under Costing.
  The section's `screen=` decides; nobody files it.
- **A module's chapters read in the order of its tabs**, by the first tab each one explains, the same in
  French. One named after the module alone (`People & HR`) is its **Overview** and comes first; the others drop
  the module's name (`People & HR · Your People` reads **Your People** in its folder).
- **A module with one long chapter opens on that chapter's parts**, and a family with one module opens on the
  module: a page offering a single choice is a press for nothing.
- A folder with nothing in it for the reader is not drawn (decision 34), and a module they cannot open is never
  a folder (rule seven). `client/src/features/help/article-filing.test.ts` files the REAL guide for three real
  roles in both languages and fails if a part they can open is in no folder of theirs.

**The parts.** A chapter of 1,000 words or fewer opens whole (`packages/shared/guide/length.js`, counted on the
English, so it opens the same way in French). A longer one opens one `##` section at a time:

| Address | Opens |
|---|---|
| `/help?chapter=<slug>` | The chapter whole when it is short; else the list of its parts, then its introduction |
| `/help?id=<section>` | That part |
| `/help?id=<task>&step=4` | The part that holds the task, at the reader's own step 4 |

In a list of more than twelve, the parts about a screen's tabs (`screen=/workspace/my-hr?tab=leave`) sit under
the part about the screen, so My Workspace reads as its fifteen screens. Beside a part: the module's articles
on the left; its tasks (**On This Page**) and the video moments its own text links to on the right. The moments
merely spoken on the same screen are not offered there: for eighteen parts of the guide they were about
something else.

**It never opens on a spinner.** The title, the search and the tabs are drawn at once, at their full width, with
the folders' places under them. The contents and the chapters read are kept for the visit and checked behind
the page (`use-help.ts`), and go when the person signs out, since the next one may open less; what a person
types is not kept at all (§8.5). And the API reads and indexes the guide before it
listens (`help.service.js` `warm`): both languages take a second or more of its one thread, which used to be
spent on the first person to open Help after each release, with everyone else's requests waiting behind them.

## 6 · Pictures

### 6.1 How they are taken

`npm run guide:shots` (`scripts/guide/shoot.js`, built in PR 1) signs in to a **local filming copy** as
each shot's account, opens its route, runs its `do` steps, draws numbered markers over the targets,
and saves a desktop picture (1440 × 900) and a phone picture (390 × 844). Flags:
`-- --chapter finance`, `-- --shot <id>`, `-- --stale` (only those the gate calls stale).

It stands on the training-video tooling and does not copy it:

- `scripts/video/ground.js` decides where it may run: **a development database on this machine,
  never a deployed site, never a real tenant**;
- the scene's `prepare` pattern applies the Smart LS look through the product's own branding service,
  creates the invented cast (`scripts/video/cast.js`) and loads the TEST sample data. The sample borrows the
  names of real companies, which the films keep: for the pictures they become invented ones
  (`scripts/guide/names.js`), so a chapter writes the invented name. The next film's ground puts them back;
- pictures are taken **in TEST**, where the sample data is;
- a fixed clock, so a date in a picture is the same on every run: 01/12/2026 at 10:00, Douala
  (Africa/Douala). Dates on screen read day-first, as the product prints them;
- hidden before every picture: toasts, the new-version banner, the access banner, focus tooltips,
  the floating button's open list, anything that comes and goes by itself.

**In a cloud session** two commands do all of it: `bash scripts/guide/practice-copy.sh start` (Postgres with
pgvector, Redis, the client built when its code is newer, a fresh copy, the API and the worker), then
`bash scripts/guide/practice-copy.sh shots --stale`, with the same flags as above. After a change to a screen,
`restart` builds it and keeps the data. The copy lives on 01/12/2026 as the pictures do: since 1 January 2027 a
company created on the real day has no books for the sample's months, and the sample does not load. Its day
starts at 10:00 in Douala, so after fourteen hours `shots` asks for a `restart`. Redis and the browser keep the
real clock, the browser in a process of its own (`scripts/guide/browser-server.js`). Several chapters can be
taken side by side with `--chapter <slug> --no-prepare` once one run has made the ground. A chapter with a
ground of its own (Praxis AI, Transit Orders) needs one run with it first, and Getting Started runs alone,
since it invites Nadège again for its pictures.

Captured as PNG at device scale 2 for legibility, stored as WebP (quality 90) through `sharp`, which
the backend already depends on, so a chapter of thirty pictures stays a few megabytes.

### 6.2 Staleness

`shots.json` keeps, per picture, the hash of its spec and of the code it depends on. A picture whose
code changed after it was taken is **stale** and fails the gate until retaken (`--stale`). There is no
way to accept a stale picture. A picture file with no spec is an orphan and fails too.

**Paused until 4 January 2027** (owner, 26/12/2026). In the last week before the launch the same
pictures were retaken two and three times a day, and most conflicts between open branches were only
pictures. Until that day a stale or missing picture, a renamed button and a screen changed without its
chapter are counted and not failed (`PAUSE` in `scripts/check-guide.js`). On 3 January everything is
corrected in one go: `npm run check:guide -- --owed` lists it, `npm run guide:shots -- --stale`
retakes the pictures. The date ends the pause by itself, so on 4 January the gate fails again on
whatever is left. Two branches that both hold a picture: keep main's.

**What a picture counts** (`scripts/guide/sources.js`, since 08/12/2026):

- **The files that draw its screen.** The gate starts from the component of the route the spec opens
  (read from `app.tsx`) and follows its imports, and their imports, to every file under
  `client/src/features/` they reach. Those files count. A file in the same feature folder that the
  screen never imports does not.
- **One section of a hub.** For a hub such as `/workspace/:section`, the walk starts from the section
  the spec's `open:` names, found in the hub's own tab map (`tasks: TasksPage`). The hub's other
  sections are not drawn, so they are not counted. The hub's own file is.
- **Across features.** An import into another feature is followed and counted. New Task From Mail
  opens a Smart Comms page that draws the workspace's task dialog, so it counts both.
- **Not shared code.** The walk goes through `components/`, `lib/` and `app/` to reach feature files
  but does not count them, as before. A picture that shows the shell or a shared control names it in
  `sources:`.
- **The frame.** What the app draws around every screen (the shell, the lock screen, the call
  overlays) counts for a screen of the same feature, as before, and not for others. A window the frame opens
  only when something in it is pressed is marked where it is imported,
  `import(/* @guide:pressed */ "…")`, and left out: the task form that My Notes opens is in no other
  screen's picture. Shared code marks its own so too: My Notes beside a document is not counted for the page
  the document was opened from.
- **The spec's `sources:`**, as written.

**When the gate is not sure, it counts more, never less.** If the walk meets an import whose file
cannot be read off the code (a template string, a variable, `import.meta.glob`), the picture counts the
whole feature folder of its screen and of that file, which was the rule before 08/12/2026. A hub that
switches tabs without changing the address (`inPlace`: Warehouse, Fleet) counts all its sections. A
type-only import is not followed: the build drops it, so it draws nothing.

**A picture ends on the screen it opens.** The code counted is the opened screen's, so
`npm run guide:shots` refuses a picture whose steps end on another screen (a link, another section's
tab, a redirect) unless its `sources:` count that screen's code. The message names the missing files.

What the gate cannot see is whether a part of the screen is open in the picture. The Tasks board
picture counts the task panel and its Blockages card, because the page can open them, though the
picture shows the panel closed. Counting more is the safe side.

On 08/12/2026 the Blockages header fix changed one file, `tasks/task-blockage.tsx`. Under the folder
rule it staled all 40 My Workspace pictures and cost a whole chapter retake. Under this rule it stales
the 11 pictures of the Tasks section.

### 6.3 Smart LS, silently

The pictures and videos show Smart LS's logo, colours and name on screen, because that is what the
product looks like for them. Three rules keep the partnership unpublished (decision 4):

1. The guide's **text** never says "Smart LS": it says "your company", "your workspace", or names the
   screen. The gate refuses the words `Smart LS`, `SmartLS` and `smartls` in `doc/manual/*.md` and in
   manifests' cue text.
2. Nothing under `doc/manual/` is ever used outside the signed-in product: not on `public-web/`, not in
   marketing, not in a sales deck, not on social media. Pictures and streams are served only to a
   signed-in reader (§9), never from a public URL or a CDN.
3. When a second tenant goes live, JBS Praxis decides whether pictures stay in this look or are
   retaken in a neutral demo brand. The shot script takes the brand as `GUIDE_BRAND` (default
   `smartls`) so the retake is one command, not a rewrite.

## 7 · Videos

### 7.1 The life of a video

1. **Filmed** with `scripts/video/` (`doc/TRAINING_VIDEOS.md`). From PR 2, `assemble` also writes
   `<file>.manifest.json` and `<file>.en.vtt` and `<file>.fr.vtt` beside the MP4 and the two `.srt`
   files, and a poster (the opening card).
2. **Manifest committed**: copied to `doc/manual/videos/<slug>.json` in the same PR as the scene, and
   checked by the gate (§12.1): routes exist, no em dash, no partner name, times in order, every
   `video:` link in a chapter names a cue time inside the video.
3. **Uploaded** by Praxis staff in the platform console, **Help Videos**: the screen lists every
   manifest the running release ships, each with its state (No File, Draft, Published, Needs New
   File, and Not In This Release for files of a slug the release no longer ships). Dropping the MP4,
   the two VTT files and the poster on a slug uploads them in pieces (5 MiB, so no proxy body limit is
   met), checks the MP4 by its `ftyp` box and its length (`moov/mvhd`) against the manifest (within
   half a second), the VTTs by `WEBVTT`, the poster by its magic bytes, and stores them as a new
   **revision**. When all four have passed, the slug switches to that revision in one transaction, its
   state kept (decision 22), then the old files are removed. Publish and Unpublish are a button each.
   Unfinished pieces and revisions are removed after a day (the `help-video-purge` job, every six
   hours).
4. **Replaced in place**: a new upload of a slug keeps its link, its place in search and its published
   state. A release that changes a manifest's length marks the slug **Needs New File** and hides it from
   readers until the matching file is uploaded, so a cue never points at the wrong second.

### 7.2 The manifest (schema 1)

```json
{
  "schema": 1,
  "slug": "p1-first-steps",
  "title": { "fr": "Premiers pas", "en": "First Steps" },
  "series": "Introduction", "part": 1, "parts": 2,
  "voice": "fr",
  "duration": 499.2,
  "file": "Praxis-LS-01-Premiers-Pas-FR-EN.mp4",
  "captions": { "en": "Praxis-LS-01-Premiers-Pas-FR-EN.en.vtt", "fr": "Praxis-LS-01-Premiers-Pas-FR-EN.fr.vtt" },
  "poster": "Praxis-LS-01-Premiers-Pas-FR-EN.jpg",
  "audience": "all",
  "routes": ["/", "/operations"],
  "chapters": [
    { "n": 1, "title": { "fr": "Bienvenue", "en": "Welcome" }, "start": 0.0, "end": 31.4 }
  ],
  "cues": [
    { "start": 1.20, "end": 4.85, "chapter": 1, "route": "/",
      "fr": "Bienvenue sur Praxis LS.", "en": "Welcome to Praxis LS." }
  ]
}
```

- Times are seconds (float) in the file, integer milliseconds in the database.
- `slug`: lowercase letters, digits and dashes; the scene's id. Bare file names, beside the manifest.
- `route` on a cue: the route on screen while the line is spoken, as the screen registry names it
  (`null` on a title card). `routes` is every cue's screen, plus any the scene names. `film.js` records
  the route of each shot (PR 2), so nobody types them.
- A cue's route keeps the tab it was spoken over (`/workspace/my-hr?tab=leave&view=requests`; the
  screen's first tab has none, as in the app's own address), so **Video Moments** on My HR, Leave are
  about leave (HLP-06, 26/12/2026). `tab` and `view` only; `routes` stay plain screens. A tab no film
  shows offers the lines that name no tab, never another tab's, and the film that spends most of itself
  on the page comes first.
- `offer` on a cue (optional): the pages the line is also shown on, though it was filmed elsewhere. It
  takes the second place there, after the first moment of the page's own film. My Notes' "Make a Task"
  line, filmed over the calendar, offers itself on My Tasks this way. It is written in the scene
  (`offer: ["/workspace/tasks"]`), and never decides who may see the video.
- `audience`: `"all"` (every signed-in reader, for the introduction videos) or omitted, in which case
  the routes decide (§7.4).

### 7.3 Storage

Through `src/services/storage.service.js` (S3-compatible in production, `STORAGE_DRIVER`), under the
key prefix `help-videos/<slug>/<revision>/`. **Private**: never `publicUrl()`, never the CDN base. PR 2
added `stat`, a ranged read (`getRange(key, start, end)`) and a multipart upload
(`multipart.create/putPart/complete/abort`) to both drivers; on R2 every piece but the last is the same
size, which is why the console sends 5 MiB pieces in order.

Every byte is checked before it leaves. With the reader's Bearer token,
`GET /api/tenant/help/videos/:slug/stream` (and `/captions/:lang`, `/poster`) checks the reader and
answers. A `<video>`, `<track>` or `<img>` cannot send a header, so the player loads the files from the
addresses the player's own `GET /api/tenant/help/videos/:slug` hands it:
`/api/help-media/:slug/:part?ticket=`, a signed ticket of six hours naming the slug, the revision and
the reader. Every request through a ticket checks again that the revision is still current and the video
still published, so an unpublished or replaced video stops at once. Both answer HTTP Range (206, and 416
for a range outside the file), a slice at most 8 MiB long, `Cache-Control: private`. The videos show
invented people on TEST data, but they are still the product's training material, and decision 4 keeps
them inside the signed-in product.

### 7.4 Who sees a video

A signed-in reader sees a published video when its `audience` is `"all"`, or when they can open at least
one of its `routes`. The gate runs before anything leaves the server: the library, the search, the
panel, ⌘K and Praxis AI never show a title, a line or a time of a video the reader may not see. A hidden
video's player page is the same 404 as a missing one; its stream answers 403. Praxis staff preview any
video, published or not, in the console. "Can open" is PR 1's server twin of `canOpenRoute`, the
same reading of the screen registry and `areas.ts` the guide is cut with, in
`src/modules/help/help-access.js` (decision 19; PR 2's narrower `help-video.access.js` is gone). The
search, the panel, ⌘K and Praxis AI also ask whether the video is published (a set cached 15 seconds,
dropped at once when the console publishes, unpublishes or removes one); a platform database that does
not answer means no moments, never an error.

### 7.5 Folders

Built 16/12/2026 (decisions 32 to 37). Readers and Praxis staff see the videos in folders that read as the
app's top bar: **Getting Started**, then each family (Monitor, Configure, Empower, Engage, Fulfil,
Transact), then its modules (Control Tower, Support & Feedback, ...), then the videos.

- **A video's modules come from the chapters that link to it** (`packages/shared/guide/folders.js`,
  `videoModules`): every `video:<slug>@mm:ss` in a chapter files the video under that chapter's `area:`, and
  one in a topic under each of its `areas:` (§5.5). A chapter with neither (Getting Started) files it under
  Getting Started. A video several chapters link
  is in each of their modules (decision 32). A video no chapter links yet falls back to the area most of
  its lines are filmed on, never to every area it passes: Praxis AI part 1 is filmed on Finance and is a
  Praxis AI video because `praxis-ai.md` links it. So a new video lands in its folder when its chapter
  links its moments, with nothing to set (decision 33).
- **A module's family is the top bar's.** For a reader, the server sends each video's `modules` (areas.ts
  keys, plus `start`), cut to the areas whose landing they can open, and the client files them under the
  families of the reader's own `buildRibbon`, so a module they cannot open is never a folder (rule seven)
  and an empty folder is not drawn (decision 34). A video they may watch whose every module is closed to
  them stays out of the folders and is still reached from Help's search and the chapters' moments. The
  console places each area with the same vote over the whole catalogue (`familyOfArea`,
  `catalogueAccess`), as a CEO's ribbon would, and `client/src/features/help/video-folders.test.tsx`
  holds the two to the same answer for three real roles.
- **The app**: the Help Center's **Videos** tab, `/help/videos`, with **Search Videos**; a folder opens
  `/help/videos?family=<key>&module=<key>` (Getting Started, and a family with one module, open straight onto
  the videos), with a trail back. Each folder names what is inside it. **The console**: Help Videos shows every family and module, an empty one marked No Videos Yet,
  then a module's table of files (upload, publish, preview, remove as before), and a Not In This Release
  folder when files of a slug the release no longer ships are stored.
- **Search Videos** (`client/src/lib/fuzzy-match.ts`, one copy in `packages/shared/text/fuzzy-match.js`;
  the console's copy is held to it by `platform-console/src/lib/fuzzy-match.test.ts`) looks through every
  folder, open or not: family and module names, each video's titles in both languages, its series and its
  chapters' names. Modules first, then videos with their places (decisions 36, 37). It does not search the
  spoken lines: that is Help's own search (§8).

## 8 · Search and the answer

### 8.1 Passages and cues

The searchable units:

- **Passages** of the guide (MyCity's `passagesOf`): each section's and task's title, each paragraph,
  note, bullet, table row, picture caption and marker, and each step; one more passage per section and
  per task stands for the whole of it, for the meaning index only. Each passage carries what a reader
  needs to receive it (the section's screen, every `needs` above it).
- **Cues** of every published video: each line's English and French text, its chapter's titles and its
  route. A cue carries the video's gate (§7.4).

A result is a section or task (with the step that answers) or a **video moment** (video, chapter,
`mm:ss`, the line). Moments are grouped: lines in a row of one video that match are one moment at the
first. Sections and moments are two lists, sections first (decision 26); a moment shows the line in the
language that matched (decision 27). Each video's title and each chapter's title are searchable too, and
lead to the video's first matching moment. The engine is `packages/shared/guide/moments.js`.

### 8.2 Words

`packages/shared/guide/search.js`, a port of MyCity's `guide-search.js` (no comment says where it came
from): words folded (case, accents, apostrophes), stemmed, BM25 with a title worth more than a line;
other words for the same thing from **the one synonym list, `packages/shared/schemas/search.js`**
(rule four of `CLAUDE.md`: "devis", "cotation", "proforma" are one); a word one slip away; the last word
as a prefix while typed; little words (how, do, my, comment, je) left out. French cue text is folded and
stemmed with a French stemmer, so "facturer" finds "facture". Under two letters, nothing.

### 8.3 Meaning

Each passage and each cue is embedded **once**, by `src/services/ai/embeddings.service.js`
(`embedBatch`, 1,536 dimensions), and kept in `platform.help_passage` by the hash of the text embedded and
the model: no words, no slugs, nothing anyone typed. The worker's `help-index` schedule (every 15 minutes
and at boot, under its lock) embeds what has no vector on the current model and drops vectors nothing says
any more; a tick with nothing new costs nothing. A search of three words or more is embedded too (one
small call, two seconds at most, no retry, kept nowhere), and the two rankings are fused by reciprocal rank,
meaning counting fully from three words of substance, half below. AI off (decision 24), no embeddings
vendor, a vendor that throws or hangs, or a platform database that does not answer: the words answer
alone, and nothing fails. As built (`src/modules/help/help-meaning.js`): the 80 nearest vectors, kept
above a cosine similarity of 0.3, mapped back to the passages and cues whose text has that hash; the reader
filter runs after the fusion, so a passage found by meaning is still cut to its reader. ⌘K stays words
only, so the palette never waits on a vendor. Each search reports `meaning: true` when the meaning took
part.

### 8.4 The answer

**Ask** (or Enter in the panel's box, with AI on) sends the best six results the reader may read, each
with its lines, to Praxis AI's assistant model, with one instruction: answer in at most three sentences,
each citing a result by its number, naming screens and buttons exactly as the results do, using only the
results. A number outside the six is refused. The card shows the sentences, then the sources, each
opening the guide at its step or the player at its second. AI off, a failed call or results that do not
answer: no card, the results stand alone. Fifteen seconds at most.

As built (`src/modules/help/help-answer.js`): the six are sections and tasks first, then at most two
moments (more when fewer sections answer); a task's text is its own steps as the reader receives them. A
sentence that cites nothing, a number outside the sources, or the reply NONE means no card; a dash in a
sentence is turned into a comma; at most three sentences are kept. Gated by the organisation's AI
switch and budget (`canUseFeature`, feature `help`, decision 23), not by MOD-78; metered on the AI ledger
as feature `help`, call `help_answer`, with tokens and no words; one vendor, no fallback chain, so a
failure costs one timeout. Twenty asks a minute per person. The card's sources keep only those a sentence
cites.

### 8.5 Privacy

Nothing a person types into Help is kept: searches and questions travel in a POST body, never in an
address the access log keeps; nothing logs a miss; the AI ledger records tokens, never words. (A question
asked in the Praxis AI drawer is kept in that person's own thread, as every Praxis AI question is.)

## 9 · Data and API

Built in PRs 1 to 3; names may be refined by those PRs, and this table is then corrected in the same PR.

| Table (platform DB) | Holds | PR |
|---|---|---|
| `platform.help_video` | slug, state (`draft`, `published`), current revision, uploaded and published by, at | 2 (`0135`) |
| `platform.help_video_revision` | slug, revision, four storage keys and sizes, poster type, length in ms, complete at | 2 (`0135`) |
| `platform.help_upload` | one file of a revision in pieces: kind, storage key, multipart id, bytes, piece size and count, pieces received (purged after a day) | 2 (`0135`) |
| `platform.help_passage` | `text_hash`, `model`, `embedding vector(1536)`, unique on both, HNSW cosine | 3 (`0136`) |

The guide and the manifests are files: parsed once at boot, kept in memory with their words index.

| Method and path | Who | Does | PR |
|---|---|---|---|
| `GET /api/tenant/help` | signed in | Contents cut to the reader: chapters (where each is filed and whether it opens whole, §5.5), sections, whether Ask and the meaning search are on | 1 (folders: 22/12/2026) |
| `GET /api/tenant/help/chapters/:slug?lang=` | signed in | One chapter, cut to the reader, with at most six moments spoken on its screens (line in `lang`); 404 when nothing is theirs | 1 (moments: 3) |
| `GET /api/tenant/help/for-screen?route=&lang=` | signed in | The panel's For This Screen: sections and moments for a route, each moment's line in `lang` | 1 (moments: 3) |
| `GET /api/tenant/help/images/:chapter/:file` | signed in | A picture, only if a kept part shows it on that device | 1 |
| `POST /api/tenant/help/search` | signed in | Sections, tasks and moments, a page at a time, the words in the body | 1 (words), 3 (meaning, moments) |
| `POST /api/tenant/help/answer` | signed in, AI on and in budget | The cited answer (§8.4), `{ answer: null }` when there is none | 3 |
| `GET /api/tenant/help/videos` | signed in | The reader's library: published videos they may see, a poster address each, and the modules each sits in that they can open (§7.5) | 2 (modules: 16/12/2026) |
| `GET /api/tenant/help/videos/:slug` | signed in, gated (404) | Manifest as the reader may see it (chapters, transcript, a line's screen only if theirs) and the ticketed media addresses | 2 |
| `GET /api/tenant/help/videos/:slug/stream`, `/captions/:lang`, `/poster` | signed in, gated (403) | Ranged bytes, with the Bearer token | 2 |
| `GET /api/help-media/:slug/:part?ticket=` | a ticket | Ranged bytes for a `<video>`, `<track>` or `<img>`; `part` is `video`, `captions-en`, `captions-fr` or `poster` | 2 |
| `GET /api/platform/help-videos`, `GET …/:slug/preview` | `help.read` | The shipped manifests with their state and chapters' names; a preview with staff tickets | 2 |
| `GET /api/platform/help-videos/folders` | `help.read` | Every folder, empty ones included, with its videos' slugs (§7.5) | 16/12/2026 |
| `POST …/:slug/revisions`, `POST …/:slug/revisions/:revisionId/uploads`, `PUT …/:slug/uploads/:uploadId/pieces/:n`, `POST …/:slug/uploads/:uploadId/finish`, `POST …/:slug/revisions/:revisionId/finish` | `help.write` | Open a revision, open one file, send a piece (octet-stream), check the file, make the revision current | 2 |
| `PATCH /api/platform/help-videos/:slug` (`{ state }`), `DELETE …/:slug` | `help.write` | Publish, unpublish, remove every file | 2 |

A tenant module's routes are mounted under `/api/tenant/<module>`, so the help module's paths (PR 1) are
`/api/tenant/help…`, and the reader's video paths of PR 2 and the answer of PR 3 follow the same prefix.

Request and response shapes are Zod schemas in `packages/shared/schemas/help.js`, used by both sides
(`npm run check:schemas`). Errors are `AppError`s, so `node scripts/generate-api-docs.js` is run and its
output committed in each PR.

## 10 · Praxis AI

- **`src/modules/help/help.ai.js`**, a read: `search_help`, "how to do something in Praxis LS, which
  screen does it, or where a video shows it". It returns the reader's own results (§8): sections with their
  steps and video moments with their times. The assistant cites a section as a link to
  `/help?id=<section>&step=<n>` and a moment as a link to `/help/videos/<slug>?t=<seconds>`, written
  "Watch *<title>* at 02:14". It is the first read for any how-to question.
- Help is open to every signed-in reader (the registry's `/help` is `module_key: null`). `search_help`
  declares `permission: { selfGated: true }` (decision 25): the registrar stores `required_permission`
  `signed-in`, `action-authz` passes any signed-in user for a read with it and refuses it on a write,
  and a write declaring it is stored with no permission at all, which is refused. The read itself builds
  the reader's gate from their grants on LIVE, as the panel does. `ai-readiness.test.js` accepts exactly
  `{ selfGated: true }` on a read and never on a write.
- As built: `search_help` is a core tool, and the system rules send every how-to question to it first,
  with `find_screen` and `show_links` as the fallback. It returns `{ sections, moments }` with their links
  (not rows, so the model sees the links themselves), and the grounding footer cites up to three sections
  and two moments. It uses the meaning when the organisation has an embeddings vendor.
- ⌘K: `src/modules/help/help.search.js`. A search provider today must name a `module` whose `view` grant
  gates it (`src/services/search/registry.js` refuses one without), and help filters itself, reader by
  reader, below that. PR 1 adds the smallest change that lets a provider declare itself self-gated
  (for example `module: null` with a required `gate(reader)`), with a test that the registry still refuses
  a provider that declares neither.

## 11 · Tenant notes (after launch)

`/settings/help-center` (registered, `Planned` today): a tenant writes its own articles (its procedures,
its contacts, its rules) in the same chapter grammar, stored in the tenant database, searched with the
product guide and cited by Praxis AI; and it can hide a product section it does not use. Not in PRs 1 to 3.
Its plan is written here when JBS Praxis starts it.

## 12 · Build plan

Each PR is built in a **fresh chat** from its start prompt below, on the model given. A chat follows
`CLAUDE.md` and `doc/BUILD_CONVENTIONS.md`, runs `npm run ci` before it pushes, opens the PR with a
Conventional Commits title, drives CI to green and merges it once green (JBS Praxis's standing way of
working on this programme). It ticks its row here and adds to the change log (§15) in the same PR.

| PR | Scope | Model · effort | Runs | Status |
|---|---|---|---|---|
| **0** | This file, `doc/manual/README.md`, the eighth rule in `CLAUDE.md`, the pointer in `doc/TRAINING_VIDEOS.md` and the PR template. Docs only | Opus 5.5 · high | The planning chat | Done when merged |
| **1 · Guide engine** | §12.1 | Opus 5.5 · xhigh | After PR 0, **in parallel with PR 2** | Done 07/12/2026 |
| **2 · Video library** | §12.2 | Opus 5.5 · high | After PR 0, **in parallel with PR 1** | Done 07/12/2026; the two videos are filmed in a follow-up PR (decision 17) |
| **3 · Search, moments and Praxis AI** | §12.3 | Opus 5.5 · high | After PRs 1 **and** 2 merge | Done 07/12/2026 |
| **Area chats** | §13, one per area | Opus 5.5 · high at least | After PR 1 (chapters) and PR 3 (videos in search); any number at once | JBS Praxis starts each |
| **Later · tenant notes** | §11 | Opus 5.5 · high | After launch | Not planned |

**Why PRs 1 and 2 do not collide.** PR 1 owns `packages/shared/guide/`, `src/modules/help/` except
`help-video.*`, `client/src/features/help/` except `video-*`, the shell's Help button and panel,
`scripts/guide/`, and `doc/manual/getting-started.md`. PR 2 owns `src/modules/help/help-video.*`,
`client/src/features/help/video-*`, `platform-console/`, `scripts/video/`, the storage service's ranged
read and its migrations. Both add routes: PR 1 creates `help.routes.js`, and PR 2 mounts its routes from
its own `help-video.routes.js`, so neither edits the other's file. Both register screens in
`screen-registry.json`: if both touch it, the second to merge takes the first's version and re-adds its
own entries. Migration numbers: PR 2 takes the next free platform number when it opens its PR, and
checks again before merging.

### 12.1 PR 1 · The guide engine

- `packages/shared/guide/`: parse a chapter (front matter, sections, tasks, steps, pictures, shot specs,
  `needs`, `video:` links), filter for a reader, renumber steps, cut passages, the words engine (§8.2,
  passages only for now). Unit tests for each, including a step whose `needs` the reader lacks.
- The server twin of `canOpenRoute`, reading `screen-registry.json` (`src/services/ai/answer-sources.js`
  already reads it), shared with the gate, tested against the client's `route-access` tests' cases.
- `src/modules/help/`: contents, chapter, for-screen, images, search (words), all cut to the reader;
  Zod schemas in `packages/shared/schemas/help.js`; integration tests as three roles.
- The client: the Help Center page (replacing `help-page.tsx`), `GuideBody` (renders the tree: steps,
  pictures that enlarge, notes, tables, screen links that record the way back), the Help panel (§3) on
  desktop and phone, the existing `help` quick action (rail on desktop, floating button on a phone)
  opening the panel instead of navigating, no new Help button, `?` to open it, the **Back to Help**
  chip, the ⌘K Help group (with the self-gated provider change, §10).
- `scripts/guide/shoot.js` and `npm run guide:shots` (§6), Smart LS brand, TEST, fixed clock, markers,
  `shots.json`.
- **The gate**, `scripts/check-guide.js`, `npm run check:guide` from the root, in `scripts/ci-local.js`
  and the CI workflow:
  1. every chapter parses; slugs unique; attributes known; its `area`, or each of a topic's `areas`, an
     `areas.ts` key;
  2. every `screen=` and every link to a route is in the screen registry (with its tab, if `?tab=`);
  3. every `#slug` link names a section or task;
  4. every `needs` names a real `MOD-xx` and action;
  5. every **bold** name is found in `client/src` (whitespace folded), so a renamed button fails its
     chapter;
  6. every `shot:` has its spec and its files, and is not stale (its spec, the code that draws its
     screen or its `sources` changed, §6.2); no orphan pictures;
  7. every `video:` link names a committed manifest and a time inside it;
  8. no em dash, no double dash, no `Smart LS` in a chapter or a manifest's text (§6.3);
  9. **on a change**: a PR that changes a screen a chapter covers (its sections' feature folders, its
     `covers`, the code its pictures count) changes that chapter or retakes its pictures, or says
     `Help-unchanged: <reason>` in the PR body or a commit message. Until an area has a chapter, its
     screens are not held to this;
  10. a chapter's French file (`<chapter>.fr.md`, §5.4) parses, has its English chapter, is in step
     with it, gives every picture's captions in a `legend` block, and has no dash and no tenant name;
     **on a change**, an English chapter does not change without its French, unless the PR body or a
     commit message says `French-unchanged: <reason>`.
- `doc/manual/getting-started.md`, written and pictured to the standard of §13, as the model chapter
  every area copies.
- `check:dashes` covers `doc/manual/`; the deploy ships `doc/manual/`; `search:none` or a provider for
  the new module; `// ai:none` until PR 3 gives it `help.ai.js`.

**As built (07/12/2026).** Where PR 1 settled what the list above left open, so an area chat does not
rediscover it:

- **The route twin** is `packages/shared/guide/access.js`, exported as `routeAccess` from
  `@praxis/shared`; `client/src/lib/route-access-twin.test.ts` holds it to the client's `route-access.ts`
  over every registered route and seven roles. One difference is deliberate and pinned there: with no
  action list, the client OFFERS a write button (access unknown, §3.19 of the frontend guide) and the
  server WITHHOLDS a step (a step is never sent on a guess).
- **Pictures go stale** on their spec, on the code that draws their screen, and on their `sources:`.
  Until 08/12/2026 that code was the screen's whole feature folder; it is now the files the screen's
  component imports, one hub section at a time (§6.2). A picture of the shell (`open: /` with the
  ribbon, the palette, a menu) names the shell files it shows in `sources:`, or a change to them would
  not reach it. There is no way to accept a stale picture: it is retaken (decision of 07/12/2026, PR 1's
  questions).
- **`ground:`** lets a signed-out picture stand on a real state of the filming copy: `invite <who>` (a
  fresh invitation link), `authenticator <who>` (an account with two-step on, turned off after), `person
  <who>` (types that person's `{email}` and `{password}`). `doc/manual/README.md` §4.8.
- **The Help panel** sits beside the screen on a computer (no dimming, the screen stays usable, it stays
  open at its step; `Esc` or ✕ closes it) and is a bottom sheet on a phone. Help and Praxis AI close each
  other. The panel and the Help Center page share `GuideBody`.
- **⌘K's Help group** never writes the words searched in the access log (§8.5): the search is a POST.
- **Steps borrowed from a task** in the panel's For This Screen card are headed by that task's title, so a
  section whose first steps are a phone's does not read as if they were the computer's.

**Video moments, added 07/12/2026.** PR 2 was not merged when PR 1 was green, so Getting Started went in
without `video:` links (decision of 07/12/2026). The filming PR that followed PR 2 added these, each at the
time the manifest gives the line:

| Section or task | Video (scene file) | Its chapter and line |
|---|---|---|
| `#gs-accept-invitation` | `p1-first-steps` | Your invitation · "It all starts with an email" |
| `#gs-sign-in-password` | `p1-first-steps` | Signing in · "Press Enter Workspace" |
| `#gs-forgotten-password` | `p1-first-steps` | Forgotten password · "Forgotten your password?" |
| `#gs-two-step` | `p2-secure-sign-in` | Two-step verification · "The password is verified, but access is not open yet" |
| `#gs-quicker-ways` | `p2-secure-sign-in` | Welcome · "Your password remains the base" |
| `#gs-find-your-way` | `p1-first-steps` | The desktop workspace · "Let's tour the workspace" |
| `#gs-find-your-way-phone` | `p1-first-steps` | On your phone · "The screen is designed for the thumb" |
| `#gs-search` | `p1-first-steps` | The desktop workspace · "Search takes you anywhere" |
| `#gs-switch-live-test` | `p1-first-steps` | LIVE and TEST · "Look at the top right" |
| `#gs-lock-screen` | `p2-secure-sign-in` | The lock screen · "Stepping away from your desk?" |
| `#gs-sign-out` | `p1-first-steps` | Signing out · "To end your day" |
| `#gs-open-help` | `p1-first-steps` | Getting help · "A question about a screen?" |

### 12.2 PR 2 · The video library

- `scripts/video/`: `film.js` records the route of each shot; `assemble.js` writes the manifest (§7.2),
  two VTT files and the poster; `tests/unit/video-tooling.test.js` pins the manifest. The two existing
  videos (`p1-first-steps`, `p2-secure-sign-in`) are re-assembled (no re-filming needed if their shots
  are on the filming machine; otherwise re-filmed) and their manifests committed.
- The manifest's parser and checks in `packages/shared/guide/manifest.js` (shared with the gate).
- Platform migrations (§9), the storage service's ranged read on both drivers, `help-video.*` in
  `src/modules/help/`: upload in pieces, finish (content checks), publish, unpublish, remove, the reader
  gate, the ranged stream, captions and poster. Tests for the gate (a role that cannot open a video's
  routes gets 404 and 403), ranges (206, 416), replacing a slug in place, a release that changed the
  length (**Needs New File**).
- The platform console: **Help Videos** (`platform-console/src/features/HelpVideos.tsx`), listing the
  shipped manifests and their state, the drop zone for the four files with a 0 to 100 % progress per
  file ending in **Upload Complete**, Publish and Unpublish, preview. The console has no upload engine
  today: bring `FilePicker`, `UploadList` and `useUpload` to it the way `public-web/` carries its own
  copy (CLAUDE.md, third rule), and keep the copies in step. Which platform role may upload is decided
  with JBS Praxis in the PR's questions.
- The player, `/help/videos/:slug?t=`, and the library on `/help` (a grid of the reader's videos), in
  `client/src/features/help/video-*`, registered in the screen registry (with `title_fr`).

### 12.3 PR 3 · Search, moments and Praxis AI

- Cues join the words search (English and French text, §8.2) as **video moments**, grouped (§8.1).
- `platform.help_passage` and the `help-index` schedule (§8.3); the fused ranking; tests that AI off and a
  failed embedding both fall back to words with nothing failing.
- `POST /api/help/answer` (§8.4) on Praxis AI's assistant model; the Answer card with its sources.
- The panel's For This Screen gains the route's moments; ⌘K's Help group gains moments.
- `src/modules/help/help.ai.js` with `search_help` (§10), and Praxis AI's grounding cites sections and
  moments as links; a test that a role without Finance never receives a Finance moment from the assistant.
- Replace the module's `// ai:none`.

**As built (07/12/2026).** Decisions 23 to 28. The moments engine is `packages/shared/guide/moments.js`
(with a French stemmer, `stemFr`, in `stem.js`); the meaning is `help-meaning.js`, the answer
`help-answer.js`, the one gate `help-access.js`, the schedule `src/jobs/handlers/help-index.js`, and the
migration platform `0136`. Moments are tested with fixture manifests in `tests/unit/help-search.test.js`,
never `doc/manual/videos/`, which the re-filming follow-up owns.

### 12.4 Start prompts

Paste one into a fresh chat in `tomblakeasaah196/praxis-ls`.

**PR 1**

> Build Help Center PR 1, the guide engine. Read `doc/HELP_CENTER.md` in full, then
> `doc/manual/README.md`, `CLAUDE.md`, `doc/FRONTEND_GUIDE.md` and `doc/CONVENTIONS.md`. Your scope is
> §12.1, and its decisions (§2) are settled. Start with a short audit of what exists (`help-page.tsx`, the
> shell's Help entries, the search registry, the screen registry's server reader), then ask me between 4
> and 8 questions with AskUserQuestion, recommendation first, about anything the audit turned up that the
> guide does not settle. Then build it, write `doc/manual/getting-started.md` with its pictures as the
> model chapter, run `npm run ci`, open the PR, drive it to green and merge. PR 2 (the video library) is
> being built in parallel in another chat: stay inside the files §12 gives PR 1. Tick §12 and add to §15.
> Opus 5.5, xhigh.

**PR 2**

> Build Help Center PR 2, the video library. Read `doc/HELP_CENTER.md` in full, then
> `doc/TRAINING_VIDEOS.md`, `CLAUDE.md`, `doc/CONVENTIONS.md` and `doc/FRONTEND_GUIDE.md` §3.13 (uploads).
> Your scope is §12.2, and its decisions (§2) are settled. Start with a short audit (`scripts/video/`, the
> storage service, the platform console's screens and roles, the upload engine), then ask me between 4
> and 8 questions with AskUserQuestion, recommendation first. Then build it, re-assemble the two existing
> videos so their manifests are committed, run `npm run ci`, open the PR, drive it to green and merge.
> PR 1 (the guide engine) is being built in parallel in another chat: stay inside the files §12 gives
> PR 2. Tick §12 and add to §15. Opus 5.5, high.

**PR 3**

> Build Help Center PR 3: search over guide passages and video cues, the meaning index, the cited answer
> and Praxis AI's `search_help`. PRs 1 and 2 are merged. Read `doc/HELP_CENTER.md` in full, then
> `doc/AI_ARCHITECTURE.md` §2, `doc/AI_KNOWLEDGE.md` and `CLAUDE.md`. Your scope is §12.3. Audit what PRs
> 1 and 2 left, ask me between 4 and 8 questions with AskUserQuestion, recommendation first, then build,
> run `npm run ci`, open the PR, drive it to green and merge. Tick §12 and add to §15. Opus 5.5, high.

**An area** (replace `<Area>`; see §13)

> Help Center area chat: **<Area>**. Read `doc/HELP_CENTER.md` in full (§13 is your workflow),
> `doc/manual/README.md`, `doc/manual/getting-started.md` as the model, `CLAUDE.md`, and the area's own
> engineering guide in `doc/` if it has one. First audit the area's screens as a user would meet them,
> and list every error you find. Then ask me between 4 and 8 questions with AskUserQuestion,
> recommendation first. Once I answer, fix the errors, write the area's chapter with its pictures, and
> fix any further bug you meet while writing. Run `npm run ci`, open the PR, drive it to green and merge.
> Then, if I ask, film the area's video and commit its manifest. Opus 5.5, high.

## 13 · An area chat, step by step

JBS Praxis starts one chat per area when ready (decision 8). Every area chat works the same way.

**1 · Audit (read only).** Open the area's routes in the screen registry and `areas.ts`, its feature
folders, its routes files and its services. Use the product as each role that reaches it would, on a
local copy in TEST (the same ground pictures use), on desktop and on a phone. List, with a file and a
line each: anything that fails, refuses wrongly, offers what will be refused (rule seven), breaks a rule
in `CLAUDE.md` (native dialogs, dates, uploads, prose, dashes, Title Case), reads wrongly, or that the guide
would have to explain around ("press Save twice"). A bug found is fixed, not documented.

**2 · Questions (four to eight).** One AskUserQuestion round (two calls if more than four), each question
standing on its own, the recommended option first and marked. Ask about: what the audit found that has
more than one right fix; which roles the chapter must serve first; anything in the area's flow the code
does not settle (what a status means to the business, which path is the normal one); and whether a video
is wanted for this area now. Never ask what the code or this file already answers.

**3 · Fix.** Fix what the audit found, as the answers say, with tests. Bugs met later while writing or
taking pictures are fixed in the same PR and listed in its body.

**4 · Write the chapter** to `doc/manual/README.md`: every screen of the area, every button, field,
column, filter, status and message a person can meet, what each means and what to do next; every task as
numbered steps; every screen named as a link; grants on what needs them; the area's terms in the synonym
list if people search with other words. As elaborate as MyCity's chapters and as linked (decision 11).

**5 · Take the pictures** (`npm run guide:shots -- --chapter <area>`) and **look at every one** before
committing: a contact sheet, at the size a reader sees it. A picture with a blank table, a spinner, a
toast or an error is retaken.

**6 · Video (when asked).** Film the area's video to `doc/TRAINING_VIDEOS.md`, commit its manifest in
`doc/manual/videos/`, add `video:` links to the sections it shows, and hand the files to JBS Praxis to
upload in the console (or upload them, if the chat has access). A video is a separate PR when the chapter
is already merged.

**7 · Finish.** `npm run ci` green, the PR open with a Conventional Commits title (`docs(help): …` for a
chapter alone, `fix(<area>): …` when fixes lead), its body listing the bugs fixed and anything not
verified, CI driven to green, merged. Add the chapter to the table below.

| Area (`areas.ts`) | Chapter | Pictures | Video | Chat |
|---|---|---|---|---|
| Getting Started | PR 1 | PR 1 | `p1-first-steps`, `p2-secure-sign-in` (re-filmed 07/12/2026, moments added) | |
| My Workspace | PR 761 | PR 761 | to come: Part 1 (Today, Tasks, Calendar, Analytics), Part 2 (My HR, My Signature, Notifications); My Security links `p2-secure-sign-in` | 08/12/2026 |
| Control Tower | `control-tower.md` | 11 pictures | `mt1-control-tower` (Part 1 of the Monitor videos, 4:46) | 09/12/2026 |
| Smart Comms | `smart-comms.md` | 13 pictures | `sc1-chat-and-calls` (Chat and Calls), `sc2-mail-and-setup` (Mail, Client Inbox and Email Setup) | 09/12/2026 |
| Praxis AI | `praxis-ai.md` | 8 pictures | `pa1-ask-from-any-screen` (the panel from any screen, search, the phone), `pa2-the-praxis-ai-page` (the page, conversations, the answer panel, confirming a change) | 09/12/2026 |
| Sales & CRM | `sales-leads.md` and `sales-leads.fr.md` (Leads, a company's record and its Next Move, emailing it, Request Documents, Request Costing, and Costing Requests on Operations' side); Quotations, General Enquiries and Success Stories to come | 4 pictures | none yet | 17/12/2026 |
| Extra Charges (a topic of Sales & CRM and Operations) | `extra-charges.md` and `extra-charges.fr.md` (what is counted, a file's Extra Charges tab, the costing, the quotation and the PDF, the morning warnings, the simulator, the rates) | 3 pictures | none yet | 26/12/2026 |
| Commercial | | | | |
| Procurement | | | | |
| Operations | `operations-milestones.md` and its French (the Milestones tab of a file, the delivery date, notes, stages of one file, the empty container, results); `operations-transit-orders.md` and `operations-transit-orders.fr.md` (the list, writing an order, its page, approval and signature, the client's signature online or on paper, correcting, the declaration); Files, Delivery Notes and client queries to come | 16 pictures | none yet | 26/12/2026 |
| Warehouse | | | | |
| Fleet | | | | |
| Finance | `accounting.md` (where to begin, the words of accounting, what Praxis writes by itself, Journals, Chart of Accounts, every statement, closing a month, Tax Center, Assets) and `accounting.fr.md` | to come, from 4 January 2027 | none asked | 02/01/2027 |
| Treasury | `treasury.md` (where to begin, the words of treasury, Accounts, Transfers, Reconciliation, cash counts, Financing) and `treasury.fr.md` | to come, from 4 January 2027 | none asked | 02/01/2027 |
| Costing | | | | |
| People & HR | `hr.md` (the Empower workflow and the nine sections), and one chapter per group: `hr-people.md` (Employees, Staff Papers, Import, Contracts, Organisation), `hr-hiring.md` (Recruitment, Candidates, Talent Pool, Trainings, Procedures, Onboarding, Succession Plans), `hr-time.md` (Attendance, Attendance History, House Rules, Leave, Leave Settings, Discipline), `hr-pay.md` (Payroll, a run, a wrong payroll, Deductions, Appraisals, KPI Templates); each with its `.fr.md`. Pictured as Clarisse, the HR manager added to the cast, on the grounds of `scripts/video/people-ground.js`, `hiring-ground.js`, `pay-ground.js` and `time-ground.js` (the clock is read from LIVE, so its ground and its pictures are on the copy's LIVE) | 1, 11, 19, 19 and 17 pictures | `emp1-your-people` (Part 1, 7:01), `emp2-hiring-and-training` (Part 2, 5:57), `emp3-time-and-conduct` (Part 3, 6:20), `emp4-pay-and-performance` (Part 4, 5:34), filmed 23/12/2026, 68 moments | 22/12/2026 |
| Master Data | `master-data.md` (the Configure introduction and the nine sections), and one chapter per group: `master-data-parties.md` (Clients, Suppliers, Corporate Entities), `master-data-money.md` (Treasury, Currencies, Tax; amending a tax rate stays in `finance-law-rates.md`) and `master-data-services.md` (Service Types, Financial Dictionary, Expense Rates) | 1, 10, 11 and 10 pictures | group 1: `mdp1-clients-and-suppliers`, `mdp2-your-companies` (filmed 15/12/2026, 31 moments); group 2: `mdm1-treasury-currencies-tax` (filmed 16/12/2026, 14 moments, part 3 of the series); group 3: `mds1-services-costs-rates` (filmed 16/12/2026, 13 moments) | 16/12/2026 |
| Library (Vault & Compliance until 10/12/2026) | `library.md` (Documents and Trash), with `library.fr.md`; audit and tracker `doc/LIBRARY_AUDIT_2026-12-15.md` | 12 pictures | `lib1-library` (5:11, 9 chapters), 14 moments | 15/12/2026 |
| Control (Governance & Security and AI Control, merged with part of Vault & Compliance 10/12/2026) | `control.md` and `control.fr.md` (the nine tabs: Overview, Approvals, Approval Chains, Compliance Flags, Users, Roles, Portal Access, Audit Log, AI Control) | 15 pictures | `ctl1-people-and-access` (Part 1, 8:06), `ctl2-decisions-and-the-record` (Part 2, 7:35), filmed 16/12/2026, 29 moments | 16/12/2026 |
| Settings & Admin | `settings-admin.md` (Appearance, Login Screen, App & PWA, Website Pages, Document Numbering, Document Templates, Calls, Module Catalogue); audit and tracker `doc/SETTINGS_ADMIN_AUDIT_2026-12-15.*` | 11 pictures | `set1-settings-admin` (Paramètres et administration, 7:46, 9 chapters; filmed 16/12/2026, 13 moments) | 16/12/2026 |
| Support & Feedback | `support-feedback.md` | 4 pictures | `mt2-support` (Part 2 of the Monitor videos, 4:08) | 09/12/2026 |

## 14 · Found while writing PR 0

Recorded so the PR that owns each does not rediscover it:

- The shell already has a Help on each device (the rail's and the floating button's, one `help` entry in
  `quick-actions.tsx`). The first draft of §3 added a second one in the top bar; JBS Praxis caught it
  and it was removed (change log, 07/12/2026). PR 1 reuses the existing entry.
- `client/src/features/help/help-page.tsx` breaks rules five and six (printed supporting text, an em dash
  in a guide body, "Help center" in sentence case for a page title). PR 1 replaces the page.
- The search registry refuses a provider with no `module` (§10). PR 1.
- An ungated AI read may not fit the manifest's `permission` shape (§10). PR 3: settled by decision 25.
- The platform console has no upload engine (§12.2). PR 2.
- `scripts/video/film.js` does not record the route on screen per shot, which cues need (§7.2). PR 2.
- The storage service has no ranged read (§7.3). PR 2.

Found while building PR 2:

- The module loader mounts one routes file per flat module, so `help-video.routes.js` beside PR 1's
  `help.routes.js` would be ignored. Both PRs solved it, PR 2 in the loader and PR 1 in `help.routes.js`,
  which mounts every sibling `help-*.routes.js` below its own routes once the reader is signed in. On
  merging, PR 2 kept PR 1's way and dropped its loader change, so the reader routes answer under
  `/videos` and authenticate once.
- `.dockerignore` excluded all of `doc/`, so the manifests would not have reached the server's image. It
  now keeps `doc/manual/videos/*.json`. PR 1 keeps all of `doc/manual/` the same way.
- Both existing scenes named the partner in a spoken line, which §6.3 forbids. The lines now say "your
  company" and `video-tooling.test.js` refuses a scene that names it.
- A `<video>` cannot send the Bearer token, so the tenant's stream route alone could not feed the player.
  Ticketed addresses (`/api/help-media`, §7.3) carry a six-hour signed ticket instead.
- `/settings/help-center` is registered as `Planned` and stays so until §11 is planned.

And while building PR 1, found and not fixed there (each belongs to another PR or an area chat):

- The invitation email's button says "Set my password", and the page it opens says **Choose a new
  password** and **Update password**, the words of a reset. A new person has no old password. Getting
  Started describes the page as it is; the wording is the Security area's chat to change, with its
  chapter.
- The first introduction video says a password needs "at least twelve characters"; the policy the screen
  checks (`client/src/lib/password-policy.ts`) says eight. PR 2 owns `scripts/video/`.
- The filming copy has no notifications for the cast, so Getting Started's Notifications picture shows
  "You're all caught up." An area chat that needs a full bell seeds it in `scripts/video/ground.js` (PR 2's
  file), never by hand.

## 15 · Change log

- 07/12/2026 · JBS Praxis with the planning chat · PR 0: the decisions (§2), the shell placement, the
  guide, picture, video, search and AI design, the build plan with a start prompt per PR, and the area
  chat workflow. `doc/manual/README.md` written; the eighth rule added to `CLAUDE.md`.
- 07/12/2026 · JBS Praxis · Decisions 15 and 16, §3: no new Help button in the top bar. The rail's Help
  (desktop) and the floating button's Help (phone), one existing `help` quick action, open the panel;
  Praxis AI and Help stay two doors on one engine.
- 07/12/2026 · JBS Praxis with the PR 1 chat · PR 1, the guide engine: `packages/shared/guide/` (parse,
  filter, passages, words, the route twin), the help module cut to its reader, the Help Center page, the
  panel beside the screen, **Back to Help**, `?`, ⌘K's Help group, `npm run guide:shots`, `npm run
  check:guide` (rules 1 to 9, in `npm run ci` and CI), and Getting Started with its pictures. Decided in
  its questions: a stale picture is always retaken, never accepted; the panel sits side by side on a
  computer; the words searched stay out of the access log; Getting Started merges without video moments
  if PR 2 is not in (the list is in §12.1); its sign-in covers the everyday ways in and names the quicker
  ones in one section. §9's paths corrected to `/api/tenant/help`.
- 07/12/2026 · JBS Praxis with the PR 2 chat · Decisions 17 to 22. PR 2 built: the manifest and its
  checks (`packages/shared/guide/manifest.js`), `film.js` recording the route per shot and `assemble.js`
  writing the manifest, two VTT files and a poster, platform migration `0135`, the storage service's
  `stat`, ranged read and multipart upload on both drivers, `help-video.*` (upload in pieces, checks,
  revisions, publish, unpublish, remove, the gate, ranged streams, tickets, the purge job), the console's
  **Help Videos** with its copy of the upload engine, and the player and library in the client. §7.1,
  §7.3, §7.4 and §9 corrected to what was built.
- 07/12/2026 · JBS Praxis with the PR 2 chat · PR 2 merged after PR 1: PR 1's sibling mounting kept (the
  loader change dropped), the library placed on `/help`, part 1's scene given **Trouver de l'aide /
  Getting Help**. At JBS Praxis's request it merged once green, so filming both videos and committing
  their manifests is a follow-up PR (TRAINING_VIDEOS §8).
- 07/12/2026 · JBS Praxis with the PR 2 chat · Both introduction videos re-filmed (decision 17): part 1
  gains **Trouver de l'aide / Getting Help** before Signing Out and says eight characters, part 2 shows
  My Security as it is. Both manifests committed in `doc/manual/videos/` and Getting Started's `video:`
  moments added (§12.1). The files go up in the console's **Help Videos**.
- 07/12/2026 · JBS Praxis · The first upload of part 1 in production sat at "Uploading 0%" for ten
  minutes while its captions and poster finished. A piece went up with fetch, which cannot report an
  upload's bytes and has no timeout: the bar moved only when a whole 5 MB piece had arrived, and a piece
  whose connection dropped was waited on for ever. The console now sends a piece over XMLHttpRequest, so
  the bar follows the bytes, and sends it again after 60 s without a byte moving, 150 s without an
  answer, or a 502, 503 or 504, four times before it stops with **Retry**.
- 07/12/2026 · JBS Praxis with the PR 3 chat · Decisions 23 to 28. PR 3 built: video moments in the
  words search (English and French cues, a French stemmer, lines in a row grouped, the matched line
  shown), the meaning index (platform migration `0136`, the `help-index` schedule, reciprocal rank
  fusion, words alone when AI is off or the embedding fails), Ask and the cited answer
  (`POST /api/tenant/help/answer`) in the panel and on `/help`, the route's moments in For This Screen,
  moments in ⌘K, and Praxis AI's `search_help` as the first read for a how-to question, self-gated. PR 2's
  `help-video.access.js` replaced by PR 1's route twin, so the guide and the videos have one gate.
  §7.4, §8, §9, §10 and §14 corrected to what was built.
- 07/12/2026 · JBS Praxis with the PR 3 chat · Decisions 29 to 31: the Help Center built desktop first
  (three-column chapter, full-width home, larger pictures), the phone unchanged. The chapter answer
  carries its moments for the right rail. `gs-help` retaken to show **Ask** and **Video Moments**; the
  moment in it comes from an invented video made on the local filming copy only, never committed or
  uploaded, with the assistant on there, so the picture is close to the product without being real.
- 08/12/2026 · JBS Praxis with the My Workspace chat · My Workspace written and pictured
  (`doc/manual/my-workspace.md`), opening with the Monitor family. Audit in
  `doc/MY_WORKSPACE_AUDIT_2026-12-08.md`, fixes in PR 754 and PR 761: seed `90993` gives MOD-00A its write
  grants on tenants created after 13820; an event is changed or deleted by its organiser, or by someone
  with the delete grant and everyone's events; weeks start on Monday; step deadlines take a time.
  `scripts/guide/sources.js` follows a hub's section map to the page's own folder, so a `?tab=` on
  `/workspace/my-hr` is checked against My HR's tabs. `GUIDE_DEBUG=<dir>` keeps the screen of a picture
  that failed. The sessions picture shows the real day, not 01/12/2026: the server's own clock is not
  the browser's. Its videos are the next two chats.
- 08/12/2026 · JBS Praxis with the lead chat · A picture counts the code that draws it, not its screen's
  whole feature folder (§6.2): the import graph from the route's component, one hub section at a time,
  with the whole folder again wherever an import cannot be followed. Asked after three PRs that day each
  needed a whole-chapter retake for a small change. Measured over the last ten PRs that touched
  `client/src/features`: the Blockages fix would have staled 11 pictures instead of 40, PR 759 24 instead
  of 40, PR 779 23 instead of 44. `guide:shots` now refuses a picture that ends on another screen than it
  opens. Every `shots.json` was rehashed in the same PR, with no picture retaken: no screen changed.
- 09/12/2026 · JBS Praxis with the Smart Comms chat · Smart Comms written and pictured
  (`doc/manual/smart-comms.md`): Chat, Calls, Mail, Client Inbox and Email Setup. Audit and the seven
  answers in `doc/SMART_COMMS_AUDIT_2026-12-09.md`. The filming copy gains a morning of chat, calls, mail
  and client messages (`ensureCommsData`) and Josiane Ekambi, the administrator who runs the company's
  mail. Its mailboxes point at an invented mail host, so `ground.steady()` marks them connected again
  before each picture: on a filming copy every scheduled sync of them fails. Two videos follow.
- 09/12/2026 · JBS Praxis with the Monitor chat · Control Tower and Support & Feedback chapters. Decided in
  its questions: Support & Feedback opens for everyone signed in and lists every ticket of the company with
  who raised it; the statuses read New, Received, In Progress, Resolved and Declined; the raiser is told of
  In Progress, Resolved, Declined and every reply; one name, **Report a Problem**, on every door, Help
  included; the hero's approvals are the reader's own; two videos, one per area.
- 09/12/2026 · JBS Praxis with the Praxis AI chat · `praxis-ai.md` and its pictures, and the fixes in
  `doc/PRAXIS_AI_HELP_AUDIT_2026-12-09.md` (A1 to A33). Decided in its questions: two videos; the
  pictures and videos show prepared answers built from real TEST figures by the real assistant
  (`scripts/video/ai-ground.js`), since the filming copy has no AI provider; Praxis AI switched off for a
  company is hidden everywhere; the drawer sends the screen with the question, hub pages included; the
  Canvas downloads a Word document in the company's look. In the videos a typed question is answered on
  camera: `scripts/video/ai-preload.js` stands in for the provider and plays the same prepared answers
  through the real assistant, its reads and its rendering.
- 10/12/2026 · JBS Praxis with the approvals chat · My Workspace follows the approvals rebuild: Awaiting Me
  shows the line manager's own rows with Approve and Reject, a rejection always asks why, and Request Leave
  takes the **Supporting Document** a type asks for. Its pictures were retaken on a fresh filming copy,
  which showed that `guide:shots` never grounded Brice's HR record: only the ws2 video's prepare did, so
  his balance read "0 taken" and ws-my-hr-leave could not be taken. The prepare now calls
  `ensureMyHrData` (pinned in `tests/unit/video-tooling.test.js`).
- 10/12/2026 · JBS Praxis with the approvals chat · Every approval on the list: Awaiting Me now lists the
  requests decided on their own screen (a salary advance, a held punch, a client's payment proof) and
  opens them there, and the chapter says who is told and when (at once, a reminder after a day, the CEO
  after two). Getting Started's Notifications says an approval reaches the phone, or email without one.
  The My Workspace pictures were retaken; none changed beyond a pixel.
- 15/12/2026 · JBS Praxis with the Master Data group 1 chat · Master Data is three chats, three chapters and
  three videos. This one audited Clients, Suppliers and Corporate Entities
  (`doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md`), asked eight questions (D1 to D8: one approval chain per
  register with a default CEO step, LIVE only; Activate refuses until complete; only Mail and Edit stay in
  view; the real company names stay; a Sales cast member; a few fields added and Settings trimmed; an
  import engine, built in its own chat; Filing Calendar actions), and the fixes and the import merged in
  PR 858 and PR 859. The chapter PR adds `master-data.md` and `master-data-parties.md`, Arlette Nkoulou
  (Sales) to the cast, `ensureMasterDataParties` to the pictures' prepare (a complete client and supplier
  with verified scans, a draft client, the company's VAT registration, papers and bank), and fixes found
  while writing: acronyms in an entity's header pills and in the Filing Calendar, the Quote Requests
  heading, a portal-off line on a client's Documents tab, and the entity menu's name.
- 15/12/2026 · JBS Praxis with the Master Data group 1 video chat · Group 1 filmed in two parts:
  `mdp1-clients-and-suppliers` (Vos clients et vos fournisseurs, 11:31, 11 chapters) and
  `mdp2-your-companies` (Vos sociétés, 4:47, 6 chapters), both manifests in `doc/manual/videos/` and 31
  `video:` moments in the two Master Data chapters. Fixed while filming, each with a test: Edit Client and
  Edit Supplier never sent a legal name the record did not yet store, so a draft could not be activated;
  Activate's refusal stayed on the page after the record was fixed; the Corporate Entity picker's em dash;
  **Create Entity** and **Save Changes** in Title Case. The chapter now says a paper's number is given on
  save, that **Load** is confirmed with **Load Clients**, and that **Verify** on a paper is the approver's.
  The ground gives the filming copy the new-company client and supplier grants (TRAINING_VIDEOS §6.33).
- 15/12/2026 · JBS Praxis with the French chat · Decision 3 re-opened: the articles are in French now,
  not after launch. Each chapter gains `<chapter>.fr.md` (§5.4): French words, the names on the screen
  in English as the pictures and videos show them, the French build's label in « » where it differs,
  the pictures' captions in `legend` blocks. The engine serves each reader the guide of their language
  and falls back to the English chapter; `check:guide` rule 10 holds a French file in step with its
  English. Getting Started was translated first and reviewed for tone and ease of use; the standard the
  review settled is `doc/manual/README.md` §8, and every other chapter follows it.
- 15/12/2026 · JBS Praxis with the French chat · The Help panel and `/help` send the reader's language
  for the contents, the search and Ask too, not only the chapter and For This Screen, so a French
  reader's contents list, results and short answer come from the French guide (§5.4). The Help panel
  picture was retaken with the change.
- 15/12/2026 · JBS Praxis with the Library chat · `library.md` and its French, and the fixes in
  `doc/LIBRARY_AUDIT_2026-12-15.md`. Decided in its questions: the Super Admin holds Library approve, so a
  vault administrator exists on a new company, and a file's activity shows only to the CEO, the vault
  administrators and its uploader; staff papers are filed under HR; the cast gains Lydie Abena, an
  invented Accountant, so the Trash is shown as a reader who may remove only some kinds; on a phone the
  tiles are one row that scrolls sideways; Library lands on Documents with its tab marked; a staff paper
  removed on the employee's record goes to the Trash like a client's. `ensureLibraryData` grounds the
  chapter's files, its Trash and its activity on the pictures' day, and the shot parser now reads a
  radiogroup as a role.
- 15/12/2026 · JBS Praxis with the Control chat · Control written and pictured (`doc/manual/control.md`
  and its French), covering the nine tabs from the administrator's side and linking to My Workspace,
  Master Data and Praxis AI for deciding an approval. Audit and tracker in
  `doc/CONTROL_AUDIT_2026-12-15.md` and its `.xlsx`, decisions D1 to D8 in it: only a CEO touches a
  CEO's account and the old address is told of an email change; Suspend and Lock end every session; a
  Super Admin gives any role but CEO and never beyond their own level; a chain a role cannot decide is
  saved with a warning and logged; leave goes to the line manager, then the CEO; Remove deletes a user
  who never signed in and archives anyone else; waivers stay as they are; Portal Access manages client
  logins. S-08 (an access review changes nobody's access) is open with the owner. The ground leaves one
  LIVE approval waiting for the pictures (`ensureControlData`).
- 15/12/2026 · JBS Praxis with the Settings & Admin chat · `settings-admin.md` and its French, after an
  audit of the eight tabs (`doc/SETTINGS_ADMIN_AUDIT_2026-12-15.md`, 108 findings, 13 decisions). Fixed
  with it, each with a test: one look for TEST and LIVE (Appearance, Login Screen, App & PWA and the
  website), Theme Mode as the company default, staff emails in the company's look, numbers led by each
  company's Document Prefix so two companies never print the same one, a starting number set once
  before a series issues, a module switched off hidden everywhere with a Status column in the
  Catalogue, the website on its own grant (MOD-80) and rebuilt as one card per public page with a
  Section picker on a phone, and three Settings labels whose French was another screen's meaning
  (Lead, Copy, Company Default). The Control and Library chapters were read against these fixes and
  need no change: staff emails, a switched-off module and the website's picture grant are not on
  their screens.
- 15/12/2026 · JBS Praxis with the Master Data group 2 chat · `master-data-money.md` and its French
  (Treasury, Currencies, Tax), linking to `finance-law-rates.md` for amending and withdrawing a rate. Audit
  and tracker in `doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md` and its `.xlsx`, decisions D1 to D8 in it: a
  treasury account's page keeps Edit and Verify in view and the rest behind Account Actions, and deactivating
  the primary asks for its successor; Verify, Set as Primary, Deactivate and a change to the bank details
  wait in LIVE on a Treasury approval chain (the CEO by default); the base currency is locked once anything is
  posted; balances, statements and bank papers open to treasury editors and to readers of the journals, and
  everyone else only picks an account on a form; a jurisdiction with tax codes cannot be deactivated; Applies
  To and Base Rule are pick lists; the tax families read in English with their acronym kept; a category is
  set once on an account that has none, and a company's own categories can be edited and retired.
  `ensureMasterDataMoney` grounds the pictures: categories, signatories, papers and a month of entries in
  TEST, a week of exchange rates and a night's sync that worked, and one Verify waiting in LIVE.
- 15/12/2026 · JBS Praxis with the Master Data group 3 chat · `master-data-services.md` and its French
  (Service Types, Financial Dictionary, Expense Rates), merged in #872. Audit and tracker in
  `doc/MASTER_DATA_SERVICES_AUDIT_2026-12-15.md` and its `.xlsx`, 75 findings, decisions D1 to D7 in it: a rate
  saved again on its start day replaces it until it starts, a rate set for later can be withdrawn, and a
  started rate is never changed; costing stops reading a deactivated carrier's rates; the seeded dictionary
  names lose their dashes (seed 909996) and French is kept as typed; a billable line needs a Sale rule and the
  seeded own-cost lines are no longer billable, with Praxis AI proposing the Sale rule; Spend lists only the
  documents a reader may open; a first milestone chain can be applied to open files that had none; the rates
  import works and is reached from Expense Rates. `ensureMasterDataServices` grounds the rate grid: a replaced
  rate, a scheduled one and a second priced line. The Chapter column of `master-data.md` points at it.
- 15/12/2026 · JBS Praxis with the Library chat · the Library video, `lib1-library` (5:11, 9 chapters),
  its manifest and 14 moments in `library.md` and its French. Filming fixed two things a person sees: an
  upload now ends on a message naming what arrived, and **Delete for Good**'s confirmation names the
  document in its body, not a title cut off half way. Five Library pictures were retaken with them.
- 16/12/2026 · JBS Praxis with the Control video chat · Control filmed in two parts, following the
  chapter: `ctl1-people-and-access` (Les personnes et leurs accès, 8:06, 9 chapters: Users, Roles,
  Portal Access, a CEO's account) and `ctl2-decisions-and-the-record` (Les décisions et le registre,
  7:35, 10 chapters: Approvals, Approval Chains, Compliance Flags, Audit Log, AI Control), both
  manifests in `doc/manual/videos/` and 29 `video:` moments in `control.md` and `control.fr.md`. The
  access review is shown as a record that changes nobody's access (S-08 stays open); no client login
  is filmed, the client portal being off on a new company. Fixed while filming, each with a test: New
  User offered **Create User** again after an unsent invitation; Edit User showed the New User example
  as a username; an archived person read Suspended; a confirmation's question was cut off; the Audit
  Log search did not find a person by name, and Security Events printed keys ("role.changed", "Iam
  role"); Compliance Flags kept the flags of an archived, deleted or discarded party under a bare
  reference. The chapter now says Approvals lists the requests you may decide, every one for the CEO,
  and that **Start From** on a new role is the CEO's. Five pictures were retaken.
- 16/12/2026 · JBS Praxis with the Master Data group 3 chat · Group 3 filmed as Master Data part 4,
  **Vos services, coûts et tarifs** (`mds1-services-costs-rates`, 6:03, 7 chapters): Service Types and a
  service's page (Josiane), its milestone chain (Brice), its lines and money, the Financial Dictionary and its
  posting rules (Serge), and Expense Rates, where a CMA CGM rate is set for later and withdrawn again, with the
  dictionary and a line's rates on Serge's phone. Manifest in `doc/manual/videos/`, 13 `video:` moments in
  `master-data-services.md` and its French. Numbered part 4 of 4 so group 2's video sorts before it. Fixed while
  filming, each with a test: a service's **Realised Margin** counted the cost of files not yet billed (-305%),
  a #D line's header said "Disbursement" twice, and a rate cell broke a figure and a day over five lines; and
  in the ground, `ensureMasterDataMoney` marked a bank account verified without who verified it, which stopped
  the Master Data pictures on a copy with that check.
- 16/12/2026 · JBS Praxis with the Settings & Admin chat · the area's video, `set1-settings-admin`
  (Paramètres et administration, 7:46, 9 chapters), its manifest, and 13 `video:` moments in
  `settings-admin.md` and its French. Two defects met while filming were fixed with a test each: a
  homepage figure's Live Figure offered the metric's stored key instead of its name, and Document
  Templates' margin box had no name of its own. Four pictures
  were retaken.

- 16/12/2026 · JBS Praxis with the help-video-folders chat · Decisions 32 to 37: the videos in folders,
  in the app and in the console (§7.5). Worked out from the chapters' `video:` links, so the 18 videos
  already made sort themselves and nothing on LIVE changes; a video in each module it explains; Search
  Videos on both sides, with the access editor's forgiving match moved to `@praxis/shared`. Getting
  Started's Help Center section names the folders and the search; `gs-help` retaken (it counts every file
  of `client/src/features/help`, though it shows the panel).
- 22/12/2026 · JBS Praxis with the help-articles-folders chat · Decisions 38 to 40: the articles in the same
  folders as the videos, under two tabs; **Topics** for the articles that cover several modules, the first of
  them Updating Rates for a New Finance Law (`areas: hr, master` in place of `order: 90`, which had put it
  beside Getting Started); a long article one part at a time (§5.5). Asked because the page opened on a title
  over a spinner: the guide is now read before the API listens and kept in the browser for the visit. The top
  bar keeps an area lit on the pages inside it (Help Center on its Videos, Smart Comms on its Mail), and
  signing out forgets what that person's pages had loaded, on every screen. Pictures
  retaken with it: `gs-help`, `gs-find-your-way`, `ws-monitor`, `md-configure`, `hr-empower`, and
  `gs-help-center` is new. The scene of First Steps is brought in step for its next filming; until then the
  film on LIVE still says the videos are "further down" on the page (07:56).
- 23/12/2026 · JBS Praxis with the Empower video chat · People & HR filmed in four parts, one a chapter:
  `emp1-your-people` (7:01, 12 chapters),
  `emp2-hiring-and-training` (5:57, 11 chapters),
  `emp3-time-and-conduct` (6:20, 11 chapters),
  `emp4-pay-and-performance` (5:34, 11 chapters).
  Manifests in `doc/manual/videos/`, 68 `video:` moments in `hr-people.md`, `hr-hiring.md`, `hr-time.md`,
  `hr-pay.md` and their French. The steps to change somebody's manager now begin with **Manage**, as the screen does.
  On 24/12/2026 one shot of part 3 and four of part 4 were filmed again, on the screens and the access rules of #990.

- 26/12/2026 · JBS Praxis with the milestones chat · `operations-milestones.md` and its French, the first chapter of
  Operations. `master-data-services.md` rewritten where it taught publishing a version of the milestones: a service's
  stages are now changed directly. Its two links into `mds1-service-types` (01:18 to 01:59) are taken off, since that
  part of the film still shows the old editor; to be filmed again.

- 01/01/2027 · JBS Praxis with the chat that brings the guide up to date (HLP-08) · `scripts/guide/practice-copy.sh`:
  the pictures' copy in a cloud session, on the pictures' own day (§6.1). Without it the sample data stopped at
  "The books have no month for 04/11/2026" from the first day of the year.
- 01/01/2027 · JBS Praxis, same chat · No real company in a picture: the sample's borrowed names become invented ones
  for the pictures (`scripts/guide/names.js`, §6.1). The sample data and the films keep theirs (decision D4 of 15/12/2026).

## 16 · Why the guide is a gate

Moved here from the root `CLAUDE.md` on 16 Dec 2026, word for word, when that file became a one-screen checklist. The checklist keeps one line per rule and points here for the reasons.

### 16.1 The eighth rule: the Help Center follows the screens

**A screen a Help Center chapter covers does not change without its chapter.
Read `doc/HELP_CENTER.md` before touching the Help Center, a chapter in
`doc/manual/` or a help video.**

The Help Center is the product's own guide: chapters in `doc/manual/` with
pictures of the real screens, training videos whose every line is tied to the
screen it was spoken over, and a search (the Help panel, `/help`, ⌘K, Praxis AI)
that answers "how do I…" with the section AND the exact video moment. Each
reader receives only what they may open, filtered on the server down to the
step. Decisions of 07/12/2026 are in its §2 and are not re-opened in a build.

Enforced by `npm run check:guide` from the repo ROOT, in `npm run ci` and CI.
A picture is retaken with `npm run guide:shots` on a local filming copy. It fails a chapter whose route, section link,
grant, picture or video moment does not exist, a **bold** name not found in
`client/src`, a stale picture, a tenant's name or an em dash in the text, and a
PR that changes a covered screen without touching its chapter or retaking its
pictures. The one escape is `Help-unchanged: <reason>` in the PR body or a
commit message, for a change nothing a person sees moved.

- **Renaming a button renames it in the chapter.** The guide names every
  control exactly as the screen does, so a retitle (rule six) and its chapter
  move in the same PR.
- **The text never names a tenant.** Pictures and videos are taken in the
  Smart LS look on TEST data with the invented cast; the words say "your
  company". Nothing in `doc/manual/` is used outside the signed-in product.
- **English first, French beside it.** A chapter is written in English, and
  `<chapter>.fr.md` is the same chapter in French: French words, the names on
  the screen in **bold English** as the pictures show them, the French build's
  label in « » where it differs. The gate holds the two in step block by block,
  and an English chapter does not change without its French (`French-unchanged:
  <reason>` is the escape). How to write one: `doc/manual/README.md` §8.
- **An area's chapter is written in its own chat**, which audits the area,
  asks JBS Praxis four to eight questions, fixes what it found, then writes
  (`doc/HELP_CENTER.md` §13, start prompts in §12.4). `doc/manual/README.md`
  is how to write one.
