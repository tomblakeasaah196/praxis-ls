# Smart Comms Calls — field notes

**What this is.** A running record of what broke after a Smart Comms calls PR
merged, why, and what now stops it recurring. It is deliberately **separate
from** `doc/SMART_COMMS_CALLS_ENGINEERING_GUIDE.md`: the guide is the plan of
record and should read as the plan, not as a defect log. Read the guide to know
what we are building; read this to know what the building actually taught us.

Newest first. FN-3 and FN-4 (17/11/2026) were written straight into the guide
(§4.1), so the numbers here go from FN-2 to FN-5.

---

## FN-7 · 29/12/2026 · A call died with its page, and with eight seconds without a network

**Found by:** the calls study of 29/12/2026, then measured on the app as it was
after the first repairs (FN-5), with real browsers in networks of their own.

### What was actually true

1. **Eight seconds without a network ended the call.** The person called lost the
   network for 8 s, came back on another one, and the call died some 25 s later.
   The two ends offered and answered across each other, messages kept back during
   the break came in one burst afterwards, and `connected` was taken for sound.
2. **A refresh ended the call for both people**, because a page that went away
   hung up. After a crash nobody hung up, and the other person sat in silence.
3. **A phone that took the microphone left the other person in silence** (a phone
   call, a WhatsApp call, another app), with nothing on either screen to say why.
4. **"Reconnecting" was only ever written on the full call screen.** Somebody with
   the call in the docked bar, in the conversation's strip or on the lock screen
   heard nothing and read nothing. The proof with real browsers found this one.

### The fix

- **One way to agree** (`call-negotiation.ts`): only the caller offers, every
  offer has a round number that its answer repeats, descriptions go through one at
  a time, and nothing is queued while the live connection is down.
- **Judged by sound** (`call-engine.ts`): no audio packet for 3 s is
  "Reconnecting", packets again are recovery, and an attempt is made at once and
  then every 5 s. After 30 s the call ends and says it was the network.
- **The call outlives its page** (`call-memory.ts`, `call-session.ts`): the device
  remembers its call, the next page takes it up with an open microphone and a new
  `call:rejoin`, and the other side builds a fresh connection by itself. One tab
  does this. Another device of the same person shows Continue Here.
- **What the device remembers is on the disk at once** (`call-disk.ts`).
  localStorage is not: Chromium writes it down five seconds later, or more. A
  browser killed in the first seconds of a call had forgotten it, and offered
  Continue Here instead of coming back by itself. The same memory is now kept in
  IndexedDB as well, which the next page reads first. Found by repeating the
  proof, one run in six; the scene `early` shows it every time. A disk that does
  not answer within a second is not waited for.
- **An attempt that went out into nothing is given up after 5 s.** socket.io waits
  20 s for one, and a call has 30. While a call looks for its sound and its live
  connection is down, a new attempt is made every 5 s.
- **Hold** (`smartcomm.call.hold.js`): the server says who is away and since when.
  The other person reads "[Name] is busy", with how long, and hears soft chords
  (`call-chords.ts`) that their own device makes. Five minutes, then the call ends
  with its own reason and both people have Call Back.
- **Two calls**: the second caller waits, up to the normal ring time, and the
  person on the call can hold, answer and switch.
- **Recording in pieces of 2 s** kept as they come, each part with the moment it
  began, counted from the answer.

### Measured

`scripts/calls/prove-return.js`: the whole app and real Chromium browsers, each in
a network namespace with a firewall that drops UDP it did not ask for. A change of
network really removes the old address. Sound means audio packets arriving, a
voice in them and the player playing, with the strict autoplay rule on. The live
connection is a websocket over TLS, and the script stops where it is not.

The first numbers in this note were measured without that (corrected 30/12/2026):
the browsers were on the app's second way in, ordinary requests, because they
asked the proxy of the test machine for the websocket. Everything below was
measured again. The same script also lost calls of its own making, one run in two,
when the network cards of the run before were still there with the same addresses.

| What happened | Before this work | Now |
| --- | --- | --- |
| Without a network 2 s, either side or both, then another one | back after 3 to 4 s | back after 1.6 to 2.4 s |
| Without a network 8 s, either side or both | the call died | back after 1.5 to 2.3 s |
| Without a network 22 s, either side | the call died | back after 1.5 to 2.2 s |
| The page refreshed, either side | the call ended | back after 0.7 to 1.5 s |
| The browser killed and opened again, either side | the call died | back after 1.0 to 1.8 s |
| The browser killed as soon as the call was on, and opened again | the call died | back after 0.6 to 0.7 s |
| Network gone for good | ended | ended after about 30 s without sound, said why, what was said kept |
| Hold and Answer, switch, first call ends | not possible | 0.2 to 0.5 s, 0.5 to 1.2 s, 1.2 to 1.6 s |

The times count from the network's return, or from the refreshed page's first
answer from the server. They include starting the app.

### What now stops it recurring

- `call-reconnect.test.ts`: each rule of the agreement, with a stale offer, a
  stale answer and a burst after a return. `call-return.test.ts`: refresh, crash,
  one tab, hold, two calls, against a server that keeps them.
- `tests/integration/call-hold.test.js` and its neighbours: the five minutes, the
  30-minute limit during a hold, both unique rules, and a transcript still in step.
- `comms-socket.live.test.ts`: an attempt that nobody answers, against a real
  socket.io server behind a network that carries nothing for a moment.
- `call-visible.test.tsx`: "Reconnecting" and the hold on every surface.
- The proof script, run by hand: no runner of ours gives a job namespaces.

### Honest limits

- A browser cannot tell a refresh from somebody closing the page, so the other
  person reads "Reconnecting" for up to 30 s after a page was closed on purpose.
- A phone app swiped away looks the same as one the phone has frozen. The other
  person then hears the chords, for five minutes at the most.
- A killed browser loses up to 2 s of what was said on that side.
- What phones do with a microphone in the background differs by maker and
  version: section 5f of the manual matrix.

---

## FN-6 · 29/12/2026 · A phone stops the microphone when its screen goes dark

**Found by:** the calls study of 29/12/2026, from row Q2 of the manual matrix,
which was waiting for exactly this.

### What was actually true

Since audit item E13 a call held no screen wake lock, so that a cheek could not
press Mute or End Call. A phone then let its screen go dark in the middle of a
call, and a phone pauses a web app's microphone as soon as the page is out of
view: from Android 9 an app in the background "cannot access the microphone or
camera" (see also Galene issue 342 for Chrome, and WebKit bug 226620). The other
person suddenly heard nothing, with no word on either screen.

`acquireWakeLock()` had a second fault: the browser drops the lock whenever the
app is hidden, and nobody set `sentinel` back to null, so the lock was never
taken again after the first look at another app.

### The fix

- `call-awake.ts` (was `wake-keepalive.ts`) follows the call's phase. On phones
  and tablets only, the screen is held on from dial or answer until the end, on
  the lock screen of Praxis as well, and taken again on the lock's own `release`
  event and when the app is back in view.
- The cheek is answered with the other half of E13, "controls locked"
  (`call-cover.tsx`, `use-call-cover.ts`): after 8 seconds without a touch (since
  31/12/2026 only on the earpiece, and later elsewhere: guide §4.8) the
  full call screen turns black, with the time and a slider that brings the
  controls back. No tap passes through it. A keyboard or a screen reader always
  has an ordinary button.
- Where the browser refuses the lock, the call says once that the screen must
  stay on, because this phone stops the microphone when it goes dark.

### What now stops it recurring

- `client/src/features/comms/call/call-awake.test.tsx`: the lock taken again
  after a release, phones and tablets only, the note once per call, and the
  cover (a tap, a short drag, a full drag, the keyboard).

### Honest limits

- The power button, or another app in front, still stops the microphone. No web
  page can prevent it. The call goes on hold then instead of leaving the other
  person in silence (FN-7).
- Whether a given phone grants the lock can only be seen on that phone: rows Q2,
  Q3 and section 5f of the matrix.

---

## FN-5 · 29/12/2026 · An update cut every page's live connection for good, and calls outlived their screens

**Found by:** the calls study of 29/12/2026, with real browsers and two servers.
There were 24 updates that day.

### What was actually true

One mechanism started most of it, and several gaps let it show.

1. **Every update cut all live connections for good.** `drainAndClose` called
   `io.disconnectSockets(true)`. Through the Redis adapter that also reaches the
   other server's clients, and each of them gets `io server disconnect`, after
   which socket.io never connects again by itself. The comments in `drain.js` and
   `realtime/index.js` said that pages reconnect. They did not: until somebody
   reloaded, a page had no rings, no live chat, no bell and no `call:ended`. The
   test used a mocked `io`, which is how this went unnoticed.
2. **After a lock and unlock a page no longer rang.** The call listeners were put
   on once per page, and locking destroyed the socket they were on. Every other
   listener on that socket (chat, bell, mail, the build notice) was lost the same
   way.
3. **The call screen could be missing while the call lived.** `call:ringing_sent`
   reached the dialling device before its own HTTP answer, so it marked its own
   call as being on another device. The bar stepped aside for the call's
   conversation whenever the ADDRESS named that conversation, drawn or not. After
   a missed end event nobody asked the server, End Call was sent once, and the
   beat's answer was not read.
4. **Dead calls were freed too late.** Liveness said "not gone" as soon as either
   person was online, so a call nobody was on kept both people busy for up to 30
   minutes when one of them merely had Praxis open.
5. **"Connecting" could last for ever.** The time limit began only when a
   description from the other side had arrived.
6. **A refused microphone on Answer lost the call**, and a locked page had no way
   to end the call it was still on.

### The fix

- **Server.** `io.engine.close()` closes this server's own transports. Pages see
  `transport close` and are back in about a second, tabs with the older app
  included. (`io.local.disconnectSockets` is not enough: its clients get
  `io server disconnect` too.)
- **Page.** One socket object for the page's life, so whatever listens to it goes
  on listening. After `io server disconnect` it connects again in about a second
  while somebody is signed in; on `online`, on focus and on return to view it does
  not wait for the next retry.
- **The rule about the call screen**, tested for every phase, view and place,
  locked and not: while this device holds a call, the full screen, the docked bar
  (the strip, inside the call's own conversation) or the bar on the lock screen
  is there, with End Call. While the server says I am on a call this device does
  not hold, a line says so and offers End Call. That line is a row under the title
  bar and covers nothing: the call may be on the phone in my hand while I work
  here. `GET /smartcomm/calls/current`
  answers which call I am on, asked at start, on reconnect, on focus, on return to
  view, after unlock, and when a dial is refused with `CALLER_BUSY`.
- **The end is said until it is heard** (`call-end-outbox.ts`), after a reload
  too, and the beat's answer ends a call here that is over there.
- **Liveness reads the sound only**: no beat from either side for 75 s, counted
  from the answer when there was none, and still none at a second check 30 s later.
  If Redis cannot be read, or was only just back, nothing is ended.
- **An answered call has 30 s to get sound**, on both sides, then it is reported
  and said.
- **A key for one call** (`smartcomm.call.key.js`): dial and answer hand each side
  a signed key that opens this call's own routes and nothing else, so a locked
  page can end it, beat, and send its recording. The session is not kept alive
  for it.

### What now stops it recurring

- `tests/unit/deploy-graceful-and-recorded.test.js`: two real servers joined in
  memory (`tests/helpers/socket-cluster.js`), one real client; one server stops,
  then the other.
- `client/src/lib/comms-socket.live.test.ts`: the page's socket against a real
  socket.io server.
- `client/src/features/comms/call/call-visible.test.tsx`: the rule about the call
  screen, state by state. `call-repairs.test.ts`: the rest of the page's half.
- `tests/unit/call-liveness-media.test.js`, `tests/integration/call-liveness.test.js`,
  `tests/unit/smartcomm-call-key.test.js`.

### Honest limits

- When this was written, a locked page had no live connection and a call lost by a
  refresh or a crash ended. Both have changed since: FN-7.

---

## FN-2 · 2026-09-20 · A backgrounded or closed app never rang — only a small notification appeared

**Reported by:** the owner, on the first real-hardware run (Android ↔ desktop,
two test accounts). "The call does not ring when the app is not open. NEVER.
Just a small notification. It should ring like a call on a mobile phone. Also,
on mobile same."

### What was actually true

The ring has three tiers, and before this fix only the first one made a sound —
and it made the wrong kind:

| Tier | What it was doing | What the owner heard |
| --- | --- | --- |
| In-app ring (page alive, on ANY screen — the surface is mounted app-wide) | `IncomingRing` overlay + a repeated tone every 2.5 s, but the tone was the notification "urgent" blip (three quick descending notes — an "something arrived" figure) | not exercised in the failing case |
| Notification (page hidden) | `reg.showNotification` with Answer/Decline actions, **no sound of its own** — the device plays its own notification sound, which is not a ring | "a small notification" |
| Push (page closed) | the t=5 s escalation job, `requireInteraction`, Answer/Decline actions — the same ceiling: a page that does not exist cannot play a tone | "a small notification" (push itself was working — that is what delivered the notification) |

The platform ceiling, stated plainly: **a closed web page cannot play a
ringtone before the user taps something.** That is a fact about PWAs, not a
bug a PR can merge away — only a native app rings a truly closed app. The
guide already names the honest floor (§4.6: "a ringtone we cannot guarantee is
worse than a truthful dot"); this note adds the sound half of the same
sentence.

### The fix (closing PR, 2026-09-20)

- `notif-sound.ts` gained a `ring` tier: a synthesised two-note "ding" and a
  held "dong" (~0.9 s figure, a louder gain than the blips — a ring is a
  phone). Synthesised rather than an asset for the same reason the blips are
  (see that module's header).
- `comms-live.tsx` plays `ring` — not `urgent` — while `phase ===
  "incoming"`, which covers every moment the page is alive: visible **or
  hidden**. A backgrounded PWA (on Android the home button is a background,
  not a close) now rings like a phone, provided the page had a user gesture
  this session — the AudioContext unlock rule, and a person who is calling
  from the app has by definition had one.

### What remains

- A **closed** app (window gone, or the OS killed the page) still only gets
  the notification, with the device's own notification sound. If that is not
  acceptable for the corridor, the answer is a native shell, not a flag.
- The standing matrix rows R1–R5 on real hardware are the sign-off that the
  tone is loud enough and the ceiling is understood; the signer writes down
  what they heard, the way N3 does.

---

## FN-1 · 2026-09-20 · A dead call held both users busy for up to 30 minutes

**Reported by:** the owner, same run. "I pick the call and it goes off after
about 30 seconds and when I try calling back it tells me I am on a call. I
have logged out and in again but nothing."

### The mechanism

A `comms_call` row ends by exactly three writers: a client report (hangup /
decline / `ice_failed`), the 60 s ring deadline, or the 30-minute cap — the
sweep is "the only clock". The fourth case had no writer: **both devices
gone** — the tab closed, or (the most plausible reading of the ~30 s audio
death on the phone) the OS freezing or killing the backgrounded page. A page
that dies without a hang-up leaves the row `IN_CALL` until the 30-minute cap —
and the D8 guard (one active call per user) reads exactly that row, so every
dial touching either user is refused `CALLER_BUSY`/`CALLEE_BUSY`. Logout/login
cannot clear it: the row belongs to the *users*, not the session.

### The fix (closing PR, 2026-09-20)

1. **The client reports a deliberate close.** `call-session.ts` listens for
   `pagehide` (it fires on close, on reload and on mobile bfcache, where
   `beforeunload` cannot be trusted) and, in any active phase, POSTs a
   `keepalive: true` hang-up — the one network call the browser owes a dying
   page. The other end gets a clean "call ended"; the row ends at once.
2. **The server owns the case it cannot be reported from.** The sweep gained a
   liveness pass (`sweepLiveness` in `smartcomm.call.service.js`): the
   realtime layer keeps a Redis SET per tenant+env with one member per socket
   (`<userId>:<socket.id>`), and the sweep books each in-call participant's
   first offline sighting in a Redis ZSET, ending the call
   `ENDED(disconnected)` once BOTH have been gone for 60 s. The 60 s sits
   beyond the matrix's 20 s airplane row (I3 drops one device — the other is
   still in the set, so the rule cannot fire), and every read fails toward
   "leave it alone": a registry outage skips the pass and the 30-minute cap
   remains the backstop.
3. **The user sees it.** `disconnected` is a first-class end reason: the state
   machine in guide §4.1, the data-model comment in §4.2, the failure table in
   §4.7, and the EN/FR toast "The call was lost — the connection ended."

### What now stops it recurring

- `tests/unit/smartcomm-calls.test.js` — five liveness cases: both gone 60 s
  → `ENDED(disconnected)`; one online → untouched; fresh absence → untouched;
  RINGING rows never touched by liveness; a registry outage skips the pass
  without breaking the ordinary deadlines.
- `client/src/features/comms/call/call-session.test.ts` — a page hiding
  mid-call sends the keep-alive hang-up, and an idle tab sends nothing.

### Honest limits

- Worst-case clearance for an OS-killed pair is socket detection + grace: the
  server sees the kill when the socket's ping times out (≤ ~45 s: socket.io
  defaults, 25 s interval + 20 s timeout — no custom ping config), the
  disconnect queues the call's own liveness check 60 s later (PR-5; a
  replica that dies without a disconnect stops counting within 90 s) — so
  about 2 minutes, not instant. A deliberate close is instant (pagehide).
- A call whose two devices lose *network* (not pages) for 60 s or more at the
  same time ends `disconnected` even though a same-LAN P2P media path could in
  principle survive — the server cannot see media, by design (D4). The
  matrix's single-device network rows (I2/I3) are unaffected.
- The owner's stuck row from the report itself clears by the 30-minute sweep
  (`ENDED(max_duration)`); the one-line manual clear is in the PR body.
