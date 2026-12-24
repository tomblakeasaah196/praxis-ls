# AI-Readiness — a build rule, not a phase

The AI layer (Phase 4) is built on one promise from `doc/AI_ARCHITECTURE.md`:
**"the app is the AI's toolbox" — AI capability == app capability, with zero
drift.** That promise only holds if the metadata the AI needs is produced _as
each module and screen is built_, not retrofitted at the end. So the following
are required of every feature we ship from now on, regardless of phase.

## Rule 1 — every module ships a `<module>.ai.js` manifest

The "seventh file" in a module folder (`src/modules/<group>/<module>/`). It
declares the module's AI surface — read tools (auto-approved) and write tools
(Zod-gated, RBAC-checked, confirmation-gated). The action registrar upserts it
into `ai_action_catalogue` and builds the executor map, so adding/removing a
module updates the AI's tools automatically.

Exemplar: `src/modules/finance/journal_entry/journal_entry.ai.js`. Shape:

```js
module.exports = {
  entity: "journal_entry",
  module_key: "MOD-55",
  screens: ["dashboard"], // screen ids from the registry (below)
  reads: [{ key, service, describe }],
  writes: [
    { key, service, schema, permission: { module, action }, confirm, describe },
  ],
};
```

`permission` uses the real RBAC shape `{ module, action }` that
`middleware/rbac.js` enforces — the AI never exceeds the calling user.

## Rule 2 — every screen is declared in the UI screen registry

`client/src/app/screen-registry.json` is the canonical map the AI uses to _know
the UI_: each screen -> route -> `module_key` -> purpose -> reachable
`action_key`s. When you add a `<Route>` in `client/src/app/app.tsx`, add its
screen entry. `client/src/app/screen-registry.ts` is the typed accessor the
frontend imports (nav/breadcrumbs) — the JSON stays the single source of truth.

This is what lets the assistant navigate and guide ("where do I raise an
invoice?"), power per-module beck-and-call, and deep-link an action card to the
right screen — which raw component text cannot do.

**It is also what ⌘K searches, and it is now checked against the code**
(meeting 6, PR 4 — G5). Besides `screens[]`, the registry carries:

- `title_fr` (required) and `synonyms` (optional) on every screen — the palette
  finds a page by either language and by the shared synonym list in
  `packages/shared/schemas/search.js` ("devis", "cotation" → Quotations);
- `hubs[]` — the area landing pages (`/sales`, `/finance`…). Deliberately NOT in
  `screens[]`: route-access and the ribbon read `screens[]`, and a hub is gated
  by its sections, not by one module (see `lib/route-access.ts`);
- `redirects[]` — old addresses that still work (`/commercial/quotations`);
- `section_hubs[]` — a hub that keeps its sections in its own component (Smart
  Comms);
- `tabs[]` — every URL-addressable 360 tab (a `useUrlTab` value), with the
  record types it is a tab of, so "Contacts" opens a client on that tab;
- `app: "public-web"` on the public surfaces this app does not route.

Records are not in the registry: each module that has them declares a
`<module>.search.js` provider next to its `.ai.js` (gated on the module's `view`
grant, run on the request's LIVE or TEST connection, bounded).
`scripts/check-search-registry.js` (`npm run check:search`, in `npm run ci` and
CI) fails on a `<Route>`, hub section or tab with no entry, on a module with
records and neither a provider nor a `// search:none <reason>`, on an entry the
code no longer has, and on a page without its French title.

## Rule 3 — the assistant knows the screens by their names, in both languages

The screen registry is the assistant's map of the UI, read at run time and
never stored as knowledge:

- **Choosing tools.** `src/services/ai/tool-selection.js` reads each screen's
  `title_fr` and `synonyms`, so a tool is found by what its screen is called in
  English and in French (with the one synonym list and the module names of
  `@praxis/shared`). A screen's `actions` are what tie a tool to it.
- **Citing sources.** `src/services/ai/answer-sources.js` links an answer to the
  screen its tool is reached from.

The shared knowledge base is **documents only** (`knowledge/documents.js`, a
list). Until 24/12/2026 the re-index also walked `client/src` and stored a card
per screen; nothing read them, and the database refused their kind.
`scripts/ai/reindex.js --global` rebuilds the knowledge base; the deploy runs
it after each release, with the server checkout's `doc/` mounted.

## Why now

The knowledge/orchestrator services today are thin scaffolds and there are few
manifests, so the catalogue is nearly empty. That's fine for Phase 4 timing —
but the _conventions_ above cost minutes per module now and save a massive
retrofit later. Treat a module without its `.ai.js`, or a route without a screen
entry, as incomplete.

## Checklist (Definition of Done for any module/screen)

- [ ] `<module>.ai.js` present; reads/writes point at real services; writes carry
      a Zod schema + `{ module, action }` permission + `confirm`.
- [ ] Every new route has a `screen-registry.json` entry (route, module_key,
      purpose, actions, title_fr); every new `?tab=` tab a `tabs[]` entry; every
      new module with records a `<module>.search.js` or `// search:none <reason>`
      — `npm run check:search` checks all three.
- [ ] `node scripts/ai/reindex.js --global` picks up the new cards (idempotent).

## Rule 4 — respect the per-tenant AI toggle (EMV)

AI is a **per-tenant feature**, off by default. Three feature flags gate it
(in `feature_catalogue`, projected into each tenant's `feature_state` by
`provisioning.projectFeatures`, flipped per tenant via a
`tenant_feature_override`). The two assistant flags are seeded `off`. The
memory flag **follows the assistant** since seed 91993 (owner decision,
23/12/2026): `on` by default and dependent on `ai.assistant.backend`, so it is
off for a new company, comes on when that company's assistant is switched on,
and can still be switched off alone:

| Flag                   | Gates                      | Enforcement point                                                                              |
| ---------------------- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| `ai.assistant`         | the assistant **UI**       | frontend hides the assistant; AI screens set `requires_feature` (below)                        |
| `ai.assistant.backend` | agentic **server actions** | the assistant route is feature-gated (module-loader `requireFeature`) — **wired**              |
| `ai.vectorization`     | the **company memory**     | off → nothing embedded AND nothing stored is read (`services/ai/memory-access.js`) — **wired** |

Requirements that follow from this:

- **Runtime routes** that expose an AI surface must declare `feature: "ai.*"` in
  their route export so the module-loader gates them. (`ai/assistant` does.)
- **The memory honours `ai.vectorization` in both directions.** The refresh
  job, `scripts/ai/reindex.js` and the mailbox's ingest skip a tenant whose flag
  is `off`, and retrieval does not read that tenant's stored cards either. See
  `doc/AI_KNOWLEDGE.md` §4 and §5.
- **AI-dependent screens declare `requires_feature`** in the screen registry
  (e.g. an assistant panel → `"requires_feature": "ai.assistant"`), so the
  frontend and the AI's own screen map both know it only exists when AI is on.
- The orchestrator only offers actions from `ai_action_catalogue` where
  `ai_enabled = true`, and every call/write is logged to `ai_usage_ledger` /
  `immutable_ledger` — unchanged, but restated so it isn't dropped.

### Known Phase-0-era gaps (flagged, not yet fixed)

- `src/modules/ai/governance` and `src/modules/ai/insights` **fail to load** at
  boot: they `require("../../config/database")` (wrong depth — should be
  `../../../config/database`) and export a bare router instead of
  `{ basePath, feature, router }`, so the module-loader skips them. Their
  `requirePermission("ai_governance" | "ai_insights", …)` also use module keys
  that aren't in `module_catalogue`, so they'd 403 for non-CEO users. These are
  Phase-4 AI admin surfaces; fix (path + export shape + real module keys + an
  `ai.assistant` feature gate) when the AI layer is built.
