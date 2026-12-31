# Smart Comms — manual matrix (standing, scripted)

> **SIGN-OFF PENDING.** No row is signed yet, and the programme is **not**
> allowed to claim §7.4.5 passed until somebody signs a column below. This is a
> voice product: a green CI proves the state machine, the aggregation and the
> media graph — it cannot hear a forklift, and it cannot ring a real phone.
>
> **First real-hardware attempt — 2026-09-20 (owner, Android ↔ desktop, two
> test accounts).** The media path worked — "for the few seconds I could
> actually talk and hear clearly" — but two defects blocked the run before a
> single row could be signed: no audible ring on a backgrounded or closed app
> (FN-2), and a call that dies with both devices gone holding both users busy
> for up to 30 minutes (FN-1). Both are fixed in the closing PR
> (`doc/SMART_COMMS_CALLS_FIELD_NOTES.md`); every row below stays `PENDING`
> until it is run on the fixed build and signed.

Derived from `doc/SMART_COMMS_CALLS_ENGINEERING_GUIDE.md` §3.7 (the standing
matrix), §5.7 (the PR-1 checklist) and §7.2/§7.4 (what PR-3 adds). The devices
are the guide's, not a convenience list:

| Column | Device | Why this one |
| --- | --- | --- |
| **A** | iPhone — the app installed to the home screen (a PWA, not a Safari tab) | the reference device for the corridor; both iOS quirks live here |
| **B** | Android — Chrome, installed to the home screen | the push tier and the notification actions that go with it |
| **C** | Desktop — Chrome | the desk half of the ring |
| **D** | Desktop — Safari | the second engine, and the one most likely to differ silently |

Every row is scripted: the steps are what to DO, and the expected result is what
to look for. A row is signed only when the tester has done it on that device and
can say what they heard or saw.

---

## 1. PR-3 — the noise filter (§4.4)

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| N1 | Stand within ~2 m of a running engine, a forklift or a loading bay, and dial. **Export the clip** (below) with the filter ON. | PENDING | PENDING | PENDING | PENDING |
| N2 | Same spot, same call, filter OFF (overlay switch) — export the second clip. | PENDING | PENDING | PENDING | PENDING |
| N3 | Listen to both clips back to back on headphones. **The after clip must be the yard with a voice on top of it, not a voice in a tunnel.** Subjective, and the whole point of the feature. | PENDING | PENDING | PENDING | PENDING |
| N4 | Toggle the filter mid-call, twice. The call must not drop, re-negotiate audibly, or go silent — only the background changes. | PENDING | PENDING | PENDING | PENDING |
| N5 | Set **Settings → Calls → My preference = Always off**, then dial. The overlay switch starts OFF; the company default does not override it. | PENDING | PENDING | PENDING | PENDING |
| N6 | Set **My preference = Follow the company**, have an administrator set the company default OFF, then dial. The call starts unfiltered; the default is being followed, not cached. | PENDING | PENDING | PENDING | PENDING |
| N7 | On a browser without AudioWorklet (or with the worklet blocked), dial. The call connects, the overlay says the filter is unavailable, and it says it in the user's language. | PENDING | PENDING | PENDING | PENDING |
| N8 | Run **Test Calls** and speak at the Sound step. Read `filter_strong`, `filter_strong_share` and `filter_strong_reason` of the result: does this phone use the stronger filter, and what does it cost it? Do it on the cheapest phone in use too. | PENDING | PENDING | PENDING | PENDING |
| N9 | Filter on, 5 minutes of talking beside a reversing truck or metal being struck. **The voice never crackles and has no gaps**, on the good phone and on the cheapest one. | PENDING | PENDING | PENDING | PENDING |

**The clip, so the listening check is reproducible:** export the same 30 seconds
from **Chat → the call's record** on the *other* device (`Call → transcript →
audio`), once per setting. The recording taps the RAW mic (see
`call-session.ts` — a certified transcript should be of what was said), so the
exported audio is the *unfiltered* side and proves nothing on its own; the
listening check is therefore done from the **receiving device's own recording**,
or with a second phone recording the earpiece. Whichever is used, say which in
the sign-off column.

---

## 2. PR-3 — the ring, on every channel (§4.6)

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| R1 | Call the device with the app **open and in the foreground**. The in-app ring shows the caller's name and counts down from 0:60. | PENDING | PENDING | PENDING | PENDING |
| R2 | Call the device with the app **open but hidden** (another tab/app in front). A system notification appears with **Answer / Decline**. | PENDING | PENDING | PENDING | PENDING |
| R3 | Tap **Answer** in the notification. The app comes to the front, the call is in progress, and both sides have audio. | PENDING | PENDING | PENDING | PENDING |
| R4 | **Force-quit the app**, then call it from the other device. (Since PR-4 the push goes at once, to every device — it should arrive within ~2 s. iOS: see R8.) | PENDING | PENDING | PENDING | PENDING |
| R5 | Android, closed app: tap **Answer** on the push. The app opens on the call and the media connects. | — | PENDING | — | — |
| R6 | **Expired push**: let a ring expire, then tap the stale notification. The app must show *"That call has already ended"* with a **Call again** button — never a ring for a call that is over. Tapping it dials. | PENDING | PENDING | PENDING | PENDING |
| R7 | Ring the same user on **two signed-in devices** at once. Both ring (seeing the ring on one does not silence the other — PR-4, A12). **Answer** on one; the other stops within ~2 s and says *"Answered on another device"*. | PENDING | PENDING | PENDING | PENDING |
| R8 | **iOS, closed app — documented as-is**: force-quit, then call. Expect NO ring on that device (a force-quit iOS PWA cannot be woken). The caller must see when the person was last seen (or "Not online right now") on their call screen rather than ringing into silence. Write down exactly what appeared. | PENDING | — | — | — |

---

## 3. PR-3 — ICE and network recovery (§4.4, §4.7)

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| I1 | On a call, background the app for 30 s (screen lock is the corridor version of this), then return. The call is still up, both sides still hear each other, and the timer has kept counting. | PENDING | PENDING | PENDING | PENDING |
| I2 | On a call, walk out of WiFi range so the phone drops to 4G. The quality dot may dip to Fair or Poor; **the call must not end**. Audio resumes within ~10 s. | PENDING | PENDING | PENDING | PENDING |
| I3 | On a call, lose all connectivity for 20 s (airplane mode), then restore it. The overlay says *"Reconnecting…"*, then the call either recovers or ends with the plain sentence — never a frozen timer with dead audio. | PENDING | PENDING | PENDING | PENDING |
| I4 | On a 4G corridor connection, hold a two-minute conversation while moving. No robot voice, no dropped syllables, no one talking over the other by more than ~half a second (this is what the `playoutDelayHint` is for). | PENDING | PENDING | PENDING | PENDING |

---

## 4. PR-1/PR-2 regressions on the same devices (§5.7)

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| G1 | Dial from the DIRECT header icon **and** from the InfoPane member row. Both work. | PENDING | PENDING | PENDING | PENDING |
| G2 | 30:00 → both ends hang up cleanly with the cap sentence; the call row is `ENDED(max_duration)` with an exact duration. | PENDING | PENDING | PENDING | PENDING |
| G3 | Callee already on a call → the dialer gets the busy sentence. | PENDING | PENDING | PENDING | PENDING |
| G4 | Kill the callee's network mid-ring → `NO_ANSWER` at 60 s. | PENDING | PENDING | PENDING | PENDING |
| G5 | Kill it mid-call → ICE restart, then the plain sentence if it truly cannot recover. | PENDING | PENDING | PENDING | PENDING |
| G6 | A 2-minute call produces a transcript and, for the caller, a summary draft to review and post. | PENDING | PENDING | PENDING | PENDING |
| G7 | `calls` flag off for the tenant → the dial affordance is absent and the API answers 403. | PENDING | PENDING | PENDING | PENDING |
| G8 | `call_recording` flag off → no consent banner, no recorder armed, the record routes 403. | PENDING | PENDING | PENDING | PENDING |

---

## 5. The two iOS quirks, as evidence (§4.8, §7.2)

The mitigations shipped in PR-1. These rows are the **scripted regression
checks** PR-3 adds — they exist to prove the mitigations still hold, on the
device where the quirks live.

| # | Script | A |
| --- | --- | --- |
| Q1 | Dial, and **force-quit the app while the mic permission prompt is still on screen**. Reopen the app and dial again. The mic prompt appears and the call connects — no silent, permanent loss of capture (WebKit bug 252465). | PENDING |
| Q2 | Start a call, put the phone down and do not touch it for longer than its screen-sleep time. Since 29/12/2026 a call holds the screen on (field note FN-6): the screen stays lit, turns **black with the time and a slider** after 20 seconds (on an Android phone after 8 on the earpiece, and after 60 on the loudspeaker or in a headset), and **both sides still hear each other**. Press the black screen with a palm: nothing happens. Slide: the controls are back. Record the iOS version. | PENDING |
| Q3 | Turn on Low Power Mode (some versions then refuse the lock) and start a call. Either the screen stays on as in Q2, or the call says once *"Keep the screen on during this call. When it goes dark, this phone stops the microphone."* Write down which. | PENDING |

---

## 5b. PR-4 — rings on every device, the engine, and the relay

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| P1 | App **open on the laptop** (C or D) and **closed on the phone** (A or B). Call that user: **both ring**. Answer on one; the other stops within 2 s. | PENDING | PENDING | PENDING | PENDING |
| P2 | App **closed everywhere**. Call: the phone buzzes about every 15 s (vibrating pattern on Android) until answered or 60 s. | PENDING | PENDING | — | — |
| P3 | Locked phone: **Answer** from the lock-screen notification. The app opens on the call and both sides hear each other (tap **Tap to hear** if it shows). | PENDING | PENDING | — | — |
| P4 | Locked phone: **Decline** from the notification. The caller sees *declined*; no call screen opens on the phone. | PENDING | PENDING | — | — |
| P5 | Open the app **mid-ring** (because the phone buzzed): the ring shows in the app. | PENDING | PENDING | PENDING | PENDING |
| P6 | Let a ring go unanswered with the app closed: the notification becomes *"Missed call — <name>"* (it does not stay pinned). Tap it: the conversation opens. | PENDING | PENDING | PENDING | PENDING |
| P7 | **Settings → Calls → This device**: every line is green on a set-up device, and **Send a test ring** rings it (on iPhone: the installed app only). | PENDING | PENDING | PENDING | PENDING |
| P8 | Mid-call, switch **Wi-Fi → 4G** (walk out of range, or turn Wi-Fi off). *"Reconnecting…"* may show; the call recovers within a few seconds of the new network, not ends (V6 has it in detail). | PENDING | PENDING | — | — |
| P9 | **Both** phones on **mobile data** (both relayed through TURN): the call connects and both hear each other. Then turn on **Relay-only calls** and repeat. | PENDING | PENDING | — | — |
| P10 | From a network that allows **only TCP 443** (a locked-down office or hotel Wi-Fi, or a laptop firewall that blocks everything else), place a call: it connects through `turns:` on 443. | — | — | PENDING | PENDING |
| P11 | Double-tap the dial icon quickly: one call rings, not two. | PENDING | PENDING | PENDING | PENDING |

---

## 5c. PR-6 — the call screens and privacy defaults (release gate H2)

**This section is the H2 release gate.** Recording stays off for every tenant
that has not turned it on (`comms.call_recording.enabled`, migration 14090), and
**no one may make it on-by-default for new tenants until every row here and in
§1–§5b is signed.** Turn recording on for the test tenant in Settings → Calls
before running S5–S8.

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| S1 | Desktop, working in any screen: a call arrives. The ring card is **top-right**, solid, and the page behind it is still usable (scroll, type). It shows the name, the photo, movement while it rings (still with reduced motion on), and large Decline / Answer, in the design chosen in Settings → Calls → Call Screen. | — | — | PENDING | PENDING |
| S2 | Phone: the ring card is **top-centre**; **Full screen** turns it into a solid full-screen ring; **Smaller** returns it. | PENDING | PENDING | — | — |
| S3 | Have the caller's conversation open when the call arrives: a ring strip sits at the top of the thread and **no** card appears — one Answer button on screen. Answer: the strip becomes the live strip (name, clock, mute, End call). | PENDING | PENDING | PENDING | PENDING |
| S4 | In a call, **Minimise**, then navigate to three other screens: the docked bar follows (name, clock, mute, open conversation, End call), and tapping it opens the full call screen again. | PENDING | PENDING | PENDING | PENDING |
| S5 | Recording on: while it rings the caller sees **Record This Call**, ticked. The ring says **This call is recorded.**, with what that means behind the ⓘ, and names no company; there is one Answer button. Answer: the same words stay on both sides for the whole call, on the call screen, the bar, the strip in the conversation and the lock screen. | PENDING | PENDING | PENDING | PENDING |
| S6 | Recording on: the caller unticks **Record This Call** while it rings. The ring changes to **This call is not recorded.**, on a locked phone too and without a second buzz. Answer: both sides read it all through the call; after hang-up there is no transcript and no summary draft, and the call record says it was not recorded. | PENDING | PENDING | PENDING | PENDING |
| S6a | In a call that is not recorded, the caller presses **Record This Call** at minute 2. Both hear two short notes, the phone at the ear included, and read **Recording started**, then **This call is recorded.** Nothing offers to stop it. The transcript opens with "Recording started at 02:00" and shows nothing missing before. | PENDING | PENDING | PENDING | PENDING |
| S6b | Recording on, callee's page opened before the update and not reloaded: the old button is refused with "Calls here are recorded. Reload into the new version, then press Answer.", and the reloaded page rings again. With such a page on an unrecorded call, the caller's **Record This Call** says that they have an old version open, that this call cannot be recorded, and to ask them to press Reload after it (the app's Reload ends a call). | — | — | PENDING | PENDING |
| S6c | Recording on, during V9: under *"<name> is calling"* it reads **Their call is recorded.** before Hold and Answer, and it changes when that caller unticks. Then V10, and the first caller presses **Record This Call** while they are on hold: you hear and read nothing of it until you switch back, and then two short notes and **Recording started**. | PENDING | PENDING |
| S7 | After a recorded call, in the pinned summary draft: edit a key point, remove a follow-up, change a due date (it reads dd/mm/yyyy). **Discard** asks first in the app's own red dialog. | PENDING | PENDING | PENDING | PENDING |
| S8 | Force a transcription failure (remove the vendor keys on the test server): the pinned draft and the call page both say the call **could not be transcribed**, not a blank summary. | PENDING | PENDING | PENDING | PENDING |
| S9 | Callee turns on **Do not disturb** (Settings → Calls). Caller dials: the call is refused at once with "not taking calls"; nothing rings anywhere. | PENDING | PENDING | PENDING | PENDING |
| S10 | Callee sets **Quiet hours** around now; a summary arrives inside them: it shows in the app, with no email and no push. | PENDING | PENDING | PENDING | PENDING |
| S11 | Callee turns on **Hide my last seen**: the caller sees online/offline but no "last seen" time. | PENDING | PENDING | PENDING | PENDING |
| S12 | A user without MOD-64 create, or on a tenant with calls off: **no** phone icon anywhere in chat; with calls off there is no Calls tab in Comms. | PENDING | PENDING | PENDING | PENDING |
| S13 | Light and dark theme, and with "reduce motion" on: ring card, call screen, bar and strips are solid (no blur), readable, and do not animate under reduced motion. | PENDING | PENDING | PENDING | PENDING |

---

## 5d. PR-7 — Test calls on real devices

Grant the Test right on Smart Comms to the tester's role first (Security →
Permission matrix, "T"). Each run counts against the tenant's 3 a day.

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| T1 | Comms → Setup → **Test calls** on a set-up device, reading the sentence aloud when asked: every step green, and **Copy report** pastes a readable report. | PENDING | PENDING | PENDING | PENDING |
| T2 | Block notifications for the site, run again: only step 4 is red, naming notifications. | PENDING | PENDING | PENDING | PENDING |
| T3 | Block the microphone, run again: step 5 red, steps 6 and 8 skipped (grey), the rest unaffected. | PENDING | PENDING | PENDING | PENDING |
| T4 | A role without Test sees no Test calls tab. After three runs in a day, the button is off and names the time the next run is available. | — | — | PENDING | — |
| T5 | Platform console → Health → **Calls pipeline** shows the day's check; a failing check (e.g. a wrong relay secret on staging) rings the console bell once, and its recovery once. | — | — | PENDING | — |

---

## 5e. The other side's microphone, and where the sound plays

**Nothing in this section has been run on a real device.** The mute signal is
covered by unit tests on both sides. The sound controls rest on how each
browser lists and routes audio devices, which a test runner cannot observe:
the unit tests pin the DECISIONS against the documented device lists
(`client/src/features/comms/call/audio-route.test.ts`), and these rows are the
only proof that a phone actually moves the sound.

| # | Script | A | B | C | D |
| --- | --- | --- | --- | --- | --- |
| M1 | In a call, the OTHER person taps **Mute**. Within about a second this screen says *"<name>'s microphone is muted"* under "Your microphone is on"; they unmute and the line goes. Repeat with the call minimised (docked bar) and from the call's own conversation (thread strip): both say *"Their microphone is muted"*. | PENDING | PENDING | PENDING | PENDING |
| M2 | The other person mutes, then this device loses its network for ~15 s (airplane mode) and comes back. After *"Reconnecting…"* clears, the muted line is correct, whichever way the other person changed it meanwhile. | PENDING | PENDING | PENDING | PENDING |
| M3 | With a screen reader on (VoiceOver, TalkBack, NVDA): the other person mutes and unmutes. The sentence is read out once each time, without stealing focus. | PENDING | PENDING | PENDING | PENDING |
| M4 | Hang up while the other person is muted, then call them again. The new call starts with no muted line. | PENDING | PENDING | PENDING | PENDING |
| A1 | **Android Chrome, nothing plugged in.** In a call the screen shows **Speaker / Earpiece** with Speaker selected, and the voice is on the loudspeaker. Tap **Earpiece**: the voice moves to the earpiece within about a second, the call does not drop, the timer keeps counting, the other side hears no gap longer than a moment. Tap **Speaker**: it moves back. Write down the Android and Chrome versions. | — | PENDING | — | — |
| A2 | Android: mute, then switch route. Still muted (the other side hears nothing and sees the muted line); unmute works on the new route. | — | PENDING | — | — |
| A3 | Android, recording on, **Yard noise filter** on: switch route twice mid-call, speaking before and after each switch. After hang-up the transcript has the words from before, between and after the switches, and the other side heard the filter keep working. | — | PENDING | — | — |
| A4 | Android, Bluetooth headset connected: a third choice **Headset** shows and is selected. Speaker and Earpiece each move the sound; Headset moves it back. Plug in a wired headset instead. On Android 12 and later, expect the same three choices with Headset selected. On Android 11 and below, expect the switch to disappear (that Chrome takes the earpiece off its list while a wired or USB headset is in). Either way the call carries on. Write down which you saw and the Android version. | — | PENDING | — | — |
| A5 | **iPhone (installed app and Safari tab):** no Speaker / Earpiece switch and no output chooser appear at any point in a call. | PENDING | — | — | — |
| A6 | If a switch does not take on a device (the line *"The sound could not be switched. It is still playing where it was."* appears): the call is still up, both sides still hear each other, and the sound is where it was. Write down the device. | — | PENDING | — | — |
| O1 | **Desktop with two output devices** (speakers and a headset): a **Sound Output** chooser shows, on System Default. Pick the headset: the voice moves to it and the call does not drop. Pick the speakers: it moves back. | — | — | PENDING | PENDING |
| O2 | Desktop with ONE output device: no chooser. Desktop Safari (no `setSinkId`): no chooser, whatever is plugged in. | — | — | PENDING | PENDING |
| O3 | Desktop: choose the headset, then unplug it mid-call. The voice comes back on the system default and the chooser shows System Default. | — | — | PENDING | PENDING |

---

## 5f. The repairs, the return and the hold of 29/12/2026 (field notes FN-5 to FN-7)

What only a real phone can show. Everything around these rows is tested with a
real socket server, a real database or real browsers in networks of their own
(`scripts/calls/prove-return.js`); how a phone treats its microphone, its screen
and its networks is not something a test runner can see. The owner runs these.

"On hold" means: the other person reads *"<your name> is busy"* with how long, and
hears soft chords. "Back by itself" means: no tap, and the sound is there again.

| # | Script | A | B |
| --- | --- | --- | --- |
| V1 | On a call, **leave the screen alone for 2 minutes** while the other person talks and listens. The screen stays on, black with the time and a slider after 8 s. Both sides hear each other all the way, and the slider brings the controls back. | PENDING | PENDING |
| V2 | On a call, hold the phone **against the cheek** for a minute, moving it about. No mute, no hang-up. | PENDING | PENDING |
| V3 | On a call, go to **another app for 30 s**, talking all the time, and come back. If the phone stops the microphone, the other person sees the hold within about 5 s and hears the chords, never silence and never "Reconnecting". If the phone lets it run, they go on hearing you. Back in Praxis, the call is back by itself within about 3 s. Write down which of the two happened. | PENDING | PENDING |
| V4 | On a call, **answer a phone call** (or a WhatsApp call), talk for 20 s, end it, and come back to Praxis. The other person sees the hold and hears the chords, and nothing of your other call. Afterwards the call is back by itself. Write down whether a button had to be pressed to give the microphone back. | PENDING | PENDING |
| V5 | On a call, **lock Praxis** (your menu → Lock screen). You both keep talking. The lock screen shows the time, Mute and End Call, and **no name**. Mute works. End Call ends it for both. | PENDING | PENDING |
| V6 | On a call, go **from Wi-Fi to mobile data** (turn Wi-Fi off), and back again. Both sides read "Reconnecting" for a moment and the sound is back by itself, within a few seconds of the new network. Do it once from the side that called and once from the side that was called. Write down how long the sound was gone. | PENDING | PENDING |
| V7 | On a call, **refresh the page** (B: pull down or the browser menu; A: close the app and open it again within 30 s). The call is back by itself, on both sides. On an iPhone Home Screen app one Allow for the microphone is the phone's own and is expected; nothing else is asked. | PENDING | PENDING |
| V8 | Refuse the microphone when Answer asks for it. **The ring stays**, with the reason. Allow it in the settings and press Answer again: the call connects. | PENDING | PENDING |
| V9 | While on a call, have a third person ring you. Nothing rings, your call shows *"<name> is calling"* with **Hold and Answer**, and they read that you are on another call. Do nothing: when they give up it reads *"<name> called"* and is a missed call with Call Back. | PENDING | PENDING |
| V10 | The same, and press **Hold and Answer**. The first person is on hold with the chords, and you hear the second. The switch icon moves you between the two. End one: you are back on the other. | PENDING | PENDING |
| V11 | On hold, listen to **the chords** for a full minute on this device, on the loudspeaker and with a headset. Soft, no crackle, no gap and no jump, and they stop as soon as the other person is back. | PENDING | PENDING |
| V12 | On a call, **turn the screen off with the power button** for a minute, then on again. The other person sees the hold, and the call is back by itself. Do it again for more than 5 minutes: the call ends, and both people have Call Back. | PENDING | PENDING |
| V13 | On a call on the phone, open Praxis on a computer. A line says you are on a call, with a **Continue Here** icon. One tap: the call goes on there and the phone lets go. | PENDING | PENDING |
| V14 | Recording on. Do V4 and V7 in one call, talking before, between and after. The transcript has all of it but the last two seconds before the refresh, nothing from the hold, and the two people's sentences in the right order. | PENDING | PENDING |

---

## 6. Sign-off

A row is only signed by a human who did it on the device in that column. Copy
this table into the PR thread, or edit it here, with the date and the iOS/Android
build numbers.

| Column | Device + OS build | Tester | Date | Result |
| --- | --- | --- | --- | --- |
| A | iPhone (installed PWA), iOS ______ | ______ | ______ | PENDING |
| B | Android Chrome, Android ______ | ______ | ______ | PENDING |
| C | Desktop Chrome ______ | ______ | ______ | PENDING |
| D | Desktop Safari ______ | ______ | ______ | PENDING |

**Rules for the signer, because this is the one gate a machine cannot hold:**

1. A row that was not done is `NOT RUN`, never `PASS`. An unrun row is a fact
   about the release; a false `PASS` is a fact about nothing.
2. "It worked on my phone" is not a result. Write what the other person heard,
   which sentence appeared, or which dot colour showed.
3. If a row fails, say so in the PR. A failing manual row is exactly what the
   matrix exists to catch, and the honest failure is worth more than the
   programme's schedule.
