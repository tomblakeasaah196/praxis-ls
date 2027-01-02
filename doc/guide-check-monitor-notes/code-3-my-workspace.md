# my-workspace.md, lines 1 to 1298, against the code

Read only: nothing in the repository was changed, nothing was run. Every finding comes from reading the code, not from the screen.
"FR: same (line n)" = the French chapter `doc/manual/my-workspace.fr.md` says the same thing. Short paths:
`W/` = `client/src/features/workspace/`, `S/` = `src/modules/dashboard/workspace/`, `DICT` = `client/src/lib/i18n-dict.ts`.
"Nobody explains" has text ready to paste. IDs (W = wrong, M = missing, N = nobody explains, S = screen) are only for counting.

---

## 0. The first-timer points, settled

| Point | The truth | Where |
|---|---|---|
| "Only late" filter in Tasks | There is none. Two ways: press **Overdue** in Analytics (Tasks opens in List with **Showing** *Overdue* and **Clear**), or **List** with **Sort** on **Soonest Due First**, late ones first. A late card on the board says **Overdue**; a row of the list does NOT mark it. | W/tasks/task-list.tsx:129, 383, 590-607; W/tasks/task-board.tsx:794 |
| "blocked by an unresolved dependency" | The screen prints the short words, not the sentence in the article. See W8 to W10. | client/src/lib/use-resource.ts:184-193 |
| Who sees Take It | Only a person the task was sent to by name, who has the edit right, while it is open and nobody has it. A manager looking under Everyone does not see it. | W/tasks/task-panel.tsx:264, 309 |
| Chat message to the colleague | LIVE: yes, one direct message from you, plus one notification. TEST: the notification only. | S/task-notice.service.js:35, 237, 260 |
| Cash to Account For without Upload | The role cannot open Costing · Reconciliation. **Upload** and **Open Sheets** are then not drawn; line and amount stay. | W/today.tsx:481-534 |
| Past due date | Accepted without a word. The task is **Overdue** at once. A "before" reminder whose moment is gone never rings. A reminder at a picked moment already past rings within a minute. | S/tasks.repo.js:1434-1475; S/tasks.service.js:369-404 |
| Link from a task to its email | There is none in the task. The link is on the email's side only. | client/src/features/comms/inbox/thread-view.tsx:1021-1023 |
| Who sees Mail and "Turn Into a Record" | Mail: access to MOD-72. The entry: MOD-72 create AND the email not yet linked to a record. **A Task** in it: MOD-00A create. | thread-view.tsx:1135-1137; comms/inbox/work/convert.tsx:60, 93-96 |
| Own task reading "Nobody yet" | Normal: **Assigned To** was left empty. It is still under your **My work** and its reminders come to you. | W/tasks/task-panel.tsx:457 |

---

## 1. The Monitor Workflow, Open My Workspace (lines 1 to 43)

### Wrong in the article
- **W1, line 35-36.** Tab order. Says **My Requests**, **My HR**. The screen has **My HR**, **My Requests**. Evidence: client/src/app/layout/areas.ts:137, 142. FR: same (line 39).
  Corrected: `**Analytics**, **My HR**, **My Requests**, **My Signature**, **Notifications**, **My Appearance** or **My Security**.`

### Missing from the article
None.
### Nobody explains
None.
### The screen is wrong
None.

---

## 2. Today (lines 44 to 173)

### Wrong in the article
- **W2, line 77.** Lists **Done** among the statuses of a row of The Day. A finished or cancelled task and a ticked step leave the list, so **Done** never shows. Evidence: S/tasks.repo.js:430, 473. FR: same (line 84).
  Corrected: `| **To Do**, **In Progress**, **In Review** | The task's status. A step shows **Open**. A finished task leaves the list |`
- **W3, lines 133-138.** Step 2 tells everyone to press **Upload**; the note says "the link works only if", as if the button were there. It is not drawn. Evidence: W/today.tsx:481-486, 514-531; client/src/components/ui/access-link.tsx. FR: same (lines 151-156).
  Corrected step 2: `Press **Upload** on its row. The reconciliation sheet opens on that file, with that line open, ready for the receipt.`
  Corrected note: `**No Upload on your row?** Your role does not open [Costing · Reconciliation](/costing/reconciliation), so **Upload** and **Open Sheets** are not shown. Give the receipt to the person who keeps the sheets, or ask your administrator for access. The amount stays on your Today until the receipt is recorded.`
- **W4, line 146.** "Press **Previous** or **Next** to page through older actions." They show only when you have more than 10 actions, and the list stops at your last 30. Evidence: client/src/features/dashboard/components/recent-activity.tsx:217-219; src/modules/security/audit_ledger/audit_ledger.controller.js:182. FR: same (line 166).
  Corrected: `With more than ten actions, press **Next** to read older ones. The list keeps your last 30.`

### Missing from the article
- **M1, line 65.** Automatic tasks sent to you that nobody has taken yet are in The Day too. Add: `Tasks sent to your team that nobody has taken yet are here too ([Take a Task Sent to Your Team](#ws-task-take)).` S/tasks.repo.js, dayTasks (about 418-490). FR: same gap (71).
- **M2, line 66.** Only late tasks and steps are carried in; a past event is not. Add: `A past event is not carried in: look for it in the Calendar.` FR: same gap (72).
- **M3, line 57-58.** **New Event** and **New Task** show only to those who may create. Add to both rows: `Shown when you may create`. W/today.tsx:288-293. FR: same gap (63-64).
- **M4, line 102-103.** The reject box is titled **Reject this request?**; fewer than 3 characters are refused with "Say why this is rejected." client/src/features/governance/use-decide-approval.tsx:138-142. Add the message row: `| Say why this is rejected. | The reason is empty or too short. | Write a reason the requester can act on. |` FR: same gap.
- **M5, line 105.** "2 of 5" counts only the requests you can answer yourself, so it can be smaller than the panel's number. FR: same gap (117-119).
- **M6, line 99-111.** After you answer, a message says what happens next, such as "Step 1 of 2 approved. It now waits for: ...". First-timers do not know whether they finished. Add: `A message then says what happens next: **Approved**, or which step it now waits for.` use-decide-approval.tsx. FR: same gap.

### Nobody explains (the approval window)
- **N1.** `**Your role may read this request. Another role answers it.** You can read it, not decide it. Nothing is asked of you.` (client/src/features/governance/approval-review.tsx:513)
- **N2.** `**It is answered on its own page.** Press **Open to Answer**.` (approval-review.tsx:499)
- **N3.** `**Already answered on ...** Somebody answered before you. There is nothing more to do.` (approval-review.tsx:492)
- **N4.** `**You Have No Signature Image** shows when the paper needs your signature and you have none. Press **Add My Signature**, add it, then come back and approve.` (approval-review.tsx:423-426)
- **N5.** `**The Paper Is Not Shown**: the printed paper could not be drawn here. Read the facts beside it, or press **Open Record**.` (approval-review.tsx:448)
- **N6.** `**Refused Before**: the same request was refused once. Read the reason before you answer.` (approval-review.tsx:453)
- **N7.** `**What Changed**, or **Changed in Version 2**: what is different since the last time it was sent for approval.` (approval-review.tsx:197)
- **N8.** `When the person with the CEO role opens a request they made themselves, a box asks **You raised this. Approve it as CEO?** Press **Approve as CEO**, or **Leave It** to let somebody else decide.` (use-decide-approval.tsx:58, 110)

### The screen is wrong
None found.

---

## 3. Tasks (lines 174 to 368)

### Wrong in the article
- **W5, line 213.** "Press its ⓘ to read this." There is no ⓘ on **Done**: the server drops the value it needs (S1 below). Evidence: S/tasks.controller.js:94 (the answer has no `completeness`); W/tasks/task-board.tsx:377. FR: same (235).
  Corrected: `| **Done** | Finished in the last 14 days. Older finished tasks are in the List view |`
- **W6, lines 236-237.** "A note under it says how many fit ... with a link to **Open the List view**." The note never appears (same cause). The 200 limit is real (S/tasks.repo.js:309). Evidence: task-board.tsx:413-417. FR: same (258-259).
  Corrected: `The board holds up to 200 tasks. With more than that, press **List** to see them all: the board does not say that some are left out.`
- **W7, line 197 (My team).** Says your work plus the part of the company your access covers. It also holds every non-personal task with no part of the company set, and the New Task form never sets one, so it holds almost every task written by hand. Evidence: S/tasks.repo.js:69; `scope_id` is not in packages/shared/schemas/workspace-task.js nor sent by the form. FR: same (218).
  Corrected: `Your work, plus the tasks of the part of your company your access covers, and every task that belongs to no part in particular. Most tasks written by hand are of this last kind, so you may see tasks of other teams.`
- **W8, line 358.** The screen does not print this sentence. It prints **This task has an active blockage.** In French: « Cette tâche est retenue par un blocage. Levez-le d'abord. » Evidence: S/tasks.service.js:1091-1093; client/src/lib/use-resource.ts:184-193 (field words replace the sentence); DICT:11658, 38521. FR: same error (393).
  Corrected: `| This task has an active blockage. | The task is held by a blockage, so it cannot be **Done**. | Open it and press **Resolve Blockage** ([Register a Blockage](#ws-task-blockage)). Its due date moves forward by the time you were blocked. |`
- **W9, line 359.** The screen prints **This task is blocked by an unresolved dependency.** In French: « Cette tâche en attend encore au moins une autre. Terminez ce qu'elle attend, ou ignorez la dépendance. » Evidence: S/tasks.service.js:1102; DICT:11661, 38524. FR: same error (394).
  Corrected: `| This task is blocked by an unresolved dependency. | It waits on one or more tasks that are not finished. Open it and read **Waiting On** to see which. | Finish them, or press **Override** ([Make a Task Wait for Another](#ws-task-dependency)). |`
- **W10, line 360.** Same message as W9 for two or more tasks: the number is never shown. Remove the row. FR: same (395).
- **W11, line 362.** The article's sentence is not printed in My Workspace. The screen prints the raw **No permission for MOD-00A.edit** in English. The rule that rewords it accepts only digits after "MOD-" (S3). Evidence: client/src/lib/server-words.ts:567; the server's text is in src/middleware/rbac.js. FR: same error (397); the French screen most likely prints « Vous n'avez pas l'autorisation de faire cela. » (DICT:40712), to check on screen.
  Corrected: `| No permission for MOD-00A.edit | Your role cannot change tasks. | Ask the person who manages access at your company. |` (a first-timer rarely meets it: the buttons are hidden without the right).
- **W12, line 335.** "**New Lead** starts on **High**." **Client Payment** starts on High too. Evidence: packages/shared/schemas/workspace-task.js:26 and below. FR: same (370).
  Corrected: `**New Lead** and **Client Payment** start on **High**, the others on **Normal**.`

### Missing from the article
- **M7, after line 283. How to see only the late tasks.** FR: same gap.
  Paste: `**To see only what is late:** there is no filter for it in the List. Open [My Workspace · Analytics](/workspace/analytics) and press **Overdue**: Tasks opens with the late ones only, under **Showing** *Overdue*. Press **Clear** to see everything again. Or choose **Soonest Due First** in **Sort**: the late ones come first. A row does not say that it is late; on the board, **Overdue** shows in red on the card.`
- **M8, lines 290-300. Who sees Take It, and when.** FR: same gap (319-331). W/tasks/task-panel.tsx:227, 264, 311; S/team-task.service.js:117, 215.
  Paste: `**Take It** shows only on a task that was sent to you and that nobody has. Above it you read **Nobody has this task yet. The first to take it has it.** If you see such a task because you can look at everyone's work, it has no **Take It**: assign it with **Edit**. When only one person may do the work, the task is theirs from the start. Moving the task on or finishing it also makes it yours. **This task is yours** shows when it worked.`
- **M9, line 296. TEST.** In TEST nothing is sent to Chat; the task comes as a notification. Add: `In TEST, nothing is sent to Chat: open it from the bell.` S/task-notice.service.js:260. FR: same gap (326).
- **M10, line 302. Who receives which.** Paste as a third column or a line: `They go to the people who may: change leads (a request for a quotation), change enquiries (a website message), change operations files (an accepted quotation, a client's document), or record client payments (a client says they paid).` S/team-task.service.js:47-51. FR: same gap.
- **M11, line 302. Due time of each.** Only the first row gives it. Due within 4 working hours for a request or a website message, 9 for the three others. S/team-task.service.js:55. FR: same gap (335).
- **M12, line 313.** A new lead is announced again at its due time even when somebody took it, if it is still unanswered. S/team-task.repo.js:50-57. FR: same gap (345).
- **M13, line 332.** Name the five tasks: **New Lead**, **Website Message**, **Accepted Quotation**, **Client Payment**, **Client Document**, each with an ⓘ that says when it comes. W/tasks/task-settings.tsx:46-62. FR: same gap (367).
- **M14, line 334.** Up to 20 people. packages/shared/schemas/workspace-task.js:35. FR: same gap (369).
- **M15, line 219-232.** A card about a record shows a small label naming it, such as *Lead*. task-board.tsx:836. Add the row: `| A kind of record, such as *Lead* | The record the task is about. Open the task to go to it |` FR: same gap.
- **M16, line 353.** With the edit permission but not create, an empty column reads **Drop here**. task-board.tsx:544-548. FR: same gap (388).
- **M17, line 244.** **Move** offers the board's four columns only. To cancel, open the task and pick **Cancelled** in **Status**. task-board.tsx:743. FR: same gap (266).
- **M18, line 327.** With three people chosen, the box reads **Remove somebody to choose another person**. task-settings.tsx:91. FR: same gap.

### Nobody explains
- **N9.** `**Somebody already took this task.** The same as above, when Praxis does not know the name. There is nothing to do.` (S/team-task.service.js:215)
- **N10.** `Under a list of more than 50, a line such as *1-50 of 120* says which rows you see.` Already hinted at line 278; give the example.

### The screen is wrong
- **S1. Board, the ⓘ on Done and the "some tasks do not fit" note never appear.** The service works out `completeness` (S/tasks.service.js:681) but the controller sends only the board, the audience and the choices (S/tasks.controller.js:94). With more than 200 tasks, tasks vanish from the board without a word. Should: send `completeness` too. Its client test passes because it feeds the value by hand.
- **S2. The refusals print programmer words in English.** "This task is blocked by an unresolved dependency." / "This task has an active blockage." / "This dependency would create a cycle." Should be the full sentences the server already writes (S/tasks.service.js:1091, 1098-1100, 1552). Cause: client/src/lib/use-resource.ts:184-193 prints only the field words. The French versions were rewritten and are good (DICT:38521-38530), so English and French do not say the same.
- **S3. "No permission for MOD-00A.edit" is shown raw.** client/src/lib/server-words.ts:567 uses `MOD-\d+`, which misses `MOD-00A` and `MOD-64T`. Should read "You do not have the right to do this in Control Tower & My Workspace. Ask an administrator."
- **S4. List view: a late task is not marked.** task-list.tsx:590-607 prints the date in grey. Should show **Overdue** in red, as the card does (task-board.tsx:794).

---

## 4. The Task Panel (lines 370 to 687)

### Wrong in the article
- **W13, lines 426-427.** "gets it at once: a direct message from you in Chat ... and a notification." True in LIVE. In TEST there is only the notification. Evidence: S/task-notice.service.js:35, 260. FR: same (465-466).
  Corrected: `The person you assign it to is told at once: a notification and, in LIVE, a direct message from you in [Chat](#sc-chat-task) with the task and its due date. In TEST, nothing is posted to Chat.`
- **W14, line 447.** "When you mark **Done** a task somebody else gave you, **What Was Done** opens." The window is titled **Mark This Task as Done?**; **What Was Done** is its box. It opens only from **Status** in the panel, not when you use **Move**, drag the card, or change the status in **Edit**. It also opens for an automatic task. Evidence: W/tasks/task-panel.tsx:190-211. FR: same (491).
  Corrected: `3. When you mark **Done** a task somebody else gave you, or one Praxis added, **Mark This Task as Done?** opens. Type a line in **What Was Done**, or leave it empty, and press **Mark as Done**. Done with **Move** or by dragging the card, nothing is asked.`
- **W15, lines 512-513.** "One set at a time you picked stays where it is." Incomplete in a way that surprises: when that time is already past as you save, the reminder arrives within a minute. Evidence: S/tasks.service.js:396-400 does not refuse it; S/tasks.repo.js:1456 skips it; the sweep takes every row whose time has passed (workspace-reminder.js). FR: same (570-571).
  Corrected: `One set at a time you picked stays where it is; if that time has already passed, it arrives within a minute of saving. One set before the due time, whose moment has passed, does not arrive.`
- **W16, lines 529-531.** "When the due date passes, the next one appears" is right, but deleting the coming one ends the series, which the article never says. Evidence: S/tasks.repo.js:1683-1686 (`is_deleted = false`). FR: same gap (593-596).
  Corrected end: `Only one occurrence exists at a time, so the later ones are not in the Calendar yet. To skip one, set it to **Cancelled**: the next still comes. **Delete Task** on the one that is still to come ends the whole series.`
- **W17, lines 573-574.** "They get a notification they cannot turn off, and a SmartComm message." In TEST there is no message. The task's author, assignee and watchers are also told without being added. Evidence: W/tasks/task-blockage.tsx:138-148. FR: same (647-648).
  Corrected: `They get a notification they cannot turn off and, in LIVE, a message in Smart Comms. The task's author, assignee and watchers are told anyway: add only other people.`
- **W18, line 645.** "You can delete a task you wrote." Not an automatic task sent in your name: it needs the delete permission. Evidence: S/tasks.service.js:1232. FR: same (733).
  Corrected: `You can delete a task you wrote. Somebody else's task, or one Praxis added by itself, needs the delete permission.`
- **W19, line 666.** The message cannot be met: **Child Tasks** is not shown on a child task (task-panel.tsx:561). And it would print "A child task cannot itself have children." (S/tasks.service.js:1351). Remove the row; line 639 already says it. FR: same (758).
- **W20, line 667.** Cannot be met: the list leaves the task itself out (task-panel.tsx:971). Remove. FR: same (759).
- **W21, line 668.** The screen prints **This dependency would create a cycle.** In French: « Les deux tâches s'attendraient l'une l'autre, et aucune ne pourrait commencer. » Evidence: S/tasks.service.js:1555; DICT:11667, 38530. FR: same error (760).
  Corrected: `| This dependency would create a cycle. | The other task already waits on this one, directly or through another task. Each would wait for the other for ever. | Do not add it, or first press **Remove** on the wait that is the wrong way round. |`
- **W22, line 669.** Practically not met: tasks already waited on are left out of the list (task-panel.tsx:972). Remove. FR: same (761).
- **W23, line 671.** This sentence is never shown. The button is grey and the line under it reads **Nobody else is on this task yet: assign it or add a watcher.** (you are on it) or **Assign the task or add a watcher first.** (you are not). Evidence: task-panel.tsx:1280-1281. FR: same error (763), with « Personne d'autre n'est encore sur cette tâche : attribuez-la ou ajoutez un observateur. » (DICT:38412).
  Corrected: `| Nobody else is on this task yet: assign it or add a watcher. | You are the only person on the task, so **Ping everyone on this task** is grey. | Assign it, or add a watcher. |`
- **W24, line 673.** This one shows only when nobody was told. The task's author, assignee and watchers are told even if you added nobody, so another message shows more often. LIVE: "Blockage registered. 1 person told by notification and SmartComm.", and "Posted to 1 channel." when you chose one. TEST: **Blockage registered. In TEST, people are told by notification and nothing is posted to chat.** Evidence: task-blockage.tsx:138-160. FR: same (765).
  Corrected: `| Blockage registered. The task now carries the hold. | The blockage is saved, and nobody else is on the task to be told. | Nothing. |`, a row `| Blockage registered. 1 person told by notification and SmartComm. | You are in LIVE. The blockage is saved and the others on the task know. | Nothing. |` and a row `| Blockage registered. In TEST, people are told by notification and nothing is posted to chat. | You are in TEST. The blockage is saved. | Nothing. |`
- **W25, line 674.** Cannot be met: **Add Blockage** is not shown on a finished or cancelled task (task-blockage.tsx:121, 270). Remove; line 579 says it. FR: same (766).
- **W26, line 675.** Only met when a colleague registers one at the same moment; the screen then prints **One active blockage per task.** (S/tasks.service.js:1899; DICT:11676). FR: same (767). Correct the words, or remove.
- **W27, line 676.** When the due date moved, the message is **Blockage resolved. The due date moved to ... by the blocked time.** instead. task-blockage.tsx:177. FR: same (768).
  Corrected: `| Blockage resolved. The due date moved to 04 Dec 2026 by the blocked time. | The blockage is closed and the task has its new due date. Without a due date it reads **Blockage resolved. The task is unblocked.** | Nothing. |` (check the date's look on the screen)
- **W28, line 678.** Prints the raw **No permission for MOD-00A.delete** (S3), and only on an automatic task sent in your name (S6): otherwise **Delete Task** is hidden. S/tasks.service.js:1234. FR: same (770).
  Corrected: `| No permission for MOD-00A.delete | The task was added by Praxis, or is not yours, and your role cannot delete it. | Set it to **Cancelled**, or ask someone who can delete tasks. |`

### Missing from the article
- **M19, line 416. A date already past.** FR: same gap (454). Paste in the **Due** row: `A day already past is accepted: the task shows **Overdue** at once. A day without a time is due at 17:00.` S/tasks.service.js:390 uses 17:00.
- **M20, lines 390 and 421. "Nobody yet" on your own task.** FR: same gap (426, 459). Paste: `If you leave **Assigned To** empty, the task reads **Nobody yet** beside **Assigned**. It is still yours: it stays under **My work** and its reminders come to you. Pick your own name if you want it shown, or if Analytics should count it as yours.`
- **M21, after line 428. Who is told of later changes.** S/task-notice.service.js:140-180; task-notice.repo.js:71-79. FR: same gap. Paste: `Later, the person is told when you change the due date or the priority, and when the due time passes and the task is not finished. If you give it to somebody else, both are told. When it is **Done**, whoever gave it is told. The overdue message comes once for each due date, and not while the task is blocked.`
- **M22, line 440.** With **This and future occurrences**, the due date you changed applies to this one only. S/tasks.service.js:1018-1021. FR: same gap (480).
- **M23, line 458.** When a file closes, repeats on it stop too. S/file-closed.js:69-70. Add: `A repeating task or event on it does not come back.` FR: same gap (504).
- **M24, line 537.** Watchers are also told when a blockage is registered and when somebody writes a progress note. FR: same gap (602).
- **M25, line 575.** **Add Channel** shows only if you can open Smart Comms. FR: same gap (649).
- **M26, line 588.** The closed row reads **Expand · since ...**: that is what to press. After the expected day it adds "(forecast passed)". task-blockage.tsx:218, 231. FR: same gap (665).
- **M27, line 593.** The button reads with its number: **Past blockages (2)**. task-blockage.tsx:368. FR: same gap (674).
- **M28, line 605.** The list offers only tasks you see under the choice you are on. To find a colleague's task, switch to **My team** or **Everyone** first. FR: same gap (686).
- **M29, line 607.** **Override** opens **Let this task proceed anyway?** with **Override it** and **Keep waiting**. task-panel.tsx:901. FR: same gap (688).
- **M30, line 631.** "End of that working day" is 17:00. FR: same gap (714).
- **M31, line 418.** **Milestones** shows only when the picked file has stages. FR: same gap (456).

### Nobody explains
- **N11.** `**No steps yet.**, **No notes yet.**, **No child tasks yet.**, **Nobody else is following this task.**, **Nothing is holding this task up.** These say only that the part is empty. Nothing is asked of you.` (task-panel.tsx:948 and its sections)
- **N12.** `**1 more, counted above but not yours to view.** A child task belongs to somebody whose tasks you may not see. It is still in the count.`
- **N13.** `**At most 2000 characters.** What you typed in **What Was Done** is too long. Shorten it.` (task-panel.tsx:208; packages/shared/schemas/workspace-task.js:58)

### The screen is wrong
- **S5. Ping list names a person who is not pinged.** For an automatic task, **The ping goes to** lists the sender as **Creator** (task-panel.tsx:1114), but the server never pings the sender of an automatic task (S/tasks.service.js:1729). Should leave them out.
- **S6. Delete Task is offered, then refused.** For an automatic task sent in your name, task-panel.tsx:268 shows it (`created_by` is you); S/tasks.service.js:1232 refuses. Should hide it unless the person has the delete right.
- **S7. "forced notification" and "SmartComm".** task-blockage.tsx:147-148, 293, 329. Should be "a notification they cannot turn off" and "Smart Comms", the name in the menu. The French already says « Communications ».
- **S8. Blockage box message is a joke, not help.** "A blockage with no note is a badge with nothing behind it." (task-blockage.tsx, submitRaise). Should be "Say what is blocking the work."
- **S9. Deleting the coming occurrence of a repeating task ends the series without a word.** The box says only "Its steps go with it." (task-panel.tsx:155-170). Should say that it will not come back.

---

## 5. New Task From an Email (lines 689 to 707)

### Wrong in the article
- **W29, lines 691-692.** "open the email's menu, press **Turn into a record** ... press **Create a new one**." The names are **Conversation actions** (three dots), **Turn Into a Record** and **Create a New One**. Evidence: client/src/features/comms/inbox/thread-view.tsx:1109, 1137; comms/inbox/work/convert.tsx:138, 150. FR: same spelling errors (784-785); and the French button reads « Créer », not « En créer un nouveau » (DICT:30087).
  Corrected: `An email can become a task. In [Smart Comms · Mail](/comms/mail), open the email, press the three dots at its top right (**Conversation actions**), then **Turn Into a Record**. Choose **A Task** and press **Create a New One**. The **New Task** form opens with the email's subject as the **Title** and the beginning of its text in **Notes**.`

### Missing from the article
- **M32. Who sees it.** FR: same gap. thread-view.tsx:1135; convert.tsx:60, 96. Paste: `**You do not see Turn Into a Record?** Your role may not write in Mail, or the email is already linked to a record: its name is then at the top of the email. **A Task** is offered only if you may create tasks. No Mail at all in Smart Comms? Ask your administrator.`
- **M33, line 701. Finding the email again.** FR: same gap (795). Paste: `The task has no link to the email. The link is on the email's side: open the email in [Mail](/comms/mail), and the task's name is at its top.`
- **M34, line 693.** Only about the first 2000 characters of the first email received are copied. src/modules/mail/binding/convert.service.js (threadFacts). FR: same gap (786).

### Nobody explains
- **N14.** `**What will be filled in** shows, before you create anything, what Praxis read in the email. Check it, then press **Create a New One**.` (convert.tsx:206)

### The screen is wrong
- **S10. Task saved, then a refusal.** The menu entry asks for the create right (thread-view.tsx:1135), but linking the email asks for edit (src/modules/mail/binding/binding.routes.js:107). With create and no edit, the task is saved, the link is refused and the email stays unlinked. Both should ask for the same right.

---

## 6. Calendar (lines 709 to 926)

### Wrong in the article
- **W30, line 784.** "**Ends**: One hour after the start unless you change it." It opens at 10:00 and does not follow **Starts**. Move Starts to 14:00 and saving answers "The event has to end after it starts." Evidence: W/calendar/event-dialog.tsx:541 (`if (!endAt && v)`). FR: same (884).
  Corrected: `| **Ends** | The day and time it ends. It opens at 10:00 and does not follow **Starts**: change both | Yes |`
  Also line 913, what it means: `**Ends** is before **Starts**, often because only **Starts** was changed.` (FR 1039)
- **W31, lines 828-829.** "One whose time has already gone when you save does not arrive." True only for a reminder counted back from the event. One at a picked moment already past arrives within a minute. Evidence: as W15. FR: same (938-939).
  Corrected: `One counted back from the event, whose time has already gone when you save, does not arrive. One set with **At a Time I Pick…** in the past arrives at once.`
- **W32, line 838.** "The next occurrence appears on the calendar as each one comes round" is vague: a weekly meeting shows once, and readers think it failed. Evidence: S/tasks.repo.js:1693-1706 (`start_at <= now`). FR: same (951).
  Corrected: `5. Save the event. Only the first one is on the calendar. The next appears when this one starts, and so on, so the coming weeks look empty: that is normal.`
- **W33, line 871.** "The organiser is marked **Organiser**." Not for an event booked in the Calendar: its organiser is not in the guest list. Only a meeting planned from Sales or an interview has that mark. Evidence: participants-section.tsx:145; src/modules/sales/meeting/meeting.service.js:71; no other writer but the HR interview. FR: same (990-991).
  Corrected: `The organiser is not in the list of an event booked here: guests read the name beside **Organiser**. In a meeting planned from Sales & CRM, and in an interview, the organiser is in the list, marked **Organiser**.`
- **W34, lines 898-899.** "the occurrences already on the calendar stay." True of past ones; but deleting the one still to come ends the series. Evidence: S/tasks.repo.js:1698. FR: same (1024-1025).
  Corrected: `> **Important:** A deleted event cannot be brought back from here. For an event that repeats, the past ones stay. Deleting the one still to come ends the series: nothing comes after it.`
- **W35, line 740.** "one dot per event or deadline, red for a deadline that is late." At most three event dots and three deadline dots; an event of type **Deadline** is red too. Evidence: W/calendar/calendar-grid.tsx:158-176. FR: same (836).
  Corrected: `dots instead of titles: up to three for the events and three for the deadlines. Red is a late deadline, or an event of type **Deadline**.`

### Missing from the article
- **M35, lines 852 and 896. Guests are NOT told when you change or delete an event.** The most costly gap: people turn up. S/tasks.service.js:2365-2369, 2389-2393 write only the history. FR: same gap (967, 1021). Paste: `> **Important:** Your guests are not told when you change or delete an event. Tell them yourself.`
- **M36, line 862-868.** Guests are added and removed at once; **Save Changes** is not needed for them. FR: same gap (978-986).
- **M37, line 815. Who gets a reminder.** The organiser and every guest who has not declined. src/jobs/handlers/workspace-reminder.js:178. The section's title "Remind Yourself" hides it. Paste: `A reminder goes to you and to every guest who has not declined.` FR: same gap (918-921).
- **M38, line 782.** The place counts as written, capitals aside: *Room 1* and *Meeting room 1* do not clash, nor does an event with no place. S/tasks.repo.js:1220-1221. FR: same gap (882).
- **M39, line 721.** The filter also finds a deadline by the name of a stage of its file. W/calendar/search.ts:28-41. FR: same gap (816).

### Nobody explains
Nothing more: every tab, button and filter of the Calendar is in the chapter.

### The screen is wrong
- **S11. In French the filter does not know the type's French name.** search.ts:20 compares the stored English word, so « réunion » finds no meeting. Should compare the name on screen.
- **S12. Changing Starts does not move Ends** (event-dialog.tsx:541). An End nobody typed should follow.
- **S13. The delete box uses programmer words.** event-dialog.tsx:347: "Occurrences already spawned stay in the history of their series." Should be "Past ones stay. Nothing comes after this one."
- **S14. Accept, Decline and Maybe are offered without the right to use them.** participants-section.tsx:147-163 shows them to any guest; the API asks for edit (S/workspace.routes.js:114). Every standard role has it, so only a custom role meets the refusal.
- **S15. Nobody tells the guests** of a change or a deletion (M35). To decide with the owner: should they be told?

---

## 7. My Notes (lines 928 to 1185)

### Wrong in the article
- **W36, lines 1025-1034.** Nothing says that **Make a Task** is missing in TEST. A first-timer practising in TEST looks for it in vain. Evidence: client/src/features/notes/note-tools.tsx:35. Also line 945 lists it without a condition. FR: same (1071, 1159).
  Corrected step 1: `1. In LIVE, put the cursor on the line, then press **Make a Task**. In TEST the button is not shown, because your notes are the same in both and a TEST task is not a real one.`
- **W37, line 1039.** **Monday at 8:00** is not offered on a Sunday, when it is the same as tomorrow. Evidence: client/src/features/notes/remind-times.ts:12-16. FR: same (1172).
  Corrected: `Press **In 1 Hour**, **Tomorrow at 8:00** or, except on a Sunday, **Monday at 8:00**.`

### Missing from the article
- **M40, lines 977 and 946.** **Star Note** and **Note Actions** show only once something is written. client/src/features/notes/notes-panel.tsx:83. Paste: `Nothing at the top right of the note? Write a word first.` FR: same gap (1072, 1106).
- **M41, line 1050.** **Send Note…** shows only if you may write in Chat or in Mail, and each button only for the one you may use. notes/ways-to-send.ts. FR: same gap (1185).
- **M42, line 1051.** **Whole Note** and **Only Starred Lines** show only when a line is starred. What they will read is in the box **What They Will Read**. notes/send-dialog.tsx:138-142. **Sent to ...** shows when it has gone. FR: same gap.
- **M43, line 1095.** The button shows only when your company has switched Praxis AI on and you can open it. notes/notes-list.tsx:244. FR: same gap (1234).
- **M44, line 1109.** The question needs at least 8 characters. notes/ask-line.ts:21. FR: same gap (1248).
- **M45, line 1145.** **Delete for Good** asks **Delete this note for good?** first. notes/notes-list.tsx:111. FR: same gap (1283 on).

### Nobody explains (message rows ready to paste)
- **N15.** `| A recording stops after five minutes. What you said is being written down. Press Speak to go on. | The five minutes are used. | Press **Speak** again to continue. |` (notes/note-speech.ts:100)
- **N16.** `| This browser cannot record sound. Type instead. | This browser has no recorder. | Type, or open Praxis in another browser. |` (note-speech.ts:83)
- **N17.** `| This recording could not be turned into text. Try again, or type instead. | The service did not understand the recording. | Record it again, or type. |` (src/modules/dashboard/notes/notes.assist.js:173)
- **N18.** `| Tidy Up is not answering just now. Your note is as you wrote it. | Praxis AI did not answer. Nothing was changed. | Try again in a few minutes. |` (notes.assist.js:77)
- **N19.** `| What you typed before Tidy Up is no longer kept. It is kept for 30 days. | More than 30 days have gone by. | Nothing: the tidied note is the only one. |` (notes.assist.js:139)
- **N20.** `| You have no conversation yet. Start one in Chat. | You have written to nobody in Chat. | Open [Chat](/comms), start one, then send the note. |` (send-dialog.tsx:65)
- **N21.** `**Close My Notes** closes the notes that stand beside a page you are reading in Learning.` (notes-beside.tsx:19)

### The screen is wrong
None found.

---

## 8. Analytics (lines 1187 to 1297)

### Wrong in the article
- **W38, line 1225.** Reads as if **Tables** had the chart's three figures plus File, Client and Done. The table has no Blocked column: **File**, **Client**, **Open**, **Overdue**, **Done**. Evidence: W/analytics/analytics-page.tsx, WorkByFilePanel (`columns`). FR: same (1369).
  Corrected: `In **Tables**, the columns are **File**, **Client**, **Open**, **Overdue** and **Done**: the blocked tasks are in the chart only. **Open** on a row opens that file's open tasks.`
- **W39, line 1229.** "**Open** on a row opens them." Only in **Tables**, and not on the *No milestone* row. The table also has **Total**. Evidence: analytics-page.tsx, ByMilestonePanel. FR: same (1373).
  Corrected: `In **Tables**, **Total** counts the finished ones too, and **Open** on a row opens its open tasks. The *No milestone* row has no **Open**.`
- **W40, line 1224.** "In **Tables**, **Open** on a row opens that person's open tasks." Not on *Unassigned*. Same file, WorkloadPanel. FR: same (Workload row). Add: `except on *Unassigned*`.
- **W41, line 1284.** "No open task matching the filters is on an operations file." Finished ones count as well, so it means no task at all. Evidence: S/tasks.repo.js:2168 on. FR: same (1434).
  Corrected: `No task matching the filters is on an operations file.`

### Missing from the article
- **M46, line 1224.** Your own tasks with **Assigned To** left empty count as *Unassigned*, and choosing yourself in **Employee** leaves them out. Paste: `A task you wrote with nobody in **Assigned To** counts as *Unassigned*, not as yours.` FR: same gap.
- **M47, line 1228.** In the table, press the task's title to open it. FR: same gap.

### Nobody explains
- **N22.** `**No separate blockage note recorded.** Nobody wrote why it is held. Ask the person, or open the task.` (analytics-page.tsx:1386)
- **N23.** `**Waiting for the linked prerequisite task to be finished.** The task waits on another task, not on a blockage. Open it and read **Waiting On**.` (analytics-page.tsx:1510)
- **N24.** `**No release estimate recorded** Nobody said when it should clear.` (analytics-page.tsx:1521)

### The screen is wrong
- **S16. The ⓘ texts name a button that does not exist.** "Switch to Table for exact daily counts" and "Use Table to distinguish..." (analytics-page.tsx:132, 171). The button is **Tables**. Should say "Switch to Tables".
