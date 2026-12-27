# My Workspace audit, 08/12/2026

The audit behind the My Workspace Help Center chapter (`doc/HELP_CENTER.md` §13). 68 findings, met as a
user would meet the area, on a computer and on a phone. Branch `claude/confident-meitner-ds57j8`, draft
PR tomblakeasaah196/praxis-ls#754.

The tracker for these findings is `doc/MY_WORKSPACE_AUDIT_TRACKER_2026-12-08.xlsx`. This file is its
source and the record of the decisions.

## Decisions (JBS Praxis, 08/12/2026, binding)

- **D1 Delete.** The creator of a task, or the organiser of an event, may delete it. Anyone else needs
  MOD-00A delete. The button shows only to those who may use it, and the server enforces the same.
- **D2 Scope.** Fix everything below EXCEPT the French translation sweep (item 5). Step deadlines DO get
  a time of day (item 21), so the video is accurate.
- **D3** Calendar weeks start on Monday (month grid, week view, phone letters).
- **D4** XAF and XOF print with no decimals everywhere (the shared `money()` formatter).

## State at handover (08/12/2026, 07:00 UTC)

Five fix agents worked the list and were stopped at a clean point. Measured at commit `022568b`:

- `tsc` clean.
- Client vitest across workspace, hr, vault, governance, security, costing, app/layout, dashboard and lib:
  167 files, 1879 tests, all pass.
- Backend jest `tests/unit/workspace*`, `session*`, `appraisal*`, `notif*`: 42 suites, 672 tests, all pass.
- `check:dashes` and `check:prose` clean (baselines not yet ratcheted down).
- NOT yet run: the full `npm run ci`, the whole backend jest suite, `check:search`, `check:access`,
  `generate-api-docs --check`, and anything against a real Postgres.

Status words: **DONE** (code and a test), **DONE, NO TEST** (code in, test owed), **PARTIAL** (what is
left is named), **OPEN**, **DEFERRED**.

## Findings

### Across My Workspace

| # | Finding | Status | Note |
|---|---|---|---|
| 1 | Phones: Today, Tasks, Calendar, Analytics, My HR, My Signature had no `<HubTabs />` (no section navigation below md). Make all eight tabs carry HubCrumb "My Workspace" + HubTabs. | DONE | All eight tabs carry HubCrumb + HubTabs. Seen 08/12 in Chrome at 390 x 844 (Playwright, mocked API): every tab shows the 8-tab section strip with the right tab selected and no sideways scroll. |
| 2 | "My Workspace overview" link at the right of the ribbon row: sentence case, opens Today. | DONE | `ribbon.tsx`, now "<Area> Overview". Left, minor: the link still shows on a hub's first tab, where it opens the same page. |
| 3 | Em dashes in copy: calendar, reminders-field, task-panel, my-hr, appraisal-review, server text in tasks.service.js, file-picker.tsx:428, review validator. | DONE | Last one fixed: file-picker.tsx now "files: keep typing to narrow", key added on en and fr. Dash baseline ratchet with the branch. |
| 4 | Sentence-case chrome across the area (status labels, buckets, buttons, headers); reverse for the two revoke questions. | DONE | Verified 08/12: check:prose clean (227 files within budget, Title Case rules) after the baseline ratchet; keys moved on en and fr sides by the page agents. |
| 5 | French sweep: missing `tr()` on Today, Notifications, My Security, review strings; untranslated `humanize()`. | DEFERRED | D2. New English strings were added without keys (e.g. "Retry", "I Disagree"). |
| 6 | `money()` printed 2 decimals for XAF. | DONE | D4. `client/src/lib/format.ts` `ZERO_DECIMAL`; tests updated. |

### Today (`client/src/features/workspace/today.tsx`)

| # | Finding | Status | Note |
|---|---|---|---|
| 7 | "Upload →" in Cash to Account For linked a route that does not exist. | DONE | Reconciliation honours `?dossier=&line=`; AccessLink. |
| 8 | Rows with a linked record opened the record, never the task or event; not access-checked. | DONE | Row opens its task/event; separate "Open <Type>" AccessLink. |
| 9 | Empty-state "New Task" not gated on create. | DONE | |
| 10 | Alert pill raw HIGH/NORMAL; alert rows not clickable; approvals read "Invoice 3fa85f64". | DONE | Backend names approvals (`workspace.repo.js`); `tests/unit/workspace-today.test.js`. |
| 11 | Cash subtitle on error said "0 for 0.00 XAF"; sentence in a caption slot. | DONE | |
| 12 | All-day items showed 00:00; every row repeated the full date. | DONE | |
| 13 | Cap note not a link; panels cut at 8 silently. | DONE | "and N more". |
| 14 | Awaiting Me listed approvals a role without MOD-67 cannot act on. | DONE | Shown only to who can open the approvals queue. Out of scope, noted: approvals with no module are listed to anyone. |
| 15 | Empty hint said "diary". | DONE | |
| — | Today asked for the server's day, not the tenant's local day. | DONE | Sends tenant-local `from`/`to`. |

### Tasks (`client/src/features/workspace/tasks/*`, `src/modules/dashboard/workspace/tasks.*`)

| # | Finding | Status | Note |
|---|---|---|---|
| 16 | Delete shown to all; only CEO/Super Admin held delete. | DONE | D1. Verified 08/12; panel client test added. |
| 17 | Task mutations sent no `audience`: "Task not found" from Team/Everyone. | DONE | Every panel request carries audience=team. |
| 18 | Due time read in the browser's zone, posted as tenant wall time. | DONE |  |
| 19 | Board kept every Done task; cap notice counted Done as open. | DONE | Done = last 14 days; notice reads "200 of 230 tasks fit on the board." |
| 20 | Past blockages "due date moved by [object Object]". | DONE | `due_shift_seconds`. |
| 21 | Step deadlines date-only. | DONE | D2. |
| 22 | Board narrowed by file/assignee showed no chip. | DONE | File, person and Me chips with Clear. |
| 23 | Opening a child/parent reset view, search and audience. | DONE |  |
| 24 | Write controls not gated; file picker needs MOD-29 view. | DONE | Fixed: board Move menu, drag and drop targets gated on MOD-00A edit; List view Move menu gated too. Empty column reads "Add a Task" (create only) or "Nothing here" (neither). |
| 25 | Repeat wording plurals/ordinals; Every box snapped to 1 while typing; no unit. | DONE | repeat.test.ts. The empty Every box behaviour is still untested (minor). |
| 26 | Blocked callout and blockage composer wording. | DONE | `task-blockage.test.tsx`. |
| 27 | "Stop watching" for removing someone else; raw role tokens. | DONE |  |
| 28 | Empty board: two empty states; unstyled button. | DONE |  |
| 29 | Assorted wording ("1/1 child tasks", Assign To, "0–0 of 0", /tasks/new double title…). | DONE | Fixed: file-link-field label now "Operations File" (key existed on both sides). |
| 30 | Deleting a parent left children half-orphaned; confirm silent. | DONE | `repo.detachChildren`. |

### Calendar (`client/src/features/workspace/calendar/*`, event backend)

| # | Finding | Status | Note |
|---|---|---|---|
| 31 | Event opened from a list lacked participants and reminders; invitee never got Accept/Decline/Maybe; Save dropped reminders 2+. | DONE | Opens by id; verified 08/12 in event-dialog.test.tsx and calendar-page-mobile.test.tsx. |
| 32 | Delete and Save offered to all; organiser refused Delete. | DONE | D1, can_manage/can_delete. AI side now matches: delete_task and delete_calendar_event writes (edit, confirm), ctx carries can_delete/can_delete_events from the caller's real grant. Event delete by a non-organiser also needs tenant-wide manager reach (stricter than D1's wording, which the AI never has). |
| 33 | Clash message pointed at the wrong button. | DONE |  |
| 34 | Clash list showed titles of events the caller cannot see. | DONE | Shown as "Busy". |
| 35 | `removeParticipant` deleted by participant id only. | DONE |  |
| 36 | Load error and no filter match both read "Nothing booked this month". | DONE | Three states tested. Also fixed: a filter on an empty month whose grid spilled into next month read "No events match the filter"; now checks this month only. |
| 37 | Day sheet quick add not gated on create. | DONE |  |
| 38 | Reminders sent to declined guests; "Coming up" link null. | DONE |  |
| 39 | Week-view aria-label month-first. | DONE | Day-first aria-label tested. |
| 40 | Week started Sunday. | DONE | D3. Month grid, week view and phone letters each tested. |
| 41 | Phone: only the day number tappable; toolbar too wide. | DONE | Seen 08/12 in Chrome at 390 x 844: each 51 x 88 px month cell is the day's tap target corner to corner; toolbar inside the screen. Also fixed: the filter match count could push the toolbar past 390px. |
| 42 | Unticking All day left 00:00 to 23:59; server errors showed field keys. | DONE |  |
| 43 | Printed hints in the event dialog; wrong empty hint. | DONE |  |

### Analytics (`analytics-page.tsx`, `tasks.repo.js` analytics)

| # | Finding | Status | Note |
|---|---|---|---|
| 44 | Employee filter called `/employees` (403 for Operations). | DONE | New GET /workspace/tasks/assignees (MOD-00A view; id + full name of ACTIVE users; q, limit 20, max 50) and AI read find_assignees. Used by the task dialog, the Analytics Employee filter, and the panel/blockage pickers (Assigned To, Add a Watcher, Add Person). /employees no longer called from Tasks or Analytics. |
| 45 | Drill-downs opened an unfiltered list. | DONE | Client drill URLs tested; the Tasks page reads every parameter they send (no fix needed). |
| 46 | ISO dates on charts; quiet days missing. | DONE | Ran 08/12 on a real Postgres (PGlite 0.3, Postgres 17, all 496 tenant migrations, sandbox schema) through service.analytics: 7-day, 38-day, default and filtered (file, assignee, priority) windows. No SQL error; quiet days present as zeros; burn-down ends at the summary's open count. Note: with no dates the window is a rolling 30 x 24h, so it touches 31 calendar days; the screen always sends dates. |
| 47 | Burn-down counted cancelled as open. | DONE |  |
| 48 | Blocked "Open Task" lacked audience. | DONE |  |
| 49 | "Last 7 Days" covered 8; footer printed raw "Africa/Douala". | DONE | Footer reads "Counted on Douala time". |
| 50 | Panels capped without saying. | DONE |  |

### My HR

| # | Finding | Status | Note |
|---|---|---|---|
| 51 | No employee record: page looked like a new employee's; buttons failed. | DONE | No code change needed. Unlinked account: callout, no Request Leave / Request an Advance. |
| 52 | Read errors shown as "Nothing is waiting on you"; advances error showed 0. | DONE | No code change needed. |
| 53 | Reviews: raw status; empty "I disagree" returned raw error. | DONE | Verified 08/12. New English strings have no French yet (item 5). |
| 54 | Lifted sanction looked active (status pill); untranslated kinds. | DONE | Pill tested (Lifted / In Force). French for sanction kinds stays DEFERRED with item 5. |
| 55 | No toast after a leave request or query answer. | DONE | Query toast reworded to match the leave one: "Response sent to HR." |
| 56 | Wide tables scrolled sideways on a phone. | DONE | Test found a real bug, fixed: sticky headers used --surface, which no theme defines (see-through); now bg-secondary. HR Compare table also given the frozen first column. |
| 57 | Appraisals off: Reviews tab showed raw "Feature … is off". | DONE | No code change needed. |

### My Signature

| # | Finding | Status | Note |
|---|---|---|---|
| 58 | Draw a button, Upload a link. | DONE | |
| 59 | Signing History capped at 200, no pager; raw doc_type. | DONE | |
| 60 | No toast on removal; "Set {date}" concatenated. | DONE | |
| 61 | Signatures off: raw "Feature … is off". | DONE | |

### Notifications

| # | Finding | Status | Note |
|---|---|---|---|
| 62 | Target links not access-checked. | DONE | |
| 63 | Raw HIGH, category key, "Hr query.responded". | DONE | Event column dropped. |
| 64 | SMS preference column that nothing sends. | DONE | |
| 65 | Description named Watch-the-Watcher; native checkboxes. | DONE | |

### My Security

| # | Finding | Status | Note |
|---|---|---|---|
| 66 | Revoke All Others killed the current session too. | DONE | `tests/unit/session-revoke-others.test.js`. |
| 67 | My Sessions: no "This Device", could revoke it; raw user agent; date-only times. | DONE | |
| 68 | A load failure looked like "off" (MFA, Quick PIN, passkeys). | DONE | |

## State at finish (08/12/2026, fix chat)

All findings DONE except item 5 (DEFERRED by D2). Tracker counts: 68 DONE, 1 DEFERRED.

- Handover DONE items spot-checked against the code and their tests; none had to be reopened. The tests
  added for Tasks and My HR found and fixed three things the handover had not: the board and List view
  Move menus were not gated on `edit` (24); sticky table headers named `--surface`, which no theme
  defines, and were see-through (56); the calendar said "No events match the filter" for an empty month
  whose grid spilled into the next (36).
- Item 44: `GET /workspace/tasks/assignees` (MOD-00A view, id and name of active users), AI read
  `find_assignees`. The task dialog, Analytics filter and the panel/blockage pickers use it.
- Item 32: AI writes `delete_task` and `delete_calendar_event` follow D1 with the caller's real grant.
- Item 46: every analytics query ran on a real Postgres (PGlite 0.3 = Postgres 17, all 496 tenant
  migrations, sandbox schema) through `service.analytics`; no error, quiet days present.
- Items 1 and 41: every My Workspace tab seen in Chrome at 390 x 844 (Playwright, mocked API); the
  section strip is on all eight, no sideways scroll, month cells tappable corner to corner.
- Gates run one by one (`npm run ci` cannot spawn npm.cmd on the Windows PC): every backend and client
  gate green except `check:guide` (expected: stale Getting Started pictures, for the chapter chat).
  Backend jest: 14,271 pass, 1 fail (`check-guide.test.js`, Windows-only backslash path in its own
  test). Client vitest: 4,627 pass, 1 fail (`mail.legacy-removed.test.tsx`, Windows-only). public-web:
  1 Windows-only fail (`motion.test.ts`). platform-console tests could not load on that PC (its
  dev dependencies are not installed there); the branch does not touch platform-console.
- Baselines ratcheted down: `client/scripts/prose-baseline.json`, `scripts/dash-baseline.json`.
  `generate-api-docs` reported both docs up to date.

## Left for the chapter chat

- The Help Center side (chapter, pictures, `scripts/video/ground.js` `ensureWorkspaceData`, the stale
  Getting Started pictures `gs-*`) belongs to the My Workspace chapter chat, not the fix chat.
- Decide with the owner: an event's non-organiser needs the delete grant AND tenant-wide reach (stricter
  than D1's wording); the clash button reads "Book it anyway" (sentence case, quoted by the server).

## Live QA on TEST (08/12/2026, after PR #754 went live)

Every fix was checked on smartls.praxisls.com in TEST through Chrome, with two
sample files made for it: EXAMPLE SERVICES CONSTRUCTION INTERNATIONAL, PAINT,
Aliağa to Douala (SL1TVMFHKBYEHQSM), and FM INDIA SUPPLY CHAIN PRIVATE LIMITED,
TOWERS & STUBS, Nhava Sheva to Douala (SLY3PKY0YCHE05SM). The tracker's
"Live QA" column and sheet hold the result of each check.

Passed live: 1, 4, 6, 15, 16, 18, 19, 21, 22, 23, 28, 29, 30, 31, 32, 33, 36,
39, 40, 42, 44, 45, 46, 48, 49, plus a blockage end to end, filtering by file
on the board, the list and Analytics, and the Notifications filters. 34 and 50
need data TEST does not have and rest on their unit tests. Pings were not sent:
the only other people in TEST are real staff.

New bugs found live, fixed in the follow-up PR:

| # | Finding | Fix |
|---|---|---|
| QA-1 | New Task: the Assigned To list was clipped by the dialog, and the file picker list would not scroll with the mouse wheel. | `SearchSelect` lists in a portalled popover; the pickers scroll inside a dialog. |
| QA-2 | Escape with that list open closed the whole dialog. | Escape closes the list first. |
| QA-3 | Task card, panel, calendar, Analytics and the Files list named milestones in French in the English app. | The server returns `label_en`; `stageName()` picks by reader language. |
| QA-4 | A child task's title was squeezed to "QA…" in the panel. | The title gets its own line. |
| QA-5 | The week view printed no event times. | Times on the tenant clock, All day for all-day events. |
| QA-6 | Event delete did not name the event. | It does, like task delete. |
| QA-7 | A switch to LIVE in one window (the installed app) sent every other window's requests to LIVE under a TEST banner. | A window keeps the environment its banner shows and says so. |
| QA-8 | The ping hint said "Assign the task" on an assigned task; Tell someone offered yourself and dropped you. | Hint says nobody else is on it; you are left out. |
| QA-9 | Analytics Tables captions were sentence case under Title Case chart titles; the Blocked help left out recorded blockages. | Captions are Title Case; the help says Blocked includes a recorded blockage. |
| QA-10 | Recent Activity read "You did blockage raised on a task". | "You raised a blockage on a task". |

All ten were checked on SmartLS TEST on 08/12/2026 once PR #759 was live:
each one now behaves as the Fix column says. The file picker scroll was checked
with the list shortened in the page, since TEST holds only two files.

Outside My Workspace, handed to their own chat (OUT-1 to OUT-6): em dashes
in the New Operations File form and Files empty state, Files filter counts one
step behind, the Files list milestone column in French (covered here by
`current_milestone_en`), a new client showing "Escalated" and NIU "NIL"
refused, no summary after saving containers, and Create client not opening the
new client. Their fixes are in PR #763.
