# Calls — data processing annex (sub-processors)

The tenant data-processing agreement (DPA) is a signed legal document and is
not kept in this repository. This annex is the part of it the **code** decides:
which outside companies receive call data, what they receive, and when. Cite it
from the DPA's sub-processor schedule, and change it in the same PR as any
change to the vendors below (calls audit PR-6, G2).

What the running product says, and to whom (owner decision, 26/12/2026):

- **Everyone on a call** reads whether it is recorded, before they answer and
  all through it: "This call is recorded." or "This call is not recorded." The
  ring on a locked phone says it too. That the recording is turned into a
  transcript and a summary with outside services the company uses is behind the ⓘ
  beside that line. No company is named on a call.
- **A settings administrator** (MOD-70 edit) sees the companies by name in
  Settings → Calls → "How Calls Are Processed". Everyone else who opens that
  page is told that outside services are used and that an administrator can say
  which. The names are withheld by the server, not only by the screen.

That panel reads `GET /smartcomm/calls/processing`, which lists only the vendors
that are **configured** on the server (`processingDisclosure` in
`src/modules/smartcomm/smartcomm.call.service.js`). A vendor with no API key
receives nothing and is not listed.

## Nothing leaves Praxis unless the tenant turns recording on

Call recording is **off** for a tenant until its settings administrator turns
it on (Settings → Calls → "Record and summarise calls",
`comms.call_recording.enabled`), and the `call_recording` feature must also be
on. Turning it on asks first whether the staff were told in writing.

## Who decides, once it is on (owner decision, 29/12/2026)

**The company tells its staff in writing that internal calls are recorded.
Nobody can refuse.** The caller alone decides whether a call is recorded: it is,
unless they untick **Record This Call** while it rings. The person called is told
before answering and has nothing to choose. A caller who did not record can turn
the recording on during the call; both hear two short notes and read "Recording
started", and the transcript begins there. Once a call is recorded it cannot be
stopped in that call.

What the call keeps: `recording_on`, and when and by whom it was turned on during
the call (`recording_on_at`, `recording_on_by`, also in the audit log). Of a call
that is not recorded nothing is captured on either device, and the server refuses
a part of it. Calls made before this rule, where the person called could still
refuse, keep `recording_declined_at` and stay not recorded.

This rule is for staff who were told in writing. It says nothing yet about guests
or clients on a call.

**What is said on mute is not recorded.** While a person is muted their part of
the recording holds silence (since 29/12/2026; recordings made before that are
left as they are).

**Nothing is recorded while a call is on hold**, on either side: when a person's
phone has taken their microphone, or they are on another call. The soft chords that
the waiting person hears are made on their own device and are never sent or recorded.

**What is being recorded is kept on the device as it is said**, in pieces of about
two seconds in the browser's own storage, until it has come up to the server. A
refresh or a crash therefore loses two seconds and not the whole part. The pieces
are deleted on the device once the part is in, and after 24 hours at the latest. A
call that comes back by itself after a refresh goes on being recorded if it was
before, and says so on screen as it did.

**A call goes on when Praxis is locked, and so does its recording.** The session
ends with the lock. Until the recording has come up the page holds a signed key
for this one call, which opens nothing else and stops working when the recording
is in, 10 minutes after the call at the latest, or when the account is switched
off. The lock screen says that a call is on and never with whom.

The company's call settings are the same in LIVE and TEST: calls are real in
both modes, so the settings service reads and saves them on LIVE whichever mode
is on screen.

## Who receives what

| Company | Country | Receives | When |
| --- | --- | --- | --- |
| Groq | United States | The call's recorded audio, in parts | First choice for transcription |
| Google (Gemini) | United States | The call's recorded audio | Only when Groq fails or is at its limit (O1: Groq once, then Gemini once) |
| Google (Gemini) | United States | The call's transcript | First choice for the summary |
| Anthropic (Claude) | United States | The call's transcript | Only when Gemini is unavailable (last resort) |
| Google (STUN) | United States | The two devices' network addresses — no audio | Connection set-up, only when the company has no call relay (TURN) of its own |

The live audio of a call of two people goes device to device, or through the
company's own relay when "Relay-only calls" is on. It is not sent to any of the
companies above while the call is in progress.

## Group calls (chapter G2, switched off for every company until it is announced)

**The live sound of a group call passes through our own server.** Each person
sends their voice once, to the call server on the machine that runs Praxis, and
it hands it to the others on that call. It is encrypted between each device and
the server. The server holds a voice only for the moment it takes to pass it on:
it writes none of it down, and it is sent to no outside company. This is so even
where "Relay-only calls" is on: with a group, no device ever learns the network
address of another one.

**The recording of a group call** follows the rules above: nothing is recorded
unless the company turned recording on, whoever starts the call decides, everyone
reads whether it is recorded before they answer, and once on it stays on. It is
not made on the call server. Each person's own device records **their own
microphone and nobody else's**, and sends it to Praxis in parts, as on a call of
two. So every sentence is known to be somebody's, and nobody is recorded by
another person's device except where two of them sit in one room.

- A call between two people that others are added to keeps the caller's choice.
- Somebody who came in and left before the recording was turned on is not
  recorded, and the transcript says so of them.
- The outside companies receive less than for a call of two (the table above).
  Praxis listens to each part first and cuts the silence out: only the stretches
  in which somebody speaks are sent for transcription, and a part in which
  nobody does is sent to nobody. What somebody says while muted is in no
  recording. The transcript that goes out for the summary carries the names of
  the people on the call.
- The transcript is read by the people who came on to the call, and by nobody who
  was only called. Somebody the host took out of the call reads neither the
  transcript nor the summary on its record, unless they were added again and came
  back; somebody who left by themselves reads both. The summary of a call started from a conversation is posted
  there by whoever started the call. The summary of a call that grew from two
  people's own stays on the record of that call and is never posted.

What a group call keeps, in the company's own database:

| Data | What it is |
| --- | --- |
| The call | Who started it, who hosts it, the conversation, when it began and ended, and why it ended |
| Each person on it | Who called them, whether they came, declined or missed it, when, and whether they were muted by the host |
| Each time they came in | When their device came into the room, when it left, and how many parts it recorded |
| Their recording, when the call is recorded | The parts of their own microphone, when in each part there was a voice, and the words made of them |

It is read by the people who were on the call or were called to it, and by the
members of the conversation it was started from. A call that began between two
people and grew is read by its own people only. A company kept apart from another
in the same Praxis (the company wall) reads nothing of the other's group calls.
Every start, every end and every person added, removed or made host is in the
audit log.

The server knows a call by a random number and a person by their account number.
No name, no conversation and no company is ever sent to it.

## How long it is kept

| Data | Kept | Setting |
| --- | --- | --- |
| Recorded audio | 1–365 days, default 30, then deleted by the record sweep | `comms.call_recording.retention_days` |
| Transcript, live notes, unsent summary drafts | With the conversation, unless the tenant sets 30–3650 days | `comms.call_recording.transcript_retention_days` |
| A summary already sent to a conversation | As a message in that conversation | — |
| The summary of a call that grew from two people's own | With the record of the call, as a sent one is | — |

## Erasure

A settings administrator (MOD-70 edit) can erase one person's call records from
Settings → Calls (`POST /smartcomm/calls/erase-user`). It deletes the audio,
transcripts, live notes and unsent drafts of every call of two people the person
was on, for both sides, in the environment it is run in, and writes a
`CALL_RECORDS_ERASED` audit event.

Of a group call it deletes **that person's** audio and words, the times at which
they spoke, and the summary and drafts of the call, which may repeat them. What the others said is theirs and
stays. The transcript then says that this person's words were erased, and nothing
they recorded can come up again afterwards: a part that was still on their device
is refused.

Summaries already sent to a conversation are messages and stay; delete them as
messages if the request covers them.
