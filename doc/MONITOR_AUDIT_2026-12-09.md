# Monitor audit · Control Tower and Support & Feedback · 09/12/2026

Help Center area chat (`doc/HELP_CENTER.md` §13), step 1. What a person meets on `/` (Control Tower)
and `/support` (Support & Feedback), read from the code on `main` at `d67315ee`. Each finding has an
id (S for Support, T for Control Tower), a file and line, and what happens to the person.

## Support & Feedback

| Id | Where | What is wrong | What the person meets |
|---|---|---|---|
| S1 | `client/src/app/screen-registry.json` (`/support`, MOD-74); seeds grant MOD-74 to the CEO role only | The page is gated on MOD-74, which no role but the CEO holds, while the API (`support.routes.js`, `feature: null`) and the rail's **Feedback** are open to everyone | An Operations or Finance person can send a ticket but cannot open the list, follow the thread, or open the bell's "Praxis replied to your ticket" link: it ends on "is not part of your access" |
| S2 | `client/src/features/support/global-raise-ticket.tsx:35` | Sending a ticket closes the form and says nothing | No sign it worked, no way to reach the ticket just sent from the rail |
| S3 | `client/src/features/support/ticket-thread.tsx:254` | The ticket's own screenshots are drawn only inside the `t.body ?` block | A ticket sent with a summary and screenshots but no details shows no screenshots in its thread |
| S4 | `ticket-thread.tsx:126`, `:250` | Every message from the organisation reads **You** (`isOwn` is `author_side === "TENANT"`), and the original always reads **You** | A colleague's ticket and replies are labelled as the reader's own |
| S5 | `src/services/platform/support.service.js:88` | Praxis changing a ticket's status tells nobody; only a written reply notifies | The person is not told their problem is fixed (Shipped) or declined unless Praxis also writes |
| S6 | `support-api.ts` `STATUS_LABEL` | **Shipped** means fixed, in a product whose users ship containers; **In progress** is a label map value in sentence case | Confusing status; rule six |
| S7 | `new-ticket-modal.tsx:198` | Hint "Show us the screen — up to 5 images" | An em dash a person reads (rule six); the template literal escapes `check:dashes` |
| S8 | `ticket-thread.tsx:86` | `aria-label` "Open image — file" | An em dash read aloud |
| S9 | `new-ticket-modal.tsx:168`, `support-page.tsx:69,95,223`, `ticket-thread.tsx` footer, `index.tsx` | Chrome in sentence case: dialog **Raise a ticket**, **Rate this resolution**, buttons **Raise a ticket**, **Submit rating**, **Send reply** | Rule six |
| S10 | Rail **Feedback**, account menu **Send Feedback**, dialog **Raise a ticket**, page **Support & Feedback** | Four names for one door | A person who wants to report a bug does not know "Feedback" is the way |
| S11 | `client/src/features/help/` | The Help panel has no way to raise a ticket | Someone stuck in Help has no next step when the guide does not answer |
| S12 | `support-page.tsx` columns | No **Raised By** column, though every ticket of the organisation is listed to every reader | Two people report the same bug; nobody knows whose a ticket is |
| S13 | `support-page.tsx` CSAT | **Rate** exists only on the list row, not in the thread where the resolution is read | The rating is missed |

## Control Tower

| Id | Where | What is wrong | What the person meets |
|---|---|---|---|
| T1 | `src/modules/dashboard/dashboard/dashboard.repo.js:137`, `:237` | The next-page cursor is built from a JavaScript `Date` (`Wed Dec 09 2026 …`) and split on `.`; Postgres refuses it and the query's error is swallowed | **Next page** shows "No live shipments", an empty map and every count at 0 |
| T2 | `client/src/features/dashboard/use-control-tower.ts:216`, `index.tsx:131` | No previous data kept while a new filter loads | Every Apply, Next page and First page drops the whole home screen to a skeleton |
| T3 | `tower-filters.tsx:380`, `:696` | The blank Completion option reads "Open and completed"; the server treats blank as open only | A filter that says the opposite of what it shows |
| T4 | `tower-hero.tsx:49`, `dashboard.repo.js:214` | "N awaiting your approval" counts every pending approval in the company | A number that is not the reader's |
| T5 | `live-shipments.tsx:148`, `dashboard.repo.js:159` | The hero and Briefing counts follow the filter and the page; the Live Shipments pill counts the visible page | Filtering to Air changes the greeting; two counts disagree |
| T6 | `index.tsx:112`, `shipment-map.tsx:439` | A selection survives a filter that removes its file | The whole map greys out with nothing selected in view |
| T7 | `tower-filters.tsx:187`, `:215`, `index.tsx:81-89` | Raw ISO dates in the filter chips and the meeting summary; "land only" where the filter says Land | `2026-07-01` shown to a person (rule two) |
| T8 | `shipment-map.tsx:~566`, `map-tooltip.tsx:214` | An already formatted date is formatted again | "Due —" on the hover card in French |
| T9 | `kpi-picker.tsx` | `loading || !catalog` is tested before `error` | A failed tile catalogue shows "Loading…" for ever |
| T10 | `index.tsx:196`, `getting-started.tsx:155` | An empty LIVE hides the band and Briefing for every role, and a role that can open none of the steps sees an empty checklist | A near blank home screen |
| T11 | `drilldowns.ts:313,395,420,453,490,523,1042` | Raw codes (`IN_PROGRESS`, `HIGH`, `MOD-55`, `draft`) in drill tables | Codes instead of words |
| T12 | `use-control-tower.ts:369`, `:346` | The Active Operations Files drill counts one unpaged list | Its headline can contradict its tile |
| T13 | `tower-filters.tsx:420,567`, `shipment-map.tsx:397`, `lib/i18n-dict.ts:344` | Em dashes in visible copy; "Sandbox data" where the product says TEST | Rule six; the wrong word for TEST |
| T14 | `tower-hero.tsx:89,94`, `index.tsx:216`, `tower-filters.tsx:522,550,585,641`, `live-shipments.tsx:145`, `operational-activity-panel.tsx:337`, `meeting-mode.tsx`, `briefing.tsx`, `drilldowns.ts:183` | Chrome in sentence case ("Meeting view", "Live shipments", "Apply filters", "Praxis briefing"); "Apply · 0 filters" shows a double space | Rule six |
| T15 | `tower-hero.tsx`, `meeting-mode.tsx`, `briefing.tsx`, `app-launcher.tsx:153`, `kpi-drilldown.tsx` | Most of the screen has no `tr()`; App Launcher area names skip `navT` | English on the French build |
| T16 | `getting-started.tsx:172`, `tower-filters.tsx:524,592`, `operational-activity-panel.tsx:339`, `kpi-strip.tsx:161` | Printed helper text ("Filters are applied on the server…", "tap Apply" on a computer) | Rule five |
| T17 | `tower-hero.tsx:88,93`, `operational-activity-panel.tsx:361`, `live-shipments.tsx` | **New operations file** and **New invoice** open the list, not a form; **Fix locations in Operations** opens the unfiltered list; the empty state says "Create an operations file" when filters hide files | Buttons that do not do what they say |
| T18 | `index.tsx:315`, `projection.ts:255` | Legend counts legs, not files | "3 Sea" for one file |
| T19 | `shipment-map.tsx:258`, `use-control-tower.ts:431`, `kpi-model.ts`, `dashboard.repo.js:126` | Escape on a drill also clears the map selection; "today" is the UTC day; money under 50 000 shows "0.0 M XAF"; Territory is an exact, case-sensitive match | Small surprises |
