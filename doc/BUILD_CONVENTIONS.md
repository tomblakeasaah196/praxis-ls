# Build Conventions — Document Lifecycle, Numbering, Approval & AI (MANDATORY)

Applies to **every module from now on**, alongside `CONVENTIONS.md` (layout) and
`AI_READINESS.md` (AI manifests + UI map). Any record a user or the AI creates
must follow this end-to-end flow. Build each module with the **whole flow and the
UI it needs** in mind so the pieces connect instead of scattering.

## 1. Every business record has a lifecycle (draft → post → get back)

Records are never one-shot inserts. The standard status ladder (already on
`invoice.status` in `0230`, reuse the same vocabulary):

```
DRAFT ─▶ SUBMITTED_FOR_VALIDATION ─▶ SUBMITTED_FOR_APPROVAL ─▶ APPROVED_LOCKED / ISSUED_LOCKED ─▶ POSTED_LOCKED
                                                                                   └▶ CANCELLED / REVERSED
```

- **Save to draft:** create returns a `DRAFT` the user can come back to.
- **Edit/update:** allowed **only while pre-lock** (DRAFT / SUBMITTED). Once
  `*_LOCKED`/`POSTED`, the record is immutable — corrections are a **reversal +
  replacement** (KB §23.16), never an in-place edit.
- **Post:** the terminal, ledger-affecting action (validates + locks).
- **Get back:** list + get (with lines/children) at every stage.

A module that only exposes the terminal action (e.g. "post") without the
draft/edit/list/get stages is **incomplete**.

### 1.1 Every outflow is a payment request (one exit for money, TRX-10)

> **Money leaves a tenant only through an approved payment request.** In ledger
> terms: a journal line that credits a treasury account (class 5: 52x bank, 53x,
> 55x mobile money, 57x cash) against an account outside class 5 may be written
> only by the payment request service (`cash_request`). Moves inside class 5 (to
> a cash advance on 581, a transfer in transit on 585, cash returned to 57x) are
> not outflows and belong to the payment request and treasury transfer services.

This is narrower than "anything that posts needs a cash request": invoices,
depreciation and accruals move no money and post as they always have.

**What a module that pays something does.** It never posts its own credit to a
treasury account, and never resolves one with `accountFor(client, "treasury" |
"cash")`. It registers a source in `cash_request.sources.js` (`describe` says
what is owed and which account each line settles; `onPaid` marks the record
paid, inside the disbursement's transaction) and offers a one-click "Request
Payment" that calls `cash_request.requestPayment`. Finance chooses the paying
account at Disburse, and that account's own `coa_code` is the one credited.

A record whose approval is enough to ask raises its request then, with
`cash_request.prepare` (BIL-09): a supplier invoice when it is posted, a payroll
when it is validated. The request is in the name of whoever prepared the record,
because the person who asks for money never approves it, and it is approved and
paid by people like any other. "Request Payment" stays for what is left to ask.

**How a payment posts** (Transact restructure guide §2.2):

| Event | Posting |
|---|---|
| Direct payment (supplier, salaries, loan, tax, refund, asset) | Dr the settled account (401, 422, 162 + 671, 44x, 4111, 2x) / Cr the paying account |
| Cash advance paid out (`is_cash_advance`) | Dr 581 / Cr the paying account |
| Advance justified | Dr 6xx, 4731 or 2x / Cr 581 |
| Unspent cash returned | Dr the chosen cash box / Cr 581 |
| Advance written off, or aged | Dr 658, or Dr 4211 / Cr 581 |
| Bank charge found at reconciliation | A payment request recorded after the fact: Dr 631 / Cr the bank |

**Enforced twice.**
1. **The ledger.** `assert_one_exit()` (migration 15530) refuses, at commit, an
   entry that credits class 5 unless its `source_doc_ref` is an approved
   `cash_request:<id>`, a régie or file-reconciliation retirement that only
   credits 581, a `treasury_transfer` that stays inside class 5, or a reversal.
2. **CI.** `scripts/check-one-exit.js` (in `npm run ci` and the push hook) fails
   any `accountFor(..., "treasury" | "cash")` or literal class-5 credit outside
   the allow-listed services.

## 2. Approval chain (for anything that needs one)

Submitting a record binds it to a `workflow` (Universal Event Engine, `0120`):
each step raises an `approval_task` (`PENDING → VALIDATED → APPROVED | REJECTED |
SKIPPED`, with `amount_xaf` thresholds + `assigned_role_id`). The record advances
only as its tasks clear; final approval triggers the post. Emitting the bound
`event_type` is what creates the `approval_task` rows — that executor is the
piece still to finish (Phase 4 runtime), but design every approvable module to
plug into it now.

## 3. Document numbering + capture — once, then kept in sync

Anything **drafted, posted, or generated that carries a document number**:

- Allocate the number from `doc_sequence` (per `module_key`/`year`/`entity_id`)
  **inside the caller's transaction** so the number and the row commit together.
- **Capture it in `document_vault` exactly once** (keyed by the doc number /
  `entity_ref`): storage path, `content_hash` (SHA-256, QR-verifiable), doc_type.
- If the item is **updated or regenerated later, the SAME vault row updates
  itself** (refresh `content_hash` + `storage_path`) — never a duplicate. A
  shared `document.service` (`capture(client, {entity_ref, doc_number, …})`
  upsert) must own this so every module behaves identically.

## 4. AI generates → user approves — same path as the UI

The AI can **create/generate any of these records**, but it never bypasses
approval:

- An AI write is proposed as an **action card** (`ai_action_run`,
  `PROPOSED → AWAITING_CONFIRM → CONFIRMED → EXECUTED`) that the user confirms.
- Whether initiated **in the module screen or from chat**, it calls the **same
  service** with the caller's RBAC, and then flows through the same lifecycle,
  approval chain, numbering and document capture. UI action and AI action
  converge on one code path — no separate AI back-door.

## 5. Design for the UI + end-to-end flow (no scatter)

When building a module, define up front (and record in the screen registry):

- **Screens:** list, draft editor (create/edit), detail/approve, posted view.
- **State the UI drives:** which button → which action → which downstream
  effect (approval task, number allocation, document capture, PDF render, ledger
  post). Map the whole chain so nothing is orphaned.
- **Connections:** a screen entry per lifecycle view + the `action_key`s reachable
  from it (AI-readiness Rule 2), so the app, the AI, and the docs agree.

## Definition of Done (per module — extends AI_READINESS)

- [ ] Lifecycle: draft create, edit-while-unlocked, submit, approve, post, plus
      list + get. Locked records reject in-place edit (reversal instead).
- [ ] Approvable actions bind a `workflow` and raise `approval_task`s.
- [ ] Numbered docs: allocate from `doc_sequence` in-txn; capture/upsert one
      `document_vault` row; re-sync on update.
- [ ] `<module>.ai.js` manifest: reads + confirm-gated writes; AI create routes
      through the same service + approval.
- [ ] `screen-registry.json`: one entry per lifecycle screen + its action_keys.

## Known gaps to close (so this convention is real, not aspirational)

- ~~**`shared document.service`** (numbering + `document_vault` capture/upsert)~~
  **DONE** — `src/services/documents/numbering.service.js` (tenant-schemed,
  atomic `doc_sequence`) + `src/services/documents/document.service.js`
  (capture-once / update-in-sync). Still to do: wire them into each module.
- ~~**`numbering.service.js` is foreign**~~ — superseded by the tenant-native
  `src/services/documents/numbering.service.js`. The old storefront file can be
  deleted once nothing references it.
- ~~**Approval-chain executor**~~ **DONE (engine)** —
  `src/services/workflow/executor.js` (start → act → advance, amount-threshold
  routing). Still to do: modules call `start` on submit and react to completion
  (post on approved); expose act via a gated route + AI action.
- **Retrofit steps 3–5**: `final_invoice`/`proforma`/`regie` currently jump
  straight to posted. Layer the DRAFT → submit → approve lifecycle + numbering +
  `document_vault` capture onto them to match this convention.

## 6. Tenant self-configuration (numbering, workflows, business rules)

None of the below is hard-coded. Provisioning seeds sensible **defaults**; the
tenant edits them through **Settings (MOD-70)** / **Security → RBAC (MOD-67)**.
The engines above read the tenant's config at runtime.

- **Numbering is tenant-CRUD.** A tenant-editable numbering scheme per document
  type — prefix, padding width, per-entity and/or per-year reset cadence,
  separator — drives `doc_sequence` + the shared `document.service`. Managed
  under Settings; changing a scheme never renumbers already-issued docs (history
  is immutable), it only affects future allocations.
- **Workflows are tenant-configurable.** Tenants design their own approval
  **hierarchy** in the Universal Event Engine: `workflow` + ordered
  `workflow_step`s, each step declaring **who acts** (`assigned_role_id` /
  capability), **what they may do at that level** (validate / approve / reject /
  skip), and **amount thresholds** (`amount_xaf`) that route or short-circuit
  steps. A module binds an _approvable event_; the tenant decides the levels and
  powers. The backend admin exists (`src/modules/workflow`, MOD-67) — it needs
  the config UI (designer) and the runtime executor.
- **Business rules are tenant settings.** Per-module rules live in `setting`
  (section-scoped) and are editable in Settings — e.g. régie `policy_window_days`,
  quote model (`HT_ON_TOP` vs `TTC`), default VAT/tax code, débours policy,
  period-close locks, reminder cadences. Services must **read the setting**, not
  bake the value in. Add a setting key rather than a constant whenever a value is
  something a tenant might reasonably want to change.

**Definition-of-Done additions:** any numbering, approval step, or business
constant a module introduces must be (a) seeded as a tenant default on provision,
(b) editable via Settings/RBAC, and (c) read at runtime from config — never a
hard-coded literal. Surface each as a Settings screen entry in the screen registry.

### Added to "known gaps to close"

- **Settings surfaces** for numbering schemes and per-module business rules
  (Settings/MOD-70) — CRUD + defaults on provision.
- **Workflow designer UI** + the runtime executor (bind event → build
  `approval_task`s from the tenant's `workflow_step`s → advance on clear).
- **Régie `policy_window_days`** (and similar constants already shipped) should
  move from a code default to a tenant setting.

## §7 Secrets & vendor keys — .env is for boot only

Hard rule: **the only values in `.env` are those required to _start_ the
process** — database connection, JWT secret, Redis URL, port, node env. Nothing
else.

Every **operational / vendor credential** — AI provider API keys (DeepSeek,
Gemini, Groq, OpenAI-embeddings), SMTP, the FX-rate API key, and any future
third-party key — is **stored in the database**, encrypted, and managed through
the security/settings surface:

- **AI vendor keys** live in `ai_vendor_credential` (AES-256-GCM encrypted) and
  are read at call time via `governance.getVendorConfig(client, vendor)`. Read
  APIs never return the ciphertext.
- **Other operational keys** (SMTP, FX, webhooks) live in `setting`
  (section/key/value) and are read via `shared/config/settings`
  (`getSetting`/`getSection`).

Consequences for code:

- A service that talks to an external vendor takes the **tenant client** and
  resolves its key from the DB. It must NOT read `config.*_API_KEY` /
  `groups.ai.*` / `config.SMTP_*`.
- Resolution order is **DB-first, then `.env` as a fallback**. A service reads
  the DB vendor config; if unset, it may fall back to the matching `.env` value;
  if neither is present it degrades gracefully (clear "not configured" error or
  a stub). `.env` is a convenience/last-resort, never the primary source.
- Keys are entered **and connection-tested from the frontend**: every vendor
  surface exposes a "test connection" action (e.g. `POST
/ai/governance/vendors/:vendor/test`) that does a minimal live call and returns
  `{ ok, error }` without persisting anything new.

### Per-purpose email senders (no generic sender)

There is **no single generic mail sender**. Each sending **purpose** — `BILLING`,
`DOCUMENTS`, `NOTIFICATIONS`, `SUPPORT` — has its own **verified identity** in the
`email_identity` table: From address + name + domain, its own SMTP host, and
SPF/DKIM/DMARC verification flags (plus an `is_fallback` identity on
`nmail.praxisls.com`).

A module declares its `purpose` when sending; the identity supplies the From and
transport host. `email.send(client, { to, subject, html, from, replyTo, purpose,
moduleKey })` resolves, DB-first with env fallback:

- **From + host** ← `email_identity(purpose)` → `setting "email".default` → env
- **auth creds** ← `setting "email".default` (`smtp_user/pass`) → `SMTP_*` env

Explicit `from`/`replyTo` always win. When nothing resolves, the send refuses
rather than leaking through a generic mailbox.

## 8. Before you push, and the conventions worth knowing

Moved here from the root `CLAUDE.md` on 16 Dec 2026, word for word, when that file became a one-screen checklist. The checklist keeps one line per rule and points here for the reasons.

### 8.1 What this repository is


Praxis LS is a **white-label, multi-tenant** logistics and OHADA-accounting ERP.
"White-label" is not a marketing word here — it is the property most of the
frontend rules exist to protect. Every colour, every font and every dialog a
tenant sees is supposed to be *theirs*.

### 8.2 Before you push: `npm run ci`

**Not `npm run lint && npx jest`.** That is two of the thirty-odd gates CI runs,
and passing them is not evidence about the other twenty-eight.

```
npm run ci               # every gate that needs no infrastructure, full report
npm run ci --fast        # stop at the first failure
npm run ci --backend     # or --frontend, when you only touched one side
node scripts/ci-local.js --list      # what it runs, and each gate's own command
```

It runs the gates in CI's own order and reports **all** the failures rather than
the first, so five unrelated breakages cost one run instead of five pushes. Read
`scripts/ci-local.js` — its header states exactly what it SKIPS (a live
Postgres, PgBouncer, the Docker build, the Playwright layout gate), so a green
run here is "the gates that need no infrastructure pass" and not a promise.

Two classes of gate are the ones people actually get caught by, because neither
is a test and neither fails while you are working on the thing that breaks it:

- **Generated artefacts drift.** `doc/API_REFERENCE.md` and `doc/ERROR_CODES.md`
  are generated from the code, and `generate-api-docs.js --check` fails when
  they are stale. Adding one `throw new AppError(...)` changes a count in a
  table and reddens `build-test`. The fix is never to edit the file — run
  `node scripts/generate-api-docs.js` and commit what it writes.
- **Cross-cutting gates fire from a file you did not open.** `check:schemas`
  treats any `*.validator.js` that imports `@praxis/shared` as a migrated
  adapter, so ADDING that import to a validator that still declares its own
  shape turns a green file red — the failure is in a file you only added one
  line to. Put the rule in `packages/shared`, or add an `ALLOW_LOCAL_SCHEMA`
  entry in `client/scripts/check-schemas.mjs` with the reason (partly-migrated
  validators are what the hatch is for).

And the older trap, which `npm run ci` also covers: CI's `build-test` runs
`npx jest` across the **entire** backend. A change to a **shared** function — a
service like `foldDetails`, a repo helper, a validator — breaks a suite you did
not name in a targeted `jest <file>` run, so a subset pass reads as green while
CI is not. Running one file is never a substitute for the suite.

### 8.3 Conventions worth knowing

- **Today is the company's, never the server's** (APP-21). The server keeps the world clock, so between midnight and one in the morning in Douala it still says yesterday: a record was dated the day before and, on 1 January, numbered in the old year. The day of a record, its number, its rate or a count of days late is `companyToday(client, entityId)` (`services/documents/numbering.service.js`) in JavaScript and `(SELECT company_today())` in SQL, never `new Date().toISOString().slice(0, 10)` or `CURRENT_DATE`. `tests/unit/company-day-everywhere.test.js` reads the code for both, and names the few days that are not the company's, such as the one in a file name.
- **Validation comes from `packages/shared`**, so the API and the form agree. Do
  not re-declare a validator on one side.
- **Colour comes from tokens**, never from raw Tailwind palette classes. Accent
  *text* is `text-primary-ink`; `text-primary` is a fill.
- **Silent catches carry a taxonomy marker** — see `doc/ERROR_HANDLING.md`.
- **RBAC action is `edit`**, not `update` — the backend spells it that way.
- **Wire every module to the AI.** When you add a module, or change a module's
  reads/writes or their validators, update its `<module>.ai.js` manifest so
  Praxis AI can see and act on it — the assistant's tool catalogue is derived
  *only* from those manifests (`src/services/ai/action-registrar.js` →
  `ai_action_catalogue`). A module with no manifest is invisible to the AI, and
  a manifest that drifts from its service (wrong payload shape, a write that no
  longer passes the actor) advertises a capability the runtime cannot honour.
  See `doc/AI_ARCHITECTURE.md` §2 and the pre-PR checklist in
  `doc/BUILD_CONVENTIONS.md`. A module that genuinely has no AI surface carries
  an explicit `// ai:none` opt-out. (Full analysis + the coverage gate that will
  enforce this: `doc/PRAXIS_AI_AUDIT.md`.)
- **An AI write follows the write contract.** A manifest `write` runs as
  `service(client, payload, actor)` — an inline wrapper that maps the AI's
  snake_case payload to the service's real argument shape *and forwards the full
  actor*: `(c, p, actor) => service.create(c, { data: p, actor })` (or the
  camelCase mapping a service needs). A bare `service.create` reference is not
  allowed for a write — the flat payload lands in the wrong parameter and the
  actor is dropped (audit C1–C3). `tests/unit/ai-write-contract.test.js` enforces
  this and ratchets `src/services/ai/write-contract-baseline.json` (the backlog of
  pre-contract writes) downward only — migrate a write, then delete its key from
  that file.
- **An AI read says what it takes.** A read that needs a fact declares it,
  `schema: asks({ client_id: idFrom("list_clients") })`, and maps it to what its
  service takes. Without it the fact was lost and the answer was another
  question's: one company's result was every company's. Whose things are read is
  `callerId(caller)`, never a `user_id` in the question.
  `tests/unit/ai-read-contract.test.js` and `tests/integration/ai-reads-answer.test.js`
  hold every read to it; the rule is in `doc/AI_ARCHITECTURE.md` §2.
- **A record keeps the day a person last changed it.** `audit()` (`shared/events/emit.js`)
  writes it with the line of the trail, in `record_change`; nothing else does. The registers
  show it in grey and sort by it (everybody who may open them), and a record's own page says
  who did it (`src/modules/record_details`, only for those who hold `approve` there). It
  counts an edit, a status change and something added inside; opening a page, a copy, a
  reminder and an automatic check never count (owner, 30 December 2026).
  - A new kind of record with a register gets one line in `packages/shared/data/record-modules.js`
    and one in `src/shared/records/kinds.js`; what sits inside another record, and an act that
    changes nothing, get theirs in `src/shared/records/change.js`.
  - Pass `partOf: "client:<id>"` to `audit()` when the row written does not say which record it
    belongs to, and `outsider: true` when somebody without an account did it, from a link or a
    portal. An act of nobody (a nightly job) moves no day.
- PR titles must start with a Conventional Commits prefix, because the changelog is
  written from the title. The `PR title` check (`.github/workflows/pr-title.yaml`)
  gates on it and runs again by itself when the title is edited.
- **Turn on auto-merge the moment a PR is open.** Squash, so GitHub merges it
  once the required checks are green:
  `gh pr merge <n> --auto --squash`, or in a cloud session, where `gh pr` is
  refused, `gh api -X PUT repos/tomblakeasaah196/praxis-ls/pulls/<n>/ccr/auto_merge -f merge_method=squash`.
  Nothing else turns it on. It is per PR, not a repository rule: PRs opened
  from one account had it switched on by hand each time, and a PR opened from
  another account (#780) sat green and unmerged. **Not a workflow:** a merge
  made with Actions' own `GITHUB_TOKEN` does not trigger the push to `main`,
  so CI on `main`, and the deploy that waits on it, would silently not run.

### 8.4 Repository shape

```
src               # Node/Express backend (CommonJS)
client            # Tenant ERP — React 18 + Vite + TS (PWA)
platform-console  # Praxis-side admin console — React + Vite + TS
public-web        # Stranger-facing: marketing site + external portal
packages/shared   # Zod schemas shared by API and frontends — one definition each
migrations        # SQL, numbered; see the CI gates on numbering and reversibility
doc/              # PRD, OHADA knowledge base, architecture and frontend guides
```

Node 20 (`.nvmrc`), npm. Backend lint and tests run from the repo root; each
frontend app has its own toolchain and is linted, tested and built separately in
CI.

### 8.5 Where the checks run: this PC, a worktree, a cloud session

The push check (`.githooks/pre-push`, `scripts/ci/pre-push.js`) is turned on by
`npm ci` or `npm install` at the repository root: the `prepare` script sets
`core.hooksPath` to `.githooks`. Nothing is set up per machine. It does nothing
in GitHub Actions, in a Docker build or outside a git checkout, and it leaves
alone a `core.hooksPath` somebody else set (it says so).

It runs on Windows and Linux alike. It picks the gates from the files the
branch changes against `origin/main` (`scripts/ci/areas.js`, the mapping CI
uses too), and runs fast forms of the slow ones: the lints first, then the
tests that import a changed file and those that READ files as text (the tests
that scan the source for a forbidden call or a missing wording), which no import
graph finds. A gate that cannot run where
you are, because an app's packages are not installed there or a worktree uses
another checkout's `@praxis/shared`, is SKIPPED with one line saying why and
what makes it run. It is never failed for that and never skipped silently, and
CI still runs it on the pull request. The checks that need Postgres, Docker or a
browser are not in the hook at all: they stay with CI, and `npm run ci` lists
them as not run.

Git tells a hook where the repository is (`GIT_DIR`), and in a worktree that
misleads any command run from inside an app's folder. The checks are started
without it (`forChecks` in `scripts/ci/local-env.js`), and the prose check, the
one it blinded, now fails when git names it no file: nothing read is not nothing
wrong.

**A git worktree on Windows.** Run `node scripts/ci/link-worktree.js` once. It
links the main checkout's packages one by one, with `@praxis/shared` pointing at
the worktree's own copy (one link to the whole folder brings the main
checkout's, which the server's boot check refuses).

**A claude.ai/code cloud session.** The environment's setup script must install
the root and each app, so the hook is there and every gate can run. Paste this
into the environment's setup script (it runs from the repository folder):

```bash
npm ci --no-audit --no-fund
npm ci --no-audit --no-fund --prefix client
npm ci --no-audit --no-fund --prefix platform-console
npm ci --no-audit --no-fund --prefix public-web
git fetch --quiet --no-tags origin main
```

The first line also turns the push check on. The last gives the hook `main` to
compare with; without it the hook fetches `main` itself on the first push. If
the environment's network access is limited, it must allow the npm registry.

### 8.6 The language of papers

The admin console allows each company English, French or both for each of four
families of papers: official, staff, business and internal (the company's page,
"Languages of Papers"; `paper_language`, migration 15960). With both allowed
nothing changes anywhere. With one, no screen offers a choice and nothing goes
out in the other.

**A new kind of paper.** Add it to
`src/services/documents/templates/families.js`. If a client, a supplier or a
bank reads it, it is business; if only the company's own people read it, it is
internal. A chat adds such a line itself, and asks the owner when neither clearly
fits, or when the paper is official or staff (owner, 27/12/2026).
`npm run check:families` fails until the line is there, for a template, for a vault document type and for a
file that prints a page without either. `--list` prints every paper by family.

**Where the language is decided.** `services/documents/paper-language.js`, and
nowhere else:

| You are writing | Ask |
|---|---|
| A paper drawn by the document engine | nothing: `resolveDocLanguage` already does |
| A page printed any other way, or the email or signing page that carries a paper | `fixed(client, "DOC_TYPE", recordLanguage)`: one language, or null when you choose as before |
| An email to the same readers with no paper in it | `fixedInFamily(client, "BUSINESS")` |
| A record that stores its own language | `fixed` when it is created, `assertAllowed` when it is changed |
| A screen that offers a language | `usePaperLanguage("DOC_TYPE")` or `useFamilyLanguage("BUSINESS")` in `client/src/lib/paper-languages.ts`: no control when `only` is set |

A record that already carries a language keeps it: what was agreed in French is
printed in French, whatever the company allows now.
