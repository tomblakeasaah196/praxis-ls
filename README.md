# Praxis LS: Multi-Tenant Logistics ERP

**Praxis LS** (Praxis Logistics Solutions) is a white-label, multi-tenant ERP for
logistics operators in the OHADA/CEMAC region: freight forwarding, customs
clearance, warehousing and fleet, built on a native OHADA/SYSCOHADA accounting
core. It is a product of **JBS Praxis Limited**, registered in Nigeria.

Every tenant runs Praxis under its own name, colours, fonts and documents, in
English and French, with its data in its own PostgreSQL database.

Some older files and identifiers still carry the working name **SmartLS**, from
the system Praxis was first built to replace. The product is Praxis LS.

---

## 1. What the product covers

| Area | What it holds |
| ---- | ------------- |
| Finance & accounting | Chart of accounts, journal entries, general ledger, proforma and final invoices, credit notes, receivables, debt, assets, tax declarations, financial statements, treasury, reconciliation |
| Logistics operations | Operations files (the dossier), transit orders, shipments and containers, milestones, itineraries, delivery notes, public tracking, service types |
| Costing & commercial | Project costing, cost tracking, cash requests, advances (régie), dossier reconciliation, quotations, margin and extra-charge simulators, pricing variance |
| Warehouse (WMS) | Inbound, locations, inventory, outbound, equipment, cycle counts |
| Fleet | Vehicles and their compliance, drivers, dispatch, fuel, work orders, incidents |
| Procurement | Purchase requests, purchase orders, goods received, supplier invoices |
| Sales & CRM | Leads, meetings, inbound intake, quote requests, company profile, success stories |
| HR | Vacancies and candidates, contracts, onboarding, attendance, leave, appraisals, training, discipline, succession, payroll, employee papers |
| Master data | Corporate entities, clients, suppliers, employees, currencies and rates, tax jurisdictions, legal forms, financial dictionary |
| Document vault | Document storage, signatures (drawn, uploaded or wet), QR document verification, compliance checks, reports |
| Smart Comms | Shared mailboxes with triage and AI drafting, in-app calls |
| Praxis AI | An assistant that reads and acts across the modules, only within the user's own access |
| Workspace | My Workspace (tasks, calendar, today), dashboards and KPIs, notifications, ⌘K search across every page, tab and record |
| Help Center | The product's own guide: chapters with pictures of the real screens and training videos, searchable from ⌘K and Praxis AI |
| Public web & portal | Marketing site, client portal, careers and public tracking, served per tenant |
| Platform console | Praxis-side administration: tenants, AI providers, monitoring, error capture, help videos |

Every module is permission-gated per role and action, and a person is only
offered what they may open.

## 2. Repository layout

```layout
src               # Backend: Node.js 20 + Express (CommonJS). 29 module areas under src/modules
client            # The tenant ERP: React 18 + Vite + TypeScript, installable PWA
platform-console  # Praxis-side admin console: React + Vite + TypeScript
public-web        # Public site and external portal: React + Vite + TypeScript
packages/shared   # Zod schemas shared by API and frontends, one definition each
packages/brand    # Brand tokens, consumed by every surface
migrations        # Numbered SQL migrations
ops-server        # The ops server: backups, monitoring and the live standby copy
scripts           # Deploy, CI gates, local setup, video and Help Center tooling
doc               # Architecture, accounting, frontend and operations guides
```

Package manager: **npm** (Node 20, see `.nvmrc`). Each frontend app has its own
toolchain and is linted, tested and built separately.

## 3. Stack

| Layer | Choice |
| ----- | ------ |
| Frontend | React 18, Vite, TypeScript, PWA with push notifications |
| Backend | Node.js 20, Express, Zod validation shared with the frontends |
| Database | PostgreSQL, **one database per tenant**, with `live` and `sandbox` schemas inside it; pgvector for AI recall |
| Cache & jobs | Redis, BullMQ |
| Realtime | Socket.IO with the Redis adapter |
| Documents | Headless Chromium for PDFs, plus Excel, Word and QR/barcode generation |
| Storage | AWS S3 compatible object storage |
| Sign-in | Argon2 passwords, two-factor codes and passkeys |
| AI | Provider chain chosen in the platform console: Claude with Gemini as fallback, DeepSeek available; Groq and Gemini for voice; OpenAI-compatible embeddings |
| Hosting | Docker images on self-managed servers; an ops server keeps a live standby copy of every database |

## 4. Multi-tenancy

- **Isolation by database.** Each tenant has its own PostgreSQL database, so
  cross-tenant access is impossible by construction and each tenant can be
  backed up, restored or handed its own database on its own.
- **Test and Live.** Each tenant database holds a `live` and a `sandbox`
  schema. The Test/Live switch in the top bar moves between them; the sandbox
  is reseeded on a schedule and never writes back to live.
- **Tenant resolution** is by subdomain (`<tenant>.praxisls.com`); no query
  runs without a resolved tenant.
- **White-labelling:** company name, logos, colour tokens, fonts, document
  numbering and the PWA manifest are per tenant.

Detail: `doc/DB_ARCHITECTURE.md`.

## 5. Working on this repository

Before you push, read the one-screen checklist in **`CLAUDE.md`**: `git push` runs the gates for what you changed, and this runs every gate CI runs:

```
npm run ci
```

The rules that most often catch people, each enforced by a gate:

| Rule | Gate |
| ---- | ---- |
| No `window.confirm`, `alert` or `prompt`: use `useConfirm()`, `usePrompt()`, `<Callout>` or a toast | `praxis/no-native-dialogs` (ESLint) |
| Dates read day-first: `<DateField>`, never a native date input | `npm run check:dates` |
| Uploads go through the upload engine, with preview, progress and compression | `praxis/no-raw-upload` (ESLint) |
| Every page, tab and record is registered for ⌘K search | `npm run check:search` |
| Supporting text sits behind an ⓘ; chrome is Title Case; no em dashes | `npm run check:prose`, `npm run check:dashes` |
| A link or button is only offered to a role that can use it | `npm run check:access` |
| A screen the Help Center covers does not change without its chapter | `npm run check:guide` |
| Whoever adds a text adds its French (`doc/TRANSLATION_GUIDE.md`) | `npm run check:french` |
| Colours come from tokens, never raw palette classes | `npm run check:palette` |

Every module with records is wired to Praxis AI through its `<module>.ai.js`
manifest (`doc/AI_ARCHITECTURE.md`).

## 6. Documents (`doc/`)

| Topic | Document |
| ----- | -------- |
| Local setup | `SETUP.md` |
| Database and tenancy | `DB_ARCHITECTURE.md` |
| Accounting and tax (OHADA) | `OHADA_KB.md` |
| Original functional specification | `SmartLS_PRD_Master_Functional_Spec_v2.md` |
| Frontend (the one frontend document) | `FRONTEND_GUIDE.md` |
| Build conventions and pre-PR checklist | `BUILD_CONVENTIONS.md` |
| Praxis AI | `AI_ARCHITECTURE.md` |
| Errors | `ERROR_HANDLING.md`, `ERROR_CODES.md` (generated) |
| API | `API_REFERENCE.md` (generated) |
| Deployment | `DEPLOYMENT.md` |
| Standby copy and takeover | `STANDBY.md`, `STANDBY_RUNBOOK.md` |
| Help Center | `HELP_CENTER.md`, chapters in `manual/` |
| Training videos | `TRAINING_VIDEOS.md` |
| Brand | `BRAND_GUIDELINES.md`, `BRAND_GLOSSARY_FR_EN.md`, `TRANSLATION_GUIDE.md` |
