# Training videos

**Start here when asked for a training or introduction video** ("make the finance video", "make the
warehouse video"). Every video looks and sounds like the first one: the same
cards, the same caption bar, the same phone frame, the same voice at the same pace. This file is how
any session, in any chat, makes one, in order, and what has been learnt so far. Read all of it
before filming.

The tooling is `scripts/video/`. A video is one file in `scripts/video/scenes/<id>.js`: its script and
its choreography together. `tests/unit/video-tooling.test.js` pins the parts that can be tested on
paper (how a line is spoken, how a subtitle splits, the cast, that a scene is whole).

| Video | Scene | Status |
| --- | --- | --- |
| Introduction, part 1: Premiers pas (sign-in and the shell, desktop and phone, Getting Help) | `p1-first-steps.js` | Re-filmed 07/12/2026, its chapter 9 (Getting Help) again on 25/12/2026, 9:36, 11 chapters; manifest in `doc/manual/videos/`, for JBS Praxis to upload in Help Videos (§5) in place of the film of 07/12 |
| Introduction, part 2: Se connecter en toute sécurité (passkey, Quick PIN, lock screen, two-step) | `p2-secure-sign-in.js` | Re-filmed 07/12/2026, 5:46, 9 chapters; manifest in `doc/manual/videos/`, sent to JBS Praxis to upload in Help Videos (§5) |
| My Workspace, part 1: Votre journée et votre travail (Today, Tasks, Calendar, Analytics) | `ws1-your-day.js` | Filmed 08/12/2026, 9:14, 9 chapters; manifest in `doc/manual/videos/`, 30 moments in My Workspace's chapter; for JBS Praxis to upload in Help Videos (§5) |
| My Workspace, part 2: Vos RH, votre signature et vos notifications (My HR, My Signature, Notifications) | `ws2-your-hr.js` | Filmed 08/12/2026, 9:35, 10 chapters; manifest in `doc/manual/videos/`, 34 moments in My Workspace's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Smart Comms, part 1: Vos conversations et vos appels (Chat, groups, Calls and their summaries) | `sc1-chat-and-calls.js` | Filmed 09/12/2026; manifest in `doc/manual/videos/`, moments in Smart Comms' chapter; for JBS Praxis to upload in Help Videos (§5) |
| Smart Comms, part 2: Votre courrier, vos clients et votre messagerie (Mail, Client Inbox, Email Setup, My Signature) | `sc2-mail-and-setup.js` | Filmed 09/12/2026; manifest in `doc/manual/videos/`, moments in Smart Comms' chapter; for JBS Praxis to upload in Help Videos (§5) |
| Monitor, part 1: La Tour de contrôle (Control Tower: filters, map, Not on the Map, KPI band, Briefing, Meeting View, phone) | `mt1-control-tower.js` | Filmed 09/12/2026, 4:46, 10 chapters; manifest in `doc/manual/videos/`, moments in Control Tower's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Monitor, part 2: Signaler un problème (Report a Problem, the tickets, Praxis's answer, Rate the Fix, phone) | `mt2-support.js` | Filmed 09/12/2026, 4:08, 9 chapters; manifest in `doc/manual/videos/`, moments in Support & Feedback's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Master Data, part 1: Vos clients et vos fournisseurs (Configure and Master Data's sections, finding and adding a client, a client's page and its tabs, papers and scans, a draft activated, the Client Actions menu, a LIVE change and its approval chain, suppliers and their bank, an import) | `mdp1-clients-and-suppliers.js` | Filmed 15/12/2026, 11:31, 11 chapters; manifest in `doc/manual/videos/`, moments in Master Data's two chapters; for JBS Praxis to upload in Help Videos (§5) |
| Master Data, part 2: Vos sociétés (Corporate Entities: the header, figures and tabs, Edit Details and Change Status, a tax registration and its Filing Calendar, Letterhead and Banking & Treasury) | `mdp2-your-companies.js` | Filmed 15/12/2026, 4:47, 6 chapters; manifest in `doc/manual/videos/`, moments in Master Data's parties chapter; for JBS Praxis to upload in Help Videos (§5) |
| Library: La bibliothèque (Documents: the tiles and areas, search, opening a file, its versions and activity, Upload Documents, removing a supplier's old paper, the Activity view; Trash: Restore, Delete for Good, the nightly purge, an Accountant's Trash; phone) | `lib1-library.js` | Filmed 15/12/2026, 5:11, 9 chapters; manifest in `doc/manual/videos/`, 14 moments in the Library chapter; for JBS Praxis to upload in Help Videos (§5) |
| Control, part 1: Les personnes et leurs accès (Users and their filters, a new colleague and her invitation, Suspend, Remove and Archived, a person's access and Signing Authorities, the same on a phone, Roles, a new role and Copy access from, Portal Access and an auditor, a CEO's account) | `ctl1-people-and-access.js` | Filmed 16/12/2026, 8:06, 9 chapters; manifest in `doc/manual/videos/`, moments in Control's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Control, part 2: Les décisions et le registre (Overview, Approvals and a decision on a phone, Approval Chains, a step added and its history, Needs No Approval, Compliance Flags and a waiver, the Audit Log, its search and Security Events, an access review, AI Control and its budget) | `ctl2-decisions-and-the-record.js` | Filmed 16/12/2026, 7:35, 10 chapters; manifest in `doc/manual/videos/`, moments in Control's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Master Data, part 3: Trésorerie, devises et taxes (Treasury: the list, an account's page, signatories and papers, the New Account form, Verify and Account Actions, a Verify approved in LIVE; Currencies: the sync, a rate set by hand and released; Tax: the families and Add Tax Code; phone) | `mdm1-treasury-currencies-tax.js` | Filmed 16/12/2026, 6:10, 8 chapters; manifest in `doc/manual/videos/`, 14 moments in Master Data's money chapter; for JBS Praxis to upload in Help Videos (§5) |
| Master Data, part 4: Vos services, coûts et tarifs (Service Types and a service's page, its milestone chain, its lines and money; the Financial Dictionary, its codes and posting rules; Expense Rates, a rate set for later and withdrawn; the dictionary and a line's rates on a phone) | `mds1-services-costs-rates.js` | Filmed 16/12/2026, 6:03, 7 chapters; manifest in `doc/manual/videos/`, 13 moments in Master Data's services chapter; for JBS Praxis to upload in Help Videos (§5). Part 3 is group 2's, to come |
| Settings & Admin: Paramètres et administration (the eight tabs and who sees them, Appearance and Login Screen, App & PWA, Website Pages on desktop and phone, Document Numbering and a starting number, Document Templates, Calls, Module Catalogue) | `set1-settings-admin.js` | Filmed 16/12/2026, 7:46, 9 chapters; manifest in `doc/manual/videos/`, 13 moments in Settings & Admin's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Empower, part 1: Vos employés (Employees and its filters, a record tab by tab, New Employee, Documents and Request Documents, End Employment, Contracts, a draft completed, its signatures, the list on a phone, Organisation and Reporting Lines, Import) | `emp1-your-people.js` | Filmed 23/12/2026, 7:01, 12 chapters; manifest in `doc/manual/videos/`, 15 moments in the Your People chapter; for JBS Praxis to upload in Help Videos (§5) |
| Empower, part 2: Recruter et former (New Vacancy, the Board, a candidate's page, Schedule Interview, Hire, Talent Pool, Training & SOPs with a session marked on a phone, Who Is Current, Procedures, Onboarding and Succession Plans) | `emp2-hiring-and-training.js` | Filmed 23/12/2026, 5:57, 11 chapters; manifest in `doc/manual/videos/`, 17 moments in the Hiring and Training chapter; for JBS Praxis to upload in Help Videos (§5) |
| Empower, part 3: Temps et discipline (Attendance this morning, Clock-In Rules, the history and a day corrected, House Rules, a leave request and Leave Settings, the same on the Managing Director's phone, a query, its answer and the decision) | `emp3-time-and-conduct.js` | Filmed 23/12/2026, one shot again on 24/12/2026, 6:20, 11 chapters; manifest in `doc/manual/videos/`, 19 moments in the Time and Conduct chapter; for JBS Praxis to upload in Help Videos (§5) |
| Empower, part 4: Paie et évaluations (Payroll, its Rates, a month prepared, checked and submitted, the Pay List and Request Payment, a paid payslip corrected, Deductions with an approval on a phone, a round of appraisals, a review rated, a disagreement and a reward) | `emp4-pay-and-performance.js` | Filmed 23/12/2026, four shots again on 24/12/2026, 5:34, 11 chapters; manifest in `doc/manual/videos/`, 17 moments in the Pay and Performance chapter; for JBS Praxis to upload in Help Videos (§5) |
| My Notes: Mes notes (the notebook over any screen, a meeting's note, stars and boxes to tick, Speak with a man's voice dictating, Tidy Up, a line made into a task and seen by the colleague who does it, Send Note and the PDF, a note about a file, Remind Me and the bell, Starred Lines, search and Ask Praxis AI, the phone with no network, Recently Deleted) | `nt1-my-notes.js` | Filmed 25/12/2026, 10:50, 13 chapters; manifest in `doc/manual/videos/`, 19 moments in My Workspace's chapter; for JBS Praxis to upload in Help Videos (§5) |
| Help Center: Trouver de l'aide, for everyone (the small ⓘ, Help beside the screen and its ? key, Search Help and Ask, the Help Center's folders and an article, Videos and a moment opened at its second, Ctrl + K, Praxis AI, Report a Problem and its answer, the phone, which one to choose) | `hc1-getting-help.js` | Filmed 25/12/2026, 7:21, 11 chapters; manifest in `doc/manual/videos/`, 12 moments in Getting Started, Support & Feedback and Praxis AI; for JBS Praxis to upload in Help Videos (§5) |

---

## 1 · What a session needs

The repository and **Node 20** (`npm ci` in the root and in `client/`), **ffmpeg**, **Chromium**, a
**PostgreSQL 16 with pgvector** and **Redis** on the machine, and the narration's **Python 3.12**.

1. **Node 20.** `.nvmrc` names it. Where the image has another, `npm install node@20` into a scratch
   folder and put its `node_modules/.bin` first on `PATH`.
2. **PostgreSQL with pgvector, Redis, the French voice's phonemiser.** In a cloud session:
   ```bash
   apt-get install -y postgresql-16-pgvector espeak-ng
   pg_ctlcluster 16 main start
   su postgres -c "psql -c \"ALTER USER postgres PASSWORD 'changeme'\""
   redis-server --daemonize yes --save "" --appendonly no
   ```
   `espeak-ng` is what Kokoro uses to read French; without it the French voice fails.
3. **Python 3.12 for the voice** (spaCy, which Kokoro needs, does not build on 3.13). With no GPU,
   install torch's CPU build first: the default pulls several gigabytes of CUDA.
   ```bash
   uv venv -p 3.12 ~/.video-venv && . ~/.video-venv/bin/activate
   uv pip install torch --index-url https://download.pytorch.org/whl/cpu
   uv pip install -r scripts/video/requirements.txt
   ```
   Point `VIDEO_PYTHON` at `~/.video-venv/bin/python`.
   The requirements include spaCy's small English model, which the English voice reads through. Without
   it, the first line with a button name fails with `No virtual environment found`: misaki tries to
   install the model itself, with `uv pip install` outside the venv.
4. **Network.** Kokoro downloads its model from `huggingface.co` the first time. A cloud environment on
   limited network access refuses it (`CONNECT tunnel failed, response 403`): allow `huggingface.co`
   and `cdn-lfs.huggingface.co`, or use full access while narrating. Since December 2026 the files come from
   Hugging Face's Xet store as well: allow `us.aws.cdn.hf.co` (`HF_HUB_DISABLE_XET=1` does not avoid it).
5. **Chromium and Playwright.** Playwright is found on the module path, else in `client/node_modules`;
   Chromium is `PRAXIS_CHROMIUM`, else `CHROME_BIN`, else `/opt/pw-browsers/chromium`. Never
   Playwright's own download.

## 2 · The pattern

**The file.** 1920 × 1080, 30 fps, H.264; AAC mono 48 kHz at about 160 kb/s; loudness -16 LUFS.
MP4 tags: `title` "Praxis LS · <French title> / <English title> (Part N)", `artist` "JBS Praxis",
language `fra`. Chapters in the file, one per chapter of the script. Hard cuts, no fades. Beside the
MP4, two transcripts: `<file>.en.srt` and `<file>.fr.srt`, for a platform that wants a subtitle track.

**The frame.** The picture, 1920 × 960, above a caption bar, 1920 × 120. The bar carries the
**English subtitle** of the French line being spoken, centred; a long sentence shows in two halves
(split at `|`, else at the comma nearest its middle). On the left, "CHAPITRE 2 SUR 10" in the
tenant's orange, the chapter's French name in white bold and its English name under it, smaller.

**The cards.** The opening card wears the tenant's own brand (white-label software, so a video for
Smart LS is Smart LS's video): the login photograph under a navy veil, the logo on a white pill, an
eyebrow in the brand colour, the title in Plus Jakarta Sans at 128 px, a French subtitle, an English
line under it and a rule, "Conçu par **JBS Praxis**" at the foot. The closing card is the same with
"Merci" and the tenant's address, or, with `choices`, a list to photograph (`hc1-getting-help.js`). Narration starts on the opening card at once and ends on the closing.

**Desktop.** The app at 1536 × 768 CSS pixels, device scale 1.25, so it fills the picture exactly. A
drawn arrow glides to what is pressed. Real records, real clicks, nothing faked.

**Phone.** The app at 390 × 860 inside a dark phone body (outer 430 × 905, screen 394 × 869), on a
plain ground, with a label on the left: an eyebrow, a title (the person), a subtitle. No pointer: taps. **Every video has a short
phone segment** (about 40 seconds), showing what its chapter pictures on a phone; part 1 has Serge Ndzana's sign-in and
bottom bar, part 2 his sign-in with a code.

**The voice.** The narrator is French: Kokoro's `ff_siwis`, the only French voice Kokoro has (a
woman), at speed 0.95 (about 155 words a minute). **The screens of a video are in English on purpose** (Praxis
itself is in French for whoever chooses it, since #1065: never say that it "stays in English"), so
every name a viewer must find on the screen is spoken in English: anything between « and » in a line's
`fr` is read by the English voice (`bf_emma`), joined to the French with a breath, so a viewer hears
"Appuyez sur *Sign In*" with Sign In pronounced as the screen spells it. `SAID` in `make.js` says how
an English name is read (initials spelled, TEST read as a word, LIVE as the adjective). The words in
« » are shown in the French transcript with their guillemets and in the English subtitle in quotes.

**The main buttons are named in French too**, the first time each is pressed, as the French guide does: "«Speak»,
“Dicter” en français". The French name comes from `client/src/lib/i18n-dict.ts`, in curly quotes so that the French
voice reads it. Only the few buttons the video is about: naming every one twice would slow it down. Welcome says
that the screens are in English and that everything is in the same place in French.

**A second voice.** A line with `voice: { lang, name }` is said by a person in the scene, whole, in that voice:
somebody dictating. Brice's is Kokoro's `bm_george`; a voice file kept outside the project is found through
`VIDEO_VOICES=<its folder>` (`narrate.py`), and no voice file is ever committed. A shot with `microphone: true` has a microphone that hears that line, and `microphone: "ask"`
shows the browser's question first, drawn by `film.js`, because a headless browser has none.

**The script.** Present tense, plain words, one fact a sentence, about 20 words at most, "vous". It
follows a named person doing real work. Buttons, tabs and fields are named exactly as the screen reads
them: the screen sets many labels in capitals (SIGN IN) while the page holds them in sentence case, so
the hands match names in any case. It never explains how the system is built. Chapter 1 is Welcome: what
the video covers, the language rule, the cast. The last is Wrapping Up and says what the next video is.
**No em dash anywhere** (the owner's rule for everything a tenant reads, and a test pins it in scenes).
The models for Welcome and Wrapping Up are `scenes/p1-first-steps.js` and `scenes/p2-secure-sign-in.js`: copy their
shape and their tone (what the video covers, the language rule, who appears, that the people and data are fictional;
then what was seen and what the next video is).

## 3 · The cast

Every person on screen is invented (`scripts/video/cast.js`): no member of a tenant's real staff is the
subject of a demonstration, so a video can be shown to anyone. They live on the LIVE side of the
filming copy (a login needs an employee record) and, because the product copies every live employee into
TEST, they are in TEST too. Their addresses are on `.test`, which can never reach a real mailbox.
Add people in `cast.js`, never in a scene, so the next video meets the same colleagues.

| Key | Person | Post | Roles |
| --- | --- | --- | --- |
| `patrick` | Patrick Etoundi | Managing Director | CEO |
| `nadege` | Nadège Tchouameni | Operations Manager | MANAGEMENT, OPERATIONS |
| `brice` | Brice Mbarga | Import Operations Lead | OPERATIONS |
| `carine` | Carine Fokou | Export Operations Lead | OPERATIONS |
| `serge` | Serge Ndzana | Finance Manager | FINANCE |
| `lydie` | Lydie Abena | Accountant | ACCOUNTANT |

Nadège is the newest colleague (hired 02/11/2026): she is invited, not given a password, so a video can
show her accepting the invitation. Everyone else has the filming password (`VIDEO_PASSWORD`, default in
`ground.js`).

**Praxis AI's answers.** The filming copy has no AI provider, and a live model would answer differently at
every take. `scripts/video/ai-ground.js` asks Serge's questions through the real assistant in TEST with
only the model's choices scripted: the reads, the figures, the charts, the stored conversation and the
prepared change are the product's own, and each answer's words are built from the numbers the reads
returned. It stops if the TEST receivables no longer match the scenes. `npm run guide:shots` runs it before
the Praxis AI pictures.

**The video library on the filming copy.** A fresh copy has every manifest and no file, so Videos, Video Moments and
the player are empty. `help-video-ground.js` (`publishLibrary`) uploads the finished files through the product's own
checks and publishes them on the copy: `VIDEO_LIBRARY` names the folders they are in. A video whose files are missing,
or are of another length than this release's manifest, is left out and said. `help-ai.js` holds what the model says to
Help's **Ask** and to the question about late tasks.

## 4 · Filming

### 4.1 · A database to film on

Never a deployed site, never a real tenant: filming creates records and signs people in. `ground.js`
refuses anything but a development database on this machine. On a fresh copy, in this order:

```bash
cp .env.example .env && sed -i 's/^REDIS_PASSWORD=.*/REDIS_PASSWORD=/' .env
npm run db:migrate:platform
npm run db:provision -- --slug=smartls --name="Smart Logistics & Services Ltd" --plan=full
( cd client && npm run build )          # the server serves client/dist only if it exists WHEN IT STARTS
npm start &  npm run worker &            # start them after the build, never before
node scripts/video/make.js p1-first-steps prepare
```

`prepare` is the scene's own: it applies the tenant's branding, creates the company record and the cast,
loads the TEST sample data (`scripts/tenant/seed-sandbox.js`, once) and issues a fresh invitation.
Filming's Chromium sends `smartls.praxisls.com` to the local server (`film.js`, `browserFor`), so every
address on screen reads as the tenant's own, never localhost. To reach the app outside filming, send the
host: `curl -H "Host: smartls.praxisls.com" http://127.0.0.1:8080/`.

**The tenant's look is real.** `scripts/video/brand/<tenant>/` holds what the tenant publishes to anyone
who opens its sign-in page: `branding.json` (name, palette, fonts, radius, from its public
`GET /api/tenant/branding`), `logo.webp`, `favicon.png` and `login-background.webp` (from its `/media`
URLs). They are applied through the product's own branding service, as Settings · Appearance would. The
repo's `scripts/tenant/seed-branding.js` is NOT what the real tenant wears (it seeds Montserrat and Inter;
the real tenant is set in Plus Jakarta Sans and Public Sans): read the public endpoint again when a tenant
changes its look. A new tenant is a new folder and `VIDEO_TENANT=<slug>`.

**LIVE has no data, TEST does.** A tenant that has not gone live has an empty LIVE: the Control Tower
shows a "Getting started" list and "0 operations files in motion". Tour the screens in TEST (the shot's
`env: "sandbox"`), where the sample data gives every screen something to show.

### 4.2 · A scene

```js
module.exports = {
  id, file, meta: { title, artist },
  opening: { eyebrow, title, subtitle, english, left },   // the cards (§2)
  closing: { eyebrow, title, subtitle, english, left },
  async prepare({ log, out }) { /* branding, cast, sample data, a fresh invitation */ },
  chapters: [{ name: "Se connecter", en: "Signing in", shots: [
    { kind: "card", card: "opening", lines: [{ fr: "...", en: "..." }] },
    { kind: "desktop", as: "nadege", start: "/", env: "sandbox", setup, lines: [
      { fr: "Appuyez sur «Sign In».", en: "Press “Sign In”.", do: (s) => s.click("Sign In") },
    ] },
    { kind: "phone", start: "/login", label: { eyebrow, title, subtitle }, lines },
  ] }],
};
```

A shot can also carry `authenticator: true` (a built-in reader in the browser, and `s.touch()`, §6.13), `still: true`
(reduced motion, for a page whose photograph drifts), `env: "sandbox"` (starts in TEST), `setup(s)` (after the sign-in) and
`ground()` (BEFORE the sign-in: what the database must hold for the sign-in itself to work). `clock`, on a scene or on
one shot, is the day and hour the browser believes it is, for a sample written for one morning (§6.48).

A line is `{ fr, en, do?, before?, after?, hold?, speech? }`. `fr` is spoken (and is the French transcript),
`en` is the subtitle, `speech` overrides what the voice reads. A line's `do` starts as its narration
starts; the next line waits for both. `before` runs first and `after` once the line is said. A shot with
no `as` is filmed signed out, a sign-in or an invitation shown on camera; `as` signs the person in off
camera first. The hands (`s`): `click(name or Locator)` (a button, link, tab, menu item or option by its
exact name, in any case), `hover`, `type(label, text)`, `key("Control+K")`, `scroll(dy)`, `go(path)`,
`wait(seconds)`, `settle()`, `clearOffers()`, `touch()` and `s.page` for anything else. `helpers.js` has the
finders (`button`, `link`, `dialog`, `heading`), `soft` (glide there if it shows within a few seconds, so
a line that only points never costs a take), `tour` and `mailPage` (the invitation as the product wrote it).

### 4.3 · The commands

```bash
export PRAXIS_CHROMIUM=/opt/pw-browsers/chromium VIDEO_PYTHON=~/.video-venv/bin/python VIDEO_OUT=/tmp/video/<scene>
node scripts/video/make.js <scene> script      # read it: French and English, with a word count
node scripts/ai/sync-actions.js --tenant=<slug>    # a fresh copy only: without it Praxis AI cannot use what the code gained since
node scripts/video/make.js <scene> rehearse     # every move with no voice and no film, one picture a line: do it before the first filming
node scripts/video/make.js <scene> narrate     # cached by text: only changed lines are spoken again
node scripts/video/make.js <scene> film        # or --only=c03s01,c04s02 to refilm some shots
node scripts/video/make.js <scene> assemble    # the MP4, two .srt, two .vtt, the poster and the manifest
node scripts/video/make.js <scene> replace --chapter=9 --from=<folder>   # one chapter filmed again, put in the finished film
```

Shots are named `cCCsSS` (chapter, shot). **Look at every shot before assembling**: a contact sheet of the
MP4 (`ffmpeg -i x.mp4 -vf "fps=1/4,scale=480:270,tile=4x4" sheet%02d.jpg`) shows it in a few images. Check
the loudness (`-af ebur128`, about -16 LUFS) and the chapters (`ffprobe -show_chapters`).

**One old chapter, and the rest left as it is.** When the takes of a finished film are gone, correct the chapter in
its scene, narrate and film only its shots (`--only=c09s01,c09s02`), then `replace`: it cuts the finished MP4 at the
chapter's two ends, puts the new one between, and writes the two VTT files, the poster and the manifest again under
the same names and slug (`replace-chapter.js`). Every line before the chapter keeps its time to the hundredth, and
every line after it moves by the number the command prints: move the guide's `video:` moments by the same number.

## 5 · Delivering

The MP4 and its two `.srt` files go to the training-videos folder the owner names, shared as anyone with
the link can view, named `Praxis-LS-<NN>-<Topic>-FR-EN.mp4`. A chat upload is capped, and the Drive
connector a session holds takes files of 10 MB at most: a video of this length is about 40 MB, so it is
sent as a file in the chat and uploaded by a person. Add the link to the table at the top of this file.

**Into the Help Center** (`doc/HELP_CENTER.md` §7, built by Help Center PR 2). `assemble` also writes
`<file>.manifest.json` (every line in French and English, its time, its chapter and the route on screen),
`<file>.en.vtt`, `<file>.fr.vtt` and a poster `<file>.jpg` (the opening card at 1280 wide), and copies the
manifest to `doc/manual/videos/<scene id>.json`, which is committed in the scene's PR. The route of a line
is the one `film.js` saw on screen for most of it (`take.routes`, sampled with every frame), named as the
screen registry names it, with the tab on camera (`?tab=leave`), so nobody types routes. A scene says how the Help Center lists it with a `help`
block: `{ title: { fr, en }, series, part, parts, audience: "all" }` (`audience` only for a video every
signed-in person may watch; without it, the screens it films decide). `assemble` refuses a manifest that
fails its checks (`packages/shared/guide/manifest.js`): times in order, every line inside its chapter, no
em dash, no partner name.

The MP4, the two VTT files and the poster are then uploaded in the platform console's **Help Videos**
(Root Admin and Support), against that slug: drop the four files together, each goes up in pieces with its
percentage, and the server checks them (the MP4's length must match the manifest's within half a second).
Publish it there. That is what lets a person ask Praxis AI "how do I…" and be sent to the second that shows
it. Uploading a slug again replaces the video in place: same link, new files, and a published video stays
published. The server's image carries the manifests because `.dockerignore` keeps `doc/manual/videos/*.json`.

**Its folder follows its chapter.** The Help Center lists a video in the folder of each module whose
chapter links one of its moments (`doc/HELP_CENTER.md` §7.5): add the `video:` links to the area's chapter in
the same PR and the video lands in that module's folder, in the app and in the console's Help Videos, with
nothing to set at upload. A video no chapter links falls back to the area most of its lines are filmed on.

**No partner name in a scene.** A scene's lines become the manifest, which the Help Center searches and
prints, and `doc/HELP_CENTER.md` §6.3 keeps the partner's name out of every word of it (the look is theirs,
the words say "your company"). `tests/unit/video-tooling.test.js` refuses a line that names it.

## 6 · Pitfalls already met

1. **The server serves the app only if `client/dist` exists when it starts.** Started before the build, it
   answers `/` with a JSON 404. Build, then start (or restart) the API.
2. **No service worker while filming.** Its "Ready to work offline" toast is not what a person sees on a
   day-to-day visit; the context blocks it (`serviceWorkers: "block"`).
3. **Things open by themselves over a first screen**: the "Allow location for clocking in" card, the
   "Don't miss an approval" alerts nudge. `clearOffers()` answers **Not Now** and **Dismiss** off camera,
   as a person would before a demonstration; acknowledging or clocking in is theirs to do, never filming's.
4. **Labels are set in capitals by CSS.** The screen reads SIGN IN, the page holds "Sign in": match names
   exactly but case-insensitively, and say them as the screen spells them in the narration.
5. **The sign-in window opens from a hero.** A fresh browser lands on the home page; **Enter Workspace**
   opens the window. A browser the product knows greets its person ("Welcome back, Nadège") and offers Quick
   PIN: every shot opens a fresh browser, so the first-time page is what is filmed.
6. **An invitation link is single use and there is one live link at a time.** `ground.invite(key, out,
   { reset: true })` puts a colleague who already chose a password back to "invited" and issues a new link;
   a scene's invitation shot calls it in its `setup`, so a retake meets what a new colleague meets. The
   message is captured from the mail service, never sent (there is no mail server, and none is wanted).
7. **A password is checked, not signed in with.** `ground.ready()` compares the filming password with the
   hash and sets it if it differs; signing in to check would make a new device.
8. **Chromium's screencast ignores the device scale**: frames come at CSS size and the text is soft once
   scaled up. `film.js` takes full-resolution captures back to back instead (about 19 a second).
9. **Python 3.13 cannot build spaCy**: use 3.12. **French needs `espeak-ng`.**
10. **Kokoro has one French voice and no male one.** Piper has several (tom, gilles, upmc, siwis, mls); the
    owner chose Kokoro's woman for the first video, so every video keeps her.
11. **An unseeded TEST is as empty as LIVE.** `prepare` loads the sample data once; `seed-sandbox.js`
    needs the catalogue seeds, which provisioning runs.
12. **A probe that stalls.** A Playwright click on a name that matches nothing waits its full timeout: probes
    set `page.setDefaultTimeout(6000)`, and a probe that signs in as someone who has no password yet (an
    invited colleague) stays on the sign-in page and every later click times out.

13. **A passkey on camera.** Chromium's virtual authenticator answers at once, so the screen would flash "Waiting for
    your device" for no time. `film.js` holds each `navigator.credentials` call until `s.touch()` and then lets the
    reader answer, so the viewer sees the wait, then the finger (`automaticPresenceSimulation: false` does not help:
    enabling it later does not release a request already waiting). Chrome allows one built-in reader per browser, and
    the app asks the browser whether there is one when a page opens, so the reader is added before anything loads
    (`authenticator: true` on the shot). Password-manager autofill (conditional mediation) is not held.
14. **A reader changes the sign-in window.** It shows "Sign in with a passkey" under the button, so a finder for the
    last button named "Sign in" presses the wrong one: match the exact name. After a password sign-in on such a
    browser the window offers "One touch next time" before the app opens; `signIn` answers **Not now**. The button
    carries the device's own name, from the user agent: **Set up Windows Hello** on filming's Windows browser.
15. **The Quick PIN signs in on its fourth digit.** There is no button to press. Type three digits with one line and
    the fourth with the next, so the sign-in lands with the words that say so. The lock screen's PIN works the same.
16. **A code is checked against the current thirty-second step only.** One typed over several seconds can cross the
    change and be refused. `ground.freshCode(secret)` waits for a step with time left. The key under "No camera?" is
    the secret, so the video types a real code.
17. **A colleague with two-step on cannot be signed in off camera.** `setup` runs after the sign-in; a shot's `ground`
    runs before it (`resetSecurity`). Likewise the lock screen offers the PIN beside the passkey only if the account
    HAD one at sign-in, so a chapter that needs it gives it first.
18. **Chapters must not depend on each other.** Each starts from its own ground (`resetSecurity(emails, ["pin"])`,
    `setQuickPin`, `enableAuthenticator`), so `--only=c06s01` meets what a full run meets.
19. **Say a screen while it is on screen.** The lock screen's other buttons were narrated after the unlock, and the
    phone's "Lost your phone?" after the sign-in. Review every take on a timeline (a frame every few seconds), not on
    one frame per line: `ffmpeg` tiles are in §4.3.
20. **A card title is one line.** A long one ran off the picture ("Se connecter en toute sécur"); `style.titleSize`
    now shrinks it to fit.
21. **Parts filmed on one copy share its people.** Part 2 leaves Serge with two-step verification and Nadège with a
    passkey and a Quick PIN, and part 1 then could not sign Serge in off camera. Part 1's `prepare` calls
    `resetSecurity` for both, so it shows a first day whichever part was filmed last.
22. **Some screens scroll inside the shell, not the window.** `window.scrollBy` moved nothing on the Help Center; use
    `el.scrollIntoView()`, which finds whichever container holds the element.
23. **A smooth `scrollIntoView` can stop short, and the nearest container is not always enough.** On Today the
    "Cash to Account For" card stayed below the picture, and a task panel that scrolls inside the shell left its
    "Ping everyone on this task" button centred in the panel but under the window's edge, so the click landed off
    screen. `helpers.bring(s, loc, block)` glides every scrolling container from the innermost outward until the
    element is inside the window, and always lands.
24. **Never take a `page.screenshot()` while the camera runs.** A rehearsal that screenshot after each line raced the
    camera's capture and flipped the window between 1536 and 1920 wide, which moved the scroll and made shots look
    broken that were not. Read the camera's own latest frame (`<out>/shots/<shot>/NNNNN.jpg`) instead.
25. **Seed relative to the filming day.** My Workspace's week was written for 01/12/2026 and a week later every task
    was overdue and the Day was empty. `ensureWorkspaceData(log, { day })` moves every date (`shiftDay`), and the scene
    passes today. A month of finished work is what makes Analytics look like a working desk; Brice's was given to him by
    Nadège and what it notified is read and dated in the past, so his Recent Activity and his bell are this week's.
26. **A name matches by substring.** `getByRole("combobox", { name: "On" })` also found "Operations File", and
    "New step" found "New step deadline": pass `exact: true` for any short name. A popover drawn over the page can
    hold the same link as the page under it (the bell over Today's Unread Alerts): `.last()` is the popover's.
27. **On a phone, move between screens as a person does.** `s.go()` reloads the page, which stalls the phone's camera
    for seconds; the route it records arrives late, and the Help Center then ties the line to the screen before.
    Tap the section tab, a link or a button instead.
28. **On a phone, a workspace's sections are tabs.** On a desktop My Workspace's sections are links; on a phone
    the same names are `tab`s, so a scene that asks for a link finds nothing. `ws2-your-hr.js` has `area()`, a link
    or a tab by exact name. A strip of tabs too wide for the phone scrolls inside its `.scroll-strip`, not the
    `navigation` around it.
29. **A file picker opens from its label.** `<FilePicker>`'s inline trigger is a `<label>` around the hidden input:
    press it inside `page.waitForEvent("filechooser")` and answer with `setFiles`. A button beside it opened nothing
    on the phone.
30. **Signature marks live in LIVE, signatures in TEST.** `signature_mark` (your signature and name stamp) is identity
    and sits in the tenant's live schema; `document_signature` and `signing_window` follow the mode. The sandbox
    holds an empty `signature_mark` of its own, so a reset through the sandbox client deletes nothing and the next
    take opens on last take's signature.
31. **Confirming it's you, without a passkey.** Headless Chromium has no platform authenticator, so **Confirm It's
    You** offers **Sign with your phone**; the scene presses **Use My Password**. A signature then opens a five-minute
    signing window in which the next signature asks nothing, so order the takes with that in mind. A change on My
    Signature asks every time.
32. **A take that writes is undone before the next.** Answering a query, acknowledging a review, a leave request,
    an advance, a signature, read notifications and saved preferences all stay. `resetMyHrTakes` puts them back,
    from the ground hook of the first shot that changes them, so a single shot can be filmed again on its own.
33. **A filming tenant older than a seed's defaults.** Seed `909993` gives a new company's Sales the right to add and
    change clients and Finance to add suppliers, but runs only on a tenant nobody has signed in to yet. The filming
    copy was older, so Arlette saw clients and no **New Client**. `ground.ensureMasterDataParties` now applies those
    same statements to the copy (`newCompanyPartyGrants`, decided by JBS Praxis on 15/12/2026, rather than
    re-provisioning). When a cast member lacks a module, read the seeds' guards before blaming the role.
34. **Verifying a paper is the approver's.** **Verify** on a paper's row asks the register's `approve` grant
    (`_shared/nested.js`), which no default role holds but the CEO, who passes every check. Film it as Patrick, in a
    second shot with no `ground`, so it carries on from the shot that added the papers. Film the two together.
35. **An ampersand in a drawn picture.** `sharp` reads an SVG as XML: "Mbanga Fruits & Légumes" in a made-up scan
    stops it with "xmlParseEntityRef". Write `&amp;`.
36. **`MSYS_NO_PATHCONV=1` reaches further than the route.** Git Bash needs it so `/master/clients` is not turned into
    a Windows path, but exported, it also stops `/c/Users/...` being converted for the next `node` command, which
    then cannot find its script. Set it on the `make.js` call only.
37. **A sign-in's refresh cut off by the first page.** The shell refreshes its session as soon as it has signed in.
    When the shot's first `page.goto` lands while that refresh is in the air, the browser drops the answer, the next
    page retries with the token the server has already rotated, and the server reads that as a stolen token and
    closes the session: the take films the sign-in page. `signIn` now waits until no `/api/` request has been in
    flight for a moment (`film.quietApi`). `waitForLoadState("networkidle")` is no help: it returns at once once
    it has been reached.
38. **The tenant's host has more than one port.** The page talks to the server on 8080, but its live socket is
    upgraded to `wss://` on 443, because the filming browser treats the tenant's origin as secure. A host rule that
    maps only 8080 sends the socket to the real address, and in a cloud session through the proxy, which reaches the
    deployed tenant: it refuses the copy's token, the shell refreshes again and again, and the session is closed for
    reuse. `browser.localArgs` maps every port of the tenant's host to this machine and keeps it off the proxy;
    `film.js` and `scripts/guide/shoot.js` both launch with it.
39. **A filming copy has no mail server.** Every invitation sent on camera (**Create User**, **Send Invitation**,
    **Add Auditor**) then fails, and the screen shows the failure instead of the step. Start
    `node scripts/video/mail-sink.js` and point the copy's `.env` at it (`SMTP_HOST=127.0.0.1`, `SMTP_PORT=2525`,
    `SMTP_USER` and `SMTP_PASS` empty), then restart the API: it accepts every message and writes it to a folder,
    and nothing leaves the machine. It listens on 587 too, which a tenant's own mail settings can still name.
40. **The Approvals queue lists what its reader may decide** (decision W12). The administrator's is empty while a
    request waits for the CEO, and so is her **Approvals Waiting** on Overview. Film the queue as the CEO.
41. **A Control take writes in LIVE.** People, roles, access and chains are LIVE (mirrored to TEST), so
    `resetControlTakes` puts back every one of them before each shot: the new colleague, the role, the auditor,
    Nadège's extra access and authority, the payroll chain from the version before the take's, the review's
    decisions, the AI budget and the flags' waivers. The Audit Log keeps every take's lines, as it must: film
    part 1 before part 2, whose search finds what part 1 changed.
42. **A figure that opens a sheet on a phone.** On a phone, a dictionary line's **Rates** figure opens a sheet of its
    rates (**In force**, **Scheduled**) rather than going to Expense Rates as on the desktop. Film what the phone does;
    the take waited fifteen seconds for **Sea Carriers** on a screen that was never opened.
43. **One chat's ground can stop another's pictures.** `guide:shots` runs every area's ground first, so a check a
    filming copy has and another chat's copy did not stops the lot: `ensureMasterDataMoney` set a bank account
    verified with no `verified_by`, refused by `chk_treasury_verified_stamped`. Fix it in place and pin it.
44. **A take that withdraws needs something to withdraw.** The Withdraw shot is given its rate by its own ground
    (`resetMasterDataServicesTakes(log, { later })`) rather than relying on the shot before it, so it can be filmed
    again alone.
45. **A chip can share an account's name.** Treasury's category chip "MTN Mobile Money (1)" starts with the same words as
    the wallet's row, and comes first, so a name that matches from the start opened the chip and the shot waited for
    a **Verify** that never came. Match what only the row carries: its Verified or Unverified pill.
46. **A save can put the page back at its top.** Currencies reloads the currency after **Save Rate** and **Follow the
    Feed Again**, so what the next line points at (**Manual Rate Stands**) is off screen. `bring` it back after the
    save, not before.
47. **A take outlives the shot.** A rate the video set and released stays in the history, dated the day of filming,
    and a picture retaken afterwards showed it on a page whose clock is the 1st. The pictures' ground takes away what
    the video's takes leave (`ensureMasterDataMoney` clears manual rates and the feed after 01/12/2026), and the
    video's reset (`resetMasterDataMoneyTakes`) puts them back for its own day.
48. **A sample written for one morning.** People & HR's records stand on 1 December 2026 (a shift still open, a request
    asked the day before), so its scenes set `clock`: the browser's clock opens there and runs (`film.js`, `clockFrom`).
    A shot may name another day: Discipline's cases are dated 21 to 23 December. Only the browser moves. The server
    keeps its own day, so a figure it works out ("38 days", a last working day it suggests) is the filming day's.
    Approving a clock-in makes the server call that morning over ("Nobody was absent"), which the day itself never
    says: `empower.js`, `morningGoesOn`, keeps the answer the page opened with.
49. **Undoing a take table by table does not scale.** The People & HR videos press Approve, Hire and Accept in thirty
    tables. `takes.js` copies the sample once (`keepRecords`, about five seconds) into a schema of the filming database
    and `putRecordsBack` puts back what a take changed before every shot (about a second), so each shot is filmed alone.
    Not the audit ledger nor the event log, which may only be added to. When the videos are done, put the records back
    a last time and call `forgetRecords()`.
50. **A time field follows Windows, not the browser.** `<input type="time">` reads "09:00 AM" on a PC set to US
    formats, and neither `--lang` nor the page's locale changes it.
51. **Help covers the right of the screen.** At the width of a laptop its panel is over a button at the top right
    (**Request Leave** on My HR). Close it with its cross before the click, as a reader would, and say so.
52. **The pointer picks a line in ⌘K.** Pointing at a result selects it, so `Enter` then opens that one and not the
    first. Leave the pointer on the box while the keyboard is what the voice talks about.
53. **The guide's pictures from a worktree.** The server refuses a file whose path holds a folder starting with a dot,
    so a copy run from `.claude/worktrees/` shows the articles without their pictures. Look at one article's picture
    before the first take.

## 7 · Bugs found while filming

Each is fixed on the video's branch, in the screen's own code, and listed here.

| Date | Screen | What filming showed | Fix |
| --- | --- | --- | --- |
| 15/11/2026 | Set Password (the emailed invitation and reset link) | The page stated the password policy in a sentence ("a mix of cases, a number and a symbol") but its list ticked only the length and "Passwords match", the button gated on the length alone, and each tick sat on its own line above its words | Fixed the same day: the page uses the shared policy (`lib/password-policy.ts`, as the admin forms do), each rule is one flex line, the button waits for every rule; `reset-password-page.test.tsx` |
| 15/11/2026 | Set Password, Password Updated | The page opened on a flat grey screen: the tenant's login photograph is only painted by the home page, and this page opens from a link, often on a browser that has never seen the tenant | Fixed the same day: the scrim wears the tenant's login photograph (`--login-photo`, `index.css`); plain when the tenant has none or the read fails |
| 15/11/2026 | Home page, TEST banner, Reset Your Password | Em dashes in copy a tenant reads: the sign-in sentence ("end to end — from the floor"), the TEST banner ("TEST MODE — you're viewing sandbox data"), English and French, and the reset confirmation ("30 minutes — check your spam folder") | Fixed the same day: a comma, a colon and a full stop (`i18n-dict.ts`, `landing-page.tsx`, `sign-in-panel.tsx`). About 1,100 others remain in the dash baseline (`npm run check:dashes`) |
| 15/11/2026 | The invitation email and the password-reset email | A new colleague's first message from the product carried em dashes ("Choose a password to activate it — this link expires…", "Not expecting this? Tell your administrator — the account cannot…"), in the HTML and in the plain-text part, as did the reset email | Fixed the same day: full stops (`app_user.service.js`) |
| 15/11/2026 | `scripts/tenant/seed-sandbox.sql` | The TEST seed stopped with "financial dictionary not present": it looked up `#R002` (Documentation Fee), which the catalogue no longer has | Fixed the same day: the item is `#D028` |
| 15/11/2026 | My Security (the account menu's "My security") | A finance officer or an operations lead was shown "Security & Access is not part of your access" on the one page that is theirs, where every employee sets a passkey, a Quick PIN and the authenticator: the page is gated by the hub's module | Fixed the same day: `OWN_ACCOUNT` in `route-access.ts` opens it to anyone signed in, the hub and the other Security screens stay gated; `route-access.test.ts` |
| 15/11/2026 | My Security, the passkey card | A code comment printed under the card's heading: `/* @prose:keep ... */` sat between two elements outside braces, so React drew it as text | Fixed the same day: braces; `src/test/no-printed-comments.test.ts` keeps a bare comment between two elements from reaching a screen |
| 15/11/2026 | The activity feed (Control Tower, My Workspace) | "You did registered on a passkey just now": the last segment of the action is not a verb the humaniser knows, so it fell to its generic sentence; the same for a Quick PIN being set, changed or turned off | Fixed the same day: sentences for the passkey and Quick PIN events (`audit-humanize.ts`, marked sensitive); `audit-humanize.test.ts` |
| 15/11/2026 | My Security, after setting a passkey | "Done. your fingerprint now signs you in on this device." began in lower case when the device is named by what it reads ("your fingerprint", "your passkey") | Fixed the same day: the first letter is capitalised |
| 15/11/2026 | The passkey offer, the lock screen, the weak-PIN messages | Em dashes in what a tenant reads: "one touch — no password, no PIN", "Your work is safe behind the lock — nothing ...", "A PIN can't be a straight run ... — pick something less guessable", and two passkey messages | Fixed the same day: full stops, commas and a colon (`sign-in-panel.tsx`, `lock-screen.tsx`, `packages/shared/rules/quick-pin.js`) |
| 07/12/2026 | `scripts/video/make.js` (assembly) | A phone shot without a `label` (the ground's eyebrow and name) failed only at the end of `assemble`, after every shot before it had been encoded | Fixed the same day: `planOf` refuses it before anything is narrated or filmed; `video-tooling.test.js` |
| 07/12/2026 | `scripts/video/film.js`, `manifest.js` | The invitation email, drawn on `about:blank`, was recorded as the route "blank", and the manifest check refused the whole of part 1 | Fixed the same day: a page that is not http(s) records no route, and `routeFor` reads any path not starting with `/` as no screen; `video-tooling.test.js` |
| 08/12/2026 | Every bar chart, the notification bell, a printed document's language buttons, the organigramme, My HR, Discipline, Currencies, Financial Dictionary spend | Hovering a bar painted a solid black block over the chart, the grid lines were never drawn, a Normal notification's unread dot was missing, and the selected language of a document was white text on nothing: `rgb(var(--primary))` and its kind wrap a token that is already a complete colour, which is not a colour, so the browser drops it (an SVG fill then paints black) | Fixed the same day: `var(--x)`, or `color-mix()` for an alpha, at all 16 sites (`chart.tsx` and the others); `src/test/colour-tokens.test.ts` fails any `rgb(var(--x))` whose token is a complete colour |
| 08/12/2026 | My Workspace, a task's Child Tasks | A task whose only child the reader may not open said "No child tasks yet." under a count of one, then "1 more, counted above but not yours to view" | Fixed the same day: no empty state when children are hidden, and the line reads "1 child task, counted above but not yours to view." (`task-panel.tsx`); `task-panel.test.tsx` |
| 08/12/2026 | Every long page on a phone | The **Quick actions** button floats 6rem above the bottom and the end of a page cleared only the bottom nav, so the last 56px of a page could not be scrolled out from under the button: Analytics' **Next** was half covered with the scroll at its end | Fixed the same day: the end of the page clears the button (`pb-[10.5rem]` and its spacer, `app-shell.tsx`); `src/test/layout-clearance.test.ts` ties the clearance to the button's position and size |
| 08/12/2026 | `scripts/video/ground.js` | My Workspace's TEST week was dated around 01/12/2026: filmed a week later, every task was overdue, the Day was empty and Analytics had nothing finished | Fixed the same day: `ensureWorkspaceData(log, { day })` moves every date, and seeds a month of finished work whose notifications are read and dated in the past; `video-tooling.test.js` |
| 08/12/2026 | `scripts/video/scenes` (scrolling) | A smooth `scrollIntoView` left its target below the picture, or centred in a panel that itself ran past the window | Fixed the same day: `helpers.bring` (§6.23) |
| 08/12/2026 | Appraisal, rating a line (HR's scoring of a review) | Saving a manager's rating failed with "column updated_at does not exist": `rateLine` set a column the `appraisal` table does not have, so no review could be scored and released | Fixed the same day: the column is gone from the statement (`appraisal.review.js`); `appraisal-round.test.js` checks every column it sets against the migrated catalogue |
| 08/12/2026 | My HR, Reviews (the employee's review card and HR's review) | Figures printed at the database's scale: "Target 98.0000", "30.00%", ratings of "4.00" and an overall "3.8500" | Fixed the same day: `num()` from `lib/format.ts` on the target, the weight, every rating and the score (`appraisal-review.tsx`); `appraisal-review.test.tsx` |
| 08/12/2026 | My HR, Request Leave | Dates over a request already made were refused with "This overlaps leave already booked for that person", written for HR, to the person in question; the dated sentence the chapter promises ("Overlaps leave already requested from 21/12/2026 to 24/12/2026.") came per field and was never shown | Fixed the same day: a refusal about a date shows under that date and clears when the date changes (`my-hr.tsx`); `my-hr.test.tsx` |
| 08/12/2026 | Notifications, the bell, Today's alerts | "A task you follow moved" read "File the November customs declarations: TO_DO → DONE", the stored codes | Fixed the same day: the board's words, "To Do → Done" (`tasks.service.js`); `workspace-task-moved-notice.test.js` |
| 08/12/2026 | `scripts/video/ground.js` | My HR, Leave read "27.5 earned, 0 taken" beside Brice's 5-day August leave on a copy grounded before that leave was booked: `ensureMyHrData` stops once he has HR records, and the ledger row came after the stop | Fixed the same day: the taken-leave row is booked, idempotently, before the stop; `video-tooling.test.js` pins the order |
| 08/12/2026 | `scripts/video/ground.js` | Issuing a contract from the ground wrote a year of NaN: its clients read a `date` column as a JavaScript date, where the server's pools keep "2021-06-14" | Fixed the same day: the ground loads `pg-date-types` as the server does |
| 08/12/2026 | `scripts/video/ground.js` | Brice's Attendance said "of 6 expected" for a week of five and an empty On Site column: the seed wrote days without his work week, without punches, and without the link from a day to its punch the reconciler leaves | Fixed the same day: `ensureMyHrData` gives him a Monday to Friday week, punches at a work site, and links each day to its punch |
| 07/12/2026 | `scripts/video/requirements.txt` | The English voice stopped with "No virtual environment found": misaki downloads spaCy's English model on first use with `uv pip install` outside the venv | Fixed the same day: the model is pinned in the requirements |
| 10/12/2026 | `scripts/video/ground.js` | The Monitor row in a retaken picture had no **Praxis AI**: a freshly provisioned copy has the company's assistant switch off, and the shell withdraws Praxis AI while it is off | Fixed the same day: `applyBranding` switches the assistant on through the platform's own feature override (`switchOnAssistant`); `video-tooling.test.js` |
| 09/12/2026 | Smart Comms, a posted call summary | The summary showed twice: in its card, then again as plain text under the card, because the message also carries it as its body for the chat list, search and notifications | Fixed the same day: the bubble draws the body only when there is no card to show it (`message-bubble.tsx`); `call-summary-bubble.test.tsx` |
| 09/12/2026 | `scripts/video/ground.js` | The shared mailbox operations@ read "Nothing here" to its own members: the ground wrote its conversation with the column default, PRIVATE, where the product writes a team mailbox's mail as TEAM | Fixed the same day: the ground sets TEAM on a shared mailbox's sample threads, as `triage/visibility.initialFor` does |
| 09/12/2026 | `scripts/video/ground.js` | A second take began where the first ended: a reply, a reaction, a summary already sent, a new conversation and a draft were still there | Fixed the same day: `resetCommsTakes` puts every Smart Comms sample back before a shot |
| 09/12/2026 | Praxis AI, a change to confirm | Praxis prepared a purchase request for the Finance Manager, whose role cannot raise one; he checked every field, pressed **Confirm**, and was refused with `You do not have permission to run "create_purchase_request" (requires MOD-62 create).` | Fixed the same day: a change is prepared only when the role allows it, and the model is told to say so (`orchestrator.service.js`, `action-authz.js` `allows`); the refusal reads "Your role does not allow this. Ask your administrator if you need it."; `ai-write-permission.test.js` |
| 09/12/2026 | Praxis AI, a change to confirm | A due date showed as "2026-12-11T10:00" in a plain box, and an empty yes-or-no choice as an em dash: the server marked the field a date-time, and the card had never learned to draw one | Fixed the same day: `DateField` and `DateTimeField`, day first, in the card (`action-form.tsx`); `action-form.test.tsx` |
| 09/12/2026 | Search, ⌘K | A whole question typed into search put **Ask Praxis AI about** it under every page, tab and help section that shared a word with it, at the bottom of the list | Fixed the same day: a question puts it first, so `Enter` asks Praxis (`command-palette.tsx`); `command-palette.test.tsx` |
| 09/12/2026 | Praxis AI panel, on a phone | The panel opened with a **New Conversation** tooltip over its header, there until the first tap: the question box is left unfocused on a phone so as not to raise the keyboard, and the dialog then focused its first button | Fixed the same day: on a phone the panel itself takes focus (`praxis-drawer.tsx`); `praxis-drawer.test.tsx` |
| 09/12/2026 | Praxis AI, confirm card | A task's **Due At** showed `2026-12-11T10:00` in a plain box and **Priority** read `HIGH`: the task validator spells its date as a pattern, which the card did not read as a date, and choices showed their stored code | Fixed the same day: a date pattern draws a date field, a choice reads in words (`action-fields.js`); `ai-action-fields-dates.test.js` |
| 09/12/2026 | Praxis AI page, answer panel | Picking the conversation the page had reopened by itself greyed out the panel's **Table** and **Sources** for good, and the panel's Table never counted the answer's own Table page, so it said "No tables in this answer" beside one | Fixed the same day (`workspace.tsx`, `answer-pages.tsx`); `workspace-pane.test.tsx`, `answer-pages.test.tsx` |
| 09/12/2026 | The notification bell, Support & Feedback | Praxis's answer to a ticket ("Praxis replied to your ticket", "Praxis is working on your ticket") was written to the raiser's notifications but never shown: the bell hides a row about a module its reader cannot open, and it read the grants without the list of modules open to everyone, where #813 had put Support & Feedback. Only the CEO saw answers | Fixed the same day: `OPEN_TO_EVERYONE` lives beside `visibleModuleKeys` in `permission.repo.js` and the bell's gate holds it (`notification.access.js`); `tests/unit/notification-access.test.js` |
| 09/12/2026 | `scripts/video/scenes` | Fields drawn by `Field` carry no `<label for>`, so `getByLabel` waited for ever; the dropzone's "Choose a file" is not a label around the input | Fixed the same day: the Monitor scenes find a field by its role and name, and press the dropzone's own words |
| 15/12/2026 | Edit Client and Edit Supplier, on a record with no legal name stored | **Legal Name** opened on the display name, and the save compared against that same borrowed value, so the name was never sent: Activate kept saying "Legal name not set" however often the operator saved | Fixed the same day: the "before" of an edit is the stored legal name (`clients.tsx`, `suppliers.tsx`); `client-edit-clear.test.tsx`, `supplier-form.test.tsx` |
| 15/12/2026 | A client's or supplier's page | Activate's refusal ("Missing Business Licence / RCCM … Legal name not set.") stayed printed above the page while the operator fixed each item, and still named them after the name was saved and the papers added: only the next button pressed in the panel cleared it | Fixed the same day: a refusal goes when the record is read again (`party-360.tsx`); `party-360.stale-refusal.test.tsx` |
| 15/12/2026 | **Corporate Entity** picker (New Client, a nested entity's parent) | Each company read its code and name joined by an em dash, in copy a tenant reads | Fixed the same day: "SBX · Smart Logistics Sandbox SARL", as the entity list writes it (`entity-picker.tsx`); `entity-picker.test.tsx`, `corporate-entities.pickers.test.tsx` |
| 15/12/2026 | New Corporate Entity, Edit Corporate Entity | The form's button read **Create entity** and **Save changes**, where every other form of the area says **Create Client** and **Save Changes** | Fixed the same day: **Create Entity**, **Save Changes** (`corporate-entities.tsx`), and the chapter's step; `corporate-entities.pickers.test.tsx` |
| 15/12/2026 | `scripts/video/ground.js` | Arlette (Sales) could not add a client on the filming copy: the copy predates seed `909993`'s new-company defaults (§6.33) | Fixed the same day: `newCompanyPartyGrants` applies the seed's statements to both schemas from `ensureMasterDataParties`; `video-tooling.test.js` |
| 15/12/2026 | Library, **Upload Documents** | When every file was in, the window closed at once and nothing said so: the progress ending in *Upload complete* was never seen, and the operator had to find the file in the list to know it had arrived | Fixed the same day: a message says what arrived, "Customs Brokerage Agreement 2027 is in the Library." or "3 documents are in the Library." (`arrivedMessage`, `document-upload.tsx`), and the chapter's step; `library-audit.test.tsx` |
| 15/12/2026 | Library, Trash, **Delete for Good** | The confirmation's title carried the document's whole name and was cut off in the middle of it | Fixed the same day: "Delete this document for good?", with the name in the body (`trash.tsx`); `trash.test.tsx` |
| 15/12/2026 | `scripts/video/browser.js` | A take signed out half way: the live socket left on port 443, which the host rule did not map, went through the cloud's proxy to the deployed tenant and set off a run of refreshes (§6.38) | Fixed the same day: `localArgs`, used by `film.js` and `shoot.js`; `video-tooling.test.js` |
| 15/12/2026 | `scripts/video/film.js` | Lydie's Trash filmed the sign-in page: the shot's first page cut off the sign-in's own refresh, and the retry was read as a reused token (§6.37) | Fixed the same day: `signIn` waits for the API to be quiet (`quietApi`); `video-tooling.test.js` |
| 15/12/2026 | `scripts/video/ground.js` | **Activity**'s **Downloaded** listed Brice's download of the port tariff twice: `ensureLibraryData` wrote it on version 1, then again on version 2 once a new version was added | Fixed the same day: once, on the newest version; `video-tooling.test.js` |
| 16/12/2026 | Control, Users, New User | When the account was created but the invitation could not be sent, the window stayed open on **Create User**: pressing it again tried to create the same person a second time. The message also named a "Resend invitation" that is not on the row | Fixed the same day: the window offers only **Close** once the account exists, and the message names **Send Invitation**, in the row's menu (`users.tsx`, `app_user.service.js`); `users.invite-unsent.test.tsx` |
| 16/12/2026 | Control, Users, Edit User | **Username** showed "andoumbe", the New User example, under someone else's name when they had none | Fixed the same day: the example is the new user's only (`users.tsx`); `users.invite-unsent.test.tsx` |
| 16/12/2026 | Control, Users, Archived | A former colleague's **Status** read **Suspended** on the Archived list | Fixed the same day: an archived person reads **Archived** (`users.tsx`); `users.test.tsx` |
| 16/12/2026 | Every confirmation window | The question was cut off like a form's title: "Replace this role's access with a cop…", "Corporate entity change approval needs …" | Fixed the same day: a confirmation's title wraps (`Dialog` `wrapTitle`, set by `ConfirmDialog`); `use-confirm.test.tsx` |
| 16/12/2026 | Control, Audit Log, the search | Searching "Nadège" found nothing, though the log showed her name beside three changes to her access: the search read the stored references and a name snapshot most writers leave empty, while the names on screen were looked up afterwards | Fixed the same day: the search also matches the person who acted and the record by name (`entity-label.js` `refsNamed`, `audit_ledger.repo.js`); `audit-log-list.test.js` |
| 16/12/2026 | Control, Audit Log, Security Events | The Event column read "role.changed" and the Record column "Iam role" and "User capability" | Fixed the same day: the event in the Log's words and the record by its name, a person's access named after the person (`audit.tsx`, `audit_ledger.controller.js`, `audit-humanize.ts`); `audit.test.tsx` |
| 16/12/2026 | Control, Compliance Flags | Cards titled "client:45666b96-…" with nothing to open: Run Checks rechecks only the clients and suppliers on the books, so the flags of one archived or deleted were never closed | Fixed the same day: the run closes them (`compliance_flag.repo.js` `closeGoneParties`); `compliance-gone-parties.test.js`, `compliance-staff-flags.test.js` |
| 16/12/2026 | `scripts/video/ground.js` | The checks ran before Master Data's reset deleted its takes' clients, so their flags were left behind | Fixed the same day: `ensureControlVideoData` resets the takes, then runs the checks |
| 16/12/2026 | Master Data, **Discard Draft** (a client or a supplier) | The discarded party's open compliance flags stayed open, so Compliance Flags listed them under a bare "client:1a03…" with **Upload** buttons for a party that no longer existed, until somebody pressed **Run Checks** | Fixed the same day: a discard closes the party's open flags in its own transaction (`client_master.discard.repo.js`, `supplier_master.discard.repo.js`); `party-discard-closes-flags.test.js` |
| 16/12/2026 | `scripts/video/ground.js` | Every take of Control remakes Master Data's draft client, whose flags then waited for **Run Checks**; and `ensureMasterDataMoney` marked the bank account verified with no verifier, which `chk_treasury_verified_stamped` refuses, so `npm run guide:shots` stopped before its first picture | Fixed the same day: `resetControlTakes` runs TEST's checks once more after the reset, and the account is verified by Serge |
| 16/12/2026 | Service Types, a service's **Commercial** tab | Sea Freight Import read a **Realised Margin** of -305.1%: one file still in progress had 88.5M of freight and customs in the ledger and nothing billed, another was billed 21.8M, and the margin set every file's cost against that one invoice | Fixed the same day: the margin counts the ledger of the billed files only (`actual_billed` in `service_type_commercial.repo.js`); **Actual Cost** is still the whole ledger; `service-type-commercial.test.js` |
| 16/12/2026 | Financial Dictionary, a #D line's page | The header read "Disbursement · Active · Disbursement": the direction pill, then the débours flag every #D line carries | Fixed the same day: the flag is drawn only on a line of another direction (`financial-dictionary.tsx`); `financial-dictionary-header.test.tsx` |
| 16/12/2026 | Expense Rates, the rate grid | In the 20' column a rate and the day of the next one broke over five lines ("1,720,000" over "XAF", "Jan" over "2027") | Fixed the same day: a figure and a day keep their spaces (`expense-rates.tsx`); `expense-rates.test.tsx` |
| 16/12/2026 | `scripts/video/ground.js` | `guide:shots` stopped before any picture with "violates check constraint chk_treasury_verified_stamped": `ensureMasterDataMoney` marked the Afriland account verified without saying who verified it | Fixed the same day: Serge verifies it (`verified_by`); `video-tooling.test.js` |
| 16/12/2026 | Currencies, **Set FX Rate** | Serge typed 615 for the dollar and the screen read it back as 1 USD = 614.999 XAF, in **Rate in Force**, the history and every amount converted with it: a rate is stored base-first (1 XAF = 0.00162602 USD), and eight decimal places keep only six digits of a rate that small | Fixed the same day: the column keeps sixteen places (migration `15380_fx_rate_scale.sql`) and the form sends them (`currencies.tsx`); `currencies.quoted.test.tsx` |
| 16/12/2026 | A treasury account's page, on a phone | The figures were cut: "16,700,000 ..." and "4,200,000 X..." beside a tile's chevron, so the reader lost the digits the tile is for | Fixed the same day: on a phone a long figure steps down a size before anything is cut (`kpi-tile.tsx`, every KPI strip); `kpi-tile.test.tsx` |
| 16/12/2026 | `scripts/video/ground.js` | Currencies said "Rates may be out of date" on the day of filming: the pictures' feed stops on their clock, the 1st | Fixed the same day: `resetMasterDataMoneyTakes` brings the feed and the night's sync up to the day of filming, and the pictures' ground takes them away again; `video-tooling.test.js` |
| 16/12/2026 | Website Pages, a homepage figure's **Live Figure** | The list offered the metric's stored key (`dossiers.completed_count`, `dossiers.volume_cbm_total`) instead of a name | Fixed the same day: each live figure reads in words, **Files Completed**, **Volume Handled (m³)** (`website-registry.ts`, `website-card-parts.tsx`); `website-live-figures.test.tsx` |
| 16/12/2026 | Document Templates, **Margin** | The margin box had no name of its own, so a screen reader and the filming tooling read it as its value, "16" | Fixed the same day: the box is named **Margin (mm)** (`document-templates-page.tsx`); `document-templates-page.test.tsx` |
| 23/12/2026 | Candidate record, Interviews | **Email Invite** was drawn for somebody who cannot send mail, and opened an email nobody could send | Fixed the same day in #981: the button is there for people who can send mail |
| 23/12/2026 | Candidate record, **Request Documents** | Without the right to send mail, the request was saved and its private link was lost: nobody could read it again | Fixed the same day in #981: **Create Link** shows the link once, to copy |
| 23/12/2026 | A colleague's card, in TEST | The card of somebody on the organigram said the person was not found | Fixed the same day in #981 |
| 23/12/2026 | Attendance, Today | After **Approve** on a held clock-in, its row in the list below still read "Held" until the page was opened again: `HeldPunches` reloaded only its own list | Fixed the same day in #982, and the shot filmed again |
| 23/12/2026 | Discipline | A suspension approved for a later date read "In Effect" at once | Fixed the same day in #982 (it reads **Upcoming**), and the shot filmed again |
| 23/12/2026 | Discipline, **Approve** | The question before the approval still said "It takes effect now" for a suspension that begins later | Fixed the same day in #990 (it names the day), and the shot filmed again |
| 23/12/2026 | Leave, a request on a chain | When somebody's manager is also the last approver, the same person was asked twice, and after the first **Approve** the request looked unchanged | Fixed the same day in #990: one person answers a request once |
| 25/12/2026 | Search (⌘K), "congé" | Somebody looking for their leave, their payslip or a salary advance was sent to Smart Comms: My HR was filed under none of those words | Fixed the same day: My HR answers to them in both languages (`screen-registry.json`); `search-index.test.ts` |

## 8 · Where the work stands

**15/11/2026 · JBS Praxis (with Claude). The introduction, part 1.** Decided by JBS Praxis (eight questions
asked first): filmed on a throwaway local copy, never a deployed site; invented staff (an Operations Manager,
an Import Operations Lead, an Export Operations Lead, a Finance Manager and a Managing Director); the real
Smart LS branding (its logo, login photograph, palette and fonts, read from what the tenant publishes);
French narration with English subtitles and the application kept in English, so every name is spoken in
English; TEST described as it is (a practice copy that never touches LIVE and that Praxis LS can reset),
with a per-tenant "TEST off unless Praxis LS turns it on until a date" switch left as the next piece of work;
two parts, part 1 first.

Part 1, Premiers pas (`p1-first-steps.js`): Welcome; the invitation (the email, Set my password, choosing
one); signing in (Enter Workspace, Email, Password, Sign In); forgotten password; LIVE and TEST (the switch
and its confirmation, the orange banner); the Control Tower; the desktop workspace (top bar, search, the
account menu, the ribbon's six families and their tabs, the left column, Help); on the phone (Serge Ndzana's
sign-in, the bottom bar, the LIVE button); signing out; Wrapping Up.

**15/11/2026 · The introduction, part 2** (`p2-secure-sign-in.js`), filmed on the same copy the same day. Nadège
Tchouameni signs in and is offered a passkey (**One touch next time**, **Set up Windows Hello**, the wait, the finger);
My Security (the passkey card, **Your passkeys**, **Remove**, the Quick PIN and authenticator cards); the Quick PIN
(a weak one refused, a good one set with **Set up Quick PIN**, then used on her returning device, which signs her in on the
fourth digit); the lock screen (**Lock screen**, the blur, the passkey waiting, **Use PIN** and **Use Password**, the touch).
Serge Ndzana turns on two-step verification (**Authenticator App**, **Set Up**, the square, **No camera?**, a real code,
the ten recovery codes, **Done** and **Yes, Saved**, **Ask for a Code**) and signs in on his phone with a code (**Two-step
verification**, **Lost your phone?**). Wrap-up: keep the password, add one quick way in, the passkey being the most convenient.

Part 2: 53 lines of narration (869 French words), 7 filmed shots and two cards, 5 minutes 46 seconds, 1920 × 1080,
-16.3 LUFS, 9 chapters, 14 MB. Narration took about 5 minutes on a CPU, filming about 8, assembly about 4. Five bugs
fixed on the branch (§7), one of them (My Security refused to people without the Security module) a real defect in the
product. The tooling learnt §6.13 to §6.20: a built-in reader and `touch()`, the `ground` hook, a code with time left.

Made on one development database in one sitting: 82 lines of narration (7.1 minutes of speech), 8 filmed
shots and two cards, 8 minutes 19 seconds, 1920 × 1080, -16.3 LUFS, 10 chapters, 22 MB. Narration takes
about 5 minutes on a CPU, filming about 10, assembly about 4. Four bugs fixed on the branch (§7). The
tooling learnt §6.1 to §6.12.

**07/12/2026 · Both parts re-filmed** on a fresh local copy, part 2 first, after Help Center PRs 1 and 2 merged.
Part 1: 93 lines (1,329 French words), 10 filmed shots and two cards, 9 minutes 13 seconds, 11 chapters, 24 MB; its
new chapter 9, Getting Help, is two shots (Nadège on a computer, Serge on his phone). Part 2: 53 lines (873 words),
5 minutes 46 seconds, 9 chapters, 14 MB. Both -16 LUFS, 1920 × 1080, each with its manifest, two VTT files and a
poster; both uploaded and published on the filming copy to prove the server accepts them. No defect in the product
was met this time; three in the tooling are in §7, and §6.21 and §6.22 are new.

Sample data on screen. The Control Tower and Fulfil screens show the sandbox seed's clients and files
(`scripts/tenant/seed-sandbox.sql`), whose names are those of well-known companies in Cameroon. The seed is
fictional data, the video says so, and a tenant that prefers invented company names changes the seed once.

**08/12/2026 · My Workspace, part 1** (`ws1-your-day.js`), on a fresh local copy filmed on the day's own date
(the browser clock is not pinned, so `ensureWorkspaceData` is seeded around today, §6.25). Decided by JBS Praxis
(four questions asked first): one video of about twelve minutes (the script came to nine); **Votre journée et votre travail**, series My
Workspace, part 1 of 2; Brice Mbarga throughout, Patrick Etoundi for Analytics' **Everyone** and for changing an
event he did not organise, Nadège Tchouameni receiving the ping. Welcome and Wrapping Up copy parts 1 and 2 of the
introduction, and every video has a short phone segment (§2, both written down so the next video need not ask).

Today (**The Day**, **Unread Alerts**, an alert opening its task, **Recent Activity**, **Cash to Account For**,
**New Task** and **New Event**); the task board (**Move**, **Done**, **List**, the filters, **My work** and
**Everyone**); a new task with a due time, a reminder by email, a weekly repeat and steps; moving work forward (a
blockage told to Nadège, a dependency, a child task for Carine, **Ping everyone on this task**, and Nadège opening
it from her bell); the calendar (month, agenda, a day, the week, a new event, the clash and **Book it anyway**,
**Edit Event** as organiser, and Patrick moving Nadège's meeting); Analytics (**Period**, the headline figures, the
charts, Patrick's **Everyone**, **Blocked Work** to **Open Task**); on the phone, the calendar's dots and a day,
then the charts one at a time with **Next**, **Previous** and a dot; Wrapping Up, pointing at part 2 (My HR, My
Signature, Notifications).

103 lines of narration (1,424 French words), 10 filmed shots and two cards, 9 minutes 14 seconds, 1920 × 1080,
-16.2 LUFS, 9 chapters, 26 MB, with its manifest, two VTT files and a poster. Filming took about 12 minutes,
assembly about 4. Three defects in the product were fixed on the branch (§7: the colour tokens wrapped in `rgb()`,
the child-task contradiction, the end of a phone page under **Quick actions**), each with a test, and two in the
tooling; §6.23 to §6.27 are new. The task-panel fix touched every My Workspace picture's sources, so all 44 were
retaken.

**08/12/2026 · My Workspace, part 2** (`ws2-your-hr.js`), on a fresh local copy with its own dependencies, filmed on
the day's own date. Decided by JBS Praxis (four questions asked first): about twelve minutes (the script came to
nine and a half, which covers the chapter without padding); **Vos RH, votre signature et vos notifications**, part 2
of 2; Brice Mbarga throughout, with a seeded HR history (a work week and its punches, a leave balance and a request
at the end of December, two payslips, an advance being repaid, a released review, a contract and its amendment, an
open query); the extras **Confirm Receipt**, answering a query, **Preferences** and a name stamp upload; on the
phone, My HR with its tabs scrolling and a leave request with day-first dates, then Notifications. Praxis AI stays
off: nothing in the video needs it. Brice holds every module the video opens; no screen or tab was missing (#769).

My HR (**Waiting on You** and **Answer** on the query, the four figures, the two buttons); **Attendance** (the
figures, the days, **This Quarter**, **CSV** and **Excel**); **Leave** (**Leave Balance**, **My Requests**, a request
refused because it overlaps the one in December, the message under **From**, and the same request from the 28th);
**Pay** (**Download PDF**, **Confirm Receipt**), **Advances and Deductions** and a new advance up to **Sign the
Agreement**, which waits for a signature; **Reviews** with **I Acknowledge This**, **Contracts**, **Discipline**;
My Signature (**Draw**, **Save Signature**, **Use My Password**, a name stamp uploaded with its preview), then
signing the advance with **Add My Name Stamp**, the five-minute **Signing unlocked** window and **End now**, a
payslip's receipt confirmed inside it, **Signing History** and **That Wasn't Me**; Notifications (the bell, **View
all notifications**, the three figures, the filters, **Category**, **Mark Read**, an alert opening its review,
**Mark All Read**, **Preferences** and **Save Preferences** with tasks' email unticked); the phone; Wrapping Up,
recalling part 1 and where help lives.

96 lines of narration (1,387 French words), 9 filmed shots and two cards, 9 minutes 35 seconds, 1920 × 1080,
-16.2 LUFS, 10 chapters, 23 MB, with its manifest, two VTT files and a poster; 34 moments in My Workspace's
chapter. Filming took about ten minutes. Four defects in the product were fixed on the branch (§7: a review
could not be scored, a review's figures at the database's scale, a leave overlap worded for HR with its dated
message dropped, and a task alert that printed status codes), each with a test, and two in the ground. §6.28 to §6.32 are new. The My HR fixes touched `client/src/features/hr`, so the chapter's seven My HR
pictures were retaken.

**15/12/2026 · Master Data, group 1: Clients, Suppliers and Corporate Entities** (`mdp1-clients-and-suppliers.js`,
`mdp2-your-companies.js`), on a fresh local copy with its own dependencies, after the area's audit (decisions D1 to
D8 in `doc/MASTER_DATA_PARTIES_AUDIT_2026-12-14.md`), its fixes (#858, #859) and its chapter (#861). The shape was
decided by JBS Praxis; no question round. `ground.ensureMasterDataParties` gives TEST a complete client and supplier
with verified scans, a draft with no papers, the SBX entity's VAT registration and Filing Calendar, and LIVE a credit
limit change raised by Josiane for the CEO; `resetMasterDataTakes` puts every take back (the draft, the clients a take
created or imported, the headcount, the filing calendar, the LIVE change) so a shot can be filmed again on its own.

Part 1, **Vos clients et vos fournisseurs**: Configure and Master Data's sections (Josiane); **Search Clients**, ⌘K and
a new client (Arlette, Sales, who picks herself as **Account Manager**); a client's page, its pills, figures and tabs,
and the same on Arlette's phone; **Documents** (**View**, **Replace**, **Remove**); the draft that **Activate** refuses,
its legal name and two papers added by Josiane, then verified by Patrick (the approver's step, §6.34) and activated;
the **Client Actions** menu (**Deactivate** and **Block** asked first, **Discard Draft**); in LIVE, Patrick approving
Josiane's credit limit change and **Client change approval** in Control · Approval Chains; Serge's suppliers
(**Payment Methods**, **AVL Approved**, **AVL Scorecard**, **Banks**); an import of five made-up rows
(`scripts/guide/samples/clients-import.xlsx`, made by `make-clients-import.js`): three new, one filling the
Brasseries' website, one refused for a phone number in **Email**, **Load 4 Rows**, **Load Clients**, **Import Finished**.
110 lines (1,659 French words), 12 filmed shots and two cards, 11 minutes 31 seconds, 11 chapters, 31 MB.

Part 2, **Vos sociétés**: Corporate Entities' list, header, figures and tabs; **Edit Details** (Headcount 48 to 52,
**Save Changes**) and **Change Status** (**New Status**, **Reason**, cancelled); **Tax & Jurisdiction**, the VAT
registration and **Filing Calendar** (**Generate Now**, **Assign** to Serge, **Mark Done**, **Waive** with its reason),
and the same calendar on Josiane's phone (**Filing actions**); **Letterhead** in French and English and **Banking &
Treasury** (**Open Treasury**). 48 lines (705 words), 5 filmed shots and two cards, 4 minutes 47 seconds, 6 chapters,
14 MB. Both -16.3 LUFS, 1920 × 1080, each with its manifest, two VTT files and a poster; 29 moments in
`master-data-parties.md` and 2 in `master-data.md`.

Four defects in the product were fixed on the branch (§7: the legal name never sent, a stale refusal, an em dash in
the entity picker, the entity form's sentence-case buttons), each with a test, and one in the ground; §6.33 to §6.36
are new. The chapter was corrected where the screen differs: a paper's **Number** is given on save and it has no
issuer field, **Load** is confirmed with **Load Clients**, and **Verify** on a paper is the approver's.

**15/12/2026 · Library: La bibliothèque** (`lib1-library.js`), on the same local copy as Master Data, after the
area's audit, its fixes and its chapter (#871). The shape followed the chapter; no question round. Josiane Ekambi
throughout, Lydie Abena (the Accountant added for the chapter) for one Trash shot. Documents: the tiles and the
areas, a licence found by its number, **Download** and **Open Record**, the file's details and **Activity**, the
port tariff's **Versions** and **Upload New Version**; **Upload Documents** with a contract made for the take
(**No Record**, **Area** Operations, a title and tags, **Upload** and its message); Maersk's old taxpayer card ticked
and removed, with its confirmation; the **Activity** view and **Downloaded**. Trash: **Days Left**, **Restore** on
the 2025 tariff, **Delete for Good** on the 2023 licence, the nightly purge, and Lydie's Trash, which holds only
what she may remove. On the phone: the tiles swiped sideways, a document opened full screen, **Close**.
`ground.resetLibraryTakes` undoes every take (the uploaded contract, the removed paper, the restored and deleted
ones) and grounds the data again, so a shot can be filmed on its own. 51 lines (799 French words), 8 filmed shots
and two cards, 5 minutes 11 seconds, 9 chapters, 13 MB, -16.3 LUFS, 1920 × 1080, with its manifest, two VTT files
and a poster; 14 moments in `library.md` and its French.

Two defects in the product were fixed on the branch (§7: no word when an upload finished, a cut-off confirmation
title), each with a test, and three in the tooling, two of which signed a take out; §6.37 and §6.38 are new. The
two fixes touched the Library's screens, so five of the chapter's pictures were retaken and looked at.
**16/12/2026 · Control** (`ctl1-people-and-access.js`, `ctl2-decisions-and-the-record.js`), on a local filming copy,
after the area's audit (`doc/CONTROL_AUDIT_2026-12-15.md`) and its chapter (#873). The shape was decided by JBS Praxis;
no question round. `ground.ensureControlVideoData` stands on `ensureControlData` (the LIVE approval waiting for the CEO,
last sign-ins, Rodrigue Essomba archived, a month of Praxis AI questions) and `resetControlTakes` puts every take back
(Amina gone, Carine active, Nadège's extra access, the new role, the payroll chain from its previous version, the review's
decisions, the AI budget, the auditor, the waivers), so a shot can be filmed again on its own (§6.41). The invitations
go to a local mail sink (`scripts/video/mail-sink.js`, §6.39).

Part 1, **Les personnes et leurs accès**: Users and its filters (Josiane); **New User** for Amina Ndoumbe with
**Warehouse (WMS)** and **Create User**; Carine **Suspended**, Amina removed (**Remove User**), Rodrigue on **Archived**
with **Restore**; Patrick giving Nadège **View** on Transact in **Extra Access** and **Validating Authority**; Josiane on
Brice's page and her own (**This Is You**), and Lydie's access on Josiane's phone; Roles, **New Role** Customs
Declarant (**Read Only** for her), then Patrick's **Copy access from** Operations; Portal Access in TEST, **Add Auditor**
for Estelle Mballa and **Send Invitation**, with no client login (the portal is off on a new company); a CEO's account.
75 lines (1,182 French words), 10 filmed shots and two cards, 8 minutes 6 seconds, 9 chapters, 20 MB.

Part 2, **Les décisions et le registre**: Overview and Approvals as Patrick (§6.40), **Reject** cancelled, then
**Approve** on his phone; Approval Chains, Leave request read, Payroll run given a Finance / Treasury step before the
CEO (**Add Step**, the warning, **What Changed**, **Save Changes**, **Save Anyway**, **History**); **Needs No Approval**
and **Keep Approval**; Compliance Flags in TEST, **Run Checks**, Brice's work permit waived and **Revoke**; the Audit
Log searched for Nadège, a row, **Security Events**; the year-end access review (**Keep**, a note, **Mark to Remove**),
said plainly to be a record that changes nobody's access (S-08 is open with JBS Praxis), **Restore Queue**; AI Control
and a 250,000 CFA **Monthly Budget**. 70 lines (1,119 words), 9 filmed shots and two cards, 7 minutes 35 seconds,
10 chapters, 19 MB. Both -16.3 and -16.2 LUFS, 1920 × 1080, each with its manifest, two VTT files and a poster; 29
moments in `control.md` and `control.fr.md`.

Eight defects in the product were fixed on the branch (§7: New User after an unsent invitation, the Edit placeholder,
Archived read as Suspended, confirmation titles cut off, the Audit Log search by name, Security Events in words,
Compliance Flags of gone parties, and a discarded party's flags), each with a test, and three in the ground; §6.39 to
§6.41 are new. The chapter was corrected where the screen differs: Approvals lists what you may decide, and a new
role's **Start From** is the CEO's. Five of its pictures were retaken.

**16/12/2026 · Master Data, group 3: Service Types, Financial Dictionary and Expense Rates**
(`mds1-services-costs-rates.js`), on the same local copy, after the area's audit (decisions D1 to D7 in
`doc/MASTER_DATA_SERVICES_AUDIT_2026-12-15.md`) and its chapter (#872, #877). Josiane finds Sea Freight Import and
reads its pills, readiness line and figures; Brice opens its **Milestones** and the chain editor (**Publish New
Version**, **Milestone Owners…**, closed unpublished); Josiane walks the **Dictionary**, **Commercial** (**Sell**,
**Bill**, **Spend**) and **Files** tabs; Serge reads the directions, finds Bank Charges (not **Billable**), its **OHADA
Posting**, and the **New Item** form with **+ Rule**; on Expense Rates he sets CMA CGM's 20' at 1,600,000 from
01/02/2027 (**Save Rate**), then withdraws it (**Withdraw Rate**, confirmed), and points at **Apply One Rate to All**,
**Rate History** and **Carriers & Authorities**; on his phone, the dictionary and a line's **Rates** sheet.
`ground.ensureMasterDataServices` sets the rates the chapter shows and `resetMasterDataServicesTakes` withdraws what a
take left. 56 lines (about 930 French words), 7 filmed shots and two cards, 6 minutes 3 seconds, 7 chapters, 16 MB,
-16.3 LUFS, 1920 × 1080, with its manifest, two VTT files and a poster; 13 moments in `master-data-services.md` and its
French. Three defects in the product were fixed on the branch (§7), each with a test, and one in the ground; §6.42 to
§6.44 are new. The five pictures whose screens changed were retaken.

**16/12/2026 · Master Data, group 2: Treasury, Currencies and Tax** (`mdm1-treasury-currencies-tax.js`), on the same
copy the day after its chapter merged (#876). One video, **Trésorerie, devises et taxes**, part 3 of the series, so
parts 1 and 2 now say "of 4", with group 3's part 4 (their scenes and manifests; the uploaded copies keep "of 2" until
their manifests are uploaded again). Serge Ndzana, the Finance Manager, throughout; Patrick Etoundi for the LIVE approval, which is the
Treasury chain's (audit decision D2). `ground.ensureMasterDataMoney` gives TEST its three accounts, the signatories,
papers, entries and a week of the rate feed, and LIVE the Société Générale account whose **Verify** Serge raised;
`resetMasterDataMoneyTakes` puts every take back (the wallet unverified, manual rates gone, the LIVE **Verify** raised
again) and brings the feed up to the day of filming.

Treasury (the chips, search, **Primary** and **Verified**, an account's figures, **Statement**, **Signatories**,
**Add Signatory**, **Authorisation Letter**, **Documents**) and the same on Serge's phone; **New Account** (the
category deciding the fields, **Create Account** greyed out with what is missing, cancelled); the MTN wallet's
**Readiness**, **Verify** and **Verify Account**, **Account Actions** (**Set as Primary**, **Mark Unverified**,
**Deactivate**) and the primary account's **Deactivate** with **New Primary Account**, kept with **Keep It Active**;
in LIVE, **Changes Waiting for Approval** and **Approve**; Currencies (**Base**, **Fixed**, the sync line, **Sync
Now**, **Rate in Force**, a dollar rate of 615 with **Set Rate** and **Save Rate**, **Manual Rate Stands**, **Follow
the Feed Again** confirmed, **Add Currency**); Tax (the families, **Posts (Debit → Credit)**, **Amend Rate**, **Add
Code** and its pick lists, both accounts needed). 63 lines (951 French words), 7 filmed shots and two cards, 6
minutes 10 seconds, 1920 × 1080, -16.3 LUFS, 8 chapters, 17 MB, with its manifest, two VTT files and a poster; 14
moments in `master-data-money.md`. Two defects in the product were fixed on the branch (§7: a rate typed by hand read
back one digit off, and a phone's figures cut short), each with a test, and one in the ground; §6.45 to §6.47 are
new. The fixes touched Currencies and every KPI strip, so two Currencies pictures and three My Workspace pictures
were retaken.
**16/12/2026 · Settings & Admin** (`set1-settings-admin.js`), on a fresh local copy with its own dependencies, after
the area's audit (decisions D1 to D13 in `doc/SETTINGS_ADMIN_AUDIT_2026-12-15.md`) and its chapter (#874).
`resetSettingsTakes` undoes the starting number a take set, so the numbering shot can be filmed again on its own.
One part, **Paramètres et administration**: the eight tabs (Josiane) and Brice's single **Calls** tab; Appearance,
Login Screen and App & PWA, each **Same in Test and Live**, with nothing saved; **Website Pages**: **Home**'s card,
**Photographs**, the hero, **Figures** and their **Live Figure**, **Search and Sharing**, **Publish** asked and
cancelled, **Proof**, then the same on Josiane's phone with its **Section** list; **Document Numbering**: **Final
Invoice**, each company's next number, and **Set Starting Number** at 312 for the main company, in TEST; **Document
Templates** (**Entity**, the day-first preview, **Generate PDF**); **Calls**; **Module Catalogue** and its **Status**.
79 lines (1,125 French words), 8 filmed shots and two cards, 7 minutes 46 seconds, 9 chapters, 20 MB, -16.2 LUFS,
1920 × 1080, with its manifest, two VTT files and a poster; 13 moments in `settings-admin.md` and its French.

Two defects in the product were fixed on the branch (§7: a live figure offered by its stored key, an unnamed margin
box), each with a test.

**23/12/2026 · Empower, People & HR in four parts** (`emp1-your-people.js`, `emp2-hiring-and-training.js`,
`emp3-time-and-conduct.js`, `emp4-pay-and-performance.js`), on a fresh local copy with its own dependencies, the day
after the four chapters merged. JBS Praxis chose the split: **Vos employés**, **Recruter et former**, **Temps et
discipline**, **Paie et évaluations**. The employee's own side stays in `ws2-your-hr` and is only mentioned.
All in TEST as Clarisse (HR), with Patrick (Managing Director) signing, approving on his phone and deciding a
suspension; Attendance is read from LIVE on the filming copy, where clock-ins are kept. The scenes open on 1 December
2026, the morning the chapters' sample was written for (§6.48); the discipline part opens on the 23rd, after its cases
were raised. Every take is undone by `takes.js` (§6.49).
Validating a payroll asks for a fingerprint or a password: said, never filmed. No mail is sent, no signing link and no
real address is shown; the careers link is blurred. 249 lines (3,651 French words) and 45 filmed shots: 7:01, 5:57,
6:20 and 5:34; each 1920 × 1080 at about -16 LUFS, with its manifest, two VTT files and a poster; 68 moments in the
four chapters and their French. The faults the screens showed are in §7: all seven fixed the same day (#981, #982,
#990), with the shots of **Email Invite**, the held clock-in and the suspension filmed again on the fixed screens.
Five shots were filmed again on 24/12/2026, after #990: the question before **Approve** names the day a suspension
begins; the title of a payslip's correction reads in full; a round of appraisals shows its name, not its code; and
part 4 says who reads payslips now that they follow the salary setting, with a new voice line.

- [x] Plan, build the tooling, write, film and check part 1.
- [x] Part 2 (safer sign-in), the same day.
- [x] 07/12/2026 · Help Center PR 2: the tooling writes the manifest, VTT captions and a poster; both
  scenes carry a `help` block and no longer name the partner.
- [x] 07/12/2026 · Re-film both parts once Help Center PR 1 has merged (`doc/HELP_CENTER.md` decision 17): screens
  had moved since 15/11 (My Security is now under My Workspace), and part 1 gained **Trouver de l'aide / Getting
  Help** before Signing Out (the rail's **Help**, **For This Screen**, **Search Help**, **Open Help Center** and its
  **Videos** on desktop; **Quick actions** then **Help** on a phone). Part 1 now says eight characters, as the
  policy does (`client/src/lib/password-policy.ts`); part 2's My Security lines describe the page as it is. Both
  manifests committed, Getting Started's `video:` moments added. The files are JBS Praxis's to upload in
  **Help Videos**.
- [ ] The account menu mixes cases: **My security**, **My appearance**, **Install app**, **Share the app**,
  **Lock screen** and **Sign out** beside **Report a Problem** and **Reload App** (`client/src/lib/i18n-dict.ts`,
  `app-shell.tsx`). Seen while filming, left for its own PR: both videos and Getting Started say these names,
  so the rename re-films the shots that show the menu and moves the chapter with it.
- [x] 08/12/2026 · My Workspace, part 1 (`ws1-your-day.js`), with its manifest and the chapter's `video:` moments.
- [x] 08/12/2026 · My Workspace, part 2 (`ws2-your-hr.js`), with its manifest and the chapter's `video:` moments.
- [x] 09/12/2026 · Smart Comms, parts 1 and 2 (`sc1-chat-and-calls.js`, `sc2-mail-and-setup.js`), with their manifests and the chapter's `video:` moments.
- [x] 09/12/2026 · Monitor, parts 1 and 2 (`mt1-control-tower.js`, `mt2-support.js`), with their manifests and the two chapters' `video:` moments.
- [x] 15/12/2026 · Master Data, group 1, parts 1 and 2 (`mdp1-clients-and-suppliers.js`, `mdp2-your-companies.js`), with their manifests and the two chapters' `video:` moments.
- [x] 15/12/2026 · Library (`lib1-library.js`), with its manifest and the chapter's `video:` moments.
- [x] 16/12/2026 · Control, parts 1 and 2 (`ctl1-people-and-access.js`, `ctl2-decisions-and-the-record.js`), with their manifests and the chapter's `video:` moments.
- [x] 16/12/2026 · Master Data, group 2, part 3 (`mdm1-treasury-currencies-tax.js`), with its manifest and the money chapter's `video:` moments.
- [x] 16/12/2026 · Master Data, group 3, part 4 (`mds1-services-costs-rates.js`), with its manifest and the services chapter's `video:` moments.
- [x] 16/12/2026 · Settings & Admin (`set1-settings-admin.js`), with its manifest and the chapter's `video:` moments.
- [x] 23/12/2026 · Empower, parts 1 to 4 (`emp1-your-people.js` to `emp4-pay-and-performance.js`), with their manifests and the four chapters' `video:` moments.
- [x] 25/12/2026 · My Notes (`nt1-my-notes.js`) and Getting Help (`hc1-getting-help.js`), with their manifests and their chapters' `video:` moments.
- [x] 25/12/2026 · Part 1's chapter 9, Getting Help, filmed again on the screens of today, ending on the Getting Help video.
      The rest of part 1 is the film of 07/12: what has moved since is the welcome (it says the app is shown in
      English), the **FR** button, Transact's areas, Monitor without **Support & Feedback**, the left column without
      **My Notes**, and the Control Tower of that day.
- [ ] 17/12/2026 · Finance split into Billing, Payments, Accounting and Treasury (Transact restructure, PR 1).
      Part 1's ribbon tour (chapter 7) and Praxis AI part 1 were filmed on the retired Finance hub: their manifests
      now name `/billing`, where `/finance` lands, so the Help Center keeps sending people to them, but the picture
      and the words ("l'écran Finance", Transact holding "la finance") are the old ones until both are re-filmed.
      The Praxis AI scenes start on `/billing`, and `ai-ground.js` asks from **Invoices** in the **Billing** Space.
- [ ] What follows is JBS Praxis's to choose (the day-to-day modules). The closing card says "le travail de tous les jours"
      and promises no particular video.
- [ ] A per-tenant switch that turns TEST off, and on for a period (the owner's follow-up).

## 9 · The short version

Moved here from the root `CLAUDE.md` on 16 Dec 2026, word for word, when that file became a one-screen checklist. The checklist keeps one line per rule and points here for the reasons.

Asked for a training or introduction video ("make the finance video", "make the warehouse video")? **Read `doc/TRAINING_VIDEOS.md` in full first.** It holds the pattern every video follows,
the tooling in `scripts/video/`, the invented cast, how to stand up a throwaway filming copy, the
pitfalls met and where the work stands. The short version:

- **French narration, English subtitles, and the screens in English.** The voice says every
  button and menu name in English (between « » in a line's `fr`), exactly as the screen reads it.
- **Never film a deployed site or a real tenant**, and never put a real person on screen: the cast is
  invented (`scripts/video/cast.js`). `scripts/video/ground.js` refuses anything but a development
  database on this machine.
- **The tenant's look is its real, published one** (`scripts/video/brand/<tenant>/`), applied through the
  product's own branding service. Tour screens in TEST, where the sample data is; LIVE of a tenant that
  has not gone live is empty.
- **Bugs found while filming are fixed in the same PR** and listed in §7 of that file, with a test.
- No em dash anywhere in a scene (`tests/unit/video-tooling.test.js` pins it), as everywhere a tenant reads.
- **A video is also help.** Its manifest (every line, its time, the screen on screen) is committed in
  `doc/manual/videos/` and the files are uploaded in the platform console's Help Videos, so the Help
  Center and Praxis AI can send a person to the exact second (`doc/HELP_CENTER.md` §7).
