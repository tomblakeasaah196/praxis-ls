---
title: Operations · Milestones
area: operations
summary: The stages of a file: what is done, what is next, the date promised to the client, the empty container, and who the time was lost to.
covers: client/src/features/operations/milestone-chain.tsx, client/src/features/operations/service-stages.tsx, client/src/features/operations/milestone-results.tsx, client/src/features/masterdata/milestone-policy-form.tsx, src/modules/operations/milestone
---

A file moves from its opening to its delivery through a short list of stages: documents checked, vessel
arrived, duties paid, delivered. **Milestones** is where you say what is done, promise the client a date, and
see what is late. The person in charge of a file uses it every day.

Every file gets its stages from its service, and they are then its own: you can move them, change them, add
one or take one off without touching any other file.

## The Stages of a File {#ms-file screen=/operations/milestones}

Open [Operations · Milestones](/operations/milestones) and choose the file in **Operations File**. The same
list is on the file itself, in its **Milestones** tab.

![The stages of one file](shot:ms-file)

At the top are the delivery date, with **Promised** or **Estimated** beside it, and how many stages are
complete. Under them, each stage has one line:

| Part | What it shows |
|---|---|
| The circle | A tick when the stage is done, filled in when it is in progress, red when it is blocked, empty when it is still to do |
| The name | What the stage is called. **Internal** beside it means the client does not see it |
| The percentage | Its share of the time. All the shares together make 100 % |
| The date | One date and one word: Done, Estimated, Promised, or Late with the number of days |
| **Start** or **Complete** | The next step of the stage |
| **Note** | What you want to say about it |
| The three dots | Everything else: move it, change it, take it off |
| The lines under it | The note, the document it was completed with, and what the client asked about it |

Press the document to read it. Tick **Show to the client** beside it, and the client finds it on their portal.

An **Estimated** date is worked out by the app from the usual time of the service. It is there to help you
plan, and nobody has promised it. It becomes **Promised** once you enter the delivery date.

Only a stage that has passed its own day is red. The stages waiting behind it stay quiet, and one line at the
top says which stage is late and by how much.

### Start and Complete a Stage {#ms-complete needs="MOD-31 edit"}

1. Press **Complete** on the stage that is finished.
2. When the stage asks for a document that is not on the file yet, the window asks for it. Choose **Add It** to
   send it now, **Already on the File** to pick one, or **It Is Missing** and say why. ![Completing a stage](shot:ms-complete)
3. **Show to the client** is ticked at the start: the client then reads the document on their portal. Untick it to
   keep the document for your team.
4. Leave the next stage ticked to start it at the same time, or untick it.
5. Press **Complete**, or **Complete Without It** when the document is missing. The dates of the stages that
   follow are worked out again at once.

A document is saved on the file as soon as you choose it. A stage with nothing to ask is completed at the first
press, with no window.

Complete a stage the day it happens. A stage completed late is counted late, and its time is charged to
whoever owns it.

> **Tip:** A document that arrives after the stage was completed is not lost: press **Add the Document** on
> the stage and choose it. It works on a closed file too.

### Promise or Change the Delivery Date {#ms-date needs="MOD-31 edit"}

1. Press **Change Date**, beside the delivery date.
2. Choose the date in **New Delivery Date**, or **Delivery Date** the first time.
3. When a date was already promised, say why it moves. Only your team reads the reason.
4. To write to the client at the same time, tick **Tell the client**, check the message, then press **Save and
   Send** or **Change Date And Send**. Otherwise press **Save Date** or **Change Date**. You see this tick only if you may write emails here. ![Changing the delivery date](shot:ms-date)

Every date that is still to come follows the new one, before and after the delivery. When the time is short,
each stage gets less of it, in proportion to its share, so a delivery promised in 48 hours has a plan that fits
in 48 hours. Nothing is late until a stage really passes its day.

**History** keeps every date the client was given, and **First promised** the very first one.

To plan the stages again without changing the promise, press the three dots at the top of the list, **All the
Stages**, then **Work Out the Dates Again**.

> **Note:** Until you enter the delivery date, the client reads "Date to be confirmed" on their portal and on
> the tracking page. The dates the app works out for the other stages stay with your team, unless your
> administrator ticked **Show the client our estimated dates too** in **Scheduling Policy**.

### Write a Note on a Stage {#ms-note needs="MOD-31 edit"}

1. Press **Note** on the stage.
2. Write what the next person needs to know.
3. To let the client read it on their portal, tick **Show to the client**. Leave it unticked for a note that
   stays with your team.
4. Press **Save Note**. A note the client can read is marked **The client sees this**.

A stage has one note. Writing again replaces it, and an empty note removes it. A stage marked **Internal**
offers no tick, since the client does not see the stage.

### Move, Change or Add a Stage {#ms-stages needs="MOD-31 edit"}

1. Press the three dots on a stage.
2. Choose what you need:

   | Choice | What it does |
   |---|---|
   | **Move Up** and **Move Down** | Changes its place in the list |
   | **Edit Name and Share** | Changes its names, who owns it, its share of the time, and whether the client sees it |
   | **Add a Stage Before** and **Add a Stage After** | Adds one the service did not foresee |
   | **Public Details** | What the public tracking page says about the stage: a **Location** and a **Stage Reference** |

3. In the window, type the names and the **Share of the Time (%)**, then press **Save Changes** or **Add
   Stage**. ![Adding a stage](shot:ms-add)

Only this file changes. The other stages give up the share in proportion, so the total stays 100 %, and the
dates are worked out again. A stage that is done no longer changes.

### Take a Stage Off a File {#ms-take-off needs="MOD-31 edit"}

1. Press the three dots on the stage, then **Take Off This File**.
2. Say why the file does not need it, then press **Take It Off**.

The stage leaves the list for your team and for the client, and the others share its time. Under the list, one
line says what was taken off, by whom and why. **Put Back** returns it to its place, with the share it had.

The stage that carries the date promised to the client stays on the file, and so does a stage that is done.

### Reopen a Stage Completed by Mistake {#ms-reopen needs="MOD-31 edit"}

1. Press the three dots on the stage, then **Reopen**.
2. Say why, then press **Reopen**.

Its completion date is removed and the stages after it are planned again. The reason stays on the file.

### Follow an Empty Container {#ms-empty needs="MOD-31 edit"}

A shipping line lends its container for a number of days, and charges for each day after that. The number is
agreed file by file, so you type it on the file.

1. On the stage where the empty container comes back, press **Add the Days**. Later, press the three dots and
   **Days of the Shipping Line** to change them.
2. Type the **Days Agreed with the Shipping Line**.
3. Check the **Day It Left the Port**. It comes from the file's containers, or from the day the stage of the
   terminal exit was completed. Type it when the file does not say it.
4. Press **Save Days**. The stage now shows the last free day. ![The days agreed with the shipping line](shot:ms-empty)

The person in charge of the file is told 2 days before the last free day, the day before, and on the day
itself, by the bell and by email. Your administrator can choose other days in **Scheduling Policy**. The stage turns red only when that day has passed and the container is not
back.

With no days typed, the container is expected the day after a delivery in the country. After a delivery
abroad, the stage reads **No date yet** and is never late.

### Answer a Client's Question {#ms-questions needs="MOD-31 edit"}

**Client Queries**, beside the stages, holds what a client asked about this file. **Waiting on Us** marks a question
nobody has answered.

1. Press the question. The window shows everything that was said.
2. Write your answer, then press **Send Reply**.

What comes next depends on the question:

- About one stage, asked from the portal. The window carries the name of the stage, and your reply goes back
  to the client's portal. The stage itself also shows how many questions it has: press the number to read them and
  to answer in the same place, with **Send**.
- About the file: tick **Internal note, not shown to the client** and press **Add Note** to write for your team
  only. Press **Mark Resolved** when it is settled.

For a question that came by phone or by email, press **Log a Query**, fill in the **Subject**, who asked and the
details, then press **Log Query**. The next person to open the file sees the question and its answer.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| No milestone chain yet | The file has no service, or its service has no stages | Give the service its stages ([The Stages of a Service](#ms-services)), then press **Give the Milestones** on its page in [Service Types](#mds-st-chain) |
| The promised date has passed | The delivery is not done and its day is over | Finish the work, or give the client a new date with **Change Date** |
| Say why, in at least 10 characters. | A stage was completed without its document, and the reason is too short | Write a full reason |
| This milestone completes itself when the file is completed. | Nobody completes that stage by hand | Complete the file |
| At most 97 %. | The share is too large: every other stage keeps at least 1 %. The number depends on the file | Type a smaller one |
| This stage carries the date promised to the client, so it stays on the file. | The delivery stage cannot be taken off | Take another one off |
| This stage is done, so it no longer changes. Reopen it first if it was completed by mistake. | You tried to change a finished stage | Reopen it if it was a mistake |
| That is already the promised delivery date. | The new date is the same as the one promised | Choose another date |
| The delivery date cannot be before the file was opened. | The date is too early | Choose a later one |
| This file is closed, so its delivery date can no longer be changed. | The file is completed or cancelled | Nothing: a closed file keeps its dates |

#### Related

- [On Time or Late](#ms-results)
- [The Stages of a Service](#ms-services)
- [Service Types](#mds-service-types)

## On Time or Late {#ms-results screen=/operations/milestones}

The **Every File** tab answers three questions about all your files: did we keep our promises, how long does
each stage really take, and who did we lose time to. There is nothing to enter. It fills as stages are completed
and files are delivered, and says **Nothing to compare yet** until then.

![Promised and delivered, over every file](shot:ms-results)

Choose how far back to look in **Period**.

| Part | What it shows |
|---|---|
| **On Time** | The part of the promises that were kept |
| **Average Delay** | How many days late the late files were |
| **Promises Moved** | How many files had their date changed after it was given |
| **Promised and Delivered** | One line for each file: the date promised, the day it was delivered, and the result. When the date moved, the first one is under it |
| **Time Each Stage Takes** | For one service, the working time each stage takes on average, beside the time its share gives it |
| **Delay Attribution** | The stages that finished late, added up by who owns them. **Ours** is your own team, **Third Party** is everybody else |

A file past its date is late even before it is delivered, and comes first in the list. **No Date Promised**
means nobody gave the client a date: the file is neither on time nor late.

> **Tip:** When a stage often takes longer than planned, give it a larger share in the service
> ([The Stages of a Service](#ms-services)). The next files are planned with it.

#### Related

- [The Stages of a File](#ms-file)
- [The Stages of a Service](#ms-services)

## The Stages of a Service {#ms-services screen=/operations/milestones}

The **Every Service** tab holds the list a new file starts with, service by service. Your workspace came with a
list for each service, and it is yours to change.

![The stages of one service](shot:ms-services)

Choose the service in **Service Type**. Each stage shows its share of the time, about how many days that makes,
and who owns it. The line under it says what is special about it: the date promised to the client, the document
expected, what completes it by itself.

A change is saved at once and the next file starts with it. Files already open keep their own stages: you
change those on the file. Two corrections reach the open files too: a name, and **Must be done before the goods
leave**.

> **Important:** Services are changed in LIVE only. TEST shows the same list and cannot change it.

### Change the Stages of a Service {#ms-services-change needs="MOD-31 create"}

1. Press **Edit** on a stage to change its names, its owner or its share. Press the three dots for **Move Up**,
   **Move Down**, **Add a Stage Before**, **Add a Stage After** and **Take Off This Service**.
2. Type the **Share of the Time (%)**. The other stages adapt, so the total stays 100 %.
3. Open **More Rules** only when you need them:

   | Rule | What it does |
   |---|---|
   | **Required Document** | The stage is completed with this document, or with a reason why there is none |
   | **Completed Automatically When** | What completes the stage by itself |
   | **Carries the date promised to the client** | Usually the delivery. Tick it on another stage to move it there |
   | **Count the days to the delivery from this stage** | The average time from arrival to delivery on the dashboard starts on the day this stage is done. No date of a file changes |
   | **Must be done before the goods leave** | A delivery note is refused until this stage is done. Only the CEO can let one through, and says why |
   | **Optional: a file can be completed without it** | The file can be closed while this stage is still open |

4. Press **Save Changes** or **Add Stage**. ![Changing a stage of a service](shot:ms-services-edit)

A service with no stages offers **Add a Stage** and **Copy another service…**. To undo everything, press the
three dots at the top, then **Go Back to the Original Stages**.

Some services are done in several parts, such as receiving goods and sending them out. Their stages are listed
part by part, and **More Rules** then asks for the **Part of the Work** too.

### Name Who a Stage Waits For {#ms-owners needs="MOD-31 create"}

Each stage says who owns it: your own team, the shipping line, customs, the client. That is who a delay is counted
against in **Delay Attribution**.

1. Press **Milestone Owners**, at the top of the page.
2. Under **Add an Owner**, type the **Name (English)**, the **Name (French)** and the **Code**. The code cannot be
   changed later.
3. Tick **This is one of our own desks** only for your own people.
4. Press **Add Owner**. It is in the list the next time you edit a stage.

To stop using an owner, press **Turn Off**. The stages that have it already keep it.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| Saved. New files start with it. | The change is in place | Nothing |
| Saved, and the name is corrected on 4 open files. | The corrected name is on the files already open too | Nothing |
| Somebody else changed these stages a moment ago. Look at them again, then make your change. | A colleague saved while your list was open | The list is now up to date: make your change again |
| A service keeps at least one stage. | You tried to take off the last one | Add another stage first |
| Service types are the same in Live and Test, and are changed in Live. Switch to Live to make changes. | You are in TEST | Switch to LIVE ([LIVE and TEST](#gs-live-test)) |

#### Related

- [Service Types](#mds-service-types)
- [The Stages of a File](#ms-file)

```shot ms-file
open: /operations/milestones
as: brice
do:
  - fill: role=combobox[name="Operations File"] = SBX-2026-0011
  - click: css=[role="option"]:has-text("SBX-2026-0011")
  - wait: button "Note"
marks:
  1: button "Change Date" | The date promised to the client
  2: button "Complete" | Finishes the stage and starts the next one
  3: button "Note" | For your team, or for the client when you tick it
```

```shot ms-complete
open: /operations/milestones
as: brice
do:
  - fill: role=combobox[name="Operations File"] = SBX-2026-0011
  - click: css=[role="option"]:has-text("SBX-2026-0011")
  - click: button "Complete"
  - wait: dialog
crop: modal
marks:
  1: css=[role="dialog"] button:has-text("Complete") | Finishes the stage
```

```shot ms-date
open: /operations/milestones
as: nadege
do:
  - fill: role=combobox[name="Operations File"] = SBX-2026-0011
  - click: css=[role="option"]:has-text("SBX-2026-0011")
  - click: button "Change Date"
  - wait: dialog
crop: modal
marks:
  1: label "Tell the client" | Writes the email to the client for you
```

```shot ms-add
open: /operations/milestones
as: brice
do:
  - fill: role=combobox[name="Operations File"] = SBX-2026-0011
  - click: css=[role="option"]:has-text("SBX-2026-0011")
  - click: css=button[aria-label^="More for"] >> nth=2
  - click: role=menuitem[name="Add a Stage After"]
  - wait: dialog
crop: modal
marks:
  1: role=textbox[name="Name (English)"] | What the stage is called
  2: label "Share of the Time (%)" | The other stages give it up, so the total stays 100 %
  3: label "Show this stage to the client" | Untick it for a stage of your own
```

```shot ms-empty
open: /operations/milestones
as: brice
do:
  - fill: role=combobox[name="Operations File"] = SBX-2026-0011
  - click: css=[role="option"]:has-text("SBX-2026-0011")
  - click: button "Add the Days"
  - wait: dialog
crop: modal
marks:
  1: label "Days Agreed with the Shipping Line" | The number agreed for this file
  2: label "Day It Left the Port" | The count starts on this day
```

```shot ms-results
open: /operations/milestones
as: nadege
do:
  - click: role=tab[name="Every File"]
  - wait: text=Promised and Delivered
marks:
  1: label "Period" | How far back to look
```

```shot ms-services
open: /operations/milestones
as: nadege
env: live
do:
  - click: role=tab[name="Every Service"]
  - wait: button "Milestone Owners"
marks:
  1: label "Service Type" | The service whose stages you see
```

```shot ms-services-edit
open: /operations/milestones
as: nadege
env: live
do:
  - click: role=tab[name="Every Service"]
  - click: css=button[aria-label^="Edit "] >> nth=1
  - wait: dialog
  - click: text=More Rules
crop: modal
marks:
  1: label "Share of the Time (%)" | The other stages adapt
  2: text=More Rules | What few stages need
```
