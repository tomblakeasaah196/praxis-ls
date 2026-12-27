# CLAUDE.md: before you push

Praxis LS is a white-label, multi-tenant logistics and OHADA-accounting ERP: every colour, font and dialog a tenant sees is theirs. Each line below names the gate that enforces it; the reasons are in the doc in brackets. `git push` runs the gates for what you changed (1 to 3 minutes); `npm run ci` runs them all. Emergencies only: `git push --no-verify`, and CI still checks the PR.

**Where you work** (Windows PC or a claude.ai/code cloud session, the same rules)
- `npm ci` turns the push check on; a check that cannot run where you are is skipped with a one-line notice, and CI still runs it · [BUILD_CONVENTIONS §8.5]
- A cloud environment's setup script installs the root and each app (paste-in in BUILD_CONVENTIONS §8.5)
- A worktree under `.claude/worktrees/`: `node scripts/ci/link-worktree.js` links its packages, with its own `@praxis/shared`

**Every change**
- PR title is `type(scope): what changed` (feat fix chore docs refactor perf test build ci revert) · `PR title`
- Open the PR, then `gh pr merge <n> --auto --squash` at once · [BUILD_CONVENTIONS §8.3]
- No em dash or double dash in anything a tenant reads, templates and exports included · `check:dashes` · [FRONTEND_GUIDE §3.18]
- Whoever adds a text adds its French in the same change: `tr()` where it is written, the pair with `npm run check:french -- --add` · `check:french` · [TRANSLATION_GUIDE]
- Dates a person reads are day-first; ISO stays on the wire · `check:dates` · [FRONTEND_GUIDE §3.12]
- A new kind of paper has its family (official, staff, business, internal) in `documents/templates/families.js`: read by a client, supplier or bank is business, by our own people only is internal; ask the owner when unclear, official or staff · `check:families` · [BUILD_CONVENTIONS §8.6]
- Generated files are regenerated, never hand-edited: `node scripts/generate-api-docs.js` · `generate-api-docs --check`

**Backend** (`src/`, `scripts/`, `tests/`)
- The whole jest suite, not one file: a shared helper breaks suites you did not name · build-test
- Validation lives in `packages/shared`; a validator importing it is a migrated adapter · `check:schemas`
- Every module has `<module>.ai.js` (or `// ai:none`); AI writes forward the actor · `check-ai-manifest-coverage`, `ai-write-contract.test.js` · [BUILD_CONVENTIONS §8.3]
- Every module with records has `<module>.search.js` (or `// search:none <reason>`) · `check:search`
- `jest.mock` factory variables start with `mock` · `check-jest-mock-hoisting`
- Every alert has its words (EN and FR) in `shared/notifications/mail/words.js` and passes its facts in `about`; every email is drawn by `mail-layout.js` · `alert-mail-words.test.js` · [EMAIL_NOTIFICATIONS]
- Silent catches carry a taxonomy marker · `check-silent-catch` · [ERROR_HANDLING]
- RBAC action is `edit`, never `update`; image writes go through `image-pipeline.service.js` · review

**Client** (`client/`) [FRONTEND_GUIDE §10 has each rule's why]
1. No `window.confirm/alert/prompt`: `useConfirm()`, `usePrompt()`, `<Callout>` or `useToast()` · lint `praxis/no-native-dialogs`
2. No `<input type="date">`: `<DateField>`, `<DateTimeField>`, formatters in `lib/format.ts` · `check:dates`
3. No `<input type="file">`: `<ImageUpload>`, or `<FilePicker>` + `<UploadList>` + `useUpload`; a `<FileDrop>` shows progress · lint `no-raw-upload`, `require-upload-progress`
4. Every route, hub section, URL tab and record is registered for ⌘K, with `title_fr` · `check:search`
5. Supporting text goes behind an ⓘ (`<Field about>`, `<InfoHint>`), a sibling of what it explains · `check:prose`
6. Chrome is Title Case, messages sentence case, French never retitled; retitle with `check-prose --fix-titles` · `check:prose`
7. Offer only what the reader can open: `<AccessLink>`, `useCanOpenRoute()`, `useCan()` · `check:access`
- No native `<select>`: `<Select>`, same `value`, `onChange` and `<option>` children · lint `praxis/no-native-select` · [FRONTEND_GUIDE §3.5]
- Colour from tokens (accent text is `text-primary-ink`) · `check:palette`, `check:contrast`
- Primitives in FRONTEND_GUIDE §3.5, pre-PR list in §6 · `check:docs`, `npm run build` (tsc)

**platform-console, public-web**
- The same lint rules, one copy in `client/eslint-local-rules/` · each app's `npm run lint`
- public-web's upload engine is a copy of the client's: change both · review

**Help Center** (`doc/manual/`) [HELP_CENTER §16, manual README §8]
- **Paused until 4 January 2027** (owner, 26/12/2026): no picture is retaken and no chapter corrected for a changed screen; all of it is done on 3 January from `npm run check:guide -- --owed`. The next two lines are back on 4 January by themselves
- A screen a chapter covers changes with its chapter, or its pictures are retaken (`npm run guide:shots`) · `check:guide`
- Nothing changed for a reader? `Help-unchanged: <reason>` in a commit message (the push hook reads commits) · `check:guide`
- English first, `<chapter>.fr.md` beside it; never a tenant's name · `check:guide`
- Training videos: read `doc/TRAINING_VIDEOS.md` in full first

**Migrations** (`migrations/`)
- Numbered, reversible, rerunnable, destructive ones declared · build-test gates, `migrations`, `standby-replication`

**Workflows** (`.github/`)
- What a change runs is `scripts/ci/areas.js`, shared by CI and the push hook; a workflow change runs everything
- Keep every required check's name; never cancel a run on main (Deploy waits on it) · `main` ruleset

Shape: `src` API, `client` tenant ERP, `platform-console` admin, `public-web` site and portal, `packages/shared` Zod schemas, `migrations`, `doc`. Node 20, npm. The long version of all of this: [BUILD_CONVENTIONS §8].
