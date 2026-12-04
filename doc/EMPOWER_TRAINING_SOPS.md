# Empower › Training & SOPs: handover

Owner's brief, 4 Dec 2026: "SOPs and Trainings together ... make everything lean",
then: department and role pickers, a page per session with all its participants,
"ensure that every i is dotted and t is cut. These modules should be ready to handover."

## Where things are

Empower has 9 tabs (8 once Queries and Sanctions merge). Training & SOPs is one of
them, at `/hr/training`, with four views on `?view=`:

| View | URL | Module | File |
| --- | --- | --- | --- |
| Trainings (default) | `/hr/training` | MOD-18 | `client/src/features/hr/trainings.tsx` |
| Procedures (SOPs) | `/hr/training?view=procedures` | MOD-16 | `client/src/features/hr/sops.tsx` |
| Onboarding | `/hr/training?view=onboarding` | MOD-16 | `client/src/features/hr/onboarding.tsx` |
| House Rules | `/hr/training?view=rules` | MOD-16 | `client/src/features/hr/house-rules.tsx` |
| One session | `/hr/training/sessions/:trainingId` | MOD-18 | `client/src/features/hr/training-session-page.tsx` |

The view switch is `section-views.ts` (which views exist, who may see each) and
`section-view-switch.tsx` (the control). A view is offered only to a role that holds
its module. Old addresses redirect: `/hr/trainings` and `/hr/sops`
(`empower-lean-redirects.test.tsx`).

## Who it applies to: department and role pickers

- **Department** is `<DepartmentSelect>` (departments are `scope` rows, the organigramme;
  People & HR › Organisation). The department's NAME is stored on the requirement or SOP.
- **Role** is `<JobTitleSelect>` (`client/src/components/job-title-select.tsx`): the
  job titles already on active staff records, narrowed to the department picked.
  "Type another role…" covers a post nobody holds yet.
- Why names and not ids: a requirement matches staff on `employee.department` and
  `employee.job_title`, trimmed and case-insensitive (`requirementApplies` in
  `src/modules/hr/training/training.rules.js`). Picking from the list means the rule
  and the roster can no longer disagree about spelling.
- Used on: New Requirement, New SOP (Department when "One department", Owned By
  always), and the session page's "Book a Department or Role".

## A session's page

Details (planned and actual times, mode, place or link, facilitator, places,
qualification), then every participant: department, role, joined, left, time in,
observed or marked attendance, certificate expiry. Book one person, or a whole
department or role (capacity respected, asked first). A booking can be removed
while it is still only a booking: `DELETE /trainings/:id/attendees/:attendeeId`
refuses with `ATTENDEE_ATTENDED` once marked attended, and `TRAINING_CLOSED` once
the session is done or cancelled, because the row is then evidence
(`tests/unit/training-remove-attendee.test.js`). Notes, the meeting recording and
the AI minutes sit beside it. Notifications about a session (`training:<id>`) open
this page, and ⌘K finds sessions by title, place or facilitator
(`training.search.js`).

## The AI

SOP documents (`src/modules/hr/sop_onboarding/sop.draft.js`) and training minutes
(`training.minutes.js`) go through the one engine, `src/services/ai/llm.service.js`:
**Claude first, Gemini as the fallback**, whichever vendor the platform console marks
primary. The AI writes prose around the facts the company typed and never invents a
clause; with no AI available an SOP saves as a template skeleton marked as such. The
screen names the vendor that wrote it ("Drafted by Claude", `client/src/lib/ai-vendor.ts`).
Every module here has an `*.ai.js` manifest; the session's actions, including
`remove_training_attendee`, are listed on the Training Session screen in
`client/src/app/screen-registry.json`.

## Permissions (default roles, seed 9021)

HR: create, read, edit, delete on MOD-16, 18, 19. Super Admin, CEO, Management,
Finance: read. Buttons ask `useCan("MOD-18")` / `useCanMove` before they are drawn.

## Not done, on purpose

- A role picker built on a role or position TABLE: there is none; titles live on the
  employee record. If the lean-permissions work adds one, switch `JobTitleSelect` to it.
- A person granted MOD-16 without MOD-18 cannot open the tab, because a hub tab is
  gated by one module. The default roles hold both.
