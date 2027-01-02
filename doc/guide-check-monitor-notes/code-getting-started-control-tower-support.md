# Getting Started, Control Tower, Support & Feedback, compared with the code

Read from the code only: nothing was tried in a browser. Line numbers are those of the English chapter unless marked FR.
"FR: same" means the French chapter says the same wrong thing at the line given. Short paths: `C/` = `client/src/`, `S/` = `src/modules/`.
Importance: [A] a first-timer gets stuck or is misled, [B] confusing, [C] small.

---

# 1. Getting Started (`doc/manual/getting-started.md`)

## Wrong in the article

**G1 [A] Line 54 to 57: signing in on a device Praxis already knows.**
Says: press **Enter workspace**, type your **Email**, your **Password**, press **Sign in**. True only on a device that knows nobody. On a known device the window opens by itself, greets "Welcome back, <first name>", has no **Email** box, and shows the quickest way first (passkey, then Quick PIN, then password). The password is behind **Use Password**.
Evidence: `C/features/landing/landing-page.tsx:80-90`; `C/features/auth/sign-in-panel.tsx:626`, `:652-658`, `:805-806`, `:963`. FR: same (l.58-61).
Add after step 4:
> On a device that already knows you, the window opens by itself and says **Welcome back** with your first name. Your email is not asked for. It offers your quickest way in first: your passkey, then your Quick PIN, then your password. To use another way, press **Use Password**, **Use PIN** or **Use Passkey** under it (the last one can carry the name of your device's own system, such as **Use Face ID**). If the name is not yours, press **Not you?** and sign in with your own email.

FR names: « Utiliser le mot de passe », « Utiliser le code PIN », « Ce n'est pas vous ? ».

**G2 [A] Line 57: "Praxis opens on your home screen".**
After a password or a PIN, a window **One touch next time** can come first, on any device able to hold a passkey that has none. It must be answered to go on.
Evidence: `C/features/auth/sign-in-panel.tsx:349-361`, `:620`, `:1075-1078`. FR: same (l.61).
> 5. If **One touch next time** opens, press the **Set up** button to sign in with your fingerprint, your face or your screen lock from now on, or **Not now** to go on. **Not now** hides the question on this device for a week.

FR names: « La prochaine fois, en un seul geste », « Plus tard ».

**G3 [B] Lines 79 to 82: the two-step code.**
Says: type the code, then press **Verify**. The code is sent by itself at the sixth digit. **Verify** is needed only for a recovery code, or if nothing happens. The code is also not asked for every time if the person chose once a day or once a month on that device.
Evidence: `C/components/ui/otp-input.tsx:40`; `S/security/app_user/app_user.service.js:464-465`. FR: same (l.87-89).
> 4. Praxis checks the code as soon as you type the sixth digit. If nothing happens, press **Verify**.

And for the Tip, line 84: "Each recovery code works once. Press **Verify** after typing it. **Use a code from the app** goes back to the six digits."

**G4 [B] Lines 106 to 107: "press Quick PIN to use it".**
**Quick PIN** is a tab only on a device that knows nobody. On a known device the button is **Use PIN**. The PIN is four digits and is sent by itself at the fourth.
Evidence: `C/features/auth/sign-in-panel.tsx:656`, `:754`, `:892`. FR: same (l.115-116).
> - **A Quick PIN**: four digits that work on every device. In the sign-in window, press **Quick PIN**, or **Use PIN** on a device that already knows you, and type it. It is sent as soon as you type the fourth digit.

**G5 [A] Line 320: unlocking the screen.**
Says: type your **Password** and press **Unlock**. If you have a passkey or a PIN, the lock screen leads with that, and no password box shows until you press **Use Password**.
Evidence: `C/features/auth/sign-in-panel.tsx:658`, `:742`, `:779`, `:826`. FR: same (l.350).
> 3. To come back, use the way it offers first: touch your passkey, or type your Quick PIN. To type your password, press **Use Password** if there is no **Password** box, type it and press **Unlock**. You are back where you left off.

**G6 [A] Lines 310 to 320: nothing says the screen locks by itself.**
A first-timer meets this every day. It locks after one hour without activity; after eight hours it locks at the next pause of ten minutes.
Evidence: `C/lib/session-clock.ts:5-11, 30-32`; `src/config/env.js:449`; warnings `C/app/auth/auth-context.tsx:502, 522`. FR: same (silent).
> The screen also locks by itself after an hour without activity. Two minutes before, Praxis asks **Still there?**: move the mouse or press a key. Eight hours after you signed in, it locks the next time you stop for ten minutes, never while you are working. Your work is still there when you unlock.

**G7 [B] Line 35: "Passwords don't match." cannot be met.**
**Update password** stays grey until every rule in the list is ticked, including "Passwords match".
Evidence: `C/features/auth/reset-password-page.tsx:47`, `:221`, `:248`. FR: same (l.39).
Replace the row by:
> | **Update password** cannot be pressed | One of the rules in the list is not met yet. | Read the list under the two boxes and finish the rule that is not ticked. |

**G8 [B] Lines 20 to 21: the invitation link.**
The button reads **Set My Password**, not "Set my password". The link also ends after 3 days, which the chapter does not say.
Evidence: `S/security/app_user/app_user.service.js:80`, `:1169`, `:1154`. FR: the button is right (l.22); the 3 days are missing there too.
> 1. Open the email inviting you to activate your account, and press **Set My Password**. The link works once, for 3 days, and only until a newer invitation is sent.

**G9 [B] Lines 242 to 244: a result under **Tabs** does not open.**
Pressing one asks "Which … ? Type a name or number…", then lists records under **Open on this tab**.
Evidence: `C/components/command-palette.tsx:367-371`, `:302`, `:484`. FR: same (l.264-266).
> A result under **Tabs** is a part of a record, so search asks which record first. Type its name or number and press it: it opens on that tab.

**G10 [B] Lines 293 to 295: the bell.**
"You're all caught up." does not mean "nothing new". The list keeps your eight latest notifications, read or not; the sentence shows only when you have none at all. **Mark all read** shows only when something is unread.
Evidence: `C/components/notification-bell.tsx:199`, `:302`, `:323-325`; `S/notification/notification.repo.js:72`. FR: same (l.321-324).
> 1. Press **Notifications** (the bell) at the top. Your eight latest notifications open, read ones too. **You're all caught up.** shows when you have none.
> 2. Press a notification to open what it is about. **Mark all read** shows while something is unread, and clears the count on the bell.

**G11 [C] Line 123: the three dots.** They also show whenever the row has more than four entries, not only when there is no room. Evidence: `C/app/layout/ribbon.tsx:228`. FR: same (l.132).
> The three dots at the end list every one.

**G12 [C] Line 124: Edit shortcuts.** It leaves the page and opens **My Appearance**; at most ten areas. Evidence: `C/app/layout/icon-rail.tsx:246-248`; `C/app/layout/rail-model.ts:38`. FR: same (l.133).
> Press **Edit shortcuts** to choose what it holds, up to ten areas: it opens [My Appearance](/workspace/my-appearance).

**G13 [C] Line 94: "Several sign-ins failed in a row".** It is ten failed sign-ins (five wrong codes) within 15 minutes from the same internet connection, so a colleague's mistakes count too. Evidence: `src/shared/http/rate-limit.js:50, 278, 281`. FR: same (l.102).
> | … | Many sign-ins failed from your office's internet connection in the last 15 minutes, yours or a colleague's. | Wait up to 15 minutes, then try again. |

**G14 [C] Line 130: what your name opens.** The list is incomplete; see "Nobody explains".

**G15 [C] Lines 301 to 302: a request still waiting.** At 48 hours the CEO is told as well. Evidence: `src/services/workflow/approval-reminders.js:31-32, 144-147`. FR: same (l.329-330).
> If the request is still waiting a day later you are reminded once, and after two days the CEO is told.

**G16 [C] Lines 404, 418: Finished.** A video counts as finished past 90% of it, with at least half of it really played. Evidence: `S/help/help-video-views.repo.js:18-42`. FR: same (l.447-448, 463). "Watched almost to the end" is enough.

**French only.** FR l.40 and l.41 give two messages in English with no French beside them, although the app shows them in French:
« Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre. » and « Le mot de passe ne doit pas contenir la partie de votre adresse e-mail qui précède le @. » (`C/lib/i18n-dict.ts:49808`, `:51317`).

## Missing from the article

Messages a first-timer will plausibly meet. None is in the English or the French chapter.

Sign In, **Messages You May See**:

| Message | What it means | What to do | Evidence |
|---|---|---|---|
| Enter your full email address, like you@company.com. | The email is not complete. | Type all of it, with the part after the @. | `sign-in-panel.tsx` (emailReady) |
| Too many failed attempts. Try again in 30 seconds. | The password was wrong more than five times for your account. The wait grows each time, up to 15 minutes. | Wait the time it says, or press **Forgot password?**. | `app_user.service.js:306-320, 352` |
| That PIN isn't right. 2 attempts left before your Quick PIN is switched off. | The PIN is wrong. | Try again, or press **Use Password**. | `app_user.service.js:2195` |
| Too many wrong PINs: your Quick PIN is now off. Sign in with your password, then set a new one. | The PIN was wrong too often, so it stopped working on every device. | Sign in with your password, then make a new PIN in My Security. | `app_user.service.js:2194` |
| There's no Quick PIN on this account. Sign in with your password, then set one up in My security. It works on every device. | You have not made a PIN yet. | Use your password. | `sign-in-panel.tsx:166` |
| Invalid or expired 2FA challenge | You left the code window open more than five minutes. | Press **Back** and sign in again. | `app_user.service.js:71, 398` |

Your Invitation:

| Message | What it means | What to do | Evidence |
|---|---|---|---|
| Reset link needed | The page was opened without the link of an email, or the link was cut. | Open the newest email again and press its button. | `reset-password-page.tsx:125-130` |
| Too many attempts. Please wait a few minutes and try again. | The page was tried too often. | Wait a few minutes. | `reset-password-page.tsx:77` |
| Can't reach the server. Check your connection. | Your device is not connected. | Check your connection. | `reset-password-page.tsx:79` |

Find Your Way, a page you may not open (the chapter explains **Page Not Found** only, line 141):
> When a link leads to a page outside your access, the page says so, such as **Payroll is not part of your access**. Press **Request Access** to ask for it, or **Go Back**. The button then reads **Request Sent**, and your request is a ticket in [Support & Feedback](/support). It goes to the Praxis team, so tell your own administrator too: they give the access.

Evidence: `C/features/access/no-access-page.tsx:73-99, 109, 137, 155`. FR: « Demander l'accès ». A page can also say **… is switched off for your company** (`switched-off-page.tsx:28`): nobody in the company can open it.

Others:

| Message | What it means | What to do | Evidence |
|---|---|---|---|
| Your access permissions have been updated. Reload to apply changes. | An administrator changed what you can open. | Save what you are typing, then press **Reload**. | `app/layout/access-banner.tsx:55-68` |
| Still there? This screen locks in 2 minutes. Move the mouse or press a key to stay signed in. | Nobody has touched Praxis for almost an hour. | Move the mouse. | `auth-context.tsx:502` |
| This session was ended from another device or by an administrator. Sign in to continue. | You, or an administrator, signed this device out. | Sign in. If it was not you, change your password. | `lock-screen.tsx:88` |
| Nothing matches "…". (search) | No page, record or action you can open has these words. | Try fewer words, or the number of the file. | `command-palette.tsx` |
| Some records may be missing: the search took too long. Try again in a moment. | Search stopped before the end. | Search again. | `command-palette.tsx:507` |

## Nobody explains

Ready to paste, in the order a first-timer meets them.

1. **Your account menu** (press your name; `app-shell.tsx:530-625`), only four of its entries are named:
   > | Entry | What it does |
   > |---|---|
   > | **My HR** | Your leave, your payslips and your file |
   > | **My Signature** | The signature you put on documents |
   > | **My security** | Your password, passkey, Quick PIN and devices |
   > | **My appearance** | Your shortcuts and how Praxis looks for you |
   > | **Install app** | Puts Praxis on this device like an app. Not shown once it is installed |
   > | **Share the App** | Gives a colleague the address of Praxis |
   > | **Report a Problem** | Writes to the Praxis team |
   > | **Reload App** | Loads Praxis again. **New** beside it means a newer version is ready |
   > | **Row Density** | How tall the rows of your lists are |
   > | **Lock screen**, **Sign out** | See [Lock and Sign Out](#gs-lock-sign-out) |
2. **The sun or moon button**, top bar (`components/theme-toggle.tsx:29`): "Press it to change Praxis from light to dark. On a phone it is **Theme**, in your account menu."
3. **Clock In, after you press it** (`components/clock-punch.tsx:66, 203-219`): "Once you clock in, the button shows the time you have worked. Press it to clock out, and confirm. **Undo** shows for two minutes in case you pressed it by mistake. After that you cannot clock in again until tomorrow."
4. **The menu button on a phone** (**Open menu**, three lines, top left; `app-shell.tsx:1113`): "It lists every area you can open, as the six workflows at the bottom do."
5. **The pin at the end of the ribbon** (**Collapse the ribbon** / **Keep the ribbon open**; `ribbon.tsx:497`): "Press it to hide the ribbon and gain room. Press it again to keep the ribbon in view."
6. **The link at the right of the page row**, such as **Finance Overview** or **All Documents** (`ribbon.tsx:317-329`): "It takes you back to the first page of the area."
7. **Search before you type** (`command-palette.tsx:289, 311, 317`): "Search opens on **Recent searches** and **Jump to**, the pages people open most. When your company has Praxis AI on, **Ask Praxis AI about** and your words sends the question to Praxis AI."
8. **Pull to refresh** on a phone (`app-shell.tsx:834-838`): "Pull the screen down from the top to read its data again."
9. **The refresh ring's keys**: "`Alt+R` reads the data again. `Alt+Shift+R` reloads Praxis." (`nav-refresh.tsx:165-166`)
10. **"Signing unlocked" with a countdown and End now** (`signing-window-badge.tsx`): "You proved who you are to sign a document, and you can sign others for five minutes without doing it again. Press **End now** when you have finished."
11. **The dot on My Notes** (`quick-actions.tsx:118`): "You have a note about the record on the screen."
12. **Back to Help, the cross beside it** (`features/help/back-to-help.tsx:53`): "Press the cross when you no longer need it."
13. **In an article**: "Press a picture to see it larger. **On This Page** lists its parts." (`guide-body.tsx:352`)
14. **In a video** (`video-player.tsx`): "**Chapters** and **Transcript** sit beside the video: press a line to play from there. **Open This Screen** opens the screen being shown. **Copy Link at This Moment** copies an address that opens the video at that second, to send to a colleague." The chapter names that last button only in the task for people with the Viewers right (line 415), so most readers never see it.

## The screen is wrong

| Screen | It says | It should say | Where |
|---|---|---|---|
| Control Tower passkey card, and My Security | "Your session locks every two hours." | The session locks after one hour without activity, or after eight hours at the next pause. French is wrong too. | `features/security/passkey-nudge.tsx:84`, `features/security/my-security.tsx:790`, `i18n-dict.ts:50270, 51384`; the rule `lib/session-clock.ts:5-11` |
| A page outside your access | "ask for it and an administrator can grant it", then **Request Access** writes only to the Praxis team. No administrator of the company is told. | Say who receives it, or tell the company's administrators. | `features/access/no-access-page.tsx:73, 129`; `S/dashboard/support/support.service.js:96` |
| The bell | "You're all caught up." also when the list could not be loaded | "Your notifications could not be loaded. Try again." | `components/notification-bell.tsx:200-201, 323` |
| The bell, **Mark all read** | Nothing at all when it fails | A short message | `notification-bell.tsx:243` |
| Two-step code | "Invalid or expired 2FA challenge" | "This step has expired. Sign in again." (the French is already right) | `app_user.service.js:398` |
| Refresh ring | "Offline : will refresh when the connection returns": a long dash, against the house rule. French too. | "Offline: it will refresh when the connection returns" | `app/layout/nav-refresh.tsx:417`, `i18n-dict.ts:27180` |
| Search | "Records could not be searched just now : pages and actions still answer." same dash | "… just now. Pages and actions still answer." | `components/command-palette.tsx:500` |
| Refresh ring menu | "Throws the tab away and boots again" is jargon | "Loads Praxis again from the start" | `app/layout/nav-refresh.tsx:366` |
| Account menu | "My security", "My appearance", "Install app" beside "My Signature", "Share the App", "Reload App" | One style: My Security, My Appearance, Install App, Lock Screen, Sign Out | `i18n-dict.ts:55-66` |
| TEST banner | **Switch to live**; the window after it says **Switch to LIVE** | **Switch to LIVE** in both | `app/layout/env-switcher.tsx:260` |

---

# 2. Control Tower (`doc/manual/control-tower.md`)

## Wrong in the article

**C1 [A] Lines 21 to 30: where Meeting View is.**
Listed among the parts of the top, beside **Operations Files** and **Invoices**. It is under the filters, on the right, above the map.
Evidence: `C/features/dashboard/index.tsx:227-245`. FR: same (l.29).
> | **Meeting View** | Under the filters, on the right. The tower full screen, for a meeting ([Meeting View](#ct-meeting-view)) |

Line 190 then reads: "Press **Meeting View**, under the filters on the right."

**C2 [A] Line 93: "It reads again by itself".**
Not while you look at it. Nothing reads the map on a timer; only Meeting View has one, which you switch on. It is read when you open the screen, when you come back to the window, and when you refresh.
Evidence: `C/features/dashboard/use-control-tower.ts:224-231` (no interval), `C/lib/query-client.ts:70-72`, `C/features/dashboard/components/meeting-mode.tsx:74`. FR: same (l.95, « Elle s'actualise d'elle-même »).
> | **Updated** | When the map last changed. It is read again when you come back to this window. To read it now, press the refresh ring in the rail, or pull the screen down on a phone |

**C3 [A] Line 71: Clear on a phone.**
Says "**Clear** empties them". It empties the form only: nothing changes until you press **Apply Filters**. **Reset**, on the line of filters, clears everything at once and is not named.
Evidence: `C/features/dashboard/components/tower-filters.tsx:138-145`, `:402-412`, `:549-554`. FR: same (l.73).
> **Clear** empties the form: press **Apply Filters** after it. To clear every filter at once, press **Reset** on the filters line. It shows once a filter is set.

**C4 [A] Lines 149 to 158: choosing four figures.**
Steps 2 and 3 fail for anybody who already has four: the other figures are grey until one is taken out. **Restore Role Default** only refills the four places and still needs **Apply**; **Clear My Choice** saves at once, closes the window, and shows only if you had made a choice.
Evidence: `C/features/dashboard/components/kpi-picker.tsx:92`, `:127-138`, `:157`, `:162`, `:183`. FR: same (l.161-170).
> 2. Your four places are at the top, left to right. When all four are taken, press `✕` on one first: the others cannot be pressed until there is room. `←` and `→` move a figure.
> 3. Type in **Search metrics…** to find a figure, and press it to add it.
> 4. Press **Apply**. It can be pressed once you have changed something. The band changes for you only.
>
> **Restore Role Default** puts back your role's figures: press **Apply** to keep them. **Clear My Choice** forgets yours and closes the window at once. It shows only when you have made a choice.

**C5 [B] Lines 206 to 208: the Getting started list.**
Says it takes the place of the map and the list. The filters, **Meeting View**, the KPI band and the **Briefing** are also absent, so a first-timer reading the rest of the chapter finds none of it.
Evidence: `C/features/dashboard/index.tsx:219-223, 289, 313`. FR: same (l.224-228).
> A **Getting started** list takes the place of the map, the filters, your figures and the Briefing: six steps, each marked **Done** or **To do**, with how many are done beside the title. They are: create a client, invite them to the portal, open the first operations file, set the treasury accounts, connect the mailbox, invite the team. Press a step to do it.

(`S/dashboard/dashboard/dashboard.service.js:279-287`.)

**C6 [B] Line 132: "Press a file to select it on the map".**
A file in **Not on the Map** has no line to select. Pressing it opens its itinerary in place of **Live Shipments**, higher up the screen; pressing it again closes it.
Evidence: `C/features/dashboard/index.tsx:258-283`. FR: same (l.138).
> Press a file to open its itinerary beside the map, in place of **Live Shipments**. Press it again to close it.

**C7 [B] Line 181: Recent Activity.**
Ten actions a page, with **Previous** and **Next** (not only arrows). Press an action to read its details.
Evidence: `C/features/dashboard/components/recent-activity.tsx:193, 310-325`; `use-my-audit-feed.ts:72`. FR: same (l.195).
> Ten show at a time: press **Next** for older ones and **Previous** to come back. Press one to read its details. **Sensitive** marks an action about security, access or private information.

**C8 [C] Line 63: the small labels.** On a computer at most four show, then **+2 more** and so on. `tower-filters.tsx:495-505`. FR: same.

**C9 [C] Line 50 and 90: one thing, three names.** The filter says **Land**; the legend, the itinerary and the line's small window say **Road corridor**, and **Rail** is **Rail corridor** there. `tower-filters.tsx:50`, `mode-icons.tsx:95-101`. FR: « Route » and « Corridor routier ».
> Under the map, road is called **Road corridor** and rail **Rail corridor**.

**C10 [C] Line 32: the passkey card.** Its title is **Unlock with one touch instead**, and its button is **Show me where**, which opens My Security. `passkey-nudge.tsx:81-102`. FR: same; « Me montrer où ».
> A card, **Unlock with one touch instead**, may ask you to add a passkey. Press **Show me where** to add one, or **Dismiss** to hide the card.

## Missing from the article

- **How a leg speaks in the itinerary** (after line 107; `itinerary-panel.tsx:39-42, 61-96`, `leg-labels.ts`):
  > | On a leg | What it means |
  > |---|---|
  > | **Planned**, **In progress**, **Completed**, **Blocked**, **Cancelled** | Where the leg is |
  > | **Left**, **Arrived** and a date | It happened that day |
  > | **Due out**, **Due in** and a date | It is planned for that day |
  > | **Reference Point** | The place is a point near the real address |
  > | **Unverified** | The place is known, but nobody has checked it yet |
  > | **No Location** | The place has no position, so the leg cannot be drawn |
  > | **not set** | No place was given |
  > | **Optional** | This leg may not be needed for the file |
- **The itinerary when there are no milestones** says **No milestone yet** (`itinerary-panel.tsx:152`).
- **The counts at the end of the legend**: "**facility only** counts the files whose work is done in one place. **need a location** counts the files missing a place." (`map-legend.tsx:55-79`)
- **Pointing at a line** shows a small window with the file, the route, the stage and the date it is due (`shipment-map.tsx:614-621`, `map-tooltip.tsx`).
- **The note under the Briefing**: **Live from the Control Tower.** in LIVE (`briefing.tsx`, `i18n-dict.ts:413`). Only the TEST one is in the table, line 220.
- **Messages**:

| Message | What it means | What to do | Evidence |
|---|---|---|---|
| No plottable routes. A file needs a verified origin and destination to be drawn. | No open file here has two checked places. | Look under the map, in **Not on the Map**. | `shipment-map.tsx:610` |
| No filters: showing everything | On a phone: no filter is set. | Nothing. | `tower-filters.tsx:398` |
| Couldn't load recent activity. | Your actions could not be read. | Press **Retry**. | `recent-activity.tsx:268` |

## Nobody explains

- **Refreshed 09:12**, in Meeting View: "The time the screen was last read. It changes when you press **Refresh Now**, and every two minutes with auto-refresh on." (`meeting-mode.tsx:121`)
- **All open operations files**, under **Operations Meeting**: "No filter is set, so the meeting looks at everything." (`index.tsx:104-106`)
- **1 active / 2 active**, in the phone's filters: "How many filters are set." (`tower-filters.tsx:535`)
- **The headings in Your KPI Band** (Money, Operations, Fleet & Warehouse, Sales & Procurement, Human Capital): "Figures are grouped by kind of work. You see only the groups you can open." (`i18n-dict.ts:497-501`)
- **The figures themselves.** The small line under each says what it counts, but some words are not explained anywhere in the chapter. Ready to paste:
  > **MTD** means since the first day of this month. **DSO** is how many days, on average, your clients' unpaid invoices have been waiting. **SLA** marks the share of files that arrived on time. **Dwell** is the days between arrival and delivery. **PO** is a purchase order. **ETA** is the arrival planned, **ATA** the day it really arrived.

  (`i18n-dict.ts:404-530`)

## The screen is wrong

| Screen | It says | It should say | Where |
|---|---|---|---|
| Map | **Updated** keeps its old time when a refresh finds nothing changed, so the map looks older than it is (read in the code, to confirm in the browser) | The time of the last reading | `map/shipment-map.tsx:111-118, 235`; `use-control-tower.ts:253-267` |
| Filter and legend | **Land** in the filter, **Road corridor** in the legend, for the same thing | One word, **Road** | `components/tower-filters.tsx:50`, `mode-icons.tsx:98` |
| Map with nothing to draw | "No plottable routes. A file needs a verified origin and destination to be drawn." ("plottable" is jargon) | "No route to draw. A file needs a verified origin and destination." | `map/shipment-map.tsx:610` |
| KPI band | "On-time Delivery" under "Dossiers with an ETA and an ATA"; everywhere else the word is operations files | "Operations files with a planned and a real arrival" | `i18n-dict.ts:405` |
| KPI band | "Stock Value: Own stock at cost, awaiting a valuation source" speaks of how it is built | "Own stock at cost" | `i18n-dict.ts:530` |
| Passkey card | "Your session locks every two hours" | See chapter 1 | `passkey-nudge.tsx:84` |

---

# 3. Support & Feedback (`doc/manual/support-feedback.md`)

## Wrong in the article

**S1 [A] Line 137: replying to a closed ticket opens it again.**
The chapter says only "Your answer is added to the ticket". When the ticket is **Resolved** or **Declined**, a reply puts it back to **New** and the Praxis team is told it is open again. This is what a first-timer needs when a fix did not work, and nothing says it.
Evidence: `S/dashboard/support/support.service.js:169-178`. FR: same (l.145-146).
> If the ticket was **Resolved** or **Declined**, your reply opens it again: its status goes back to **New** and the Praxis team sees it. Do this when the fix did not work. There is no need for a second ticket.

Line 113 also changes: **New** = "Sent, or opened again by a reply. The Praxis team has not taken it up yet".

**S2 [A] Lines 119 and 123: who is told.**
Says "the person who raised the ticket". Everyone of the company who wrote in the ticket is told, by notification and by email. If none of them has an open account any more, the administrators are told.
Evidence: `src/services/platform/support.service.js:216-255, 313`. FR: same (l.124, 128).
> Everyone in your company who wrote in the ticket is told: the person who raised it, and each colleague who replied.

**S3 [A] Lines 149 to 152: the stars start at five.**
**Submit Rating** pressed without touching the stars sends five. A rating is given once for the whole company: **Rate the Fix** then goes away and it cannot be changed.
Evidence: `C/features/support/support-page.tsx:58`; `C/features/support/ticket-thread.tsx:235`. FR: same (l.161-164).
> 2. **Rate This Resolution** opens with five stars already lit. Press the star you mean, from one to five.
> 3. Press **Submit Rating**. Anyone in your company can rate, and only once: the rating cannot be changed after.

**S4 [B] Line 94: the Type column uses other words than the window.**
**Communication & Notifications** shows as **Comms**, **Something Else** as **Request**, **Billing & Account** as **Billing**, **Security & Access** as **Security**, **Data & Import** as **Data**.
Evidence: `C/features/support/support-api.ts:84-109`. FR: not a problem: the list says « Autre », « Communication », « Facturation », « Données » (`i18n-dict.ts:29575, 37400`).
> In the list the type is one short word: **Comms** is Communication & Notifications, and **Request** is Something Else.

**S5 [C] Line 66: "the last error Praxis met on it".** It is the last error Praxis met since you opened it, on whichever screen, with that screen's name. Evidence: `C/features/support/new-ticket-modal.tsx:62-79`. FR: same (l.68).
> The screen you were on, the browser you use and the last error Praxis met are sent with the ticket.

**S6 [C] Line 135: "see it full size".** It opens in a new tab of the browser. Evidence: `ticket-thread.tsx:92`. FR: same (l.142).

## Missing from the article

- **Everyone sees every ticket, so mind what you write** (after line 11 or under step 4). Nothing warns the reader, and **Security & Access** is a type:
  > Every colleague can read your ticket. Never write a password, a code, a salary or a private matter in it, and hide them on your screenshots.
  (`support.service.js:100-123`: the list is the whole company's.)
- **A reply needs words** (line 136): **Send Reply** stays grey with a screenshot alone, or while one is uploading. "Type at least a word, even when the screenshot says it all." (`ticket-thread.tsx:240`)
- **Access requests are here too**: "A ticket named **Access request:** … comes from the **Request Access** button of a page somebody could not open." (`no-access-page.tsx:80`)
- **A ticket can start from a mail**: in Mail, a message can be turned into a support ticket; the window opens with its subject and its text. (`features/comms/inbox/work/convert-pages.tsx:170-182`)
- **Forwarding has a limit of 20 colleagues at a time** (step 2, line 230): "Send to 20 colleagues at most at a time. Forward again for the others." (`packages/shared/schemas/feature-survey.js`, `LIMITS.forward`)
- **Who counts as an administrator** (line 226): the people with an administrator role, and the CEO. (`feature-survey.service.js:29, 123-135`)
- **Messages**:

| Message | What it means | What to do | Evidence |
|---|---|---|---|
| One of the screenshots is no longer available. Remove it and add it again. | The window stayed open for hours before you sent it. | Press **Remove** on the picture, add it again, then send. | `support.service.js:52, 72` |
| That upload did not go through. | A picture did not reach Praxis. | Press **Retry** on it. | `image-upload.tsx:106`, `use-upload.ts` |
| **Send Reply** cannot be pressed | There is no text yet, or a picture is still uploading. | Type a few words, or wait for **Upload complete**. | `ticket-thread.tsx:240` |
| Forwarded to 3 colleagues, who are told in their notifications and by email. | It worked. | Nothing. | `survey-modal.tsx:185-187` |
| No colleague matches your search. | Nobody with an open account has this name or email. | Check the spelling. | `survey-modal.tsx:226` |
| This questionnaire is closed: it no longer takes answers. | It was closed while you were answering. | Nothing. | `feature-survey.service.js:85` |
| It no longer takes answers. | You opened the link of a closed questionnaire you never answered. | Nothing. | `survey-modal.tsx:375` |

## Nobody explains

- **Retry**, **Cancel** and **Remove** under each picture: "**Cancel** stops a picture that is uploading, **Remove** takes it off the ticket, **Retry** sends it again." (`image-upload.tsx:98-117`)
- **"40% smaller than the original"** under a picture: "Praxis made the picture lighter so it travels faster. Nothing is lost that you can see." (`image-upload.tsx:126`)
- **Your Team**, in place of a name in a ticket: "A colleague whose name Praxis no longer has." (`ticket-thread.tsx:131`)

Everything else on this page (the four figures, search, questionnaires, statuses) is explained and agrees with the code.

## The screen is wrong

| Screen | It says | It should say | Where |
|---|---|---|---|
| **Rate This Resolution** | Opens on five stars, so a hurried press sends the best mark | Open with no star, **Submit Rating** grey until one is pressed | `support-page.tsx:58` |
| A resolved ticket | Nothing says a reply opens it again | A line above **Reply**: "Your reply opens this ticket again." | `ticket-thread.tsx:279` |
| Type of a ticket | **Something Else** in the window, **Request** in the list; **Communication & Notifications**, then **Comms** | The same word in both, as the French does | `support-api.ts:92-93, 107-108` |
| **Forward to Colleagues** | Lets you tick more than 20, then the server refuses | Say "20 at most" and stop there | `survey-modal.tsx:169-175`; `packages/shared/schemas/feature-survey.js` |
| Rating after a reopening | A ticket rated, opened again and resolved again can never be rated again | Offer **Rate the Fix** again | `ticket-thread.tsx:235`; `support.service.js:171-178` |

---

No English label without its French was found on the screens of these three chapters: every text looked up is in the dictionary. This was checked for the labels named above, not for every text of every file.
