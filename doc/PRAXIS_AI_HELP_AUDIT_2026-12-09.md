# Praxis AI · Help Center audit (09/12/2026)

The area chat for **Monitor: Praxis AI** (`doc/HELP_CENTER.md` §13). Scope: the full page `/ai`
(`client/src/features/ai/`), the side drawer every screen opens (`client/src/components/praxis-drawer.tsx`
and `client/src/components/ai/`), the ways in (the rail, the floating button, ⌘K) and the messages the
assistant sends back (`src/modules/ai/assistant`, `src/services/ai/orchestrator.service.js`,
`src/modules/ai/governance`). AI Control (the budget, in Configure) is its own area and is not covered.

Looked at as Serge (Finance) on the local filming copy, in TEST, on a computer (1440 × 900) and a phone
(390 × 844), with the organisation's assistant switched off and then on.

Numbers are referred to in the PR as A1, A2, …

## Wrong behaviour

| # | What a person meets | Where |
|---|---|---|
| A1 | With the assistant switched off for the organisation, **Praxis AI** still shows in the Monitor row, on the phone's Monitor sheet and as a page in ⌘K. Pressing it lands on Control Tower with no word of why. ⌘K's **Ask Praxis AI…** is offered and does nothing | `ribbon-model.ts` (no AI check), `command-palette.tsx:279`, `workspace.tsx:326` |
| A2 | The drawer's **Viewing: Invoices** chip promises that "this" means the screen behind, but the screen is never sent with the question. "Summarise this" reaches the assistant with no screen; removing the chip changes nothing | `composer.tsx` (chip state never leaves), `thread.ts` `send`, `assistant.validator.js` `ask` |
| A3 | Opened over a hub's own page (`/finance`, `/operations`, `/hr` …) the drawer knows no screen: no chip, the generic starters and **All My Work** | `context.tsx` `useScreenContext` reads `screens[]` only, never `hubs[]` |
| A4 | A new conversation does not join the list on the left until the page is reloaded | `thread.ts` (the list is only read on load) |
| A5 | A conversation that cannot open (deleted, someone else's link, the network) opens as an empty **New conversation**, with nothing said | `thread.ts:184` `.catch(() => {})` |
| A6 | **Good answer** and **Bad answer** are stored with neither the answer nor its conversation (`(turn as any).conversationId` is always empty, the answer's id is never sent), so a bad answer cannot be traced back. A failure to record is silent | `turn.tsx:615`, `turn.tsx:633` |
| A7 | On a phone the drawer, and the full page once a conversation runs, have no Ask / Draft / Analyse / Act control at all: the chips hide under 640 px and the phone's single chip (`ModeChipCompact`) is never placed | `composer.tsx:367`, `composer.tsx:404` |
| A8 | On a phone, `/ai` opens with the conversations list over the conversation every time; its own Hide button sits under the list | `workspace.tsx:83` (left open by default at every width) |
| A9 | Under a question asked in a Space, the tag prints the area's code ("wms · Analyse", "hr") instead of its name | `turn.tsx:174` |
| A10 | Spaces and the scope menu offer **Praxis AI** itself as an area to ask about | `context.tsx` `useAiScopes` |
| A11 | The answer panel's **Record** tab prints the screen registry's notes for developers ("Final invoices — revenue recognition, clears advance + débours.", "Gated on MOD-78 …") under "What that screen is for", and the raw address; **Sources** prints raw addresses. Record's **Open** button is a plain link, offered to a role that cannot open the screen (rule seven) | `right-pane.tsx:557-702` |
| A12 | **Dictate** with the microphone blocked, or **Listen** failing, stops with nothing said | `speech.ts:84`, `speech.ts:177` |
| A13 | With no working AI provider the reply says the same thing twice, in two places, and the client's own advice (`PROVIDER_ADVICE`) points at "AI Control → Vendors", which a company does not have; with no key saved at all the server says the key "was refused" | `ai-api.ts:341`, `turn.tsx:327`, `llm.service.js:900`, `llm.service.js:1000` |
| A14 | Refusals are shown word for word from the server: "feature disabled for this tenant", and "plan limits cannot be verified right now — this is a platform fault, please retry shortly" | `governance.rules.js:76`, `governance.service.js` |

## Rules of `CLAUDE.md` broken

| # | What | Where |
|---|---|---|
| A15 | Em dashes in copy a person reads: the drawer's reassurance line and its empty state ("Ask about Invoices — or anything else"), the answer panel's greyed-tab tooltip, `PROVIDER_ADVICE`, A14's refusal (rule six; four are in `scripts/dash-baseline.json`) | `praxis-drawer.tsx:389`, `praxis-drawer.tsx:489`, `right-pane.tsx:128`, `ai-api.ts:341` |
| A16 | The drawer says one thing three times: the header's "Reads freely · writes need your sign-off", the empty state's "I only read and act within your permissions. This is a fresh thread; past conversations are on the full page." and the line under the box (rule five). The page and the drawer word that line differently | `praxis-drawer.tsx:416`, `:497`, `:389`; `workspace.tsx:708` |
| A17 | The starter cards and chips are labels in sentence case ("Overdue receivables", "Open operations files", "Cash position") where the rest of the product's chrome is Title Case (rule six) | `context.tsx` `AREA_STARTERS`, `DESK_STARTERS` |
| A18 | One button, two names: **New chat** in the drawer, **New conversation** on the page | `praxis-drawer.tsx:424` |
| A19 | ⌘K files Praxis AI (and every Monitor screen) under "Overview", a name the ribbon no longer uses: it says **Monitor** | `nav-model.ts:24` |

## Reads wrongly, minor

| # | What | Where |
|---|---|---|
| A20 | A proposed change names the action by its code twice ("Praxis wants to create proforma", then "create proforma" again over the form) | `action-form.tsx:313` |
| A21 | **Download as Markdown** in the Canvas gives a `.md` file, which most people's computers cannot open with a double click | `right-pane.tsx:241` |

## Found while writing and taking the pictures

| # | What a person meets | Where |
|---|---|---|
| A22 | In TEST, every question is refused for every person: the permission check read roles from the TEST copy, where nobody holds any, and the empty answer was then remembered for the LIVE side too. People and their roles are always read from LIVE now, and a lookup that fails is not remembered | `src/shared/cache/identity-cache.js` |
| A23 | "List purchase requests" and "List vacancies" fail every time ("malformed array literal"): the person was passed where the list expects their organisational scope. Both now get the scope the screen gets, never wider | `purchase_request.ai.js`, `vacancy.ai.js`, `src/services/ai/caller-scope.js` |
| A24 | Answer tables are headed "Total ttc", "Vat total", "Payment due on", and charts and tables print status codes ("APPROVED_LOCKED", "DRAFT") where the screens say **Approved** and **Draft** | `src/services/ai/datasets.js` `labelOf`, `answer-visuals.js` `humanCode` |
| A25 | A change Praxis prepared disappears when its author leaves the conversation and comes back, and can never be confirmed: history read the messages alone | `assistant.service.js` `history`, `thread.ts` |
| A26 | A long first question titles its conversation mid-word ("…a roll for th"), and the title over the conversation ignores a rename | `assistant.repo.js`, `workspace.tsx` |
| A27 | Chrome in sentence case: **New conversation**, **Pin to top**, "Previous 7 days" and "Previous 30 days"; and the action form's placeholder carries an em dash | `history-rail.tsx`, `thread.ts`, `action-form.tsx` |
| A28 | Praxis prepares a change the person's role cannot make (a purchase request for a Finance Manager), and the refusal comes only at **Confirm**, as `You do not have permission to run "create_purchase_request" (requires MOD-62 create).` Found while filming | `orchestrator.service.js` `executeRound`, `action-authz.js` |
| A29 | The confirm card shows a date as "2026-12-11T10:00" in a plain box, and an empty yes-or-no choice as an em dash. Found while filming | `action-form.tsx` |
| A30 | A question typed in ⌘K puts **Ask Praxis AI about** it last, under unrelated pages, tabs and help. Found while filming | `command-palette.tsx` |
| A31 | On a phone the Praxis AI panel opens with a **New Conversation** tooltip over its header. Found while filming | `praxis-drawer.tsx` |
| A32 | The confirm card shows a task's due date as `2026-12-11T10:00` in a text box, and choices as codes (`HIGH`). Found while filming | `action-fields.js` |
| A33 | The answer panel's **Table** and **Sources** grey out after picking the conversation already open, and its Table ignores the answer's own Table page. Found while filming | `workspace.tsx`, `answer-pages.tsx` |

On the filming copy the assistant's catalogue had never been synced (two actions of 596); `node
scripts/ai/sync-actions.js --tenant=smartls` fills it, and a deploy runs it with `--all`.

## Not wrong, for the chapter

- Who sees Praxis AI: a role holding the **Praxis AI** line (MOD-78). View asks; Create or Edit also lets
  the assistant prepare a change for the person to confirm, and the change still needs that module's own
  grant. Reading is always within the person's own access.
- The drawer starts a fresh conversation each time it opens; every conversation is kept and is on the full page.
- An answer about data has an **Overview** (up to four figures and four charts) and a **Table** (every row,
  **Download Excel**, up to 25,000 rows read again with the person's access as it is now).
- Follow-up questions are offered on the first two answers of a conversation only.
- Twenty questions a minute per person; the company's monthly budget stops the assistant at 100 %.
