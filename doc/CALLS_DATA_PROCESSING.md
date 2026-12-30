# Calls — data processing annex (sub-processors)

The tenant data-processing agreement (DPA) is a signed legal document and is
not kept in this repository. This annex is the part of it the **code** decides:
which outside companies receive call data, what they receive, and when. Cite it
from the DPA's sub-processor schedule, and change it in the same PR as any
change to the vendors below (calls audit PR-6, G2).

What the running product says, and to whom (owner decision, 26/12/2026):

- **Everyone on a call** is told that it is recorded, before they answer and
  all through it, and that the recording is turned into a transcript and a
  summary with outside services the company uses (behind the ⓘ beside
  "Recorded"). No company is named on a call.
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
on. Even then, the person being called can choose **Answer without recording**;
the server records that choice on the call (`comms_call.recording_declined_at`)
and neither side records.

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

The live audio of the call itself goes device to device, or through the
company's own relay when "Relay-only calls" is on. It is not sent to any of the
companies above while the call is in progress.

## How long it is kept

| Data | Kept | Setting |
| --- | --- | --- |
| Recorded audio | 1–365 days, default 30, then deleted by the record sweep | `comms.call_recording.retention_days` |
| Transcript, live notes, unsent summary drafts | With the conversation, unless the tenant sets 30–3650 days | `comms.call_recording.transcript_retention_days` |
| A summary already sent to a conversation | As a message in that conversation | — |

## Erasure

A settings administrator (MOD-70 edit) can erase one person's call records from
Settings → Calls (`POST /smartcomm/calls/erase-user`). It deletes the audio,
transcripts, live notes and unsent drafts of every call the person was on, for
both sides, in the environment it is run in, and writes a
`CALL_RECORDS_ERASED` audit event. Summaries already sent to a conversation are
messages and stay; delete them as messages if the request covers them.
