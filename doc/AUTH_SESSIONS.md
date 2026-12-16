# Auth & sessions — how it works, and the two traps in it

> **2026-12-03 — the lock rule changed again (meeting with the SmartLS CEO,
> B-05).** An hour with no real activity locks (`SESSION_IDLE_MIN`, 60); eight
> hours after sign-in the person signs in again (`SESSION_LENGTH_MIN`, 480), but
> never mid-work: past that point the lock waits for a ten-minute pause
> (`SESSION_PAUSE_MIN`), with a day-long backstop (`SESSION_HARD_MAX_MIN`).
> Activity is what the BROWSER sees (keys, clicks, scrolls, touch, drags, an
> upload, a call, a video), shared across tabs, and reported to the server as
> `idle_seconds` on every refresh. Read "The lock rule since 3 Dec 2026" at the
> end first; the two-hour section above it is history.

> **2026-09 — the session model changed.** Sessions now END two hours after
> sign-in (`SESSION_MAX_AGE_MIN`), whatever the activity; the screen LOCKS rather
> than signing out, and "Keep me signed in" is gone. Read "The two-hour ceiling
> and the lock screen" at the end before anything else in this file — the
> sections above it describe mechanisms that still exist, but the 30-day
> keep-signed-in session they mention does not.

Written 2026-08-02 (session 19b) while diagnosing a "token expired" complaint.
Read this before changing anything in `app_user.service.js`, `api-client.ts` or
the JWT/session settings.

---

## The shape of it

**Login** (`app_user.service.issueSessionTokens`)

1. Password checked with argon2; TOTP if the user has 2FA.
2. A row in `user_session` — **Postgres is the source of truth**: `killed_at`,
   `last_seen_at`, `environment`, `refresh_jti`, `keep_signed_in`.
3. Redis gets an index entry (`shared/cache/session-store.js`) purely so "list my
   sessions" and remote-kill avoid DB round-trips. Best-effort: a Redis outage
   degrades the index, it never breaks login, logout or kill.
4. Two tokens: an **access JWT** (`JWT_ACCESS_TTL`, default 15m) and a **refresh
   JWT** (`JWT_REFRESH_TTL`, default 30d) bound to that `session_id`, whose `jti`
   is stamped onto the session row.

**Every request** — `middleware/auth.js` verifies the access JWT, then resolves
the principal through `identity-cache` (Redis, 30s TTL, reading the **live**
schema). Roles and grants are resolved per request, which is why a permission
change takes effect on the next call rather than at next login.

**Client storage** (`client/src/lib/token-store.ts`)

- access token → a **module variable, memory only**. Any reload loses it, so the
  app must refresh on boot. Deliberate: a token in `localStorage` is a token an
  XSS can read.
- refresh token → `localStorage` when "Keep me signed in" is ticked,
  `sessionStorage` when it isn't.

**Refresh** (`POST /auth/refresh`) — verify the JWT, load the session, then:

1. **Reuse detection.** The presented `jti` must equal `session.refresh_jti`. A
   mismatch means a rotated-away token was replayed → the whole session is killed
   as a compromise signal.
2. **Inactivity.** `last_seen_at` older than `SESSION_INACTIVITY_MIN` (30) → kill.
   **Skipped for `keep_signed_in` sessions** (0494).
3. Touch the session, mint a new access token, **rotate the refresh token** (new
   jti stamped on the row) and return both.

**Logout** — kill the session row, drop the Redis entry, invalidate the identity
cache; the client clears its storage.

**Per device.** Each login is its own `user_session` with its own refresh chain,
so a laptop and a phone never interfere. **Per tab is not** — tabs in one browser
share `localStorage`, so they share one refresh token for one session.

---

## Trap 1 — "last_seen_at" does not mean last seen

`last_seen_at` is written in exactly one place: `repo.touchSession()`, called
inside `refresh()`. **Nothing else in the codebase updates it** — ordinary
authenticated requests do not.

So the inactivity check does not measure "time since the user did something". It
measures **time since the last token refresh**, under a name that says otherwise.

It is correct today only because of a numeric coincidence:

```
access TTL (15 min)  <  inactivity window (30 min)
```

A refresh is forced every 15 minutes of use, which resets the clock long before
the 30-minute limit, so an active user is never falsely logged out.

**Raise `JWT_ACCESS_TTL` above `SESSION_INACTIVITY_MIN` and every user without
"keep me signed in" gets logged out mid-work**, because the gap between refreshes
would exceed the window on its own. The two settings look independent and are
not.

Proper fix: bump `last_seen_at` on any authenticated request (throttled — you do
not want an UPDATE per call). That is a change in `middleware/auth.js`, i.e. on
every request in the system, so it wants doing deliberately. A cheap interim
guard is a startup assertion that refuses to boot when the access TTL exceeds the
idle window.

---

## Trap 2 — rotation plus reuse-detection is hostile to concurrency

Every refresh rotates the token, and presenting a rotated-away token kills the
session. That is good security and it means **two simultaneous refreshes of the
same session are indistinguishable from an attack**.

`api-client.tryRefresh` de-dupes concurrent refreshes, but only **within one
tab** — it is a module-level variable. There is no `BroadcastChannel`, no Web
Locks, no `storage` listener. Two tabs, or a browser restoring several tabs at
once after a restart, can each lose their in-memory access token, each refresh,
and one of them will present a stale token and kill the session for all of them.

Not observed in the wild as of 2026-08-02 (the reported complaint was single-tab
and turned out to be Trap 3), but it is latent. If it surfaces, the fix is either
a backend grace window (keep `previous_refresh_jti` + `rotated_at`, accept the
previous jti for ~30s) or a cross-tab lock via `navigator.locks`. The grace
window is the more robust of the two because it covers races the client cannot
see.

**Both halves now exist.** The cross-tab lock landed first (below, "Trap 2 is
closed on the client"). The grace window landed on 15/12/2026 (migration
15370), after a race the lock cannot see: the server rotated and answered, the
answer was lost to a page load, and the retry presented the token just rotated
away. It ended a session mid-take while filming the Library video.

- `user_session` keeps `previous_refresh_jti` and `refresh_rotated_at`.
- `app_user.service.refreshTokenState` reads the presented token as `current`,
  `grace` (the token the session was rotated FROM, at most
  `REFRESH_GRACE_SECONDS` = 30 ago, the same as the platform console's
  `REFRESH_GRACE_MS`) or `reused` (anything else, which still revokes the
  session).
- A `grace` caller gets the session's CURRENT refresh token, re-signed. Nothing
  rotates, so retrying cannot keep the window open, and a token two rotations
  old is reuse even inside it.
- The rotation is a compare-and-set (`repo.rotateRefreshJti` updates only while
  the session still holds the token presented). Of two refreshes that pass the
  checks together, the loser is answered with where the winner went, or
  refused without ending the session the winner just renewed.

---

## Trap 3 — FIXED 2026-08-02: the app never recovered from a failed refresh

`api()` tried a refresh on a 401 and, when it failed, simply fell through and
threw the 401. No token clear, no state change, no redirect. The app went on
believing it was authenticated while holding a dead refresh token, so every
subsequent action produced the same error and the user sat on a "token expired"
banner **indefinitely**. The only escape was signing out by hand — which is
exactly what users reported doing.

The boot path in `auth-context` had always handled this correctly (clear tokens,
status → anon, back to login). Mid-session never got the same treatment.

Now: a failed refresh calls `endSession()` → clears tokens and dispatches
`SESSION_ENDED_EVENT`, which `auth-context` listens for and turns into
`status: "anon"`. Idempotent, so a page firing six failing requests produces one
transition rather than six.

**The diagnostic tell**, if it ever recurs: if a plain page reload fixes it but
signing out is needed instead, the mid-session recovery path has regressed.

---

## "Keep me signed in" (0494)

The checkbox persisted the refresh token for 30 days and the server killed the
session after 30 minutes idle anyway. The promise and the enforcement disagreed,
and users experienced the shorter one.

The choice is now recorded on `user_session.keep_signed_in` and honoured by
`refresh()`. Everything else still applies to those sessions — rotation, reuse
detection, remote kill, `killed_at`, the 30-day refresh TTL. It is a longer
leash, not an exemption from revocation.

Threading it touched four places, and one is a trap worth remembering for **any**
new auth field:

> `zValidate` replaces `req.body` with the parsed object and `z.object()` strips
> unknown keys. A field not declared in the schema is silently dropped before the
> controller sees it. `keep_signed_in` had to be added to the login, 2FA-verify
> and PIN-login schemas or the feature would have looked implemented and done
> nothing.

Carried through the 2FA step too, or ticking the box and then completing TOTP
would lose the choice.

Sessions created before the column default to `false` — existing sessions keep
the strict timeout rather than being silently upgraded; users get the longer
session at their next sign-in.

---

## The two-hour ceiling and the lock screen (2026-09)

**The rule (owner's decision).** A session lives `SESSION_MAX_AGE_MIN` (120)
minutes from sign-in and not a second longer. At that moment the screen locks:
the app stays mounted but is blurred, `inert` and unreachable, the tokens are
wiped, and the person at the desk must prove who they are again — passkey first,
then Quick PIN, then password — to carry on exactly where they were. The finance
officer who walks away from an open tab does not leave a working session behind.

**Server** (`app_user/session-policy.js`):

- `refresh()` refuses a session whose `created_at` is past the ceiling and kills
  the row (`SESSION_EXPIRED`, `fields.reason = "session_max_age"`).
- Every token's `exp` is capped at the session's end — an access token minted
  five minutes before the mark lives five minutes, not fifteen. So a client that
  ignores its lock timer (or a token lifted from one) stops working at the same
  second.
- Sign-in and refresh return `session_expires_in` (seconds, relative — the
  browser's clock is not ours) and `session_max_age`.
- The idle rule (`SESSION_INACTIVITY_MIN`) now applies to **every** session. The
  0494 `keep_signed_in` exemption — which held a 30-day session through any idle
  period — is gone; the column is still written (false) and read by nothing.
- Enrolling a passkey or a Quick PIN needs a sign-in younger than
  `CREDENTIAL_ENROL_WINDOW_MIN` (15) or the current password (`REAUTH_REQUIRED`,
  403). A stolen access token must not become a permanent way in.

**Client:**

- `lib/session-clock.ts` turns `session_expires_in` into a deadline shared by all
  tabs (localStorage). auth-context locks at that instant (timer + focus check +
  15 s backstop).
- `status: "locked"` (auth-context) keeps `user`, wipes the tokens, and makes
  `api()` refuse authenticated calls locally (`SESSION_LOCKED`). A failed refresh
  mid-use now LOCKS instead of signing out; a refresh that never reached the
  server is OFFLINE and does not lock.
- Tabs lock together (the refresh token disappearing from storage) and unlock
  together (a new one appearing, same user checked via `/auth/me`).
- A different account's tokens arriving while locked reload the page instead of
  unlocking — the previous person's data is in memory behind the blur.
- `features/auth/lock-screen.tsx` seals every other top-level element (blur,
  `inert`, `aria-hidden`, hidden from print, including portals opened later) and
  stops keyboard/pointer events from reaching document-level listeners (so an
  Escape meant for the PIN cannot close a dialog underneath).
- "Lock screen" in the account menu ends the session server-side, then locks.

**Trap 2 is closed on the client**: `tryRefresh` takes a Web Lock
(`praxis-auth-refresh`) and reads the refresh token INSIDE it, so tabs refresh
one after another, each with the current token.
The server's half, for an answer lost on the way back, is the grace window in
Trap 2.

**Rate limits count failures only** (`skipSuccessfulRequests`) on login, TOTP,
PIN, refresh and passkey verify. They are per IP and an office is one IP: with
everyone who arrived at 08:00 unlocking at 10:00, counting successful sign-ins
would refuse the eleventh person in the building.

## The lock rule since 3 Dec 2026

**The rule (owner's decision after the SmartLS CEO demo, B-05).** "Idle must
really be idle. No one should ever be working and it locks them out."

- **Idle:** an hour (`SESSION_IDLE_MIN`) with no real user action in ANY tab
  locks the screen. A "Still there?" toast comes two minutes before.
- **Length:** eight hours (`SESSION_LENGTH_MIN`) after sign-in the person signs
  in again, but only at their next pause: working through the mark carries on
  (one heads-up toast), and ten minutes with nothing done (`SESSION_PAUSE_MIN`)
  locks.
- **Backstop:** a day (`SESSION_HARD_MAX_MIN`) however active, so a lifted
  refresh token cannot be kept alive for ever by claiming activity.

**Who knows whether the person is working: the browser.** `lib/activity.ts`
counts keys, clicks, pointer movement, scrolls (captured from any element),
wheel, touch, input and IME composition, drags and drops, and HOLDS the session
while an upload runs (`apiWithProgress`), a call is live (call-session) or a
video or audio element plays. The last activity is shared through localStorage,
so typing in one window keeps another unlocked. An event that arrives after the
limit (a laptop waking) does not count: the lock timer's guard runs first.

**Server** (`session-policy.js` `verdict()`): every refresh carries
`idle_seconds`; the idle window and the overtime decision use it, because a
polling tab refreshes with nobody at it and a person typing a long form makes
no request. A client that sends none (an old build) is judged by its last
refresh and gets no overtime. `last_seen_at` now records the person's last
activity (`touchSession(sid, idle)`), so the Sessions screen reads "last used".
Access tokens are capped at the length (so the API asks again at that moment)
and at the pause window past it; refresh tokens live to the backstop, so a
person typing across the mark finds theirs alive. Sign-in and refresh return
`session_idle_limit` and `session_pause_limit` beside `session_expires_in`
(0 once past the length) and `session_max_age`.

**The names changed with the meaning** (`SESSION_INACTIVITY_MIN` measured
refreshes; `SESSION_MAX_AGE_MIN` was a hard ceiling), so a server `.env` still
carrying the old lines cannot silently keep the old rule. Zod drops them.

A timed lock also ends the session server-side (best effort), like "Lock
screen". The live socket (`lib/comms-socket.ts`) reads the CURRENT access token
on every connect, so it survives token refreshes and server restarts.

## Settings and where they bite

| Setting                        | Default | Bites                                                                       |
| ------------------------------ | ------- | --------------------------------------------------------------------------- |
| `SESSION_IDLE_MIN`             | `60`    | No real activity (any tab) for this long locks. Judged by `idle_seconds`.   |
| `SESSION_LENGTH_MIN`           | `480`   | Sign in again after this long, at the next pause. Caps the access token.   |
| `SESSION_PAUSE_MIN`            | `10`    | Past the length, a pause this long locks.                                   |
| `SESSION_HARD_MAX_MIN`         | `1440`  | Absolute backstop; caps the refresh token and the Redis index TTL.          |
| `CREDENTIAL_ENROL_WINDOW_MIN`  | `15`    | Passkey / PIN enrolment without re-entering the password.                   |
| `JWT_ACCESS_TTL`               | `15m`   | Refresh cadence while working. Keep it well below `SESSION_IDLE_MIN`.       |
| `JWT_REFRESH_TTL`              | `30d`   | Always cut to the backstop.                                                 |
