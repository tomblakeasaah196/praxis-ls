# Praxis LS: Group Calls in Smart Comms, Engineering Guide

**Status:** plan of record, nothing built yet. Written on 29/12/2026.
**Built from:** the owner's request and eight answers (29/12/2026), a full read
of today's call code on `main` at `31198b9`, and tests in real browsers against
a real call server (§8). Where a number is given, it was measured unless the
text says "estimate" or "not tested".
**Read alongside:** `CLAUDE.md` (the rules of every change),
`doc/SMART_COMMS_CALLS_ENGINEERING_GUIDE.md` (the one-to-one calls this builds
on; "the first guide" below), `doc/CALLS_DATA_PROCESSING.md`,
`doc/TURN_PRODUCTION_SETUP.md`, `doc/BUILD_CONVENTIONS.md` §8,
`doc/FRONTEND_GUIDE.md`.

**Audience.** An engineer or an AI agent on another account, who has seen none
of the conversations behind this. Every chapter can be built from this file and
the code.

---

## 0. Start here

1. **Do not start before the two repairs of today's calls are live.** They are
   two pull requests on the same files: "repairs", then "automatic return and
   hold". Both are live when `GET /smartcomm/calls/current` exists and a call can
   be put on hold. If they are not merged, stop and tell the owner.
2. **Then read the code again.** This guide names functions, not lines, because
   the repairs move lines. Where the merged repairs differ from the table below,
   the merged code wins: say so in the pull request.
3. **One chapter is one pull request, in the order of §5.** Each one leaves the
   app working, and everything new stays hidden behind the `group_calls` feature,
   off by default, until the owner turns it on for one company.
4. **G0, G4 and G6 change calls people make every day.** Leave auto-merge off on
   those three until the owner says yes. The others follow the house rule.
5. **The owner is not a developer.** Write to them in short plain sentences. For
   every new screen, show a picture from a real browser, phone and computer,
   before it is merged. Ask only about what they will see or pay for.
6. **This repository is public.** No server address, account, key, person or
   company name in code, tests, comments or this file.
7. When a chapter is merged, stamp it `DELIVERED` here with its pull request and
   date, and add what was built differently, as §7.5 of the first guide does.

What the repairs leave ready, and where this guide uses it:

| From the repairs | Used in |
| --- | --- |
| `GET /calls/current`, and the rule "a live engine always has a visible call screen" | §3.10: the group session obeys the same rule |
| A dead call is judged by the devices' own signal (75 s, second look 30 s later) | §3.6 |
| A second call while on a call: quiet line, missed call, chosen answer | §3.5 |
| Screen kept awake, black layer in the pocket, no reload during a call, sign-out asks first | §3.10: reuse, do not write again |
| Lock-screen bar with a key that works for one call only | G3 |
| Recording saved every 2 s, start time kept for each part | G4 |
| Hold and its chords | Not used in a group (D9) |

---

## 1. Decisions

### 1.1 The owner's answers (29/12/2026). Binding.

| # | Question | Answer | What it means for the build |
| - | --- | --- | --- |
| 1 | What the first group call carries | Voice and screen sharing, "especially within Praxis" | A person on a computer can show the Praxis page they are on, or another window. Phones watch; phone browsers cannot show theirs. No cameras. |
| 2 | How many people | Up to 8 | One number, `GROUP_CALL_MAX_PEOPLE`. Raising it later needs no rebuild. |
| 3 | Getting in, from a chat group of 12 | Ring some, others can join | The starter ticks who rings. Everyone else in that chat sees a quiet "Call in progress" line with Join. Anybody outside the chat gets in only if someone on the call adds them. |
| 4 | Now or planned | Start at once first | Planned meetings come next, with the link for outsiders (§11). Do not build a calendar here. |
| 5 | Showing a page a colleague may not open | "What I show, no check" | As in Teams: it is up to the person showing. No rights check, no warning. |
| 6 | A third person is added after ten minutes | Only the group part | The first part stays between the two, with its own transcript and summary. The group part has its own, for everyone on it, and a fresh 30 minutes. |
| 7 | Refusing to be recorded | Not possible for staff; the caller decides | See the quotation below and chapter G0. |
| 8 | Where the call server runs | On the main server | No extra cost. It can move later by changing one address. |

Answer 7, in the owner's words, because it is law here:

> "We are going to send an internal procedure saying all internal calls on the
> platform are recorded. [...] now the person calling may decide whether or not
> to record. But every employee signs it. [...] So we should not allow anyone
> pick without recording. We should just inform them when it is and it isnt.
> Only for internal staff. When we get to external there it is going to be quite
> complicated. But we'll talk with our lawyers then [...]. Only the caller has
> the option of recording. And everyone sees it is being recorded. Then the
> sender if he unchecked the record call by mistake which is checked by default
> when calling can decide to record during the call."

### 1.2 Derived decisions

The engineer's choices. The owner was told the main ones. Change one only with
the owner's yes.

| D | Decision |
| --- | --- |
| D1 | **One-to-one calls stay device to device.** Only a call with three or more people, or a call where a screen is shown, goes through the call server. |
| D2 | **The call server is LiveKit** (open source, Apache 2.0, one program, no monthly fee), in its own container. Tested version: server 1.14.1, `livekit-client` 2.26.3, `livekit-server-sdk` 2.21.0. |
| D3 | **Praxis decides, the call server obeys.** Who may enter, speak, show or stay is decided by the Praxis server and enforced by the call server through signed passes. A changed app gains nothing. |
| D4 | **The call server is asked, never trusted to call back.** No webhooks. Praxis learns who is there from each device's signal and, in doubt, by asking the call server for its list. |
| D5 | **The host** is the person who started the call. For a one-to-one call that grows, it is the person who placed that call. The host can mute one or all, lock microphones, remove, end for everyone, and hand the role over. **Nobody can ever open someone else's microphone.** |
| D6 | **If the host leaves or loses the network, the call goes on.** The role passes to whoever they chose, else to the person who has been on longest. It returns to the starter if they come back. |
| D7 | **Anyone on the call can add a colleague.** Everyone sees who added whom. |
| D8 | **30 minutes, as today,** counted from the second person's arrival. Warnings at 5 minutes and 1 minute left. |
| D9 | **No hold in a group call.** Someone who takes a phone call or leaves the app is shown as away. |
| D10 | **Recording cannot be stopped once it has started** in a call. A caller who wants none starts the call without it. |
| D11 | **The host's recording choice covers the whole call** and carries over when a one-to-one call grows. |
| D12 | **The summary** is on the call's record for everyone who was on it. When the call was started from a chat group it is also posted there, by today's rule (by itself, or after the starter checks it), so everyone in that chat reads the summary, not the transcript. When it grew from a one-to-one call it is not posted in any chat. Anyone who was on the call and does not see it in a chat is told it is ready. |
| D13 | **One person shows at a time.** A shared screen is never recorded. |
| D14 | **Voice comes before the picture.** On a weak line the picture slows, then pauses, before voices suffer. |
| D15 | **Every internal chat group, never a client's.** The icon shows when `comms_group.kind` is neither `DIRECT` nor `CLIENT` (the column can be empty). Never for a portal user. |
| D16 | **Off by default per company** (`group_calls`). First one company for a week, then the others. **Not for real use before G4 is live:** until then a group call cannot be recorded, and the owner's rule is that calls are. |

---

## 2. What we build, and what we do not

**We build:** a call from a chat group; adding people to a one-to-one call; a
Join line for the others; every person's name, microphone and network on
screen; host powers; one shared screen; a transcript with names; one summary; a
better noise filter.

**We do not build here:** cameras, planned meetings, links for outsiders,
recording on the server, recording the screen, reactions, hand raising,
breakout rooms, hold in a group, end-to-end encryption, more than one call
server.

**Why the devices keep recording.** The call server could record, but that needs
two more programs and far more processor. Today each device records its own
microphone, which already gives one clean voice per person with the right name.
Groups keep that.

---

## 3. How it works

### 3.1 The picture

```
phones and computers                                    main server
+----------------+   wss://<tenant host>/sfu/rtc   +---------+  127.0.0.1:7880  +-----------+
| Praxis         | ------------------------------> |  nginx  | ---------------> | sfu       |
|  room-engine   |                                 +---------+                  | (LiveKit) |
|                | ==== voice, screen: UDP 7882, else TCP 7881 ===============> |           |
|                |                                 +---------+  http://sfu:7880 |           |
|  group session | -- /api and the comms socket -> |   api   | ---------------> |           |
+----------------+                                 +---------+  rooms, passes   +-----------+
```

A **room** on the call server carries sound and picture. The **call** is a row
in the tenant's database, as today. A room holds no names, only ids.

### 3.2 The call server

`docker/sfu/livekit.yaml`, committed. It holds no address and no key: both come
from the environment (tested, §8.6).

```yaml
port: 7880
rtc:
  udp_port: 7882
  tcp_port: 7881
  use_external_ip: false
  congestion_control:
    enabled: true
    allow_pause: true
  rtx_budget:
    video:
      max_ratio: 0.2
      burst_bytes: 64000
room:
  auto_create: false
  max_participants: 8
token_revocation:
  enabled: true
  ttl: 3h
logging:
  level: info
```

- `auto_create: false`: a room exists only because Praxis made it. A pass for a
  call that has ended opens nothing (tested: "requested room does not exist").
- `max_participants` must follow `GROUP_CALL_MAX_PEOPLE`. Pass the number again
  in `createRoom`: that one wins.
- `token_revocation` lets Praxis cancel a pass already given (§7.3).

Compose service, in the same spirit as `turn`:

```yaml
  sfu:
    # fingerprint read on 29/12/2026: check it again when you build G1
    image: livekit/livekit-server:v1.14.1@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c
    container_name: praxis_sfu
    profiles: ["group-calls"]
    command: ["--config", "/etc/livekit.yaml"]
    volumes:
      - ./docker/sfu/livekit.yaml:/etc/livekit.yaml:ro
    environment:
      NODE_IP: ${SFU_NODE_IP:-}
      LIVEKIT_KEYS: "${SFU_API_KEY:-}: ${SFU_API_SECRET:-}"
    networks: [sfu]
    ports:
      - "127.0.0.1:7880:7880"
      - "7882:7882/udp"
      - "7881:7881/tcp"
    cpu_shares: 4096
    mem_limit: 768m
    stop_grace_period: 15s
    restart: unless-stopped
```

- **Its own network, `sfu`.** `api`, `api-standby` and `worker` join it besides
  the default one, so they reach `http://sfu:7880`. The call server is not on
  the default network, so it cannot reach Postgres or Redis.
- **Higher processor priority** (`cpu_shares`): with the server saturated by
  other work, 99 % of sound packets waited less than 3.2 ms with priority and
  8.1 ms without. Both are fine; the first has margin.
- `7880` is published on `127.0.0.1` only. The other two are open to the world.
  Docker opens published ports past `ufw`, so the only firewall to change by
  hand is the hosting provider's, if one is on.
- Not tested: the container behind Docker's own network (the tests ran the
  program on the host). G1 must prove that the address offered to browsers is
  the public one. If sound is not clean, use `network_mode: host` with
  `bind_addresses: ["127.0.0.1"]` for 7880, as `turn` does, and say why.

nginx, in every server block whose `location /` goes to `praxis_api`:

```nginx
location ^~ /sfu/rtc {
    proxy_pass http://127.0.0.1:7880/rtc;
    proxy_http_version 1.1;
    proxy_set_header Host       $host;
    proxy_set_header Upgrade    $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    access_log off;
}
```

- Only `/sfu/rtc`. The browser uses `/sfu/rtc/v1` and `/sfu/rtc/v1/validate` and
  nothing else (tested). The administration address `/twirp` stays unreachable
  from outside.
- `access_log off`: the pass travels in the address, and must not be written to
  a log.
- No `praxis-proxy-retry.conf` here: a call server request is never replayed.
- The page's security rules need no change: with no `connect-src`, the browser
  uses `default-src 'self'`, which covers `wss://` on the same host. The comms
  socket already relies on it. Check it once on a real iPhone.

### 3.3 Passes

Made by the Praxis server at each join, after it has checked the participant
row. `src/modules/smartcomm/smartcomm.room.service.js` is the only file that
imports `livekit-server-sdk`.

- Identity is the `user_id`. No name, no role, nothing else about the person.
- Life: 10 minutes. LiveKit renews it by itself while the person is in the room.
- Room name: the `call_id`.
- The same person joining from a second device takes the place of the first,
  which is told so (`DUPLICATE_IDENTITY`). That is "Continue Here", for free.
- **One function decides rights,** used for the pass and for every change:

```js
function rightsOf(call, person) {
  const sources = [];
  if (!call.mics_locked || person.user_id === call.host_id) sources.push(TrackSource.MICROPHONE);
  if (call.presenter_id === person.user_id) sources.push(TrackSource.SCREEN_SHARE);
  return { canPublish: sources.length > 0, canPublishSources: sources, canSubscribe: true, canPublishData: true };
}
```

> **Trap.** For LiveKit an empty `canPublishSources` means "everything is
> allowed". Tested: with `[]` the microphone stayed open. Closing everything is
> `canPublish: false`, which the function above does. Keep a unit test on it.

- **Rights are applied twice.** The call server refuses to change the rights of
  someone who is not in the room yet ("participant does not exist", tested). So a
  person whose pass was made just before the host locked the microphones would
  enter with the old rights. The app sends its first `/alive` the moment it is in
  the room; on that one, the server applies `rightsOf` again.
- **A pass can be cancelled before it is used** (tested), so removing someone who
  is still on their way in works.
- **Someone who comes back into a full call gets in** (tested: same identity,
  room at its limit), because their new place replaces the old one.

### 3.4 Data

Tenant migration, next free number on the day. An existing table may only gain
plain columns, and a CHECK or foreign key on it may only be dropped
(`tests/unit/migration-constraint-ordering.test.js`); the rules then live in the
repository functions, as `END_REASONS` does.

`comms_call` gains:

| Column | Meaning |
| --- | --- |
| `kind text NOT NULL DEFAULT 'DIRECT'` | `DIRECT` or `GROUP` |
| `media text NOT NULL DEFAULT 'DIRECT'` | How the sound travels: `DIRECT` or `ROOM`. A one-to-one call that shows a screen is `DIRECT` / `ROOM` (G5) |
| `host_id uuid`, `next_host_id uuid` | The host now, and the one they chose |
| `presenter_id uuid` | Who is showing a screen, if anybody |
| `mics_locked boolean NOT NULL DEFAULT false` | |
| `from_call_id uuid` | The one-to-one call this group grew from |
| `people_rev int NOT NULL DEFAULT 0` | Goes up at each change (§3.9) |

`callee_id` loses its NOT NULL: a group has no callee. `caller_id` stays and is
the starter. `group_id` stays NOT NULL: it is the chat the call was started
from, or the one-to-one conversation it grew from.

Re-create `uq_comms_call_one_active_caller` as the repairs leave it, plus
`AND kind = 'DIRECT'`. Otherwise someone who left their own group call could not
place another call while it goes on.

New table:

```sql
CREATE TABLE IF NOT EXISTS comms_call_participant (
  participant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id        uuid NOT NULL REFERENCES comms_call(call_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(user_id),
  seat           int  NOT NULL CHECK (seat BETWEEN 1 AND 99),
  state          text NOT NULL CHECK (state IN
                   ('WAITING','RINGING','JOINED','LEFT','DECLINED','MISSED','REMOVED')),
  invited_by     uuid REFERENCES app_user(user_id),
  invited_at     timestamptz NOT NULL DEFAULT now(),
  joined_at      timestamptz,          -- first arrival, never overwritten
  last_joined_at timestamptz,
  left_at        timestamptz,
  ring_alerts    int,                  -- as comms_call.ring_alerts (14070)
  turn_token     text,                 -- their own relay credential (§6, trap 5)
  parts_declared int,
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, user_id),
  UNIQUE (call_id, seat)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_participant_one_live
  ON comms_call_participant (user_id) WHERE state = 'JOINED';
CREATE INDEX IF NOT EXISTS ix_comms_call_participant_user
  ON comms_call_participant (user_id, invited_at DESC);
```

- `seat` is given when a person is added to the call and is never reused, so it
  can pass 8 when people come and go. The recording "side" of a person is
  `p<seat>`: `p1`, `p2`.
- Add the table to whatever lists tenant tables (purge, erasure, `set_updated_at`
  triggers). Look at how `comms_call_recording` is listed and do the same.

**One live call per person, over both kinds.** The two indexes cannot see each
other. Before a dial, an answer or a join, take
`pg_advisory_xact_lock(hashtextextended('comms-call:' || user_id, 0))` for each
person concerned, **in sorted order of id**, then check both tables. One pair is
allowed: a group and the one-to-one call it grew from (§3.7).

**A request has no transaction of its own here.** Wrap each change in
`atomically(client, fn)` and send the events with `afterCommit(client, fn)`, both
from `src/shared/db/tx.js`. Without the first, the lock is released at once and
protects nothing; without the second, people are told of a change that may not
be saved.

**Who may see a call** is decided in two places today: `isParticipant` in
`smartcomm.call.repo.js` and `participantCall` in the pipeline. Teach these two
about participants, and the record, transcript and summary follow. For the
record of a group: only people with a `joined_at`.

### 3.5 The life of a group call

The call:

| From | To | When |
| --- | --- | --- |
| (none) | `RINGING` | Someone starts it. They are `JOINED` at once and wait in the room |
| `RINGING` | `IN_CALL` | The second person is in. `connected_at` = now, the 30 minutes start |
| `RINGING` | `CANCELLED` | The starter leaves while alone |
| `RINGING` | `NO_ANSWER` | Nobody rings any more and nobody came for 2 minutes, or 10 minutes in all |
| `IN_CALL` | `ENDED` `ended_by_host` | The host presses End for Everyone |
| `IN_CALL` | `ENDED` `everyone_left` | Nobody left, or one person alone for 2 minutes with nobody ringing |
| `IN_CALL` | `ENDED` `max_duration` | 30 minutes |
| `RINGING`, `IN_CALL` | `FAILED` `call_server` | The call server is gone for 30 s (§3.6) |

A one-to-one call that grows ends as `ENDED` `became_group`. Add the new reasons
to `END_REASONS` in `smartcomm.call.vocab.js`, to `call-labels.ts` and to the
console, with their words. The `end_reason` CHECK was already dropped (14040).

A person:

| State | Meaning | Next |
| --- | --- | --- |
| `WAITING` | On the one-to-one call, will move when the new person answers | `JOINED`, `LEFT` |
| `RINGING` | Their devices ring, 60 s | `JOINED`, `DECLINED`, `MISSED` |
| `JOINED` | In the room | `LEFT`, `REMOVED` |
| `LEFT`, `MISSED`, `DECLINED` | May join again by the line while the call lives | `JOINED` |
| `REMOVED` | Taken out by the host. Back only if someone on the call adds them again | `RINGING` |

Rules:

- **Places.** `JOINED` + `RINGING` + `WAITING` never pass 8. A person who is
  ringing keeps their place, so nobody answers a full call. The 9th gets
  `CALL_FULL`.
- **Who may join.** Someone with a participant row, or a member of the chat the
  call was started from. For a call that grew from a one-to-one call, only
  people who were added. Everybody else gets the same 404 as an unknown call.
- **Do not disturb** and quiet hours are respected: that person is not rung, the
  starter reads "is not taking calls right now", and they can still join by the
  line.
- **Someone already on a call** is not rung over it. They get the quiet line of
  the repairs with **End and Join**. No hold.
- **Starting with nobody ticked is allowed:** the line in the chat is then the
  invitation. A person the host removed sees the line without Join.
- **All changes to one call go through one lock:** `SELECT ... FOR UPDATE` on
  the `comms_call` row, then the change, then `people_rev + 1`.
- **Ending a call closes every person in the same transaction:** `JOINED` and
  `WAITING` become `LEFT`, `RINGING` becomes `MISSED`. Forget it once, and the
  index of §3.4 keeps those people "on a call" for ever.
- **Capacity.** `GROUP_CALL_MAX_LIVE` (20) rooms over all companies, counted on
  the call server itself. Above it:
  `GROUP_CALLS_FULL`, "All group calls are in use. Try again in a few minutes."

### 3.6 Who is really on the call

1. Leaving by the button: `POST /leave`, at once. **Closing the page is not
   leaving,** as the repairs made it for one-to-one calls: a browser cannot tell a
   refresh from a goodbye. The last request of the page (`pagehide`, `keepalive`)
   says "page closed"; the server looks again 30 s later and writes `LEFT` if no
   new signal came. A refreshed page is back long before, through
   `GET /calls/current` and `POST /join`.
2. Every 20 s each device in the room sends `POST /calls/:id/alive`, as today.
3. A clock job per live group call, every 30 s: for each `JOINED` person silent
   for 45 s, ask the call server who is in the room. Not there: `LEFT`, at the
   time of their last signal. There: leave them. Shorter than the 75 s of
   one-to-one calls, because here a second witness is asked.
4. **An empty list proves nothing.** `listParticipants` of a room that no longer
   exists answers an empty list, not an error (tested). Ask `listRooms([callId])`
   first.
5. **No room, or no answer from the call server,** makes nobody `LEFT`: their apps
   are coming back by themselves (§7.6). Seen twice in a row while someone still
   sends a signal, it ends the call as `FAILED` `call_server`. When nobody sends a
   signal any more, the call ends as `everyone_left`, whatever the call server
   says.
6. Redis in doubt means "still there". The 30 minutes remain the last word, as
   today.
7. **The comparison goes both ways.** Someone in the room without a `JOINED` row
   is taken out of it. This closes every race between a pass and a removal.
8. The safety sweep closes any room older than 45 minutes: 10 of waiting, 30 of
   call, and a margin.

Reuse `smartcomm.call.clock.js` (new job names on `comms-call-clock`) and the
safety sweep. The presence keys that hold "this person is on call X"
(`rememberActiveCall`, `forgetActiveCall`) must be written per person, so "busy"
is right for both kinds.

### 3.7 A one-to-one call becomes a group

1. Someone on the call presses **Add Someone** and picks a colleague.
2. The server creates the group call: the two people `WAITING`, the new one
   `RINGING`, `from_call_id` set. **The one-to-one call goes on untouched.** Both
   apps read "Ringing Berthe".
3. Declined or no answer after 60 s, and nobody else ringing: the group row
   closes (`NO_ANSWER`) and the two read "Berthe did not answer". Nothing else
   changes for them. If the two hang up while she still rings, her ring stops and
   the group row closes (`CANCELLED`).
4. Answered: the group call is `IN_CALL`, `connected_at` = now. The new person
   enters the room; the two get `call:group_move` and enter it too.
5. Each of the two keeps hearing the other directly **until the other's sound
   really arrives from the room**, then fades from one to the other in 20 ms
   (§7.2). Measured: 0 to 5 ms without sound; the new person hears after about
   1.8 s.
6. Both have moved: the one-to-one call ends as `became_group`. Its own
   transcript and summary follow, as decided (answer 6). Each device closes the
   recording of the first call and starts a new one for the group, from the same
   microphone, so not a word is lost and none is in both.
7. **A failed move must never cost the call they had.** The direct call stays open
   until both are in the room. If one of the two cannot enter, their app keeps
   trying (§7.6) and the two still hear each other directly. After 30 s: if one is
   in and the other not, the direct call ends and the other reads "You could not
   join the group call" with **Join Again**; if neither is in, the group call ends
   as `call_server` and the direct call simply goes on.

Load the call library while the phone rings, so step 5 is instant. The two find
the group call in their conversation; the third person, who is not in that
conversation, finds it under Calls.

### 3.8 Endpoints

All under `/api/tenant/smartcomm`, gated by `callView` (or `callCreate` where
marked), `callsOn` and a new `groupCallsOn = requireFeature("group_calls")`. Add
its sentence to `OFF_MESSAGES` in `src/middleware/feature-gate.js`.

| Endpoint | Who | What |
| --- | --- | --- |
| `POST /calls/group` | `callCreate` | `{group_id, ring: [user_id], record}`. Creates the call and the room, rings, answers with a pass |
| `POST /calls/:id/join` | invited, or member of the chat | Answers a ring, joins by the line, or returns after a refresh. A new pass each time |
| `POST /calls/:id/leave` | on the call | `{closing: true}` when it is only the page that closes (§3.6) |
| `POST /calls/:id/decline` | ringing | The existing route learns group calls |
| `POST /calls/:id/people` | on the call | `{user_ids}`. On a one-to-one call it starts §3.7 |
| `DELETE /calls/:id/people/:userId` | host | Remove |
| `POST /calls/:id/people/:userId/mute` | host | Mute one |
| `POST /calls/:id/mute-all` | host | |
| `POST /calls/:id/lock` | host | `{locked}` |
| `POST /calls/:id/host` | host | `{user_id}`: hand over now. `{next: user_id}`: when I leave |
| `POST /calls/:id/end` | host | End for everyone |
| `POST /calls/:id/record` | caller or host | From G0 |
| `POST /calls/:id/show` | on the call, a computer | `{on}`. One at a time; the host may stop someone else's (G5) |

`join` answers: the call, the people, `seat`, `pass`, `url`, `server_now`,
`ends_at`, the recording state, `next_part`, and the noise-filter setting. A page
that refreshed needs nothing else to be back.

`GET /calls/capabilities` gains `group: {available, max_people}`: the app shows
nothing about groups without it. `GET /calls`, `/calls/:id`, `/calls/current` and
`/calls/ringing` return group calls too, with `kind` and `people`. **Every existing read must be checked:**
`getCall` joins on `callee_id` and would lose a group row. The full list of
readers is in §10.4.

Limits: the dial limiter covers `group`; `join` 60 in ten minutes per person (one
return can take 17 tries, §7.6); `people` 10 a minute per person; host actions 60
a minute per call.

### 3.9 Events

New names on purpose: a page opened before the update ignores them, where a
`call:ringing` for a group would show it a call it cannot answer.

| Event | To | Holds |
| --- | --- | --- |
| `call:group_ringing` | each person rung | who calls, the chat's name, how many people, recorded or not, 60 s |
| `call:group_state` | everyone `WAITING`, `RINGING`, `JOINED` | the whole state: `rev`, status, host, presenter, lock, recording, `ends_at`, every person with name, photo, seat and state |
| `call:group_notice` | everyone `JOINED` | one line to show, nothing to keep: who added, removed or muted whom, microphones locked, new host |
| `call:group_move` | the two of a one-to-one call | the group's id |
| `call:group_ended` | everyone who was on it | reason, length |
| `call:group_progress` | the chat's members | live or not, how many, two names. At most one every 2 s per call |

`call:group_state` is always the full state, never a difference. The app keeps
the highest `rev` and ignores older ones. A missed event then costs nothing: the
next one, or `GET /calls/current`, repairs it.

Sound state (who speaks, who is muted now, whose network is weak) comes from the
room itself and is not sent through Praxis.

### 3.10 In the app

New files in `client/src/features/comms/call/`:

| File | Does |
| --- | --- |
| `room-engine.ts` | The only file that imports `livekit-client`, and only by `import()`. Enter, publish, mute, listen, measure, leave |
| `group-session.ts` | The store of the live group call: state, people, actions. Same shape and same guards as `call-session.ts` |
| `hand-over.ts` | §3.7 step 5 |
| `group-start-panel.tsx` | Who to ring, the Record tick, Start |
| `group-stage.tsx`, `group-people.tsx` | The faces, the host's menu |
| `screen-share.ts`, `screen-view.tsx` | G5 |

- `livekit-client` weighs 168 KB compressed. It must never be in the first
  download: load it when a group rings or the start panel opens. `check:bundle`
  must stay green.
- **Do not copy** the microphone, the noise filter, the recorder, the upload
  outbox, the wake lock, the ring sounds or the call view. Export what is needed
  from the existing files (`openMic`, `primeRemoteAudio`, `applyNoiseSuppression`,
  `CallRecorder`, `UploadOutbox`) and use them.
- One call at a time on a device: `call-session.ts` and `group-session.ts` must
  each refuse while the other is live, except during the hand-over.
- Everything started by a tap on an iPhone must happen inside that tap: the
  microphone, the audio context and `room.startAudio()`. When
  `room.canPlaybackAudio` is false, show the existing "Tap to Enable Ring Sound"
  kind of button, worded for the call.
- Room options that were tested: `adaptiveStream: true`, `dynacast: true`,
  microphone published with `dtx: true`, `red: true`, 32 kbit/s. **Keep `red`:**
  with one packet in five lost, invented speech was 1.2 % with it and 5.8 %
  without.
- **Always give our own list of address finders, empty:**
  `rtcConfig: { iceServers: [] }`. Left alone, the library sends every person's
  internet address to servers of Twilio and Google (seen in the test). Our call
  server has a public address and needs none; entering works the same (tested).

### 3.11 Whose network is weak

LiveKit's own indicator is too slow for people: with a network cut, it said
"poor" after 14.6 s and "left" after 21 s (tested). So:

- Each device measures itself every 2 s (round trip, jitter, loss) with the
  existing `qualityFor` and tells the room when it changes, and at least every
  3 s, by a small data message. The receiver accepts only the known fields.
- Each device also notices when someone's sound stops arriving: no packet for
  1.5 s from a person who is not muted means **Reconnecting**. Silence still
  sends a packet every 0.4 s, so this is not confused with a quiet person.
- A muted person sends no sound: for them, no data message for 8 s means
  Reconnecting.

Measured with this method: shown after 1.7 s, and back 0.48 s after the network
returned. Draw it with the existing three bars (`QualityLine`).

### 3.12 What people see

- **Chat header of a group:** the phone icon, as in a one-to-one conversation
  (`team-chat.tsx`). It opens the start panel: people to ring, the tick **Record
  This Call**, **Start Call**. With 8 people or fewer in the chat, everyone is
  ticked; with more, nobody is.
- **The ring:** "Operations. Amadou is calling the group. 5 people." and the
  recording line. Answer or Decline.
- **The others in the chat:** a line at the top of the conversation and a mark in
  the chat list: "Call in progress, 4 people", **Join**.
- **The call:** up to 8 faces with name, microphone, three bars, a ring around
  who speaks. Mute, Add Someone, Share Screen (computers), Leave. For the host a
  menu: Mute Everyone, Lock Microphones, End for Everyone; and on a person: Mute,
  Remove, Make Host.
- **Every state says something:** joined, left, added by, removed, muted by the
  host, microphones locked, reconnecting, 5 minutes left, 1 minute left.
- Both designs the company can choose (`CallScreen` `route` and `portrait`) must
  look right with 3 and with 8 people, on a 375 px phone and on a computer, light
  and dark, English and French.
- Leaving asks nothing. **End for Everyone** asks with `useConfirm()`.
- In the thread, one line: "Group call, 12 min, 5 people", opening the record.

### 3.13 When something fails

| What happens | What people see | What the server does |
| --- | --- | --- |
| One person's network drops | "Reconnecting" on their face within 2 s, "Connection lost. Reconnecting" on their own screen | Nothing at first |
| It does not return in 30 s | Their own app leaves the call and offers **Join Again** | `LEFT`, at the latest 75 s after the cut |
| UDP is blocked where they are | Nothing: the browser uses TCP 7881 by itself (tested) | |
| Neither UDP nor TCP 7881 passes | The app tries once more through our relay (§6, trap 5) | |
| The call server is down before the call | The start panel says "Group calls are not available right now. One-to-one calls work." | `capabilities` says so, checked at most every 15 s |
| The call server crashes and comes back | "Reconnecting", then the call goes on by itself (tested, §7.6) | `join` makes the room again |
| It does not come back within 30 s | "The group call was cut. Start it again." with the button | `FAILED` `call_server`; what was recorded is still transcribed |
| The Praxis server restarts during a call | Nothing. Sound does not pass through it | The apps ask for the state when their socket is back |
| The main server is lost | Calls end. The stand-in offers one-to-one calls only | No call server runs there, so `healthy()` is false |

### 3.14 Security and privacy

- **The sound now passes through our own server** in a group, in memory, never
  written. It is encrypted on each leg, but the server could technically hear it.
  `CALLS_DATA_PROCESSING.md` says today that live sound goes device to device:
  change it in G2.
- A removed person's pass is cancelled at once (§7.3). Without that, a pass less
  than a minute old still works (tested).
- The room name and identities are ids. LiveKit's log must stay at `info`.
- Host actions check `host_id` on the locked row, in the service, not in the
  route.
- A person who is not on the call and not in the chat cannot learn that it
  exists.
- Every start, add, removal, host change, "recording on" and end is audited, as
  one-to-one calls are.

---

## 4. Rules that cut across the chapters

- **Order:** G0, G1, G2, G3, G4, G5, G6. G0 and G1 do not depend on each other.
  G5 and G6 do not depend on each other.
- **Between G3 and G4 a group call is not recorded, and says so.** The server
  answers "not recorded" for every group, the tick is not shown, and the screens
  read "This call is not recorded." Never show "recorded" before it is true.
- **Permissions:** the existing `MOD-64V`. `view` to join, `create` to start.
  Being host is a fact of the call, not a permission.
- **Feature:** `group_calls`, catalogue row in a platform seed like
  `9135_seed_call_recording_feature.sql`: `default_state` `'off'`,
  `depends_on '{calls}'`, included in every plan. The projection then gives "off"
  until the console turns it on for one company.
  `tests/security/feature-catalogue-coverage.test.js` fails without it.
- **Environment** (`src/config/env.js`, `.env.example`): `SFU_INTERNAL_URL`
  (`http://sfu:7880`), `SFU_API_KEY`, `SFU_API_SECRET`, `SFU_NODE_IP`,
  `GROUP_CALL_MAX_PEOPLE` (8), `GROUP_CALL_MAX_LIVE` (20). The app needs no
  address: it uses its own host and `/sfu`.
- **AI manifest:** `smartcomm.ai.js` reads calls. Its reads must return group
  calls with their people. No AI tool starts, joins or ends a call.
- **Alerts:** each new alert has its words in English and French in
  `src/shared/notifications/mail/words.js`.
- **Texts:** sentence case for messages, Title Case for buttons, the French in the
  same change. The words of §9 are the starting point.
- **Help Center:** from 4 January 2027 a screen changes with its chapter,
  `doc/manual/smart-comms.md` and `.fr.md`, and its pictures.
- **Budgets:** in the room within 2 s on a normal 4G line; a hand-over with less
  than 20 ms of silence; nothing added to the first download except the button.
- **Today's calls are the safety net.** Every pull request runs the whole suite,
  the one-to-one call tests unchanged. If one of them must change, explain why in
  the pull request.

---

## 5. The chapters

One chapter, one pull request, and best one new chat: it reads this file and the
code with a fresh head.

| Chapter | Size | Seen by users | Touches today's calls |
| --- | --- | --- | --- |
| G0 The caller decides about recording | medium | yes, everyone | **yes** |
| G1 The call server | medium | no | no |
| G2 Group calls, server side | large | no | reads only |
| G3 Group calls, the screens | very large | behind the switch | a little (Add Someone) |
| G4 Transcript and summary with names | large | behind the switch | **yes** |
| G5 Showing a screen | large | behind the switch | a little (the button) |
| G6 A better noise filter | small | yes, everyone | **yes** |

### G0. The caller decides if a call is recorded

`feat(comms): the caller decides if a call is recorded, and everyone sees it`

One-to-one calls, today's screens. No group code. **Auto-merge off.**

**What changes for people**

1. Where the company has recording on, a call is recorded unless the caller says
   otherwise. While it rings, the caller sees **Record This Call**, ticked. They
   can untick it, and tick it again, until the call is answered.
2. The other person reads, before answering, "This call is recorded." or "This
   call is not recorded." Both read it during the whole call.
3. **Answer Without Recording is gone.**
4. A caller who did not record can press **Record This Call** during the call.
   Both hear a short two-note sound and read "Recording started". The sound
   matters: a phone at the ear shows nothing.
5. Once it records, it cannot be stopped in that call.
6. In Settings, Calls: turning recording on asks first: "Tell your staff in
   writing that their calls are recorded before you turn this on."

**Server**

- Migration: `comms_call` gains `recording_on boolean`, `recording_on_at
  timestamptz`, `recording_on_by uuid`. Empty `recording_on` means a call from
  before this change: the old rule applies. `recording_on_at` is filled only when
  recording was turned on during the call.
- `createCall` takes `record` (default true). `recordingForCall`: false if
  `recording_declined_at` (old rows) or `recording_on = false`, else
  `recordingEnabled`.
- `POST /calls/:id/record {on}`, caller only (`NOT_CALLER`). Ringing: both ways.
  In the call: only on, else 409 `RECORDING_STAYS_ON`. Company recording off: 409
  `RECORDING_OFF`. Sends `call:recording {on, at, by}` to both.
- `acceptCall` with `record: false` (a page opened before the update), when the
  call is recorded, answers 409 `CALL_IS_RECORDED`: "Calls here are recorded.
  Press Answer to take it, or Decline." **Never accept and record anyway in
  silence.** Keep the field in the validator so this sentence is what they get.
- The ring notification's text says "This call is recorded" too, because it can be
  answered from the lock screen. If the caller changes the tick while it rings,
  send it again under the same tag, so it never says the wrong thing.
- Pipeline: a call recorded from minute 4 has no "gap" before minute 4.
  `transcriptGaps` and `assess` start at `recording_on_at`; the transcript opens
  with "Recording started at 04:10".

**App:** `call-session.ts` (`answer({record})` goes, `armRecording` runs on
`call:recording`), `incoming-ring.tsx`, `thread-call-strip.tsx`,
`call-overlay.tsx`, `call-parts.tsx` (`RecordingNotice` gains the "not recorded"
form), `calls-page.tsx`, `comms-live.tsx`, `smartcomm-api.ts`.

**Documents:** `CALLS_DATA_PROCESSING.md`; decision 2 of the first guide and its
G5 notes (superseded, 29/12/2026); `SMART_COMMS_CALLS_MANUAL_MATRIX.md`; the Help
chapters.

**Done when:** a call placed with the tick is recorded on both sides; without it,
nothing is uploaded and the server refuses a part; turned on at minute 2, both
sides hear the sound and the transcript starts there; an old page gets the
sentence; "Answer Without Recording" appears nowhere in the app or the documents.

### G1. The call server

`feat(comms): the call server for group calls, installed by hand and watched`

Nothing visible to users.

- `docker/sfu/livekit.yaml`, the compose service and network (§3.2), the
  environment, `smartcomm.room.service.js`: `configured()`, `healthy()` (kept
  15 s), `makeRoom`, `passFor`, `people`, `rooms`, `setRights`, `mute`, `remove`,
  `closeRoom`. Every call has a 3 s limit.
- `scripts/group-calls-setup.sh`, written like `scripts/turn-setup.sh`: run once
  by hand as root, safe to run again, keeps existing keys. It backs up `.env`;
  makes the key pair; finds the public address; installs the nginx block with a
  backup, `nginx -t` and a restore on failure, like
  `scripts/ops/nginx-retry-install.sh`; starts the container; checks it; restarts
  `api-standby`, `api` and `worker` in that order. Options: `--check` (says what
  it would do) and `--update` (new version: stops new group calls by a Redis flag
  that `healthy()` reads and that dies by itself after an hour, waits until no
  room is live, at most 45 minutes, then replaces the container).
- **Updates never cut a call.** On a normal stop LiveKit waits for everyone to
  leave, and Docker kills it after `stop_grace_period`. So only `--update`
  touches it. `scripts/deploy.sh` names its services one by one and must never
  name `sfu`: add a test that says so.
- Watching: `sfu` in the `calls` group of `scripts/ops/host-collector.js`; a line
  "Group call server" where the console shows the relay; an alert to the platform
  team after 3 minutes down, by the existing routing.
- A **Group Calls** step in Test Calls (`smartcomm.diagnostics.service.js`,
  `test-calls-runner.ts`): enters a room alone, sends sound, says whether UDP,
  TCP or the relay was used. It is how the owner and support will prove a phone or
  an office network.
- `doc/GROUP_CALLS_SERVER_SETUP.md`: the owner's page, plain words, one command,
  the two ports (UDP 7882, TCP 7881), how to check, how to update, how to remove.

**Done when:** from a phone on mobile data and from an office network, the test
step enters the room; the address offered is the public one; Postgres and Redis
cannot be reached from the container; a deploy during a live room changes nothing;
the container stopped by hand is reported within 3 minutes and one-to-one calls
still work.

### G2. Group calls, server side

`feat(comms): group calls on the server, behind a switch`

- Migration (§3.4), feature seed, `smartcomm.group-call.repo.js`,
  `smartcomm.group-call.service.js`, routes, validators in `packages/shared`,
  events, clock jobs, ring notifications per person (`ringPush` and `ringCancel`
  learn a list; `data.kind: "group_ring"`), missed group calls
  (`MISSED_CALLS_SQL`, and an alert `comms.group_call_missed` for a person who is
  not in the chat), presence per person, counters for the console.
- Every existing reader of `comms_call` (§10.4) answers correctly with group rows
  present. **Do this first, with a test that puts one group row in the database
  and calls each of them.**
- `CALLS_DATA_PROCESSING.md`: the live sound of a group passes through our server.
- `scripts/load-calls.js` learns groups: 5 calls of 8.

**Tests:** two people joining the last place at once; answer against ring
timeout; host leaves while someone is muted by them; the same person dialled and
added at the same moment (one live call); start, add, decline, remove, join
again; the starter returns and is host again; a person outside the chat gets 404;
a CLIENT chat is refused; the clock ends an abandoned call as `everyone_left`; no
room for one look changes nothing, for two looks ends as `call_server`; the two
hang up while the third still rings.

**Done when:** the whole life of §3.5 and §3.7 can be driven by requests alone in
the integration tests, with the call server replaced by a small stand-in.

### G3. Group calls, the screens

`feat(comms): group calls: start, join, add someone, host powers`

The largest chapter. Show the owner pictures of the start panel, the ring and the
call with 3 and 8 people **before** wiring them.

- The files of §3.10, except G5's. `comms-live.tsx` draws the group's surfaces;
  `active-call-bar.tsx`, `thread-call-strip.tsx` and `call-view.ts` learn a group.
- The Join line in the conversation and in the chat list.
- The hand-over (§3.7, §7.2). Add Someone uses `people-picker.tsx`.
- Network status (§3.11). Host powers. Sounds: a soft note when someone comes or
  goes, never more than one every 3 s.
- Phones: the lock-screen bar shows the group with Mute and Leave.
- Search: a "Start a Group Call" action if one-to-one calls have theirs
  (`check:search`).
- For the owner: turn the feature on in the console for their own tests. Real use
  starts after G4 (D16).

**Tests:** the store with a stand-in room (refresh, second device, removed, host
change, lock, old `rev` ignored); every sentence in both languages; a real-browser
run of three people with the hand-over (§8.6 says how).

**Done when:** three people on real phones, one on an iPhone with the app
installed, one on mobile data, one with a Bluetooth headset, talk for ten minutes
with one screen locked; the call server restarted in the middle does not end it; a
fourth joins by the line; the host mutes, locks, removes; someone refreshes and is
back in the room; one-to-one calls behave as before.

### G4. Transcript and summary with names

`feat(comms): group calls: a transcript with every name, and one summary`

**Auto-merge off:** it changes the pipeline one-to-one calls use.

- `smartcomm.call.pipeline.service.js` has about 58 places that know two sides.
  Replace `SIDES` by `sidesOf(call, people)`: `["caller","callee"]` for a
  one-to-one call, `["p1","p2",...]` for a group (everyone who joined). First as a
  change with no effect and all tests green, then groups.
- Drop the CHECKs on `side` of `comms_call_recording` and `comms_call_transcript`
  (14010) and enforce the value in the repository. The third table with that
  CHECK, `comms_call_live_log`, is no longer written: leave it. `declareSide`
  writes on the participant row for a group.
- **Someone who leaves and returns keeps their seat.** `join` empties
  `parts_declared` and `completed_at`, and their parts go on from `next_part`.
  Otherwise the first "I am done" stands, and what they said after coming back is
  lost. `finaliseReady` is never true before the call has ended.
- **Send only speech.** In a group each person is silent most of the time, and
  the transcriber invents words in silence. The recorder measures its own
  microphone every 100 ms and sends, with each part, the stretches that hold a
  voice. A part with less than 1 s of voice is stored but not sent. For the
  others the worker cuts the stretches out with `ffmpeg` (already in the image)
  and restores the times afterwards. Eight people for 30 minutes then cost about
  $0.06 to transcribe instead of $0.45 (estimate from the price list).
- Times: each part's start comes from the repairs; correct the device's clock with
  `server_now` from `join`.
- **Two phones in one room** hear the same voice. When two people have the same
  sentence within 2 s, keep the louder one.
- `buildTurns`, `buildAttributedTranscript`, `transcriptGaps`, `assess`,
  `participantNames`, `cardsForCallIds` take a list of people.
- Summary: `packages/shared/schemas/call-summary.js`: a speaker is `caller`,
  `callee` or `p<number>`. In a group an unreadable speaker becomes "nobody
  named", never the starter. The prompt lists the people by name and says how many
  there are.
- Posting and telling (D12): the starter's rules for a chat group; the alert
  `comms.call_summary_ready` for everyone when the group grew from a one-to-one
  call. Only the starter edits, sends or rewrites.
- When it is live for the first company, add this file to `DEVELOPER` in
  `src/services/ai/knowledge/documents.js`. Not before: the assistant inside
  Praxis would promise a feature nobody has.
- Reading: only people who were `JOINED` see the transcript. The screens
  `transcript-conversation.tsx`, `call-record.tsx`, `call-summary-card.tsx`,
  `calls-list.tsx` show names for any number.
- Erasing one person (`eraseUserCallRecords`) from a group deletes **their** audio
  and their lines, and the summary and drafts of that call. The others' words
  stay. For one-to-one calls nothing changes.
- **Not tested in the study:** the quality of a real group transcript. Before
  merging, have the owner make one real call of three people in French and English
  and read the result.

**Done when:** that real call reads correctly, each sentence under the right name;
a silent participant is "said nothing", not "not recorded"; one-to-one transcripts
are identical to before on the same recordings.

### G5. Showing a screen

`feat(comms): show a Praxis page or a window in a call`

- **This Praxis Page** first, **Another Window** second. Computers only; on other
  devices the button is absent, not refused.
- Praxis's own page, tested recipe in §7.4: capture this tab, keep only
  `document.body`, and put the call's own surfaces in the browser's top layer,
  where the capture does not see them. Colleagues see the page with its windows,
  lists and panels, and not the call card. Chrome and Edge 132 or newer. Older
  versions and other browsers: offer Another Window only.
- **Move to the top layer** (`popover="manual"`): the call card, bar, ring, and
  the pop-ups that announce a chat message, so a private message is never shown to
  the others. Keep `pointer-events: auto` on them: with a window open the page
  ignores presses, and the call card must not (tested, works).
- The picture goes on when the person opens another tab (tested) and when they
  change page inside Praxis. It stops on a refresh: say "Your screen is no longer
  shown" and offer to show it again.
- One at a time: `POST /show` sets `presenter_id` and gives the right; the call
  server refuses anyone else's picture (tested). Taking the right back removes the
  picture at once.
- **Voice first** (§7.5): the viewer's app slows, then pauses the picture when
  voices suffer, says so, and offers Show Anyway.
- Phones: the picture fills the width, pinch to enlarge, starts at one picture a
  second.
- **In a one-to-one call** the same button works, where `group_calls` is on.
  `POST /show` makes a room under the call's own id, sets `media` to `ROOM` and
  sends `call:group_move` with that id; both devices ask `/join` for a pass and
  hand the sound over as in §3.7. It stays one call with one transcript, because
  each device records its own microphone whatever the path. It stays in the room
  until it ends.
- The person showing always sees a line: "You are showing this page", **Stop
  Showing**.
- Never recorded. No check of rights (answer 5).

**Done when:** two colleagues, one on an iPhone and one on an Android phone, read a
table shown from a computer; a window opened on the page is seen and the call card
is not; on a line held to 500 kbit/s voices stay clean and the picture pauses by
itself; two people pressing Share at once: one shows, the other reads who is
showing.

### G6. A better noise filter

`feat(comms): a stronger noise filter for every call`

The package already used (`@sapphi-red/web-noise-suppressor`) also contains
GTCRN, unused today. On a speech-quality score over four kinds of noise it did
better than the current filter: 1.50 / 1.88 / 1.26 / 2.01 against 1.30 / 1.59 /
1.37 / 1.15, for 4.3 % of a processor core on the test machine. It was better on
three noises and slightly worse on one.

Add it in `noise-suppression.ts`, for both kinds of call, behind the same company
setting. Try it first on three real phones, one of them cheap, with someone in a
noisy yard. Keep the current filter if GTCRN fails to start or falls behind.

---

## 6. Traps already found

1. **An empty list of rights is "everything".** §3.3.
2. **An empty list of people is not "nobody".** §3.6.
3. **After microphones are unlocked, each device must publish its microphone
   again.** Locking removes it (tested; publishing again takes 38 ms). It comes
   back muted; the person opens it.
4. **Muting by the host is instant, opening is refused** by the call server
   itself (`remote unmute not enabled`). Leave it so.
5. **The relay's limits are made for two voices.** `TURN_USER_QUOTA` is 12
   connections per credential, and one-to-one calls use one credential per call:
   give each participant their own `turn_token`. `TURN_MAX_BPS` is 64,000 bytes a
   second (512 kbit/s): eight voices just fit, a screen does not; raise it to
   200,000 in G1. `TURN_TOTAL_QUOTA` is 400 for everybody: so the app enters the
   room **without** the relay first, and only tries with it when that fails,
   otherwise groups could use up the relay one-to-one calls need. The relay
   reaching the call server on the same machine is not tested: prove it in G1.
6. **On a weak line the call server does not protect voices by itself.** With a
   picture on, a 400 kbit/s line had 3 to 17 % invented speech whatever the server
   setting. The rule in the viewer's app does (§7.5).
7. **Do not trust `active speakers` for the transcript.** Each device's own
   recording says who spoke.
8. **LiveKit's defaults keep an empty room 5 minutes.** Set `emptyTimeout: 120`,
   `departureTimeout: 60`, and close the room when the call ends.
9. **A page opened yesterday** knows nothing of groups. New event names, and
   refusals with a sentence, keep it honest (§3.9, G0).
10. **Whisper invents sentences in silence.** Never send a silent part (G4).
11. **The library calls Twilio and Google by default** to find the person's
    address. Our own empty list stops it (§3.10). Put a test on it: it is a
    privacy promise.
12. **Two people in the same room** send each other's loudspeaker back as an echo
    to everyone else. No filter cures it: one of the two mutes and turns the sound
    off. Say it in the Help chapter, and that is one reason the host can mute.
13. **Fake microphone flags in test browsers** also change what a shared tab looks
    like: `restrictTo` disappears. Give the presenter's browser its sound by
    script.

---

## 7. Recipes that were tested

### 7.1 Enter the room

```ts
const { Room, RoomEvent, Track } = await import("livekit-client");
const room = new Room({ adaptiveStream: true, dynacast: true });
await room.connect(`wss://${location.host}/sfu`, pass, { rtcConfig: { iceServers: [] } });
await room.localParticipant.publishTrack(micTrack, {
  source: Track.Source.Microphone, dtx: true, red: true, audioPreset: { maxBitrate: 32_000 },
});
```

`micTrack` comes from the existing microphone and noise filter. Times in §8.2.

If this fails (neither UDP nor TCP gets through), try once more with our relay
only: `rtcConfig: { iceServers: <the relay, this person's credential>,
iceTransportPolicy: "relay" }`. Not tested through the relay: G1 proves it.

### 7.2 From the direct call to the room without a hole

For each person: play the direct sound at full volume and the room's sound at
zero, both through one `AudioContext`. Look at the room's sound every 10 ms with
an `AnalyserNode`. When any sample passes 0.0001, the voice has really arrived:

```ts
const t = ac.currentTime;
roomGain.gain.setValueAtTime(0, t);
roomGain.gain.linearRampToValueAtTime(1, t + 0.02);
directGain.gain.setValueAtTime(1, t);
directGain.gain.linearRampToValueAtTime(0, t + 0.02);
```

Keep sending on the direct connection: the other may not have switched yet. Each
closes it 3 s after both are `JOINED`. Do not switch on "connected" or
"subscribed": the first sound comes later, and that is the hole people hear. A person who says
nothing at that moment still sends comfort noise; if nothing passes the threshold
in 3 s, switch anyway.

Not tested on an iPhone, where sound through an `AudioContext` can behave
differently (volume, earpiece). If it does, keep the two players of today and
exchange their `muted` at the same instant: a small click at worst, no hole.

### 7.3 Make the room, give a pass, take someone out

```js
await rooms.createRoom({ name: callId, emptyTimeout: 120, departureTimeout: 60, maxParticipants: 8 });

const pass = new AccessToken(key, secret, { identity: userId, ttl: "10m" });
pass.addGrant({ roomJoin: true, room: callId, ...rightsOf(call, person) });

// Out, and the pass already in their hands stops working:
await rooms.removeParticipant(callId, userId, {
  revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1),
});
```

Then the old pass is refused ("invalid token: revoked") and a new one works.
Measured: muted by the host in less than 0.1 s, removed in 86 ms, everyone out in
76 ms.

### 7.4 Show this page without the call on it

```ts
document.body.style.isolation = "isolate";          // needed by restrictTo
callLayer.popover = "manual"; callLayer.showPopover(); // the top layer is not captured

// "This Praxis Page" is offered only where `"RestrictionTarget" in window`.
const stream = await navigator.mediaDevices.getDisplayMedia({
  video: { frameRate: { max: 5 } }, audio: false,
  preferCurrentTab: true, selfBrowserSurface: "include",
});
const track = stream.getVideoTracks()[0];
try {
  await track.restrictTo(await RestrictionTarget.fromElement(document.body));
} catch {
  // They picked another tab (refused) or a window (no restrictTo): show it as Another Window.
}
track.contentHint = "detail";
await room.localParticipant.publishTrack(track, {
  source: Track.Source.ScreenShare, videoCodec: "vp9", scalabilityMode: "L1T3",
  backupCodec: { codec: "vp8" }, simulcast: false,
  screenShareEncoding: { maxBitrate: 800_000, maxFramerate: 5 },
  degradationPreference: "maintain-resolution",
});
```

What each way shows, compared in a real Chromium with a window, a list and the
call card on the page:

| Way | The page's windows and lists | The call card |
| --- | --- | --- |
| Restrict to `<main>` | hidden | hidden |
| Crop to `<main>` (Region Capture) | seen | **seen** |
| Restrict to `<body>`, call card in the top layer | **seen** | **hidden** |

Praxis draws its dialogs, menus, lists, tooltips and drawers on `document.body`,
outside `<main>`: that is why restricting to `<main>` is wrong. The backup codec
was not tested; the VP9 setting was.

### 7.5 Voice first, on the viewer's side

Every second, over the last 3 seconds and over all voices, take the share of
invented sound from `inbound-rtp`: `concealedSamples - silentConcealedSamples`
over `totalSamplesReceived`.

- More than 3 %: `publication.setEnabled(false)`. Say "Picture paused to keep the
  voices clear" with **Show Anyway**.
- Clean for 10 s: `setVideoFPS(1)`, then `setEnabled(true)`.
- Clean for 10 s more: full rate. Each new pause doubles the wait, up to 60 s.

Measured: after a pause, voices were clean within 2 to 4 s even on 300 kbit/s.
With one picture a second, a 500 kbit/s line stayed at 0 % and a 300 kbit/s line
went back to 4.2 %: there the picture stays paused, and that is right.

### 7.6 Come back after a cut

The library comes back by itself from a short cut, and better than we could: from
Wi-Fi to mobile data in under a second. But when the call server has restarted it
waits too long (14 s in the test), then gives up without a reason. So our app
takes over after 3 seconds:

```ts
const over = new Set([R.CLIENT_INITIATED, R.DUPLICATE_IDENTITY, R.PARTICIPANT_REMOVED, R.ROOM_DELETED]);
const watch = () => { timer ??= setTimeout(() => { current = null; room.disconnect(); comeBack(); }, 3000); };
room.on(RoomEvent.SignalReconnecting, watch).on(RoomEvent.Reconnecting, watch);
room.on(RoomEvent.Reconnected, () => { clearTimeout(timer); timer = null; });
room.on(RoomEvent.Disconnected, (reason) => {   // the reason can be undefined
  clearTimeout(timer);
  if (current === room && !over.has(reason)) comeBack();
});
```

`comeBack`, for 30 s: ask `POST /join` for a new pass (3 s limit), enter with
`{ websocketTimeout: 4000, peerConnectionTimeout: 6000, maxRetries: 0 }`, and if
either fails wait 0.5, 1, 2, then 2 s each time. After 30 s: "The group call was
cut" (§3.13).

On the server, `join` always calls `makeRoom` first. Making a room that exists
changes nothing (tested: same room, people still in). Rights are applied again on
the first signal (§3.3), because a new room knows only the pass.

Tested with two people: call server gone for 8 s, both hear each other again 2 s
after it is back; one person's line cut for 8 s, sound is back the moment the line
is.

---

## 8. What was measured

In real Chromium browsers, each in its own network, against LiveKit 1.14.1, with
recorded voices.

### 8.1 Weight on the line, per person

| | Sends | Receives |
| --- | --- | --- |
| 3 people, noise everywhere | 59 kbit/s | 110 kbit/s |
| 5 people, noise everywhere | 68 | 248 |
| 8 people, noise everywhere | 74 | 462 |
| 8 people, silence really silent | 18 | 94 |
| 8 people without a call server (for comparison) | 405 | 405 |
| A page shown, standing still | + 30 to 100 | + 0 to 100 |
| A page shown, scrolling | up to + 930 | up to + 800 |

Voices alone are clean at 300 kbit/s; at 200 kbit/s they already suffer (8.4 %).

### 8.2 Speed

| | |
| --- | --- |
| Entering a room, until the others are heard | 0.1 s on a perfect line; 1.0 s with the server 110 ms away and back; 1.8 to 2.1 s at 200 ms with 1 % lost |
| One-to-one to group | 0 to 5 ms without sound; the new person hears after 1.8 s |
| Page refreshed | back in the room after 0.2 s, hearing after 0.4 s |
| Wi-Fi to mobile data | 0.45 to 0.76 s of silence |
| Delay mouth to ear | 177 ms with the server 110 ms away and back; 275 ms at 200 ms |
| Network cut, seen by the others | 1.7 s with our own method; 14.6 s with LiveKit's |

### 8.3 Losses

Invented speech with one packet in five lost: direct 6.5 %, through the server
5.8 %, through the server with `red` 1.2 %.

### 8.4 The main server

| Load | One processor core | Memory |
| --- | --- | --- |
| 1 call of 8 | 8 % | 122 MB |
| 5 calls of 8 | 29 % | 305 MB |
| 10 calls of 8 | 46 % | 380 MB |
| 1 call of 8 with a page shown, scrolling | 8 % | 123 MB |
| One room of 30 | 47 % | 245 MB |

The main server has 6 cores. The line, not the processor, is what grows with
shared screens: 7 people watching at 0.8 Mbit/s is about 6 Mbit/s out per call.
Memory reached 396 MB at most in all runs, so the 768 MB limit has room.

### 8.5 Not tested

Real phones, Bluetooth, an iPhone with its screen locked, the container behind
Docker's network, the relay in front of the call server, a real group transcript,
the VP8 backup picture. Each has its place in a "done when".

### 8.6 Building the test bench again

A cloud session can do all of it. Chromium is there. LiveKit builds from source:
`go mod download github.com/livekit/livekit-server@v1.14.1`, copy that folder out
of the module cache, then in the copy `GOTOOLCHAIN=auto go build -o livekit-server
./cmd/server`. (`go install` refuses it: its `go.mod` has `replace` lines.)

- One Linux network namespace per person, joined to a bridge, with `tc netem` for
  delay, loss and a rate limit in each direction. Reset every limit at the start
  of a run: those of the last one stay.
- Start each browser inside its namespace (`ip netns exec`), with
  `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`,
  a different voice per person, and turn off
  `WebRtcHideLocalIpsWithMdns`.
- The person showing needs the full browser under `xvfb-run` with
  `--auto-accept-this-tab-capture` and **without** the fake-device flags.
- Start the server with `NODE_IP=<bridge address>` and
  `LIVEKIT_KEYS="<key>: <secret of 32 characters or more>"`, and a small HTTPS
  page server that passes `/sfu/rtc` on, as nginx will.
- Read `getStats()` on every device for the numbers of §8.1 to §8.3.

---

## 9. Words

A starting point. The glossary (`doc/BRAND_GLOSSARY_FR_EN.md`) wins.

| English | French |
| --- | --- |
| Start Call | Démarrer l'appel |
| Record This Call | Enregistrer cet appel |
| This call is recorded. | Cet appel est enregistré. |
| This call is not recorded. | Cet appel n'est pas enregistré. |
| Recording started | Enregistrement démarré |
| {{name}} is calling the group | {{name}} appelle le groupe |
| Call in progress, {{n}} people | Appel en cours, {{n}} personnes |
| Join | Rejoindre |
| Join Again | Rejoindre à nouveau |
| End and Join | Terminer et rejoindre |
| Add Someone | Ajouter quelqu'un |
| {{who}} added {{name}} | {{who}} a ajouté {{name}} |
| Leave | Quitter |
| End for Everyone | Terminer pour tous |
| Mute Everyone | Couper tous les micros |
| Lock Microphones | Verrouiller les micros |
| The host has locked the microphones. | L'organisateur a verrouillé les micros. |
| {{name}} muted you | {{name}} a coupé votre micro |
| Remove from Call | Retirer de l'appel |
| Make Host | Nommer organisateur |
| This call is full (8 people). | Cet appel est complet (8 personnes). |
| Share Screen | Partager l'écran |
| This Praxis Page | Cette page Praxis |
| Another Window | Une autre fenêtre |
| You are showing this page | Vous montrez cette page |
| Stop Showing | Arrêter de montrer |
| Picture paused to keep the voices clear | Image en pause pour garder les voix claires |
| Show Anyway | Afficher quand même |
| Group calls are not available right now. One-to-one calls work. | Les appels de groupe ne sont pas disponibles pour le moment. Les appels à deux fonctionnent. |
| Group call, {{min}} min, {{n}} people | Appel de groupe, {{min}} min, {{n}} personnes |

---

## 10. Index

### 10.1 Migrations

| Chapter | Tenant | Platform |
| --- | --- | --- |
| G0 | `comms_call`: 3 columns | |
| G2 | `comms_call`: 8 columns, `callee_id` may be empty, one index re-created; `comms_call_participant`; `feature_state` and `ai_feature_flag` rows | Seed: `group_calls` |
| G4 | Drop the two `side` CHECKs; voice stretches on `comms_call_recording` | |

Take the next free number on the day. Each is reversible, can run twice, and says
its DOWN. On 29/12/2026 the last ones were tenant 16412 and platform 0156.

### 10.2 New error codes

`CALL_IS_RECORDED`, `RECORDING_STAYS_ON`, `CALL_FULL`, `GROUP_CALLS_FULL`,
`GROUP_CALLS_UNAVAILABLE`, `NOT_HOST`, `SOMEONE_IS_SHOWING`, `STAFF_CALLS_ONLY`.
Each with a sentence for the person. `RECORDING_OFF` and `NOT_CALLER` exist
already: reuse them. Run `node scripts/generate-api-docs.js`.

### 10.3 New files

Server: `smartcomm.room.service.js`, `smartcomm.group-call.repo.js`,
`smartcomm.group-call.service.js`, `docker/sfu/livekit.yaml`,
`scripts/group-calls-setup.sh`, `doc/GROUP_CALLS_SERVER_SETUP.md`.
App: §3.10.

### 10.4 Every reader of `comms_call` today

Each must be right with group rows present (G2) or with more than two people (G4):

- `src/modules/smartcomm/`: `smartcomm.repo.js` (chat list, thread, missed
  calls), `smartcomm.call.repo.js`, `smartcomm.call.service.js`,
  `smartcomm.call.pipeline.service.js`, `smartcomm.call.vocab.js`,
  `smartcomm.ai.js`, `smartcomm.diagnostics.repo.js`,
  `smartcomm.diagnostics.service.js`
- `src/services/platform/`: `comms-metrics.service.js`,
  `comms-call-canary.service.js`, `purge/files.js`, `purge/labels.js`
- `src/jobs/handlers/comms-call-canary.js`, `scripts/load-calls.js`,
  `scripts/video/ground.js`
- `client/src/lib/audit-action.ts`,
  `platform-console/src/features/ops/OpsCommsCalls.tsx`

And in the app, everything that says "caller" or "callee": `call-labels.ts`,
`call-peer.ts`, `calls-list.tsx`, `call-record.tsx`, `call-summary-card.tsx`,
`transcript-conversation.tsx`, `summary-draft.tsx`, `smartcomm-api.ts`.

---

## 11. After this: planned meetings and outside guests

Not in this programme. What is ready: `calendar_event` and
`calendar_participant`, public pages with secure links, LiveKit's own waiting
state (a person can be in the room and hear nothing until admitted; tested, they
hear 0.28 s after). What is missing: calendar files (`.ics`) in invitations, a
page for a guest without an account, and the law.

**Before any outsider can join, the owner's lawyer answers one question first:
how a guest agrees to be recorded.** The rule of G0 is for staff who signed a
procedure. It does not cover anyone else.
