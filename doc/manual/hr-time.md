---
title: People & HR · Time and Conduct
area: hr
summary: Who is at work and who is late, corrections, worksites and devices, what a late or absent day costs, leave requests, balances and kinds of leave, and discipline: queries, sanctions and the warnings Praxis prepares.
covers: client/src/features/hr/attendance.tsx, client/src/features/hr/attendance-history.tsx, client/src/features/hr/attendance-charges.tsx, client/src/features/hr/attendance-bonus.tsx, client/src/features/hr/attendance-day-dialogs.tsx, client/src/features/hr/house-rules.tsx, client/src/features/hr/leave.tsx, client/src/features/hr/leave-request-dialog.tsx, client/src/features/hr/leave-request-facts.tsx, client/src/features/hr/leave-cancel.tsx, client/src/features/hr/leave-settings.tsx, client/src/features/hr/discipline.tsx, client/src/features/hr/discipline-case.tsx, client/src/features/hr/discipline-cases.ts, client/src/features/hr/discipline-forms.tsx, client/src/features/hr/discipline-dialogs.tsx, src/modules/hr/attendance, src/modules/hr/leave_allowance, src/modules/hr/hr_query, src/modules/hr/hr_sanction, src/modules/hr/hr_discipline
---

This chapter is about the working day. **Attendance** says who came, when, and what was put right.
**Leave** holds every request to be away. **House Rules** say what a late or absent day costs, if it costs
anything. **Discipline** is where a problem is put to an employee, answered and closed.

What each person sees of their own is in [My HR](#ws-my-hr): their clock, their leave, and the queries
addressed to them. How lateness and unpaid leave reach the payslip is in
[What Goes Into the Pay](#pay-what-counts). A word you do not know, such as held, waive or query, is in
[Words About Time and Conduct](#time-words).

## Who Can Do What {#time-access}

These are the roles a new company starts with. Your company can change them in
[Control · Roles](/control/roles).

| Role | Opens | Can change |
|---|---|---|
| CEO | Everything on these pages | Everything |
| Human Resources | Everything on these pages | Everything except approving leave, which a new company leaves to the person's manager, then the CEO: correct a shift or a day, waive a charge, write the house rules, set the kinds of leave, record and cancel leave, raise a query, record and approve a sanction |
| Super Admin, Management | Everything on these pages | Nothing here: they see |
| Finance | Attendance, leave and the house rules. Not Discipline | Nothing here: they see |
| A person's manager | The leave requests of their own team, in **Approvals** | Their answer to each |
| Every other role | Only their own attendance, leave and queries, in **My HR** | Their own requests and answers |

Whoever may approve on a page also sees **Record Details** on a leave request or a case: who created it, who
changed it last, and when.

Nobody decides about themselves. Your own shift, your own leave, a query addressed to you: somebody else
must do it. The CEO is the one exception, and it is written in the [Audit Log](#ctl-audit).

## Words About Time and Conduct {#time-words screen=/hr/attendance}

| Word | What it is |
|---|---|
| Clock in, clock out | To tell Praxis that you start work, and that you stop |
| Shift | One clock-in and the clock-out that goes with it |
| Held | A clock-in that does not count until somebody approves it |
| Worksite, radius | A point on the map, and the distance around it, in metres, that counts as being there |
| Settled day | A day that is over, with its status and its cost. Praxis settles yesterday each night |
| Charge | To take money from the pay for a late or absent day |
| Waive | To take nothing for a day, and keep the lateness or the absence on record |
| Uphold | To charge a waived day after all |
| Tier | One step of a lateness rule, such as *after 60 minutes, 10% of the day*. Only the highest step reached counts |
| Balance | The days of leave somebody still has |
| Carry-over | The unused days kept after 31 December |
| Allowance | For leave: one person's own number of days, in place of everybody's |
| Mission | A trip for work. It takes no leave |
| Query | A question put to an employee in writing, which they must answer by a date |
| Sanction | A decision recorded against an employee: a warning, a reprimand, a demotion, a suspension or a dismissal |
| Lift | To end a sanction today. It stays on the person's file |

## Attendance {#time-attendance screen=/hr/attendance}

Attendance opens on **Today**: who is at work and has clocked in, who is missing, and what waits for you.

![Attendance this morning](shot:time-attendance)

| Part | What it shows |
|---|---|
| **Charge for Lateness and Absence** | Whether a late or absent day costs anything ([Charge for Lateness and Absence](#time-charge)) |
| **Attendance Bonus** | What people get for coming to work and being on time, if your company gives a bonus for it ([Give an Attendance Bonus](#time-bonus)) |
| **Today**, **History**, **Map** | The three views: one day, a period, and [where people clocked in](#time-map). **Bonus** joins them once the attendance bonus is on, for people who may approve attendance |
| **Day** | The day shown. Pick another to look back |
| **Held for Approval** | Clock-ins that wait for a yes or a no. The table is there only when one is waiting |
| **Clock-ins** | One line for each shift: the times, the place and the device |
| **Not In Yet** | People expected today who have not clocked in. On a day that is over, it reads **Absent** |
| **Clock-In Rules** | What a clock-in away from every worksite does, and one from a new device |
| **Worksites** | The places where a clock-in counts as on site |
| **Registered Devices** | The phones and computers people clock in from |

Days off, public holidays, approved leave, missions and suspensions are left out of **Not In Yet**, and so
is anybody who has not started yet.

These words appear beside a clock-in:

| Word | What it means |
|---|---|
| `Late 34 min` | They came after their start time and the ten minutes allowed. The minutes are counted from the start time |
| **Still In** | They have not clocked out |
| **Held** | It waits for approval |
| **On-site**, **Off-site** | Inside or outside the circle of a worksite |
| **Recorded**, **Known** | The device is noted, or is one you approved |
| **Unapproved** | The device is not one you have approved. It shows once your company flags or holds new devices |
| **Location Not Verified** | The clock-in carried no location: the phone's location was off, slow or refused |
| **Offline** | The phone had no internet. The time is when they pressed, not when it arrived |
| **Auto Closed** | They forgot to clock out, and Praxis closed the shift |

> **Important:** There is one clock for LIVE and TEST. In TEST you see the real attendance and cannot
> change it: switch to LIVE to correct anything.

[Watch: who is in this morning](video:emp3-time-and-conduct@00:24)

### How a Clock-In Is Counted {#time-clock}

People clock in from the clock at the top of every page ([My HR](#ws-my-hr-attendance)). On a phone that clock
is not at the top: they press the round button at the bottom right, and its first line is the clock. Three rules
explain almost every question you will be asked:

- A bad signal, a place far from the worksite or a new device never refuses a clock-in: it is recorded all the
  same. If something is not right it is marked, or held for you to decide. Only a second clock-in on the same day
  is refused. After *You have already clocked out today*, [open their shift again](#time-shift).
- The working days and the start of each day are the **Working Hours** on their own record. Without any,
  Praxis takes the opening time of their company. Ten minutes are allowed before a day reads late.
- A forgotten clock-out closes by itself two hours after the end of the person's day. The shift ends
  at the end of their day, or when they last used Praxis if that is later. It is marked **Auto Closed**
  so you can put the right time.

Praxis reminds each person at the start and at the end of their day ([Clock
Reminders](#ws-my-hr-clock-reminders)).

### Decide a Held Clock-In {#time-held needs="MOD-14 approve"}

A clock-in that is held is blocked until you answer. A clock-in from a blocked device is always held. So is one whose time cannot be right, for example sent
by a phone more than a day later. Your company can also have clock-ins held when they are away from
every worksite, or from a device nobody has approved ([Clock-In Rules](#time-clock-rules)).

1. Open [People & HR · Attendance](/hr/attendance).
2. In **Held for Approval**, read why it is held and where they were.
3. Press **Approve**. The shift counts like any other.
4. If it is not right, press the three dots on the line, then **Reject**, and say why. The employee
   reads your reason, and the shift does not count.

The day is worked out again as soon as you decide, and the employee is told. Your answer is final. If you
rejected by mistake, [change the day](#time-day-change) to **Present**.

Most of the time you are told when a clock-in is held, by the bell and by email. You are not told when the phone sent
its location a few seconds late, or when a clock-out is held: look at **Held for Approval** each morning.

[Watch: deciding a held clock-in](video:emp3-time-and-conduct@00:55)

### Correct a Shift {#time-shift needs="MOD-14 edit"}

For somebody who forgot to clock out, or clocked out by mistake and is still at work.

1. In **Day**, pick the day of the shift.
2. On the person's line, press **Reopen**. ![Giving the time somebody really left](shot:time-shift)
3. In **Shift Ended At**, give the time they really left, then press **Save the Time**.
4. If they are still at work, tick **They are still at work: remove the clock-out**, then press **Reopen
   Shift**. Their clock runs again.

Only the end of a shift can be corrected. To put right a wrong start, or to say that somebody who never clocked in
was at work, [change the day](#time-day-change) instead. Praxis does not tell the employee: tell them yourself.

### Choose What an Unusual Clock-In Does {#time-clock-rules needs="MOD-14 approve"}

1. In **Clock-In Rules**, open **Clock-In Away From Every Worksite** or **Clock-In From a New Device**.
   ![What an unusual clock-in does](shot:time-clock-rules)
2. Choose what happens from now on:

   | Choice | What it does |
   |---|---|
   | **Count It** | The clock-in counts like any other |
   | **Count It and Flag It** | It counts, and the log shows what was unusual |
   | **Hold It for Approval** | It waits in **Held for Approval**, and counts once HR or the CEO approves it |

3. If you chose to hold them, read the question and press **Hold Them**.

A new company counts and flags a clock-in away from every worksite, and counts one from a new device.
Approve the devices you know before you hold the new ones: otherwise everybody waits on the first morning.

[Watch: choosing what an unusual clock-in does](video:emp3-time-and-conduct@01:06)

### Add a Worksite {#time-worksite needs="MOD-14 edit"}

A worksite is a point on the map and a circle around it. A clock-in inside the circle is **On-site**.

1. Beside **Worksites**, press **New Worksite**. ![A new worksite](shot:time-worksite)
2. In **Find the Location**, type an address or a place, `Bonabéri, Douala`, and pick it. When your company has no
   address search, Praxis says that it is not set up: type the **Latitude** and the **Longitude** yourself, two
   numbers that any map on a phone gives you. If you are
   standing there, press **Use My Current Location**.
3. Give the **Name** people know, `Douala Yard`, and the **Radius (M)**: `150` for an office, more for a
   yard or a port.
4. Press **Add Worksite**.

**Disable** stops a worksite from counting and keeps its history. **Enable** brings it back.

[Watch: adding a worksite](video:emp3-time-and-conduct@01:45)

### Approve or Block a Device {#time-device needs="MOD-14 edit"}

Each phone or computer is listed the first time somebody clocks in from it.

1. In **Registered Devices**, find it. Press its name to give it a better one, `Yard Tablet`.
2. Press **Approve** when you recognise it.
3. Press **Block** when you do not, and confirm. Every later clock-in from it is held for you.

**Location** says whether the device lets Praxis see where it is. **Blocked** there means the person has
refused it on their phone: they can allow it in the phone's own settings.

[Watch: approving a device](video:emp3-time-and-conduct@01:27)

### See Where People Clocked In {#time-map}

1. On [Attendance](/hr/attendance), press **Map**. It opens on the last 7 days.
2. Each pin is a clock-in, and each circle a worksite. The colour of a pin says whether it was on site, off site,
   or without a worksite.
3. Press a pin for the name, the day, the times and how far it was.

The line under the map counts the clock-ins with no location: they have no pin.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Attendance is shared with Live and read-only in Test. Switch to Live to make changes. | You are in TEST | Switch to LIVE |
| This is your own shift, so someone else must correct it. | It is your shift | Ask a colleague in HR |
| This is your own punch, so someone else must decide it. | It is your own clock-in that is held. Punch is another word for clock-in | Ask a colleague in HR |
| This is your own attendance, so someone else must decide it. | The day is yours | Ask a colleague in HR |
| The shift must end after it began. | The end you gave is before the start | Check the day and the time |
| The shift cannot end in the future. | The time has not come yet | Give a time that has passed |
| A shift cannot last more than 24 hours. | The end is more than a day after the start | Check the date |
| The street map is not switched on. Ask Praxis to switch it on. | The map shows the pins without the streets | [Ask for help](#sf-send) if you need the streets |

#### Related

- [Attendance History](#time-history): a week, a month or a year at once
- [House Rules](#time-rules): what lateness costs
- [Attendance in My HR](#ws-my-hr-attendance): what each person sees of their own

## Attendance History {#time-history screen=/hr/attendance}

Every night, Praxis settles the day that has just ended: one line for each person, with one status.
**History** shows these days for any period. Today is there for whoever has clocked in. Somebody who never
clocked in today can be changed from tomorrow.

![Attendance over a quarter](shot:time-history)

1. Open [People & HR · Attendance](/hr/attendance) and press **History**.
2. Pick **7 Days**, **This Month**, **This Quarter**, **This Year**, or **Custom** for your own dates.
3. Narrow it with **Department** and **Employees**.

| Part | What it shows |
|---|---|
| **Attendance Rate** | Of the days people were expected, how many they came |
| **Punctuality** | Of the days they came, how many they were on time |
| **Absences**, **Late** | How many days, and the time lost to lateness |
| The coloured squares | One square for each day, with the worst thing that happened on it: red absent, amber late, green present, blue on leave or on mission, orange suspended, grey a holiday or a day off. A dashed square is a day not settled yet |
| **Compare** | Everybody in the report side by side, the most absences first |
| **Download Excel** | The same days in a workbook |
| **More Actions** | **Only Charged Days**, to see only what costs money, and **Run a Day Again** |

[Watch: reading the history](video:emp3-time-and-conduct@01:51)

### What Each Day Can Say {#time-day-status}

| Status | What it means |
|---|---|
| **Present** | They came, on time |
| **Late** | They came after the start time and the ten minutes allowed |
| **Absent** | Expected, and never clocked in |
| **On Leave** | On approved leave |
| **On Mission** | Away for work, approved |
| **Suspended** | Suspended, from their record or by a sanction |
| **Day Off** | Not one of their working days |
| **Holiday** | A public holiday in the Working Calendar |

**Changed by HR** beside a status says somebody corrected it. **Waived** says its cost was forgiven.

### Change a Day {#time-day-change needs="MOD-14 approve"}

For a day that is not what really happened: somebody was marked absent by mistake, worked and forgot to clock in, or
was at home with an agreement nobody recorded.

1. In **History**, find the day, then press **Change**. ![Changing what a day says](shot:time-day-change)
2. In **Change To**, pick what it was. Look before you save: for any day that was not absent, it starts on **Absent**.

   | Choice | What it does |
   |---|---|
   | **Present** | Counts as worked. Nothing is taken, and no lateness |
   | **Absent** | Counts as absent. The absence rule applies, if it is on |
   | **On Leave** | Counts as paid leave. It does not come off their leave balance: for that, record a leave |
   | **Day Off** | Not a working day for this person |

3. Say **Why**.
4. Press **Save Change**.

Praxis does not tell the employee, and your reason is hard to see on their page: tell them yourself. A question
Praxis had asked about that day closes by itself, unless you chose **Absent**.

Made a mistake? Press **Change** again, then **Undo Change**: it puts back what the clock said.

[Watch: correcting a day](video:emp3-time-and-conduct@02:11)

### Waive the Cost of a Day {#time-day-waive needs="MOD-14 approve"}

The day stays late or absent, and costs nothing.

1. In **History**, find the day. **Waive** is there only when the day has a cost. No **Waive**? Then the day takes
   nothing from the pay. If Praxis sent the person a question about it, [close the query](#time-query-close).
2. Press **Waive**, say **Why**, then press **Waive Day**.
3. To charge it after all, press **Uphold**.

The amount stays on the record and payroll leaves it out. A question Praxis had asked about that day closes. Praxis
does not tell the employee: tell them yourself. A lateness or an absence recorded after a month's payroll was
prepared comes off the next one, on its own line.

### Run a Day Again {#time-day-run needs="MOD-14 edit"}

You rarely need this: approving a leave, correcting a shift or changing a day works the day out again by
itself. Use it after you changed a holiday or somebody's working days.

1. In **History**, press **More Actions**, then **Run a Day Again**.
2. Pick the **Day**, then press **Run Day**.

Days you changed or waived keep your decision. A late or absent day you run again follows the rules that are on today:
it can take money, and send the person a question, even for a day from before you turned them on.

### Charge for Lateness and Absence {#time-charge needs="MOD-14 approve"}

In a new company this is off: days read late or absent, and nobody loses anything.

1. Write or check your [House Rules](#time-rules) first, and turn on the ones you want.
2. On [Attendance](/hr/attendance), turn on **Charge for Lateness and Absence**. ![Before charging starts](shot:time-charge)
3. Read the question, then press **Start Charging**.

From then on each late or absent day is counted by the rules that are on. Turning it off stops new
charges. What was already charged stays, until you waive it. Nobody is told when you turn it on or off.

> **Important:** Tell your staff before you turn it on. A deduction somebody meets for the first time on
> their payslip is the one they argue about.

[Watch: before you charge for lateness](video:emp3-time-and-conduct@02:53)

### Give an Attendance Bonus {#time-bonus needs="MOD-14 approve"}

In a new company this is off. Your company sets two marks and one amount. Whoever reaches both marks in the
month can get the amount, the same for everybody. Whoever misses one gets nothing.

1. On [Attendance](/hr/attendance), turn on **Attendance Bonus**. ![The two marks and the amount](shot:time-bonus)
2. Fill in the three boxes:

   | Field | What to enter |
   |---|---|
   | **Working Days Attended (%)** | The share of their working days they must come. Approved leave, missions and public holidays count neither way |
   | **Days on Time (%)** | Of the days they came, the share that must not be late |
   | **Amount for Each Person (XAF)** | Before tax |

3. Press **Turn On the Bonus**.

Nobody is paid yet. Each month, before you compute the payroll:

1. On [Attendance](/hr/attendance), press **Bonus** and pick the **Month**. **Reached Both Marks** lists the
   people who can have it, and **Did Not** the others, with their figures.
2. Tick each name you agree with, then press **Confirm Ticked Names**. The bonus goes on the next payroll.
   If that payroll is already computed, press **Recompute** on it. The people are not told.
3. To change your mind, press **Take Back** on the person's line. A bonus already paid cannot be taken back.

You cannot confirm your own name: a colleague does it. If somebody you confirmed is corrected afterwards and
misses a mark, their line reads **No Longer Reached**, and you decide.

To change the marks or the amount, press **Change**. Names already confirmed keep their amount.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No settled days in this window | Nothing has been counted yet for these days | Pick a longer period |
| Nothing charged in this window | **Only Charged Days** is on, and no day cost anything | Turn it off in **More Actions** |
| This window was cut short | There are more days than one report can hold | Pick a shorter period, or one department |

#### Related

- [House Rules](#time-rules): the rules a charge follows
- [Discipline](#time-discipline): when lateness becomes a query
- [Working hours](#people-edit): the days a person is expected

## House Rules {#time-rules screen=/hr/training?view=rules}

A house rule says, once and for everyone, what a late or absent day does. It is how your company deducts pay from
people who come late. It can ask the employee a
question, or take a share of the day's pay.

![The house rules](shot:time-rules)

Your company starts with two rules, both **Off**: `Lateness deduction`, on a rising scale, and
`Unexcused absence`, a full day's pay. A rule does nothing, not even a question, until two things are true: the
rule is **On**, and [Charge for Lateness and Absence](#time-charge) is on. The queries Praxis sends on Monday are
apart: they leave all the same ([The Lateness Queries Praxis Sends](#time-lateness)).

[Watch: what a late day costs](video:emp3-time-and-conduct@02:30)

### Change a Rule {#time-rule-edit needs="MOD-16 approve"}

1. Open [People & HR · Training & SOPs](/hr/training), then press **House Rules**.
2. On the rule, press **Edit**. ![A lateness rule and its tiers](shot:time-rule-edit)
3. In **What It Does**, pick **Raise a query only** or **Deduct a share of the day**.
4. For lateness, set the **Tiers**: after how many minutes, and how much of the day. Press **Add Tier** for one
   more. Only the highest tier reached is charged, never the sum.
5. Link the procedure that says so in **Procedure This Enforces**. It is shown beside every charge. When
   you publish a new version of that procedure, the rule follows it.
6. Tick **Ask the employee about it** to send them a query, with its **Severity** and the days they have to answer.
   **Raise a query only** sends nothing while this box is not ticked.
7. Press **Save Rule**. It counts from the next day settled. Nobody is told: tell your staff yourself.

> **Important:** Do not choose **Deduct a fixed amount**: for now Praxis takes nothing with it. Use **Deduct a share
> of the day**.

### Write a New Rule {#time-rule-new needs="MOD-16 approve"}

For example, a softer lateness rule to replace the first one.

1. Press **New Rule**.
2. Give it a **Code**, `LATE_2027`, and a **Name**, `Lateness from 2027`. The code cannot be changed
   later.
3. Pick the **Kind**, **Lateness** or **Absence**, and what the rule does under **Effect**.
4. For an absence, type under **Amount / Percentage** the share of the day to take, such as `100`. For a lateness,
   Praxis does not use this box: type `0`.
5. Tick **Raise a query** to ask the employee about it, and name the procedure under **Procedure It Enforces**.
6. Press **Create, Switched Off**.
7. For a lateness rule, press **Edit** on the new rule and add its **Tiers**. Without them, a late day costs nothing.
8. When everybody has been told, press **Turn On**.

One rule of each kind applies at a time, the same for everyone. Turn off the old one before you turn on
the new one.

**Delete** is there only for a rule you wrote, that is off, and that has never been applied to anybody. For the
others, use **Turn Off**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No rule is switched on | Attendance is recorded and nothing is charged | Nothing, if that is what you want |
| Charging is off | Rules are on, but the switch in Attendance is off: nothing is taken and nothing is asked | Open Attendance and turn it on when you are ready |
| *Name* is already on, and only one lateness rule applies at a time. Turn it off first. | Two rules of one kind cannot be on together | Press **Turn Off** on the other one, then **Turn On** on yours |
| No procedure linked | The rule names no written procedure | Edit the rule and link one: a deduction is easier to accept when it is written down |

#### Related

- [Procedures](#hiring-procedures): write the procedure a rule enforces
- [Charge for Lateness and Absence](#time-charge): the switch that makes rules cost

## Leave {#time-leave screen=/hr/leave}

Leave holds every request to be away, for leave or for a mission. It opens on **Pending**: the ones nobody
has decided. The totals above the list show the others when you press them: **Approved**, **Rejected**,
**Cancelled** and **All Requests**. The search looks for a name, a type of leave or a word of the reason.

Press a request to open it. Everything is done in its window.

![Requests waiting for an answer](shot:time-leave)

| Column | What it shows |
|---|---|
| **Type** | **Leave**, with its kind, or **Mission** |
| **Days** | Working days. Weekends, public holidays and the person's own days off are not counted |
| **Balance** | What they will have by the first day of that leave. In red, it is not enough |
| **Status** | Where the request is, and who it is waiting for |

Requests come from the employees themselves, in [My HR](#ws-my-hr-leave-requests). In a new company, the person's
manager answers first, then the CEO. HR is told of each request and follows it here, and does not approve it. Your
company can change who answers in [Approval Chains](#ctl-chains).

| Step | Who acts | Where they find it | What the employee sees in My HR |
|---|---|---|---|
| 1 | The employee asks | **My HR**, **Leave** | **Requested**, and who it waits for |
| 2 | Their manager answers | The bell, an email, or [Approvals](/control/approvals) | It now waits for the CEO |
| 3 | The CEO answers | The same | **Approved**, or **Rejected** with the reason |

Somebody with no manager goes straight to the CEO. A manager who does not answer is reminded after 24 hours. After
48, the CEO is told, and can answer for both.

> **Important:** Leave approved in TEST does not show in Attendance, because attendance always shows LIVE.

### How Leave Is Counted {#time-leave-count}

- **Annual leave** is earned every month from the first one, 1.5 days a month in a new company. It can be
  taken from the first anniversary of the start date, as the Labour Code asks.
- What is left on 31 December is lost, unless your company [carries days over](#time-leave-type).
- Leave in January can be approved in December: it is measured against what will be earned by then.
- **Unpaid leave** has no limit. Payroll takes its working days off the pay of the same month, and half a
  day counts for half.
- **Maternity leave** counts every calendar day, not only the working ones.
- A **mission** is work, away. It uses no balance, and Attendance does not mark the person absent.

### Answer a Request {#time-leave-decide}

To approve or refuse the holiday somebody asked for.

1. Open the request. If you are the person's manager, press the alert, or open [Approvals](/control/approvals)
   and press **Review**. If you can open People & HR, open [Leave](/hr/leave) and press the request. ![A request, ready to be decided](shot:time-leave-decide)
2. Read the dates, the reason, the balance after it, and open the document if there is one.
3. Press **Approve**. If your company added a checking step, the button reads **Validate** there. When somebody has
   to answer after you, a message says your answer is recorded. If the next step is yours as well, you answer only
   once.
4. To refuse, press **Reject** and say why. The employee reads your reason.

The buttons are there only when it is your turn. Otherwise you see `Waiting for` and a name, and **Open in
Approvals** when you follow approvals.

The days come off the balance at the last yes, not before. The employee is told by the bell and by email, and
Attendance reads **On Leave** for those days. You have finished when the request reads **Approved** or
**Rejected**.

An answer cannot be taken back. After a **Reject** by mistake, the employee asks again. Leave approved by mistake is
[cancelled](#time-leave-cancel) by HR.

When more requests wait for you, the next one opens in the same window. Read the name and the kind of request before
you press again, or press **Close**.

> **Tip:** A sick note or a maternity certificate can be opened only by people who can open Leave, and by
> whoever has to decide.

[Watch: answering a leave request](video:emp3-time-and-conduct@03:05)

[Watch: approving leave on a phone](video:emp3-time-and-conduct@04:08)

### Record Leave for Somebody {#time-leave-new needs="MOD-15 create"}

For a colleague who asked by phone, or was sent on a mission.

1. Press **New Request**. ![Recording leave for a colleague](shot:time-leave-new)
2. Pick the **Employee**.
3. In **Request**, pick **Leave** or **Mission**.
4. For leave, pick the **Leave Type**. Some types need a document, such as a medical certificate.
5. Give **From** and **To**. Tick **First day is a half day** or **Last day is a half day** if it is so.
6. Press **Submit Request**.

It is approved like any other request, but never by the person who recorded it: when that is their manager, it goes
straight to the CEO. The employee is not told until the answer. To take back a request you recorded by mistake, ask
the person who answers to reject it, or the employee to withdraw it in My HR.

[Watch: recording leave for a colleague](video:emp3-time-and-conduct@03:29)

### See How Many Days of Leave Somebody Has Left {#time-leave-left needs="MOD-15 create"}

For example when somebody leaves, and the leave not taken must be paid.

1. In [Leave](/hr/leave), press **New Request**. You will not send it.
2. Pick the **Employee**, and the **Leave Type**, **Annual leave**.
3. In **From** and **To**, give the same day: their last day, or today. Praxis writes, for example, *17 days available
   for 2026: 18 earned, 1 taken*.
4. Close the window without pressing **Submit Request**. Nothing is recorded, and nobody is told.

A request that waits for an answer shows the same number, under **Leave Balance**. The employee sees their own days in
[My HR](#ws-my-hr).

### End Leave Early or Cancel It {#time-leave-cancel needs="MOD-15 edit"}

1. Press **Approved** above the list, then press the leave to open it.
2. If it began before today and is not over, press **End Early**. For any other, press **Cancel Leave**, or
   **Cancel Mission** for a mission. ![Somebody comes back before the end](shot:time-leave-cancel)
3. Say why. The employee is told.
4. Press the same button again to confirm.

Leave that has begun keeps the days already taken, and gives back the rest, today included. If it was
never taken at all, tick **This leave was never taken: give every day back**. For leave that is already over, this
box must be ticked.

It cannot be undone: if the leave was right after all, [record it again](#time-leave-new).

[Watch: somebody back sooner](video:emp3-time-and-conduct@03:42)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Approving this would overdraw the balance, so it will be refused. | They do not have enough days. Praxis accepts the request and the manager's yes: only the last yes is refused | Reject it, or agree on fewer days or unpaid leave |
| Not enough annual leave: *days* available, *days* requested | The same, at the moment of approving | As above. You can also give them [their own allowance](#time-leave-allowance) |
| Annual leave can be taken from *date*, one year after starting on *date*. | They have less than a year of service | Use another type of leave, or wait for that date |
| This overlaps leave already booked for that person | They have a request on some of these days | Cancel the other one first |
| That span contains no working days | The dates fall on a weekend or a holiday | Check the dates |
| This request is waiting on someone else. | It is not your turn | Wait, or remind the person named |
| You are in TEST. Attendance always shows LIVE, so leave approved here does not appear there. | You are trying things out in TEST | Nothing. Use LIVE for real leave |

#### Related

- [Leave Settings](#time-leave-settings): the kinds of leave, and personal allowances
- [Leave in My HR](#ws-my-hr-leave): how an employee asks
- [Approval Chains](#ctl-chains): who is asked, and in what order

## Leave Settings {#time-leave-settings screen=/hr/leave/settings}

The kinds of leave your company gives, and the people who have more or less than the others.

![The kinds of leave and personal allowances](shot:time-leave-settings)

A new company starts with these:

| Kind | Days | Paid |
|---|---|---|
| **Annual leave** | 1.5 a month | Yes |
| **Compassionate leave** | 5 a year | Yes |
| **Family events leave** | 10 a year | Yes |
| **Maternity leave** | 98 calendar days | Yes |
| **Maternity extension (illness)** | 42 calendar days | Yes |
| **Paternity leave** | 3 a year | Yes |
| **Sick leave** | 30 a year | Yes |
| **Workers' education leave** | 18 a year | No |
| **Unpaid leave** | No set number | No |

[Watch: the kinds of leave](video:emp3-time-and-conduct@03:48)

### Change a Kind of Leave {#time-leave-type needs="MOD-15 edit"}

1. On [Leave](/hr/leave), press the settings button beside **New Request**.
2. On the kind of leave, press **Edit**.
3. Change what you need:

   | Field | What it does |
   |---|---|
   | **Days a Month**, **Days a Year** | What everybody gets. For annual leave it applies from the next month: months already earned keep their rate. For the others, this year's balances change at once |
   | **Carry-over Days** | How many unused days move into January. `0` means what is left on 31 December is lost |
   | **Paid** | Untick it, and payroll takes these days off the pay |
   | **Document Required** | Nobody can ask for this leave without attaching one |

4. Press **Save**. Nobody is told. Changed by mistake? Change it again.

A kind of leave cannot be added or taken away here. Maternity leave is offered to women and paternity leave to men,
from what their record says.

### Give One Person Their Own Allowance {#time-leave-allowance needs="MOD-15 edit"}

To give somebody more days off than the others: for long service, or for what was promised when they were hired.

1. Beside **Personal Allowances**, press **Add Allowance**.
2. Pick the **Employee** and the **Leave Type**.
3. Give all the days they get, not only the extra ones: when everybody has `1.5` a month and this person gets one more,
   type `2.5`. Then give the date it counts **From**. A past date adds the missing days for the months of
   this year since then.
4. Say why in **Reason**, then press **Save**. Their balance changes at once.

**Change** corrects it. **Remove** puts the person back on what everybody gets. Praxis does not tell the person.

[Watch: one person's own allowance](video:emp3-time-and-conduct@04:02)

#### Related

- [Leave](#time-leave): the requests themselves
- [Working hours](#people-edit): the days that count as working days for one person

## Discipline {#time-discipline screen=/hr/discipline}

A case starts with a **query**: a question put to an employee in writing, with a date to answer by. You
read the answer, then close it, or follow it with a **sanction**. Everything stays on the person's file.

![Open cases, and what each is waiting for](shot:time-discipline)

**Open Cases** counts them all. The four totals beside it, one for each stage that waits for somebody, show
only those when you press them. Below, **Open**, **Closed** and **All** choose the list.

Press a case to open it: the query, the answer, the sanction, and where the case stands. Everything is
done there: one main button, which is the next step for you, and the three dots for the rest. **Open the Person's
File** goes to their record.

| Stage | What it is waiting for |
|---|---|
| **To Decide** | You. The employee has answered, or Praxis has prepared a warning |
| **Overdue** | You. The date has passed with no answer, so you can decide without it |
| **Awaiting Approval** | Somebody who can approve a suspension or a dismissal |
| **Awaiting Answer** | The employee |
| **Sanctioned** | Nothing. A sanction is in force |
| **Lifted**, **Closed**, **Declined** | Nothing. The case is over. **Declined** means that the sanction was rejected |

Who can see a case: HR, the CEO, Super Admin and Management, in a new company. The employee sees in My HR the queries
sent to them and their sanctions, even those lifted or over. They never see a sanction that waits for approval, was rejected, or was
only prepared by Praxis. Their manager sees nothing and is not told.

| When you | Is the employee told? | Can it be undone? |
|---|---|---|
| Send a query | Yes, at once, by the bell and on their phone | No. You can only close it |
| Receive their answer | Those who can open Discipline are told | They answer once |
| Close a case with no sanction | No. Tell them yourself | No |
| Record a warning, a reprimand or a demotion | Yes, at once | It cannot be changed, only lifted |
| Record a suspension or a dismissal | Yes: at once if you may approve it, and if not, once it is approved | It cannot be changed, only lifted |
| Reject a sanction | No. Whoever recorded it is told | Record another one |
| Lift a sanction | Yes | No |
| Drop a warning Praxis prepared | No | No |

### Raise a Query {#time-query-new needs="MOD-71 create"}

1. Open [People & HR · Discipline](/hr/discipline) and press **New Query**. ![A new query](shot:time-query-new)
2. Pick the **Employee**.
3. Give a **Subject** they will recognise, `Truck left unlocked at the depot`.
4. In **Details**, say what happened, when and where, and what you want explained. Keep to the facts:
   this is what they will read.
5. Pick the **Severity**: **Info**, **Warning** or **Serious**. It says how serious the question is, and the employee
   sees it. **Warning** here is not a sanction: nothing goes on their file yet.
6. Check **Answer By**. It gives them two days or a little more, and always falls on one of their working
   days.
7. Press **Send Query**.

They are told at once, by the bell and on their phone. They find it in My HR, under **Waiting on You** and in
[Discipline](#ws-my-hr-discipline), and answer there. Somebody with no login is not told by Praxis: give them the
question on paper, and [write down their answer](#time-query-answer).

Who acts next: the employee, until the date. When they answer, you are told and the case moves to **To Decide**.
With no answer it moves to **Overdue**, and nobody is told: look at the page each week. You can then
[close the case](#time-query-close) or [record a sanction](#time-sanction).

A query that has been sent cannot be changed. Sent by mistake? [Close it](#time-query-close).

[Watch: asking a question in writing](video:emp3-time-and-conduct@04:24)

### Write Down an Answer Given on Paper {#time-query-answer needs="MOD-71 edit"}

1. Open the case, press the three dots, then **Record Their Answer**.
2. Copy what they said in **What They Said**, and the day they said it in **Answered On**.
3. Press **Save Answer**. Their file says it was written down by you. It cannot be changed afterwards: read it again
   first.

### Close a Case With No Sanction {#time-query-close needs="MOD-71 edit"}

1. Open the case and read the answer. ![A query and its answer](shot:time-case)
2. Press the three dots, then **Close Without Sanction**.
3. If the day had cost them something, the box that waives the deduction is already ticked. Untick it to keep the
   deduction.
4. Add a **Note** if you want to. HR reads it on the case, the employee does not. Then press **Close Query**.

The case reads **Closed**, and this cannot be undone. Praxis does not tell the employee: tell them yourself.

[Watch: reading the answer and deciding](video:emp3-time-and-conduct@04:55)

### Record a Sanction {#time-sanction needs="MOD-71 create"}

1. Open the case and press **Sanction**. With no query before it, press **Record Sanction** at the top of
   the page. ![Recording a sanction](shot:time-sanction)
2. Pick the sanction:

   | Sanction | What it does |
   |---|---|
   | **Warning**, **Reprimand**, **Demotion** | Goes on their file. It changes nothing else: a new job title or a new pay is changed on their record |
   | **Suspension** | They are away from **From** to **Until**, that day included. Attendance reads **Suspended**, and it ends by itself. Their pay is not cut: for that, [suspend them on their record](#people-suspend) |
   | **Dismissal** | Goes on their file, then [End Employment](#people-end) opens for the last day, the login and the contract. Until they have left, **End Employment** is the main button of the case |

3. Give the **Reason**. The employee reads it.
4. If they can still answer the query, it is fairer to wait. If you cannot, say **Why This Cannot Wait**. It is kept on
   the file. Once you record the sanction, the query closes and they can no longer answer it.
5. Press **Record Sanction**. The employee is told in My HR. Somebody with no login is not told by Praxis: give it to
   them on paper.

A sanction cannot be changed once it is recorded. If it is wrong, [lift it](#time-sanction-lift) and record another.

### Approve a Suspension or a Dismissal {#time-sanction-approve needs="MOD-71 approve"}

These two need somebody with the right to approve. In a new company that is the CEO and Human Resources,
so what they record takes effect at once. For anybody else the button reads **Send for Approval**, and
nothing happens to the employee until the answer.

1. In **Awaiting Approval**, open the case. ![A suspension waiting for approval](shot:time-sanction-approve)
2. Press **Approve** and confirm. It takes effect from its first day, and the employee is told. Until that
   day the sanction reads **Upcoming**.
3. To refuse, press **Reject** and say why. Whoever recorded it is told, and the employee never knew. The query
   opens again, so that another decision can be taken. A sanction with no query before it reads **Declined**.

Whoever may approve sanctions is told when one waits, by the bell and by email.

[Watch: approving a suspension](video:emp3-time-and-conduct@05:46)

### Lift a Sanction {#time-sanction-lift needs="MOD-71 edit"}

1. Open the case, press the three dots, then **Lift Sanction**.
2. Confirm. It ends today, stays on their file as lifted, and the employee is told.

It cannot be put back in force. Lifting a dismissal does not bring the person back: that is [Bring Back
Someone Who Left](#people-return).

### The Lateness Queries Praxis Sends {#time-lateness}

Every Monday, Praxis looks at the week that has just ended. Anybody late on 3 days or more, or by
more than 4 hours in all, receives one query, by notification and by email. It holds every date, the
time they were due and the time they came. They read it in Praxis: the email only says that a query is
waiting and until when. They have three days to answer.

- It never takes money. It only asks.
- Days you waived or changed are not counted.
- The person at the top of the company never receives one. For somebody else whose work does not fit
  fixed hours, you can [turn it off](#people-lateness).

### Decide on a Warning Praxis Prepared {#time-prepared needs="MOD-71 create"}

After three of these queries in three months, Praxis prepares a formal warning. An unanswered query
counts. The employee knows nothing of it: it is for HR to issue it, change it or drop it.

1. In **To Decide**, open the case marked **prepared**. The three queries are there, with their answers.
   ![A warning prepared from three queries](shot:time-prepared)
2. Look at the date of the last query. If the employee can still answer it, wait until then. To go on before, say
   **Why This Cannot Wait**, and correct the words: they may already say that no answer was given.
   Press **Review and Issue**. Change the words, or choose another sanction.
3. Press **Issue Sanction**. The queries behind it close with it.
4. If the answers convince you, press the three dots, then **Drop Warning**, and say why. Nothing goes on their file, and the
   count starts again from zero.

[Watch: a warning Praxis prepared](video:emp3-time-and-conduct@05:23)

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| The employee can still answer until *date*. After that you can decide without an answer. | The date to answer by has not come | Wait, or say **Why This Cannot Wait** |
| The employee has not answered. The sanction records that no answer came. | The date has passed with no answer | Go on. Their silence is written on the sanction |
| This takes effect once the CEO approves it. | You can propose it, not approve it. Anybody who may approve sanctions can answer, not only the CEO | Press **Send for Approval** |
| This query already has an answer. | They answered while you were writing | Read their answer |
| A sanction already follows this query | Somebody decided before you | Open the case again |
| This warning has already been issued or dropped. | A colleague has dealt with it | Nothing |

#### Related

- [A person's record](#people-record): their queries and sanctions, on their **Sanctions** tab
- [Discipline in My HR](#ws-my-hr-discipline): what the employee sees and answers
- [House Rules](#time-rules): what a late day costs

```shot time-attendance
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - wait: 1500
crop: viewport
marks:
  1: button "Approve" | Let this clock-in count
  2: textbox "dd/mm/yyyy" | Look at another day
  3: button "History" | A week, a month or a year
  4: switch "Charge for Lateness and Absence" | Whether a late day costs anything
```

```shot time-clock-rules
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - wait: 1500
  - scroll: combobox "Clock-In Away From Every Worksite"
crop: viewport
marks:
  1: text "Clock-In Away From Every Worksite" | Far from every worksite: count it, flag it or hold it
  2: text "Clock-In From a New Device" | From a device nobody has approved: count it, flag it or hold it
```

```shot time-shift
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - fill: textbox "dd/mm/yyyy" = 30/11/2026
  - press: Tab
  - wait: 1500
  - click: tr:has-text("Carine Fokou") button:has-text("Reopen")
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Save the Time" | The shift ends at the time you gave
```

```shot time-worksite
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - click: button "New Worksite"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: searchbox "Search for the worksite address" | Find it by its address
  2: button "Use My Current Location" | You are standing there
```

```shot time-history
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - click: button "History"
  - click: button "This Quarter"
  - wait: 1500
crop: viewport
marks:
  1: button "This Quarter" | The period
  2: button "Compare" | Everybody side by side
  3: button "Download Excel" | The same days in a workbook
  4: button "More Actions" | Only charged days, or run a day again
```

```shot time-day-change
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - click: button "History"
  - click: button "This Quarter"
  - wait: 1500
  - click: tr:has-text("Serge Ndzana") button:has-text("Change")
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: combobox "Change To" | What the day really was
  2: button "Save Change" | The day is worked out again
```

```shot time-charge
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - click: switch "Charge for Lateness and Absence"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Start Charging" | From now on
  2: button "Not Yet" | Leave it off
```

```shot time-bonus
open: /hr/attendance
as: clarisse
env: live
device: desktop
do:
  - click: switch "Attendance Bonus"
  - wait: dialog
  - fill: css=[role="dialog"] input[type="number"] >> nth=0 = 95
  - fill: css=[role="dialog"] input[type="number"] >> nth=1 = 90
  - fill: textbox "Amount for Each Person (XAF)" = 20000
  - wait: 800
crop: modal
marks:
  1: css=[role="dialog"] input[type="number"] >> nth=0 | They must come this often
  2: css=[role="dialog"] input[type="number"] >> nth=1 | And be on time this often
  3: textbox "Amount for Each Person (XAF)" | The same for everybody
```

```shot time-rules
open: /hr/training?view=rules
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
crop: viewport
marks:
  1: button "New Rule" | Write another
  2: button "Edit" | Change what it does
  3: button "Turn On" | Put it in force
```

```shot time-rule-edit
open: /hr/training?view=rules
as: clarisse
env: test
device: desktop
do:
  - click: button "Edit" 2
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: combobox "What It Does" | Ask, or take a share of the day
  2: button "Add Tier" | Another step of the scale
  3: button "Save Rule" | Save. A rule that is off stays off
```

```shot time-leave
open: /hr/leave
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
crop: viewport
marks:
  1: button "New Request" | Record leave for somebody
  2: button "Leave Settings" | The kinds of leave
  3: css=button[aria-label^="All Requests"] | The decided ones too
  4: text "Arlette Nkoulou" | Press a request to open it
```

```shot time-leave-decide
open: /hr/leave
as: patrick
env: test
device: desktop
do:
  - click: text "Arlette Nkoulou"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Approve" | The days come off the balance
  2: button "Reject" | Say why, and the employee reads it
```

```shot time-leave-new
open: /hr/leave
as: clarisse
env: test
device: desktop
do:
  - click: button "New Request"
  - wait: dialog
  - fill: textbox "From" = 14/12/2026
  - fill: textbox "To" = 16/12/2026
  - fill: textbox "Reason" = Asked by phone
  - wait: 800
crop: modal
marks:
  1: combobox "Request" | Leave, or a mission
  2: combobox "Leave Type" | Which kind of leave
```

```shot time-leave-cancel
open: /hr/leave
as: clarisse
env: test
device: desktop
do:
  - click: css=button[aria-label^="Approved"]
  - wait: 1200
  - click: text "Lydie Abena"
  - wait: dialog
  - wait: 800
  - click: button "End Early"
  - wait: 800
crop: modal
marks:
  1: button "End Early" | The days left go back
```

```shot time-leave-settings
open: /hr/leave/settings
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
crop: viewport
marks:
  1: button "Edit" | Change what everybody gets
  2: button "Add Allowance" | More or fewer days for one person
```

```shot time-discipline
open: /hr/discipline
as: clarisse
env: test
device: desktop
do:
  - wait: 1200
crop: viewport
marks:
  1: button "New Query" | Ask an employee to explain
  2: button "Record Sanction" | With no query before it
  3: css=button[aria-label^="To Decide"] | Only what waits for you
```

```shot time-query-new
open: /hr/discipline
as: clarisse
env: test
device: desktop
do:
  - click: button "New Query"
  - wait: dialog
  - wait: 800
crop: modal
marks:
  1: button "Send Query" | The employee is told at once
```

```shot time-case
open: /hr/discipline
as: clarisse
env: test
device: desktop
do:
  - click: text "Truck left unlocked at the depot"
  - wait: 1500
crop: viewport
marks:
  1: button "Sanction" | Follow it with a sanction
  2: button "Case actions" | Close it without one, and everything else
```

```shot time-sanction
open: /hr/discipline
as: clarisse
env: test
device: desktop
do:
  - click: button "Record Sanction"
  - wait: dialog
  - select: combobox "Sanction" = Suspension
  - fill: textbox "Reason" = Drove a loaded truck without the seat belt, twice in a week.
  - wait: 800
crop: modal
marks:
  1: combobox "Sanction" | Which one
  2: button "Record Sanction" | It goes on their file
```

```shot time-sanction-approve
open: /hr/discipline
as: patrick
env: test
device: desktop
do:
  - click: text "Francis Ekwalla"
  - wait: 1500
crop: viewport
marks:
  1: button "Reject" | The query opens again
  2: button "Approve" | It takes effect
```

```shot time-prepared
open: /hr/discipline
as: clarisse
env: test
device: desktop
do:
  - click: text "Formal warning for repeated lateness."
  - wait: 1500
crop: viewport
marks:
  1: button "Review and Issue" | Change it, then send it
  2: button "Case actions" | Drop it: nothing goes on their file
```
