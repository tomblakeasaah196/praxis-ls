# Praxis LS — AI Knowledge & Self-Learning Layer

**Goal:** a per-tenant assistant that _knows_ (a) the entire tenant database, (b) the platform, (c) the codebase, and (d) the OHADA/tax domain — and can **carry out tasks** through governed, permission-bound actions. Read alongside `doc/DB_ARCHITECTURE.md`.

## 1. Two corpora, strict isolation

Vectors are split so tenant data never crosses tenants, while non-sensitive shared knowledge is stored once:

| Corpus            | Lives in                                                                                  | Holds                                                                                                                 | Who sees it                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Tenant corpus** | each tenant DB, in LIVE and in TEST separately (`ai_document`/`ai_chunk`, migration 0400) | the **company memory**: eight kinds of card (§2.4), and the mail threads the mailbox searches by meaning              | only that tenant, only that environment, and only a reader who holds the view right of the card's module (§5) |
| **Global corpus** | platform DB (`platform.ai_source`/`ai_document`/`ai_chunk`, migration 0040)               | the **codebase**, the **platform schema**, and the **domain docs** (OHADA KB, PRD, RBAC) — none of it tenant-specific | all tenants (read-only, non-sensitive)                                                                        |

A query embeds once and searches **tenant corpus ∪ global corpus**. The tenant side is cut to the reader BEFORE anything is scored: the company's memory switch, the kinds of card the reader's rights reach, and the card's confidentiality tag are all in the query (§5).

## 2. What the AI learns (knowledge sources)

1. **Database schema (structure).** Introspect `information_schema` + our catalogs → one **schema card** per platform table → global corpus. A company's own copy of the table structure is no longer stored: it was the same for every company, and it was database language in an operator's answer (audit A4). The refresh removes what an earlier release left.
2. **Codebase.** Walk `src/`, `migrations/`, `scripts/`, `doc/` → chunk by file/section → global corpus. Lets the AI explain and reason about the system it runs inside.
3. **Domain docs.** The OHADA/Tax KB, PRD, RBAC journey → global corpus. This is where the accounting rules (débours, §23 invariants, tax codes) become retrievable knowledge.
4. **Tenant business data (contents): the company memory.** One short **card** per record, for eight kinds only (owner decision, 23/12/2026):

   | Kind                          | Card holds                                                           | Right needed to be handed it |
   | ----------------------------- | -------------------------------------------------------------------- | ---------------------------- |
   | `dossier` (operations file)   | reference, title, client name, route                                 | MOD-29 view                  |
   | `client`                      | name, trading name, reference, city and country                      | MOD-03 view                  |
   | `supplier`                    | name, trading name, reference, city and country                      | MOD-04 view                  |
   | `lead`                        | company name, reference, country                                     | MOD-20 view                  |
   | `dict` (billing item)         | code, label in English and French, category                          | MOD-05 view                  |
   | `account` (chart of accounts) | code, label in English and French, class                             | MOD-06 view                  |
   | `entity` (our own companies)  | what the letterhead prints: legal form, share capital, incorporation | MOD-01 view                  |
   | `entity-registration`         | that a registration exists, where, until when. **Never its number**  | MOD-01 view                  |

   A name card holds **no status, no money and no tax number**. Everything else (invoices, delivery notes, costings, payroll, contracts, treasury, journal entries, and the current state of the eight kinds above) is read LIVE through the `<module>.ai.js` tools, with the reader's own rights. A card is for recalling a half-remembered name; a tool is for a fact.

   Why so few: this file once carried 36 lookups. Run against a real company for the first time on 23/12/2026, 26 of them named a table or a column that does not exist, and the first failure stopped the rest, so no company had a card. A status or a total in a card is also stale the moment the record moves, and a card has no per-record rights. The lookups live in `src/services/ai/knowledge/entity-cards.js`; table and column names are taken from the migrations, cited beside each one, and checked twice (§6).

## 3. Vectors vs function-calling (the division of labour)

- **Vectors (recall):** semantic "what/where/which" over the docs and the company's cards. Fuzzy, cross-referenced, good for grounding.
- **Function-calling (truth):** exact, current values (a balance, an overdue list, today's FX) fetched live through whitelisted typed functions that run **with the calling user's permissions**. Freshness and authority come from here.
  The assistant plans with recall, then calls functions for authoritative data, then acts.
- **Every search is exact.** `retrieval.service.js` scores every row the caller may be handed and returns the nearest; it does not answer from the vector index. Both indexes (tenant 0400, platform 0040) are ivfflat with 100 lists created on an empty table, so their lists were drawn from no data and a query reads one in a hundred. Measured locally on 24/12/2026: once Postgres had statistics for the table, a company of 391 cards returned none of the five nearest cards, and the knowledge base none or one of the eight nearest passages. An approximate index also picks its candidates before the reader's filter is applied. The exact search costs 2 to 5 ms for a company and about 30 ms for the knowledge base.

## 4. Self-learning (how the corpus stays current)

**The company memory refreshes itself every fifteen minutes** (owner decision, 23/12/2026). The worker queues one pass per company and per environment (`jobs/handlers/ai-memory-refresh-scheduler.js` → `ai-memory-refresh.js` → `ingest.refreshTenantMemory`):

1. Memory off for the company → the pass costs one query and does nothing else.
2. Every lookup runs. **One that fails never stops the others**: it is logged as an error with its name, raised as a fault when it needs a code fix, and listed in the pass's report. The cards that kind already has are left alone.
3. Each card is compared with its stored copy (one fingerprint computed by the database). **Only new and changed cards are embedded.** A pass with nothing changed makes no vendor call.
4. A changed card is embedded BEFORE its old copy is touched. If the embeddings service is down, paused or not configured, the old card stays and the card is tried again on the next pass.
5. Cards whose record is gone are removed, and so is every card of a kind that is no longer kept.

TEST's memory is built from TEST's records and LIVE's from LIVE's, each in its own schema. Nothing is refreshed "on write": the event-driven handler this section used to describe (`reembedEntity`) was never called by anything and is gone.

Cost: a first fill is about 12,000 tokens per environment for a company with the standard dictionary and chart of accounts (391 cards), well under one US cent. After that only what changed.

Mail threads are embedded by the mailbox as they sync (`mail/assist/semantic.service.js`), through the same `ingestTenantCards`, so an unchanged thread is not embedded again either.

The global corpus is filled by hand:

- **`scripts/ai/reindex.js --global`** builds the codebase, the docs and the platform schema cards. Content hash per source; only changed sources re-embed. A source that cannot be stored is named and skipped, and the run exits 1 after doing the rest.
- **`scripts/ai/reindex.js --tenant=<slug> [--env=live|sandbox]`** runs the same pass as the worker, at once, and prints every lookup with what it found. Never needed to keep a company current.

## 5. Governance (unchanged rules, enforced here)

- **EMV toggle:** the whole surface is gated by `feature_state`: `ai.assistant` (UI), `ai.assistant.backend` (server actions), `ai.vectorization` (the company memory). The assistant is off by default. The memory **follows the assistant** (seed 91993): on by default and dependent on `ai.assistant.backend`, so switching a company's assistant on brings its memory with it, and a company can still switch the memory alone off.
- **Memory off means off in both directions:** nothing of the company is embedded, and nothing already stored is read (`services/ai/memory-access.js`). Retrieval used to check nothing.
- **The AI never exceeds the user.** A card is handed to a reader only when the authorisation rule the tools use (`action-authz`) would let them run a read on the card's module: the same grants, the same CEO rule, the same refusal when the module is switched off for the company. No reader, no cards. The confidentiality tag is still applied, but it is no longer the check: until 23/12/2026 every caller had the same tag (`normal`; `req.aiAllowed` was read and never set), so a person with no right on clients was handed client cards. Actions run with the caller's RBAC and are Zod-gated (≤2 self-correct → manual form). Human confirmation before anything writes/sends.
- **Mail threads are never served to the assistant's grounding.** They share the tables, but who may read a thread depends on the mailbox, its members and its shares, which a kind cannot express. The mailbox's own search names that kind and proves each hit.
- **Redaction before egress, in two classes:** text that is persisted, indexed or client-facing (the summariser, the embeddings vendor, the proposal generator) is strictly masked; the caller's own authorised data on its way into one prompt keeps its amounts, references and contact details, because a model asked to report a figure it was never shown will invent one. Payment instruments and government identity numbers are masked on both. See `doc/AI_ARCHITECTURE.md` §6 (audit A1/F3).
- **Everything logged:** prompts/metadata/cost → `ai_usage_ledger`; executed actions → `immutable_ledger`. Per-tenant spend caps (`ai_budget_period`).
- **Provider routing:** DeepSeek (reasoning/agent) primary → Gemini fallback; OpenAI-compatible embeddings; Whisper/Groq for voice. Keys per tenant where billing separates.

## 6. Components (this build)

```
migrations/platform/0040_ai_knowledge.sql   global corpus (ai_source/ai_document/ai_chunk)
src/services/ai/embeddings.service.js        embed text → vector (dim from env)
src/services/ai/llm.service.js               chat + function-calling (DeepSeek→Gemini)
src/services/ai/chunker.js                   deterministic text splitter (+ content hash)
src/services/ai/knowledge/schema-introspect.js   DB → schema cards
src/services/ai/knowledge/codebase.js        repo/docs → chunks
src/services/ai/knowledge/entity-cards.js    tenant rows → cards: the eight lookups, each with the right its reader needs
src/services/ai/knowledge/savepoint.js       one lookup or one card failing inside a transaction does not poison the next
src/services/ai/memory-access.js             is the memory on, and which kinds may this reader be handed
src/services/ai/ingest.service.js            embed + upsert (tenant | global), changed only; refreshTenantMemory
src/services/ai/retrieval.service.js         query → exact vector search (tenant ∪ global), cut to the reader; three pools (knowledge / tenant / codebase) with separate budgets, codebase off by default
src/services/ai/orchestrator.service.js      recall + function-calling + Zod gate + execute + log
src/jobs/handlers/ai-memory-refresh*.js      the fifteen-minute refresh, per company and environment
scripts/ai/reindex.js                        the same pass by hand, and the global corpus
```

**What keeps the lookups honest.** `tests/unit/ai-memory-lookups.test.js` checks every lookup's tables and columns against the migrations on every run (the same replay as `scripts/db/check-query-columns.js`, whose baseline no longer excuses anything in `entity-cards.js`). `tests/integration/ai-memory-lookups.test.js` runs every lookup, a refresh and the search against the real schema CI builds from every migration, and CI checks by name that it did not skip.
