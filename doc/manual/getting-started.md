---
title: Getting Started
order: 0
summary: Your first sign-in, finding your way, search, LIVE and TEST, notifications, and this Help Center.
covers: client/src/features/auth, client/src/app/layout/app-shell.tsx, client/src/app/layout/areas.ts, client/src/app/layout/sign-out-dialog.tsx, client/src/components/command-palette.tsx, client/src/components/quick-actions.tsx, client/src/components/notification-bell.tsx
---

Praxis is where your company runs its work: operations files, finance, people, fleet and the rest. This
chapter is your first day: how to get in, how to find your way, and where to look when you are stuck. It
works the same on a computer and on a phone; where they differ, both are shown.

## Your Invitation {#gs-invitation screen=/reset-password}

You do not sign up for Praxis. Someone at your company invites you, and you choose your own password.

![The page where you choose your password](shot:gs-invitation)

### Accept Your Invitation {#gs-accept-invitation}

1. Open the email inviting you to activate your account, and press its Set My Password button. The link
   works once, for three days, and only until a newer invitation is sent. The page it opens is in your company's
   language: the button at its top right shows that language, **FR** or **EN**. Press it to change to the other one.
2. Type a password in **New password**.
3. Type it again in **Confirm password**. The list under the two boxes marks each rule as you meet it:
   at least 8 characters, an uppercase and a lowercase letter, a number, a symbol, and the two boxes
   matching.
4. Press **Update password**. **Password updated** shows when it is saved.
5. Press **Go to sign in**. On the page that opens, press **Enter workspace**, then [sign in](#gs-sign-in) with your
   email and the password you chose.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| This reset link is invalid or has expired. Request a new one from the sign-in screen. | The link was used already, is too old, or a newer one was sent. | Ask the person who invited you to send it again, or use [Forgotten Password](#gs-forgotten-password). |
| **Update password** cannot be pressed | A rule in the list under the two boxes is not met yet. | Read the list, and correct the rules that are not ticked. |
| Reset link needed | The page was opened without the link of the email. | Open it again with the button in the email. |
| This password has appeared in a known data breach. Please choose a different one. | The password is on a public list of stolen passwords. | Choose another one. |
| Password must not contain the name part of your email address. | The password includes your name as it appears in your email. | Choose one without it. |

[Watch: accepting your invitation](video:p1-first-steps@00:38)

## Sign In {#gs-sign-in screen=/login}

Open your company's Praxis address in your browser. On a phone you can add it to your home screen from
the browser's menu, and it opens like an app.

The page is in your company's language. The button at the top right shows that language, **FR** or **EN**: press it to
change to the other one.
Once you are signed in, Praxis is in the language you last chose, on every device. If you never chose one,
the one you press here becomes yours.

![The sign-in window](shot:gs-sign-in)

### Sign In With Your Password {#gs-sign-in-password}

These are the steps the first time on a device. The next time, the sign-in window opens by itself with your name. Use
the way in it offers, or press **Use Password**. If the name is not yours, press **Not you?**.

1. Press **Enter workspace**.
2. Type your **Email**.
3. Type your **Password**. Press **Show password** (the eye) to check what you typed.
4. Press **Sign in**. Praxis opens on your home screen, or on the page or the record whose link you followed.
5. The first time, **One touch next time** may open and offer to sign you in with your fingerprint, your face or your
   screen lock. Press the button that starts with **Set up** to add it, or **Not now** to go on without it.

> **Tip:** Praxis remembers you on this device. Next time it may offer a quicker way in: see
> [Quicker Ways In](#gs-quicker-ways).

[Watch: signing in](video:p1-first-steps@01:33)

### Forgotten Password {#gs-forgotten-password}

1. Press **Enter workspace** to open the sign-in window, then press **Forgot password?**.
2. Type your **Email** and press **Send reset link**. ![Asking for a reset link](shot:gs-forgotten-password)
3. The window says **Check your inbox.** If the email belongs to an account, a link is on its way. It
   expires in 30 minutes. Check your spam folder too.
4. Open the email, press its button, and choose a new password as in
   [Accept Your Invitation](#gs-accept-invitation). Every device you were signed in on is signed out.

[Watch: a forgotten password](video:p1-first-steps@02:12)

### Two-Step Verification {#gs-two-step}

If two-step verification is on for your account, Praxis asks for a code after your password.

1. Sign in with your email and password.
2. **Two-step verification** opens. ![The code from your authenticator app](shot:gs-two-step)
3. Open the authenticator app on your phone and type the six-digit code it shows for Praxis.
4. Praxis checks the code when you type the last digit. If nothing happens, press **Verify**.

> **Tip:** No phone with you? Press **Lost your phone?** and type one of the recovery codes you kept when
> you turned two-step verification on, in **Recovery code**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| That email or password doesn't match. Try again. | The email or the password is wrong. | Check both. If you have forgotten the password, press **Forgot password?**. |
| That code isn't right. Check your authenticator and retry. | The code is wrong or has just changed. | Press the first of the six boxes, then type the code the app shows now. |
| Enter your full email address, like you@company.com. | The email is not complete. | Type it all, with the @ and what follows it. |
| Too many failed attempts. Try again in … seconds. | You typed a wrong password several times. The wait grows each time. | Wait, then type it slowly with **Show password**, or press **Forgot password?**. |
| That PIN isn't right. … attempts left before your Quick PIN is switched off. | The PIN is wrong. | Try again, or press **Use Password**. |
| Too many wrong PINs: your Quick PIN is now off. Sign in with your password, then set a new one. | Five wrong PINs in a row switched it off, on every device. | Sign in with your password, then [set a new PIN](#ws-security-quick-pin). |
| This account is suspended. Contact your administrator. | Your company has paused your account. | Ask the person who manages accounts at your company. |
| Too many attempts from this network. Wait a few minutes, then try again. | Several sign-ins failed in a row from where you are. | Wait a few minutes before trying again. |
| Can't reach the server. Check your connection and try again. | Your device is not connected. | Check your connection and try again. |

[Watch: two-step verification](video:p2-secure-sign-in@04:53)

## Quicker Ways In {#gs-quicker-ways}

Once you have signed in with your password, you can add quicker ways in from
[My Workspace · My Security](/workspace/my-security), also under your name at the top right, **My
security**:

- **A passkey**: your fingerprint, your face or your device's screen lock, on that device only.
- **A Quick PIN**: four digits that work on every device. Type them in the sign-in window. If you do not see the four
  boxes, press **Use PIN** or **Quick PIN**.

Your password always works too.

[Watch: the passkey, the Quick PIN and the lock screen](video:p2-secure-sign-in@00:08)

## Find Your Way {#gs-find-your-way screen=/}

After you sign in, every screen sits inside the same frame. What you see in it depends on what your
company gave you access to: an area you cannot open is not shown.

![Your workspace on a computer](shot:gs-find-your-way)

| Part | What it is for |
|---|---|
| The ribbon | Praxis grouped by the work you do: **Monitor**, **Configure**, **Empower**, **Engage**, **Fulfil** and **Transact**. You see only those that hold something you can open. The pin at its right end folds the row below it away, until you press a workflow: press the pin again to keep that row in view |
| The row below it | What the workflow you picked holds: its areas, such as **Control Tower** and **My Workspace** under **Monitor**, or the pages of one area, such as **Invoices** under **Billing**. The one you are on is marked. When there is no room for them all, the three dots at the end list every one |
| The rail | The strip of icons on the left: **Back** and **Forward** ([Go Back and Forward](#gs-back-forward)), **Control Tower**, **Search**, the areas you keep at hand, **My Notes** ([your private notebook](#ws-notes)), **Report a Problem**, **Praxis AI** when your company has it on, **Messages** and **Help**. Press **Edit shortcuts**, the + at the bottom, to choose what it holds ([Choose the Icons on the Left](#gs-rail-shortcuts)) |
| **Search** | Finds any page, record or action ([Search With Ctrl+K](#gs-search)) |
| **Clock In** | Records the start of your working day, when your company uses it |
| **LIVE** and **TEST** | Which data you are working on ([LIVE and TEST](#gs-live-test)) |
| **EN** or **FR**, with its flag | The language you are in now. Press it to change to the other one ([Change the Language](#gs-language)), or point at it to choose between **English** and **Français**. The change follows you on every device you sign in on, and your emails are written in that language |
| **Notifications** | What happened that concerns you ([Notifications](#gs-notifications)) |
| The sun or the moon | A light or a dark screen |
| Your name | Your account: your HR page, your signature, My security, how Praxis looks to you, **Report a Problem**, locking the screen and signing out |

[Watch: a tour of the workspace](video:p1-first-steps@04:38)

### Open a Page {#gs-open-page}

1. Press a workflow in the ribbon, such as **Fulfil**. Its first area opens, such as **Operations**.
2. In the row below the ribbon, press the page you want, such as **Files**.
3. To change area, press the area's name at the start of that row and choose another, such as
   **Costing**.

When an old link or a mistyped address leads nowhere, **Page Not Found** shows the address. Press **Go Back** to
return to where you were, or **Home**.

#### Messages You May See

| Message | What it means | What to do |
|---|---|---|
| … is not part of your access | You followed a link to a page your role does not include. | Press **Request Access** to ask for it, or **Go Back** to return. |
| Your access permissions have been updated. Reload to apply changes. | Somebody changed what you can open. | Save what you are typing, then press **Reload**. |

### Change the Language {#gs-language}

1. At the top right, press the button that shows a flag and **EN** or **FR**. The whole of Praxis changes to the other
   language at once.
2. To change back, press it again.

On a phone, the choice is in your account: see [On a Phone](#gs-find-your-way-phone).

### Choose the Icons on the Left {#gs-rail-shortcuts}

1. At the bottom of the rail, press the **+** in a dotted square. Its name, **Edit shortcuts**, shows when you point at it.
2. Your [My Appearance](/workspace/my-appearance) page opens. Under **Rail shortcuts**, tick the areas you want on the left, and
   untick the others. Each tick is saved at once. You can keep up to 10: to add another one after that, untick one
   first.

To return to the first choice, press **Reset to defaults**.

### Go Back and Forward {#gs-back-forward}

The two arrows at the top of the rail walk through your steps, the latest first. An arrow is grey when there is
nowhere to go that way. Point at it to read where it leads.

1. Press **Back** to return to your last step. The page opens where you left it, and a list keeps its search and
   its filters.
2. Press **Forward** to come the other way.
3. To go several steps at once, hold the arrow down for a moment, or right-click it. Your steps are listed, the
   nearest first: press the one you want.

What the arrows remember:

- Every page, every record and every tab you open is a step. The list names the tab beside its page, such as
  *Notifications · Preferences*.
- A search, a filter or another page of the same list is not a step of its own. On a few pages, such as a quotation
  you are writing, neither are the tabs.
- Going back, then opening something new, empties **Forward**.
- The last 50 steps are kept, for you alone and for this window only.
- The list is empty after you sign out, and when you close Praxis and open it again. Reloading the page keeps it.

If you typed something that is not saved, **Back** asks before it is lost. On a page, the question is **Leave
without saving?**. In a window that is open, it is **Close without saving?**. Press **Keep Editing** to stay: what you
typed is still there. Press **Leave Without Saving** or **Close Without Saving** to go. A window asks the same
when you press its cross, press `Esc` or press outside it.

> **Tip:** `Alt+←` goes back and `Alt+→` goes forward (`⌘[` and `⌘]` on a Mac), when you are not typing in a box.

On a phone there is no rail: use the phone's own Back. It takes the same steps and asks the same question.

Under the two arrows, the ring reads the data on your screen again. It empties as what you see gets older. Hold it
down, or right-click it, for **Refresh data**, **Reload app** and, when one is waiting, **Reload into new version**.

### On a Phone {#gs-find-your-way-phone}

On a phone, the workflows you can open are at the bottom of the screen and **Search** is at the top.

![Your workspace on a phone](shot:gs-find-your-way-phone)

1. Press a workflow at the bottom, such as **Transact**. Its areas open over the screen.
2. Press the area you want, or one of the pages listed under it. To see every area in one list, press **Open menu**
   at the top left.
3. Press **Quick actions**, the round button above the bar, for **Clock In**, **My Notes**, **Praxis AI** when your
   company has it on, **Messages** and **Help**.
   Drag it if it covers something.
4. Press your initials at the top right for your account. Beside **Language**, press **EN** or **FR** to
   change the language of Praxis.

[Watch: the workspace on a phone](video:p1-first-steps@06:46)

## Lists and Papers {#gs-lists-papers}

Most of Praxis works the same way: a list of records, then the page of the one you open. Learn it once, and you
know it everywhere.

### Open a Record From a List {#gs-open-record}

1. Open a list, such as [Operations · Files](/operations/files).
2. To find a record, type in the search box above the list. Where there are figures at the top, press one to see
   only those records, and press it again to see them all.
3. Press anywhere on the record's row. The record opens.
4. Press **Back** to return to the list, where you left it.

The rows have no action buttons: what you can do with a record is on the record itself. A few lists keep one button
on the row, for the next thing to do, such as **Review** in [Control · Approvals](/control/approvals).

A long list comes one page at a time: press **Next** and **Previous** under it. Where a list has **Sort by**, choose
its order there, or press the heading of a column that has an arrow. Many lists show the day each record
was last changed under its name, such as "Updated 01 Dec 2026".

### Use the Buttons of a Paper {#gs-worksheet}

A quotation, a transit order, a costing, a payment request, an invoice: each paper has its own page, and the same
buttons at the top of it. You see only those that are yours to press, so a colleague may see others.

![The buttons at the top of a paper](shot:gs-worksheet)

| Button | What it does |
|---|---|
| The main button, in colour | Your next step, such as **Send for Approval**. When it is somebody else's turn there is none, and the page says what it waits for |
| **Approve** or **Validate**, and **Reject** | They take the place of the main button when the paper waits for your decision |
| **Withdraw** | Takes back a paper you sent for approval, before it is decided |
| **View** | The paper as it prints |
| The pencil, **Edit** | Changes the paper, while it can still be changed |
| The open padlock, **Request Unlock** | Asks to open a locked paper again |
| The three dots | Everything else, such as **Print** and **History**. What cannot be undone is last, in red |

1. Open the paper from its list.
2. Read where it stands, beside its name.
3. Press the main button to take the next step. What moves money or cannot be undone asks you to confirm first.

## Search With Ctrl+K {#gs-search}

Search finds pages, tabs, records such as clients, files and invoices, and actions such as **New
invoice**. It shows only what you can open.

![Searching for leave](shot:gs-search)

1. Press **Search** at the top, or press `Ctrl+K` (`⌘K` on a Mac).
2. Type a few words: a page's name, a client's name, a file number. Results are grouped: **Pages**,
   **Tabs**, records, **Help** and **Actions**.
3. Press a result, or move with the arrow keys and press `Enter`. `Esc` closes search.
4. If no page has your word in its name, look at the results under **Help**. Type *leave*, for example: the page is
   **My HR · Overview**, and **Help** shows the article that says how to ask for it.
5. A result under **Tabs** is a part of a record, such as a client's documents, so search asks which one: type its name
   or its number, then press it. The record opens on that tab.

> **Tip:** Type `how to` or `help` before your words to search this guide. **Help** also lists the
> moments of the training videos that show it: press one to play the video from that second.

[Watch: search](video:p1-first-steps@04:46)

[Watch: finding a page from a French word](video:hc1-getting-help@04:30)

## LIVE and TEST {#gs-live-test}

**LIVE** is your company's real work. **TEST** is a practice copy of your workspace, with sample data:
anything you do in TEST stays in TEST. Use it to learn, or to try something before doing it for real. Do not enter
real work in TEST: it never reaches LIVE.

Chat, calls and mail are the one exception: they are your real ones in LIVE and in TEST alike, because
the people on them are real. A message you send from TEST reaches your colleague, and in TEST the bell
still rings for a new message or call. Practice work done in TEST is never posted into chat.

![Switching from LIVE to TEST](shot:gs-live-test)

### Switch Between LIVE and TEST {#gs-switch-live-test}

1. At the top, press **TEST** to go to TEST, or **LIVE** to come back. On a phone, press the LIVE or
   TEST badge at the top.
2. A window asks you to confirm, with LIVE in green and TEST in red. Press **Switch to TEST** or **Switch to LIVE**, or
   the other button, such as **Stay in LIVE**, to change nothing. If you are on a call, it goes on after the switch, but
   the sharing of your screen stops.
3. Praxis reloads in the other one, on the same page. You stay signed in.

LIVE is green and TEST is red everywhere. In TEST, a red banner across the top says **TEST MODE**. Press **Switch to live** in it to go back.

If Praxis is open in more than one window, or in the installed app as well as a browser tab, each
window stays in the one it shows, also after a reload, an update or a locked screen. When you switch in one
window, the others tell you so and do not change. Switch in each window you want to change. A new window opens in
the last one you chose anywhere, and signing out starts every window again in LIVE.

> **Important:** What you have typed and not saved can be lost when you switch, because Praxis reloads. Save it
> first.

[Watch: switching between LIVE and TEST](video:p1-first-steps@02:48)

## Notifications {#gs-notifications screen=/workspace/notifications}

Notifications tell you what happened that concerns you: something to approve, a file that moved, a
sign-in on a new device.

![Your latest notifications](shot:gs-notifications)

1. Press **Notifications** (the bell) at the top. Your latest notifications open. New ones stand out, and
   those you have read stay in grey. **You're all caught up.** shows when you have none.
2. Press a notification to open what it is about: the count on the bell goes down by one. **Mark all read** clears it.
3. Press **View all notifications** to see them all on
   [My Workspace · Notifications](/workspace/notifications).

A request waiting on your decision also reaches your phone, even with Praxis closed, once you allow
notifications on it. With no device set up, the same message comes by email. If the request is still
waiting a day later you are reminded once, and after two days the CEO is told. When a request of yours is decided, you are told the same
way, with the reason when it was refused.

Approvals, messages from clients and tasks also reach you by email. The email holds the facts and a button
that opens the record. To choose what you get by email, see
[Choose How Notifications Reach You](#ws-notifications-preferences).

## Lock and Sign Out {#gs-lock-sign-out}

Lock the screen when you step away: everything stays as you left it. Sign out at the end of the day, or
on a computer you share.

![Your account menu](shot:gs-account-menu)

### Lock the Screen {#gs-lock-screen}

1. Press your name at the top right.
2. Press **Lock screen**. **Session locked** shows, over the screen. Nothing behind it can be seen or used.
   ![The locked screen](shot:gs-lock-screen)
3. To come back, type your **Password** and press **Unlock**. If you have a passkey or a Quick PIN, the screen offers it
   first: use it, or press **Use Password**. You are back where you left off. When **That email or password doesn't match.
   Try again.** shows, the password is wrong: type it again.

The screen also locks by itself when nobody has used Praxis for about an hour. Nothing is lost: come back the same way.

If someone else needs the device, press **Not you?** to sign in as them.

A call goes on while the screen is locked. A small bar shows its time, with **Mute** and **End Call**, or **Leave** in a
group call. Pressing **Not you?** during a call asks first, because signing in as someone else ends it.

[Watch: locking the screen](video:p2-secure-sign-in@03:09)

### Sign Out {#gs-sign-out}

1. Press your name at the top right.
2. Press **Sign out**.
3. **Sign out?** asks you to confirm. Press **Sign out**. If you are on a call, signing out ends it: the window says
   so.

This device still recognises you after you sign out, and a passkey you added stays on it. To take a
passkey off a device, remove it in [My Workspace · My Security](/workspace/my-security).

[Watch: signing out](video:p1-first-steps@08:38)

## Help {#gs-help screen=/help}

Help is this guide. It opens beside the screen you are on, at the part about that screen, so you can read
a step and do it at the same time.

![Help beside the screen](shot:gs-help)

[Watch: every way to get help, from beginning to end](video:hc1-getting-help@00:00)

[Watch: which one to choose](video:hc1-getting-help@06:53)

### Open Help Beside a Screen {#gs-open-help}

1. Press **Help** in the rail on the left, or press `?` on any screen (not while typing in a box). On a
   phone, press **Quick actions**, then **Help**.
2. **For This Screen** shows the guide for the screen you are on and, under **Video Moments**, the moments
   of the training videos filmed on it. Press a moment to play the video from that second. When the guide has no part
   about that screen, **Getting Started** shows instead.
3. To look for something else, type in **Search Help**. The guide's sections come first, then
   **Video Moments**. A question in your own words finds what it means, not only the same words.
4. Press a screen's name in a step to open that screen. A button at the bottom of the screen takes you
   back to the step you were reading.
5. Press **Open Help Center** for the whole guide.
6. When something does not work, press **Report a Problem** at the bottom of Help to tell the Praxis
   team. The page you are on is sent with it, and you can add a picture of the screen ([Report a Problem](#sf-report)).

When your company has Praxis AI on, **Ask** sits beside **Search Help**. Type a question and press
**Ask**, or `Enter`: the **Answer** is a few sentences written from the guide and the videos you can
open, each sentence numbered with the sources it stands on, listed under it. Press a source to open
the step or the video moment. When Help has no short answer, the results below it still answer.

When **Nothing in Help matches these words.** shows, try one plain word, such as `leave` or `invoice`.

Help stays open while you work on a computer. Press `Esc` or **Close Help** to close it.

[Watch: opening Help](video:p1-first-steps@07:19)

[Watch: the small ⓘ on the screen](video:hc1-getting-help@00:36)

[Watch: reading the steps beside the screen](video:hc1-getting-help@01:07)

[Watch: searching Help, and asking a question](video:hc1-getting-help@02:03)

[Watch: Help on a phone](video:hc1-getting-help@06:25)

### The Help Center {#gs-help-center}

The [Help Center](/help) has two tabs: **Articles**, which is this guide, and **Videos**, the training videos.
Both keep them in the same folders: **Getting Started** first, then each family of the top bar (Monitor,
Configure and the others), then its modules. You see only the folders of the modules you can open, and the
steps you read are numbered for you.

![The Help Center's folders](shot:gs-help-center)

1. Open [Help Center](/help), or press **Open Help Center** in Help.
2. Press a folder. Each one names what is inside it. **Topics**, the last one, holds the articles that cover
   several modules. They are also listed in the folder of each of those modules.
3. Press the article you want. A long one opens one part at a time: press **Next** or **Previous** at the end
   to turn to another part. On a computer, the parts are also listed on the left.
4. To go back, press a folder's name in the line above the title.
5. To find something without opening folders, type in **Search Help**. **Ask** works here too.
6. Press **Videos** for the training videos. A video that explains several modules is in each of their folders.
7. To find a video, type in **Search Videos**: a module, a video's title or the name of one of its chapters, in
   English or in French. A small typing slip is forgiven. Modules come first, then videos, each with the folder
   it is in. Press `Esc` to clear the search.

A video you opened shows **Watched** on its card, and one you played to the end shows **Finished**. Your
company can see who watched its training videos, and for how long: the ⓘ beside a video's title says so.

When **No videos for you yet** shows, no training video covers the modules you can open. Nothing is wrong: use the
**Articles**.

[Watch: the folders, an article and its steps](video:hc1-getting-help@02:49)

[Watch: finding a video, and playing it from the right second](video:hc1-getting-help@03:35)

[Watch: sending a colleague a link to a moment](video:hc1-getting-help@04:23)

### See Who Watched a Video {#gs-video-viewers needs="MOD-81 view"}

1. In the [Help Center](/help), press **Videos** and open a training video, then press **Viewers**, beside **Copy Link at This Moment**.
2. **Watched** lists each person who opened it, the most recent first: how many times they opened it,
   when they last watched, the time they actually played it, and how far into the video they got.
   **Finished** marks the people who played it to the end.
3. Press **Not Watched Yet** for the people who can watch this video and have never opened it.

Only time the video is playing counts: a video left paused, or in a tab in the background, adds nothing.
Skipping to the end does not count as finishing it.

```shot gs-invitation
open: /reset-password
ground: invite nadege
do:
  - fill: label "New password" = {password}
  - fill: label "Confirm password" = {password}
crop: .login-card
marks:
  1: label "New password" | Your new password
  2: label "Confirm password" | The same password again
  3: list | The rules, each ticked as you meet it
  4: button "Update password" | Saves it
```

```shot gs-sign-in
open: /login
ground: person serge
do:
  - click: button "Enter workspace"
  - fill: label "Email" = {email}
  - fill: label "Password" = {password}
crop: .login-card
marks:
  1: label "Email" | Your email
  2: label "Password" | Your password
  3: button "Sign in" | Signs you in
  4: button "Forgot password?" | When you have forgotten it
  5: button "Quick PIN" | Sign in with a Quick PIN instead
```

```shot gs-forgotten-password
open: /login
ground: person serge
do:
  - click: button "Enter workspace"
  - click: button "Forgot password?"
  - fill: label "Email" = {email}
crop: .login-card
marks:
  1: label "Email" | The email you sign in with
  2: button "Send reset link" | Sends you a link to choose a new password
```

```shot gs-two-step
open: /login
ground: authenticator carine
do:
  - click: button "Enter workspace"
  - fill: label "Email" = {email}
  - fill: label "Password" = {password}
  - click: button "Sign in"
  - wait: dialog "Two-step verification"
crop: .login-card
marks:
  1: [role="group"][aria-label="One-time code"] | The six-digit code from your app
  2: button "Verify" | Checks the code and signs you in
  3: button "Lost your phone?" | Use a recovery code instead
```

```shot gs-find-your-way
open: /
as: serge
device: desktop
crop: viewport
sources: client/src/app/layout/app-shell.tsx, client/src/app/layout/ribbon.tsx, client/src/app/layout/icon-rail.tsx, client/src/app/layout/env-switcher.tsx, client/src/components/lang-toggle.tsx
marks:
  1: navigation "Workflow" | The ribbon: your work, by workflow
  2: navigation "Monitor areas" | The areas of the workflow you picked
  3: navigation "Shortcuts" | The rail
  4: button "Search" | Search
  5: group "Data environment" | LIVE and TEST
  6: [data-lang-toggle] | Your language
  7: [aria-label^="Account:"] | Your account
```

```shot gs-find-your-way-phone
open: /
as: serge
device: phone
crop: viewport
sources: client/src/app/layout/app-shell.tsx, client/src/app/layout/mobile-nav.tsx, client/src/components/quick-actions.tsx
marks:
  1: button "Search" | Search
  2: nav[aria-label="Primary"] | The six workflows
  3: button "Quick actions (drag to move)" | Quick actions
```

```shot gs-worksheet
open: /operations/transit-orders/5e0a11ed-7e1e-4c00-8a11-0000000d0002
as: brice
device: desktop
crop: viewport
sources: client/src/components/worksheet
marks:
  1: button "Send to Client" | The main button: the next step
  2: button "View" | The paper as it prints
  3: button "Request Unlock" | Asks to open it again
  4: button "Transit order actions" | Everything else
```

```shot gs-search
open: /
as: serge
do:
  - press: Control+k
  - fill: textbox "Search pages, tabs, records and actions" = leave
  - wait: 1200
crop: modal
sources: client/src/components/command-palette.tsx
marks:
  1: textbox "Search pages, tabs, records and actions" | What you are looking for
  2: group "Pages" | Results, grouped by kind
  3: group "Help" | Sections of this guide
```

```shot gs-live-test
open: /
as: serge
env: live
do:
  - desktop click: button "TEST"
  - phone click: [aria-label^="Data environment:"]
  - wait: dialog "Switch to TEST?"
crop: modal
sources: client/src/app/layout/env-switcher.tsx
marks:
  1: button "Switch to TEST" | Reloads Praxis in TEST
  2: button "Stay in LIVE" | Stays where you are
```

```shot gs-notifications
open: /
as: serge
do:
  - click: button[aria-label^="Notifications"]
  - wait: dialog "Notifications"
crop: viewport
sources: client/src/components/notification-bell.tsx
marks:
  1: button[aria-label^="Notifications"] | The bell
  2: link "View all notifications" | Every notification
```

```shot gs-account-menu
open: /
as: serge
do:
  - click: [aria-label^="Account:"]
crop: viewport
sources: client/src/app/layout/app-shell.tsx
marks:
  1: menuitem "My security" | Your password, passkeys and Quick PIN
  2: menuitem "Lock screen" | Locks the screen while you are away
  3: menuitem "Sign out" | Ends your session on this device
```

```shot gs-lock-screen
open: /
as: serge
do:
  - click: [aria-label^="Account:"]
  - click: menuitem "Lock screen"
  - wait: button "Unlock"
crop: viewport
sources: client/src/features/auth
marks:
  1: label "Password" | Your password
  2: button "Unlock" | Back to where you were
  3: button "Not you? Switch account" | Someone else signs in
```

```shot gs-help-center
open: /help
as: serge
do:
  - wait: list "Folders"
crop: viewport
marks:
  1: searchbox "Search Help" | Search the whole guide
  2: link "Videos" | The training videos, in the same folders
  3: ul[aria-label="Folders"] a:has-text("Getting Started") | The first things to read
  4: ul[aria-label="Folders"] a:has-text("Monitor") | A family of the top bar
```

```shot gs-help
open: /
as: serge
do:
  - desktop press: ?
  - phone click: button "Quick actions (drag to move)"
  - phone click: button "Help"
  - wait: dialog "Help"
  - wait: 1200
crop: viewport
sources: client/src/features/help, client/src/components/quick-actions.tsx
marks:
  1: label "Search Help" | Search the whole guide
  2: button "Ask" | A short answer, with its sources
  3: region "For This Screen" | The guide for the screen you are on
  4: link "Open Help Center" | Every chapter
  5: [role="dialog"] button:has-text("Report a Problem") | Tell the Praxis team
```
