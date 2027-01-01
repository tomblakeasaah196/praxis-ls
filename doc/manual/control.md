---
title: Control
area: control
summary: Who works in Praxis and what each person may do, who approves what and in what order, the compliance flags, the people outside your company who sign in, the record of everything done, and what Praxis AI costs.
covers: client/src/features/control, client/src/features/governance/approvals.tsx, client/src/features/governance/approval-chains.tsx, client/src/features/governance/use-decide-approval.tsx, client/src/features/governance/audit.tsx, client/src/features/security/users.tsx, client/src/features/security/person-access.tsx, client/src/features/security/work-email.tsx, client/src/features/security/roles.tsx, client/src/features/security/access-editor.tsx, client/src/features/security/role-chips.tsx, client/src/features/portal/portal-access.tsx, client/src/features/vault/compliance-flags.tsx, client/src/features/vault/compliance-card.tsx, client/src/features/ai-control/pages.tsx, src/modules/security/app_user, src/modules/security/permission, src/modules/security/audit_ledger, src/modules/workflow/workflow.service.js, src/modules/vault/compliance_flag, src/modules/portal_auth
---

Control is where your company decides who does what in Praxis. Nine tabs, from the daily to the
occasional: what waits for a decision (**Approvals**), who decides it and in what order (**Approval
Chains**), what the compliance checks found (**Compliance Flags**), the people who sign in (**Users**) and
what each kind of job may do (**Roles**), the people outside your company who sign in (**Portal
Access**), the record of everything done (**Audit Log**) and what Praxis AI costs (**AI Control**).

Most people only ever see **Overview** and **Compliance Flags** here. The rest is for your administrator,
your management and the CEO.

## Who Can Do What {#ctl-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can change |
|---|---|---|
| CEO | Every tab | Everything. The CEO passes every check, so their access cannot be limited |
| Super Admin | Every tab | Approval chains; users, their roles (any but CEO), branch access; roles' names; portal access; compliance flags. Sees the Audit Log and AI Control |
| Management | Every tab but the Audit Log | Nothing here: it sees |
| Operations, Sales, Human Resources, Fleet, Procurement, Warehouse | **Overview** and **Compliance Flags** | Compliance flags: upload, request, waive |
| Finance, Accountant | **Overview** and **Compliance Flags** | Nothing here: it sees |

Two things stay with the CEO on a new company, because they decide what everyone else may do: what a
role can do ([Change What a Role Can Do](#ctl-role-access)), and a person's extra access and signing
authorities ([Give Someone Access](#ctl-user-access)). The CEO can give that to another role, in Roles,
on the *Control: Users & Roles* line, at **Approve**.

**Approvals** also opens for anyone who has something to decide, whatever their role: whoever may approve a
kind of record, holds a role named in the approval chain of clients, suppliers, your own companies or treasury
accounts, or is someone's line manager. They read only what they may answer.

A tab you cannot open is not in your tab bar, and a button you cannot use is not drawn.

## Overview {#ctl-overview screen=/control/overview}

Overview counts what wants attention, and each figure opens the tab it counts.

![Control's Overview](shot:ctl-overview)

| Part | What it shows |
|---|---|
| **Approvals Waiting** | Requests waiting for a decision you may take ([Approvals](#ctl-approvals)) |
| **Open Compliance Flags** | Problems the compliance checks found and nobody has dealt with ([Compliance Flags](#ctl-flags)) |
| **Documents** | The documents in your Library, and how many arrived this month |
| **AI Spend This Month** | What Praxis AI cost this month, and the budget it stops at ([AI Control](#ctl-ai)) |
| **Recent Documents** | The last documents you opened in the Library. Press one to read it. **Nothing uploaded yet.** there means you have opened none |

You see the figures for what you can open: someone who cannot open Approvals has no **Approvals
Waiting**.

[Watch: what Overview counts](video:ctl2-decisions-and-the-record@00:28)

## Approvals {#ctl-approvals screen=/control/approvals}

Approvals lists the requests waiting for a decision you may take: those whose step you may decide, and
every one for the CEO. LIVE and TEST each have their own list. In TEST, a change to a client, a supplier,
one of your own companies or a treasury account applies at once and never waits.

Deciding one is explained where you meet it: from **Awaiting Me** on your day
([Read an Alert or an Approval](#ws-today-alerts)), on a client or supplier
([Changes That Wait for Approval](#mdp-approvals)), and when Praxis AI asks you to confirm a change
([Confirm a Change](#ai-confirm)). This section is the list itself.

![The Approvals list](shot:ctl-approvals)

| Column | What it shows |
|---|---|
| **Pending**, **To Validate**, **To Approve** | How many wait, and how many at each kind of step. Press one to see only those |
| The search box | Finds a request by its number, its client or who asked |
| **Item** | What waits: the record and the change, such as a leave request with its dates. An invoice, a supplier's bill or another record of money says whose it is, its number and its day; an invoice or a bill also says its operations file. An invoice that differs from its quotation says why under it: *Differs from the quotation: …*. A paper that gets its number at its approval has none yet: it goes by its client, its supplier or its file, such as *Payment request for SLS-OPS-2026-0012* |
| **Approval Chain** | The chain it is on ([Approval Chains](#ctl-chains)), and under it the step it has reached: **Validate** or **Approve**, and its number. **Line Manager** when it waits for the requester's manager, **You, as Line Manager** when that is you. **On Its Screen** when it is decided on its own screen |
| **Raised By** | Who asked. **You** when it was you |
| **Amount · XAF** | Its amount, when it has one |
| **Waiting Since** | When it arrived |

Each row has one button, **Review**, and a press anywhere on the row does the same: it opens the request to
be decided ([Review a Request](#ctl-approval-review)).

Who may decide a request:

- the person the step names: the requester's line manager, for a **Line Manager** step;
- for a step that names a role, someone who holds that role and may approve on that kind of record.
  On clients, suppliers, your own companies and treasury accounts, holding the role is enough;
- the CEO, always.

Nobody decides their own request. The CEO may, and Praxis records it as a CEO decision on their own
item.

### Review a Request {#ctl-approval-review}

1. Open [Control · Approvals](/control/approvals) and press **Review** on the row. The window shows the paper
   as it prints, its facts beside it, and the decision at the bottom. A request with no paper, such as a leave
   request, shows its facts alone.
   ![A request opened to be decided](shot:ctl-approval-review)
2. Read the paper, then what stands beside it:

   | Part | What it shows |
   |---|---|
   | **Details** | The facts of the record: its client or supplier, its file, its amount, its dates. For an invoice that differs from its quotation, the reason, under **Difference from the Quotation**. For a leave request, the days asked for and the balance |
   | **This Request** | Who asked, since when, the approval chain and the step |
   | **Refused Before** | It was refused and sent again: who refused it, when and why |
   | **Changed Since It Was Refused** | What its author corrected in a costing since that refusal |
   | **What Changed** | What is new since the version approved before: the total before and now, and the lines added, changed or removed. With a version number, the title reads Changed in Version 2, for example |
   | **Open Record** | Opens the record's own page |

3. Press **Approve**, or **Validate** at a checking step. To refuse it, press **Reject**, write the
   **Reason for Rejection**, and press **Reject Request**: the requester reads your reason.
4. The next request opens by itself. At the bottom, *2 of 5* says where you are, and **Previous Approval**
   and **Next Approval**, the two arrows, move between them without deciding.

When another step follows your answer, a message says which step is done and who decides next.

A request decided on its own screen, such as a salary advance, has **Open to Answer** in place of the
decision: it opens that screen.

Approving most papers signs them. When your company signs its documents in Praxis, the last person to
approve a quotation, a transit order, a delivery note, an invoice, a purchase order or another paper we
sign is asked for their password, or their fingerprint. Their name and job title are printed on it, with
their signature. **You Have No Signature Image** warns you before you answer that only your name will be
printed: **Add My Signature** opens [My Signature](/workspace/my-signature).

Every decision is in the [Audit Log](#ctl-audit): who decided, which step, and the reason for a
rejection.

[Watch: deciding a request](video:ctl2-decisions-and-the-record@00:39)

[Watch: approving on a phone](video:ctl2-decisions-and-the-record@01:22)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing awaiting you | No request waits for you | Nothing |
| No Matching Approvals | Nothing fits your search or the total you pressed | Press **Clear Filters** |
| Step 1 of 2 approved. It now waits for: CEO. | Your answer is recorded, and someone else decides the next step | Nothing |
| Step 1 of 2 approved. Step 2 is yours too. | You also decide the next step | Review it again and answer |
| Nothing else is waiting for you. | You answered the last one | Nothing |
| You asked for this, so somebody else answers it. | It is your own request: it has no decision buttons | Leave it to your approver |
| Your role may read this request. Another role answers it. | The step is another role's | Leave it to them |
| The Paper Is Not Shown | You may decide, but your access does not include the paper | Ask for access to that paper, or decide on the facts |
| You raised this. Approve it as CEO? | You are the CEO and the request is yours | **Approve as CEO**, or **Leave It** |
| Say why this is rejected. | **Reason for Rejection** is empty | Write the reason: the requester reads it |
| Approved and signed. | The paper is approved and carries your signature | Nothing |
| Approved, but your signature could not be put on it. Open it to sign it. | The paper is approved, without your signature | Open its record and sign it there |

#### Related

- [Approval Chains](#ctl-chains)
- [Read an Alert or an Approval](#ws-today-alerts)

## Approval Chains {#ctl-chains screen=/control/approval-chains}

An approval chain says who decides a kind of request, step by step. Each line is an event that can wait
for a decision, such as a leave request, a payroll run or a purchase order.

![The Approval Chains list](shot:ctl-chains)

| Part | What it shows |
|---|---|
| **All Events** | Every event that can wait for a decision. Press a total to see only those |
| **Chains On** | Events that wait for a decision, with a chain switched on |
| **Chains Off** | Events whose chain is switched off. Shown only when there is one |
| **No Chain Yet** | Events that should wait, with no chain set up yet |
| **Need No Approval** | Events your company decided need no chain |
| The search box | Finds a chain by its name, its event or who decides one of its steps |
| **Approval Chain** | The chain's name, and under it **Starts when:** the event |
| **Steps** | Who decides, in order |
| **Status** | **On**, **Off** or **No Chain Yet** |
| **Waiting** | How many requests are on it now |
| **Needs No Approval** | Switches the event off ([Turn Approval Off or On](#ctl-chain-none)) |
| **Set Up Chain** | On an event with no chain yet: starts one with no steps, and opens it |
| **No Approval Needed** | Under the list: the events with no chain by choice, each with **Needs Approval**. When somebody still answers, the line says who |

A chain runs in LIVE and TEST alike. A change saved in LIVE is copied to TEST.

A new company starts with these chains:

| Chain | Steps |
|---|---|
| *Leave request*, *Payment request, step 1: check* | The requester's line manager, then the CEO. With no manager on file, the CEO alone |
| *Client change approval*, *Supplier change approval*, *Corporate entity change approval*, *Treasury account change approval*, *Account opening approval*, *Payroll run*, *Costing*, *Quotation*, *Transit Order*, *Delivery Note*, *Payment request, step 2: approval*, *Final invoice*, *Supporting Bills*, *Credit Notes*, *Purchase order*, *Supplier invoice*, *Purchase request*, *Loan*, *Payment Receipts*, *Advance Receipts*, *Goods Received Notes*, *Warehouse Receipts*, *Stock Counts*, *Trip Sheets*, *Work Orders*, *Bank Letters*, *Payment Reminders* | The CEO |

A line manager who also holds the role of the next step answers once, and that answer counts for both
steps. So a person who reports to the CEO needs one answer from the CEO, not two.

The other events have no chain until your company sets one up. A kind of payment request with no chain of
its own follows the two payment request chains.

A receipt, a goods received note, a count, a trip or a repair records something that has already happened:
it counts at once, and only its paper waits for the approval.

The last approval of a final invoice, a credit note or a supplier invoice also posts it, on the date chosen
when it was sent. A supplier invoice that is rejected goes back to [Payables](/payments/payables) with the reason: correct
it there and send it again. A costing that is rejected goes back to [Costing](/costing/costing) the same way.

[Watch: reading a chain](video:ctl2-decisions-and-the-record@01:39)

### Change a Chain {#ctl-chain-edit needs="MOD-67 edit"}

1. Open [Control · Approval Chains](/control/approval-chains) and press the chain. Its window opens on
   **Steps**. ![A chain's window](shot:ctl-chain-window)
2. Change the steps. Each step says:

   | Field | What it says | Needed |
   |---|---|---|
   | **Who Decides** | **The requester's line manager** (from **Reports To** on their employee record), or a role | Yes |
   | **Decision** | **Approve**, or **Validate** for a checking step before the approval | Yes |
   | **More Conditions** | Opens four more | No |
   | **Part of the Company** | Only people in that branch or department, or above it, decide. **Company-wide** when empty | No |
   | **Authority Required** | Only people given that authority in Users decide: **Validating Authority** or **Signing Authority** | No |
   | **From Amount (XAF)** and **Up to Amount (XAF)** | The step applies only to requests in that range, such as `5 000 000` and above | No |

3. Press **Add Step** to add one at the end. Use the arrows to move a step, and the bin to remove it.
4. Under **What Changed**, say in a few words why, such as `Finance checks before the CEO`. It shows in
   the chain's history.
5. Press **Save Changes**.

Requests already waiting finish on the steps they started with. The change applies to the next one.

A step that nobody but the CEO could decide says so in a box under it, such as *Finance / Treasury
cannot decide this step: the role has no Approve on this register. Only the CEO could.*
![A step nobody but the CEO could decide](shot:ctl-chain-warning)

You may save it anyway: **Save a chain only the CEO can finish?** lists the steps, and **Save Anyway**
saves. The Audit Log records the warning with the change. To make the step work, give the role
**Approve** on that kind of record ([Change What a Role Can Do](#ctl-role-access)), or give someone the
authority the step asks for ([Give Someone Access](#ctl-user-access)).

**Chain On**, beside the name, pauses a chain: nothing new waits on it until it is switched on again. When you
save with it off, Praxis first says who decides instead, or that nobody does, and asks you to confirm.

[Watch: adding a step to a chain](video:ctl2-decisions-and-the-record@02:23)

### Turn Approval Off or On {#ctl-chain-none needs="MOD-67 edit"}

1. On the event's row, press **Needs No Approval**.
2. Read what it means. Press **Needs No Approval**, or **Use No Chain** when somebody is still asked.
   **Keep Approval** or **Keep It** leaves it as it is.

> **Important:** When the window says so, that event goes through from then on with nobody checking it.
> Requests already waiting keep their approvals. The Audit Log records who switched it off.

Some requests are always put to somebody. Without a chain, a payment request, a costing, a purchase order, a
purchase request, a supplier invoice, a loan, a payroll run, a leave request or a treasury transfer goes to
whoever may approve that kind of record, and whoever may approve a credit note posts it.

To check it again, press **Needs Approval** on its row under **No Approval Needed**. Its chain opens,
switched off, so you can look at it before you switch it on. An event with no chain yet has **Set Up
Chain**, which starts one with no steps.

[Watch: turning approval off, or keeping it](video:ctl2-decisions-and-the-record@03:33)

### Read a Chain's History {#ctl-chain-history}

1. Open the chain.
2. Press **History**. Each version shows who saved it, when, what changed and the steps it had.
   **Current** is the one in force.

[Watch: a chain's history](video:ctl2-decisions-and-the-record@03:23)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Approval chain saved. | The change applies to the next request | Nothing |
| <chain> now needs no approval. | The event goes through unchecked | Nothing, or **Needs Approval** to undo it |
| <chain> now uses no chain. | Whoever may approve that kind of record is asked instead | Nothing, or **Needs Approval** to undo it |
| No Matching Approval Chains | Nothing fits your search or the total you pressed | Press **Clear Filters** |
| It needs approval again. Set up its chain. | The event had no chain | Press **Set Up Chain** |
| Close without saving? | You are closing a chain you changed | **Keep Editing**, or **Close Without Saving** |

#### Related

- [Approvals](#ctl-approvals)
- [Roles](#ctl-roles)

## Compliance Flags {#ctl-flags screen=/control/compliance-flags}

Compliance Flags shows what the compliance checks found: a client with no tax certificate, a supplier
whose licence ran out, an employee with no work permit on file. One card per client, supplier or person,
worst first.

![Compliance Flags](shot:ctl-flags)

| Part | What it shows |
|---|---|
| **Flags**, **Waived**, **Rules** | What is open now; what your company decided does not apply, with the reason; and every rule the checks run, with its severity |
| **Run Checks** | Runs every check again now. They also run by themselves every night |
| The filters | **All**, **Documents**, **Parties**, **Staff**, **Finance**, **Signatures**, a search by name, and the severity |
| A card | The record, its problems in words, and an action for each |

The severities, worst first: **Hard Block**, **Escalated**, **Red**, **Soft Block**, **Warning**,
**Info**.

[Watch: what the checks found](video:ctl2-decisions-and-the-record@03:58)

### Deal With a Flag {#ctl-flag-act needs="MOD-65 edit"}

1. Open [Control · Compliance Flags](/control/compliance-flags).
2. On the card, press what fits:
   - **Upload**, when you have the missing document: pick it, say which document it is, and it is filed
     on the record;
   - **Request Documents**, at the top of the card, to ask a client or a supplier for everything that is
     missing. **Request by Email**, in the menu of one problem, asks for that document alone;
   - **Open**, for anything else, such as a date to correct.
3. To ask by email, check who it goes to, tick the **Documents** you need, set **Due by (Optional)** if there is a date,
   read the message, and press **Send Request**. With several documents, the button says how many, such as
   *Request 3 Documents*. They reply to the email, and what they send comes back to
   the card, with **Approve** or **Send Back** for each file. With no answer, **Chase Again** writes a reminder
   to read before it goes, once a day at most.
4. The flag closes at the next check once the problem is gone. Press **Run Checks** to check now.

[Watch: the action on each problem](video:ctl2-decisions-and-the-record@04:18)

### Waive a Flag {#ctl-flag-waive needs="MOD-65 edit"}

When a rule does not apply, such as a tax certificate a client is exempt from:

1. On the card, open the menu of the problem and press **Waive**.
2. Say why, in a few words, and press **Waive Flag**.

The flag moves to **Waived**, with your reason and your name, and the Audit Log records it. On
**Waived**, **Revoke**, then **Revoke Waiver**, brings it back at the next check if the problem is still
there.

[Watch: waiving a flag](video:ctl2-decisions-and-the-record@04:27)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing open | Every check that ran came back clean | Nothing |
| Nothing matches these filters | There are flags, but none fits your filters | Press **All**, or clear the search |
| Checks finished: 42 clients and suppliers, 18 employees. | The checks ran again, over that many | Read the cards |
| Checks finished, but 2 clients or suppliers could not be checked. Try again, or report it. | Some records were not checked | Press **Run Checks** again, then report it |
| Request recorded. TEST mode holds the email: nothing is delivered. | You are in TEST | Switch to LIVE to send it |
| No mailbox to send from. | Your company has no mailbox connected | Press **Connect a Mailbox**. A client with people on the client portal can be asked there instead |

## Users {#ctl-users screen=/control/users}

Users lists everyone who signs in to Praxis at your company.

![The Users list](shot:ctl-users)

| Part | What it shows |
|---|---|
| **Users**, **Active**, **Suspended**, **Locked**, **2FA Enrolled**, **Archived** | How many people of each kind. Press one to see only those. **Archived** is the people removed after they had worked here |
| The search box | Finds a person by their name or email |
| **Work Email Changed** | Their employee record has a new work email, and they still sign in with the old one ([Confirm a New Work Email](#ctl-user-email)). It is also a total, when somebody waits |
| **Status** | **Active** signs in. **Suspended** and **Locked** cannot |
| **2FA** | **On** when they use an authenticator app |
| **Last Sign-in** | When they last signed in |

Press a person to open their page: their roles, extra access, signing authorities, branches and sessions
([Give Someone Access](#ctl-user-access)). At the top of it:

| Button | What it does |
|---|---|
| The pencil | **Edit User**: their name, email, username, status and employee record |
| The ⋮ | **Send Invitation**, **Set Password**, **Reset Authenticator** when they use an authenticator app, and **Remove User** |

Logins are always LIVE. TEST and LIVE share the same people.

[Watch: the list of users](video:ctl1-people-and-access@00:29)

### Add a User {#ctl-user-new needs="MOD-67 create"}

1. Open [Control · Users](/control/users) and press **New User**.
   ![The New User window](shot:ctl-user-new)
2. Fill in the window:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Employee** | Their staff record, if they have one. It gives their name, and fills in their work email | No |
   | **Full Name** | As colleagues know them, such as *Amina Ndoumbe*. With an employee record, it comes from there | Yes |
   | **Email** | Their work address. They sign in with it | Yes |
   | **Username** | A short name they may sign in with instead | No |
   | **Status** | **Active** | Yes |
   | **Roles** | What they do here ([Roles](#ctl-roles)). You may give any role but CEO | No |

3. Leave **Email them an invitation to set their own password** ticked. They get a link, good for 72
   hours, and choose their own password: nobody else ever knows it.
4. Press **Create User**. Their page opens, to give them more access if they need it.

A role adds access. Someone with no role signs in to My Workspace and nothing else.

[Watch: adding a colleague](video:ctl1-people-and-access@01:27)

### Change Someone's Name or Email {#ctl-user-email needs="MOD-67 edit"}

For somebody with an employee record, both start there: change them in
[People & HR](#people-edit). For a login with no employee record, open the person, press the pencil and
type them here.

- Their name changes in Users and in chat as soon as the employee record is saved.
- Their email does not. It is what they sign in with, so an administrator confirms it:

1. Open [Control · Users](/control/users). Their row says **Work Email Changed**. Press it: their page opens.
2. Press **Confirm New Email** and read the two addresses.
3. Press **Use the New Email**, and they sign in with it from now on. Their password stays the same, and
   Praxis writes to both addresses. Or press **Keep the Current Email**, and nothing changes for them.

### Give Someone Access {#ctl-user-access}

1. Open [Control · Users](/control/users) and press the person. Their page opens.
   ![A person's access](shot:ctl-user-access)
2. {needs="MOD-67 edit"} Under **Roles**, press a role to give it or take it away, then press **Save
   Roles**. You may give any role but CEO.
3. {needs="MOD-67 approve"} Under **Extra Access**, give this person alone more than their roles do: a
   family or a module at **View**, **Work**, **Approve** or **Full**. **Copy access from…**, then **Copy**, gives
   them exactly someone else's roles and extra access.
4. {needs="MOD-67 approve"} Under **Signing Authorities**, press an authority to give it: **Validating
   Authority** and **Signing Authority** are the ones an approval chain's step can ask for.
5. {needs="MOD-67 edit"} Under **Branch Access**, press the branches and departments whose records they
   may see. With none pressed, they see every record.
6. Under **Sessions**, see where they are signed in, and press **Sign Out** to end one.

Three things are never allowed, whoever you are: changing your own access (the page says **This Is
You**), giving more than you hold yourself on a module, and changing the access of a role you hold.
Ask another administrator.

The CEO's page says **Always Full Access**: the CEO passes every check.

[Watch: giving someone access](video:ctl1-people-and-access@03:19)

[Watch: access on a phone](video:ctl1-people-and-access@04:45)

### Suspend or Lock Someone {#ctl-user-suspend needs="MOD-67 edit"}

1. Open the person and press the pencil.
2. Set **Status** to **Suspended**, or **Locked**, and press **Save Changes**.

They are signed out everywhere at once, and cannot sign in until their status is **Active** again.
Everything they did keeps their name. Locked is what Praxis does by itself after too many wrong
passwords; you may also set it yourself.

[Watch: suspending someone](video:ctl1-people-and-access@02:19)

### Send an Invitation or Set a Password {#ctl-user-invite needs="MOD-67 edit"}

Open the person, and press the ⋮ at the top of their page.

- **Send Invitation** emails a new link. Any link sent before stops working
  once the new one is out. Use it for a new person whose link ran out, or someone who forgot their
  password.
- **Set Password** sets one for them. They are asked to change it. It signs nobody out: to do that, end
  their **Sessions**. Prefer the invitation: then nobody but them knows it.
- **Reset Authenticator**, when they lost the phone with their authenticator app: they sign in with their
  password alone until they set a new one up.

[Watch: sending the invitation again](video:ctl1-people-and-access@02:12)

### Remove a User {#ctl-user-remove needs="MOD-67 delete"}

1. Open the person, and press the ⋮ at the top of their page, then **Remove User**.
2. Read what happens and press **Remove User**.

> **Important:** Someone who never signed in is deleted. Anyone who did is signed out and archived:
> gone from lists and pickers, with their name kept on everything they did.

To bring an archived person back, press **Archived**, open the person and press **Restore**. They come back
with the roles they had.

You cannot remove yourself, or the last CEO.

[Watch: removing a user](video:ctl1-people-and-access@02:45)

### A CEO's Account {#ctl-user-ceo}

Only a CEO changes a CEO's email, username, employee record, status, roles or password, resets their
authenticator, or sends them an invitation. Anyone else can open the CEO's page, which has no
pencil and no ⋮ for them.

When anyone's sign-in email changes, Praxis writes to the old address and to the new one, so the person
knows.

[Watch: the managing director's account](video:ctl1-people-and-access@07:19)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Only a CEO changes a CEO's email, username, employee link, status or roles. | You are not a CEO | Ask the CEO |
| This person's name comes from their employee record. Change it there, in People & HR, and it changes here. | Their name is HR's to change | Change it on their employee record |
| The work email was changed again, to <email>. Check it and confirm it again. | HR changed it while you were reading | Read the new one, then confirm it |
| Another login already uses <email>. Change that one first. | Two people cannot sign in with one address | Change or remove the other login |
| Only a CEO can give the CEO role. | You gave the CEO role | Leave it to the CEO |
| You cannot give more than you hold yourself on <module>. | The role or access gives more than you have | Ask the CEO |
| You cannot change your own access. Ask another administrator. | It is your own row | Ask another administrator |
| Nobody can change their own roles. Ask another administrator. | It is your own row | Ask another administrator |
| You cannot remove yourself. Ask another administrator. | It is your own row | Ask another administrator |
| Cannot remove the last active CEO | Your company would have no CEO | Make someone else CEO first |
| The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their page. | The person is added, without their email | Press the ⋮ on their page, then **Send Invitation** |
| The invitation email could not be sent. Any link sent before still works. Check the company's email settings and try again. | The email did not go | Check Settings & Admin, then send again |
| This account is suspended or locked. Make it Active before sending an invitation. | They cannot sign in | Set **Status** to **Active** first |
| You cannot give yourself a signing authority. Another administrator must. | It is your own page | Ask another administrator |

## Roles {#ctl-roles screen=/control/roles}

A role is a kind of job, and what it may do in Praxis. A person gets what their roles give, plus any
extra access given to them alone.

![The Roles list](shot:ctl-roles)

| Part | What it shows |
|---|---|
| **Roles**, **Starter**, **Yours** | How many of each. Press one to see only those |
| **Role** | Its name |
| **Description** | What it is for |
| **Origin** | **Starter**, one a new company starts with, or **Yours**, one your company made |

Press a role to open its page: what it may do, the fields it does not see and its Control Tower band. At the
top of it, the pencil changes its name and description. A role your company made also has **Delete**, in
the ⋮.

[Watch: the list of roles](video:ctl1-people-and-access@04:59)

### Make a Role {#ctl-role-new needs="MOD-67 create"}

1. Open [Control · Roles](/control/roles) and press **New Role**.
2. Give it a **Name** and a **Description**.
3. {needs="MOD-67 approve"} Under **Start From**, pick a role to copy what it may do, or **An empty role**.
4. Tick **Line Manager** if people with this role are offered as validators of a costing. An approval
   chain's line manager step does not use it: it asks the requester's own manager.
5. Press **Create Role**. Its page opens, to set what it may do.

[Watch: making a role](video:ctl1-people-and-access@05:11)

### Change What a Role Can Do {#ctl-role-access needs="MOD-67 approve"}

1. Press the role. ![A role's page](shot:ctl-role-page)
2. Under **Access**, set each family of screens, or with **Modules** each screen, to a level:

   | Level | What it allows |
   |---|---|
   | **No Access** | Cannot open it |
   | **View** | Open, read and export |
   | **Work** | View, plus add and change |
   | **Pay** | Work, plus paying out cash. It does not approve. Only with **Modules**, on payment requests and treasury transfers |
   | **Approve** | Work, plus approve and the finance visa |
   | **Full** | Everything, including delete, paying out cash and live tests |

   **Custom** means the actions were set one by one.
3. It applies at once to everyone who holds the role.

**Copy access from…**, then **Copy**, makes the role's access the same as another's. **Control Tower Band** chooses the
figures people with this role see at the top of their Control Tower.

**Hidden Fields** hides a field from the role. A new role starts with **Salary** masked: its people read
no salary and no payslip but their own. For a role that works on pay, press **Show Again** on that line
and confirm, and its people see salaries at once. **Hide a Field** hides another field. When someone holds several roles,
the strictest one applies.

Someone who may not change what roles can do sees **Read Only** over the levels: they can still give
the role to people in Users. The CEO role says **Always Full Access** and cannot be limited.

[Watch: copying a role's access](video:ctl1-people-and-access@05:45)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Access copied. | The role now has the other's access | Nothing |
| You cannot change your own access. Ask another administrator. | You hold this role | Ask another administrator |
| The CEO role always has full access and cannot be changed. | It is the CEO role | Nothing |

## Portal Access {#ctl-portal screen=/control/portal-access}

Portal Access lists the people outside your company who may sign in: your clients' contacts, to their
client portal, and auditors, to your Audit Log.

![Portal Access](shot:ctl-portal)

| Part | What it shows |
|---|---|
| **All Logins**, **Clients**, **Auditors** | How many of each. Press one to see only those |
| The search box | Finds a person by their name, their email or their client |
| **Person** | Their name and email |
| **Portal** | The client whose portal they open, or **Auditor** |
| **Sign-In** | When they last signed in, **Invitation Sent**, **No Sign-In Yet**, or **Access Ended** once their last day has passed |
| **Access Ends** | The last day they may sign in |
| The ⋮ | **Resend Invitation**, which asks for their name first when it is missing, **Remove Access**, and for an auditor **Read Conversations** |

Press a person to change their name, their email and their last day of access; for a client login, also what
they see.

When your company's client portal is not switched on, the screen says **The client portal is off.**:
nobody can add a client login until Praxis switches it on. Auditors are not affected.

[Watch: people from outside](video:ctl1-people-and-access@06:29)

### Add an Auditor {#ctl-portal-auditor needs="MOD-67 edit"}

1. Open [Control · Portal Access](/control/portal-access) and press **Add Auditor**.
2. Enter their **Name** and **Email**, and the **Last Day of Access**, such as `31/03/2027`. An
   auditor's access always ends: 90 days from today is proposed.
3. Read the email it sends, and press **Send Invitation**.

Until that day, they read your whole Audit Log and may ask any member of staff a question in Smart
Comms. **Read Conversations** shows what they asked.

[Watch: adding an auditor](video:ctl1-people-and-access@06:44)

### Add a Client Login {#ctl-portal-client needs="MOD-67 edit or MOD-29 create"}

1. Press **Add Client Login**.
2. Pick the client. Then enter the contact's **Email** and **Name**.
3. Under **What They See**, choose **Everything**, **Shipments & documents** or **Billing**. Set a **Last Day of
   Access** if their access must end.
4. Tick **Portal admin** if they may manage their own colleagues' access.
5. Leave **Email them the invitation now** ticked and press **Send invitation**. Unticked, the button reads
   **Give access**, and you send the invitation later.

They see that client alone, and nothing of any other client. The account
manager can also do this from the client's page.

### Correct a Name or an Email {#ctl-portal-edit needs="MOD-67 edit"}

1. Press the person.
2. Correct the **Name** or the **Email**.
3. Press **Save**. With a new email, the button reads **Save and Send Invitation**: the invitation goes
   to the new address, and the old one can no longer open the portal.

To stop someone, press the ⋮ on their row, then **Remove Access**. They can be invited again later.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| An auditor's access needs an end date. | **Last Day of Access** is empty | Pick a day |
| The end date has already passed. Choose a later one. | The day is in the past | Pick a later day |
| This person already has access to this client's portal | They already have a login there | Press the ⋮ on their row, then **Resend Invitation** |
| This person is already an auditor. Edit their own row. | The new email belongs to another auditor | Find that person in the list and press them |
| Access is given, but the invitation email could not be sent. Use Resend Invitation in the menu of their row. | The email did not go | Press the ⋮ on their row, then **Resend Invitation** |

## Audit Log {#ctl-audit screen=/control/audit}

The Audit Log is the record of what was done in Praxis, by whom and when: a document locked, posted or
reversed, a role or a person's access changed, an approval decided, a chain changed, a flag waived,
something Praxis AI did. Nobody can change it or delete from it, not even the CEO.

![The Audit Log](shot:ctl-audit)

| Part | What it shows |
|---|---|
| **Log** | Everything done, newest first. Press a row to see what it changed, before and after |
| **Security Events** | Sign-ins, refusals and changes to access, with **High Priority** for what needs a look |
| **Access Reviews** | Reviews of who has which roles ([Run an Access Review](#ctl-audit-review)) |
| **Restore Queue** | Records deleted at your company, waiting in case they are needed back |

In TEST, **Log** shows what was done in TEST. People, roles and access are always changed in LIVE, so
they are in the LIVE log; the screen says **This is the TEST log.**

[Watch: what the Audit Log keeps](video:ctl2-decisions-and-the-record@04:57)

### Find What Happened {#ctl-audit-find}

1. Open [Control · Audit Log](/control/audit).
2. Pick a period: **Today**, **Last 7 Days**, **Last 30 Days**, **Last 90 Days** or **Everything**.
3. Type a person, an action, a record or a module in the search, such as `Brice`.
4. Press a row to see who did it, when, and what it changed.

[Watch: finding what happened](video:ctl2-decisions-and-the-record@05:12)

### Run an Access Review {#ctl-audit-review needs="MOD-69 create"}

Once or twice a year, look at who has which roles, and record that you checked.

1. On **Access Reviews**, press **New Review**, give it a **Name** such as `Year-End Access Review 2026`
   and press **Start Review**. It takes down every active person and their roles as they are now.
2. Press the review. ![An access review](shot:ctl-audit-review)
3. For each person press **Keep**, **Mark to Remove** or **Flag**. A **Note** goes with the next one.
4. When everyone is decided, press **Complete Review**.

> **Important:** A review is a record. Marking someone to remove does not change their access: remove the
> role in [Users](#ctl-user-access).

[Watch: an access review](video:ctl2-decisions-and-the-record@05:40)

### Restore a Deleted Record {#ctl-audit-restore needs="MOD-69 edit"}

1. On **Restore Queue**, find the record and press **Request Restore**.
2. Someone else approves it: the person who deleted a record cannot be the one who restores it.

[Watch: the Restore Queue](video:ctl2-decisions-and-the-record@06:24)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Nothing in this period matches | Nothing done in that period matches the search | Widen the period or clear the search |
| This is the TEST log. | You are in TEST | Switch to LIVE for people, roles and access |

## AI Control {#ctl-ai screen=/control/ai}

AI Control shows what Praxis AI cost your company this month, against the budget it stops at.

![AI Control](shot:ctl-ai)

| Part | What it shows |
|---|---|
| **Spent This Month** | What Praxis AI cost so far this month, TEST and LIVE together |
| **Monthly Budget** | Where it stops, with **Warning at 80%**. **No limit** when none is set |
| **Questions**, **Average per Question** | How much it was used, and what a question costs |
| **Spend per Person** | Who used it, and what their questions cost |
| **Latest Questions** | The last questions, who asked, and what each cost |

At 80% of the budget, the screen and your administrators are warned. At 100%, Praxis AI stops for
everyone until the 1st of next month or until the budget is raised.

Who may use Praxis AI is a line in each role ([Change What a Role Can Do](#ctl-role-access)), not
here.

[Watch: what Praxis AI cost](video:ctl2-decisions-and-the-record@06:32)

### Set the Monthly Budget {#ctl-ai-budget needs="MOD-70 approve"}

1. Open [Control · AI Control](/control/ai) and press **Settings**.
2. Under **Monthly AI Budget**, enter the amount in **Monthly Budget (CFA)**, such as `250 000`, or leave it
   empty for no limit.
3. Press **Save Budget**.

A budget lower than what is already spent stops Praxis AI at once: **Stop Praxis AI for this month?**
asks first, and **Set Budget and Stop** confirms.

[Watch: setting the monthly budget](video:ctl2-decisions-and-the-record@06:48)

### Choose What Praxis AI Does by Itself {#ctl-ai-features needs="MOD-70 approve"}

1. Open [Control · AI Control](/control/ai) and press **Settings**.
2. Under **AI Features**, switch each line on or off. It applies to the whole company at once.

| Line | On | Off |
|---|---|---|
| **Suggest the accounts for a new Financial Dictionary entry** | A new entry arrives with its accounts proposed | The accounts are chosen by hand |
| **Open a long email with its summary, without pressing Summarise** | A long email, or a conversation of 5 emails or more, opens on its summary | A summary is written only when somebody presses **Summarise**, and costs nothing until then |

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Monthly AI budget saved | The new budget applies now | Nothing |
| Over 80% of this month's AI budget | Most of the budget is spent | Raise it, or let it stop |
| Praxis AI has stopped for everyone | The budget is spent | Raise it, or wait for the 1st |
| Enter an amount of zero or more, or leave it empty for no limit. | The amount is not a number | Type a number such as `250000` |

```shot ctl-overview
open: /control/overview
as: josiane
device: desktop
do:
  - click: button "Open Library"
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - click: [aria-label^="Back"]
  - wait: text "Recent Documents"
  - wait: 2000
marks:
  1: text "Approvals Waiting" | Requests waiting for a decision
  2: text "Open Compliance Flags" | Problems found by the checks
  3: text "AI Spend This Month" | What Praxis AI cost
  4: text "Recent Documents" | The last documents you opened
```

```shot ctl-approvals
open: /control/approvals
as: patrick
env: live
device: desktop
marks:
  1: text "To Approve" | Press a total to see only those
  2: text "Item" | What waits
  3: text "Raised By" | Who asked
  4: button "Review" | Opens it to be decided
```

```shot ctl-approval-review
open: /control/approvals
as: patrick
device: desktop
do:
  - click: :text("Transit order for"):visible
  - wait: dialog
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
crop: modal
marks:
  1: text "This Request" | Who asked, and the step
  2: text "Open Record" | The record's own page
  3: button "Reject" | Asks you why
  4: button "Approve" | Your answer
```

```shot ctl-chains
open: /control/approval-chains
as: josiane
device: desktop
marks:
  1: text "Chains On" | Events that wait for a decision
  2: text "Steps" | Who decides, in order
  3: button "Needs No Approval" | Lets the event through unchecked
```

```shot ctl-chain-window
open: /control/approval-chains
as: josiane
device: desktop
do:
  - click: text "Leave request"
  - wait: dialog
crop: modal
marks:
  1: textbox "Name" | The chain's name
  2: switch "Chain On" | Pauses or runs it
  3: combobox "Who Decides" | Each step's decider
  4: button "Add Step" | A step at the end
```

```shot ctl-chain-warning
open: /control/approval-chains
as: josiane
device: desktop
do:
  - click: text "Payroll run"
  - wait: dialog
  - click: button "Add Step"
  - select: combobox "Who Decides" 2 = Finance / Treasury
crop: modal
marks:
  1: combobox "Who Decides" 2 | A role that cannot decide here
  2: button "Save Changes" | Asks before it saves
```

```shot ctl-flags
open: /control/compliance-flags
as: josiane
device: both
marks:
  1: radio "Flags" | Flags, Waived and Rules
  2: button "Run Checks" | Checks again now
  3: [aria-label="Filter by area"] | Filters by kind
```

```shot ctl-users
open: /control/users
as: josiane
device: desktop
marks:
  1: button "New User" | Add a person
  2: text "Archived" | People removed
  3: searchbox "Search name or email…" | Finds a person
  4: text "Brice Mbarga" | Press a person to open their page
```

```shot ctl-user-new
open: /control/users
as: josiane
device: desktop
do:
  - click: button "New User"
  - wait: dialog
crop: modal
marks:
  1: textbox "Full Name" | Their name
  2: textbox "Email" | They sign in with it
  3: checkbox "Email them an invitation to set their own password" | They choose their own password
  4: button "Create User" | Adds them
```

```shot ctl-user-access
open: /control/users
as: patrick
device: desktop
do:
  - click: text "Nadège Tchouameni"
  - wait: button "All Users"
marks:
  1: button "Edit" | Name, email and status
  2: button "User Actions: Nadège Tchouameni" | Invitation, password, remove
  3: button "Save Roles" | Saves the roles pressed
  4: text "Extra Access" | More for this person alone
```

```shot ctl-roles
open: /control/roles
as: josiane
device: desktop
marks:
  1: button "New Role" | Make a role
  2: text "Origin" | Starter or yours
  3: text "Finance / Treasury" | Press a role to open its page
```

```shot ctl-role-page
open: /control/roles
as: patrick
device: desktop
do:
  - click: text "Finance / Treasury"
  - wait: button "All Roles"
marks:
  1: button "Edit Role" | Its name and description
  2: text "Access" | What it may do
  3: label "Copy access from" | The same as another role
```

```shot ctl-portal
open: /control/portal-access
as: josiane
device: desktop
marks:
  1: button "Add Auditor" | An auditor, until a set day
  2: text "The client portal is off." | Client logins wait for it
  3: text "Sign-In" | Whether they have signed in
  4: [aria-label^="Actions for"] | Resend the invitation, remove access
```

```shot ctl-audit
open: /control/audit
as: patrick
env: live
device: desktop
marks:
  1: radio "Log" | Everything done
  2: radio "Access Reviews" | Who has which roles
  3: label "Search the audit log" | A person, action or record
```

```shot ctl-audit-review
open: /control/audit
as: patrick
env: live
device: desktop
do:
  - click: radio "Access Reviews"
  - click: text "Year-End Access Review 2026"
  - wait: dialog
crop: modal
marks:
  1: button "Keep" | Their access is right
  2: button "Mark to Remove" | Remove it in Users
  3: button "Complete Review" | Once everyone is decided
```

```shot ctl-ai
open: /control/ai
as: patrick
device: desktop
marks:
  1: text "Spent This Month" | What Praxis AI cost
  2: button "Settings" | The budget
  3: text "Spend per Person" | Who used it
```
