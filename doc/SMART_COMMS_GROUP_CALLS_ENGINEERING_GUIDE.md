# Praxis LS: Group Calls in Smart Comms, Engineering Guide

**Status:** plan of record. Written on 29/12/2026; §5 says what is built. **Read
§0.1 first:** it says what the merged repairs changed, and it wins over the older text.
**Built from:** the owner's request and eight answers (29/12/2026), a full read
of today's call code on `main` at `31198b9` and of the first repair as it stood that
evening (pull request 1204, not merged yet), tests in real browsers against a real
call server (§8), and a second read by someone who had not written it. Where a
number is given, it was measured unless the text says "estimate" or "not tested".
The code of §7.1, §7.2 and §7.6 was run exactly as printed.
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
   those three until the lead chat has tested them (§0.1, rule 1).
5. **The owner is not a developer.** Write to them in short plain sentences. For
   every new screen, take a picture in a real browser, phone and computer, before
   it is merged.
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
| Screen kept awake, black layer in the pocket, no reload during a call, sign-out asks first, End Call said until it is heard | §3.10: reuse, do not write again. Its table says how |
| Lock-screen bar, and a key that works for one call on a locked page | §3.10, G2, G3 |
| Recording saved every 2 s, start time kept for each part | G4 |
| Mute silences the recording too | §3.10: the same for every copy of the microphone |
| Hold and its chords | Not used in a group (D9); its way of noticing a phone call is (§3.11) |

### 0.1 What the merged repairs changed (30/12/2026)

The two repairs are pull requests 1204 and 1223. The company wall is 1208, 1211 and
1218. The chapters were written before 1211, 1218 and 1223 existed. **Where this
section and an older one differ, this one is right.**

1. **Who decides.** On 30/12/2026 the owner gave the lead chat of this project full
   authority: product choices, merges, the installation on the server. Wherever this
   guide says "until the owner says yes" or "show the owner", read "until the lead
   has seen it in real browsers, phone and computer". What only a real phone can show
   goes on the list of `SMART_COMMS_CALLS_MANUAL_MATRIX.md`; it holds up no merge
   while the feature is off.
2. **A person can now have three one-to-one calls at once:** one they talk on, one on
   hold, one caller who waits. The two unique indexes of 14000 became the five of
   16510. A group row has a caller, no callee, and is never on hold, so only
   `uq_comms_call_one_live_caller` counts it by mistake. That is the one to re-create
   with `AND kind = 'DIRECT'`: the new one first, then drop the old one.
3. **The lock per person exists:** `lockPeople(client, ids)` in
   `smartcomm.call.repo.js`, sorted, held until the transaction ends. Use it
   everywhere this guide writes `pg_advisory_xact_lock`. Do not add a second key. A
   dial and an answer of a call that does not wait take no lock today, because the
   indexes were enough. A person's group is in another table, so both must take it
   now, inside `atomically`, with the insert in `guarded`.
4. **Nobody waits for a person who is in a group.** There is no hold in a group, so a
   Hold and Answer could never be offered. `createCall` lets a caller wait when
   `openCallCounts` says one answered call and nothing else. Count a group in there as
   "more than that": the caller hears busy, and the person on the group reads
   "{{name}} called" and finds the missed call.
5. **A caller who already waits when the call grows into a group** is closed as busy in
   the transaction of the move. And `releaseWaiting` must not ring somebody who is
   `JOINED` in a group: teach it the participants, or the end of the one-to-one call
   (`became_group`) rings them in the middle of the group.
6. **Add Someone needs a plain call.** Refused with 409 `CALL_CANNOT_GROW`, "Finish the
   call on hold first, then add someone.", while this call is on hold or either of the
   two has another call on hold. While the new person rings, Hold and Answer and the
   switch are refused with the existing `CALL_CANNOT_HOLD`. A phone call that takes the
   microphone of one of the two still puts the one-to-one call on hold, as always; if
   the new person answers meanwhile, the move starts, and whoever is away comes in by
   §3.7 step 7.
7. **End and Join ends all of a person's other calls,** the held one first, in one step
   with the coming in: `/join` with `leave_current: true` (30/12/2026, G3). When it is
   refused, every call is as it was. Without `leave_current` the server refuses a `/join`
   with `ON_ANOTHER_CALL` while they are on any other call, except the one this group
   grew from.
8. **A page that was refreshed comes back by itself, in one tab only.** The one-to-one
   calls do it with `call-memory.ts` (what the device remembers, and a lock per call).
   Use the same file for a group: its side is `p<seat>`, and it also keeps the `stay`.
   It forgets a call after 40 minutes and a group can last 50: raise that.
   The switch between TEST and LIVE is such a refresh and nothing more: it used to
   end the call, and took the owner out of his own on 31/12/2026.
9. **A locked page has a line of its own for its call** (`openCallLine`, `callKeyRoom`
   in `src/realtime/index.js`). It hears only the events of `CALL_KEY_EVENTS`: add
   `call:group_state`, `call:group_notice` and `call:group_ended`, each with a
   `call_id`. The door of that line asks `liveCounterpart`, which knows two people only:
   teach it, or a locked page of a group is refused with `CALL_OVER`.
10. **The recorder moved** to `call-recording.ts`. Noticing that the phone took the
    microphone is `MicWatch` in `call-mic-watch.ts`: in a group its `hold` and `resume`
    send the `away` of §3.11 to the room instead of asking the server.
11. **The recording of a side is laid out by `layOut()`** in the pipeline, from part 1 to
    the last, each with its own start. It takes a number missing between two parts that
    follow each other as never used. With the numbering of G4 (a hundred per stay), run
    it once per stay, never over all of them.
12. **The company wall has the checks a group needs.** `assertOneSide(client, adding,
    already)` in `src/services/tenant/company-wall.service.js` refuses people of two
    companies in one chat group and counts a CEO for both sides. Call it, under the
    lock, for a start, an added person and a join by the line; it is one rule with one
    sentence. Names of other people's calls are never read: count with `asSystem`, as
    `openCallCounts` does.
13. **Migration numbers** in use on 30/12/2026: tenant up to 16510, platform up to 0160.
    G0 takes 16520, G2 16530, G4 16540, unless they are taken by then.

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
| 8 | Where the call server runs | On the main server (the owner left the choice open again on 30/12/2026; measured on both, it stays there, §8.4) | No extra cost. It can move later by one command: `GROUP_CALLS_SERVER_SETUP.md` says how, for another machine, AWS and Azure. |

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
| D9 | **No hold in a group call.** When a phone call takes someone's microphone, the others read "On another call" on their face (§3.11). Using another app changes nothing: they stay on. |
| D10 | **Recording cannot be stopped once it has started** in a call. A caller who wants none starts the call without it. |
| D11 | **The caller's recording choice covers the whole call** and carries over when a one-to-one call grows. The caller is the person who started it. The host role can change hands; this right does not. |
| D12 | **The summary** is on the call's record for everyone who was on it. When the call was started from a chat group it is also posted there, by today's rule (by itself, or after the starter checks it), so everyone in that chat reads the summary, not the transcript. When it grew from a one-to-one call it is not posted in any chat and is final at once. Everyone who was on the call and is not in the chat where it is posted is told it is ready. |
| D13 | **One person shows at a time.** A shared screen is never recorded. |
| D14 | **Voice comes before the picture.** On a weak line the picture slows, then pauses, before voices suffer. |
| D15 | **Chat groups of colleagues only.** The icon shows when `comms_group.kind` is `DEPARTMENT` (what a group made in the app gets), `PROJECT`, `DOSSIER` or empty. It is a list of what is allowed: a client's chat (`CLIENT`), an outside auditor's (`AUDITOR`) and any kind invented later stay out. Never for a portal user. |
| D16 | **Off by default per company** (`group_calls`). First one company for a week, then the others. **Not for real use before G4 is live:** until then a group call cannot be recorded, and the owner's rule is that calls are. |
| D17 | **With the company wall on** (§4), a call holds the people of one company, plus CEOs. |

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
- **Tested exactly as written here,** this file and this service, in Docker:
  browsers are offered the public address and nothing else; four people heard each
  other with nothing lost, one of them with UDP blocked (TCP 7881) and one through
  our relay with its own rules, on the same machine; the container could not reach
  another network's container nor anything the host keeps on `127.0.0.1`; killed,
  it answers again after 0.4 s. What remains for G1 is the real server: its public
  address, and a firewall at the hosting provider if there is one.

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
    error_log /var/log/nginx/error.log crit;
}
```

- Only `/sfu/rtc`. The browser uses `/sfu/rtc/v1` and `/sfu/rtc/v1/validate` and
  nothing else (tested, through this very block). The administration address
  `/twirp` stays unreachable from outside.
- `access_log off` and `error_log ... crit`: the pass travels in the address and
  must not be written to a log. Without the second line, nginx writes it down each
  time the call server is not answering (seen in the test).
- No `praxis-proxy-retry.conf` here: a call server request is never replayed.
- The page's security rules need no change: with no `connect-src`, the browser
  uses `default-src 'self'`, which covers `wss://` on the same host. The comms
  socket already relies on it. Check it once on a real iPhone.

### 3.3 Passes

Made by the Praxis server at each join, after it has checked that the person is
on the call. `src/modules/smartcomm/smartcomm.room.service.js` is the only file
that imports `livekit-server-sdk`.

- **One function says who is on a call,** `peopleOf(call)`: for a group, the
  participant rows. Passes, rights and §3.6 all read it. The room of a screen that is
  shared in a one-to-one call (G5) has no such rows: `smartcomm.call.show.js` gives a
  pass to its caller and its callee.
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

Tenant migration, next free number on the day (§0.1, 13). An existing table may only gain
plain columns, and a CHECK or foreign key on it may only be dropped
(`tests/unit/migration-constraint-ordering.test.js`); the rules then live in the
repository functions, as `END_REASONS` does.

`comms_call` gains:

| Column | Meaning |
| --- | --- |
| `kind text NOT NULL DEFAULT 'DIRECT'` | `DIRECT` or `GROUP` |
| `media text NOT NULL DEFAULT 'DIRECT'` | How the sound travels: `DIRECT` or `ROOM`. A one-to-one call that shows a screen stays `DIRECT` / `DIRECT`: only the picture has a room (G5) |
| `host_id uuid`, `next_host_id uuid` | The host now, and the one they chose |
| `presenter_id uuid` | Who is showing a screen, if anybody |
| `mics_locked boolean NOT NULL DEFAULT false` | |
| `from_call_id uuid` | The one-to-one call this group grew from |
| `people_rev int NOT NULL DEFAULT 0` | Goes up at each change (§3.9) |

(G0 has already added the recording columns, `caller_app` and `callee_app`.)

`callee_id` loses its NOT NULL: a group has no callee. `caller_id` stays and is
the starter. `group_id` stays NOT NULL: it is the chat the call was started
from, or the one-to-one conversation it grew from.

Two indexes on it:

- Re-create `uq_comms_call_one_live_caller` (16510; §0.1, 2) plus
  `AND kind = 'DIRECT'`. Otherwise someone who left their own group call could not
  place another call while it goes on.
- New, unique, on `from_call_id` where it is filled and the call is `RINGING` or
  `IN_CALL`: two people who press Add Someone at the same moment must not make two
  groups out of one call.

Two new tables:

```sql
CREATE TABLE IF NOT EXISTS comms_call_participant (
  participant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id        uuid NOT NULL REFERENCES comms_call(call_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(user_id),
  seat           int  NOT NULL CHECK (seat BETWEEN 1 AND 99),
  state          text NOT NULL CHECK (state IN
                   ('WAITING','RINGING','BUSY','DND','JOINED','LEFT','DECLINED','MISSED','REMOVED')),
  invited_by     uuid REFERENCES app_user(user_id),
  invited_at     timestamptz NOT NULL DEFAULT now(),
  joined_at      timestamptz,          -- first arrival, never overwritten
  app            int  NOT NULL DEFAULT 0,  -- what their page understands (§4, old pages)
  ring_alerts    int,                  -- as comms_call.ring_alerts (14070)
  turn_token     text,                 -- their own relay credential (§6, trap 5)
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, user_id),
  UNIQUE (call_id, seat)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_comms_call_participant_one_live
  ON comms_call_participant (user_id) WHERE state = 'JOINED';
CREATE INDEX IF NOT EXISTS ix_comms_call_participant_user
  ON comms_call_participant (user_id, invited_at DESC);

-- One row each time a person is on the call: they can leave and come back.
CREATE TABLE IF NOT EXISTS comms_call_stay (
  call_id        uuid NOT NULL REFERENCES comms_call(call_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_user(user_id),
  stay           int  NOT NULL CHECK (stay BETWEEN 1 AND 99),
  in_room_at     timestamptz,          -- first signal from inside the room
  left_at        timestamptz,
  parts_declared int,                  -- the recording of this stay
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id, stay)
);
```

- `seat` is given when a person is added to the call and is never reused, so it
  can pass 8 when people come and go. The recording "side" of a person is
  `p<seat>`: `p1`, `p2`.
- **Stays.** `/join` opens a new stay and closes the one before, except when the
  app says it is still the same page (it sends the `stay` it has: it only lost the
  line) or when the last stay was never really entered (`in_room_at` empty): then
  that one goes on. Stays say who was there when, and they keep the recordings of a
  person who came back from getting mixed up (G4).
- Add both tables to whatever lists tenant tables (purge, erasure,
  `set_updated_at` triggers). Look at how `comms_call_recording` is listed and do
  the same.

**One live call per person, over both kinds.** The two indexes cannot see each
other. Before a dial, an answer or a join, take `lockPeople` (§0.1, 3) for every
person concerned, then check both tables. One pair is
allowed: a group and the one-to-one call it grew from (§3.7).

**Always lock in this order:** the people (sorted), the one-to-one row, the group
row. A hang-up and a hand-over touch both rows at the same moment; in another
order they block each other for ever. End and Join holds two calls that have nothing
to do with each other, and two people can cross between the same two: it takes every
row before it changes any, the one-to-one calls sorted by their id, then the groups
sorted by theirs (`smartcomm.group-call.others.js`). **Never talk to the call server while a lock
is held:** change the database, then act on the room in `afterCommit`.

**A request has no transaction of its own here.** Wrap each change in
`atomically(client, fn)` and send the events with `afterCommit(client, fn)`, both
from `src/shared/db/tx.js`. Without the first, the lock is released at once and
protects nothing; without the second, people are told of a change that may not
be saved. Inside a transaction, `insertCall` as it is today breaks: after a
refused insert it asks "who is busy?", and Postgres answers nothing more until the
transaction ends. Wrap its insert in `guarded` (`src/shared/db/savepoint.js`).

**Who may see a call** is decided in two places today: `isParticipant` in
`smartcomm.call.repo.js` and `participantCall` in the pipeline. Teach these two
about participants, and the record, transcript and summary follow. For the
record of a group: only people with a `joined_at`. **Who may act on it** is not
decided there: `acceptCall`, `declineCall`, `hangup`, `reportFailure`,
`recordMediaBeat`, `ackRing` and `turnFor` each compare with the caller and the
callee themselves, and answer 404 to everybody else. Those a group uses must learn
it one by one.

### 3.5 The life of a group call

The call:

| From | To | When |
| --- | --- | --- |
| (none) | `RINGING` | Someone starts it. They are `JOINED` at once and wait in the room |
| `RINGING` | `IN_CALL` | The second person joins; in a call that grew, the first added person answers. `connected_at` = now, the 30 minutes start |
| `RINGING` | `CANCELLED` | The starter leaves while alone; in a call that grew, the two hang up before the answer |
| `RINGING` | `NO_ANSWER` | Nobody rings any more and nobody came for 2 minutes, or 10 minutes in all; in a call that grew, as soon as nobody rings any more |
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
| `BUSY` | Already on another call: not rung over it, they get the quiet line of the repairs with **End and Join** | `JOINED`, `RINGING`, `MISSED` |
| `DND` | Do not disturb: not rung, and no missed call afterwards, as today | `JOINED`, `RINGING` |
| `JOINED` | Allowed in, written by `/join`, or for the starter by starting. They are really **in the room** once `in_room_at` of their stay is written, by their first signal, 0.1 to 2 s later | `LEFT`, `REMOVED` |
| `LEFT`, `MISSED`, `DECLINED` | May join by the line while the call lives, or be added again | `JOINED`, `RINGING` |
| `REMOVED` | Taken out by the host. Back only if someone on the call adds them again | `RINGING` |

Added again means the same row: `invited_at`, `invited_by` and `ring_alerts` start
again.

Rules:

- **Places.** `JOINED` + `RINGING` + `WAITING` never pass 8. A person who is
  ringing keeps their place, so nobody answers a full call. The other states hold
  no place. The 9th gets `CALL_FULL`.
- **Who may join.** Someone with a participant row that is not `REMOVED`, or a
  member of the chat the call was started from. For a call that grew from a
  one-to-one call, only people who were added. Everybody else gets the same 404 as
  an unknown call.
- **Do not disturb** is respected: the person who added them reads "{{name}} is
  not taking calls right now", and they can still join by the line. Quiet hours
  have nothing to do with calls: they are about summaries.
- **Starting with nobody ticked is allowed:** the line in the chat is then the
  invitation. A person the host removed sees the line without Join.
- **All changes to one call go through one lock:** `SELECT ... FOR UPDATE` on
  the `comms_call` row, then the change, then `people_rev + 1`.
- **Ending a call closes every person and every open stay in the same
  transaction:** `JOINED` and `WAITING` become `LEFT`, `RINGING` and `BUSY` become
  `MISSED`. Forget it once, and the index of §3.4 keeps those people "on a call"
  for ever.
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
2. Each device sends `POST /calls/:id/alive` the moment it is in the room, then
   every 20 s, as today. The first one of a stay writes `in_room_at`, applies the
   rights again (§3.3) and raises `people_rev`, so the others learn it. **Keep the
   time of each signal,** one Redis hash per call (person, time): today's
   `markMediaAlive` keeps only the call id, and point 3 needs the time.
3. A clock job per live group call, every 30 s: for each `JOINED` person silent
   for 45 s (counted from their `/join` if they never sent a signal), ask the call
   server who is in the room. Not there: `LEFT`, at the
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
6. Redis in doubt means "still there". Count silence only from when a Praxis
   server was there to hear a signal (`servingSince`, from the repairs): while
   Praxis restarts nobody's signal arrives, and the call is fine, because its sound
   does not pass through Praxis. The 30 minutes remain the last word, as today.
7. **The comparison goes both ways.** Someone in the room without a `JOINED` row
   is taken out of it. This closes every race between a pass and a removal.
8. The safety sweep closes any room older than 45 minutes: 10 of waiting, 30 of
   call, and a margin.

Reuse `smartcomm.call.clock.js` (new job names on `comms-call-clock`) and the
safety sweep. "Busy" is decided in the database, by `findActiveCall`: teach it the
participants, so each kind of call sees the other. The same for the read behind
`/calls/current`, which joins on the callee.

### 3.7 A one-to-one call becomes a group

1. Someone on the call presses **Add Someone** and picks a colleague. Both apps
   must understand groups (§4, old pages).
2. The server creates the group call: the two people `WAITING`, the new one
   `RINGING`, `from_call_id` set, the recording choice copied. **The one-to-one
   call goes on untouched.** Both apps read "Ringing Berthe". Pressing again, by
   either of the two, adds to this same group.
3. Declined or no answer after 60 s, and nobody else ringing: the group row
   closes (`NO_ANSWER`) and the two read "Berthe did not answer". Nothing else
   changes for them. If the two hang up during the ring, the ring stops and the
   group row closes (`CANCELLED`). If the caller turns recording on during the
   ring, both calls change and the ring is sent again with the right sentence.
4. Answered: the group call is `IN_CALL`, `connected_at` = now. The new person
   enters the room; the two get `call:group_move` and enter it too.
5. Each of the two keeps hearing the other directly **until the other's sound
   really arrives from the room**, then fades from one to the other in 20 ms
   (§7.2). Measured: 0 to 5 ms without sound; the new person hears after about
   1.8 s.
6. Both are in the room (`in_room_at`, not just `JOINED`): the one-to-one call
   ends as `became_group`. **That end is not like the others:** today `call:ended`
   stops the engine and closes the microphone at once (`onTerminal`). Here
   `hand-over.ts` closes the direct connection 3 s later and the microphone stays
   open. The first call's own transcript and summary follow, as decided (answer
   6). Each device closes the recording of the first call and starts a new one for
   the group, so not a word is lost and none is in both.
7. **A failed move must never cost the call they had.** The direct call stays open
   until both are in the room. If one of the two cannot enter, their app keeps
   trying (§7.6) and the two still hear each other directly. After 30 s: if one is
   in and the other not, the direct call ends and the other reads "You could not
   join the group call" with **Join Again**; if neither is in, the group call ends
   as `call_server` and the direct call simply goes on.
8. **Someone presses Leave during the move,** or the first call reaches its own 30
   minutes: only the one-to-one call ends. The person who left becomes `LEFT` in
   the group in the same transaction, and the others go on.

Load the call library while the phone rings, so step 5 is instant. The two find
the group call in their conversation; the third person, who is not in that
conversation, finds it under Calls.

### 3.8 Endpoints

All under `/api/tenant/smartcomm`, gated by `callView` (or `callCreate` where
marked), `callsOn` and a new `groupCallsOn = requireFeature("group_calls")`. Add
its sentence to `OFF_MESSAGES` in `src/middleware/feature-gate.js`.

| Endpoint | Who | What |
| --- | --- | --- |
| `POST /calls/group` | `callCreate` | `{app, group_id, ring: [user_id], record}`. Creates the call and the room, rings, answers with a pass |
| `POST /calls/:id/join` | invited, or member of the chat | `{app, stay?, leave_current?}`. Answers a ring, joins by the line, or returns after a refresh. A new pass each time. `leave_current: true` is End and Join (§0.1, 7) |
| `POST /calls/:id/alive` | on the call | `{stay}`. §3.6. The existing route learns group calls |
| `POST /calls/:id/leave` | on the call | `{stay, closing?}`; `closing` when it is only the page that closes (§3.6). A Leave that arrives late, for a stay that is no longer the last one, changes nothing: the person has come back |
| `POST /calls/:id/decline` | ringing | The existing route learns group calls |
| `POST /calls/:id/people` | on the call | `{user_ids}`. On a one-to-one call it starts §3.7 |
| `DELETE /calls/:id/people/:userId` | host | Remove |
| `POST /calls/:id/people/:userId/mute` | host | Mute one |
| `POST /calls/:id/mute-all` | host | |
| `POST /calls/:id/lock` | host | `{locked}` |
| `POST /calls/:id/host` | host | `{user_id}`: hand over now. `{next: user_id}`: when I leave |
| `POST /calls/:id/end` | host | End for everyone |
| `POST /calls/:id/record` | the caller, nobody else (answer 7, D11) | From G0 |
| `POST /calls/:id/show` | on the call, a computer | `{on}`. One at a time; the host may stop someone else's (G5). In a call of two it answers with a pass for the picture |
| `POST /calls/:id/screen` | the two of a one-to-one call | A pass for the picture that is shared now: to look at it, and for both after a cut (G5) |

`join` answers: the call, the people, `seat`, `stay`, `pass`, `url`, `relay` (the
relay's address with a credential made from this person's own `turn_token`),
`server_now`, `ends_at`, the recording state and the noise-filter setting. A page
that refreshed needs nothing else to be back.

`GET /calls/capabilities` gains `group: {available, max_people}`: the app shows
nothing about groups without it. `GET /calls`, `/calls/:id`, `/calls/current` and
`/calls/ringing` return group calls too, with `kind` and `people`, **but only to a
page that sends `app=2` or more:** an old page rings for every row it gets from
`/calls/ringing` without looking at `kind`. For the same reason the chat list
keeps `last_call` for one-to-one calls and gives a live group call in a key of its
own, `group_call`: live, recorded or not, how many people. That is how someone who
opens Praxis after the start sees the Join line.

**Every existing read must be checked:** `getCall` joins on `callee_id` and would
lose a group row. The full list of readers is in §10.4.

Limits: the dial limiter covers `group`; `join` 60 in ten minutes per person (one
return can take 17 tries, §7.6); `people` 10 a minute per person; host actions 60
a minute per call.

### 3.9 Events

New names on purpose: a page opened before the update ignores them, where a
`call:ringing` for a group would show it a call it cannot answer.

| Event | To | Holds |
| --- | --- | --- |
| `call:group_ringing` | each person rung | who calls, the chat's name, how many people, recorded or not, 60 s |
| `call:group_state` | everyone `WAITING`, `RINGING`, `BUSY`, `JOINED`, **and once the person whose state just changed** | the whole state: `rev`, status, host, presenter, lock, recording, `ends_at`, every person with name, photo, seat, state and "in the room" or not |
| `call:group_notice` | everyone `JOINED` | one line to show, nothing to keep: who added, removed or muted whom, microphones locked, new host |
| `call:group_move` | the two of a one-to-one call | the group's id |
| `call:screen` | the two of a one-to-one call | who shares a screen, or nobody, with `people_rev` (G5). It is also in every answer to a sign of life, for whoever missed it |
| `call:group_ended` | everyone with a row, whatever its state | reason, length |
| `call:group_progress` | the chat's members | live or not, recorded or not, how many, how many places are left (whoever is being called keeps one), two names. At most one every 2 s per call |

Always to all the person's devices: someone who declines on their phone must stop
the ring on their computer. Send to people one by one with `publishToCommsUser`,
the chat's members included: `publish()` to a conversation does nothing in the
worker, and the clock jobs that end calls run there.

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
- **Muted means silent everywhere.** The microphone exists in up to three copies:
  the direct call's, the room's, the recorder's. Mute, the host's mute and the lock
  must silence all three. Forget the recorder's, and what someone says "on mute" is
  written under their name in the summary (seen in a browser: the copy goes on at
  full level).
- **The repairs built these for one call. A group needs every one of them:**

  | Theirs | For a group |
  | --- | --- |
  | `activity.hold("call")` | Hold it too, from the ring to the last piece of the recording: no update reloads the page meanwhile |
  | `syncCallAwake(phase)` | Give it the phase of whichever call is on. If each store calls it alone, the end of the one-to-one call in a hand-over lets a phone's screen go dark, and a dark phone stops its microphone |
  | `registerLiveCall` | It keeps one call; a second takes the place of the first. Register one object that asks both stores |
  | `call-end-outbox.ts` | One more word to say until it is heard: `leave`, with its `stay` |
  | `smartcomm.call.key.js`, `/held-call` | Locking Praxis ends the session, and the call goes on by this key. `join` gives one too. `/held-call` learns `alive`, `leave`, the recording, and `join` for someone who is `JOINED`: without it a locked page cannot come back from a cut. Its checks compare with the caller and the callee: teach them the participants and the stays. The key of a removed person opens nothing. It lives 45 minutes, and a group can last 50 (10 waiting, 30 of call, 10 for the last upload): give it 60 |
  | `lock-call-bar.tsx` | Time, Mute, Leave. Never a name, a face or a shared picture on a locked screen |
  | `call-view.ts`, `stripOnScreen` | While this device holds a call, one of its surfaces is on the screen |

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
- When the device itself takes the microphone away for 3 s (the repairs' way of
  noticing a phone call), the same message says `away`, and the others read "On
  another call". If the phone freezes the whole page instead, no message can leave:
  the others read Reconnecting, then "left", and the person comes back by
  themselves when the phone lets the page go on.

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
  the chat list: "Call in progress, 4 people", recorded or not, **Join**.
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
- In the thread, one line: "Group call, 12 min, 5 people". It opens the record for
  those who were on the call, and is plain text for the others.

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
- **Never show "recorded" before it is true**, nor "not recorded" before it is known.
  Between G3 and G4 no group call was recorded, and every screen said so. From G4 the
  starter's choice counts (D11), and while a page is still joining it says nothing of it.
- **Permissions:** the existing `MOD-64V`. `view` to join, `create` to start.
  Being host is a fact of the call, not a permission.
- **Feature:** `group_calls`, catalogue row in a platform seed like
  `9135_seed_call_recording_feature.sql`: `default_state` `'off'`,
  `depends_on '{calls}'`, included in every plan. The projection then gives "off"
  until the console turns it on for one company.
  `tests/security/feature-catalogue-coverage.test.js` fails without it.
- **Environment** (`src/config/env.js`, `.env.example`): `SFU_INTERNAL_URL`
  (`http://sfu:7880`), `SFU_API_KEY`, `SFU_API_SECRET`, `SFU_NODE_IP`,
  `GROUP_CALL_MAX_PEOPLE` (8), `GROUP_CALL_MAX_LIVE` (20), and `SFU_PUBLIC_URL`,
  empty. The app uses the `url` that `join` gives: `wss://<the page's own
  host>/sfu` while `SFU_PUBLIC_URL` is empty. That is the one address to change if
  the call server moves to another machine (answer 8). The page then also needs
  that host in a `connect-src`.
- **Pages opened before an update.** An open page keeps running the old version
  until the person presses **Reload** on the "New version available" notice,
  sometimes for days; a simple refresh is not enough. An old page ignores events
  it does not know. So each app says what it understands, a small number `app`,
  with dial, answer, join, return, `/alive` and the reads of §3.8. The server
  keeps it with the person (`caller_app`, `callee_app`,
  `comms_call_participant.app`). Nothing sent means 0.

  | `app` | From | The page understands |
  | --- | --- | --- |
  | 1 | G0 | that recording can start during a call |
  | 2 | G3 | group calls, and moving into one. No longer enough: see 3 |
  | 3 | G4 | that a group can be recorded, and recording its own person. From here every group call asks for 3 |
  | 4 | G5 | a screen shown to it, in a group |
  | 5 | G5 | a screen shown to it in a call of two as well |

  When the other person's page is too old, the server refuses with 409
  `OTHER_APP_OLD`: Record This Call during a call (1), Add Someone (2, for both
  people; since G4 this asks for 3), Share Screen in a one-to-one call (5). In a group the screen is shown
  anyway, and the person showing reads who cannot see it. Never leave someone out
  in silence: a call recorded without its line on one of the two screens is "the
  one failure this must not have" (the comment above `recordingEnabled`).
  Someone rung on an old page gets the notification but no ring on the page. So
  turn the feature on for a company some days after the version is live, not the
  same hour.
- **The company wall** is on `main` since 29/12/2026 (pull request 1208; 1211, which
  finishes it, was still open). In a workspace that holds several companies, the
  people of one are not seen by the people of another. It is off until the console
  turns it on for a tenant, and it is a rule in the database, not in the queries.
  Read `doc/COMPANY_WALL.md` before G2. What it asks of group calls:
  - **Its rule on `comms_call` wants a caller and a callee the reader may see.** A
    group has no callee: with the wall on, only a CEO could start or see one.
    Re-create the rule in G2's migration: a group is seen by those from whom nobody
    on it is hidden. Ask that through a function written like
    `company_wall_hidden_groups()`, because the participants' own rule would hide
    the very rows it must count. The same test is written a second time in
    `company_wall_about_ok` (16521), for alerts and history.
  - The two new tables follow their call, as `comms_call_recording` does.
    `tests/integration/company-wall.test.js` fails until they have their rule.
  - Everyone on a call hears and sees everyone else. So a person can be added, or
    can join by the line, only if they and all those already on it may see each
    other; CEOs count for both sides (D17). `live.company_wall_strangers(user)`,
    which 1211 brings, answers exactly this. Check it under the lock of the call.
    Whoever may not join is shown no line and is sent no `call:group_progress`.
  - **Ask "is this person busy?" with `asSystem`** (`src/shared/db/viewer.js`). A CEO
    can be on a call with the other company. The reader's own query does not find
    it, and the CEO would be put on two calls at once. The answer says "on another
    call" and nothing more.
  - Names in records come from `person_seen`. A route above the sign-in, such as
    `/held-call`, must say who reads (`tests/unit/company-wall-viewers.test.js`).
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
| G1 The call server | medium | no | the relay restarts once |
| G2 Group calls, server side | large | no | reads only |
| G3 Group calls, the screens | very large | behind the switch | a little (Add Someone) |
| G4 Transcript and summary with names | large | behind the switch | **yes** |
| G5 Showing a screen | large | behind the switch | a little (the button) |
| G6 A better noise filter (built 30/12/2026) | small | yes, everyone | **yes** |

### G0. The caller decides if a call is recorded

`feat(comms): the caller decides if a call is recorded, and everyone sees it`

One-to-one calls, today's screens. No group code. **Auto-merge off.**

> **BUILT 30/12/2026.** Migration `16520`. **ON LIVE since 30/12/2026, 04:19 UTC.** What differs from the text below:
>
> - **"This call is not recorded." shows always**, also where the company has
>   recording off: everyone sees whether a call is recorded, and no line at all is
>   not an answer. While the caller has the tick, the tick says it.
> - **The words are on every surface of a call**, not on the call screen only: the
>   strip in the conversation, the docked bar and the lock screen had a red dot or
>   nothing. The strip has the tick and the button too, because a caller who dials
>   from an open conversation sees nothing else.
> - **A device that missed `call:recording` learns it from its next beat** (20 s), and
>   from the call's own state: `/alive` and `/held-call` answer `recording_enabled`
>   and `recording_on_at`. The event alone was not enough: a connection that is down at
>   that moment would have gone on without recording its side. Such a side starts up to
>   20 s after the other. Its times are right: each part carries its own start.
> - **With the second repair** (a return, a hold, a second caller):
>   - The words about the call of **somebody who waits** are "Their call is recorded." and
>     "Their call is not recorded.", next to Hold and Answer: "this call" is the other one
>     there. `call:waiting` and `/current` carry it, and it follows the caller's tick.
>   - `/rejoin` and `/current` answer the state and whether the choice is this side's
>     (`recording_available`), so a caller who refreshes keeps the tick or the button.
>     `/rejoin` takes `app`: the page that has the call now may be older than the first.
>   - Turned on during a hold, nothing is recorded until the hold is over. Turned on while
>     one of them is on another call, they hear the two notes and read "Recording started"
>     when they come back.
>   - A page behind the lock screen has a line of its own now (`CALL_KEY_EVENTS`), and
>     `call:recording` is one of the events it hears.
> - **An answer and the tick cannot cross.** An old page's answer goes through only
>   if the call is still not recorded at the moment it is written; ticked in that
>   instant, it is refused with the sentence.
> - `CALL_IS_RECORDED` is sent in the reader's language: an old page has no French
>   for it. The other sentences go through the dictionary as usual.
> - A part of a call that is not recorded is refused with a new code,
>   `CALL_NOT_RECORDED`. It replaces `RECORDING_DECLINED`, whose words said that the
>   person called had refused.
> - Where the company does not record, `recording_on` is stored `false`, so a switch
>   turned on during a call does not begin to record it.
> - The correction of the ring's notification is a job of its own ("recording") on
>   the ring queue. It takes no alert number, does not buzz, and is sent only where a
>   ring went out.
> - The lock screen says whether the call is recorded and has no button for it: that
>   needs the session.
> - Turning the recording on during a call is in the audit log
>   (`comms.call_recording_on`).
> - **A page that was being refreshed when recording was turned on** reads "Recording
>   started" and plays the two notes when it is back. The browser keeps whether its
>   person last read that the call is recorded (`recorded`, beside `muted`, in
>   `call-memory.ts`).
> - **The event wins over an older answer.** An answer to accept or rejoin that left the
>   server before the change can arrive after the event (`asHeard()` in
>   `call-session.ts`).
>
> **Not changed: the Help Center** (paused until 4 January 2027). To correct, each in
> both languages: `smart-comms` (Calls: who decides, the second answer button, why a
> call has no summary, and its call pictures) and `settings-admin` (Calls: the
> question asked before recording is turned on).

**What changes for people**

1. Where the company has recording on, a call is recorded unless the caller says
   otherwise. While it rings, the caller sees **Record This Call**, ticked. They
   can untick it, and tick it again, until the call is answered.
2. The other person reads, before answering, "This call is recorded." or "This
   call is not recorded." Both read it during the whole call.
3. **The person called can no longer refuse the recording:** their second answer
   button is gone.
4. A caller who did not record can press **Record This Call** during the call.
   Both hear a short two-note sound and read "Recording started". The sound
   matters: a phone at the ear shows nothing.
5. Once it records, it cannot be stopped in that call.
6. In Settings, Calls: turning recording on asks first: "Tell your staff in
   writing that their calls are recorded before you turn this on."

**Server**

- Migration: `comms_call` gains `recording_on boolean`, `recording_on_at
  timestamptz`, `recording_on_by uuid`, and `caller_app` and `callee_app`, `int NOT
  NULL DEFAULT 0` (§4, old pages). Empty `recording_on` means a call from before
  this change: the old rule applies. `recording_on_at` is filled only when
  recording was turned on during the call.
- `createCall` takes `record` (default true). `recordingForCall`: false if
  `recording_declined_at` (old rows) or `recording_on = false`, else
  `recordingEnabled`.
- `POST /calls/:id/record {on}`, caller only (`NOT_CALLER`). Ringing: both ways.
  In the call: only on, else 409 `RECORDING_STAYS_ON`. Company recording off: 409
  `RECORDING_OFF`. The other person's page older than this change: 409
  `OTHER_APP_OLD`, because it would show nothing and record nothing. Sends
  `call:recording {on, at, by}` to both.
- `acceptCall` with `record: false` (a page opened before the update), when the
  call is recorded, answers 409 `CALL_IS_RECORDED`: "Calls here are recorded.
  Reload into the new version, then press Answer." An old page puts the ring away
  before it hears the refusal, so "press Answer" alone would point at nothing; the
  reloaded page rings again while the caller waits. **Never accept and record
  anyway in silence.** Keep the field in the validator so this sentence is what
  they get.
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
sentence, and turning recording on towards an old page is refused with its own;
the old second answer button appears nowhere in the app or the documents.

### G1. The call server

`feat(comms): the call server for group calls, installed by hand and watched`

Nothing visible to users.

> **BUILT 29/12/2026.** Done before G0, because it changes no call people make today:
> G0 needs the second repair, this does not. What differs from the text below:
>
> - The call server may live anywhere. Two settings say where (`SFU_INTERNAL_URL`,
>   `SFU_PUBLIC_URL`), `--at` moves it and undoes the move if the new place does not
>   answer, and `docker/sfu/own-server` is a machine of its own, ready to start.
> - `--off` switches group calls off without touching one-to-one calls.
> - The script asks the database whether anyone is on a call. Counting the relay's
>   connections does not work: its own health check holds five of them.
> - Test Calls says why an entry was refused, and only a network that lets nothing
>   through is the network's fault.
> - A bare 404 is not LiveKit's "no such room": it is a wrong address. Reading it as
>   "already closed" would leave people in an open room.
> - The daily call check makes a room and closes it.
>
> **ON LIVE since 30/12/2026, 01:43 UTC**, on the main server. Tried there from a
> computer in real Chrome, in rooms made for the test, against the public address:
>
> | Way in | Enters after | There and back | Sound lost |
> | --- | --- | --- | --- |
> | Straight, UDP | 1.4 to 2.0 s | 194 to 231 ms | none |
> | Through the relay, UDP | 2.6 s | not read | none |
> | Through the relay, TCP | 3.1 s | 214 ms | none |
> | Through the relay, TLS | 3.0 s | 220 ms | none |
>
> - The first entry after Chrome starts took 5.5 to 7 s. It was not the server: the first
>   `RTCPeerConnection` waits 3 to 5 s for the graphics card, and one-to-one calls
>   had the same freeze. `call-warmup.ts` asks early, which leaves 4 ms.
> - The way was not read in 3 entries of 20: the pair in use was being checked again
>   and was called `in-progress`. `readRoomLine` now takes the pair the transport names.
> - From the container, Postgres and Redis cannot be reached. Port 7880 listens on the
>   machine itself only. Without a pass the door answers 401.
> - LiveKit's own log said the sound buffer of the machine was too small (0.2 MB, it
>   wants 5). Nothing had been lost, but this machine is shared: the setup script now
>   raises it, and the setup page says it for a machine elsewhere.
> - Still to do by hand: a phone on mobile data and an office network, with Test Calls.

- `docker/sfu/livekit.yaml`, the compose service and network (§3.2), the
  environment, `smartcomm.room.service.js`: `configured()`, `healthy()` (kept
  15 s), `makeRoom`, `passFor`, `people`, `rooms`, `setRights`, `mute`, `remove`,
  `closeRoom`. Every call has a 3 s limit.
- `scripts/group-calls-setup.sh`, written like `scripts/turn-setup.sh`: run once
  by hand as root, safe to run again, keeps existing keys. It backs up `.env`;
  makes the key pair; finds the public address; installs the nginx block with a
  backup, `nginx -t` and a restore on failure, like
  `scripts/ops/nginx-retry-install.sh`; raises `TURN_MAX_BPS` (§6, trap 5) and
  re-creates the relay as `turn-setup.sh` does, which cuts the calls going through
  it at that moment, so it first waits until nobody is on a call; starts the
  container; checks it; restarts `api-standby`, `api` and `worker` in that order.
  Options: `--check` (says what it would do) and `--update` (new version: stops new
  group calls by a Redis flag that `healthy()` reads and that dies by itself after
  an hour, waits until no room is live, at most 45 minutes, then replaces the
  container).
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

**Done when:** on the real server, from a phone on mobile data and from an office
network, the test step enters the room, directly and through the relay (TLS
included); the address offered is the public one; Postgres and Redis cannot be
reached from the container; a deploy during a live room changes nothing; the
container stopped by hand is reported within 3 minutes and one-to-one calls still
work.

### G2. Group calls, server side

`feat(comms): group calls on the server, behind a switch`

> **BUILT 30/12/2026.** Migrations `16530` (tenant), `0161` (platform), seed `91994`. **ON LIVE since
> 30/12/2026, 08:59 UTC.**
> The service is eight files, each with one job: `rules` (decides, reads nothing),
> `turn` (one change under the locks, and what follows from it), `service` (what a
> person does), `clock` (what happens when nobody does anything), `tell` and `ring`
> (who is told), `reads`, `repo`. Every change of a call goes through `turn()`: add
> the next one there. What differs from the text above and below:
>
> **The life of a call**
>
> - The two minutes (nobody came, or one person alone) and "who leads next, the longest
>   on the call" count from `state_at`, a column §3.4 does not have.
> - Somebody the clock finds gone has `LEFT` at the time they were last heard, and the
>   two minutes of whoever stays count from then.
> - The call server is asked before the locks and told after them. If it does not answer
>   then, the next look (30 s) takes out whoever is in a room without a place, and sets
>   again rights that differ.
> - Two looks without a room end a call only 25 s apart at least; Redis or our own
>   server away in between ends nothing.
> - `End` on a call that nobody joined yet is `CANCELLED`. During a move it ends the call
>   of the two as well.
> - The starter who comes back leads again, but not after giving the lead away while on
>   the call: a refresh does not take it back.
> - A room takes two people more than the call has places: somebody who has just left can
>   still be in it when the next one arrives. The rows decide how many are on a call.
>
> **A call that grows**
>
> - Its caller, and first host, is the caller of the one-to-one call, whoever pressed Add
>   Someone.
> - Somebody added who is on another call reads the quiet line for 60 s. The move waits as
>   long for their answer as for a ring.
> - Everybody added is on do not disturb: no group is made, and the answer is
>   `CALLEE_DND` as when one dials.
> - One of the two is taken out by the host before both have arrived: their one-to-one call
>   ends too, as `became_group`.
> - Leave, by one of the two while their own call is still on, hangs that one up, and the
>   end of it takes them out of the group in the same transaction.
>
> **Who may do what**
>
> - Whoever called somebody may take that ring back, host or not. Taking back the last ring
>   of a call that grows ends it as `CANCELLED`, not "no answer".
> - Leaving, saying no, ending and `/alive` are not behind `group_calls`: a switch turned
>   off keeps nobody on a call.
> - One call at a time per conversation: a second start answers `GROUP_CALL_RUNNING` with
>   the `call_id` to join.
> - An answer to start and to add says who was not rung and why:
>   `not_rung: [{user_id, name, why}]`, `why` one of `dnd`, `busy`, `too_many`,
>   `inactive`.
> - A group ignores "Relay-only calls": that choice hides one colleague's address from
>   the other, and here only our own server ever sees one.
>
> **What the other readers say**
>
> - The chat list: any call moves a conversation up; `last_call` stays the last call of
>   two people, `group_call` is there only while a group is on.
> - A missed group call counts as unread in its conversation. Somebody called from outside
>   it, or into a call that grew, finds it in the bell only
>   (`comms.group_call_missed`), because nothing of theirs would show it.
> - The console counts a group in the same numbers as any call, and in one of its own,
>   `group_calls_started` (hence `0161`). A group that rang nobody is not "a ring that
>   reached no device".
> - A group may ring for eleven minutes before the daily check calls it stuck.
> - On a certified conversation a group names who came in, and nobody who was only called.
> - `transcription_state` is `NO_RECORDING` for every group, never "being prepared".
>
> **The company wall:** a group with one person on it whom a reader may not see is hidden
> from that reader whole. Somebody who cannot be added because of the wall gets the same
> words as somebody who does not exist. Only a CEO, who sees both, reads
> `COMPANIES_APART`; anybody else who comes in at the same moment as the other company
> reads that the call does not exist, which is what they read a second later. The rule for
> alerts and history is one line of `company_wall_about_ok`, which `16530` writes again
> whole: a later migration that rewrites that function must keep the line.
>
> **For G3**
>
> - `GET /calls/current?app=2` gives the one-to-one call with the group it is becoming in
>   `group_call`.
> - `/alive` answers `here: false` when the page's place is gone (another device, or taken
>   out). It needs the `stay` that `join` gave.
> - The phone's notifications are `data.kind` `group_ring` (`caller_name`,
>   `channel_name`, `people`, `recording`) and `group_cancel` (`outcome`: `answered`,
>   `missed`, `busy`, `ended`). The service worker says them in French. A page from
>   before G3 shows the English and opens the conversation.
> - `call-labels.ts` needs words for `became_group`, `ended_by_host`, `everyone_left` and
>   `call_server`; the console has them. The console's own answer now carries `groups`
>   (how many of the calls were group calls), and no tile shows it yet.
> - The French of every sentence the server says is in the dictionary already.
> - Type every request with `client/src/lib/group-call-contract.ts`: it is the shared
>   schema itself, so a body the API would refuse does not compile.
>
> **For G4**
>
> - `side` is `p<seat>` in the pipeline already. `isGroup` stands at each place that
>   refuses or skips a group there: take them out one by one.
> - `callIdsForUser` (erasing one person's records) knows one-to-one calls only.
> - `rules.nameless()` is what a locked page may read of a call.
>
> **Measured** (`node scripts/load-calls.js --slug=<tenant> --tenants=0 --groups=5`, five
> calls of eight at one company, on a laptop, with a stand-in for the call server that
> answers in 5 to 25 ms):
>
> | Request | Half of them within | The slowest |
> | --- | --- | --- |
> | Join (35) | 0.11 s | 0.21 s |
> | `/alive` (435) | 0.01 s | 0.85 s |
> | Start (5, all at once) | 0.55 s | 0.86 s |
> | Add (5) | 0.10 s | 0.19 s |
>
> Everybody knew of an answer after 0.18 s and of the end after 0.12 s, at worst. A ring
> ended 0.8 s late at most. A page that died was noticed after 30 to 61 s. Four connections
> were enough for the whole company: no request gave up waiting for one.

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
a `CLIENT` and an `AUDITOR` chat are refused; the clock ends an abandoned call as
`everyone_left` and the Join line goes away; no room for one look changes nothing,
for two looks ends as `call_server`; the two hang up while the third still rings;
Add Someone pressed by both at once (one group); one hangs up in the middle of the
move, a hundred times over (no two locks wait for each other); someone declines on
one device and the others stop ringing; a page that does not send `app` never gets
a group call; a Leave kept by a device without network, said after the person came
back, takes nobody out; Praxis stopped for two minutes ends no group call; a locked
page signals, leaves, comes back and sends its recording with the key and can do
nothing else; with the company wall on, a group of one company works and the other
company sees nothing of it, nobody of the other company can be added, and a CEO on
a call the reader cannot see is still busy.

**Done when:** the whole life of §3.5 and §3.7 can be driven by requests alone in
the integration tests, with the call server replaced by a small stand-in.

### G3. Group calls, the screens

`feat(comms): group calls: start, join, add someone, host powers`

> **BUILT 30/12/2026.** Everything is in `client/src/features/comms/call/`:
> (**ON LIVE since 30/12/2026, 11:32 UTC**; the last points 16:15 UTC.)
>
> - `group-session.ts` is the state of the group on this device; `one-call.ts` holds one
>   call at a time, whichever kind.
> - `room-engine.ts`, `room-line.ts` and `room-mic.ts` are the room. LiveKit's library is
>   loaded by `room-connect.ts`, on the first group call and not before.
> - `hand-over.ts` goes from the call of two into the room. `sound-control.ts`,
>   `noise-wish.ts` and `call-trouble.ts` came out of `call-session.ts` and are shared.
> - The screens are `group-stage`, `group-people`, `group-lines`, `group-start`,
>   `group-add-panel` and `group-record`; their words are in `group-view.ts` and
>   `group-labels.ts`; who is where is in `group-here.ts`.
>
> What differs from the text above and below:
>
> **The way into a call, and out of it**
>
> - After Start, Join or Answer a group opens its full screen, in its own conversation too;
>   Minimise gives the strip. On any other screen it gives one round button that opens the
>   bar (owner, 31/12/2026; the calls guide says how it behaves).
> - While a call is on, the phone at the top of its conversation is the way in, or back.
>   Pressed by somebody about to start one, it opens a small panel: who is on it, recorded
>   or not, Cancel and Join.
> - While it rings, Answer is the only way in: no Join beside it.
> - **Only a button that says so ends the call I am on.** On another call, the chat list and
>   the phone at the top offer no Join; End and Join in the conversation does.
> - **End and Join is one request** (`join` with `leave_current: true`), and nobody is ever
>   on neither call. The server ends the first call and gives the place in one transaction;
>   refused, it takes everything back. The page lets go of nothing before the answer: the
>   first call is heard until then, and the new one gets a copy of its microphone, made
>   before anything is asked. When only the answer was lost it asks once more.
> - A full call says "This call is full (8 people)." and has no button, wherever it shows.
>   `places_left`, in `call:group_progress` and in the chat list, says so: whoever is being
>   called keeps a place, so a call can be full while the line says six.
> - "Only REMOVED is final" is finer: a place lost while this page was still heard in the
>   last 28 s means the person left on another device, and is respected. Lost after a
>   silence, the page comes back by itself.
> - What a device remembers of a group is kept 55 minutes; a call of two keeps 40.
> - No "Start a Group Call" in the search: calls of two have no such action.
>
> **A call that grows**
>
> - Two players, not an AudioContext, for the hand-over (§7.2): the new voice's player opens
>   muted, and when its first sound has arrived the old one is muted. Both play for about
>   25 ms, never neither.
> - Add Someone is a panel inside the call's screen, by an icon beside Minimise. It counts
>   the places that are left while somebody else is adding people too. In the call's own
>   conversation the strip has Open the Call first.
> - Somebody who declines reads "did not answer" to the others: nobody is told who pressed
>   Decline.
>
> **On the call**
>
> - Beside LiveKit's events, which take 15 s or more, we watch the line ourselves (§3.11):
>   no answer for 1.5 s while the others' sound stops reads Reconnecting; after 12 s the way
>   is made anew.
> - My own line lost: only "You" reads Reconnecting. The others are grey without a word,
>   because nothing is known about them.
> - My own quality comes from the best voice that arrives, so one person's bad line is not
>   shown as mine.
> - The answer to one action of the host never holds up the next.
> - The design `route` shows people as stops, one under the other.
> - On a locked screen nothing names anybody: "Priya joined" is not said there.
> - The card that stays when a call was cut stands on the message box and above the bar of a
>   phone, and the toasts stack on it (`lib/toast-floor.ts`).
>
> **On the server, done with this chapter:** taking somebody out while their page is leaving
> gets no answer for 3 s, **and the pass in their hands still works afterwards**. So no
> answer is never "done": `room.remove()` asks once more, which answers in 5 ms and cancels
> the pass, and the host does not wait for either. Tried 120 times on a real LiveKit with
> the two crossing on purpose: 22 of them crossed, and the old pass was refused every time.
>
> **End and Join, tried on purpose:** on a real database the last place was taken in between
> 50 times, and two people crossed between the same two calls 50 times; without the fixed
> order of the locks (§3.4) they do block each other. In real Chrome two people fought for
> the last place 28 times: nobody was on neither call, and each was heard on the one they
> were on.
>
> **Measured** in real Chrome, one browser per person, on one laptop, with the real server
> and a real LiveKit 1.14.1:
>
> | What | Result |
> | --- | --- |
> | A fourth joins three by the line in the conversation | 1.0 s until everybody hears everybody |
> | Eight people, two of them on 375 x 667 | each hears seven; every person and all four buttons can be reached |
> | A call of two becomes a group | the third rings after 0.22 s; the first two are never without sound |
> | End and Join, from a call of two or from a group they lead | three hear each other after 0.9 to 2.3 s; the first call is heard until the server answers, and the microphone is not opened again |
> | The call server restarts / is dead for 8 s | sound back 2 s after it is up / 11.9 s after it died; the call goes on |
> | A line is cut for 3, 8 and 14 s | Reconnecting after 1.6 to 2.0 s, sound back 0.1 to 3.0 s after the line |
> | A line is gone for 38 s | Join Again, back in 1.0 s |
> | A refresh, by a guest and by the host | 1.1 to 2.5 s, still host |
> | Continue Here on a second device | 2.5 s |
> | The host mutes, locks, removes, ends | the others read it in about 0.1 s |
>
> **Not tested:** real phones, Bluetooth, the earpiece, an iPhone's lock screen, a push that
> wakes a closed phone, the way through the relay, a mobile network. "Tap to Hear" is the real
> button, but Chrome was made to refuse the sound as an iPhone may.

The largest chapter. Show the owner pictures of the start panel, the ring and the
call with 3 and 8 people **before** wiring them.

- The files of §3.10, except G5's. `comms-live.tsx` draws the group's surfaces;
  `active-call-bar.tsx`, `thread-call-strip.tsx` and `call-view.ts` learn a group.
- The Join line in the conversation and in the chat list.
- The hand-over (§3.7, §7.2). Add Someone uses `people-picker.tsx`.
- Network status (§3.11). Host powers. Sounds: a soft note when someone comes or
  goes, never more than one every 3 s.
- Phones: the lock-screen bar shows the group with Mute and Leave (§3.10).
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

> **BUILT 30/12/2026, the server's part.** Migration `16540`. **ON LIVE since 30/12/2026,
> 19:46 UTC, and switched on for the first company 5 minutes later.** The pipeline is now
> several files: `smartcomm.call.sides.js` (who the sides are, and their stays),
> `smartcomm.call.transcript.js` (the words, put together), `smartcomm.call.echo.js`,
> `smartcomm.call.voice.js` and `smartcomm.call.prompt.js`. What differs from the
> text below:
>
> - **The caller's choice counts in a group from now on** (D11, §3.7): `record` when it
>   is started, `POST /calls/:id/record` afterwards. The state of the group carries
>   `recording_enabled`, `recording_on_at` and, for the starter, `recording_available`.
>   There is **no separate `call:recording` event in a group**: every change of it is a
>   `call:group_state` with the next `rev`, which a page reads already. During the ring
>   the notification is corrected in silence, by the job `group-recording`.
> - A part is sent with its `stay` as well as its number, and the two must agree.
>   `PARTS_PER_STAY` 60, `STAY_NUMBERS` 100.
> - **A stay whose page never came into the room** (`in_room_at` empty) is waited for
>   one minute after the call and not ten: such a page recorded nothing. A stay of 5 s
>   or less is waited for by nobody. Every group is looked at 61 s after its end, and
>   again after ten minutes as before.
> - A gap in a group ends where the stay ends. A page that died gives one from its last
>   piece to the end of its stay. Somebody with no recording at all is not a list of
>   gaps: they are named once.
> - **What became of each person** is said by the server, `people` in the transcript:
>   `SPOKE`, `SAID_NOTHING`, `NOT_RECORDED`, `NOT_TRANSCRIBED`, `PENDING`,
>   `NOTHING_TO_RECORD` (gone before the recording was turned on), `ERASED`, `DELETED`.
> - **Two phones in one room.** "The same sentence" is four words out of five in the same
>   order, within 2 s. Under seven words ("yes", "je suis d'accord avec ça") it counts
>   only when it is 10 dB quieter, and never when the levels are not known: several people
>   do agree at once, and the same sentence under two names can be seen, while an
>   agreement that is gone cannot. It is done when the transcript is read, never in the
>   table, so nothing anybody said is lost by it.
> - **Whoever the host took out reads nothing of the record** until they come in again:
>   they would read what was said after they were gone. `removed_at` on their row, because
>   `state` does not keep it (called again without answering, they are `MISSED`). The
>   answer is 403 `CALL_RECORD_CLOSED` with a sentence, for the transcript, the summary, a
>   re-run and the assistant, which asks the same functions. They get no alert, and the
>   call stays in their list with `may_read: false`. A summary posted in the conversation
>   is a message there and is not affected. Whoever left by themselves reads everything.
> - **A line that was cut** goes on with the same stay and arrives a second time.
>   `first_in_room_at` keeps when it first came in: the recording began then, and a lost
>   first piece is named from there. In a stay a part that begins before what is in front
>   of it is a clock that is wrong, never a number that was not used.
> - **A long call.** A group's transcript goes to the model up to 120,000 characters
>   (60,000 for a call of two). When the end does not fit, the summary itself says so to
>   whoever reads it, in both kinds of call.
> - **Words that come in while the summary is being written** are in the next one:
>   `finalised_at` says how far the words go that are in it, and the job looks once more
>   when it has written. For both kinds of call; before, such a part was in no summary.
> - `KEPT`: whoever was on the call finds the summary on its record, and an alert in the
>   bell only, because it asks them for nothing. Send, rewrite and discard answer 409
>   `SUMMARY_ON_RECORD`.
> - **Somebody erased stays erased**: `words_erased_at` on their row. A part that was
>   still on their device is refused, a re-run does not bring their words back, and what
>   a speech service was still writing down is thrown away. When they spoke goes too.
> - A group with nobody but one speaker, or with a third who only listened, is a call
>   like any other: the summary's prompt says of each person what is known of them.
> - **The company switches recording off after a call.** For a call that is over, what counts
>   is whether that call was recorded (`recording_on`), and the switch counts only while a
>   call goes on. One that has a summary, words or a state keeps them, whatever runs over it
>   afterwards; only a call of which nothing was ever written down becomes `NO_RECORDING`.
>   Switched off before the summary was written: nothing more is asked or sent, and it is
>   finished by the sweep once the company records again, however late that is. For both kinds
>   of call; before, a call of two that was certified and sent became "not recorded".
>
> **BUILT 30/12/2026, only the voice is sent.** `smartcomm.call.speech.js` (the job of a
> person in a group), `smartcomm.call.voice.js` (where a voice is),
> `smartcomm.call.clips.js` (what goes in one request, and every word back in its
> place), `services/ai/speech-audio.service.js`. A part of a call of two is sent whole,
> as before, and only what nobody said is left out of the answer
> (`SMART_COMMS_CALLS_ENGINEERING_GUIDE.md` §4.5). What differs from the text below:
>
> - **The server listens, and not the recorder in the browser.** A browser slows the
>   clock of a hidden tab, so a meter there would miss words, and nobody would know;
>   a part saved after a crash would have no measure; and the server opens the part
>   anyway to cut it. Opening two minutes takes a quarter of a second. In doubt a
>   sound counts as a voice. Mute is silence, so what is said on mute is nowhere.
>   Measured 30/12/2026 on three spoken voices, French and English, after the browser's own
>   compression: quiet (25 dB below a normal voice), whispered, in an office, beside a road,
>   while typing, and one "oui" of half a second in two minutes: 99.7% of the speech kept
>   or more. Nobody speaking: steady noise sends nothing, and two minutes of (made) typing
>   under a second. **Typing** is told from a voice by two signs together, short knocks and
>   no pitch anywhere; one of them alone would lose a whisper.
>   **The shortest sound that can be a word is 150 ms.** Of 48 short words in six kinds of
>   room one is missed ("it", said alone). With 100 ms none is, and three times as much
>   typing counts as a voice: 2.7 s instead of 0.8 s in 72 recordings of two minutes.
> - **One request holds the voice of several parts of one person**, up to two minutes of
>   it, and goes during the call as soon as there is one minute. Not more, because the
>   service settles on one language for a whole request. What is left goes when the
>   person's stay is declared, or a minute after the call.
> - Groq is asked for the time of each **word**, because it may hear two stretches as one
>   sentence. **Gemini** gives no times, so it gets the stretches one by one in a single
>   request, none longer than 20 s, and each stands at its own start.
> - **Two attempts for each part, and no part is lost with the others of its request.**
>   Groq failed: each part goes to Gemini on its own. Groq had no room, known before or said
>   by a 429 just then: together to Gemini, and if that fails, each on its own.
> - **Under a second of voice on the whole call** is a breath or a chair, and is sent to
>   nobody. Any other word is sent, however short and wherever it is, a last "yes" alone
>   in its part too. While it is not known what else a person will say, such a word waits:
>   until their recordings are all here, at the latest a minute after the call, or ten
>   when a device never says that it is done.
> - **A part the server cannot open** says nothing about what is in it. It goes whole, as a
>   part of a call of two does, and has failed only when no service can read it either.
> - Two recordings are opened at a time in one worker process, whatever
>   `CALL_TRANSCRIBE_CONCURRENCY` is (8), each for a minute at most.
> - **Calls of two go first.** Groups may fill 60% of a service's minute and hour and have
>   a queue of their own. So the hourly figure in the settings must be the key's real one.
> - **A service that is full is not a failure**: a 429 says until when, and nobody asks it
>   before. One that does not say is asked again after a minute, then after two, four, up
>   to an hour, until it answers. A group's words wait, up to a day; **the first summary
>   waits for all of them**, and is posted when they are there. In a call of two a part
>   still fails when both are full, as before.
> - **The three settings, and what happens when they are wrong.** They are the limits of
>   the keys, for all companies together. Free Groq key (30/12/2026: 10 requests a minute
>   and 100 a day, 1,800 s of sound an hour and 7,200 a day):
>
>   | Setting | Default | Free key | Paid key |
>   | --- | --- | --- | --- |
>   | `GROQ_TRANSCRIBE_RPM` | 20 | 10 | the figure of the plan |
>   | `GROQ_TRANSCRIBE_AUDIO_SECONDS_PER_HOUR` | 7200 | 1800 | the figure of the plan |
>   | `GEMINI_TRANSCRIBE_RPM` | 60 | the figure of the plan | the figure of the plan |
>
>   Too high, and the service says 429 itself: it is left alone until it has room, a
>   group's words go to the other one or wait, and nothing is lost. Too low, and Gemini is
>   asked sooner than needed and a group's words come later. The limits of a day are not
>   counted here: Groq's own 429 says when its day is over. A wrong figure costs time in a
>   group; in a call of two it can cost a part when both services are full, as before.
>
> **BUILT 30/12/2026, the screens.** Each device records its own person, in
> `group-recording.ts`, with the recorder, the outbox and the re-sending of a call of two.
> What differs from the text above and below:
>
> **The choice to record**
>
> - The tick is in the start panel, on the calling screen while nobody has joined, and then
>   the button **Record This Call**, for the starter only: on the call's screen and on the
>   strip in the conversation. Turned on, everybody reads "Recording started" for 5 s, then
>   "This call is recorded." with an ⓘ that says what is done with it.
> - Where the company does not record there is no tick, and the start sends `record: false`.
> - Nothing is said of the recording while a page does not know it yet (it is joining).
> - `APP_LEVEL` is 3: a page of before G4 would be on a recorded call without recording its
>   person and without saying so. It is asked to reload, as for any group call (§4).
>
> **The record of a group call**
>
> - Its order is Summary, Transcript, People: what most come for is first.
> - **Everybody who was on the call reads the summary there**, once it is sent or kept.
>   Before that the others read "The person who started the call checks the summary first."
>   `draft_status` and `summary_update_available` come with the record and with the list, only
>   for whoever may read.
> - The starter can give each key point and each follow-up to **any person of the call, or to
>   nobody** ("Nobody Named"): on eight voices the model names the wrong one more easily
>   than on two, and a wrong name must be put right without rewriting the sentence.
> - Whoever is not in the transcript stands once under it, "Not in the Transcript", with the
>   reason: did not speak, not recorded, could not be transcribed, left before it started.
>   Somebody named with the minutes that are missing is not named there again.
> - The words of a key point or a follow-up are in a field that grows with them
>   (`<Textarea grow>`). On a phone they have the whole width, the person stands under them
>   with the whole name, and the date beside it where there is room. A call of two uses the
>   same fields.
> - "Transcript Incomplete" stands beside the summary's badge when somebody's words are
>   missing: a group's summary can be sent all the same, and its reader must know.
> - The card in the conversation names everybody who was on the call, and offers the
>   transcript only to whoever may open it: the server says so for each reader (`may_read`,
>   where the messages are read). Somebody the host took out is named and is not offered it.
>   The event and the notification of a message are the same for everybody, and carry no card.
> - The starter of a call that grew has nothing to check or to send: no badge and no card ask
>   them to.
> - The notification of a phone says "Your group call".
>
> **Read end to end, 30/12/2026,** in real Chrome, one browser per person, on one laptop, with
> the real server and worker, a real LiveKit and ffmpeg. The voices are made by a computer and
> **the speech service and the writer are stand-ins on the same laptop** that know the
> sentences: they prove who, when, in which order and that nothing is lost, and **say nothing of
> how well a real service hears**.
>
> | What | Result |
> | --- | --- |
> | Three voices, English and French, and a silent fourth; 21 sentences, two at once, one across the border of two parts, one person leaves and comes back | every sentence whole, in order, under the right name; times off by 0.5 s at most |
> | A sentence said on mute | nowhere |
> | A call of two becomes a group | each has its own transcript, no false gap at the change; the third cannot read the call of two |
> | Recording turned on during the call | starts there; what was said before is nowhere |
> | A line cut for about 14 s while its owner goes on talking | every sentence is there |
> | Two refreshes in the middle | no sentence lost |
> | Somebody the host takes out | their words stay under their name; they read nothing |
>
> A browser drops up to 60 ms of sound where it closes one part of a recording and opens the
> next (measured: 60 ms), once in two minutes, in calls of two as well. A word can be nicked
> there; the server joins the two sides without a pause, so the sentence stays one.
>
> **Not tested:** the real speech services and the real model on a group, real phones, a real
> keyboard beside the microphone.

- `smartcomm.call.pipeline.service.js` has about 58 places that know two sides.
  Replace `SIDES` by `sidesOf(call, people)`: `["caller","callee"]` for a
  one-to-one call, `["p1","p2",...]` for a group (everyone who joined). First as a
  change with no effect and all tests green, then groups.
- Drop the CHECKs on `side` of `comms_call_recording` and `comms_call_transcript`
  (14010) and enforce the value in the repository. The third table with that
  CHECK, `comms_call_live_log`, is no longer written: leave it. For a group,
  `declareSide` writes on the stay.
- **Someone who leaves and returns keeps their seat and opens a new stay** (§3.4).
  Number the parts by stay: `part_index = (stay - 1) * 100 + n`, `n` from 1 to 60
  (raise the validator's limit). Two stays can then never take the same number, the
  unique keys of 14010 stay as they are, and a late piece of the first stay still
  finds its place. "I am done" (`completeSide`) closes its own stay and no other,
  and is compared with the parts of that stay only. Why not simply "the next
  number": after a refresh the last piece is still on the device, the server does
  not know it, and `registerPart` drops the second sound that arrives under a
  number already written down.
- `finaliseReady` is true only once the call has ended and every stay is declared,
  or has waited as long as a side that never says "done" waits today.
- `transcriptGaps` reads the stays: a person who was not on the call has no gap.
- **Send only speech.** In a group each person is silent most of the time, and
  the transcriber invents words in silence. The recorder measures its own
  microphone every 100 ms and sends, with each part, the stretches that hold a
  voice. (Built on the server instead: see above.) A part with less than 1 s of voice is stored but not sent. For the
  others the worker cuts the stretches out with `ffmpeg` (already in the image)
  and restores the times afterwards. Eight people for 30 minutes then cost about
  $0.06 to transcribe instead of $0.45 (estimate from the price list).
- **The limits must count what is sent.** `gate.route` and `audioBudget` take each
  part's whole length today. Give them the seconds of voice. Eight people for 30
  minutes are 14,400 s of parts, and `GROQ_TRANSCRIBE_AUDIO_SECONDS_PER_HOUR` is
  7,200 for all companies together. Above it, parts go to the second service, which
  gives no times, so two minutes become one block of text; one-to-one calls of the
  same hour suffer too. Check the key's real allowance before G4 goes live.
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
- Posting and telling (D12). From a chat group: the starter's rules of today; only
  the starter edits, sends or rewrites. For a call that grew, a new `KEPT` in
  `DRAFT_STATUSES`: final, on the record only, replaced only by a better one when
  missing pieces arrive late. The Send card (`pendingDraftsInChannel`),
  `sendSummary` and the company's time limit for texts (`deleteCallText`, which
  spares only `SENT`) must leave it alone. Left as `PENDING_REVIEW`, its card would
  appear in the one-to-one conversation and Send would post the group's words
  there. The alert `comms.call_summary_ready` goes to everyone who was on the call
  and is not in the chat where the summary is posted.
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
a silent participant is "said nothing", not "not recorded"; what someone said on
mute is nowhere; someone who refreshed in the middle has lost no sentence;
one-to-one transcripts are identical to before on the same recordings.

### G5. Showing a screen

`feat(comms): show a Praxis page or a window in a call`

> **BUILT 31/12/2026, for group calls.** **ON LIVE since 31/12/2026, 09:30 UTC.** In a call of two it goes another way: see "In a call of two" below.
>
> | File (`client/src`) | What it does |
> | --- | --- |
> | `components/ui/on-top.ts`, `top-layer.tsx` | the browser's top layer: the call, the pop-ups, and whatever else comes by itself (clock-out question, errors, offline) stand outside the picture |
> | `features/comms/call/screen-capture.ts` | the browser's own chooser, and the page limited to the page |
> | `features/comms/call/group-show.ts` | who shares, and what is said of it |
> | `features/comms/call/room-picture.ts` | my picture out, theirs in |
> | `features/comms/call/picture-pace.ts` | the voices first |
> | `features/comms/call/group-show-stage.tsx`, `-surfaces.tsx`, `-here.tsx` | what people see |
> | `features/comms/call/pinch.ts`, `pinch-frame.tsx` | two fingers |
>
> Server: `smartcomm.group-call.show.js`, `POST /calls/:id/show`. What differs from the
> text below:
>
> **Before anybody may share on a server:** `docker/sfu/livekit.yaml` has a `video:`
> block that the call server reads when it starts. A deploy does not start it again:
> run `scripts/group-calls-setup.sh --update`, which waits until no room is in use.
> Without it sharing works, but on a weak line the voices lose up to a third for two
> seconds, again and again.
>
> **What people see**
>
> - One verb everywhere: **Share** / Partager. The text below still says Show.
> - A shared page brings the call down to its bar, and back to the view it had when it
>   stops. A whole screen is refused with a sentence.
> - Where the browser cannot limit the picture to the page, This Praxis Page is not
>   offered, rather than shared with the call in it.
> - While a page is shared, pop-ups stand at the left and are not in the picture. While
>   another window is shared, they wait in the bell, in every tab.
> - Computers have Full Screen. A press makes the picture large, Escape small again.
> - On a small phone the faces beside a picture are small, four in a row. A phone turned
>   on its side gives the picture all of it; the keys go after 4 s, and the touch that
>   brings them back presses nothing.
> - Every large picture says whether the call is recorded, because it covers the line
>   that says it.
> - Praxis locked: a shared page stops; another window goes on, with Stop Sharing on the
>   lock. After a refresh: "Your screen is no longer shared", Share Again, Dismiss.
> - A page from before this version cannot draw a picture: whoever shares reads whose,
>   by name. A page that draws one is version 4 (`CALL_APP`), and 5 in a call of two.
>
> **The voices first, in three steps and not two:** sharp, small and slow (one a second),
> paused. More than 3 % of a voice made up for more than 3 s is one step down, more than
> 10 % at once. The 3 % of the text below took the picture away for one short moment of a
> bad line.
>
> - Two sizes are sent: sharp (at most 800 kbit/s, 5 a second) and small (960 wide,
>   150 kbit/s, 2 a second). Everybody begins with the small one. The sharp one comes when
>   the line has shown that it carries 1.2 Mbit/s: after about 2 s on a computer, 10 s on
>   a phone.
> - The line is measured from the pages themselves: how long one took to come in. The
>   middle one of many counts, not the average.
>
> **Traps**
>
> - LiveKit takes a size that sends nothing for 2 s for gone, and sends the other one
>   whatever the viewer asked for. A still page sends nothing. Hence the `video:` block.
> - Both sides of what is sent are even. The graphics card of a Windows computer refuses
>   a picture with an odd side and does not say so.
> - Of something that stands still the browser takes one picture a second at the most:
>   when a share begins, and when somebody joins, it is asked four times a second for 3 s
>   (`stir`).
> - Tests: Chrome with a pretended microphone cannot leave the call out of the picture,
>   so whoever shares gets their voice by script; a window off the screen is never
>   painted by Windows and arrives white.
>
> **Known limits.** Whoever chooses in Another Window the very window Praxis is in shows
> the call too: no browser says which window was chosen. **Not tested:** real phones, a
> mobile network, the relay, and Safari or Firefox for the person who shares.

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
  picture at once. **Empty `presenter_id` when that person joins again, leaves or is
  removed:** a refreshed page no longer shows anything, and everyone else would read
  "already showing" until the end.
- **Voice first** (§7.5): the viewer's app slows, then pauses the picture when
  voices suffer, says so, and offers Show Anyway.
- Phones: the picture fills the width, pinch to enlarge, starts at one picture a
  second.
- **In a one-to-one call** the same button works, where `group_calls` is on. The two
  voices stay on their own connection, and only the picture goes through a room
  (see "In a call of two" below). If someone is then added, the picture stops with its
  sentence, and is offered again in the group.
- The person showing always sees a line: "You are showing this page", **Stop
  Showing**.
- Never recorded. No check of rights (answer 5).

**Done when:** two colleagues, one on an iPhone and one on an Android phone, read a
table shown from a computer; a window opened on the page is seen and the call card
is not; on a line held to 500 kbit/s voices stay clean and the picture pauses by
itself; two people pressing Share at once: one shows, the other reads who is
showing.

#### In a call of two

> **BUILT 31/12/2026.** **ON LIVE since 31/12/2026, 17:25 UTC** (no change on the server).
> The first text of this chapter moved both voices into a room when
> a screen was shared. They stay where they are instead, and only the picture has a room.
>
> **Why.** A call of two that works is not moved for a picture: its connection, its hold
> with the sound, its recording, its way back after a cut and its last minutes are the
> most tested part of Smart Comms, and every one of them would have needed a second way.
> It costs nothing: the two voices are as good on their own line as in a room (measured at
> 500 kbit/s), and a call server that fails takes away a picture and never a call.
>
> | File | What it does |
> | --- | --- |
> | `smartcomm.call.show.js` | share, stop, the way in, and what every end of the call means for the picture |
> | `client/.../call/pair-show.ts` | follows the call of two, and says what it makes of a shared screen |
> | `client/.../call/screen-room.ts` | the room of one picture: a `room-engine.ts` whose pass opens no microphone |
> | `client/.../call/voice-beside.ts` | how much of the voice the picture harms |
> | `client/.../call/pair-show-on-call.ts`, `pair-show-here.tsx` | what the two see. The rest is what a group has: `group-show*.tsx` |
>
> - **The call stays `DIRECT` in every column** (`kind`, `media`): one row, one line in the
>   history, one transcript, one summary. No participant rows. `presenter_id` and
>   `people_rev` say who shares, as in a group.
> - **The room** has the call's own id. It opens when somebody shares and closes with
>   Stop, with a hold, when the call ends for whatever reason (hung up, nobody heard any
>   more, too long) and when it becomes a group. The five-minute sweep closes what is left
>   over, and leaves it alone while the call is on. It counts among the
>   `GROUP_CALL_MAX_LIVE` rooms, and `group-calls-setup.sh --update` waits for it.
> - **The pass** is for this room and this person. Nobody gets a microphone, and only
>   whoever shares may send, a picture and nothing else.
> - **The relay:** the picture signs with a name of its own (`<token>-s1`, `-s2`), or it
>   would take the places a voice needs to come back.
> - **The other one does not come into the room** within 15 s while they are heard (a
>   network that lets the call through and not the room): the sharing ends and it is said,
>   or somebody would explain a table that nobody sees.
> - **An old page on the other side** is known before anything is made
>   (`caller_app`, `callee_app`): whoever shares reads their name, and what to ask them.
> - **On hold** nothing is shared; when the hold is over, Share Again is offered.
> - **The call server is away:** the answer is a 424, not a 503. A page takes any 503 as
>   "Praxis cannot be reached": it read "Connection restored." after every try to pick the
>   picture up, and loaded everything anew while the line was at its worst.
>   The same holds for a group since then, whoever starts one, joins, comes back or shares.
> - **The bar of a minimised call** stays open while this person shares, with Stop Sharing
>   in it, and while a lost screen can be shared again. It opens for some seconds when the
>   other one begins (`call-needs-me.ts`, `docked-call.tsx`).
>
> **The voices first, here as well.** The pace of §7.5 listens to the voice on the
> call's own line. In a room everybody's sound is made to survive a bad line; this voice
> is not, and two things were wrong until they were measured:
>
> - *A line that breaks the voice by itself.* With 5 % lost, 4 to 5 % of the voice was made
>   up without any picture, and the picture stood still for the whole call and helped
>   nobody. The voice is compared with itself, as it was before the picture.
> - *A voice that comes late.* On 300 kbit/s nothing was made up any more, and every
>   answer came up to a second late: the browser would rather wait than make up a sound.
>   Half a second later than without the picture, for more than 3 s, counts as broken. The
>   picture then stands still until the voice is back at its own pace, which takes the
>   browser up to a minute.
>
> | Line of whoever looks | Not shared | Shared, somebody scrolls through a table |
> | --- | --- | --- |
> | 500 kbit/s | 0.0 % made up | 0.5 % in a minute, small and slow |
> | 300 kbit/s | 0.0 % | 0.7 to 0.8 % in a minute, still after 4 to 12 s |
> | 150 ms and 5 % lost | 4.4 and 5.1 % | 4.7 and 5.0 %, sharp after half a minute |
>
> The weak line at the end of whoever shares: 0.0 % both ways on 500 kbit/s, since
> nobody is sent a size that nobody asks for. A line that was cut 12 times for 3 s: the
> voices were back after 78 ms, with a shared screen and without; 4 times for 14 s, after
> 154 and 137 ms. The call server away for 8 s: the picture is back by itself. For
> longer than 30 s: "Your screen is no longer shared". Neither voice had a gap.
>
> **Not tested:** real phones, a mobile network, the relay, Safari and Firefox.

### G6. A better noise filter

`feat(comms): a stronger noise filter for every call`

The package already used (`@sapphi-red/web-noise-suppressor`) also contains
GTCRN, unused today. On a speech-quality score over four kinds of noise it did
better than the current filter: 1.50 / 1.88 / 1.26 / 2.01 against 1.30 / 1.59 /
1.37 / 1.15, for 4.3 % of a processor core on the test machine. It was better on
three noises and slightly worse on one.

Add it in `noise-suppression.ts`, for both kinds of call, behind the same company
setting. Keep the current filter if GTCRN fails to start or falls behind.

> **BUILT 30/12/2026.** `noise-strong.ts` (which device gets it, and the watch on it)
> and `noise-suppression.ts` (the move between the two filters).
>
> **Measured again before building,** in real Chrome, with the files the app ships:
> three clean voices (French and English), six noises, the noise 10 dB and 3 dB below
> the voice. "Understood" is a standard measure of how well speech can be followed
> (ESTOI, 0 to 1).
>
> | Noise | Voice alone against it, 10 / 3 dB | RNNoise | GTCRN |
> | --- | --- | --- | --- |
> | Truck reversing, with its beeper | 0.85 / 0.71 | 0.89 / 0.77 | **0.94 / 0.87** |
> | Metal on metal | 0.79 / 0.63 | 0.83 / 0.70 | **0.88 / 0.78** |
> | Diesel engine | 0.89 / 0.72 | 0.92 / 0.80 | **0.94 / 0.85** |
> | Street | 0.78 / 0.57 | 0.86 / 0.69 | **0.87 / 0.74** |
> | Wind | 0.99 / 0.95 | 0.99 / 0.96 | 0.99 / 0.97 |
> | People talking behind | 0.75 / 0.51 | 0.80 / 0.54 | 0.82 / 0.55 |
>
> What it costs: 7 % of a core on a PC against 3 %, 11 ms more delay, and the voice
> above 8 kHz (HD calls on a phone stop there too). Neither filter takes other
> people's voices away.
>
> **How a call uses it.** RNNoise is on from the first moment, as before. Beside the
> call, on a thread of its own, the device filters 1.5 s of made-up noise with GTCRN
> and measures it. If it takes at most a fifth of a core, the call fades over to it,
> inside the same graph: the track the call sends does not change, so nothing is
> negotiated again. Otherwise the device keeps RNNoise. During the call the sound
> clock is watched: a device that falls behind, or a filter that goes silent, gets
> RNNoise back by itself. Proven in Chrome with the sound thread overloaded on
> purpose. Test Calls reports `filter_strong`, its share of a core and the reason, so
> what each phone does can be read without the phone in hand.
>
> **For G3:** a group uses `applyNoiseSuppression` as it is, and has all of this.
> **Left for real phones:** rows N8 and N9 of the manual matrix.

---

## 6. Traps already found

1. **An empty list of rights is "everything".** §3.3.
2. **An empty list of people is not "nobody".** §3.6.
3. **After microphones are unlocked, each device must publish its microphone
   again.** Locking removes it (tested; publishing again takes 38 ms). It comes
   back muted; the person opens it.
4. **Muting by the host is instant, opening is refused** by the call server
   itself (`remote unmute not enabled`). Leave it so.
5. **The relay's limits are counted per name.** `TURN_USER_QUOTA` is 60 places
   per credential since 31/12/2026: a browser takes 5 at every attempt, and those
   of a network that is gone stay booked. It was 12, and a call of two shared one
   credential, so whoever came back after a cut found none left. Every participant
   of a group has their own `turn_token`; in a call of two each side signs with its
   own name made from the call's. `TURN_MAX_BPS` is 64,000 bytes a second (512
   kbit/s): eight voices just fit, a screen does not; the script of G1 raises it to
   200,000. `TURN_TOTAL_QUOTA` is 1200 for everybody: so the app enters the
   room **without** the relay first, and only tries with it when that fails,
   otherwise groups could use up the relay one-to-one calls need. The relay does
   reach the call server on the same machine (tested with our own
   `docker/coturn/docker-entrypoint.sh`, whose rules let it speak to its own
   public address).
6. **On a weak line the call server does not protect voices by itself.** With a
   picture on, a 400 kbit/s line had 3 to 17 % invented speech whatever the server
   setting. The rule in the viewer's app does (§7.5).
7. **Do not trust `active speakers` for the transcript.** Each device's own
   recording says who spoke.
8. **LiveKit's defaults keep an empty room 5 minutes.** Set `emptyTimeout: 120`,
   `departureTimeout: 60`, and close the room when the call ends.
9. **A page opened yesterday** knows nothing of groups, and being ignored by it is
   not harmless. §4 has the rule, §3.9 the new event names.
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
14. **The library stops the microphone it was given each time it leaves a room,**
    and it leaves by itself when a phone freezes the page or when a leave prompt is
    answered "Stay" (§7.1, §7.6). Tested with the original instead of a copy: after
    a freeze the person came back into the room and nobody ever heard them again.
15. **A voice from the network sent only through an `AudioContext` is silent in
    Chrome** (§7.2).
16. **`publish()` to a conversation does nothing in the worker,** where the clock
    jobs run (§3.9).
17. **After a refused insert, a Postgres transaction answers nothing more:** use
    `guarded` (§3.4).

---

## 7. Recipes that were tested

### 7.1 Enter the room

```ts
const { Room, RoomEvent, Track } = await import("livekit-client");
const room = new Room({ adaptiveStream: true, dynacast: true, disconnectOnPageLeave: false });
await room.connect(url, pass, { rtcConfig: { iceServers: [] } });
const mine = await room.localParticipant.publishTrack(micTrack.clone(), {
  source: Track.Source.Microphone, dtx: true, red: true, audioPreset: { maxBitrate: 32_000 },
});
```

`url` and `pass` come from `join`; `micTrack` from the existing microphone and
noise filter. Times in §8.2.

- **Give the library a copy of the microphone, never the original.** It stops the
  track it was given each time it leaves a room and when the host locks the
  microphones. With the original, the direct call and the next `publishTrack`
  would be silent. On the few devices whose copy comes back `ended`
  (`call-recorder.ts` already knows them), give the original and open the
  microphone again after a return.
- **Mute acts on every copy:** `mine.mute()` in the room, so the others see it, and
  `enabled = false` on the direct call's track and on the recorder's (§3.10).
- Attach the `TrackSubscribed` listener before `connect`: the people already in the
  room are announced while it runs.
- `disconnectOnPageLeave: false`: by default the library leaves the room at
  `beforeunload`. Someone who answers "Stay" to "you have unsaved changes" would
  be out of the call.

If this fails (neither UDP nor TCP gets through), try once more with our relay
only: `rtcConfig: { iceServers: relay, iceTransportPolicy: "relay" }`, where
`relay` comes from `join` (tested: in after 0.9 s, nothing lost).

### 7.2 From the direct call to the room without a hole

For each person: play the direct sound at full volume and the room's sound at
zero, both through one `AudioContext`. In Chrome, a voice from the network that
goes only into an `AudioContext` is silent: each one also needs a muted `<audio>`
of its own.

```ts
const stream = new MediaStream([track.mediaStreamTrack]);
const holder = new Audio();
holder.srcObject = stream; holder.muted = true; void holder.play();
ac.createMediaStreamSource(stream).connect(roomGain);
```

Look at the room's sound every 10 ms with an `AnalyserNode`. When any sample
passes 0.0001, the voice has really arrived:

```ts
const t = ac.currentTime;
roomGain.gain.setValueAtTime(0, t);
roomGain.gain.linearRampToValueAtTime(1, t + 0.02);
directGain.gain.setValueAtTime(1, t);
directGain.gain.linearRampToValueAtTime(0, t + 0.02);
```

Keep sending on the direct connection: the other may not have switched yet. Each
closes it 3 s after both are in the room (`in_room_at`, §3.7). Do not switch on
"connected" or "subscribed": the first sound comes later, and that is the hole
people hear. A person who says nothing at that moment still sends comfort noise;
if nothing passes the threshold in 3 s, switch anyway.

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

**No answer to this is not "done".** When the person's page leaves in the same moment,
LiveKit gives up after 3 s (408 or 503) and the pass still works. Ask once more: it answers
at once, and the pass is dead (G3).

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
const over = new Set([R.DUPLICATE_IDENTITY, R.PARTICIPANT_REMOVED, R.ROOM_DELETED]);
let timer = null;
const watch = () => { timer ??= setTimeout(() => { current = null; room.disconnect(); comeBack(); }, 3000); };
room.on(RoomEvent.SignalReconnecting, watch).on(RoomEvent.Reconnecting, watch);
room.on(RoomEvent.Reconnected, () => { clearTimeout(timer); timer = null; });
room.on(RoomEvent.Disconnected, (reason) => {   // the reason can be undefined
  clearTimeout(timer);
  if (current === room && !over.has(reason)) comeBack();
});
```

`R` is the library's `DisconnectReason`; `current` is the room the app is in.

- **`CLIENT_INITIATED` is not in the list on purpose.** When we leave ourselves,
  `current` is set to `null` first. But the library also leaves by itself, with
  that same reason, when a phone freezes the page, whatever the page-leave option
  says. The person must come back from that.
- On `PARTICIPANT_REMOVED`, ask `/calls/current`: only the state `REMOVED` is
  final. Anything else means come back.

`comeBack`, for 30 s: ask `POST /join` for a new pass with the `stay` the app has
(3 s limit), enter with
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
| The library leaves because the page was frozen | heard again after 1.6 s |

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

**Main server or ops server?** Measured on 29/12/2026 from the owner's computer,
the same voice sent through the relay of each at the same moment: nothing lost on
either; repaired sound 0.33 % (main) and 0.23 % (ops), which nobody hears; there and
back 438 ms (main) and 505 ms (ops). The main server is nearer. The ops server also
holds the standby copy, which must be free when the main one fails. So: the main
server. The host takes processor time away from it at busy hours (13 to 23 % that
evening) and the voice did not suffer; `cpu_shares` (§3.2) is there for that.

The main server has 6 cores. The line, not the processor, is what grows with
shared screens: 7 people watching at 0.8 Mbit/s is about 6 Mbit/s out per call.
Memory reached 396 MB at most in all runs, so the 768 MB limit has room.

### 8.5 Not tested

Real phones, Bluetooth, an iPhone with its screen locked, a phone that really
freezes the page (here the library was only told so), the relay over TLS (port 443
or 5349), a real group transcript, the VP8 backup picture. Each has its place in a
"done when" or in the owner's own trial.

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
- For the container: a cloud session has Docker (start `dockerd` yourself). Publish
  7880 on the bridge address as well, so the test program can reach it. The relay
  runs from `docker/coturn/docker-entrypoint.sh` with `TURN_EXTERNAL_IP` and
  `TURN_LISTENING_IP` set to the bridge address.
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
| Recording started at {{time}} | Enregistrement démarré à {{time}} |
| Recording cannot be stopped during a call. | L'enregistrement ne peut pas être arrêté pendant un appel. |
| Turn On Recording | Activer l'enregistrement |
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
| {{name}} is not taking calls right now | {{name}} ne prend pas d'appels en ce moment |
| On another call | Sur un autre appel |
| Reconnecting | Reconnexion en cours |
| You could not join the group call. | Vous n'avez pas pu rejoindre l'appel de groupe. |
| The group call was cut. Start it again. | L'appel de groupe a été coupé. Relancez-le. |
| {{name}} has an old version open, so this call cannot be recorded. After the call, ask them to press Reload. | {{name}} utilise une ancienne version : cet appel ne peut pas être enregistré. Après l'appel, demandez-lui d'appuyer sur Recharger. |
| {{name}} has an old version open, so nobody can be added to this call. After the call, ask them to press Reload. | {{name}} utilise une ancienne version : personne ne peut être ajouté à cet appel. Après l'appel, demandez-lui d'appuyer sur Recharger. |
| {{name}} has an old version open, so you cannot share your screen in this call. After the call, ask them to press Reload. | {{name}} utilise une ancienne version : vous ne pouvez pas partager votre écran dans cet appel. Après l'appel, demandez-lui d'appuyer sur Recharger. |
| Calls here are recorded. Reload into the new version, then press Answer. | Les appels sont enregistrés ici. Rechargez la nouvelle version, puis appuyez sur Répondre. |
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
| G0 | `comms_call`: 5 columns | |
| G2 | `comms_call`: 8 columns, `callee_id` may be empty, one index re-created, one new; `comms_call_participant`; `comms_call_stay`; `feature_state` and `ai_feature_flag` rows; the company wall's rules for calls (§4) | Seed: `group_calls`; `comms_call_metric.group_calls_started` |
| G4 | `16540`: the two `side` CHECKs dropped; `words_erased_at` and `removed_at` on `comms_call_participant`; `first_in_room_at` on `comms_call_stay`; `voice` and `voice_ms` on `comms_call_recording` | |

Take the next free number on the day (§0.1, 13). Each is reversible, can run twice,
and says its DOWN.

### 10.2 New error codes

| Code | When | What the person reads |
| --- | --- | --- |
| `CALL_IS_RECORDED` | A page opened before G0 answers and asks for no recording | Calls here are recorded. Reload into the new version, then press Answer. |
| `OTHER_APP_OLD` | The other person's page is too old for this (§4) | {{name}} has an old version open, so ..., and what to do after the call (§9 has the sentence for each of the three). The app's own Reload ends a call, so never ask for it during one. |
| `RECORDING_STAYS_ON` | Someone tries to stop a recording that runs | Recording cannot be stopped during a call. |
| `CALL_NOT_RECORDED` | A device sends sound of a call that is not recorded | This call is not recorded. |
| `CALL_FULL` | A ninth person | This call is full (8 people). |
| `CALL_CANNOT_GROW` | Add Someone while a call is on hold (§0.1, 6) | Finish the call on hold first, then add someone. |
| `GROUP_CALLS_FULL` | All rooms are taken (§3.5) | All group calls are in use. Try again in a few minutes. For a screen in a one-to-one call: Too many calls and screens are open right now. Try again in a few minutes. |
| `GROUP_CALLS_UNAVAILABLE` | The call server is down or not installed | Group calls are not available right now. One-to-one calls work. |
| `NOT_HOST` | A host action by someone else | Only the host can do this. |
| `GROUP_CALL_RUNNING` | A second start in one conversation; `details.call_id` | A call is already going on in this conversation. Join it. |
| `CALL_REMOVED` | Coming back after the host took them out | You were removed from this call. |
| `CALL_STILL_RINGING` | One of the two asks for the group before anybody answered | Nobody has answered yet. Stay on the call you are on. |
| `CANNOT_ADD` | Somebody who does not exist, or whom the reader may not see | That person cannot be added to this call. |
| `NOT_ON_THIS_CALL` | Adding people without being on the call | Join this call first. |
| `NOT_ON_THE_CALL_NOW` | The host mutes or names somebody who is not there | {{name}} is not on this call now. |
| `USE_LEAVE` | The host removes themselves | Press Leave to go. |
| `NOT_A_GROUP_CHANNEL` | A start from a conversation of two | Group calls start from a group conversation. |
| `CHAT_ARCHIVED` | A start from an archived conversation | This conversation is archived. |
| `COMPANIES_APART` | A CEO puts people of both companies on one call | Your companies are kept apart, so one call cannot hold people of both. |
| `SOMEONE_IS_SHOWING` | A second person wants to show a screen | {{name}} is already showing a screen. |
| `CALL_ON_HOLD` | A screen in a one-to-one call that is on hold (G5) | This call is on hold. |
| `NOT_YOUR_SCREEN` | A screen in a one-to-one call, in somebody else's name | Only your own screen. |
| `NOBODY_SHOWS` | A way in to a picture that has just stopped | Nothing: the app only stops looking |
| `STAFF_CALLS_ONLY` | A client's or an auditor's chat | Group calls are for colleagues only. |
| `CALL_RECORD_CLOSED` | Somebody the host took out opens the transcript or the summary | You were taken out of this call, so its transcript and summary are not open to you. |
| `SUMMARY_ON_RECORD` | Send, rewrite or discard of a summary that stays on the record | This summary stays on the call's record. It is not sent to a conversation. |

`RECORDING_OFF` and `NOT_CALLER` exist already: reuse them. Run
`node scripts/generate-api-docs.js`.

### 10.3 New files

Server: `smartcomm.room.service.js`, `smartcomm.group-call.repo.js`,
`smartcomm.group-call.service.js`, and beside them `.rules`, `.turn`, `.clock`,
`.tell`, `.ring`, `.reads`; `docker/sfu/livekit.yaml`,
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
- `client/src/lib/audit-action.ts`, `audit-humanize.ts`,
  `platform-console/src/features/ops/OpsCommsCalls.tsx`
- found in G2: `smartcomm.call.hold.js`, `smartcomm.call.key.js`,
  `smartcomm.certificate.service.js` and `.compose.js` with their template,
  `src/realtime/index.js`

`tests/integration/group-call-readers.test.js` puts five group calls in the table by
hand and asks each of them. A new reader goes in there.

And in the app, everything that says "caller" or "callee": `call-labels.ts`,
`call-peer.ts`, `calls-list.tsx`, `call-record.tsx`, `call-summary-card.tsx`,
`transcript-conversation.tsx`, `summary-draft.tsx`, `smartcomm-api.ts`.

---

## 11. After this: planned meetings and outside guests

**Planned since 31/12/2026:** `doc/SMART_COMMS_MEETINGS_ENGINEERING_GUIDE.md` replaces the
rest of this section.

Not in this programme. What is ready: `calendar_event` and
`calendar_participant`, public pages with secure links, LiveKit's own waiting
state (a person can be in the room and hear nothing until admitted; tested, they
hear 0.28 s after). What is missing: calendar files (`.ics`) in invitations, a
page for a guest without an account, and the law.

**Before any outsider can join, the owner's lawyer answers one question first:
how a guest agrees to be recorded.** The rule of G0 is for staff who signed a
procedure. It does not cover anyone else.
