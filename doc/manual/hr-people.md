---
title: People & HR · Your People
area: hr
summary: Everyone on your staff, from the day they are hired to the day they leave: their record, their papers, their pay, their contracts, and the organisation chart they sit in.
covers: client/src/features/hr/employee-360.tsx, client/src/features/hr/employee-wizard.tsx, client/src/features/hr/employee-form-model.ts, client/src/features/hr/employee-lifecycle.tsx, client/src/features/hr/employee-papers-panel.tsx, client/src/features/hr/employee-papers-settings.tsx, client/src/features/hr/employee-document-add.tsx, client/src/features/hr/import-employees.tsx, client/src/features/hr/contracts.tsx, client/src/features/hr/contract-page.tsx, client/src/features/hr/contract-state.ts, client/src/features/hr/contract-configure.tsx, client/src/features/hr/new-contract.tsx, client/src/features/hr/organisation.tsx, src/modules/master/employees, src/modules/hr/hr_contract, src/modules/security/scope
---

This chapter is about the people your company employs. **Employees** holds one record for each of them:
who they are, what they do, what they are paid, their papers and everything that has happened since they
joined. **Contracts**, on the same page, prepares, signs, renews and ends their contracts.
**Organisation** draws who works in which department and who reports to whom.

What an employee does for themselves, such as sending a paper HR asked for or signing their own contract,
is in [My HR](#ws-my-hr). If your company is only starting with Praxis, read [Where to Begin](#hr-begin) first.
A word you do not know, such as matricule or probation, is in [Words About People](#people-words).

## Who Can Do What {#people-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can change |
|---|---|---|
| CEO | Everything in People & HR | Everything |
| Human Resources | Everything in People & HR | Everything in People & HR: hiring, changing, suspending and ending employment, papers, contracts, and signing for the company |
| Super Admin, Management, Finance | Everything in People & HR | Nothing here: they see. Management and Finance do not see what people are paid, on the record or in a contract, until they are given the right to see salaries |
| Every other role | Only their own record, in **My HR** | Nothing here |

Three things on these pages belong to Control instead, because they decide who may sign in and what they
may see: opening a login for somebody, adding a department, and moving one. They are for the CEO or the
people your company trusts with [Users](#ctl-users).

A button you cannot use is not drawn. A tab of a person's record that you cannot open is not there.

## Employees {#people-employees screen=/hr/employees}

Employees lists everyone on the staff. Pick a person on the left, and their full record opens on the right. On a
phone, the record opens over the list. Press their picture at the top of the record to see it full size.

![The Employees page](shot:people-employees)

| Part | What it does |
|---|---|
| **Staff**, **Contracts** | The two views of the page. **Contracts** has [its own part](#people-contracts) |
| The search box | Finds a person by name or matricule |
| **New Employee** | Adds a person ([Add an Employee](#people-new)) |
| **Import** | Adds or updates many people from an Excel file ([Import Employees](#people-import)) |
| The gear | **Required Documents**: which papers each person must have on file ([Choose the Papers You Require](#people-papers-required)) |
| **Sort by** | The order of the list: by name, or by the day each record was last changed, which is under the name |
| A dot beside a name | This person has no login yet |

Filters sit above the list. The three about papers appear only when somebody needs them:

| Filter | Who it keeps |
|---|---|
| **All** | Everyone |
| Awaiting a login | The people with no Praxis account |
| **Not started** | The people whose first day has not come |
| Papers Missing | A required paper is not on file |
| Papers to Check | Somebody sent a paper, and nobody has checked it |
| Papers Expiring | A paper has expired or soon will |

A person's status is beside their name:

| Status | What it means |
|---|---|
| **Pending** | Hired, not started. No pay, no leave earned and no attendance yet |
| **Active** | Working. Paid, earning leave, expected at work |
| **Suspended** | Away by your decision. From that day: not paid, no leave earned, off attendance. Their login still works |
| **Has Left** | Their last working day has passed. Their record and history stay |

[Watch: the staff list](video:emp1-your-people@00:31)

### Who Is Told, and What Can Be Undone {#people-told}

Most changes on a person's record send no message, not even to the person. Tell them yourself.

| When you | Who is told | Can it be undone? |
|---|---|---|
| Change a base salary or an allowance | Nobody. There is no approval either: the next payroll pays it | Change it again. A payroll already validated does not change |
| Suspend somebody, or reactivate them | Nobody | Yes, the same way back. The days suspended stay unpaid |
| End somebody's employment | Not the person. If their contract ends too, the others who can open Contracts | Until the last day comes, with **They Are Staying**. After it, with **Bring Back** |
| Ask for a paper | The person, by email and in My HR. A reminder leaves every 3 days, 3 times at most | Yes, with **Stop Asking**. They are not told |
| Accept a paper | Nobody | Correct it or take it off |
| Reject a paper | The person, with the reason | They send it again |

The [Audit Log](#ctl-audit) keeps who changed what, and when.

### Words About People {#people-words}

| Word | What it is |
|---|---|
| Matricule | The staff number Praxis gives each person |
| CDI, CDD | A contract with no end date, and a contract that ends on a date written in it |
| Probation | The trial period at the start of a job |
| CNPS number | The person's number at the social security fund |
| CNPS work injury rate | The percentage the company pays for accidents at work. Praxis proposes 1.75% for office work and 2.5% for drivers and the warehouse |
| NIU | The person's tax number. It prints on the payslip |
| Base salary, allowance | The monthly pay agreed, and an amount added to it, such as transport. More in [Pay Words](#pay-words) |
| Amendment | A paper that changes some terms of a contract still running |
| Clause | One numbered part of a contract |
| Collective agreement | The agreement of your trade. The contract names it |
| Classification | The person's grade under that agreement |
| Notice | The days between announcing a departure and leaving |
| Offer letter | A letter that proposes the job before there is a contract |
| Certificate of employment | A letter that says the person works, or worked, in your company |
| Company seal | The picture of your company's stamp, printed beside the signature |
| Login | The account that lets somebody sign in to Praxis. A person can be on the staff with none |
| LIVE and TEST | Your real company, and a copy to practise in ([LIVE and TEST](#gs-live-test)) |

### A Person's Record {#people-record}

![The record of a person who has not started yet](shot:people-record)

At the top are their name, matricule and status, whether they have a login, the state of their papers,
their post, department and company. While their record misses a fact that a contract needs, a line under
them says **Not contract-ready yet** and names what is missing. **Fill Them In** opens the form. Once
nothing is missing, **Profile** says **Ready for a contract**.

| Tab | What it holds |
|---|---|
| **Profile** | Their identity, identity document, contact details, engagement and how they are paid |
| **Documents** | Their papers ([Staff Papers](#people-papers)) |
| **Pay** | Their base salary, their allowances and the total each month ([Set a Person's Pay](#people-pay)). Only for people allowed to see salaries |
| **Contracts** | Every contract they have had |
| **Payroll** | Each month they were paid, with **View** for the payslip |
| **Advances** | Their salary advances: how much was lent, how much is taken back, what is left |
| **Leave** | Their requests. How many days they have left is not here: [see it in a leave request](#time-leave-left) |
| **Attendance** | Their days at work |
| **Sanctions** | Their queries and sanctions, and whether they are asked about lateness ([Stop Asking Someone About Lateness](#people-lateness)) |
| **Appraisals** | Their ratings and rewards |

{needs="MOD-02 approve"} At the end of **Profile**, **Record Details** says who created the record, who changed it last, and when.

> **Tip:** In TEST, a colleague copied from your real company says so on their record: **A real employee,
> copied from Live**. What you change stays in TEST, and the next change made to that person in LIVE
> replaces it.

[Watch: a person's record, tab by tab](video:emp1-your-people@01:10)

### Add an Employee {#people-new needs="MOD-02 create"}

1. Open [People & HR · Employees](/hr/employees) and press **New Employee**.
   ![The first step of New Employee](shot:people-new)
2. **Who They Are**: type the **Full Name**, the only field you must fill. Then their civility, date and
   place of birth, parents' names and nationality; their identity document; where they live and how to
   reach them; and an emergency contact. Press **Continue**.
3. If Praxis finds somebody with the same ID card or CNPS number, it says **This person may already be on
   file**. Press **Open Their Record** to check before you go on.
4. **The Engagement**: the main fields are below. Press **Continue**.

   | Field | What to enter |
   |---|---|
   | **Employer Entity** | The company that employs them |
   | **Department** | From your [organisation chart](#people-organisation) |
   | **Job Title** | Their post, `Customs Declarant`. Their appraisal KPIs follow it |
   | **Contract Type** | **Permanent (CDI)**, **Fixed Term (CDD)**, **Internship**, **Agency Worker**, **Consultant** or **Temporary** |
   | **Reports To** | Their line manager, who decides their leave first |
   | **Start Date** | Their first day, `04/01/2027`. In the future, they stay **Pending** until then |
   | **Probation (Months)** | How long the trial period lasts |
   | **Working Hours** | The days and hours they are expected. It opens on Monday to Friday, `09:00` to `17:00`: put in their own. The reminder to clock in comes at each day's start, and lateness is counted from it. A day that is not ticked is never late or absent |
   | **This person drives** | Their driving licence is then required, with its number and dates |
   | **Base Salary (Monthly)** | Before allowances |
   | **Paid By** | Bank transfer, mobile money, cash or cheque, then the account or number |

5. **Papers & Access**: add the scans you have. A missing scan never stops you saving. If you may open
   logins, tick **Provision a login for this person after saving** to give them their account now.
6. Press **Save Employee** (or **Save and Provision**). Praxis gives them their matricule.

A person with a start date in the future becomes **Active** by themselves on that day, and their pay,
leave and attendance begin. Until then you can prepare their contract, send it and have it signed
([Prepare a Contract](#people-contract-new)). A person with no start date stays **Pending** until you
give them one.

Somebody starts earlier than planned? On their record, press **Edit** and correct the start date: they become
**Active** by themselves. Do not only press **Activate**: their leave, attendance and pay would still count from the
old date.

Adding a person is the first step only. What comes next, and where:

1. Their contract: [prepare it](#people-contract-new), then [issue it and have it signed](#people-contract-sign).
2. Their papers: [ask them for what is missing](#people-papers-request).
3. Their login, if they need one: [give it to them](#people-login).
4. Their allowances: [add them](#people-pay).
5. Their first days: [start their onboarding](#hiring-onboarding).

[Watch: adding an employee](video:emp1-your-people@01:48)

### Change a Person's Details {#people-edit needs="MOD-02 edit"}

1. Open [People & HR · Employees](/hr/employees) and pick the person.
2. Press **Edit**. Every field of New Employee is there, plus **CNPS Work Injury Rate (%)**.
3. Change what you need and save.

New **Working Hours** count from today: days already settled stay as they are. Somebody with none recorded is
expected when your company opens.

Their name changes in Users and in chat too. A new **Work Email** does not change how they sign in until
an administrator confirms it ([Change Someone's Name or Email](#ctl-user-email)): until then their record
says which address they still sign in with.

If your role does not see salaries, the form says so and leaves pay alone. Change their status with the
buttons on their record, not here.

### Set a Person's Pay {#people-pay needs="MOD-02 edit"}

1. Open the person and press **Pay**. It lists their base salary, each allowance and the **Total monthly
   gross**.
2. To change the base salary, press **Edit**.
3. To add an allowance, press **Add an Allowance** and fill it in:

   | Field | What to enter |
   |---|---|
   | **Label** | What prints on the payslip, `Transport` |
   | **Kind** | An allowance, an indemnity, a standing bonus, a benefit in kind, or a standing deduction |
   | **Amount** | In francs |
   | **Paid** | **Every Month**, or **One Month Only**: then pick the **Month** whose payroll pays it |
   | **Taxable** | It counts for income tax |
   | **In CNPS base** | It counts for CNPS contributions |
   | **Paid in cash** | Clear it for a benefit in kind, such as a car: it is taxed but not paid |

4. Press **Add Allowance**. One for every month counts from the next payroll run. One for a single month reads,
   for example, `December 2026 only`, and is not in the **Total monthly gross**.
5. To stop one, press **Remove** on its line, then **Remove Allowance**. Past payslips do not change.

> **Important:** The payroll pays what this tab says, not what a contract says. When a signed amendment
> changes somebody's pay, their contract offers **Update the Salary**, which copies it here.

An allowance cannot be changed: take it off and add it again. Nobody has to approve a change of pay, and nobody
is told of it: tell the person yourself. The next payroll uses it. If that payroll is already computed, press
**Recompute** on it ([Prepare the Month](#pay-run)).

[Watch: a person's pay](video:emp1-your-people@01:34)

### Suspend or Bring Back a Person {#people-suspend needs="MOD-02 edit"}

1. Open the person.
2. Press **Suspend** and confirm. From today they are not paid, earn no leave and are off attendance.
   The days they worked before today are still paid, and their login keeps working.
3. When they return, press **Reactivate**. The days they were suspended stay unpaid.

Nobody is told, not even the person: tell them yourself. Suspended by mistake? Press **Reactivate** the same
day, and it is as if it never happened.

> **Tip:** A suspension given as a sanction, in Discipline, shows in Attendance and ends by itself on its
> last day. It does not touch their pay. Only **Suspend** here stops the pay.

### End Someone's Employment {#people-end needs="MOD-02 edit"}

1. Open the person and press **End Employment**. ![Ending a person's employment](shot:people-end)
2. Give the **Last Working Day** and the **Reason**. A **Note** is for HR only: the person never sees it.
3. Leave both boxes ticked unless you have a reason not to:
   - **Close their login**: they can no longer sign in once they have left. It is there only for somebody
     who has a login, and only in LIVE.
   - **End their contract**: the contract in force ends on the same day. It is there only for somebody who has one.
4. If people report to them, or they head a department, the window says so. Press **Open Organisation** to
   name who takes over.
5. Press **Record Last Day** when the day is still ahead, or **End Employment** when it is today or past.

They are paid up to and including their last working day. When the day is ahead, they keep working until
then; the next morning Praxis marks them **Has Left** and does what you ticked. A sanction of dismissal in
Discipline opens this same window.

Until the day comes, their record says when they are leaving. Press **Change** to correct the date or the
reason. They resigned and changed their mind? Press **They Are Staying**: it is as if nothing was recorded. Nobody can end their own employment: ask a colleague in HR.

What stops, and what stays, once they have left:

| What | What happens |
|---|---|
| Pay | It stops after their last day. They are on that month's payroll for the days they worked |
| Leave, attendance and lateness queries | They stop |
| Leave not taken | The days they have left stay as they are. Before they leave, [see how many](#time-leave-left). Praxis does not pay them: if they are owed, add the money as an allowance for **One Month Only** before the last payroll ([Set a Person's Pay](#people-pay)) |
| An advance not fully taken back | The last payroll takes the usual part. The rest stays owed, and no later payroll takes it. To take more, [change the deduction](#pay-deduction-change) before the last payroll. One that is **On Hold** takes nothing: press **Resume** first |
| Their login, if you ticked it | It closes: they can no longer open My HR or their payslips. Download what they need first. HR still finds every payslip on their record, under **Payroll** |
| Requests waiting for their answer | New ones go to the next person. One already sent to them stays in their name: the CEO can answer it |
| Leave they asked for, still waiting for an answer | It stays. Ask the person it waits for to reject it |
| The people who report to them | They keep this person as manager until you name another |
| Their record, papers and history | They stay |

Praxis tells nobody: not the person, not their manager, not whoever prepares the payroll. Tell them yourself.

[Watch: when somebody leaves](video:emp1-your-people@03:29)

### Give Someone the Letter That Ends Their Job {#people-end-letter needs="MOD-12 create"}

For a dismissal, or whenever the company ends the job. For a certificate of employment, pick **Certificate of
Employment** in step 2 and leave out step 4.

1. Open [Contracts](/hr/employees?view=contracts) and press **New Contract**.
2. Pick the **Employee**. In **Kind**, pick **Termination Letter**. Check the **Language**.
3. In **End Date**, give their last working day: it is not filled in for you. Press **Create Draft**.
4. Write why. On **Clauses**, press **Add Clause**, and give the reason in your own words, as it is in the case. Do
   not use the clause **Reason** that is already there: it reads **Does Not Apply**, and what you write in it is not
   printed.
5. Read the whole letter on the right. It says that the salary due and the leave not taken will be paid. Is the reason
   there?
6. [Issue it and have it signed](#people-contract-sign), like a contract. Once issued, it cannot be changed.

You have finished when the signed letter is in their hands. Print it for somebody who has no login.

### Bring Back Someone Who Left {#people-return needs="MOD-02 edit"}

1. Open the person. If they are not in the list, search their name.
2. Press **Bring Back** and confirm. They are **Active** again, with their history.
3. Their login stays closed and their contract stays ended. Reopen the login in
   [Control · Users](/control/users), and prepare a new contract.

> **Important:** Praxis does not keep the days between leaving and coming back. The next payroll pays that month
> as if they had been at work all along. If they were away for some days, read their payslip before you submit the
> payroll.

### Stop Asking Someone About Lateness {#people-lateness needs="MOD-71 edit"}

Each week, Praxis sends a lateness query to anyone late on 3 days or more, or by more than 4 hours in all.
For somebody whose work does not fit fixed hours, you can turn it off.

1. Open the person and press **Sanctions**.
2. Press **Stop Lateness Queries** and say why. Any query still open is closed with your reason.
3. To start again, press **Ask Again About Lateness**.

The person at the top of the company, who reports to nobody, is never asked. Their record says so.

### Give Someone a Login {#people-login needs="MOD-67 create"}

1. Open a person whose record says **No login**.
2. Press **Provision Account**, and pick what they may do. The whole of it is in
   [Users](#ctl-users).

Once they have one, the button reads **Open Their Account**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This person may already be on file | Somebody has the same ID card or CNPS number | Open that record. Go on only if they really are two people |
| This record cannot produce a contract yet. | Facts a contract needs are missing. They are listed under it | Save anyway, then **Fill Them In** when you have them |
| Without it they stay Pending: no pay, leave or attendance. | There is no start date | Give the start date as soon as it is agreed |
| Somebody can't report to themselves | You chose the person as their own manager | Pick their manager |
| *Name* already reports to this employee, directly or through someone else, so the line would loop | The manager you chose works under this person | Pick somebody else, or move that person first |
| Your role does not show pay, so it cannot be changed here. | Your role does not see salaries | Ask HR or the CEO |
| They started on *date*, so the last working day cannot be earlier | The last day is before the first | Correct the last day, or the start date |
| You cannot end your own employment. Ask a colleague in HR | Somebody else must record it | Ask a colleague in HR |
| They have already left. Bring them back first, then record a later last day | Their last day has passed | Press **Bring Back**, then **End Employment** |
| Only a CEO can close a CEO's login | You are not a CEO | Untick **Close their login**, or ask the CEO |
| This is the last CEO who can sign in. Give the CEO role to somebody else first, or untick the login | Nobody could run the company in Praxis any more | Give the role to somebody else, or untick **Close their login** |
| A driver needs a driving licence on file: its number, and the dates it is valid from and until. | **This person drives** is ticked | Type the three, or untick the box |
| The payroll of that month is already validated, so it cannot pay this. Choose a later month. | The month of the allowance is over | Pick the next month |
| Logins are always live. Switch out of Test mode to provision one. | A login is never made from TEST | Switch to LIVE, then provision it |

## Staff Papers {#people-papers screen=/hr/employees}

The **Documents** tab of a person's record holds their papers. **Papers Checklist** lists each paper your
company requires or recommends, and where it stands. Every paper filed is under it, with its scan.

![A driver's papers: one to check, one asked for](shot:people-papers)

| Status | What it means |
|---|---|
| **On File** | It is there and in date |
| **Expiring** | It is there and expires soon |
| **To Check** | The person sent it. HR has not checked it |
| **Requested** | HR asked for it. It has not come |
| **Sent Back** | HR refused what they sent, and asked again |
| **Expired** | Its date has passed |
| **Missing** | It is required and not there |
| **Not Required** | It does not apply to this person |

[Watch: the papers of a driver](video:emp1-your-people@02:38)

### Choose the Papers You Require {#people-papers-required needs="MOD-02 edit"}

1. Open [People & HR · Employees](/hr/employees) and press the gear, **Required Documents**.
2. For each paper, choose **Not Required**, **Everyone**, **Drivers Only** or **Foreign Staff Only**.
3. Press **Save**. Every person's record is checked again at once, and says how many people that was.

### Ask Someone for a Paper {#people-papers-request needs="MOD-02 edit"}

1. Open the person, press **Documents**, then **Request Documents**.
2. Tick each paper and choose the day under **Send By**.
3. Check the email: **From**, **To** and **Subject** are filled in. Somebody under **Cc** opens the same link and
   can send papers too. Write a **Message** if you want to say why.
4. Press **Request Document**, or the button that counts them when you ask for several. They get an email with a link that opens without an account, and the request is in their
   **My HR** too.
5. **Link Ready** shows the same link. Press **Copy** to send it by chat, for somebody with no email.

The link stops working 30 days after the date you gave. While something is waiting, **Copy Link** gives it
again. To stop asking, press **Stop Asking** on the paper.

[Watch: asking for a paper](video:emp1-your-people@03:09)

### Check a Paper Someone Sent {#people-papers-check needs="MOD-02 edit"}

1. Filter the list by Papers to Check, and open the person. On **Documents**, the paper reads **To Check**.
2. Press **View** to read it.
3. Press **Accept**. **View the File** shows it again. Type its **Document Number**, and **Expires On** when
   it has an expiry date, then press **Accept** again. It becomes **On File**.
4. If it is not right, press **Reject**, write **What Is Wrong**, then **Send Back**. They are told why and
   asked again.

If you had already recorded that paper without its file, accepting completes it: one line, with the scan, the
number and the dates. Papers recorded in two lines before that show under **Listed Twice**: press **Merge**
to make them one.

[Watch: checking a paper somebody sent](video:emp1-your-people@02:51)

### Add a Paper Yourself {#people-papers-add needs="MOD-02 edit"}

1. On **Documents**, press **Add Document** (or **Add** on a paper in the checklist).
2. Pick the kind of paper. **Find a Document** searches them.
3. Choose the file: a photo, a scan or a PDF, up to 6 MB. For a paper kept in the office only, leave the
   file out: it is filed as **Paper only**.
4. Fill in **Number**, **Issued On** and **Expires On**, and press **Add to File**.

To correct a paper, press **Edit** on it. To take one off the record, press **Remove**, then **Remove
Document**: it stops showing here. Its scan goes to the Library's [Trash](#lib-trash), where it can be restored
for 30 days. After that it is deleted for good.

### Use a Passport Photograph as Their Picture {#people-papers-avatar needs="MOD-02 edit"}

1. Add their **Passport photograph** to **Documents**.
2. Press **Use as Avatar**, when Praxis offers it or later on its row.

A picture somebody chose for themselves is always shown first inside Praxis.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No email address on file. You will get a link to send them by chat. | There is nowhere to email the request | Send the request, then **Copy** the link |
| Enter a valid email address. | The address under **To** is missing or mistyped | Correct it |
| *Paper* has already been requested from this person | It is asked for already | Wait, or press **Copy Link** and remind them |
| They have sent it. Accept or reject it instead | It arrived before you stopped asking | Check it |
| That file is *x* MB and the limit is 6 MB. | The file is too large | Photograph it at a lower resolution, or attach a PDF |
| Accept this Passport photograph first, then use it as the avatar. | They sent it and nobody has checked it | Press **Accept** first |
| This person has left; papers are not asked of them | They no longer work here | Nothing |

## Import Employees {#people-import screen=/hr/employees/import needs="MOD-02 create, MOD-02 edit"}

To add many people at once, or to update many records, fill in the Excel template and load it. Use it when
your company starts with Praxis.

![Importing employees from the template](shot:people-import)

[Watch: importing the whole staff](video:emp1-your-people@06:10)

### Import a List {#people-import-run needs="MOD-02 create, MOD-02 edit"}

1. Open [People & HR · Employees](/hr/employees) and press **Import**.
2. Press **Download Template**. It has the columns to fill and the lists to choose from: your companies,
   departments and kinds of contract.
3. Fill one person per row. Give the **Matricule** for somebody already on file; leave it empty for a new
   person. A blank cell changes nothing. Type `#CLEAR` to erase what is recorded.
4. Drop the file on the page. Nothing is saved yet: read what each row will do.

   | Outcome | What will happen |
   |---|---|
   | **New** | The person is added |
   | **Update** | The fields that differ change. They are listed under **What Changes** |
   | **Unchanged** | The record already says the same |
   | **Pick Who** | The name looks like somebody on file. Choose the person, or **A different person: create them** |
   | **Not Loaded** | The row has a mistake, written beside it |

5. Untick a row to leave it out.
6. Press the load button, which names how many people it will load, and confirm with **Load Employees**.
   **Import Finished** counts what was done, and **Rows to look at** lists what was not.

A file holds at most 2,000 people and 1.5 MB. Leave balances can be brought in on the same sheet, in days.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Loaded as not contract-ready. Missing: *facts* | They are added, and a contract would have gaps | Fill the facts in later, on their record |
| Pending until the start date, *date*, then Active by itself | Their first day is ahead | Nothing |
| *Name* left on *date*. Loading this row changes their record and does not bring them back | A row matches somebody who left | Press **Bring Back** on their record if they are returning |
| Department "*name*" is not set up in Praxis yet. It is recorded as text | Nobody has added that department | Add it in [Organisation](/hr/organisation), then choose it on the person's record |
| Same ID card number as *name*, already on file | It may be the same person | Pick them, or **A different person: create them** |

## Contracts {#people-contracts screen=/hr/employees?view=contracts}

Contracts holds every contract your company has written: work contracts, internship and consultancy
agreements, amendments, offer letters, certificates of employment and termination letters. Praxis writes
the document from the person's record and your company's own wording.

![Contracts, with those that need attention first](shot:people-contracts)

The strip at the top lists the contracts to look at in the next 60 days: probation that ends, fixed terms
that end, and those **Past Its End** that nobody renewed or closed. **Open** opens one. Below are the totals,
**Contracts**, **Drafts**, **Issued**, **Signed** and **Ended**: press one to see only those. Then a search by
name, title or number, and every contract, the latest first. An amendment has its own line. The earlier terms
of a renewed contract, and a draft that is not finished, are folded under it: press the line that counts them.

Praxis sends no reminder when a probation or a fixed term is about to end: look at the strip every week.

Press a contract to open it. Everything is done on its page: one main button, which is the next step for you,
**View** for the printed paper, and the three dots for the rest. At the top, **Draft**, **Issued** and **Signed**
show where it is.

Who is told, and what can be undone:

| When you | Who is told | Can it be undone? |
|---|---|---|
| Prepare a draft | Nobody | Yes: **Delete Draft** |
| Issue it | The others who can open Contracts. Not the employee | No: end it and prepare another |
| Sign for the company | Nobody, until both have signed | No |
| Send it for signature | The person, by email | Sending it again replaces the first link |
| Receive the last signature | The others who can open Contracts, and the person, who gets their copy by email | No |
| End it | The others who can open Contracts. Not the employee | No |

| Column | What it shows |
|---|---|
| **Employee** | Whose contract it is, and the day it was last changed |
| **Contract** | Its kind and its number, and the earlier terms folded under it |
| **Effective** | The day it starts |
| **Ends** | The day it ends or ended, when it has one |
| **Status** | Where it stands. **Signed on file** means the signed scan is attached |

| Status | What it means |
|---|---|
| **Draft** | Being prepared. The employee does not see it. Everybody who can open Contracts does. It can be changed or deleted |
| **Issued** | Its words are fixed and it has its number. It waits for the signatures |
| **Signed** | Both have signed in Praxis, or HR said it was signed on paper |
| **Past Its End** | Its end date has passed and it was neither renewed nor ended |
| **Ended** | It is over |

[Watch: the contracts to look at](video:emp1-your-people@04:01)

### Prepare a Contract {#people-contract-new needs="MOD-12 create"}

A contract can be prepared, sent and signed before the person's first day. They stay **Pending** until
that day all the same.

The contract is written from the person's record. So first [complete the record](#people-edit): birth, identity
document, manager, place of work and working hours, then [their pay](#people-pay). Check the **Employer Entity** too: it
is the company that signs, and the seal must be the seal of that company.

1. Open [People & HR · Contracts](/hr/employees?view=contracts) and press **New Contract**.
2. Pick the **Employee**, the **Kind** and the **Language**: English, French or your company's default.
   The language is not asked when your company's staff papers are in one language only.
3. Check the **Start Date**. For a first contract it comes from their record. For a second one, type it. Give an
   **End Date** for a fixed term.
4. For a **Contract Amendment**, pick the **Contract to Amend**. Its terms are copied, so you change only
   what changes.
5. Press **Create Draft**. The contract opens, already written.

Somebody who has left can still be given a termination letter or a certificate of employment.

[Watch: preparing a contract](video:emp1-your-people@04:20)

### Complete and Check a Draft {#people-contract-write needs="MOD-12 edit"}

1. Open the contract. What you type saves by itself: **All changes saved** says so.
   ![A draft contract and what is left to complete](shot:people-contract-draft)
2. The line at the top counts what is left to complete, then what to check. Press one to go to it.
3. On **Details**, complete each field. The small label beside a field says where its value came from:
   **Employee File**, **Company**, **Contract Defaults**, **Standard** or **Typed Here**. **Draft with
   AI** writes the duties for you to correct. When you complete the person's record, the open draft follows.
   - **Classification** is the person's category and step in your collective agreement, `Category 4, step A`. Ask
     your accountant if you do not know it.
   - **Signing For the Company** is the name of the person who signs. It is empty when your company's file names no
     legal representative: type the name.
4. On **Clauses**, read the wording. Untick **Include in the Document** to leave a clause out, press
   **Add Clause** for one of your own, or **Restore Standard** to take back your changes.
5. The document on the right is what will be printed. **View** opens it alone. On a phone, **Edit** and
   **Preview** go from the fields to the document.

A clause marked **Statutory** follows the Labour Code. Praxis warns you when you change one, and it cannot be
left out. Choose the **Contract Language** before you change a clause: another language brings the standard
words back.

[Watch: completing a draft](video:emp1-your-people@04:32)

### Issue, Sign and File It {#people-contract-sign needs="MOD-12 edit"}

1. When the line reads **Ready to issue**, press **Issue Contract** and confirm. The words are fixed from
   here, and the contract takes its number. Pressed too early, it names each empty box and opens the first. The
   employee is not told.
2. {needs="MOD-12 approve"} Press **Sign for the Company**. Praxis asks you to prove it is you, as for any
   signature. Do it first: the contract cannot be sent by email before. It carries your signature and the company
   seal: when either is missing, a note says which, and you cannot sign until you have both. **Open My Signature** is
   where you set yours up. If you do not hold the seal, ask a colleague who does to open this contract and sign it:
   Praxis does not tell them, and does not tell you when they have signed. Open the contract again to see it.
   The seal is the one of the **Employer Entity** on the person's record. Is that the wrong company? An issued
   contract cannot be changed: [end it](#people-contract-end), correct the record and prepare another.
   ![The Signing tab of an issued contract](shot:people-contract-signing)
3. The person signs in one of three ways:
   - In **My HR**, when they have a login ([Contracts](#ws-my-hr-contracts)). Praxis does not tell them it is
     there: tell them to open **My HR**, then **Contracts**.
   - By email: press **Send for Signature**, which becomes the main button once the company has signed. Pick
     the address under **Send To**, check the email, and press **Send**. They read it and sign from a link, with
     a code sent to the same address. The link opens in any browser and never asks them to log in. It lasts
     7 days, and sending again replaces it.
   - On paper: on the **Signing** tab, press **Print** and have it signed.
4. You have finished when the contract reads **Signed**. When both signed in Praxis, this happens by itself: the
   signed copy goes to the [Library](/library/documents) and to the person's **Documents**, and is emailed to them.

{needs="MOD-12 approve"} For a contract signed on paper, press **Upload Signed Copy**, then **Mark Signed**. If you
do not have the scan yet, press **Mark Signed** alone, and upload the copy later. Nothing is emailed: give the
person their copy.

[Watch: signing a contract](video:emp1-your-people@04:54)

### Renew or Amend a Contract {#people-contract-renew needs="MOD-12 create"}

1. Open the contract, from the list or from the strip at the top.
2. To continue a fixed term, press the three dots, then **Renew**, and confirm with **Create the Renewal**.
   Once the term has passed, **Renew** is the main button. A new draft opens, starting the day after the old one ends,
   for the same length and terms. Change what was agreed, then issue and sign it. The old contract ends
   when the new one is signed.
3. To change a term of a contract still running, such as the post or the pay, press the three dots, then
   **Amend**.

> **Important:** After an amendment that changes the pay is signed, press **Update the Salary** on it.
> Payroll reads the person's record, not the contract.

### End a Contract {#people-contract-end needs="MOD-12 approve"}

1. When somebody leaves, use [End Employment](#people-end): it ends the contract on the same day.
2. To end a contract and keep the person, open it, press the three dots, then **End Contract**, and confirm. It
   ends today, and this cannot be undone. The employee is not told.

{needs="MOD-12 delete"} A draft made by mistake is deleted the same way, with **Delete Draft**. It leaves the list at
once. An issued contract is never deleted: it is ended.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The start date *date* is more than two years from now. Check the year. | The year is probably mistyped | Correct the start date |
| *Name* is suspended. Reactivate them on their staff file before preparing a contract | A suspended person cannot be given a contract | Press **Reactivate** on their record |
| *Name* left on *date*. Bring them back on their staff file before preparing a contract | They no longer work here. A termination letter and a certificate of employment can still be made | Press **Bring Back** on their record |
| This contract cannot be issued yet | A required box is empty. The message names each one | Press **Go to the Box** beside it, fill it in, and issue again |
| Only a draft can be deleted. This contract was issued: end it instead. | It was given to somebody | End it |
| Sign for the company first, then send it to the person. | The company signs first | Press **Sign for the Company** |
| Ask an administrator to give you the company seal: this contract carries it. | You may sign, but you hold no seal of this company | Ask for the seal, or have a colleague who holds it sign |
| Signing by emailed link is switched off for your company | Your company does not use it | Have them sign in **My HR**, or on paper |
| Add an email address on the employee's file, then send it. | There is no address to send to | Add it on their record |
| This contract already has a renewal. It is open now. | Somebody prepared it already | Complete that one |
| This contract states the person's pay, which your role does not see. Ask HR to open it for you. | Your role does not see salaries | Ask HR |

## Configure Contracts {#people-contract-configure screen=/hr/contracts/configure}

Every new contract starts from your company's own wording. **Configure**, on the
[Contracts](/hr/employees?view=contracts) view, is where it is kept: one text for each kind of contract, in
English and in French.

![The wording new contracts start from](shot:people-contract-configure)

### Set Your Company's Wording {#people-contract-wording needs="MOD-12 approve"}

1. On [Contracts](/hr/employees?view=contracts), press **Configure**.
2. On **Wording**, pick the kind of contract and the language. The language is not asked when your company's
   staff papers are in one language only. Change its clauses, their order and their
   words, then press **Save Wording**. New contracts use it. Contracts already made keep theirs.
3. To go back to the wording Praxis came with, press **Restore Standard**.
4. On **Company Defaults**, give the hours per week, the leave days per month and your collective
   agreement in both languages. Press **Save Defaults**.

## Organisation {#people-organisation screen=/hr/organisation}

Organisation draws your company: its departments, who heads each one, who works in it, and who reports to
whom. Two things follow it. A leave request goes first to the person's manager, and an approval step can
be given to a department.

![The organisation chart by department](shot:people-organisation)

| Part | What it does |
|---|---|
| **Departments**, **Reporting Lines** | The chart by department, or by who reports to whom |
| The search box | Finds a person, a post or a department, and goes to it |
| **Expand All**, **Collapse All** | Opens or closes every branch |
| **Download PDF** | The chart on one page, to print or send. A CEO whose companies are kept apart picks the company to print |
| **Add Department** | Adds one. Only for people who may change departments |
| A department's box | Its name, its head, and the people in it |
| **No Department** | People whose record names no department |

Press a person for a card with their status, manager, direct reports and whether they have a login. Press
a department for its code, its head, what it sits under and its people.

When your company group keeps its companies apart, a CEO sees them all. Everybody else sees their own company
only, with the other company's CEO at the top of the chart and the name of that company.

[Watch: the organisation chart](video:emp1-your-people@05:34)

### Change Someone's Manager or Department {#people-org-move needs="MOD-02 edit"}

1. Open [People & HR · Organisation](/hr/organisation).
2. Drag the person onto their new manager or department. Or press them, press **Manage**, then use
   **Change Manager** or **Change Department**.
3. Read what will change and confirm. When you move somebody into a department, a box offers to have them
   report to its head as well. Clear it if their manager stays the same.

Their next leave request goes to the new manager. One already sent stays with the manager it was sent to.

[Watch: changing a manager or a department](video:emp1-your-people@05:45)

### Add or Change a Department {#people-org-department needs="MOD-67 edit"}

1. {needs="MOD-67 create"} Press **Add Department**. Give its name; the code is suggested. **Sits Under** is
   the department above it. A CEO whose companies are kept apart also picks its **Company**, or **Every Company**.
2. To change one, press it, then **Rename**, **Set Head** or **Move Department**. The window says what
   follows: who may see the department's records, and who approves for it.
3. {needs="MOD-67 delete"} To take one away, press **Remove Department**. It must be empty first.

In TEST, only the chart changes. What people may see and approve is always decided in LIVE.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This department still has *3 people*. Move them first, then remove it. | It is not empty | Move the people, the departments under it and its open vacancies |
| *Name* already reports to this employee, directly or through someone else, so the line would loop | The new manager works under this person | Move that person first |
| Nobody is in HR records yet | There is nobody to draw | Add your people in [Employees](/hr/employees) |

#### Related

- [My HR](#ws-my-hr): what your employees see and do themselves.
- [Users](#ctl-users): logins, and what each person may do.
- [Appraisals](#hr-appraisals): KPIs and reviews, which follow the job title.

```shot people-employees
open: /hr/employees
as: clarisse
device: desktop
crop: viewport
marks:
  1: button "New Employee" | Add a person
  2: button "Import" | Add or update many from Excel
  3: button "Required Documents" | Which papers each person must have
  4: input[placeholder^="Search name or matricule"] | Find a person
```

```shot people-record
open: /hr/employees
as: clarisse
device: desktop
do:
  - fill: input[placeholder^="Search name or matricule"] = Estelle
  - wait: 1500
  - click: text "Estelle Manga"
  - wait: 1500
crop: viewport
marks:
  1: button "Edit" | Change their details
  2: button "Activate" | Start them before their first day
  3: nav[aria-label="Employee sections"] | Everything Praxis holds about them
```

```shot people-new
open: /hr/employees
as: clarisse
device: desktop
do:
  - click: button "New Employee"
  - wait: dialog
crop: modal
marks:
  1: textbox "Full Name" | The only field you must fill
  2: button "Continue" | On to the engagement, then the papers
```

```shot people-end
open: /hr/employees
as: clarisse
device: desktop
do:
  - click: text "Brice Mbarga"
  - wait: 1500
  - click: button "End Employment"
  - wait: dialog
crop: modal
marks:
  1: textbox "Last Working Day" | They are paid up to and including this day
  2: combobox "Reason" | Why they are leaving
  3: checkbox "End their 2 contracts" | They end on the same day
  4: link "Open Organisation" | Name who takes over
```

```shot people-papers
open: /hr/employees
as: clarisse
device: desktop
do:
  - fill: input[placeholder^="Search name or matricule"] = Rodrigue
  - wait: 1500
  - click: text "Rodrigue Talla"
  - wait: 1500
  - click: nav[aria-label="Employee sections"] button:has-text("Documents")
  - wait: 1200
marks:
  1: button "Request Documents" | Ask for a paper, by email and by link
  2: button "Add Document" | File one yourself
  3: button "Accept" | It is right: on file
  4: button "Reject" | It is not: sent back with the reason
```

```shot people-import
open: /hr/employees/import
as: clarisse
device: desktop
marks:
  1: button "Download Template" | The Excel template
```

```shot people-contracts
open: /hr/employees?view=contracts
as: clarisse
device: desktop
crop: viewport
marks:
  1: button "New Contract" | Prepare a contract
  2: a[href="/hr/contracts/configure"] | Your company's wording
```

```shot people-contract-draft
open: /hr/contracts/5e0a11ed-7e1e-4c00-8a11-0000000c0002
as: clarisse
device: desktop
do:
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
crop: viewport
marks:
  1: button "Issue Contract" | Fixes the words, once nothing is left to complete
  2: button "View" | The printed paper alone
  3: button "Contract actions" | Everything else
```

```shot people-contract-signing
open: /hr/contracts/5e0a11ed-7e1e-4c00-8a11-0000000c0001
as: patrick
device: desktop
do:
  - click: tab "Signing"
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
crop: viewport
marks:
  1: text "Before you sign for the company" | What is missing before the company can sign
  2: button "Contract actions" | Sign for the company, send it to the person, and everything else
  3: button "Print" | Or on paper: print it to sign
```

```shot people-contract-configure
open: /hr/contracts/configure
as: clarisse
device: desktop
do:
  - wait: css=button[aria-label="Zoom In"]:not([disabled])
  - wait: 1500
crop: viewport
marks:
  1: button "Save Wording" | New contracts use it
  2: combobox "Kind" | One text for each kind of contract
```

```shot people-organisation
open: /hr/organisation
as: patrick
device: desktop
crop: viewport
marks:
  1: button "Add Department" | Add one
  2: button "Download PDF" | The chart on one page
```
