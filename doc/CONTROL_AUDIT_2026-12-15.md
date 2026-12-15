# Control audit, 15/12/2026

The audit behind the Help Center chapter for **Control** (Configure workflow, `/control`), which merged Vault & Compliance, Governance & Security and AI Control on 10/12/2026 (`doc/HELP_CENTER.md` §13). Nine tabs: Overview, Approvals, Approval Chains, Compliance Flags, Users, Roles, Portal Access, Audit Log and AI Control. 42 findings (5 high, 20 medium, 15 low, 2 for information).

The tracker is `doc/CONTROL_AUDIT_TRACKER_2026-12-15.xlsx`. This file is its source and the record of the decisions. The findings were met as a user would meet the tabs, with most weight on five questions the owner named: who can grant what, and whether a role can raise its own access; whether every approval chain reaches its approver; inviting, suspending and removing a user; portal access for client contacts and auditors; and whether the audit log records what it claims to.

**A security finding stays open until the owner decides it.** The audit's were put to the owner on 15/12/2026 and are decided below (D1 to D8); S-08, found later while writing the chapter, is open with the owner.

## How it was audited

- A local filming copy (`doc/TRAINING_VIDEOS.md` §4.1) on this branch: provisioned tenant, the tenant's look, the invented cast, the TEST sample data, and the LIVE pending client change that `ensureMasterDataParties` grounds. Every tab opened in Chromium as Patrick (CEO), Josiane (Super Admin), Nadège (Management and Operations), Serge (Finance), Brice (Operations) and Arlette (Sales), on desktop 1440 x 900 and phone 390 x 844, in TEST and in LIVE.
- Writes tried for real through the API as each person: a user edit, a role change, a status change, a password reset, an invitation, a 2FA reset, an auditor grant and revoke, an approval on each pending item, a chain switched off and back on.
- The grants read from the filming copy's `permission` table (seeds 9021, 909993) and its chains from `workflow_step` (migration 0469, seed 90991).
- What each role meets: Patrick and Josiane open all nine tabs; Nadège opens eight (no Audit Log); Serge, Brice and Arlette open Overview and Compliance Flags. No tab scrolls sideways on a phone and no screen errors, in TEST or LIVE.
- A code reading of every file the nine tabs draw and every route they call, against `CLAUDE.md`'s eight rules.
- Evidence: **Seen** means met in the browser or in an API answer; **Code** means read in the code and not reproduced.

### Grants on a new company (seeds 9021, 909993)

| Role | Overview (MOD-64) | Compliance Flags (MOD-65) | Approvals, Chains, Users, Roles, Portal Access (MOD-67) | Audit Log (MOD-69) | AI Control (MOD-70) |
|---|---|---|---|---|---|
| CEO | everything (bypasses RBAC) | everything | everything | everything | everything |
| Super Admin | view, create, edit, delete | view, create, edit, delete | view, create, edit, delete | view | view, create, edit, delete |
| Management | view, create | view | view | none | view |
| Finance, Accountant | view, create | view | none | none | none |
| Operations, Sales, HR, Fleet, Procurement, Warehouse | view, create, edit | view, create, edit | none | none | none |

Nobody but the CEO holds **approve** on MOD-67 (role access, extra access, copy access, Start From) or on MOD-70 (AI Settings). Client logins are MOD-29: only Operations holds create and edit.

### Approval chains on a new company (migration 0469, seed 90991)

| Starts when | Steps | Who can decide today |
|---|---|---|
| Client, Supplier, Corporate Entity change | CEO | CEO (D1 of the parties audit: the role decides) |
| Leave / allowance requested | Management, with the APPROVER capability | **Nobody but the CEO** (A-01) |
| Payroll run submitted | CEO | CEO |
| Costing submitted | CEO | CEO |
| Cash request | Line Manager, then CEO | the requester's manager, then CEO |
| Cash request validated | CEO | CEO |
| Final invoice issued | CEO | CEO |
| Purchase order issued | CEO | CEO |
| Supplier invoice matched | CEO | CEO |
| Purchase request submitted | CEO | CEO |

Seventeen approvable events have no chain and are switched to Needs No Approval.

## Decisions (JBS Praxis, 15/12/2026, binding)

- **D1 A CEO's account (Q1).** Only a CEO changes a CEO's email, username or employee link, resets a CEO's 2FA, changes a CEO's status or sends a CEO an invitation, as already for the password. When anyone's email changes, the old address is told. Self-suspension was not chosen: it stays possible (S-04 closed, no change).
- **D2 Suspend and Lock (Q1).** Suspend and Lock end every session of that person at once, and an account that is not Active cannot refresh a session.
- **D3 Giving roles (Q2).** A Super Admin (Users edit) gives any role except CEO to other people. Changing what a role can do stays with Roles approve (the CEO by default), and nobody changes the access of a role they hold, or gives a role or a person more than they hold themselves on that module. A CEO is not limited.
- **D4 Approval chains (Q3, the owner's words).** "In a very large company is the CEO going to be able to edit an approval chain? We must entrust it to someone. Grants and the Super Admin is a good start. But we can warn and then log." Whoever holds Approval Chains edit keeps editing chains and switching approval off. The screen warns, in words, at the point of saving: a step whose role cannot decide, and an event switched to Needs No Approval. Every change is in the Audit Log.
- **D5 Leave (Q4 and Q5).** A leave request goes to the requester's line manager, then to the CEO, like a cash request. A company changes it in Approval Chains.
- **D6 Removing a user (Q6, "between options 1 and 3").** Remove deletes a user who has never signed in. Anyone who has signed in is archived instead: signed out, hidden from the user list and pickers, their name kept on every record and in the Audit Log, and restorable. Never the last CEO, never yourself.
- **D7 Compliance waivers (Q7).** Keep as today: edit on Compliance Flags waives, with a reason, logged (S-07 closed, no change).
- **D8 Client logins (Q8).** On Portal Access, whoever may edit Portal Access (the Super Admin) also adds, resends and removes client logins. Account managers keep doing it from the client.

## Findings

Owner: **THIS CHAT** (fixed here, with a test), **HR CHAT** (belongs to another area's chat), **NONE**. Every security row met in the audit was decided on 15/12/2026 (D1 to D8). S-08, found while writing the chapter, is open with the owner (**OWNER**).

### Across

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| X-01 | LOW | A tab a person may not open says "Control is not part of your access" to Finance, Operations and Sales, who can open Control's Overview and Compliance Flags; AI Control says "Settings & Admin is not part of your access", because MOD-70 has more screens under Settings. | `client/src/features/access/no-access-page.tsx describe()` | Name the page (Audit Log, AI Control) when the path is a registered screen. | Seen (Serge, Brice, Arlette, desktop and phone) |  | THIS CHAT |

### Security: who can grant what

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| S-01 | HIGH | A Super Admin (MOD-67 edit) can change the CEO's email address. Edit User saved it (200). Invite, or Forgot Password, then sends a sign-in link to the new address, so a Super Admin can take over the CEO's account, around the rule that only a CEO sets a CEO's password. | `app_user.service.js updateUser (no PRIVILEGED_TARGET check on email); app_user.routes.js PATCH /users/:id` | Only a CEO changes a CEO's email, username or employee link; tell the old address when the email changes. | Seen (PATCH 200, then restored) | D1 | THIS CHAT |
| S-02 | MED | A Super Admin can reset the CEO's two-factor sign-in, and suspend or lock a CEO while a second CEO exists. Neither path asks whether the target is a CEO. | `app_user.service.js resetMfaForUser, setStatus (only the last-CEO guard)` | Same rule as passwords: only a CEO resets a CEO's 2FA or changes a CEO's status. | Code | D1 | THIS CHAT |
| S-03 | MED | Suspending a user does not end their sessions. A suspended user's refresh token still answered 200, and after reactivation the old session worked again. | `app_user.service.js setStatus; auth refresh` | Revoke every session on Suspend and Lock (as Sign Out All does); refuse refresh for a non-ACTIVE user. | Seen | D2 | THIS CHAT |
| S-04 | LOW | An administrator can suspend themselves (Josiane's own row: 200), which signs nobody out (S-03) but locks them out at the next sign-in with nobody told. | `app_user.service.js setStatus` | Refuse a status change on yourself, as roles are refused. | Seen | D1 | NONE |
| S-05 | MED | Whoever holds MOD-67 approve can change the access of a role they hold themselves, and give a role (or a person's extra access) levels they do not have. Today only the CEO holds approve, so nobody can use it; a company that gives approve to a Head of IT hands them a way to raise their own access. | `permission.routes.js, permission.service.js; app_user.access.js (assertNotSelf covers the person, not their roles)` | Refuse a grant change on a role the actor holds, and any level above the actor's own on that module, except for a CEO. | Code | D3 | THIS CHAT |
| S-06 | MED | A Super Admin (MOD-67 edit) can switch any event to Needs No Approval (payroll, a purchase order) or rewrite a chain's steps to name their own role. Both are recorded in the Audit Log, but neither waits for the CEO. On Clients, Suppliers and Corporate Entities the chain's role decides by itself (D1), so the Super Admin then decides those changes. | `workflow.routes.js PATCH /event-types/:key/approval, PUT /workflows/:id/steps` | Reserve both to MOD-67 approve (the CEO by default), or send the change itself through the CEO. | Code | D4 | THIS CHAT |
| S-07 | MED | Waiving a compliance flag needs only MOD-65 edit, held by Sales, Operations, HR, Fleet, Procurement and Warehouse, the people who create the client or supplier the flag is about. Finance and Management may only look. A waiver carries a reason and is logged. | `compliance_flag.routes.js /:id/waive, /received/:id/approve; seeds 9021` | Waive and Approve Received on MOD-65 approve (or Finance, Management), keep edit for Run Checks and requests. | Code | D7 | NONE |
| S-08 | MED | An access review records a decision and nothing more. **Revoked** on a person (the button said "Revoked") leaves every role and extra access they had, and **Complete review** closes the review with nobody's access changed; the window said it "recertifies" access. The reviewer can also decide their own row. Found while writing the chapter. | `audit_ledger.service.js decideEntry; audit.tsx ReviewDetail` | Waits for the owner: should Mark to Remove take the roles away (and who may, given D3), and should a reviewer be kept off their own row? Meanwhile the window says what it does (L-03). | Code: `decideEntry` and `completeReview` write `access_review_entry` and `access_review` and the ledger, nothing else | **OPEN, for the owner** | OWNER |

### Users

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| U-01 | HIGH | A Super Admin cannot save anything on a user who holds a role the Super Admin does not hold, even a phone number: Edit User posts the user's roles back, and the escalation check counts every posted role as a grant ("You cannot grant Sales / CRM because you do not hold it"). The same on the Access page's Save Roles. | `app_user.service.js assertMayChangeRoles (granting = roleIds not held, not roleIds being ADDED)` | Count only the roles being added to the user, which is what the message says. | Seen (403 on a WhatsApp number change) | D3 | THIS CHAT |
| U-02 | HIGH | Even after U-01, a Super Admin may only give the roles they hold, which by default is Super Admin. They cannot staff the company: a new Finance or Operations user can be made only by the CEO. | `assertMayChangeRoles; seeds 9021` | Owner decision: who may give which role. | Seen | D3 | THIS CHAT |
| U-03 | MED | There is no way to remove a user: no Remove, no Delete route. A person who has left can only be suspended, and stays in every count and picker. | `app_user.routes.js; users.tsx` | Owner decision (Remove as archive with the history kept, or Suspend only). | Seen | D6 | THIS CHAT |
| U-04 | MED | Resend Invitation when mail cannot be sent answers 500 "Something went wrong on our side", after the user's earlier links were already cancelled. Create User handles the same failure and says so. | `app_user.service.js issueInvite` | Send first, cancel the old links only once a new one is out; say the mail could not go. | Seen |  | THIS CHAT |
| U-05 | LOW | New User's form says "The user signs in with this email and password" while it invites by default; "— No linked employee —" carries an em dash; "New user", "Create user", "Save changes", "Set password" are sentence case on chrome; Username is not translated; the form's Status list shows ACTIVE, SUSPENDED, LOCKED. | `client/src/features/security/users.tsx` | Words per the invite default; No Linked Employee; Title Case; tr(); Active, Suspended, Locked. | Seen |  | THIS CHAT |
| U-06 | LOW | Every user row carries Invite, Password, (Reset MFA), Edit and Access, also on a phone. Invite stays offered to people who sign in every day, and a Super Admin is offered Password on the CEO's row, which the server then refuses. | `users.tsx row actions` | Edit and Access in view, the rest behind ⋮; Invite only for a user who has never signed in; no Password on a CEO's row for a non-CEO. | Seen |  | THIS CHAT |
| U-07 | LOW | A person's Signing Authorities are shown by their stored names, "Approver — authorises the document" and three more, so an em dash and an explanation sit on the chips; the approval chains call two of the same authorities "Signing Authority" and "Validating Authority". Found while writing the chapter. | `person-access.tsx; seeds 9020` | One set of names in `lib/rbac.ts` (`authorityLabel`): Authority to Issue, Validating Authority, Signing Authority, Line Manager; a company's own authority loses what follows a dash. | Seen |  | THIS CHAT |
| U-08 | LOW | Four refusals on the Users screen carry an em dash: inviting a suspended person, linking an employee from TEST, linking an employee record that is gone, and giving yourself a signing authority (which also named the stored code, "APPROVER"). Found while writing the chapter. | `app_user.service.js; capability.service.js` | Reworded with full stops; a test keeps every refusal in app_user.service.js free of one, another pins the authority one. | Code |  | THIS CHAT |

### Roles

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| R-01 | MED | The Line Manager tick on a role says "People who hold this role can approve for the people who report to them." A chain's Line Manager step uses the employee's Reports To, whatever role the manager holds; the tick only offers the role's holders as costing validators. | `client/src/features/security/roles.tsx RoleForm; iam_role is_line_manager` | Say what it does. | Code |  | THIS CHAT |
| R-02 | MED | A Super Admin is offered New Role, but cannot give the role any access (MOD-67 approve) nor give it to anyone (U-02). The role is made empty and stays empty until the CEO opens it. | `roles.tsx; permission.routes.js` | Follows U-02 and S-05; at least say on the role page who can set its access. | Seen | D3 | THIS CHAT |
| R-03 | MED | A role's **Hidden Fields** asks for a "Field Key" as free text ("Dotted path, e.g. dossier.margin"), lists hidden fields by that key, and suggested `invoice.cost_price` and `quotation.margin`, which the server never masks: hiding one saved a row, showed it on the role, and protected nothing. Found in the chapter's pictures. | `field-visibility.tsx; field_visibility.service.js; field-mask.js` | A list of the five fields the server masks, by name (Salary, Staff Personal Details, Operations File Margin, Supplier Cost Rates, Ledger Accounts); the server refuses any other key; a test holds the two lists equal. | Seen (picture ctl-role-page) |  | THIS CHAT |

### Approvals and Approval Chains

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| A-01 | HIGH | The leave chain never reaches its approver. Its one step names Management with the APPROVER capability; nobody holds the capability and Management has no approve on MOD-15. Nadège (Management, Brice's manager) was notified "awaiting your approval", found an empty queue and Awaiting Me, and Approve answered "No permission to approve for MOD-15". Only the CEO can decide a leave. | `migration 0469 (leave step); approval-permission.js; executor.js assertEligible; seeds 9021` | Owner decision on who approves leave; then a seed that reaches them, and the designer's warning (A-03). | Seen | D5 | THIS CHAT |
| A-02 | HIGH | An approval can be recorded while the thing approved fails. Patrick approved Brice's leave; the leave refused (not enough days, 422), yet the approval stayed Approved, the leave stayed Requested with nothing left to decide, and Brice was told "Your leave request was approved". Only a party change runs the approval and the change in one transaction. | `workflow.service.js actApproval; on-approved.js (atomic only for party_change); leave_allowance.service.js decide` | Run every chain's change in the approval's transaction, so a refusal leaves the item waiting with the reason. | Seen |  | THIS CHAT |
| A-03 | MED | The chain designer offers every role for a step, but outside Clients, Suppliers and Corporate Entities a role decides only if it also holds approve on the module. A company that names Finance on the payroll chain gets a chain that notifies Finance and refuses them. Nothing warns. | `approval-chains.tsx Who Decides; approval-permission.js ROLE_DECIDES` | Warn on the step, in words, when the role cannot decide; or let the step's role decide everywhere (owner). | Code | D4 | THIS CHAT |
| A-04 | MED | A step's required capability (Signing Authority) is enforced but never shown: the leave step reads only "Management". Editing the chain carries it along unseen. | `approval-chains.tsx toDraft (capability_code kept, not drawn)` | Show it on the step and in the designer, with a way to clear it. | Seen |  | THIS CHAT |
| A-05 | MED | Control · Approvals needs MOD-67 view (CEO, Management, Super Admin). An approver with approve on their own module (a Finance head on payroll) cannot open it; their items are in My Workspace · Awaiting Me. The hub's comment says the opposite. | `client/src/features/control/hub.tsx; workflow.routes.js GET /approvals` | Correct the comment; the chapter sends approvers to Awaiting Me. | Code |  | THIS CHAT |
| A-06 | MED | Approval notifications name a fragment of an internal id: "Party change 2cc4b85f is awaiting your approval", "Your party change dd8ae703 was rejected". | `executor.js notify; on-approved.js subjects` | Name the record, as the Approvals list does. | Seen |  | THIS CHAT |
| A-07 | MED | A decision taken in the approval engine writes no Audit Log line. A client change is logged by the Clients module itself; a leave, payroll, costing, purchase or cash approval or rejection leaves nothing, though the Audit Log says it records every approval. | `executor.js act` | One line per decision (approved, validated, rejected, skipped), with the step and the reason. | Seen (leave approval, no line) |  | THIS CHAT |
| A-08 | LOW | The Approvals list prints "Amount · XAF" whatever the company's currency; amounts in a change's subject read "50,000,000 to 75,000,000"; the KPI and Validate, Approve, Reject labels skip tr(); a leave's dates are joined with an en dash. | `client/src/features/governance/approvals.tsx` | Company currency, day-first figures, tr(), "to". | Seen |  | THIS CHAT |
| A-09 | LOW | On the chain list, Needs No Approval sits under no column at the end of every row, and reads as a status rather than a switch. | `approval-chains.tsx` | Put it in the chain window, or label the column. | Seen |  | THIS CHAT |
| A-10 | INFO | A leave request with no days left is accepted, then can never be approved (A-02 turns that into a clear refusal). | `leave_allowance.service.js create` | Refuse at request time. | Seen |  | HR CHAT |
| A-11 | MED | In TEST, every step of every chain warned that its role could not decide, the CEO's included: the warning (A-03) read TEST's own copy of roles and grants, whose ids differ from the LIVE ids the chains are copied with. Found in the chapter's pictures. | `workflow.repo.js approvingRoles, capabilitiesHeld` | Both read `live.`, as identity always is. | Seen (picture ctl-chain-window, TEST) |  | THIS CHAT |

### Portal Access

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| P-01 | MED | Add Client Login needs MOD-29 create, which only Operations holds, and Operations cannot open Portal Access (MOD-67). On a new company only the CEO can add, resend or remove a client login on this page; the Super Admin sees client logins with no action. | `portal-access.tsx:156,250; seeds 9021` | Owner decision: give Portal Access's Add Client Login to MOD-67 edit, or keep it with the account managers on the client. | Seen | D8 | THIS CHAT |
| P-02 | LOW | Portal Access has no Hub › Control trail, unlike its eight neighbours. | `client/src/features/portal/portal-access.tsx` | Add the HubCrumb. | Seen |  | THIS CHAT |
| P-03 | LOW | Client names come from the first 50 clients; a login for client 51 reads "Client". | `portal-access.tsx useList("/clients")` | Ask for the names of the clients on the page. | Code |  | THIS CHAT |
| P-04 | MED | The client portal is a feature, off on a new company (platform seed 9110), and Portal Access does not know it: Add Client Login is offered, the dialog then answers "This is switched off for your company." Client logins are listed with buttons that fail the same way. Found while grounding the pictures. | `portal-access.tsx; portal_auth.routes.js PORTAL_CLIENT; seeds 9110` | Ask which portals are on; offer client logins only then, and say on the page that the client portal is off and who switches it on. | Seen |  | THIS CHAT |

### Audit Log

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| L-01 | MED | In TEST the Log reads the TEST trail only, so user, role and access changes (which are always LIVE) never appear there, with nothing to say so. Portal grants are kept per environment and do appear. | `audit_ledger.controller.js list (req.tenantDb)` | Say on the TEST Log that people and access are in LIVE, or read them from LIVE. | Seen |  | THIS CHAT |
| L-02 | LOW | Security Events show raw values (priority codes, MOD-67, entity refs); Restore Queue shows the raw record ref; "New review", "Request restore", "Restore requested", "Soft-deleted", "Ledger is empty" are sentence case on chrome; the Restore tab prints a paragraph on maker-checker. | `client/src/features/governance/audit.tsx` | Labels, Title Case, the paragraph behind the ⓘ. | Code |  | THIS CHAT |
| L-03 | LOW | An access review's window printed each person's roles as "[object Object]", its decisions as the stored words ("approved", "revoked", "undecided"), its buttons and counts untranslated and in sentence case ("Complete review", "Start review", "of 7 decided"), and said it "recertifies" access, which it does not (S-08). Found while writing the chapter. | `client/src/features/governance/audit.tsx` | Roles by name; Keep, Mark to Remove and Flag, shown as Kept, Marked to Remove, Flagged; Title Case and French; the window says a decision is a record and changes nobody's access. | Seen |  | THIS CHAT |

### Compliance Flags, Overview, AI Control

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| O-01 | LOW | Overview's tile labels (Approvals Waiting, Open Compliance Flags, Documents, AI Spend This Month) skip tr(). | `client/src/features/control/overview.tsx` | tr() with fr keys. | Code |  | THIS CHAT |
| AI-01 | LOW | AI Control prints amounts in "CFA" whatever the company's currency; "Remove budget" and "Set budget and stop" are sentence case; the no-budget notice runs its title into its sentence ("No monthly budget is set Praxis AI has no spending limit"). | `client/src/features/ai-control/pages.tsx` | Company currency, Title Case, a full stop. | Seen |  | THIS CHAT |
| AI-02 | INFO | AI Settings needs MOD-70 approve, held by nobody: only the CEO sets the budget. Josiane's personal MOD-70 edit opens the tab but not Settings. | `ai-control/pages.tsx; ai routes` | As designed; the chapter says so. | Seen |  | NONE |

### Filming ground

| # | Sev | Finding | Where | Fix | Evidence | Decision | Owner |
|---|---|---|---|---|---|---|---|
| G-01 | LOW | Portal Access is empty in LIVE and TEST, and the Audit Log's Security Events and Access Reviews are empty: the pictures would show empty states. | `scripts/video/ground.js` | `ensureControlData`: an invented client login and auditor, an access review. | Seen |  | THIS CHAT |

## State at Finish (Control chat, 15/12/2026)

36 DONE, 1 PARTIAL (A-02), 2 OPEN (S-08 with the owner, A-10 with the HR chat), 3 CLOSED by decision or as information (S-04, S-07, AI-02). Each DONE row has a test; the tracker gives the commit, the test and the date.

What changed, in short:

- **D1, D2.** Only a CEO changes a CEO's email, username, employee link, status, roles, 2FA or invitation; the old address is told of any email change. Suspend and Lock revoke every session, and an account that is not Active cannot refresh.
- **D3.** A Super Admin gives any role but CEO, counted on the roles ADDED (U-01), never beyond their own level and never on a role they hold.
- **D4.** A step nobody but the CEO could decide says so under it, the save asks first, and the Audit Log records the warning. In TEST the warning reads LIVE's roles (A-11).
- **D5.** Leave goes to the requester's line manager, then the CEO (A-01).
- **D6.** Remove deletes a user who never signed in and archives anyone else; Archived lists them and Restore brings them back with their roles.
- **D8.** Portal Access adds, resends and removes client logins for whoever may edit it, and says when the client portal is off.
- **A-02, A-07.** Leave and payroll approvals commit in one transaction with their change, and every decision in the engine writes one Audit Log line.
- **Found while writing the chapter:** authority names and access review decisions printed codes (U-07, L-03), four refusals on Users carried an em dash (U-08), Hidden Fields took any typed field name and the server silently ignored the unknown ones (R-03).

Checked on the filming copy as Patrick, Josiane, Nadège, Serge, Brice and Arlette, in TEST and in LIVE, desktop 1440 and phone 390, and in the 16 pictures of `doc/manual/control.md`.

Not verified, or left:

- **A-02, partly.** Six approval handlers in other areas (costing, cash request, final invoice, purchase order, supplier invoice, purchase request) still run their change outside the approval's transaction. They belong to their areas' chats.
- **S-08, with the owner.** An access review records decisions only: Mark to Remove changes nobody's access, and a reviewer can decide their own row. The chapter says so plainly.
- **A-10, with the HR chat.** A leave request with no days left is accepted and then refused at approval.
- No client login is pictured: the client portal is off on the filming copy, as it is on a new company. Not worked around.
- Not checked in a real phone browser; the phone checks were a 390px viewport in Chromium.
