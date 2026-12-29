# Praxis LS — AI Knowledge & Self-Learning Layer

**Goal:** a per-tenant assistant that _knows_ (a) the company's own records, (b) how the product works, and (c) the OHADA/tax domain, and can **carry out tasks** through governed, permission-bound actions. Read alongside `doc/DB_ARCHITECTURE.md`.

## 1. Two corpora, strict isolation

Vectors are split so tenant data never crosses tenants, while non-sensitive shared knowledge is stored once:

| Corpus            | Lives in                                                                                  | Holds                                                                                                                        | Who sees it                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Tenant corpus** | each tenant DB, in LIVE and in TEST separately (`ai_document`/`ai_chunk`, migration 0400) | the **company memory**: eight kinds of card (§2.4), and the mail threads the mailbox searches by meaning                     | only that tenant, only that environment, and only a reader who holds the view right of the card's module (§5) |
| **Global corpus** | platform DB (`platform.ai_source`/`ai_document`/`ai_chunk`, migration 0040)               | the **shared knowledge base**: documents only, from a list (§2.1). No source code, no table structure, and no company's name | all tenants (read-only)                                                                                       |

A query embeds once and searches **tenant corpus ∪ global corpus**. The tenant side is cut to the reader BEFORE anything is scored: the company's memory switch, the kinds of card the reader's rights reach, and the card's confidentiality tag are all in the query (§5).

## 2. What the AI learns (knowledge sources)

1. **Documents: the shared knowledge base.** A list of `doc/` files in `src/services/ai/knowledge/documents.js`, in three groups (owner decisions, 24/12/2026): **product** (the OHADA/SYSCOHADA and tax base, the glossary, the guides to a feature), **developer** (conventions, architecture, the engineering guide of a feature) and the **Help Center's chapters** in English and French. This is where the accounting rules (débours, §23 invariants, tax codes) become retrievable knowledge.
   - **Left out:** audits, reviews and plans; deployment, operations and security notes; anything written about one company; what is generated from the code; a guide marked superseded; test data. A new file in `doc/` is out until it is added to the list.
   - **No document names a company.** Several kept documents were written with one company in mind. The collector is given the names the Help Center's gate refuses in a chapter (`scripts/check-guide.js` `tenantNames`) and writes "the company" in their place; an email address written as an example is masked too. `tests/unit/ai-knowledge-documents.test.js` holds every collected document to it.
2. **The source code, the screen sources and the table structure are not stored.** They were, until 24/12/2026: some five thousand sources that nothing read (retrieval took documents only, audit A4: raw code and schema are why an answer drifts into snake_case and "database language"), and the screen sources were refused by the database, which made every re-index end in failure. The next re-index removes what is stored.
3. **The screens and the tools are known by name, not by recall.** The screen registry and the module names tell the assistant what a tool is called in English and French (§7); they are read at run time, never embedded as knowledge.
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

5. **The texts of Learning** (laws and regulations) are in neither corpus. They have their own passages, found by `find_in_learning`, which opens a page and quotes it and never explains it: [DOCUMENT_LIBRARY §12](DOCUMENT_LIBRARY.md). A re-index does not touch them.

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

The global corpus follows the release: **the deploy refreshes it** (`scripts/deploy.sh`, once the build is live and recorded). The documents are `doc/` files; the production image carries the Help chapters and none of the others (`.dockerignore`), so the deploy mounts the server checkout's `doc/` read-only over the image's and runs the re-index there. It is limited to ten minutes and can never fail a deploy: a failure prints a line, and a run cut short carries on at the next deploy (a source's fingerprint is written last, so a half-written document is never taken for done).

A re-index **stores what it finds and keeps what is listed**. Run inside the image without the mount it finds the chapters alone, reports the others as not here and leaves their stored copies as they are; run where there is no document at all it stores and removes nothing.

- **`scripts/ai/reindex.js --global`** stores the listed documents and removes every other stored source (the code, screens and table structure of an older run; a document taken off the list). Content hash per source; only changed documents re-embed, so a release that touches none costs nothing. A full first run is 86 documents, about 830,000 tokens: under two US cents. A document that cannot be stored is named and skipped, and the run exits 1 after doing the rest.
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
src/services/ai/knowledge/documents.js       the shared knowledge base: the listed documents, with no company's name
src/services/ai/knowledge/entity-cards.js    tenant rows → cards: the eight lookups, each with the right its reader needs
src/shared/db/savepoint.js                   one lookup or one card failing inside a transaction does not poison the next
src/services/ai/memory-access.js             is the memory on, and which kinds may this reader be handed
src/services/ai/ingest.service.js            embed + upsert (tenant | global), changed only; refreshTenantMemory
src/services/ai/retrieval.service.js         query → exact vector search (tenant ∪ global), cut to the reader; two pools (knowledge / tenant) with separate budgets
src/services/ai/tool-access.js               the tools one person is handed, and what the model is told about the areas their role does not reach
src/services/ai/tool-selection.js            which of them a turn is offered: the core, the words (English and French), the meaning
src/services/ai/tool-meaning.js              the tools nearest a question by meaning (platform.ai_tool_passage, migration 0151)
src/services/ai/orchestrator.service.js      recall + function-calling + Zod gate + execute + log
src/jobs/handlers/ai-memory-refresh*.js      the fifteen-minute refresh, per company and environment
src/jobs/handlers/ai-tool-index.js           the tools' vectors, embedded once per release
scripts/ai/reindex.js                        the same pass by hand, and the global corpus
```

**What keeps the lookups honest.** `tests/unit/ai-memory-lookups.test.js` checks every lookup's tables and columns against the migrations on every run (the same replay as `scripts/db/check-query-columns.js`, whose baseline no longer excuses anything in `entity-cards.js`). `tests/integration/ai-memory-lookups.test.js` runs every lookup, a refresh and the search against the real schema CI builds from every migration, and CI checks by name that it did not skip.

## 7. Which tools a turn is offered

The catalogue holds several hundred actions (661 on 24/12/2026). A turn is offered 64 of them, and only from what the person may run.

**The person's rights come first** (`tool-access.js`). The catalogue is cut by the same rule that is checked when a tool runs (`action-authz`: the module switch, the CEO, the grant), so a tool is never offered to someone who would be refused it. Until 24/12/2026 every tool was offered to everyone and the refusal came at the end. The model is also told, by name, which areas the person's role does not reach, and which they may look at but not change, so "show me this month's payroll" is answered "your role does not give you access to Payroll" and not with a guess. The check when a tool runs is unchanged: the offer is advisory, the run is the lock.

**Then the words, in two languages** (`tool-selection.js`). A tool is named and described in English, and the choice used to be made on those words alone: "le bon de livraison" was offered no delivery note tool, and an accented word was cut in two. A tool now answers to:

- the one synonym list (`packages/shared/schemas/search.js`, the words ⌘K and the Help Center understand): a run of words it knows is read as one thing, longest first;
- its screen's French title and other names (the screen registry);
- its module's name and one-line description, English and French (`@praxis/shared` `moduleNames`).

None of these is a list of its own, so a renamed screen renames what its tools answer to.

**What the question names is offered whatever the conversation was about.** The ranking reads the question and the conversation so far as one text, which is what finds the tool a bare "yes, go ahead" is about. It also meant that, a few turns into a conversation about invoices and payroll, the tools of a dossier the person now asked about ranked under those of the earlier turns, and out. A word of the question that is in a tool's own name or its screen's, for at most 40 of the person's tools, names those tools, and they are offered straight after the core. A verb ("create", "set") or a general word ("request", "client") names nothing, and a word found only in a description is a mention, not a name.

**Then the meaning** (`tool-meaning.js`), for up to 16 of the last places, never the place of a core tool or of one the question names. What each tool is, with its screen and area in both languages, is embedded once per release into `platform.ai_tool_passage` (hash, model, vector; no text) by the worker's `ai-tool-index` schedule, at boot and every fifteen minutes, as the Help Center's index is. A question is not embedded a second time: the vector the knowledge search already has is reused, and kept nowhere. The lookup is exact (a few hundred rows, no vector index). Without an embeddings vendor, or before the first tick, the words choose alone.

Cost: about 65,000 tokens for the whole catalogue, once, then only the tools a release rewords. Nothing per question.
