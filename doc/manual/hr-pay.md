---
title: People & HR · Pay and Performance
area: hr
summary: The monthly payroll step by step, the Pay List, what to do when a payroll is wrong, deductions and salary advances. Then performance reviews: rounds, ratings, disagreements, rewards and the KPI templates.
covers: client/src/features/hr/payroll.tsx, client/src/features/hr/payroll-run.tsx, client/src/features/hr/payroll-run-actions.tsx, client/src/features/hr/use-payroll-approval.ts, client/src/features/hr/payroll-left-off.tsx, client/src/features/hr/payroll-payment.tsx, client/src/features/hr/payroll-pay-list.tsx, client/src/features/hr/payroll-correction.tsx, client/src/features/hr/payroll-deductions.tsx, client/src/features/hr/payroll-shared.ts, client/src/features/hr/appraisal.tsx, client/src/features/hr/appraisal-round.tsx, client/src/features/hr/appraisal-review.tsx, client/src/features/hr/appraisal-reward.tsx, client/src/features/hr/appraisal-dispute.tsx, client/src/features/hr/appraisal-kpi-line.tsx, client/src/features/hr/appraisal-sources.ts, client/src/features/hr/appraisal-evidence.ts, src/modules/hr/payroll, src/modules/hr/appraisal
---

This chapter holds the two pages where work turns into money and into a mark. **Payroll** prepares the
month's pay, has it approved, and hands it to Finance to pay. **Appraisals** runs the reviews: what each
person was asked to reach, how they did, and the reward that may follow.

What each person sees of their own is in [My HR](#ws-my-hr): their payslips, their advances and their
reviews. A word you do not know, such as gross, CNPS or acompte, is in [Pay Words](#pay-words).

## Who Can Do What {#pay-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can change |
|---|---|---|
| CEO | Everything on these pages | Everything |
| Human Resources | Everything on these pages | Everything except approving a payroll, which a new company leaves to the CEO: compute, submit and validate a payroll, record deductions, answer advance requests, run the rounds and rate |
| Super Admin | Every payroll, every payslip and every review | Nothing here: they see |
| Management, Finance | Every payroll with its totals, but nobody's pay and no payslip. Every review | Nothing here. Both can download the Pay List, and the payment is made on another page ([Follow the Payment](#pay-pay)) |
| Every other role | Only their own payslips and reviews, in **My HR** | Their own ratings and answers |
| Whoever is somebody's line manager | The reviews of the people who report to them, in **My HR** | They rate those people ([Rate Your Team](#ws-rate-team)) |

Whoever may approve on a page also sees **Record Details** at the end of each payroll and each review: who
created it, who changed it last, and when.

You cannot record an advance for yourself, approve your own request, correct your own payslip, rate yourself
or give yourself a reward: a colleague with the same right must do it. When nobody else has that right,
Praxis lets you do it and writes it in the record.

> **Important:** Payslips follow the salary. A role that does not see the salary on an employee page opens
> Payroll for the totals only, and no payslip but their own. You choose this with **Hidden Fields** in
> [Control · Roles](/control/roles). The Pay List is apart: it shows the net pay to whoever makes the
> transfers.

## Pay Words {#pay-words screen=/hr/payroll}

These words are on the Payroll pages and on the payslips. The percentages and the amounts are the ones Praxis
starts with. Yours are under **Rates**, and change with each Finance Law
([Updating Rates for a New Finance Law](#rates-where)).

### On a Payslip {#pay-words-payslip}

| Word | What it is |
|---|---|
| **Base Salary** | The pay agreed for the month, before anything is added or taken |
| Allowance | An amount added to the base salary, such as transport |
| Benefit in kind | Something given instead of money, such as a house or a car. It is taxed, and not paid in cash |
| **Gross Pay** | The base salary and the allowances, less the time not worked. CNPS and taxes are worked out on it |
| **Net Pay** | What the person receives: the gross pay, less CNPS and taxes, less the other deductions |
| **Statutory Deductions** | CNPS and the taxes: what the law takes from the person's pay |
| **Employer Contributions** | CNPS and the other charges the company pays on top. They do not come out of the person's pay |
| **Employer Cost** | The gross pay and what the company pays on top: what the month really costs |
| **Year to Date** | The total since January |
| Sealed | The payslip carries a mark that shows nobody has changed the document |

### CNPS and the Taxes {#pay-words-taxes}

| Word | What it is | Who pays it |
|---|---|---|
| **CNPS Pension** | The social security fund, for the pension | The person and the company, 4.2% each, on pay up to 750,000 XAF a month |
| **Family Allowances** | The CNPS part for families | The company, 7%, on the same pay |
| **Work Injury** | The CNPS part for accidents at work | The company, 1.75%, 2.5% or 5% depending on how risky the work is |
| **IRPP** | The income tax. The more somebody earns, the higher the percentage | The person. Nothing under 62,000 XAF gross a month |
| **CAC** | The councils' share | The person, 10% of the IRPP |
| **Crédit Foncier (CFC)** | The housing fund | The person 1%, the company 1.5% |
| **FNE** | The employment fund | The company, 1% |
| **Audiovisual Fee (RAV)** | The fee for public radio and television, a set amount that depends on the gross pay | The person |
| **Local Development Tax (TDL)** | A local tax, a set amount that depends on the base salary, taken in twelve parts | The person |

### Advances and Money Taken Back {#pay-words-deductions}

| Word | What it is |
|---|---|
| **Salary Advance** | Money lent to somebody, taken back over some months |
| **Acompte** | Part of the month's pay, given before the end of the month and taken back in full on the next payslip |
| Instalment | The part taken back each month |
| **Outstanding** | What is still owed |
| Arrears | Pay still owed to somebody for a past month |
| **Overpayment** | Pay given by mistake, to be taken back |
| **Court Attachment** | Part of somebody's pay that a court orders the company to hold back for somebody else |
| **Legal Basis** | The paper that allows the company to take the money: an agreement the person signed, or a court order |

### For the Accounts {#pay-words-accounts}

| Word | What it is |
|---|---|
| Ledger | The company's accounts in Praxis |
| **Posted** | Written in the accounts |
| **Before the Books** | A month from before the company's accounts started in Praxis |
| Payment request | The request that asks for the money to leave the company |

## Payroll {#pay-payroll screen=/hr/payroll}

Payroll opens on **Current Run**: one card for each of your companies, with its last month and the button
that opens or starts the next one. When only one company has an unfinished payroll, the page opens inside
it: press **Run History** at the top to come back.

![The Payroll page](shot:pay-payroll)

| Part | What it is for |
|---|---|
| **Current Run** | The month each company is working on |
| **Run History** | Every payroll, with its status, its totals and whether it is in the company's accounts: **Posted** or **Not Posted**. **Search runs** and **Status** find one, **Sort by** puts them in another order. Press a line to open it |
| **Deductions** | Advances, loans and everything else taken from pay ([Deductions](#pay-deductions)) |
| **Rates** | The CNPS and tax rates in force ([Updating Rates for a New Finance Law](#rates-where)) |
| **New Run** | Starts a month |

Payroll is for companies in Cameroon, in XAF. A company in another country has its card, and no payroll.

A payroll moves through these steps, shown at the top of its page:

| Status | What it means | Who acts next |
|---|---|---|
| **Open** | The month exists and nothing is worked out | HR computes it |
| **Computed** | Everybody has a payslip. It can be computed again as often as you like | HR checks it, then submits it |
| **Submitted** | It waits for approval. The figures are fixed | The CEO in a new company, or whoever your approval chain names. They find it in [Approvals](/control/approvals) |
| **Approved** | The figures are agreed. Nobody can read a payslip in My HR yet | HR, who validates it |
| **Validated** | It is in the accounts, the payslips are sealed, and people can read theirs in My HR. Its payment request is made | Whoever approves, then pays, the payment request |
| **Paid** | The money has gone out, and each person is sent their payslip by email | Nobody. HR looks at the emails that could not be sent |
| **Rejected** | It was turned down. Nothing was written in the accounts | HR starts the month again |

The payroll's page has one main button, which is the next step for you. The rest is behind the three dots.
When the payroll waits for somebody else, there is no main button, and the page says who it waits for.

### Who Is Told, and What Can Be Undone {#pay-told}

Praxis tells people with the bell at the top of the page, and on their phone if they allowed it. Somebody who
has to approve is also told by email.

| When you | Who is told | Can it be undone? |
|---|---|---|
| Start or compute a payroll | Nobody | Yes: compute it again, or **Discard Payroll** |
| Submit it | The next person who approves | Only if they reject it |
| Approve it | Whoever submitted it, then everybody who may validate it | Yes: **Reject**, behind the three dots |
| Validate it | Whoever approves the payment request, and the others who can open Payroll. The employees are not told, and they can already read their payslip | Yes, while nothing is paid: [cancel it](#pay-cancel) |
| Pay it in full | Each employee, by email, with the payslip. Those who can open Payment Requests are told too | No: [correct the next payslip](#pay-correct) |
| Cancel a validated payroll | Those who can open Payment Requests, that the request is rejected. Not the employees, even if they have read their payslip: tell them yourself | Compute the month again |
| Correct a pay, record or change a deduction | Nobody. Tell the person yourself: they see it in My HR or on their next payslip | Yes, until a payroll is validated with it |
| Approve an advance somebody asked for | The employee, then whoever approves the payment | The approval cannot be taken back. Before the money goes out, [cancel the deduction](#pay-deduction-change): its payment request is rejected by itself |
| Decline an advance | The employee, with your reason | No. They send a new request |

[Watch: the Payroll page and its rates](video:emp4-pay-and-performance@00:23)

### What Goes Into the Pay {#pay-what-counts}

You type no figures into a payroll. It reads them from the rest of Praxis:

| What | Where it comes from |
|---|---|
| Who is on it | Everybody employed for at least one day of the month in that company. A person who is **Pending**, or suspended for the whole month, is not. Somebody who starts later this month joins the payroll once they are **Active**: compute it again after their first day. If it was already validated by then, [put the pay they are owed](#pay-correct) on the next one |
| Base salary and allowances | The **Pay** tab of [their record](#people-record). Somebody who joins, leaves or is suspended during the month is paid for the other days |
| Unpaid leave | The approved requests, days still to come included. It comes off in working days, the same month |
| Lateness and absence | [Attendance](#time-charge), only if your company charges for them |
| Rewards | [Appraisals](#hr-appraisal-reward) |
| Attendance bonus | [Attendance](#time-bonus), only for the names HR has confirmed |
| Advances, loans and other deductions | The [Deductions](#pay-deductions) tab |
| CNPS and taxes | The rates in force for that month |

Payroll is often prepared before the month is over. What happens after that is not lost: a late day, an
absence or unpaid leave recorded afterwards comes off the next payroll, on its own line with the name of
the month. If the first payroll took too much, the line gives it back.

### Prepare the Month {#pay-run needs="MOD-17 edit"}

1. Open [People & HR · Payroll](/hr/payroll).
2. Press the button on the company's card, such as `Start December 2026 Run`. For another month, press
   **New Run**, pick the **Entity** and the **Month**, then press **Create Run**.
3. Press **Compute Payslips**. Everybody employed that month gets a payslip.
4. Read the checks, the totals, then the payslips ([Check a Payroll](#pay-check)).
5. If you change something, a salary or a day of attendance, come back and press **Recompute**. It is the
   main button when the change touches this payroll, and behind the three dots the rest of the time.
6. Press **Submit for Approval**.

Your part is done for now: the payroll reads **Submitted**, and the page says who it waits for. You are told
when it is approved or rejected. Once approved, it comes back to HR to [be validated](#pay-validate).

Started the wrong month? While it is **Open** or **Computed**, press the three dots, then **Discard
Payroll**. The month can be started again. A payroll that was validated once stays on record: it can only be
computed again.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A payroll run for *month* already exists | There is one payroll for each company and month | Open it from **Run History** |
| Something changed since this payroll was computed | Somebody's salary, attendance or deduction changed after you computed. The names are given | Press **Recompute**, then submit |
| Payroll is paid in XAF, and these salaries are in another currency: *names* | Praxis never converts a salary by itself | Change the salary to XAF on the employee page, then compute again |
| Praxis prepares payroll only for companies in Cameroon. | The company is in another country, with other contributions and taxes | Prepare that company's pay with your accountant there |
| This payroll was cancelled once | It was validated, then cancelled. The reason is there | Correct what was wrong, then press **Compute Payslips** |
| This payroll was validated once, so it stays on record. Compute it again. | It cannot be discarded | Compute it again |
| This payroll cannot be computed again | Something it depends on has changed for good. The line under it says what | Do what the line says |
| No payroll runs yet | No month has been started | Press **New Run** |

## A Payroll Run {#pay-run-page screen=/hr/payroll}

One page holds the whole month: where it stands, what to check, who is owed what, and every payslip.

![A payroll computed, with its checks](shot:pay-run)

| Part | What it shows |
|---|---|
| **Pre-flight Checks** | What to look at before you submit |
| **Employees**, **Gross**, **Net Pay**, **Employer Cost** | The totals of the month: how many people, what they earn before deductions, what they receive, and what it all costs the company |
| **Who Is Owed What** | What goes to CNPS, to the tax office and to the employees. **Kept by the Employer** is all the other deductions: the advances taken back, and also what is held back for a court |
| **Against Last Month** | Who joined, who left, and how many are paid differently |
| The list | Each person's days, gross pay, deductions and net pay. **Vs Last Month** is how much their net pay changed: **New** means they were not paid last month. An orange dot means there is something to look at |
| **Attendance Bonus** | A note, when the month has a bonus. Press **Open the Bonus** and [confirm the names](#time-bonus) before you compute |

If somebody is missing, a line above the list says who is not on this payroll and why: not started yet,
suspended, left before the month, in another company, or with no company on their record.

[Watch: a month of pay and its checks](video:emp4-pay-and-performance@00:53)

### Check a Payroll {#pay-check}

A green check is fine. An orange one is not always wrong, but somebody should look before it is
submitted. Press it to see only the people it is about, and **Show Everyone** to come back. The attendance
check is about everybody, so it cannot be pressed. A check changes only when the payroll is computed again: after you
correct something, press **Recompute**.

| Check | What to do when it is orange |
|---|---|
| Attendance | Some working days have no attendance yet. That is normal before the end of the month: what they show later comes off the next payroll |
| Base salary | Somebody has none, so they are paid nothing. Add it on their page |
| CNPS number | It is missing on their page. They are paid, but CNPS will ask for it |
| Legal instrument | A deduction has no signed agreement or court order behind it. It runs, and it can be challenged |
| Deduction taken in full | The law, or the pay itself, limits how much may be taken in a month. The rest waits for the next one |
| Withholding | The CNPS and taxes are more than the pay. Open the payslip and see why it is so low |
| One-off allowance | It has no date, so it was not paid. Give it a date on their page |
| Advance paid out | The person has not received the money yet, so nothing is taken back |

No check looks at how each person is paid. Before you submit, make sure that each new person has a bank account or a
mobile money number on their page ([The Pay List](#pay-list)).

Then press a name to read the payslip.

![A payslip with a late day from the month before](shot:pay-payslip)

| Part of the payslip | What it holds |
|---|---|
| **Pay** | The base salary and the allowances, then what comes off for time not worked. The total is the **Gross Pay** |
| **Statutory Deductions** | CNPS and the taxes, worked out on the gross pay. [Pay Words](#pay-words) says what each one is |
| **Other Deductions** | Advances and everything else taken back, with what is still owed |
| **Net Pay** | What the person receives |
| **Employer Contributions** | What the company pays on top. It does not come out of the person's pay |
| **Year to Date** | The same figures added up since January |

The arrows at the top go from one person to the next. **Payslip PDF** opens the document, and **Open
Employee** their record.

[Watch: reading a payslip before you submit](video:emp4-pay-and-performance@01:31)

### Approve or Reject {#pay-approve needs="MOD-17 approve"}

In a new company the CEO approves the payroll. Your company can name other people, in turn, in
[Approval Chains](#ctl-chains).

1. Open the payroll, from the alert you received, from [Approvals](/control/approvals) or from
   [Payroll](/hr/payroll). It reads **Submitted**.
2. Press **Approve**. A first step may read **Validate** instead.
3. Or press **Reject**, write the reason, then press **Reject Request**.

Only the person whose turn it is sees the two buttons. Everybody else reads who the payroll waits for. If
nobody answers, a reminder leaves after 24 hours, and the CEO is told after 48.

If your company switched the payroll chain off, anybody who may approve payroll can answer, except whoever
submitted it. Only the CEO may do both. **Reject** then asks no reason: press **Reject Run**.

Once approved, the payroll goes back to HR, who [validates it](#pay-validate). Nothing is paid before that.

A rejected payroll is not lost. It goes back to **Computed**, and **Sent Back by the Approver** gives the
reason: correct what was wrong, then submit it again. With no chain it reads **Rejected**: open it and press the
button that starts the month again.

To reject a payroll already **Approved**, press the three dots, then **Reject**.

### Validate and Post {#pay-validate needs="MOD-17 approve"}

Validating is the moment the month becomes real. It writes the payroll in the ledger, which is the company's
accounts, takes this month's part of every advance, and puts your name on every payslip. HR does it, once the
payroll is approved.

The payslips carry your company's seal, which is its stamp, only if you were given it before you validate. Ask whoever
manages signatures ([Company Seals](#ws-company-seals)). Without it the payroll is just as valid, and the seal cannot be
added to these payslips afterwards.

1. Open the payroll. It reads **Approved**.
2. Press **Validate and Post**, read what it says, and confirm.
3. Confirm that it is you, with your fingerprint or face, your password, or a code sent by email.

The payroll reads **Validated**. Its payment request is made at the same moment, and waits for approval
([Follow the Payment](#pay-pay)).

People can now read their payslip in [My HR · Pay](#ws-my-hr-pay). Praxis does not tell them yet: their email
leaves when the payroll is paid.

A month before your company's accounts start in Praxis is not written in the ledger, and the page says
**Before the Books**. That is expected, and there is nothing to do.

[Watch: approving, then validating](video:emp4-pay-and-performance@01:51)

### Follow the Payment {#pay-pay needs="MOD-17 approve"}

Nobody is paid from this page. Validating the payroll makes a payment request for its money.

![A payroll validated, waiting to be paid](shot:pay-validated)

1. Open the validated payroll.
2. Read **Payment**: **To Pay**, **Asked of Finance**, **Paid** and **Not Asked Yet**, then each payment
   request and where it stands.
3. If an amount is **Not Asked Yet**, press **Request Payment**, then **Request Payment** again to confirm. It
   happens when the request could not be made, or was rejected.
4. Press the three dots, then **Pay List**, and give the list to whoever makes the transfers
   ([The Pay List](#pay-list)).

The rest happens in [Payments · Payment Requests](/payments/requests), where the request moves through these
statuses:

| Status of the request | Who acts |
|---|---|
| **To validate** | In a new company, the line manager of whoever submitted the payroll, then the CEO |
| **To approve** | In a new company, the CEO |
| **To disburse** | Whoever may pay. In a new company only the CEO can, until the CEO gives somebody in Finance the right to pay, in [Control · Roles](/control/roles) |
| **Part paid**, **Disbursed** | Nobody: some of the money, or all of it, has gone out |

The payroll becomes **Paid** by itself when the request is paid in full.

The request asks for the net pay only. What is owed to CNPS and to the tax office is written in the accounts, and is not
paid from here: give the amounts under **Who Is Owed What** to your accountant.

[Watch: asking Finance to pay](video:emp4-pay-and-performance@02:03)

### The Pay List {#pay-list needs="MOD-17 approve or MOD-49 approve or MOD-49 edit"}

The Pay List says how to pay each person: the bank and the account, the mobile money number, or cash.

![The Pay List](shot:pay-list)

1. Open a payroll that is **Validated** or **Paid**, press the three dots, then **Pay List**.
2. Look for **Not on the employee page**. That person has no account on file. On their record press **Edit**, fill
   **Paid By** and the account or the **Mobile Money Number**, and save. Then open the list again.
3. Press **Download Excel** or **Download PDF**.

**Withheld for Others** names what was taken from somebody for a third party, such as a court attachment.
It has to be paid too, to that third party.

> **Important:** The list holds bank details. Every download is written in the [Audit Log](#ctl-audit), with
> the name of the person who took it.

[Watch: the pay list](video:emp4-pay-and-performance@02:11)

### Send the Payslips {#pay-emails needs="MOD-17 approve"}

Payslips are emailed by themselves when the payroll becomes **Paid**: you have nothing to press. The email
holds no figures: the payslip is attached. **Confirm Receipt** in it lets the person say they received it.

**Payslip Emails** on the page counts those sent and those confirmed, and names the people it could not
reach. Praxis uses the **Work Email** of their record, never the **Personal Email**. Add it, then press
**Send Payslips**. Only those who have not had theirs receive it. In TEST nobody receives anything.

For somebody with no email, open their payslip, press **Payslip PDF**, and print it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| A deduction in this payroll was paused or cancelled after it was computed: *names*. | The figures were approved with that deduction in them | Resume the deduction, or reject the payroll and start it again |
| You submitted this payroll, so someone else must approve it. | Nobody approves a payroll they sent | Ask another person who approves payroll |
| Validated, but its payment is not requested yet: *reason* | The payroll is valid, and its payment request could not be made | Put the reason right, then press **Request Payment** on the payroll |
| The payroll was not posted | The ledger refused it, for the reason given. Nothing changed | Give the reason to your accountant, then validate again |
| Validated. The payslips are not sealed: you have not been given this company's seal. | The payroll is valid. The payslips carry no seal | Ask whoever manages signatures to give you the seal ([Company Seals](#ws-company-seals)) |
| The Pay List is ready once the payroll is validated. | The figures can still change | Validate first |
| Not posted to the ledger. This run was validated without its ledger entry. | The month is validated and is not in the ledger yet | Press **Post to the Ledger** |
| Not posted to the ledger. *Month* is before your books start on *date*. | Your accounts in Praxis start later than this month | Nothing. Your accountant counts it in the opening balances |

## When a Payroll Is Wrong {#pay-wrong screen=/hr/payroll}

What you can do depends on one question: has anybody been paid?

| Where it stands | What to do |
|---|---|
| **Open** or **Computed** | Correct the salary, the attendance or the deduction, then press **Recompute** |
| **Submitted** or **Approved** | [Reject it](#pay-approve), correct, then start the month again. If it went back to **Computed**, press **Recompute** |
| **Validated**, nothing paid | [Cancel it and run it again](#pay-cancel) |
| **Validated**, and a part is paid | Wait. It can no longer be cancelled, and it can be corrected only once it reads **Paid** |
| **Paid** | [Correct the person's next payslip](#pay-correct). A payslip that was paid is never changed |

### Cancel a Validated Payroll {#pay-cancel needs="MOD-17 approve"}

1. Open the payroll. It reads **Validated**.
2. Press the three dots, then **Cancel This Payroll**. ![Cancelling a payroll](shot:pay-cancel)
3. Write the **Reason**. It stays on the payroll.
4. Press **Cancel This Payroll**.

The ledger entry is reversed, the payment request is rejected, the payslips are withdrawn, and what was
taken for advances is owed again. The month is **Open**: correct what was wrong, then compute it. It is
submitted and approved again like any payroll.

The employees are not told, and they may have read a payslip that is no longer there: tell them yourself.

If any part of it has already been paid, Praxis refuses. Wait until the payroll reads **Paid**, then
[correct the next payslip](#pay-correct).

[Watch: cancelling a payroll before it is paid](video:emp4-pay-and-performance@02:33)

### Correct Somebody's Pay After It Was Paid {#pay-correct needs="MOD-17 approve"}

1. Open the paid payroll from **Run History** and press the person's name.
2. Press **Correct This Pay**. ![Correcting a pay already paid](shot:pay-correct)
3. Under **What Was Wrong**, choose:
   - **Paid too little: pay the rest**, and type the gross amount owed: the amount before CNPS and taxes. It
     is taxed like salary.
   - **Paid too much: take it back**, and type the amount and over how many months.
4. Write the **Reason**, then press **Correct on the Next Payslip**.

The next payslip carries a line that names the month it puts right. Praxis does not tell the person: tell them
yourself.

Made a mistake in the correction? Until the next payroll is validated:

- An amount owed is withdrawn on the same payslip, with **Take Back**, then **Take Back Arrears**. To change
  it, correct the pay again: the new amount replaces the first.
- An overpayment is a deduction: [cancel it](#pay-deduction-change) on **Deductions**.

[Watch: correcting a payslip already paid](video:emp4-pay-and-performance@02:40)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This payroll is already paid. Correct it on the employee's next payslip instead. | Money has gone out | [Correct the next payslip](#pay-correct) |
| This payroll is not paid yet. Cancel it and run it again instead. | The payroll is not fully paid | If nothing is paid, [cancel it](#pay-cancel). If a part is paid, wait until it reads **Paid** |
| Arrears for *month* were already paid to *name*. | The amount owed for that month has already gone out | Nothing, unless more is owed: then put it on a later month |
| You cannot correct your own pay. Ask somebody else who approves payroll. | It is your payslip | Ask a colleague |
| *Name* left before *month*, so no payroll will pay this. | They will have no next payslip | Pay them with a payment request |

## Deductions {#pay-deductions screen=/hr/payroll?tab=deductions}

Everything payroll takes from somebody's net pay is here, with what is left to take back. Requests that
employees send from My HR are at the top.

![Advance requests and deductions](shot:pay-deductions)

| Part | What it shows |
|---|---|
| **Advance Requests** | What colleagues have asked for. **To Decide** waits for you. **Not Signed Yet** waits for them |
| **Outstanding** | All that is still owed |
| **Next Payroll Takes** | What the next payroll takes back |
| **All Deductions**, **Active** | Every deduction, and those payroll is taking |
| **On Hold** | Deductions paused |
| **Not Paid Out** | Advances agreed whose money the person has not received |
| **Without Authority** | Deductions with no signed agreement or court order |
| **Settled**, **Cancelled** | Those taken back in full, and those stopped for good |

From **All Deductions** on, each total filters the list when you press it. You can also search for a name, or
choose a **Kind**. Press a deduction to open it: everything about it is done in its window.

Two columns of the list need a word:

| Column | What it says |
|---|---|
| **Money** | Whether the person has received the money: **Not Paid Out**, **Payment Asked** (a payment request waits), **Part Paid Out**, **Paid Out**, or **Not Needed** when there is nothing to hand over, such as a damage |
| **Authority** | What allows you to take the money: **On File** when a legal basis is recorded, **No Instrument** when there is no signed agreement, **No Court Order** when there is no court decision |

There are seven kinds:

| Kind | What it is |
|---|---|
| **Salary Advance** | Money lent, paid back over some months |
| **Acompte** | Pay already earned, paid early. It comes back in full on the next payslip |
| **Staff Loan** | A larger loan, over more months |
| **Damage Recovery** | The cost of something broken or lost |
| **Overpayment** | Pay given by mistake |
| **Court Attachment** | What a court orders you to hold back |
| **Other** | Anything else, with its reason |

Three rules come from the law, and Praxis keeps them:

- A fine is not allowed. Taking pay away as a punishment is forbidden.
- The deductions of a month together never take more than the share of pay the law allows. What does not fit
  waits. An acompte is not counted in this limit: it comes back in full.
- Taking money back needs a paper: an agreement the employee signed, or a court order. Without it Praxis
  warns you and the deduction still runs.

> **Tip:** Payroll takes nothing back for an advance until the money has been paid out. If an advance does
> not come off the payslip, look at **Money** on its line.

[Watch: advances and deductions](video:emp4-pay-and-performance@03:02)

### Answer an Advance Request {#pay-advance-decide needs="MOD-17 approve"}

The employee chooses the amount and the months in My HR, and signs the agreement ([Advance
Requests](#ws-my-hr-advance-requests)).

1. Open [People & HR · Payroll](/hr/payroll?tab=deductions) on **Deductions**.
2. Press **Agreement** to read what they signed.
3. Press **Approve**, then **Approve Advance**. Or press **Decline** and write why: they read it.
   ![Approving an advance](shot:pay-advance-approve)

Approving does three things: the employee is told, the deduction is created with the signed agreement, and a
payment request is made for the money. That request is approved and paid like any other
([Follow the Payment](#pay-pay)). You have nothing else to do. An approval cannot be taken back.

Payroll takes the first part back from the month written in the agreement, once the money has been paid out.

[Watch: approving an advance on a phone](video:emp4-pay-and-performance@03:19)

### Record an Advance Yourself {#pay-advance-new needs="MOD-17 approve"}

Use it when the agreement was made on paper.

1. On **Deductions**, press **Record an Advance**. ![The advance form](shot:pay-advance-new)
2. Pick the **Employee** and the **Kind**, and type the **Amount (XAF)**.
3. Say **Over How Many Months**, and the month it starts. An acompte has no months: it comes back at once.
4. If the person already has the money, tick **The money was already handed over** and give the date.
5. Add the scan under **Signed Agreement**. An acompte does not need one.
6. Press **Record Advance**. The advance opens.
7. If they do not have the money yet, press **Request Payment** in its window. A payment request is made, to be
   approved and paid.

Praxis does not tell the person. They see the advance in My HR, under **Advances and Deductions**.

[Watch: an advance agreed on paper](video:emp4-pay-and-performance@03:13)

### Record a Deduction {#pay-deduction-new needs="MOD-17 approve"}

1. On **Deductions**, press **Record a Deduction**.
2. Pick the **Employee** and the **Kind**, type the **Amount (XAF)**, and say over how many months.
3. Write the **Reason** in plain words. The employee will ask, and a labour inspector may read it.
4. Pick the **Legal Basis**: **Voluntary Assignment** when the employee signed, **Court Order** when a
   judge decided. Give its reference and add the scan under **Evidence**.
5. Press **Record Deduction**.

The deduction is **Active** at once, and payroll takes its first part in the month you chose. Praxis does not
tell the person: tell them yourself before their payslip. They see it in My HR, under **Advances and
Deductions**.

### Change, Pause or Cancel a Deduction {#pay-deduction-change needs="MOD-17 approve"}

Press the deduction in the list to open it.

- To change the months, the amount taken each month or the start, change it in the window, then press
  **Save**.
- To stop it for a time, press the three dots, then **Pause**. Press **Resume** there when it should go on.
- To stop it for good, press the three dots, then **Cancel Deduction**, and write the reason. What was
  taken stays taken. If the person already had the money, they keep what is left.
- To add the signed agreement or the court order later, choose the **Legal Basis**, add the scan under
  **Evidence**, then press **Save**.
- If you gave the money yourself, outside Praxis, press the three dots, then **Mark as Paid Out**, and give the
  day.

Changing the months of a paused deduction offers **Save and Activate**: it saves, and payroll takes the
deduction again. A deduction that was cancelled, or taken back in full, can no longer be changed.

Nobody is told of these changes: tell the person yourself. A change after the payroll was computed asks for a
**Recompute**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No signed instrument on file | The deduction has no agreement and no court order | Open the deduction, choose its **Legal Basis** and add the paper under **Evidence**, or go on knowing it can be challenged |
| These instalments never clear the deduction. | The amount each month is too small for the months given | Raise one of them |
| The first deduction month on this agreement has passed. Decline it and ask the employee to request again. | The request waited too long | Press **Decline**, say why, and ask them to send a new one |
| You cannot approve your own advance. Ask somebody else who approves payroll. | You are the one who asked | Ask a colleague |
| Approved, but the payment was not requested: *reason* | The advance is agreed, and its payment request could not be made | Put the reason right, open the advance, then press **Request Payment** |
| A payment request *number* already covers this advance. Marking it as paid outside would pay it twice. | The money has already been asked for | Let that request be paid |
| You cannot record an advance for yourself. Ask somebody else who approves payroll. | It is your own | Ask a colleague |
| Deductions waiting for a schedule | One or more deductions are paused. Payroll takes nothing for those, and goes on with all the others | Open each one. Press **Resume**, or **Save and Activate** after a change, when it should go on |

## Appraisals {#hr-appraisals screen=/hr/appraisals}

Appraisals is where HR runs performance reviews. A round gives everyone in it a set of KPIs. Each person
rates themselves, then their manager's ratings are entered, and the result is released to them. A reward
can follow, paid with the next payroll.

![The Appraisals screen](shot:hr-appraisals)

| Part | What it shows |
|---|---|
| **Templates** | The KPI templates, one for each job title ([KPI Templates](#hr-appraisal-templates)) |
| **New Round** | Starts a round ([Start a Round](#hr-appraisal-new-round)) |
| **Appraisals**, **Succession Plans** | The two views of the page. The second is explained in [Succession Plans](#hiring-succession) |
| **Rounds** | The six latest rounds: the stage, the period, how many people are *self-assessed* (they have rated themselves) and how many are *settled* (they have acknowledged their review, or had their answer). **Show All** brings the older ones |
| **Reviews** | On a round: opens the list of its people, each with the status of their review. **Hide Reviews** closes it |
| **Ratings** | Every KPI that has a rating: the person, the rating out of 5, its weighted score and any reward. The totals **No Reward**, **Reward to Be Paid** and **Reward Paid** filter the list. Press a line to open the review |

| Word | What it is |
|---|---|
| Round | One campaign of reviews, over one period, for everybody or for some people |
| KPI | One thing a person is rated on |
| Weight | How much a KPI counts in the result. The weights of a person add up to 100% |
| **Evidence** | A rating Praxis works out from its own records, such as the days somebody came late |
| Overall | The result of the review, out of 5: every rating, each counted by its weight |
| The words beside it | From 4.5 *Outstanding*, from 3.5 *Exceeds expectations*, from 2.5 *Meets expectations*, from 1.5 *Below expectations*, and *Unsatisfactory* under that |

A round moves through four stages, in this order, and never back:

| Stage | What happens |
|---|---|
| **Open** | Everyone in the round rates themselves. HR can still change anyone's KPIs |
| **Scoring** | Self-ratings are locked. The ratings are entered and each review is submitted |
| **Released** | Everyone in the round sees their result and is told. They acknowledge it or disagree, in My HR |
| **Closed** | No stage follows. Somebody who has not answered still can |

Each line manager rates the people who report to them, from their own **My HR**, and nobody else
([Rate Your Team](#ws-rate-team)). They are told when scoring starts. Human Resources can rate anybody, and
only HR changes the KPIs, moves the round on and releases the results.

> **Tip:** Before **Start Scoring**, check that everybody has the right **Reports To** on their employee page.
> Somebody with no line manager is rated by HR.

Who is told, and what can be undone:

| When you | Who is told | Can it be undone? |
|---|---|---|
| Start a round | Everyone in it who has a login | No: a round cannot be deleted. People can be taken out one by one |
| Start scoring | Each line manager, with how many people they have to rate | No |
| Submit a review | Nobody | Yes, before the release: **Send Back to Draft** |
| Send a review back to draft | Nobody, not even the line manager. Tell them yourself | Submit it again |
| Take somebody out of the round | Nobody | No: their KPIs, ratings, review and unpaid reward are deleted |
| Release | Everyone in the round who has a login, and HR | No |
| Answer a disagreement | The employee | No: you answer once |
| Close the round | Nobody | No |
| Recommend a reward | Nobody. The person sees it on their payslip | Yes, until a validated payroll has paid it |

### Start a Round {#hr-appraisal-new-round needs="MOD-13 approve"}

1. Open [People & HR · Appraisals](/hr/appraisals).
2. Press **New Round**. ![The New Round form](shot:hr-appraisal-new-round)
3. Fill in the form:

   | Field | What to enter | Needed |
   |---|---|---|
   | **Round Name** | What people will see, such as `Annual review 2026` | Yes |
   | **Period Starts** | The first day the round looks at, `01/01/2026` | Yes |
   | **Period Ends** | The last day the round looks at, `31/12/2026` | Yes |
   | **Who Is In It** | **Everyone**, **Some Departments** (tick each one) or **Picked People** (find each person with **Add Person**) | Yes |

4. Press **Start Round**. Praxis says how many people will be told. Check the number, then confirm.
5. Read the notes that follow:
   - **Templates added for new roles**: the roles that had no template, now filled from the role library.
     Check them in [KPI Templates](#hr-appraisal-templates).
   - **On the company default**: the people with no job title, or whose role has no template. They get
     the company default's KPIs.
6. Press **Done**.

Each person's KPIs are copied from the template for their job title when the round starts. Changing a
template afterwards does not change a round already started.

[Watch: a round and its stages](video:emp4-pay-and-performance@03:37)

### Change Somebody's KPIs {#pay-round-kpis needs="MOD-13 edit"}

Only while the round is **Open**.

1. On the round, press **Reviews**, then press the person's name.
2. On the page that opens, press **Add KPI** to give them one more, fill it in, then press **Add**. Press the cross
   beside a KPI to remove it, or type another weight.
3. Bring the weights back to 100%. Scoring does not start until everybody's do.

### Move a Round to Its Next Stage {#hr-appraisal-stage needs="MOD-13 approve"}

1. Open [People & HR · Appraisals](/hr/appraisals).
2. On the round, press the button for its next stage:
   - **Start Scoring** on an open round. Everybody's weights must add up to 100%.
   - **Release** on a round being scored. Every review must be submitted first.
   - **Close Round** on a released round. Answer every disagreement first: look for **Disputed** under
     **Reviews**.
3. Read what it does, then press the same button again in the confirmation.

> **Important:** A round moves forward only. Once it is released, everyone in it sees their result. Nothing
> warns you when you close a round with a disagreement still open: after that, only HR can find it and answer it.

### Score a Round From the Records {#hr-appraisal-score needs="MOD-13 edit"}

A KPI scored from the records, such as **Punctuality** or **Prospects Gained**, can be worked out for
everyone at once.

1. Open [People & HR · Appraisals](/hr/appraisals).
2. On an open round, or one being scored, press **Score From Evidence**.
3. A line says how many KPIs were scored, and how many were left alone.

The figures go under **Evidence** in each review. They are a suggestion. A rating given by a person is
never replaced, and a submitted review is not touched, so it is safe to press it again.

[Watch: scoring from the records](video:emp4-pay-and-performance@03:50)

### Rate a Person's Review {#hr-appraisal-review needs="MOD-13 edit"}

1. On a round in **Scoring**, press **Reviews**, then press the person's name. Their review opens on its own
   page.
   ![A review being scored](shot:pay-review)
2. For each KPI, read **Self** (their own rating) and **Evidence** (what the records say).
3. Type your rating in **Rating**. If you leave it empty, the evidence is used.
4. If your rating is not the one the records give, **Why differ from the evidence?** opens. Write a short
   reason, then press **Save Rating**. The line then says **Set by a person** instead of **From the evidence**. The
   cross beside your rating clears it, and the evidence counts again.
5. If a KPI says **Reached**, type the figure the person reached. Its rating is worked out from the target.
6. Under **Manager's Comments**, write what went well, what needs attention and what to do next. It is
   saved as you leave the box. **Draft with AI** gives you a first draft to change.
7. Press **Submit Review**. Every KPI needs a rating.

When some KPIs score low, the review names them, with the [training sessions](#hiring-trainings) coming up.

The person sees nothing until the round is released. Until then, somebody who can approve appraisals can
open the review, press the three dots, then **Send Back to Draft** to correct it, or **Take Out of the Round**
for a person who should not be in it.

[Watch: rating somebody's work](video:emp4-pay-and-performance@04:10)

### Answer Somebody Who Disagrees {#pay-dispute needs="MOD-13 edit"}

After the release, a person can acknowledge their review or say why they disagree. HR and whoever
submitted the review are told at once, and it reads **Disputed**.

1. On the round, press **Reviews**, then press the name marked **Disputed**.
   ![Answering a disagreement](shot:pay-dispute)
2. Read what they wrote.
3. If they are right, correct the rating in the table first.
4. Write **Your Answer**, press **Answer and Finalise**, then **Send the Answer**.

The review becomes **Finalised**, and the person reads your answer in My HR. You answer once, so discuss it
with them before you write.

[Watch: answering a disagreement](video:emp4-pay-and-performance@04:42)

### Recommend a Reward {#hr-appraisal-reward needs="MOD-13 approve"}

1. Open [People & HR · Appraisals](/hr/appraisals).
2. Under **Ratings**, press the person's line. Their review opens.
3. In the **Reward** column, press **Recommend Reward** on the KPI.
4. Type the **Reward Amount (XAF)**, and a **Label** to print on the payslip if you want one.
   Left empty, the payslip prints the words shown in grey, with the name of the round.
5. Press **Recommend Reward**. The rating shows the amount and the month that will pay it.

Nobody else has to approve it: the next payroll pays it. It is added to the person's gross pay and taxed. If
that month is already computed, open the payroll and press **Recompute**. Nobody is told, and a reward given
before the release can reach the payslip before the person sees their review.

To change it before it is paid, press **Adjust Reward**, then change the amount or press **Withdraw
Reward**. Once a validated payroll has paid it, it reads **Paid**, with the amount and the month, and it can no
longer be changed.

[Watch: recommending a reward](video:emp4-pay-and-performance@05:01)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No active employee matches who you chose | The departments or people picked have nobody active in them. | Pick other departments or people. |
| This round would leave out *names*: they have no KPI template and the company default has no KPIs. | Some people would get no KPIs at all. | Add KPIs to the company default in [KPI Templates](#hr-appraisal-templates), then start the round again. |
| The weights must add up to 100% before scoring starts. Correct them for *names*. | Somebody's KPIs weigh more or less than 100%, or one has no weight. | [Change their KPIs](#pay-round-kpis), then start scoring. |
| *n* reviews are still drafts. Submit them, then release the round. | Some reviews are not submitted yet. | Open each one and press **Submit Review**, then release the round. |
| Rate every KPI before submitting. Still without a rating: *KPIs* | Neither you nor the records gave a rating. | Type a rating for each. |
| Say why you differ from the evidence | Your rating is not the one worked out from the records, and you gave no reason. | Write a short reason. |
| No attendance recorded | The records hold nothing for this KPI in the period, so it has no evidence. | Rate it yourself. |
| This is your own review. Ask a colleague who may rate appraisals to do it. | Nobody rates their own work. | Ask a colleague in HR. |
| The person has been able to read this review since the round was released, so it can no longer go back to draft | The round is released. | If they disagree, [correct the rating when you answer](#pay-dispute). |
| Praxis AI could not write a draft just now. Write your comment, or try again later. | The AI was not available. | Write the comment yourself. |
| This reward was already paid in a validated payroll run and can't be changed | The reward has been paid. | Nothing. A new reward can be recommended on another rating. |
| No appraisal rounds yet | No round has been started. | Press **New Round**. |

## KPI Templates {#hr-appraisal-templates screen=/hr/appraisals}

A template is the set of KPIs a round gives everyone with one job title: one template for each role.
Press **Templates** on the Appraisals screen to open them.

![The KPI Templates](shot:hr-appraisal-templates)

| Part | What it shows |
|---|---|
| A template's name | Such as *Accountant* |
| **Default** | The company default: the KPIs for anyone whose job title has no template, or who has no job title. Every company has one, named *Company Default* until you rename it |
| The job title | The role the template is for |
| **From the Role Library**, **Drafted by AI**, **Built In** | Where the template came from. With none, someone at your company wrote it |
| The KPIs | Each KPI, and its target with its unit, such as *Books closed after month end (5 days)* |
| How many roles have no template | The job titles of your staff that have no template yet, with **Fill Now** |

[Watch: the KPIs of each job](video:emp4-pay-and-performance@03:57)

### What a KPI Is {#hr-appraisal-kpi}

Each KPI has a weight, and the weights of a template add up to 100. A KPI is one of two kinds:

| Kind | What it holds | How it is rated |
|---|---|---|
| **Number** | A **Target** and its **Unit**: **%**, **Minutes**, **Hours**, **Days**, **Count**, **XAF** or **EUR**. It reads *Target 1 hour* or *Target 80 %* | By hand, or from the records when **Scored From** names one |
| **Words** | **What Good Looks Like**, such as *Keeps clients informed of every delay* | By hand, on the same scale |

**Scored From** says who gives the first figure:

| Choice | What it reads |
|---|---|
| **Set by hand** | Nothing. A person rates it |
| **Punctuality** | The days they came late |
| **Absence** | The days they were absent without a reason |
| **Rule Breaches** | The house rules broken and the sanctions received. The first one costs nothing, and each one after it costs a fifth of the scale |
| **Training Completion** | The training sessions they were on the list for, and attended |
| **Target Attainment** | The figure they reached, which you type in the review, against the target |
| **Prospects Gained** | The leads they own that came in during the period |
| **Prospects Turned into Clients** | The leads they own that became clients during the period |

### Fill the Roles With No Template {#hr-appraisal-fill needs="MOD-13 edit"}

1. Open [People & HR · Appraisals](/hr/appraisals) and press **Templates**.
2. Under the note saying how many roles have no template, press **Fill Now**.
3. A line names the templates added. Each one comes from the role library, which holds the KPIs of common
   roles. A role the library does not have is drafted by Praxis AI from its job title alone, and kept for
   next time.
4. Check each new template, and change what does not fit your company ([Change a Template](#hr-appraisal-template-edit)).

You do not have to fill them first: starting a round fills the missing roles in the same way.

### Add a Template With Draft With AI {#hr-appraisal-template-new needs="MOD-13 edit"}

1. Open [People & HR · Appraisals](/hr/appraisals) and press **Templates**.
2. Press **New Template**.
3. Pick the **Job Title**, and type a **Template Name**.
4. Press **Draft with AI**. The KPIs fill in from the role library or, for a role it does not have, from
   Praxis AI. A note says which: **From the Role Library** or **Drafted by AI**.
   ![A template drafted from the role library](shot:hr-appraisal-template-new)
5. Check each KPI: change its words, its target, its unit or its weight. Press **Add KPI** for another, or
   the cross beside one to remove it.
6. When the weights read **Weights total 100%**, press **Save Template**. Nothing is saved until you do.

To write a template yourself, skip **Draft with AI** and type each KPI. If you have already typed some,
Praxis asks before a draft replaces them.

### Change a Template {#hr-appraisal-template-edit needs="MOD-13 edit"}

1. Open [People & HR · Appraisals](/hr/appraisals) and press **Templates**.
2. Press **Edit** on the template. ![Editing the company default](shot:hr-appraisal-template-edit)
3. For each KPI, pick **Number** or **Words**, then fill in its target and unit, or what good looks like.
4. Press **Save Template**.

Rounds already started keep the KPIs they were given. To remove a template, press **Delete**, then
**Delete Template**. The company default cannot be deleted, and it stays the default.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Weights total 90%, not 100% | The weights do not add up to 100. **Save Template** waits until they do. | Change the weights. |
| There is already a template for that job title | Each role has one template. | Press **Edit** on the existing template instead. |
| Praxis AI could not draft this role just now. Add the KPIs by hand, or try again later. | The AI was not available. | Type the KPIs, or try again later. |
| No template was added: the role library has none for *roles* and Praxis AI could not draft them. | Those roles are not in the library, and the AI was not available. | Add them with **New Template**. |
| The company default cannot be deleted | Every company keeps a default. | Change its KPIs instead. |

#### Related

- [Pay](#ws-my-hr-pay): what an employee sees of their payslips
- [Reviews](#ws-my-hr-reviews): what an employee sees of their review, and how they answer it
- [Rate Yourself](#ws-rate-yourself): the employee's half of an open round
- [Updating Rates for a New Finance Law](#rates-where): change a CNPS or tax rate

```shot pay-payroll
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - wait: 1500
crop: viewport
marks:
  1: button "Current Run" | The month each company is working on
  2: button "Open December 2026 Run" | Opens the month
  3: button "New Run" | Starts another month
  4: button "Rates" | CNPS and tax rates in force
```

```shot pay-run
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - click: button "Open December 2026 Run"
  - wait: text "Pre-flight Checks"
  - wait: 1500
crop: viewport
marks:
  1: button "Submit for Approval" | Sends it for approval
  2: button "Payroll actions" | Recompute it, or discard it
  3: heading "Pre-flight Checks" | What to look at first
  4: heading "Who Is Owed What" | CNPS, the tax office and the staff
  5: heading "Against Last Month" | What changed since the month before
```

```shot pay-payslip
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - click: button "Open October 2026 Run"
  - wait: text "Pre-flight Checks"
  - wait: 1500
  - click: table button:has-text("Emmanuel Tchoua")
  - wait: dialog
  - wait: 1200
crop: modal
marks:
  1: heading "Pay" | Salary, allowances, and time not worked
  2: heading "Statutory Deductions" | CNPS and taxes
  3: heading "Other Deductions" | Advances and other plans
  4: button "Next employee" | The next person
  5: button "Payslip PDF" | The document itself
```

```shot pay-validated
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - click: button "Open October 2026 Run"
  - wait: text "Pre-flight Checks"
  - wait: 1500
crop: viewport
marks:
  1: heading "Payment" | What was asked and what is paid
  2: css=dl > div:has-text("Not Asked Yet") | If it is not zero, press Request Payment
  3: button "Payroll actions" | The Pay List, or cancel this payroll
```

```shot pay-list
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - click: button "Open October 2026 Run"
  - wait: text "Pre-flight Checks"
  - wait: 1500
  - click: button "Payroll actions"
  - click: text "Pay List"
  - wait: dialog
  - wait: 1500
crop: modal
marks:
  1: text "Not on the employee page" | No account on file: add it first
  2: text "Withheld for Others" | To pay to a third party
  3: button "Download Excel" | The list as a spreadsheet
  4: button "Download PDF" | The list to print
```

```shot pay-cancel
open: /hr/payroll
as: clarisse
env: test
device: desktop
do:
  - click: button "Open October 2026 Run"
  - wait: text "Pre-flight Checks"
  - wait: 1500
  - click: button "Payroll actions"
  - click: text "Cancel This Payroll"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: textbox "Reason" | Why. It stays on the payroll
  2: button "Cancel This Payroll" | The month opens again
```

```shot pay-correct
open: /hr/payroll?tab=history
as: clarisse
env: test
device: desktop
do:
  - click: text "September 2026"
  - wait: text "Pre-flight Checks"
  - wait: 1500
  - click: table button:has-text("Grace Abena")
  - wait: dialog
  - wait: 800
  - click: button "Correct This Pay"
  - wait: dialog "Correct Grace Abena's September 2026 Pay"
  - wait: 800
crop: modal
marks:
  1: combobox "What Was Wrong" | Paid too little, or too much
  2: textbox "Reason" | The employee will ask
  3: button "Correct on the Next Payslip" | Adds a line to the next payslip
```

```shot pay-deductions
open: /hr/payroll?tab=deductions
as: clarisse
env: test
device: desktop
do:
  - wait: 1500
crop: viewport
marks:
  1: button "Approve" | Accept what the employee signed
  2: button "Agreement" | Read what they signed
  3: button "Record an Advance" | Money lent to somebody
  4: button "Record a Deduction" | Money taken back for something
  5: text "Next Payroll Takes" | What the next payroll takes back
```

```shot pay-advance-approve
open: /hr/payroll?tab=deductions
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
  - click: button "Approve"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Approve Advance" | Creates the deduction and asks Finance to pay
```

```shot pay-advance-new
open: /hr/payroll?tab=deductions
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
  - click: button "Record an Advance"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: combobox "Kind" | Advance, loan or acompte
  2: combobox "Starting" | The first month it comes off
  3: checkbox "The money was already handed over" | Finance is not asked to pay
  4: text "Signed Agreement" | The paper they signed
```

```shot hr-appraisals
open: /hr/appraisals
as: clarisse
env: test
device: desktop
do:
  - wait: 1500
crop: viewport
marks:
  1: button "Templates" | The KPI templates
  2: button "New Round" | Starts a round
  3: button "Reviews" | The people in the round
  4: button "Release" | Moves the round on
  5: css=button[aria-label^="Reward to Be Paid"] | Paid with the next payroll
```

```shot hr-appraisal-new-round
open: /hr/appraisals
as: clarisse
env: test
device: desktop
do:
  - click: button "New Round"
  - wait: dialog "New Round"
  - wait: 800
crop: modal
marks:
  1: textbox "Round Name" | What people will see
  2: textbox "Period Starts" | The period the round looks at
  3: radiogroup "Who Is In It" | Everyone, some departments or picked people
  4: button "Start Round" | Starts the round, after you confirm
```

```shot pay-review
open: /hr/appraisals
as: clarisse
env: test
device: desktop
sources: client/src/features/governance/use-decide-approval.tsx, client/src/features/hr/appraisal-dispute.tsx, client/src/features/hr/appraisal-review.tsx
do:
  - click: button "Reviews"
  - wait: 1000
  - click: a:has-text("Carine Fokou")
  - wait: button "Submit Review"
  - wait: 1500
crop: viewport
marks:
  1: th:has-text("Self") | Their own rating
  2: th:has-text("Evidence") | What the records say
  3: th:has-text("Rating") | Yours
  4: button "Draft with AI" | A first draft of the comment
  5: button "Submit Review" | Fixes the ratings
```

```shot pay-dispute
open: /hr/appraisals
as: clarisse
env: test
device: desktop
sources: client/src/features/governance/use-decide-approval.tsx, client/src/features/hr/appraisal-dispute.tsx, client/src/features/hr/appraisal-review.tsx
do:
  - click: button "Reviews" 3
  - wait: 1000
  - click: a:has-text("Lydie Abena")
  - wait: button "Answer and Finalise"
  - wait: 1500
crop: viewport
marks:
  1: text "The employee disputes this review" | What they wrote
  2: form textarea | They read it in My HR
  3: th:has-text("Rating") | Correct it first if they are right
  4: button "Answer and Finalise" | You answer once
```

```shot hr-appraisal-templates
open: /hr/appraisals
as: clarisse
env: test
device: desktop
do:
  - click: button "Templates"
  - wait: dialog "KPI Templates"
  - wait: 800
crop: modal
marks:
  1: button "New Template" | Adds a template for a role
  2: button "Fill Now" | Fills every role with no template
  3: text "Company Default" | The KPIs for anyone else
```

```shot hr-appraisal-template-new
open: /hr/appraisals
as: clarisse
env: test
device: desktop
do:
  - click: button "Templates"
  - wait: dialog "KPI Templates"
  - click: button "New Template"
  - wait: dialog "New Template"
  - select: combobox "Role" = Accountant
  - click: button "Draft with AI"
  - wait: text "From the Role Library"
crop: modal
marks:
  1: combobox "Role" | The role
  2: button "Draft with AI" | Fills the KPIs for the role
  3: text "From the Role Library" | Where the KPIs came from
  4: combobox "Unit 1" | The target's unit
```

```shot hr-appraisal-template-edit
open: /hr/appraisals
as: clarisse
env: test
device: desktop
do:
  - click: button "Templates"
  - wait: dialog "KPI Templates"
  - click: button "Edit"
  - wait: dialog "Edit Template"
crop: modal
marks:
  1: combobox "KPI Type 1" | A number or words
  2: input[aria-label="Target 1"] | The target
  3: combobox "Unit 1" | Its unit
  4: combobox "Scored From 1" | Rated by hand or from the records
  5: input[aria-label="What Good Looks Like 4"] | A KPI in words
```
